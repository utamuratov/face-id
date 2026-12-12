import { inject, Injectable, signal } from '@angular/core';
import { NGX_FACE_ID_CONFIG } from '@utamuratov/ngx-face-id/config';
import type { Config, FaceResult, Human } from '@vladmandic/human';

/** Human qabul qiladigan kirish: kamera kadri yoki rasm. */
export type FaceInput = HTMLVideoElement | HTMLImageElement | HTMLCanvasElement;

/**
 * Paket bilan keladigan Human modellari: shulardan boshqasi yuklanmaydi.
 * Yuzni tanish (descriptor) Human'ning faceres modeli emas: face-recognition-net.ts ga qarang.
 */
export const HUMAN_MODELS = {
  detector: 'blazeface.json',
  mesh: 'facemesh.json',
  antispoof: 'antispoof.json',
  liveness: 'liveness.json',
} as const;

/**
 * Bitta Human instance: liveness ham, verify ham shundan foydalanadi (modellar bir marta yuklanadi).
 *
 * Human `detect(input, config)`dagi config'ni o'zining umumiy config'iga qo'shib qo'yadi, ya'ni
 * u keyingi chaqiruvlarda ham qoladi. Shuning uchun har chaqiruv o'z sozlamasini to'liq beradi va
 * chaqiruvlar navbat bilan bajariladi: liveness kadri va verify bir-birining sozlamasini buzmaydi.
 */
@Injectable({ providedIn: 'root' })
export class HumanEngine {
  private config = inject(NGX_FACE_ID_CONFIG);
  private humanPromise?: Promise<Human>;
  private queue: Promise<unknown> = Promise.resolve();

  private progress = signal<number | null>(null);
  /**
   * Yuklanish ulushi 0..1 (Human kodi va modellari); yuklanmayotgan bo'lsa null.
   * Birinchi tashrifda ~4 MB yuklanadi, keyin IndexedDB'dan tez o'qiladi.
   */
  readonly loadProgress = this.progress.asReadonly();
  private isLoaded = signal(false);
  /** Human tayyor: modellar yuklangan va WebGL shader'lari tayyorlangan. */
  readonly loaded = this.isLoaded.asReadonly();

  /** Human va modellarni yuklaydi. Har chaqirilganda bir xil promise; xato bo'lsa keyingisi qayta urinadi. */
  load(): Promise<Human> {
    this.humanPromise ??= this.create().catch((error) => {
      this.humanPromise = undefined;
      throw error;
    });
    return this.humanPromise;
  }

  /**
   * Bitta yuzni topadi (quti, 468 nuqtali mesh). `antispoof`: anti-spoof va liveness ballari ham.
   * Yuz bo'lmasa undefined.
   */
  detect(input: FaceInput, opts: { antispoof: boolean }): Promise<FaceResult | undefined> {
    const run = async () => {
      const human = await this.load();
      const result = await human.detect(input, {
        face: {
          antispoof: { enabled: opts.antispoof },
          liveness: { enabled: opts.antispoof },
        },
      } as Partial<Config>);
      return result.face[0];
    };
    const next = this.queue.then(run, run);
    this.queue = next.catch(() => undefined);
    return next;
  }

  private async create(): Promise<Human> {
    this.progress.set(0);
    let timer: ReturnType<typeof setInterval> | undefined;
    try {
      // Dinamik import: Human va TensorFlow.js (~320 KB gzip) faqat kamera yoki verify kerak bo'lganda
      const { Human } = await import('@vladmandic/human');
      const human = new Human(this.humanConfig());
      timer = setInterval(() => {
        // Kesh yo'q bo'lsa yuklash vaqtining asosiy qismi shu; shader tayyorlash uchun 5% qoldiriladi
        const loaded = human.models.stats().percentageLoaded || 0;
        this.progress.set(Math.min(0.95, loaded * 0.95));
      }, 200);
      await human.load();
      clearInterval(timer);
      this.progress.set(0.95);
      // Birinchi detect telefonda WebGL shader'larini 1-3 soniya tayyorlaydi. Buni yuklanish paytida
      // qilamiz: aks holda odam ovalga qarab turganda hech narsa bo'lmayotgandek ko'rinardi.
      await human.warmup({ warmup: 'face' } as Partial<Config>).catch(() => undefined);
      this.isLoaded.set(true);
      return human;
    } finally {
      clearInterval(timer);
      this.progress.set(null);
    }
  }

  private humanConfig(): Partial<Config> {
    return {
      modelBasePath: this.config.modelsUrl + '/',
      // WebGL: hamma telefonda bor va barqaror. Standart holda Human avval WebGPU'ni sinab ko'radi,
      // u ko'p qurilmada yo'q yoki chala ishlaydi.
      backend: 'webgl',
      // Human modellari IndexedDB'da saqlanadi: ikkinchi tashrifda serverdan qayta yuklanmaydi
      cacheModels: true,
      debug: false,
      warmup: 'none',
      // Kadrlar orasida natijani qayta ishlatmaslik: har kadr (va har rasm) yangidan tekshiriladi.
      // Liveness 300 ms da bir kadr oladi, kesh tezlik bermaydi, lekin eski ballarni qaytarishi mumkin.
      cacheSensitivity: 0,
      filter: { enabled: false },
      face: {
        enabled: true,
        detector: {
          modelPath: HUMAN_MODELS.detector,
          rotation: true,
          maxDetected: 1,
          minConfidence: 0.5,
          return: false,
          skipFrames: 0,
          skipTime: 0,
        },
        mesh: { enabled: true, modelPath: HUMAN_MODELS.mesh },
        attention: { enabled: false },
        iris: { enabled: false },
        description: { enabled: false },
        // load() ikkalasini ham yuklashi uchun yoqilgan; har detect() o'zi kerakligini yoqadi/o'chiradi
        antispoof: { enabled: true, modelPath: HUMAN_MODELS.antispoof, skipFrames: 0, skipTime: 0 },
        liveness: { enabled: true, modelPath: HUMAN_MODELS.liveness, skipFrames: 0, skipTime: 0 },
        emotion: { enabled: false },
        gear: { enabled: false },
      },
      body: { enabled: false },
      hand: { enabled: false },
      object: { enabled: false },
      gesture: { enabled: false },
      segmentation: { enabled: false },
    } as Partial<Config>;
  }
}

export function euclideanDistance(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += (a[i] - b[i]) ** 2;
  return Math.sqrt(sum);
}
