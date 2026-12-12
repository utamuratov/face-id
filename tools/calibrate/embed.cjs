// Descriptors for every image in a folder of person folders (LFW layout: <dir>/<person>/<image>.jpg).
//
//   node embed.cjs <v2|v3> <imagesDir> <out.json> [pairs.txt]
//
// v2: the 2.x pipeline (face-api SSD detector + 68 landmarks + recognition net).
// v3: the 3.0 pipeline: Human finds the face, it is aligned like dlib's face chip from Human's
//     mesh, the same recognition net makes the descriptor, scaled to length 1. The library's
//     FaceRecognitionNet gives the same descriptors (max diff 3e-8 on 40 LFW images).
// With pairs.txt (LFW format) only the images it uses are processed.
// Env SHARD=i/n processes every n-th image (run n processes in parallel, then merge).
const fs = require('fs');
const path = require('path');
const jpeg = require('jpeg-js');

// Node's fetch has no file:// support; Human loads its models with fetch.
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, opts) => {
  const u = String(url);
  if (!u.startsWith('file://')) return realFetch(url, opts);
  return new Response(fs.readFileSync(u.slice('file://'.length).replace(/\\\//g, '/')));
};

const [, , engine, imagesDir, outFile, pairsFile] = process.argv;
if (!['v2', 'v3'].includes(engine) || !imagesDir || !outFile) {
  console.error('usage: node embed.cjs <v2|v3> <imagesDir> <out.json> [pairs.txt]');
  process.exit(1);
}
const LIB_MODELS = path.resolve(__dirname, '../../projects/ngx-face-id/models');
const WASM_DIR = path.join(__dirname, 'node_modules/@tensorflow/tfjs-backend-wasm/dist/');

function listImages() {
  if (pairsFile) {
    const img = (n, i) => `${n}/${n}_${String(i).padStart(4, '0')}.jpg`;
    const lines = fs.readFileSync(pairsFile, 'utf8').trim().split(/\r?\n/).slice(1);
    return [
      ...new Set(
        lines
          .map((l) => l.split('\t'))
          .flatMap((p) => (p.length === 3 ? [img(p[0], +p[1]), img(p[0], +p[2])] : [img(p[0], +p[1]), img(p[2], +p[3])])),
      ),
    ];
  }
  return fs
    .readdirSync(imagesDir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .flatMap((d) =>
      fs
        .readdirSync(path.join(imagesDir, d.name))
        .filter((f) => /\.jpe?g$/i.test(f))
        .map((f) => `${d.name}/${f}`),
    );
}

function decode(tf, file) {
  const raw = jpeg.decode(fs.readFileSync(file), { useTArray: true, formatAsRGBA: false });
  return tf.tensor3d(raw.data, [raw.height, raw.width, 3], 'int32');
}

// Same as faceAlignment in projects/ngx-face-id/src/lib/face-liveness/face-recognition-net.ts:
// dlib's mean face (68-point numbering, 0..1) in a 150x150 chip with padding 0.25.
const SIZE = 150, PAD = 0.25;
const chip = (v) => ((v + PAD) / (1 + 2 * PAD)) * SIZE;
const ALIGN_POINTS = [
  { mesh: 33, x: chip(0.121737), y: chip(0.216423) },  // 36
  { mesh: 133, x: chip(0.334606), y: chip(0.231733) }, // 39
  { mesh: 362, x: chip(0.645647), y: chip(0.231733) }, // 42
  { mesh: 263, x: chip(0.858516), y: chip(0.216423) }, // 45
  { mesh: 2, x: chip(0.490127), y: chip(0.628106) },   // 33
];
function faceAlignment(mesh) {
  const src = ALIGN_POINTS.map((p) => mesh[p.mesh]);
  const n = src.length;
  let sx = 0, sy = 0, dx = 0, dy = 0;
  src.forEach(([x, y], i) => { sx += x; sy += y; dx += ALIGN_POINTS[i].x; dy += ALIGN_POINTS[i].y; });
  sx /= n; sy /= n; dx /= n; dy /= n;
  let a = 0, b = 0, d = 0;
  src.forEach(([x0, y0], i) => {
    const x = x0 - sx, y = y0 - sy, u = ALIGN_POINTS[i].x - dx, v = ALIGN_POINTS[i].y - dy;
    a += x * u + y * v; b += x * v - y * u; d += x * x + y * y;
  });
  if (d <= 0) return null;
  a /= d; b /= d;
  return { a, b, tx: dx - (a * sx - b * sy), ty: dy - (b * sx + a * sy) };
}
function alignedChip(tf, image, { a, b, tx, ty }) {
  const det = a * a + b * b, ia = a / det, ib = -b / det;
  const inverse = tf.tensor2d([[ia, -ib, -(ia * tx - ib * ty), ib, ia, -(ib * tx + ia * ty), 0, 0]]);
  const out = tf.image.transform(image, inverse, 'bilinear', 'constant', 0, [SIZE, SIZE]);
  inverse.dispose();
  return out;
}

async function createEmbedder() {
  const tf = require('@tensorflow/tfjs');
  require('@tensorflow/tfjs-backend-wasm').setWasmPaths(WASM_DIR);
  const faceapi = require('@vladmandic/face-api/dist/face-api.node-wasm.js');

  if (engine === 'v2') {
    await tf.setBackend('wasm');
    await tf.ready();
    // 2.x models: @vladmandic/face-api ships the same weights as face-api.js 0.22
    const dir = path.join(__dirname, 'node_modules/@vladmandic/face-api/model');
    await faceapi.nets.ssdMobilenetv1.loadFromDisk(dir);
    await faceapi.nets.faceLandmark68Net.loadFromDisk(dir);
    await faceapi.nets.faceRecognitionNet.loadFromDisk(LIB_MODELS);
    return async (file) => {
      const t = decode(tf, file);
      const d = await faceapi.detectSingleFace(t).withFaceLandmarks().withFaceDescriptor();
      tf.dispose(t);
      return d ? Array.from(d.descriptor) : null;
    };
  }

  const { Human } = require(path.join(__dirname, 'node_modules/@vladmandic/human/dist/human.node-wasm.js'));
  const human = new Human({
    backend: 'wasm',
    wasmPath: WASM_DIR,
    modelBasePath: 'file://' + LIB_MODELS + '/',
    debug: false,
    cacheSensitivity: 0,
    face: {
      detector: { modelPath: 'blazeface.json', rotation: true, maxDetected: 1, minConfidence: 0.5 },
      mesh: { modelPath: 'facemesh.json' },
      iris: { enabled: false },
      description: { enabled: false },
      emotion: { enabled: false },
      antispoof: { enabled: false },
      liveness: { enabled: false },
    },
    body: { enabled: false },
    hand: { enabled: false },
    object: { enabled: false },
    gesture: { enabled: false },
    segmentation: { enabled: false },
    filter: { enabled: false },
  });
  await human.load();
  await faceapi.nets.faceRecognitionNet.loadFromDisk(LIB_MODELS);
  return async (file) => {
    const tf = human.tf;
    const t = decode(tf, file);
    const f = (await human.detect(t)).face[0];
    const alignment = f && f.mesh && f.mesh.length >= 468 ? faceAlignment(f.mesh) : null;
    if (!alignment) {
      tf.dispose(t);
      return null;
    }
    const image = tf.expandDims(tf.cast(t, 'float32'), 0);
    const c = alignedChip(tf, image, alignment);
    const face = tf.squeeze(c, [0]);
    const desc = Array.from(await faceapi.nets.faceRecognitionNet.computeFaceDescriptor(face));
    tf.dispose([t, image, c, face]);
    const len = Math.hypot(...desc);
    return desc.map((v) => v / len);
  };
}

(async () => {
  const [si, sn] = (process.env.SHARD || '0/1').split('/').map(Number);
  const files = listImages().filter((_, i) => i % sn === si);
  const embed = await createEmbedder();
  const out = fs.existsSync(outFile) ? JSON.parse(fs.readFileSync(outFile, 'utf8')) : {};
  const t0 = Date.now();
  let n = 0;
  for (const f of files) {
    if (f in out) continue;
    out[f] = await embed(path.join(imagesDir, f));
    if (++n % 200 === 0) {
      fs.writeFileSync(outFile, JSON.stringify(out));
      console.log(`${n}/${files.length} ${((Date.now() - t0) / n).toFixed(0)} ms/img`);
    }
  }
  fs.writeFileSync(outFile, JSON.stringify(out));
  const noFace = Object.values(out).filter((v) => v === null).length;
  console.log(`done: ${Object.keys(out).length} images, no face in ${noFace}`);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
