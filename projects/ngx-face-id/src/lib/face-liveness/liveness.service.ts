import { isMobile } from '../utils/is-mobile';
import { computed, Injectable, signal, WritableSignal } from '@angular/core';
import * as faceapi from 'face-api.js';

type Step =
  | 'START'
  | 'CHALLENGE' // Tasodifiy yo'nalishga qarash
  | 'BLINK'
  | 'HEAD'
  | 'HOLD'
  | 'DONE'
  | 'SPOOF_DETECTED'
  | 'MY_ID_FAIL';

type FaceInside = 'FACE_UNSTABLE' | 'OUTSIDE_OVAL' | 'COME_CLOSE' | 'VERY_CLOSE' | 'VALID';

type ChallengeDirection = 'LEFT' | 'RIGHT';
// 'UP' |
// | 'DOWN';

@Injectable({ providedIn: 'root' })
export class LivenessService {
  private step = signal<Step>('START');
  private faceInsideStatus = signal<FaceInside>('OUTSIDE_OVAL');
  currentStep = computed(() => this.step());
  currentFaceInsideStatus = computed(() => this.faceInsideStatus());

  // Challenge yo'nalishi
  private challengeDirection = signal<ChallengeDirection | null>(null);
  currentChallenge = computed(() => this.challengeDirection());

  // Counters
  private missCount = 0;
  private prevBlinkAvg = 0;
  private blinkCount = 0;
  private prevNoseX?: number;
  private holdStart?: number;
  private challengeStartTime?: number;

  // Anti-spoofing
  private previousFrames: ImageData[] = [];
  private readonly FRAME_BUFFER_SIZE = 5;
  private textureVariances: number[] = [];
  private motionVariances: number[] = [];

  private readonly MAX_ATTEMPTS_FACE_UNSTABLE = isMobile() ? 6 : 3;
  private readonly CHALLENGE_TIMEOUT = 5000; // 5 soniya
  // Bitta "yomon" kadr (detektor xatosi, bosh burilganda box siljishi) butun jarayonni
  // boshidan boshlatib yubormasligi uchun: ketma-ket shuncha kadr oval tashqarisida bo'lsa reset.
  private readonly MAX_OUTSIDE_FRAMES = 2;
  // Burilish chegarasi: ko'zlar tashqi burchaklari orasidagi masofaga nisbatan.
  // Piksel emas, nisbat: kamera ruxsati va yuz kattaligidan qat'i nazar bir xil ishlaydi.
  private readonly TURN_RATIO_RIGHT = 0.11;
  private readonly TURN_RATIO_LEFT = 0.15;

  private outsideCount = 0;

  // Har kadrda qayta yaratilmaydi
  private readonly frameCanvas =
    typeof document !== 'undefined' ? document.createElement('canvas') : undefined;
  private readonly detectorOptions = {
    mobile: new faceapi.TinyFaceDetectorOptions({ inputSize: 224, scoreThreshold: 0.4 }),
    desktop: new faceapi.TinyFaceDetectorOptions({ inputSize: 416, scoreThreshold: 0.4 }),
  };

  reset() {
    this.updateFacInsideWithDelay('OUTSIDE_OVAL', 0);
    this.updateStepWithDelay('START', 0);
    this.resetAttempt();
    this.missCount = 0;
    this.outsideCount = 0;
    this.challengeDirection.set(null);
    this.previousFrames = [];
    this.textureVariances = [];
    this.motionVariances = [];
  }

  /**
   * Yangi urinish boshlanganda oldingi urinishdan qolgan hisoblagichlarni tozalash
   * (aks holda, masalan, eski blinkCount keyingi urinishda BLINK ni darhol o'tkazib yuboradi).
   */
  private resetAttempt() {
    this.blinkCount = 0;
    this.prevBlinkAvg = 0;
    this.prevNoseX = undefined;
    this.holdStart = undefined;
    this.challengeStartTime = undefined;
  }

  /**
   * Challenge yo'nalishini generatsiya qilish
   */
  private generateChallenge() {
    const challenges: ChallengeDirection[] = [
      'LEFT',
      'RIGHT',
      // 'UP',
      // 'DOWN'
    ];
    const randomIndex = Math.floor(Math.random() * challenges.length);
    this.challengeDirection.set(challenges[randomIndex]);
    // Taymer shu yerda emas, challenge birinchi marta haqiqatan tekshirilganda
    // (yuz oval ichida, VALID, matn ekranda) boshlanadi: checkChallengeResponse ga qarang.
    this.challengeStartTime = undefined;
  }

  /**
   * Challenge javobini tekshirish
   */
  private checkChallengeResponse(lm: faceapi.FaceLandmarks68): boolean {
    // Har qanday sabab bilan yo'nalish yo'qolgan bo'lsa, CHALLENGE da qotib qolmaslik uchun
    if (!this.challengeDirection()) {
      this.generateChallenge();
    }

    const now = Date.now();
    if (!this.challengeStartTime) {
      this.challengeStartTime = now;
    }

    // Timeout: o'sha challenge ga abadiy qotib qolmasdan, yangi yo'nalish beramiz
    if (now - this.challengeStartTime > this.CHALLENGE_TIMEOUT) {
      this.generateChallenge();
      this.challengeStartTime = now;
      return false;
    }

    const nose = lm.getNose()[3];
    const leftEye = lm.getLeftEye()[0];
    const rightEye = lm.getRightEye()[3];

    const centerX = (leftEye.x + rightEye.x) / 2;
    const eyeDist = Math.abs(rightEye.x - leftEye.x);
    if (eyeDist < 1) return false;
    // const centerY = (leftEye.y + rightEye.y) / 2;

    switch (this.challengeDirection()) {
      case 'RIGHT':
        return nose.x < centerX - eyeDist * this.TURN_RATIO_RIGHT;
      case 'LEFT':
        return nose.x > centerX + eyeDist * this.TURN_RATIO_LEFT;
      // case 'UP':
      //     return nose.y < centerY - threshold;
      // case 'DOWN':
      //     return nose.y > centerY + threshold;
      default:
        return false;
    }
  }

  // ---------- OVAL VA YUZ TEKSHIRUVI ----------

  private isFaceInsideOval(box: faceapi.Box, video: HTMLVideoElement): boolean {
    const vw = video.videoWidth;
    const vh = video.videoHeight;

    const cx = vw / 2;
    const cy = vh / 2;

    const ry = vh * 0.45;
    const rx = ry * (5 / 6);

    const mirrorX = (x: number) => vw - x;

    const points = [
      { x: mirrorX(box.x), y: box.y + box.height / 2 },
      { x: mirrorX(box.x + box.width), y: box.y + box.height / 2 },
      { x: mirrorX(box.x + box.width / 2), y: box.y },
      { x: mirrorX(box.x + box.width / 2), y: box.y + box.height },
    ];

    const inside = points.every(
      (p) => Math.pow((p.x - cx) / rx, 2) + Math.pow((p.y - cy) / ry, 2) <= 1.2,
    );

    if (!inside) {
      this.outsideCount++;
      if (this.outsideCount >= this.MAX_OUTSIDE_FRAMES && this.targetStep !== 'START') {
        // this.step.set('START');
        this.updateStepWithDelay('START');
        this.challengeDirection.set(null);
      }
      this.updateFacInsideWithDelay('OUTSIDE_OVAL');
      return false;
    }
    this.outsideCount = 0;

    const faceArea = box.width * box.height;
    const ovalArea = Math.PI * rx * ry;
    const fillRatio = faceArea / ovalArea;

    if (fillRatio < 0.42) {
      this.updateFacInsideWithDelay('COME_CLOSE');
      // if (this.step() !== 'START') {
      //     this.step.set('START');
      // }
      return false;
    }

    if (fillRatio > 1.1) {
      this.updateFacInsideWithDelay('VERY_CLOSE');
      // if (this.step() !== 'START') {
      //     this.step.set('START');
      // }
      return false;
    }

    this.updateFacInsideWithDelay('VALID');
    return true;
  }

  // ---------- BLINK, HEAD, MOUTH ----------

  private dist(a: faceapi.Point, b: faceapi.Point) {
    return Math.hypot(a.x - b.x, a.y - b.y);
  }

  private eyeEAR(eye: faceapi.Point[]) {
    return (
      (this.dist(eye[1], eye[5]) + this.dist(eye[2], eye[4])) / (2 * this.dist(eye[0], eye[3]))
    );
  }

  private isBlink(lm: faceapi.FaceLandmarks68) {
    const left = this.eyeEAR(lm.getLeftEye());
    const right = this.eyeEAR(lm.getRightEye());
    const avg = (left + right) / 2;

    if (this.prevBlinkAvg === 0 || Math.abs(avg - this.prevBlinkAvg) < 0.01) {
      this.prevBlinkAvg = avg;
      return false;
    }

    this.prevBlinkAvg = avg;
    this.blinkCount++;
    return this.blinkCount > 2;
  }

  private isHeadMoved(lm: faceapi.FaceLandmarks68) {
    const nose = lm.getNose()[3];
    if (!this.prevNoseX) {
      this.prevNoseX = nose.x;
      return false;
    }
    const moved = Math.abs(nose.x - this.prevNoseX) > 30;
    this.prevNoseX = nose.x;
    return moved;
  }

  // ---------- MAIN PROCESS ----------

  async process(
    video: HTMLVideoElement,
  ): Promise<{ done: boolean; capture: boolean; reset?: boolean }> {
    const canvas = this.frameCanvas;
    // Kamera hali kadr bermayotgan bo'lsa (0x0) detektor xato beradi
    if (!canvas || !video.videoWidth || !video.videoHeight) {
      return { done: false, capture: false };
    }
    if (canvas.width !== video.videoWidth) canvas.width = video.videoWidth;
    if (canvas.height !== video.videoHeight) canvas.height = video.videoHeight;

    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(video, 0, 0);

    const tinyOptions = isMobile() ? this.detectorOptions.mobile : this.detectorOptions.desktop;

    const result = await faceapi.detectSingleFace(canvas, tinyOptions).withFaceLandmarks();

    // Yuz topilmasa
    if (!result) {
      this.missCount++;

      if (this.missCount > this.MAX_ATTEMPTS_FACE_UNSTABLE) {
        this.updateFacInsideWithDelay('FACE_UNSTABLE');
        if (this.targetStep !== 'START') {
          this.updateStepWithDelay('START');
          this.challengeDirection.set(null);
        }
      }

      return { done: false, capture: false };
    }

    this.missCount = 0;

    // ✅ Oval ichida ekanligini tekshirish
    const insideOval = this.isFaceInsideOval(result.detection.box, video);
    if (!insideOval) {
      // if (this.step() === 'HOLD') {
      //     this.holdStart = Date.now();
      // }
      return { done: false, capture: false };
    }

    // Qadam almashishi hali ekranga chiqmagan bo'lsa (kechikish davri), yangi
    // qadam ko'rinmaguncha kutamiz: bir o'tishning ikki marta bajarilishi
    // (masalan, challenge yo'nalishining qayta tanlanib "sakrashi") shundan bo'lardi.
    if (this.stepTimeout) {
      return { done: false, capture: false };
    }

    const lm = result.landmarks;

    // ✅ Step bo'yicha jarayon
    if (this.step() === 'START') {
      this.resetAttempt();
      this.updateStepWithDelay('CHALLENGE');
      this.generateChallenge();
      return { done: false, capture: true, reset: true };
    } else if (this.step() === 'CHALLENGE') {
      if (this.checkChallengeResponse(lm)) {
        this.updateStepWithDelay('BLINK');
        this.challengeDirection.set(null);
        return { done: false, capture: true };
      }
      // Challenge kutilmoqda
      return { done: false, capture: false };
    } else if (this.step() === 'BLINK' && this.isBlink(lm)) {
      this.blinkCount = 0;
      this.updateStepWithDelay('HEAD');
      return { done: false, capture: true };
    } else if (this.step() === 'HEAD' && this.isHeadMoved(lm)) {
      this.updateStepWithDelay('HOLD');
      this.holdStart = Date.now();
      return { done: false, capture: true };
    } else if (this.step() === 'HOLD') {
      if (!this.holdStart) {
        this.holdStart = Date.now();
      }
      if (Date.now() - this.holdStart >= 2000) {
        this.updateStepWithDelay('DONE', 0);
        // this.step.set('DONE');
        return { done: true, capture: true };
      }
    }

    return { done: false, capture: false };
  }

  // ---------- KECHIKTIRILGAN (DEBOUNCE) HOLAT ALMASHISHI ----------
  // targetStep: mantiqan tanlangan qadam; step(): ekranda ko'rinayotgani.
  // Ular faqat kechikish davrida farq qiladi.
  private stepTimeout?: ReturnType<typeof setTimeout>;
  private targetStep: Step = 'START';

  updateStepWithDelay(step: Step, delay = 300) {
    const t = this.debounce(
      this.step,
      this.stepTimeout,
      this.targetStep,
      step,
      delay,
      () => (this.stepTimeout = undefined),
    );
    this.targetStep = step;
    this.stepTimeout = t;
  }

  private faceInsideTimeout?: ReturnType<typeof setTimeout>;
  private targetFaceInside: FaceInside = 'OUTSIDE_OVAL';

  private updateFacInsideWithDelay(status: FaceInside, delay?: number) {
    if (delay === undefined) delay = status === 'VALID' ? 200 : 500;
    const t = this.debounce(
      this.faceInsideStatus,
      this.faceInsideTimeout,
      this.targetFaceInside,
      status,
      delay,
      () => (this.faceInsideTimeout = undefined),
    );
    this.targetFaceInside = status;
    this.faceInsideTimeout = t;
  }

  /**
   * Haqiqiy debounce: yangi qiymat faqat `delay` davomida o'zgarmay tursa ekranga chiqadi.
   * - delay = 0: darhol o'rnatiladi, kutilayotgan o'zgarish bekor qilinadi.
   * - Kutilayotgan qiymat yana so'ralsa: taymer qayta boshlanmaydi.
   * - Ekrandagi qiymatga qaytilsa (bir kadrlik "sakrash"): kutilayotgan o'zgarish bekor qilinadi,
   *   ya'ni ekranda hech narsa miltillamaydi.
   * Qaytaradi: yangi kutilayotgan taymer (yoki undefined).
   */
  private debounce<T>(
    shown: WritableSignal<T>,
    pending: ReturnType<typeof setTimeout> | undefined,
    target: T,
    next: T,
    delay: number,
    onFire: () => void,
  ): ReturnType<typeof setTimeout> | undefined {
    if (delay === 0) {
      clearTimeout(pending);
      shown.set(next);
      return undefined;
    }

    if (pending && target === next) {
      return pending;
    }

    clearTimeout(pending);

    if (shown() === next) {
      return undefined;
    }

    return setTimeout(() => {
      onFire();
      shown.set(next);
    }, delay);
  }
}

export type LivenessStep = Step;
export type LivenessFaceInside = FaceInside;
export type LivenessChallengeDirection = ChallengeDirection;
