// Descriptors for every image in a folder of person folders (LFW layout: <dir>/<person>/<image>.jpg).
//
//   node embed.cjs <v2|v3> <imagesDir> <out.json> [pairs.txt]
//
// v2: the 2.x pipeline (face-api SSD detector + 68 landmarks + recognition net).
// v3: the 3.0 pipeline (Human finds the face, the same recognition net on the face-api crop from
//     Human's mesh). The library's FaceRecognitionNet port gives identical descriptors (diff 0).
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

// Same as alignedFaceRect in projects/ngx-face-id/src/lib/face-liveness/face-recognition-net.ts
const EYE_L = [33, 7, 163, 144, 145, 153, 154, 155, 133, 173, 157, 158, 159, 160, 161, 246];
const EYE_R = [263, 249, 390, 373, 374, 380, 381, 382, 362, 398, 384, 385, 386, 387, 388, 466];
const MOUTH = [61, 146, 91, 181, 84, 17, 314, 405, 321, 375, 291, 409, 270, 269, 267, 0, 37, 39, 40, 185,
  78, 95, 88, 178, 87, 14, 317, 402, 318, 324, 308, 415, 310, 311, 312, 13, 82, 81, 80, 191];
function alignedFaceRect(mesh, W, H) {
  const center = (idx) => {
    let x = 0, y = 0;
    for (const i of idx) { x += mesh[i][0]; y += mesh[i][1]; }
    return { x: x / idx.length, y: y / idx.length };
  };
  const le = center(EYE_L), re = center(EYE_R), mo = center(MOUTH);
  const d = (p) => Math.hypot(mo.x - p.x, mo.y - p.y);
  const size = Math.floor((d(le) + d(re)) / 2 / 0.45);
  const x = Math.floor(Math.max(0, (le.x + re.x + mo.x) / 3 - 0.5 * size));
  const y = Math.floor(Math.max(0, (le.y + re.y + mo.y) / 3 - 0.43 * size));
  const width = Math.min(size, W - x), height = Math.min(size, H - y);
  return size > 0 && width > 0 && height > 0 ? { x, y, width, height } : null;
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
    const t = decode(human.tf, file);
    const f = (await human.detect(t)).face[0];
    const rect = f && f.mesh && f.mesh.length >= 468 ? alignedFaceRect(f.mesh, t.shape[1], t.shape[0]) : null;
    if (!rect) {
      human.tf.dispose(t);
      return null;
    }
    const crop = human.tf.slice3d(t, [rect.y, rect.x, 0], [rect.height, rect.width, 3]);
    const desc = await faceapi.nets.faceRecognitionNet.computeFaceDescriptor(crop);
    human.tf.dispose([t, crop]);
    return Array.from(desc);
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
