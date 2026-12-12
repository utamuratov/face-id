/**
 * face-api.js'ning yuzni tanish tarmog'i (128 o'lchamli descriptor, dlib ResNet-34 asosida),
 * Human'ning TensorFlow.js'i ustida. face-api.js paketi kerak emas: faqat uning og'irliklari
 * (`face_recognition_model-*`) va shu ~100 qator.
 *
 * Nega Human'ning o'z faceres modeli emas: LFW'da o'lchanganda (7701 rasm, 8101 haqiqiy va
 * 29.6 mln begona juftlik) bir xil FMR'da faceres ko'proq haqiqiy odamni rad etdi. Yuzni Human
 * topib, dlib uslubida tekislab, descriptor'ni shu tarmoq berganda eng yaxshi natija chiqdi.
 * Batafsil: README "Chegaralar qanday tanlangan".
 *
 * Manba: https://github.com/vladmandic/face-api/tree/master/src/faceRecognitionNet (MIT),
 * asli https://github.com/justadudewhohacks/face-api.js (MIT).
 */
/** Human'ning `tf` nomlar maydoni (tipi `any` sifatida e'lon qilingan). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Tf = any;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Tensor = any;

/** Tarmoq kirishi: 150x150 tekislangan yuz. */
const INPUT_SIZE = 150;
const MEAN_RGB = [122.782, 117.001, 104.298];

/**
 * Tekislash shabloni: dlib `get_face_chip_details(det, 150, 0.25)` dagi o'rtacha yuz shakli
 * (68 nuqtali raqamlash, 0..1) va unga mos Human facemesh nuqtalari. Model aynan shunday
 * tekislangan rasmlarda o'qitilgan: ko'zlar gorizontal, yuz 150x150 ichida bir xil o'rinda.
 * face-api'ning qirqimi yuzni aylantirmasdi; bu tekislash LFW'da bir xil FMR'da haqiqiy
 * odamni rad etishni kamaytirdi (README "Chegaralar qanday tanlangan").
 * "Chap/o'ng" kadr bo'yicha (ko'zgusiz).
 */
const CHIP_PADDING = 0.25;
const chipPoint = (v: number) => ((v + CHIP_PADDING) / (1 + 2 * CHIP_PADDING)) * INPUT_SIZE;
export const ALIGN_POINTS: readonly { mesh: number; x: number; y: number }[] = [
  { mesh: 33, x: chipPoint(0.121737), y: chipPoint(0.216423) }, // 36: ko'zning tashqi burchagi (chapdagi)
  { mesh: 133, x: chipPoint(0.334606), y: chipPoint(0.231733) }, // 39: ko'zning ichki burchagi (chapdagi)
  { mesh: 362, x: chipPoint(0.645647), y: chipPoint(0.231733) }, // 42: ko'zning ichki burchagi (o'ngdagi)
  { mesh: 263, x: chipPoint(0.858516), y: chipPoint(0.216423) }, // 45: ko'zning tashqi burchagi (o'ngdagi)
  { mesh: 2, x: chipPoint(0.490127), y: chipPoint(0.628106) }, // 33: burun osti
];

type Mesh = readonly (readonly (number | undefined)[])[];

/**
 * O'xshashlik almashtirishi (masshtab + burish + siljitish): rasm nuqtasi (x, y) qirqimda
 * (a·x − b·y + tx, b·x + a·y + ty) ga tushadi.
 */
export interface FaceAlignment {
  a: number;
  b: number;
  tx: number;
  ty: number;
}

/**
 * Mesh'dagi {@link ALIGN_POINTS} ni shablonga eng kichik kvadratlar usulida olib boradigan
 * almashtirish (dlib'dagidek). Mesh to'liq bo'lmasa null.
 */
export function faceAlignment(mesh: Mesh | undefined): FaceAlignment | null {
  if (!mesh) return null;
  const src: [number, number][] = [];
  for (const p of ALIGN_POINTS) {
    const [x, y] = mesh[p.mesh] ?? [];
    if (typeof x !== 'number' || typeof y !== 'number' || !isFinite(x) || !isFinite(y)) return null;
    src.push([x, y]);
  }
  const n = src.length;
  let sx = 0, sy = 0, dx = 0, dy = 0;
  src.forEach(([x, y], i) => {
    sx += x;
    sy += y;
    dx += ALIGN_POINTS[i].x;
    dy += ALIGN_POINTS[i].y;
  });
  sx /= n;
  sy /= n;
  dx /= n;
  dy /= n;
  let a = 0, b = 0, d = 0;
  src.forEach(([x0, y0], i) => {
    const x = x0 - sx;
    const y = y0 - sy;
    const u = ALIGN_POINTS[i].x - dx;
    const v = ALIGN_POINTS[i].y - dy;
    a += x * u + y * v;
    b += x * v - y * u;
    d += x * x + y * y;
  });
  if (d <= 0) return null;
  a /= d;
  b /= d;
  return { a, b, tx: dx - (a * sx - b * sy), ty: dy - (b * sx + a * sy) };
}

/** Uzunligi 1 ga keltirilgan vektor. Nol vektor o'zgarmaydi. */
export function toUnitLength(v: Float32Array): Float32Array {
  let sum = 0;
  for (const x of v) sum += x * x;
  const len = Math.sqrt(sum);
  return len > 0 ? v.map((x) => x / len) : v;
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

  /**
   * Tekislangan yuzdan 128 o'lchamli descriptor, uzunligi 1 ga keltirilgan. Ikki descriptor
   * orasidagi euclidean masofa 0..2 oralig'ida (cosine o'xshashlik bilan bir xil tartib):
   * LFW'da bu xom masofadan kamroq haqiqiy odamni rad etdi.
   */
  async descriptor(
    input: HTMLImageElement | HTMLCanvasElement | HTMLVideoElement,
    alignment: FaceAlignment,
  ): Promise<Float32Array> {
    const pixels: Tensor = this.tf.browser.fromPixels(input);
    try {
      return await this.descriptorFromPixels(pixels, alignment);
    } finally {
      pixels.dispose();
    }
  }

  /** {@link descriptor}, rasm o'rniga [h, w, 3] tensor bilan (Node'da tekshirish uchun ham). */
  async descriptorFromPixels(pixels: Tensor, alignment: FaceAlignment): Promise<Float32Array> {
    const tf = this.tf;
    const out: Tensor = tf.tidy(() => {
      const image = tf.expandDims(tf.cast(pixels, 'float32'), 0);
      return this.forward(this.toInput(this.chip(image, alignment)));
    });
    try {
      return toUnitLength(Float32Array.from(await out.data()));
    } finally {
      out.dispose();
    }
  }

  /** 150x150 tekislangan qirqim (dlib face chip). Rasmdan tashqari joy qora. */
  private chip(image: Tensor, { a, b, tx, ty }: FaceAlignment): Tensor {
    const tf = this.tf;
    // tf.image.transform qirqim nuqtasidan rasm nuqtasiga teskari almashtirishni oladi
    const det = a * a + b * b;
    const ia = a / det;
    const ib = -b / det;
    const inverse = tf.tensor2d([[ia, -ib, -(ia * tx - ib * ty), ib, ia, -(ib * tx + ia * ty), 0, 0]]);
    return tf.image.transform(image, inverse, 'bilinear', 'constant', 0, [INPUT_SIZE, INPUT_SIZE]);
  }

  /** face-api `normalize`: o'rtacha rangni ayirib, 255 ga bo'lish. */
  private toInput(x: Tensor): Tensor {
    const tf = this.tf;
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
