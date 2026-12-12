import { inject, Injectable, signal } from '@angular/core';
import { NGX_FACE_ID_CONFIG } from '@utamuratov/ngx-face-id/config';
import { defer, Observable } from 'rxjs';
import { faceAlignment, FaceRecognitionNet } from './face-recognition-net';
import { euclideanDistance, HumanEngine } from './human-engine';

export type FaceVerifyStatus = 'PASS' | 'SHUBHALI' | 'FAIL';

/**
 * Qaror chegaralari: uzunligi 1 ga keltirilgan 128 o'lchamli descriptor'lar orasidagi euclidean
 * masofa (0..2). 3.0 da yuz dlib uslubida tekislanadi va descriptor normallanadi, shuning uchun
 * masofalar 2.x dagidan kichik. Chegaralar LFW'da 2.x dagi FMR'ga teng qilib tanlandi
 * (begona odam o'tishi o'zgarmadi), haqiqiy odamni rad etish (FNMR) esa kamaydi.
 * Batafsil: README "Chegaralar qanday tanlangan".
 * O'zgartirish tekshiruvdan kim o'tishini o'zgartiradi: faqat major versiyada.
 */
export const FACE_VERIFY_THRESHOLDS = {
  /**
   * Shundan kichik bo'lsa PASS: verify$ da ikki rasm orasidagi masofa, verifyMultiple$ da eng
   * yaqin kadr. Faqat PASS kirishga ruxsat beradi.
   */
  pass: 0.325,
  /** Shundan kichik bo'lsa SHUBHALI (xabar sifatida), aks holda FAIL. */
  doubt: 0.37,
  /** Shundan uzoq kadrlarning eng yomoni veryStrangeFaceOrderIndex bo'ladi. */
  strange: 0.39,
  /** distanceToSimilarity: shu masofa va undan yaqin 100% o'xshashlik (haqiqiy juftlarning eng yaxshi ~3%). */
  fullSimilarity: 0.2,
  /** distanceToSimilarity: shu masofa va undan uzoq 0% o'xshashlik (begona odamlarning ko'pchiligi). */
  zeroSimilarity: 0.5,
} as const;

/**
 * O'xshashlik foizi qarorga bog'langan: PASS doim shundan yuqori yoki teng, SHUBHALI
 * `doubt`..`pass − 1`, FAIL `doubt` dan past. Foiz faqat ko'rsatish uchun, qaror masofa bo'yicha.
 */
export const FACE_SIMILARITY_BANDS = { pass: 80, doubt: 60 } as const;

export interface FaceVerifyResult {
  distance: number;
  /** Ko'rsatish uchun foiz (0..100), qaror chiqargan masofadan: PASS ≥ 80, SHUBHALI 60–79, FAIL < 60. */
  similarity: number;
  status: FaceVerifyStatus;
  verySimilarFaceOrderIndex?: number;
  verySimilarFaceDistance?: number;
  veryStrangeFaceOrderIndex?: number;
  maxStrangeFaceDistance?: number;
  avgDistance?: number;
  details?: {
    distances: number[];
    similarities: number[];
    /**
     * verifyMultiple$ da: har bir masofa qaysi kadrga tegishli (kadrlar tartibida, 0 dan).
     * Yuz topilmagan kadr o'tkazib yuboriladi, shuning uchun bu ro'yxat kadrlardan qisqa bo'lishi mumkin.
     */
    frameIndexes?: number[];
  };
}

@Injectable({ providedIn: 'root' })
export class FaceIdService {
  private config = inject(NGX_FACE_ID_CONFIG);
  private engine = inject(HumanEngine);

  faceRecognationResult = signal<{
    similarity?: number;
    distance?: number;
    isChecking: boolean;
  } | null>(null);

  isLoadedModels = false;
  private recognitionPromise?: Promise<FaceRecognitionNet>;

  /**
   * Human va yuzni tanish modellarini (~10 MB) yuklaydi. Har chaqirilganda bir xil promise
   * qaytaradi; xato bo'lsa keyingi chaqiruv qayta urinadi.
   */
  async loadModels(): Promise<void> {
    if (this.isLoadedModels) return;
    await this.recognition();
    this.isLoadedModels = true;
  }

  private recognition(): Promise<FaceRecognitionNet> {
    this.recognitionPromise ??= this.engine
      .load()
      .then((human) => {
        this.deleteUnusedModels();
        return FaceRecognitionNet.load(human.tf, this.config.modelsUrl, (url) =>
          this.cachedFetch(url).then((res) => res.arrayBuffer()),
        );
      })
      .catch((error) => {
        this.recognitionPromise = undefined;
        throw error;
      });
    return this.recognitionPromise;
  }

  // Yuzni tanish og'irliklari (~6 MB) Cache Storage'da. 2.x dagi kesh nomi saqlangan: og'irliklar
  // o'sha, 2.x foydalanuvchilari ularni qayta yuklamaydi. O'zgarsa versiyani oshiring: eski kesh o'chiriladi.
  private static readonly MODELS_CACHE = 'face-api-models-v1';

  private async cachedFetch(url: string): Promise<Response> {
    if (typeof caches === 'undefined') {
      return this.fetchOrThrow(url);
    }

    let cache: Cache;
    try {
      cache = await caches.open(FaceIdService.MODELS_CACHE);
      const cached = await cache.match(url);
      if (cached) {
        return cached;
      }
    } catch {
      return this.fetchOrThrow(url);
    }

    const response = await this.fetchOrThrow(url);
    cache.put(url, response.clone()).catch(() => undefined);
    this.deleteOldModelCaches();
    return response;
  }

  private async fetchOrThrow(url: string): Promise<Response> {
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(`Model yuklanmadi: (${response.status}) ${url}`);
    }
    return response;
  }

  /**
   * 2.x shu keshga detektor modellarini ham yozgan (~6 MB). 3.0 da yuzni Human topadi, ular
   * ishlatilmaydi: foydalanuvchi qurilmasida joy egallamasligi uchun o'chiriladi.
   */
  private deleteUnusedModels() {
    if (typeof caches === 'undefined') return;
    const unused = /(tiny_face_detector|ssd_mobilenetv1|face_landmark_68|mtcnn|face_expression|age_gender)_/;
    caches
      .open(FaceIdService.MODELS_CACHE)
      .then(async (cache) => {
        for (const request of await cache.keys()) {
          if (unused.test(request.url)) await cache.delete(request);
        }
      })
      .catch(() => undefined);
  }

  private deleteOldModelCaches() {
    caches
      .keys()
      .then((keys) =>
        keys
          .filter((key) => key.startsWith('face-api-models-') && key !== FaceIdService.MODELS_CACHE)
          .forEach((key) => caches.delete(key)),
      )
      .catch(() => undefined);
  }

  /**
   * Rasmdagi yuz descriptor'i (128 o'lcham, uzunligi 1). Yuzni Human topadi, dlib uslubida
   * tekislanadi, descriptor'ni face-api'ning yuzni tanish tarmog'i beradi.
   * 2.x da saqlangan descriptor'lar bilan solishtirib bo'lmaydi: ularni qayta hisoblang.
   * Yuz bo'lmasa Error('Yuz topilmadi').
   */
  async getDescriptor(img: HTMLImageElement | HTMLCanvasElement): Promise<Float32Array> {
    const net = await this.recognition();
    // Rasm asl o'lchamida: <img> sahifada kichik ko'rsatilsa ham detektor va qirqim bir xil piksellarda
    const canvas = toCanvas(img);
    const face = await this.engine.detect(canvas, { antispoof: false });
    const alignment = faceAlignment(face?.mesh);
    if (!alignment) {
      throw new Error('Yuz topilmadi');
    }
    return net.descriptor(canvas, alignment);
  }

  async compareFaces(oldImg: HTMLImageElement, newImg: HTMLImageElement) {
    const descriptor1 = await this.getDescriptor(oldImg);
    const descriptor2 = await this.getDescriptor(newImg);

    return euclideanDistance(descriptor1, descriptor2);
  }

  /**
   * Masofadan foydalanuvchiga ko'rsatiladigan o'xshashlik foizi (0..100). Chegaralar orasida
   * chiziqli: `fullSimilarity` → 100, `pass` → 80, `doubt` → 60, `zeroSimilarity` → 0.
   * Foiz statusga hech qachon zid chiqmaydi: PASS ≥ 80, SHUBHALI 60–79, FAIL < 60.
   */
  distanceToSimilarity(distance: number): number {
    const t = FACE_VERIFY_THRESHOLDS;
    const bands = FACE_SIMILARITY_BANDS;
    const points: [number, number][] = [
      [t.fullSimilarity, 100],
      [t.pass, bands.pass],
      [t.doubt, bands.doubt],
      [t.zeroSimilarity, 0],
    ];

    let percent = 0;
    if (distance <= points[0][0]) {
      percent = 100;
    } else {
      for (let i = 1; i < points.length; i++) {
        const [d0, p0] = points[i - 1];
        const [d1, p1] = points[i];
        if (distance < d1) {
          percent = p0 + ((distance - d0) / (d1 - d0)) * (p1 - p0);
          break;
        }
      }
    }

    // Yaxlitlash chegarada statusdan oshib ketmasin (masalan, 0.325 → 80 emas, 79)
    let rounded = Math.round(percent);
    const status = this.statusFor(distance);
    if (status !== 'PASS') rounded = Math.min(rounded, bands.pass - 1);
    if (status === 'FAIL') rounded = Math.min(rounded, bands.doubt - 1);
    return rounded;
  }

  verify$(first: HTMLImageElement, second: HTMLImageElement): Observable<FaceVerifyResult> {
    return defer(async () => {
      const distance = await this.compareFaces(first, second);
      const similarity = this.distanceToSimilarity(distance);
      return { distance, similarity, status: this.statusFor(distance) };
    });
  }

  /** Masofa bo'yicha qaror. verify$ va verifyMultiple$ bir xil chegaralar bilan ishlaydi. */
  statusFor(distance: number): FaceVerifyStatus {
    if (distance < FACE_VERIFY_THRESHOLDS.pass) return 'PASS';
    if (distance < FACE_VERIFY_THRESHOLDS.doubt) return 'SHUBHALI';
    return 'FAIL';
  }

  // ---------- ADVANCED USAGE ----------
  async getReferenceDescriptor(img: HTMLImageElement) {
    return this.getDescriptor(img);
  }

  async compareMultiple(reference: Float32Array, liveDescriptors: Float32Array[]) {
    const distances = liveDescriptors.map((d) => euclideanDistance(reference, d));

    return distances;
  }

  evaluate(distances: number[]): FaceVerifyResult {
    const similarities = distances.map((d) => this.distanceToSimilarity(d));

    const minDistance = Math.min(...distances);
    const avgDistance = distances.reduce((a, b) => a + b, 0) / distances.length;

    let verySimilarFaceOrderIndex = 0;
    let verySimilarFaceDistance = Number.POSITIVE_INFINITY;
    distances.forEach((d, index) => {
      if (d < verySimilarFaceDistance) {
        verySimilarFaceDistance = d;
        verySimilarFaceOrderIndex = index;
      }
    });

    // Qaror eng o'xshash kadr bo'yicha: burilgan yoki xira kadr haqiqiy odamni yiqitmaydi
    const status = this.statusFor(verySimilarFaceDistance);

    // FaceID dan o'ta olmagan eng yomon distance indexi
    let veryStrangeFaceOrderIndex: number | undefined = undefined;
    let maxStrangeFaceDistance: number = FACE_VERIFY_THRESHOLDS.strange;
    distances.forEach((d, index) => {
      if (d >= maxStrangeFaceDistance) {
        maxStrangeFaceDistance = d;
        veryStrangeFaceOrderIndex = index;
      }
    });

    return {
      distance: minDistance,
      // Foiz qaror chiqargan (eng yaqin) kadrdan: status bilan doim mos
      similarity: this.distanceToSimilarity(verySimilarFaceDistance),
      status,
      verySimilarFaceOrderIndex,
      verySimilarFaceDistance,
      veryStrangeFaceOrderIndex,
      maxStrangeFaceDistance,
      avgDistance,
      details: { distances, similarities },
    };
  }

  /**
   * {@link evaluate} kadrlar bo'yicha: `null` (yuz topilmagan kadr) o'tkazib yuboriladi.
   * verySimilarFaceOrderIndex, veryStrangeFaceOrderIndex va details.frameIndexes kadrlarning
   * asl tartibidagi indekslar. Hech bir kadrda yuz bo'lmasa: Error('Yuz topilmadi').
   */
  evaluateFrames(frameDistances: (number | null)[]): FaceVerifyResult {
    const frameIndexes = frameDistances.flatMap((d, i) => (d === null ? [] : [i]));
    if (!frameIndexes.length) {
      throw new Error('Yuz topilmadi');
    }

    const result = this.evaluate(frameIndexes.map((i) => frameDistances[i]!));
    const toFrame = (k?: number) => (k === undefined ? undefined : frameIndexes[k]);

    return {
      ...result,
      verySimilarFaceOrderIndex: toFrame(result.verySimilarFaceOrderIndex),
      veryStrangeFaceOrderIndex: toFrame(result.veryStrangeFaceOrderIndex),
      details: { ...result.details!, frameIndexes },
    };
  }

  verifyMultiple$(
    referenceImg: HTMLImageElement,
    liveImgs: HTMLImageElement[],
  ): Observable<FaceVerifyResult> {
    return defer(async () => {
      const referenceDesc = await this.getDescriptor(referenceImg);

      // Bitta kadrda yuz topilmasa (masalan, burilgan yuz yoki xira kadr), butun tekshiruv
      // xato bilan tugamasligi kerak: qolgan kadrlar bo'yicha qaror qabul qilinadi.
      const frameDistances: (number | null)[] = [];
      for (const img of liveImgs) {
        const desc = await this.getDescriptor(img).catch(() => null);
        frameDistances.push(desc ? euclideanDistance(referenceDesc, desc) : null);
      }

      return this.evaluateFrames(frameDistances);
    });
  }
}

function toCanvas(img: HTMLImageElement | HTMLCanvasElement): HTMLCanvasElement {
  if (img instanceof HTMLCanvasElement) return img;
  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth || img.width;
  canvas.height = img.naturalHeight || img.height;
  canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvas;
}
