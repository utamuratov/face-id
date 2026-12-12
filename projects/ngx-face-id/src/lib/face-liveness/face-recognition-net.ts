/**
 * face-api.js'ning yuzni tanish tarmog'i (128 o'lchamli descriptor, dlib ResNet-34 asosida),
 * Human'ning TensorFlow.js'i ustida. face-api.js paketi kerak emas: faqat uning og'irliklari
 * (`face_recognition_model-*`) va shu ~100 qator.
 *
 * Nega Human'ning o'z faceres modeli emas: LFW'da o'lchanganda (7701 rasm, 8101 haqiqiy va
 * 2 mln begona juftlik) bir xil FMR'da faceres ko'proq haqiqiy odamni rad etdi (PASS: 57% ga 51%,
 * SHUBHALI: 38% ga 19%). Yuzni Human topib, descriptor'ni shu tarmoq berganda eng yaxshi natija
 * chiqdi va 2.x dagi chegaralar (0.45 / 0.52) o'zgarmay qoldi. Batafsil: README "Natija".
 *
 * Manba: https://github.com/vladmandic/face-api/tree/master/src/faceRecognitionNet (MIT),
 * asli https://github.com/justadudewhohacks/face-api.js (MIT).
 */
import type { Rect } from './liveness-signals';

/** Human'ning `tf` nomlar maydoni (tipi `any` sifatida e'lon qilingan). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Tf = any;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Tensor = any;

/** Tarmoq kirishi: face-api'dagidek 150x150, kvadratga markazlab to'ldirilgan. */
const INPUT_SIZE = 150;
const MEAN_RGB = [122.782, 117.001, 104.298];

// Human facemesh (468 nuqta) dagi ko'z va og'iz konturlari: face-api 68 nuqtali
// landmark'larining 36-41 (chap ko'z), 42-47 (o'ng ko'z) va 48-67 (og'iz) nuqtalari o'rni.
// "Chap/o'ng" kadr bo'yicha (ko'zgusiz).
export const MESH_EYE_LEFT = [33, 7, 163, 144, 145, 153, 154, 155, 133, 173, 157, 158, 159, 160, 161, 246];
export const MESH_EYE_RIGHT = [
  263, 249, 390, 373, 374, 380, 381, 382, 362, 398, 384, 385, 386, 387, 388, 466,
];
export const MESH_MOUTH = [
  61, 146, 91, 181, 84, 17, 314, 405, 321, 375, 291, 409, 270, 269, 267, 0, 37, 39, 40, 185, 78, 95,
  88, 178, 87, 14, 317, 402, 318, 324, 308, 415, 310, 311, 312, 13, 82, 81, 80, 191,
];

type Mesh = readonly (readonly (number | undefined)[])[];

function center(mesh: Mesh, idx: readonly number[]): { x: number; y: number } | null {
  let x = 0;
  let y = 0;
  for (const i of idx) {
    const [px, py] = mesh[i] ?? [];
    if (typeof px !== 'number' || typeof py !== 'number') return null;
    x += px;
    y += py;
  }
  return { x: x / idx.length, y: y / idx.length };
}

/**
 * Descriptor uchun yuz qirqimi: face-api `FaceLandmarks.align()` formulasi, Human mesh'i bilan.
 * Kvadrat: tomoni ko'zlardan og'izgacha o'rtacha masofa / 0.45, markazi ko'zlar va og'iz
 * o'rtasidan (x: 0.5, y: 0.43). Kadr chegarasidan chiqqan qismi kesiladi.
 * Mesh to'liq bo'lmasa yoki qirqim bo'sh bo'lsa null.
 */
export function alignedFaceRect(mesh: Mesh | undefined, imageWidth: number, imageHeight: number): Rect | null {
  if (!mesh) return null;
  const le = center(mesh, MESH_EYE_LEFT);
  const re = center(mesh, MESH_EYE_RIGHT);
  const mo = center(mesh, MESH_MOUTH);
  if (!le || !re || !mo) return null;

  const toMouth = (p: { x: number; y: number }) => Math.hypot(mo.x - p.x, mo.y - p.y);
  const size = Math.floor((toMouth(le) + toMouth(re)) / 2 / 0.45);
  const refX = (le.x + re.x + mo.x) / 3;
  const refY = (le.y + re.y + mo.y) / 3;
  const x = Math.floor(Math.max(0, refX - 0.5 * size));
  const y = Math.floor(Math.max(0, refY - 0.43 * size));
  const width = Math.min(size, imageWidth - x);
  const height = Math.min(size, imageHeight - y);
  if (size <= 0 || width <= 0 || height <= 0) return null;
  return { x, y, width, height };
}

interface ConvLayer {
  filters: Tensor;
  bias: Tensor;
  scaleWeights: Tensor;
  scaleBiases: Tensor;
}
interface Residual {
  conv1: ConvLayer;
  conv2: ConvLayer;
}

const RESIDUALS = [
  'conv32_1',
  'conv32_2',
  'conv32_3',
  'conv64_down',
  'conv64_1',
  'conv64_2',
  'conv64_3',
  'conv128_down',
  'conv128_1',
  'conv128_2',
  'conv256_down',
  'conv256_1',
  'conv256_2',
  'conv256_down_out',
] as const;

export class FaceRecognitionNet {
  private constructor(
    private readonly tf: Tf,
    private readonly convDownParams: ConvLayer,
    private readonly residuals: Record<(typeof RESIDUALS)[number], Residual>,
    private readonly fc: Tensor,
  ) {}

  /**
   * Og'irliklarni yuklaydi. `fetchBuffer`: URL bo'yicha fayl (kesh bilan bo'lishi mumkin).
   * Fayl nomlari face-api'dagidek: `face_recognition_model-weights_manifest.json` va shard'lar.
   */
  static async load(
    tf: Tf,
    baseUrl: string,
    fetchBuffer: (url: string) => Promise<ArrayBuffer>,
  ): Promise<FaceRecognitionNet> {
    const manifestBuffer = await fetchBuffer(`${baseUrl}/face_recognition_model-weights_manifest.json`);
    const manifest = JSON.parse(new TextDecoder().decode(manifestBuffer));
    const loadWeights = tf.io.weightsLoaderFactory((paths: string[]) =>
      Promise.all(paths.map((p) => fetchBuffer(p))),
    );
    const map: Record<string, Tensor> = await loadWeights(manifest, baseUrl);

    const need = (name: string, rank: number) => {
      const t = map[name];
      if (!t || t.rank !== rank) {
        throw new Error(`face_recognition_model: ${name} topilmadi`);
      }
      return t;
    };
    const conv = (prefix: string): ConvLayer => ({
      filters: need(`${prefix}/conv/filters`, 4),
      bias: need(`${prefix}/conv/bias`, 1),
      scaleWeights: need(`${prefix}/scale/weights`, 1),
      scaleBiases: need(`${prefix}/scale/biases`, 1),
    });
    const residuals = Object.fromEntries(
      RESIDUALS.map((name) => [name, { conv1: conv(`${name}/conv1`), conv2: conv(`${name}/conv2`) }]),
    ) as Record<(typeof RESIDUALS)[number], Residual>;

    return new FaceRecognitionNet(tf, conv('conv32_down'), residuals, need('fc', 2));
  }

  /** `rect` qirqimidan 128 o'lchamli descriptor. Masofa: oddiy euclidean (normallashtirilmaydi). */
  async descriptor(input: HTMLImageElement | HTMLCanvasElement | HTMLVideoElement, rect: Rect): Promise<Float32Array> {
    const pixels: Tensor = this.tf.browser.fromPixels(input);
    try {
      return await this.descriptorFromPixels(pixels, rect);
    } finally {
      pixels.dispose();
    }
  }

  /** {@link descriptor}, rasm o'rniga [h, w, 3] tensor bilan (Node'da tekshirish uchun ham). */
  async descriptorFromPixels(pixels: Tensor, rect: Rect): Promise<Float32Array> {
    const tf = this.tf;
    const out: Tensor = tf.tidy(() => {
      const crop = tf.slice(pixels, [rect.y, rect.x, 0], [rect.height, rect.width, 3]);
      return this.forward(this.toInput(tf.expandDims(tf.cast(crop, 'float32'), 0)));
    });
    try {
      return Float32Array.from(await out.data());
    } finally {
      out.dispose();
    }
  }

  /** face-api `NetInput.toBatchTensor(150, true)` + `normalize`: kvadratga markazlab to'ldirish, 150x150, o'rtacha rangni ayirish. */
  private toInput(x: Tensor): Tensor {
    const tf = this.tf;
    const [, height, width] = x.shape as number[];
    if (height !== width) {
      const diff = Math.abs(height - width);
      const append = Math.round(diff * 0.5);
      const prepend = diff - append;
      const axis = height > width ? 2 : 1;
      const pad = (amount: number) => {
        const shape = [...x.shape];
        shape[axis] = amount;
        return tf.fill(shape, 0, 'float32');
      };
      x = tf.concat(prepend ? [pad(prepend), x, pad(append)] : [x, pad(append)], axis);
    }
    if (x.shape[1] !== INPUT_SIZE || x.shape[2] !== INPUT_SIZE) {
      x = tf.image.resizeBilinear(x, [INPUT_SIZE, INPUT_SIZE], false, false);
    }
    return tf.div(tf.sub(x, tf.tensor1d(MEAN_RGB)), 255);
  }

  private convLayer(x: Tensor, p: ConvLayer, strides: number, relu: boolean, padding: 'same' | 'valid'): Tensor {
    const tf = this.tf;
    let out = tf.conv2d(x, p.filters, [strides, strides], padding);
    out = tf.add(out, p.bias);
    out = tf.add(tf.mul(out, p.scaleWeights), p.scaleBiases);
    return relu ? tf.relu(out) : out;
  }

  private residual(x: Tensor, p: Residual): Tensor {
    const tf = this.tf;
    let out = this.convLayer(x, p.conv1, 1, true, 'same');
    out = this.convLayer(out, p.conv2, 1, false, 'same');
    return tf.relu(tf.add(out, x));
  }

  private residualDown(x: Tensor, p: Residual): Tensor {
    const tf = this.tf;
    let out = this.convLayer(x, p.conv1, 2, true, 'valid');
    out = this.convLayer(out, p.conv2, 1, false, 'same');

    let pooled = tf.avgPool(x, 2, 2, 'valid');
    const zeros = tf.zeros(pooled.shape);
    const isPad = pooled.shape[3] !== out.shape[3];
    const isAdjustShape = pooled.shape[1] !== out.shape[1] || pooled.shape[2] !== out.shape[2];

    if (isAdjustShape) {
      const padX = [...out.shape];
      padX[1] = 1;
      out = tf.concat([out, tf.zeros(padX)], 1);
      const padY = [...out.shape];
      padY[2] = 1;
      out = tf.concat([out, tf.zeros(padY)], 2);
    }

    pooled = isPad ? tf.concat([pooled, zeros], 3) : pooled;
    return tf.relu(tf.add(pooled, out));
  }

  private forward(input: Tensor): Tensor {
    const tf = this.tf;
    const r = this.residuals;
    let out = this.convLayer(input, this.convDownParams, 2, true, 'valid');
    out = tf.maxPool(out, 3, 2, 'valid');

    out = this.residual(out, r.conv32_1);
    out = this.residual(out, r.conv32_2);
    out = this.residual(out, r.conv32_3);

    out = this.residualDown(out, r.conv64_down);
    out = this.residual(out, r.conv64_1);
    out = this.residual(out, r.conv64_2);
    out = this.residual(out, r.conv64_3);

    out = this.residualDown(out, r.conv128_down);
    out = this.residual(out, r.conv128_1);
    out = this.residual(out, r.conv128_2);

    out = this.residualDown(out, r.conv256_down);
    out = this.residual(out, r.conv256_1);
    out = this.residual(out, r.conv256_2);
    out = this.residualDown(out, r.conv256_down_out);

    const globalAvg = tf.mean(out, [1, 2]);
    return tf.squeeze(tf.matMul(globalAvg, this.fc));
  }
}
