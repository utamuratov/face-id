import { isMobile } from '../utils/is-mobile';
import { computed, Injectable, signal, WritableSignal } from '@angular/core';
import * as faceapi from 'face-api.js';
import {
  BlinkDetector,
  buildPlan,
  eyeOpenness,
  LivenessAction,
  Pt,
  randomDirection,
  TurnDirection,
  TurnTracker,
  turnOffset,
} from './liveness-checks';

type Step =
  | 'START'
  | 'CHALLENGE' // Tasodifiy yo'nalishga burilish
  | 'BLINK'
  /** @deprecated 2.1.0 dan beri ishlatilmaydi: o'rniga ikkinchi CHALLENGE keladi. */
  | 'HEAD'
  | 'HOLD'
  | 'DONE'
  | 'SPOOF_DETECTED'
  | 'MY_ID_FAIL';

type FaceInside = 'FACE_UNSTABLE' | 'OUTSIDE_OVAL' | 'COME_CLOSE' | 'VERY_CLOSE' | 'VALID';

type ChallengeDirection = TurnDirection;

/**
 * Har kadrdagi o'lchovlar: chegaralarni real qurilmalarda sozlash uchun (demo'dagi debug panel).
 * Faqat kuzatish uchun, shakli minor versiyada o'zgarishi mumkin.
 */
export interface LivenessMetrics {
  step: Step;
  /** Qolgan topshiriqlar bilan reja, masalan "LEFT, [BLINK], RIGHT". */
  plan: string;
  /** Detektor + landmark vaqti, ms. */
  detectMs: number;
  /** Ko'z ochiqligi (eyeOpenness) va ochiq holat darajasi. */
  openness: number | null;
  blinkBaseline: number | null;
  /** openness / baseline: 1 ga yaqin = ochiq. "Yopiq" chegarasi `blinkCloseRatio`. */
  eyeRatio: number | null;
  /** Shu BLINK qadamidagi eng past eyeRatio: haqiqiy ko'z qisish qanchalik chuqur tushishini ko'rsatadi. */
  minEyeRatio: number | null;
  blinkCloseRatio: number;
  blinkReopenRatio: number;
  eyesClosed: boolean;
  blinks: number;
  /** Burilish: musbat LEFT, manfiy RIGHT; chegaralar turnLeft / -turnRight. */
  turnOffset: number | null;
  turnLeft: number;
  turnRight: number;
  wrongTurns: number;
}

/** Kadrlar orasidagi oddiy oraliq; ko'z qisish qadamida tezroq (komponent shunga qaraydi). */
export const LIVENESS_FRAME_INTERVAL_MS = 300;
// Oddiy tezlikdagi ikki kadr orasida kamida shuncha vaqt o'tadi (setInterval biroz kechikishi mumkin).
const MIN_FRAME_GAP_MS = 250;

@Injectable({ providedIn: 'root' })
export class LivenessService {
  private step = signal<Step>('START');
  private faceInsideStatus = signal<FaceInside>('OUTSIDE_OVAL');
  currentStep = computed(() => this.step());
  currentFaceInsideStatus = computed(() => this.faceInsideStatus());

  // Challenge yo'nalishi
  private challengeDirection = signal<ChallengeDirection | null>(null);
  currentChallenge = computed(() => this.challengeDirection());

  private metrics = signal<LivenessMetrics | null>(null);
  /** Debug/sozlash uchun o'lchovlar: {@link LivenessMetrics}. */
  currentMetrics = computed(() => this.metrics());
  private minEyeRatio: number | null = null;
  private blinksSeen = 0;

  // Urinish rejasi: tasodifiy topshiriqlar ketma-ketligi (buildPlan)
  private plan: LivenessAction[] = [];
  private planIndex = 0;
  private wrongTurns = 0;

  // Counters
  private missCount = 0;
  private firstMissAt = 0;
  private outsideCount = 0;
  private firstOutsideAt = 0;
  private holdStart?: number;
  private holdAnchor?: Pt;
  private challengeStartTime?: number;

  private readonly MAX_ATTEMPTS_FACE_UNSTABLE = isMobile() ? 6 : 3;
  private readonly CHALLENGE_TIMEOUT = 5000; // 5 soniya
  // Bitta "yomon" kadr (detektor xatosi, bosh burilganda box siljishi) butun jarayonni
  // boshidan boshlatib yubormasligi uchun: ketma-ket shuncha kadr oval tashqarisida bo'lsa reset.
  private readonly MAX_OUTSIDE_FRAMES = 2;
  // Burilish chegarasi: ko'zlar tashqi burchaklari orasidagi masofaga nisbatan.
  // Piksel emas, nisbat: kamera ruxsati va yuz kattaligidan qat'i nazar bir xil ishlaydi.
  private readonly TURN_RATIO_RIGHT = 0.11;
  private readonly TURN_RATIO_LEFT = 0.15;
  // Bir urinishda shuncha marta teskari tomonga burilsa, urinish yangi topshiriqlar bilan
  // qaytadan boshlanadi. Odam bir-ikki marta adashishi mumkin; chap-o'ngga aylanib turgan
  // video esa har safar adashadi.
  private readonly MAX_WRONG_TURNS = 3;
  // HOLD: shuncha vaqt qimirlamay, to'g'ri qarab turish kerak.
  private readonly HOLD_MS = 2000;
  // HOLD paytida burun boshlang'ich joyidan shuncha (ko'zlar orasi masofasiga nisbatan)
  // siljisa, 2 soniya qaytadan sanaladi (butun urinish emas). Tabiiy tebranishga yetarli.
  private readonly HOLD_MAX_DRIFT = 0.35;

  private readonly blink = new BlinkDetector();
  private readonly turn = new TurnTracker(this.TURN_RATIO_LEFT, this.TURN_RATIO_RIGHT);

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
    this.metrics.set(null);
  }

  /**
   * Ko'z qisish qadamida kadrlar tezroq olinishi kerak: oddiy ko'z qisish 100–400 ms davom etadi,
   * 300 ms oraliqda "yopiq" kadr tez-tez tushib qolardi va odam bu qadamda qotib qolardi.
   */
  wantsFastFrames(): boolean {
    return this.targetStep === 'BLINK';
  }

  /**
   * Yangi urinish boshlanganda oldingi urinishdan qolgan hisoblagichlarni tozalash
   * (aks holda, masalan, eski ko'z qisish keyingi urinishda BLINK ni darhol o'tkazib yuboradi).
   */
  private resetAttempt() {
    this.plan = [];
    this.planIndex = 0;
    this.wrongTurns = 0;
    this.minEyeRatio = null;
    this.blinksSeen = 0;
    this.blink.reset();
    this.turn.reset();
    this.holdStart = undefined;
    this.holdAnchor = undefined;
    this.challengeStartTime = undefined;
  }

  /** Urinishni boshidan (yangi tasodifiy topshiriqlar bilan) boshlash. */
  private restartAttempt() {
    if (this.targetStep !== 'START') {
      this.updateStepWithDelay('START');
    }
    this.challengeDirection.set(null);
  }

  /** Rejadagi joriy topshiriqni ekranga chiqarish. */
  private enterAction() {
    const action = this.plan[this.planIndex];
    if (action.kind === 'TURN') {
      this.turn.reset();
      // Taymer shu yerda emas, challenge birinchi marta haqiqatan tekshirilganda
      // (yuz oval ichida, VALID, matn ekranda) boshlanadi: checkTurn ga qarang.
      this.challengeStartTime = undefined;
      this.challengeDirection.set(action.direction);
      this.updateStepWithDelay('CHALLENGE');
    } else {
      this.blink.reset();
      this.minEyeRatio = null;
      this.challengeDirection.set(null);
      this.updateStepWithDelay('BLINK');
    }
  }

  /** Joriy topshiriq bajarildi: keyingisiga yoki HOLD ga o'tish. */
  private advance() {
    this.planIndex++;
    if (this.planIndex < this.plan.length) {
      this.enterAction();
      return;
    }
    this.challengeDirection.set(null);
    this.holdStart = undefined;
    this.holdAnchor = undefined;
    this.updateStepWithDelay('HOLD');
  }

  /**
   * Burilish topshirig'ini tekshirish.
   * true: topshiriq bajarildi.
   */
  private checkTurn(lm: faceapi.FaceLandmarks68, action: { direction: TurnDirection }): boolean {
    const now = Date.now();
    if (!this.challengeStartTime) {
      this.challengeStartTime = now;
    }

    // Timeout: o'sha challenge ga abadiy qotib qolmasdan, yangi yo'nalish beramiz
    // (bir tomonga burilish noqulay bo'lsa, odamga boshqa tomon tushishi mumkin).
    if (now - this.challengeStartTime > this.CHALLENGE_TIMEOUT) {
      action.direction = randomDirection();
      this.challengeDirection.set(action.direction);
      this.challengeStartTime = now;
      return false;
    }

    const offset = turnOffset(lm.positions);
    if (offset === null) return false;

    const result = this.turn.update(offset, action.direction);
    if (result === 'WRONG') {
      this.wrongTurns++;
      if (this.wrongTurns >= this.MAX_WRONG_TURNS) {
        this.restartAttempt();
      }
      return false;
    }
    return result === 'PASS';
  }

  private checkBlink(lm: faceapi.FaceLandmarks68): boolean {
    const openness = eyeOpenness(lm.positions);
    if (openness === null) return false;
    const blinked = this.blink.update(openness, Date.now());
    const baseline = this.blink.openBaseline;
    if (baseline) {
      const ratio = openness / baseline;
      this.minEyeRatio = Math.min(this.minEyeRatio ?? ratio, ratio);
    }
    if (blinked) this.blinksSeen++;
    return blinked;
  }

  private publishMetrics(lm: faceapi.FaceLandmarks68 | undefined, detectMs: number) {
    const openness = lm ? eyeOpenness(lm.positions) : null;
    const baseline = this.blink.openBaseline;
    const { close, reopen } = this.blink.ratios;
    this.metrics.set({
      step: this.targetStep,
      plan: this.plan
        .map((a, i) => {
          const name = a.kind === 'TURN' ? a.direction : 'BLINK';
          return i === this.planIndex ? `[${name}]` : name;
        })
        .join(', '),
      detectMs: Math.round(detectMs),
      openness,
      blinkBaseline: baseline,
      eyeRatio: openness !== null && baseline ? openness / baseline : null,
      minEyeRatio: this.minEyeRatio,
      blinkCloseRatio: close,
      blinkReopenRatio: reopen,
      eyesClosed: this.blink.isClosed,
      blinks: this.blinksSeen,
      turnOffset: lm ? turnOffset(lm.positions) : null,
      turnLeft: this.TURN_RATIO_LEFT,
      turnRight: this.TURN_RATIO_RIGHT,
      wrongTurns: this.wrongTurns,
    });
  }

  /**
   * HOLD: to'g'ri qarab, qimirlamay 2 soniya turish. Odam burilsa yoki ko'p siljisa,
   * faqat taymer qaytadan boshlanadi. true: 2 soniya to'ldi.
   */
  private checkHold(lm: faceapi.FaceLandmarks68): boolean {
    const now = Date.now();
    const p = lm.positions;
    const nose = p[30];
    const eyeDist = Math.abs(p[45].x - p[36].x);
    const offset = turnOffset(p);

    const turned = offset === null || this.turn.isTurned(offset);
    const drifted =
      !this.holdAnchor ||
      Math.hypot(nose.x - this.holdAnchor.x, nose.y - this.holdAnchor.y) >
        eyeDist * this.HOLD_MAX_DRIFT;

    if (!this.holdStart || turned || drifted) {
      this.holdStart = now;
      this.holdAnchor = { x: nose.x, y: nose.y };
      return false;
    }
    return now - this.holdStart >= this.HOLD_MS;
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
      const now = Date.now();
      if (this.outsideCount === 0) this.firstOutsideAt = now;
      this.outsideCount++;
      // Kadrlar soni ham, vaqt ham: ko'z qisish qadamida kadrlar tezroq olinadi va
      // faqat kadr sanalsa, reset avvalgidan 3 baravar tez ishlab ketardi.
      if (
        this.outsideCount >= this.MAX_OUTSIDE_FRAMES &&
        now - this.firstOutsideAt >= (this.MAX_OUTSIDE_FRAMES - 1) * MIN_FRAME_GAP_MS
      ) {
        this.restartAttempt();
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
      return false;
    }

    if (fillRatio > 1.1) {
      this.updateFacInsideWithDelay('VERY_CLOSE');
      return false;
    }

    this.updateFacInsideWithDelay('VALID');
    return true;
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

    const detectStart = performance.now();
    const result = await faceapi.detectSingleFace(canvas, tinyOptions).withFaceLandmarks();
    const detectMs = performance.now() - detectStart;
    try {
      return this.processResult(result, video);
    } finally {
      // Qaror qabul qilingandan keyin: shu kadrdagi holatni ko'rsatadi
      this.publishMetrics(result?.landmarks, detectMs);
    }
  }

  private processResult(
    result: faceapi.WithFaceLandmarks<{ detection: faceapi.FaceDetection }> | undefined,
    video: HTMLVideoElement,
  ): { done: boolean; capture: boolean; reset?: boolean } {
    // Yuz topilmasa
    if (!result) {
      const now = Date.now();
      if (this.missCount === 0) this.firstMissAt = now;
      this.missCount++;

      // Kadrlar soni ham, vaqt ham (isFaceInsideOval dagi izohga qarang)
      if (
        this.missCount > this.MAX_ATTEMPTS_FACE_UNSTABLE &&
        now - this.firstMissAt >= this.MAX_ATTEMPTS_FACE_UNSTABLE * MIN_FRAME_GAP_MS
      ) {
        this.updateFacInsideWithDelay('FACE_UNSTABLE');
        this.restartAttempt();
      }

      return { done: false, capture: false };
    }

    this.missCount = 0;

    // ✅ Oval ichida ekanligini tekshirish
    const insideOval = this.isFaceInsideOval(result.detection.box, video);
    if (!insideOval) {
      return { done: false, capture: false };
    }

    // Qadam almashishi hali ekranga chiqmagan bo'lsa (kechikish davri), yangi
    // qadam ko'rinmaguncha kutamiz: bir o'tishning ikki marta bajarilishi
    // (masalan, challenge yo'nalishining qayta tanlanib "sakrashi") shundan bo'lardi.
    if (this.stepTimeout) {
      return { done: false, capture: false };
    }

    const lm = result.landmarks;
    const step = this.step();
    const action = this.plan[this.planIndex];

    // ✅ Step bo'yicha jarayon
    if (step === 'START') {
      this.resetAttempt();
      this.plan = buildPlan();
      this.enterAction();
      return { done: false, capture: true, reset: true };
    }

    if (step === 'CHALLENGE' || step === 'BLINK') {
      // Reja yo'qolgan yoki qadamga mos kelmasa (bo'lmasligi kerak), qotib qolmasdan boshidan
      const expected = step === 'CHALLENGE' ? 'TURN' : 'BLINK';
      if (!action || action.kind !== expected) {
        this.restartAttempt();
        return { done: false, capture: false };
      }
      const passed = action.kind === 'TURN' ? this.checkTurn(lm, action) : this.checkBlink(lm);
      if (passed) {
        this.advance();
        return { done: false, capture: true };
      }
      return { done: false, capture: false };
    }

    if (step === 'HOLD' && this.checkHold(lm)) {
      this.updateStepWithDelay('DONE', 0);
      return { done: true, capture: true };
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
