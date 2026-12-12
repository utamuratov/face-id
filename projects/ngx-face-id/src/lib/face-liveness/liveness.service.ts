import { isMobile } from '../utils/is-mobile';
import { computed, inject, Injectable, signal, WritableSignal } from '@angular/core';
import { NGX_FACE_ID_CONFIG } from '@utamuratov/ngx-face-id/config';
import type { FaceResult } from '@vladmandic/human';
import { HumanEngine } from './human-engine';
import {
  buildPlan,
  eyeDistance,
  FaceKeypoints,
  keypointsFromMesh,
  opposite,
  Pt,
  TurnDirection,
  toLegacyBox,
  TurnTracker,
  turnOffset,
} from './liveness-checks';
import {
  buildFlashPlan,
  DEFAULT_FLASH_TIMING,
  FLASH_COLORS,
  FlashColor,
  FlashReport,
  FlashSample,
  faceSkinRect,
  flashPhaseAt,
  Rect,
  regionMeans,
  Rgb,
  ScoreSummary,
  scoreFlash,
  summarizeScores,
} from './liveness-signals';

type Step =
  | 'START'
  | 'CHALLENGE' // Tasodifiy yo'nalishga burilish (har urinishda bir necha marta)
  /** @deprecated 2.1.0 dan beri ishlatilmaydi: ko'z qisish hamma uchun ham qulay emas. */
  | 'BLINK'
  /** @deprecated 2.1.0 dan beri ishlatilmaydi: o'rniga keyingi CHALLENGE keladi. */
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
  /** Burilishlar rejasi, joriysi qavsda: masalan "LEFT, [LEFT], RIGHT". */
  plan: string;
  /** Detektor + landmark vaqti, ms. */
  detectMs: number;
  /** Burilish: musbat LEFT, manfiy RIGHT; chegaralar turnLeft / -turnRight. */
  turnOffset: number | null;
  turnLeft: number;
  turnRight: number;
  /** Yuz to'g'ri holatga qaytishi kutilmoqda ("Kameraga to'g'ri qarang"). */
  awaitingCenter: boolean;
  wrongTurns: number;
  /** Human'ning bosh burilish burchagi (radian): turnOffset bilan solishtirish uchun. */
  yaw: number | null;
  /** Anti-spoof model bali shu kadrda (0..1, 1 = haqiqiy yuz); o'chirilgan bo'lsa null. */
  real: number | null;
  /** Liveness model bali shu kadrda (0..1, 1 = tirik); o'chirilgan bo'lsa null. */
  live: number | null;
  /** Rang chaqnatish: joriy rang yoki null. */
  flash: FlashColor | null;
  /**
   * Yuz qutisi maydonining oval maydoniga nisbati; chegaralar fillMin (yaqinroq turing) va
   * fillMax (juda yaqin). Yuz oval ichida bo'lmasa null.
   */
  fill: number | null;
  fillMin: number;
  fillMax: number;
}

/**
 * Urinish oxiridagi kuzatish hisoboti: `capturedImages` bilan birga chiqadi.
 * Hozircha hech narsani rad etmaydi; ballarni backend'ga kadrlar bilan birga saqlab, chegarani
 * real ma'lumot bilan tanlash uchun. Shakli minor versiyada kengayishi mumkin.
 */
export interface LivenessReport {
  /** Anti-spoof model (Human `real`): oval ichidagi kadrlar bo'yicha. O'chirilgan bo'lsa null. */
  real: ScoreSummary | null;
  /** Liveness model (Human `live`): oval ichidagi kadrlar bo'yicha. O'chirilgan bo'lsa null. */
  live: ScoreSummary | null;
  /** Rang chaqnatish natijasi; o'chirilgan yoki o'lchanmagan bo'lsa null. */
  flash: FlashReport | null;
  /** Shu urinishdagi teskari burilishlar. */
  wrongTurns: number;
  /** Shu urinish boshidan DONE gacha, ms. */
  durationMs: number;
}

@Injectable({ providedIn: 'root' })
export class LivenessService {
  private config = inject(NGX_FACE_ID_CONFIG);
  private engine = inject(HumanEngine);

  private step = signal<Step>('START');
  private faceInsideStatus = signal<FaceInside>('OUTSIDE_OVAL');
  currentStep = computed(() => this.step());
  currentFaceInsideStatus = computed(() => this.faceInsideStatus());

  /**
   * Challenge yo'nalishi. CHALLENGE qadamida null bo'lsa, yuz to'g'ri holatga qaytishi
   * kutilmoqda: komponent "Kameraga to'g'ri qarang" deb ko'rsatadi.
   */
  private challengeDirection = signal<ChallengeDirection | null>(null);
  currentChallenge = computed(() => this.challengeDirection());

  private metrics = signal<LivenessMetrics | null>(null);
  /** Debug/sozlash uchun o'lchovlar: {@link LivenessMetrics}. */
  currentMetrics = computed(() => this.metrics());

  /**
   * HOLD paytida ekranda ko'rsatiladigan chaqnatish rangi (CSS rgb), yo'q bo'lsa null.
   * Komponent oval tashqarisini shu rangga bo'yaydi.
   */
  private flashRgb = signal<string | null>(null);
  currentFlashColor = computed(() => this.flashRgb());

  private report = signal<LivenessReport | null>(null);
  /** Oxirgi muvaffaqiyatli urinish hisoboti: {@link LivenessReport}. */
  lastReport = computed(() => this.report());

  // Anti-spoof ballari va rang chaqnatish (shu urinish uchun)
  private realScores: number[] = [];
  private liveScores: number[] = [];
  private attemptStart?: number;
  private flashPlan: FlashColor[] = [];
  private flashStart?: number;
  private flashSamples: FlashSample[] = [];
  private flashDone = false;
  private lastFaceBox?: Rect;
  private lastFill: number | null = null;

  // Urinish rejasi: tasodifiy burilishlar ketma-ketligi (buildPlan)
  private plan: TurnDirection[] = [];
  private planIndex = 0;
  private wrongTurns = 0;

  // Counters
  private missCount = 0;
  private outsideCount = 0;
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
  // Har urinishda shuncha burilish, yo'nalishlari tasodifiy (2 ta: 4 xil variant).
  // Rasmni 1 ta burilish ham to'xtatadi; ko'proq burilish videoga qarshi oz foyda beradi,
  // odamdan esa har biri 1-2 soniya oladi.
  private readonly TURNS_PER_ATTEMPT = 2;
  // Bir urinishda shuncha marta teskari tomonga burilsa, urinish yangi topshiriqlar bilan
  // qaytadan boshlanadi. Odam bir-ikki marta adashishi mumkin; chap-o'ngga aylanib turgan
  // video esa har safar adashadi.
  private readonly MAX_WRONG_TURNS = 3;
  // HOLD: shuncha vaqt qimirlamay, to'g'ri qarab turish kerak.
  private readonly HOLD_MS = 2000;
  // HOLD paytida burun boshlang'ich joyidan shuncha (ko'zlar orasi masofasiga nisbatan)
  // siljisa, 2 soniya qaytadan sanaladi (butun urinish emas). Tabiiy tebranishga yetarli.
  private readonly HOLD_MAX_DRIFT = 0.35;

  // Yuz qutisi / oval maydoni: shundan kichik bo'lsa "yaqinroq turing", kattasi "juda yaqin"
  private readonly FILL_MIN = 0.42;
  private readonly FILL_MAX = 1.1;

  // Rang o'lchash uchun kadr shu kenglikka kichraytiriladi: o'rtacha rang uchun yetarli va tez.
  private readonly FLASH_SAMPLE_WIDTH = 160;

  private readonly turn = new TurnTracker(this.TURN_RATIO_LEFT, this.TURN_RATIO_RIGHT);

  // Har kadrda qayta yaratilmaydi
  private readonly sampleCanvas =
    typeof document !== 'undefined' ? document.createElement('canvas') : undefined;

  reset() {
    this.updateFacInsideWithDelay('OUTSIDE_OVAL', 0);
    this.updateStepWithDelay('START', 0);
    this.resetAttempt();
    this.missCount = 0;
    this.outsideCount = 0;
    this.challengeDirection.set(null);
    this.metrics.set(null);
    this.report.set(null);
    this.lastFaceBox = undefined;
  }

  /**
   * Yangi urinish boshlanganda oldingi urinishdan qolgan hisoblagichlarni tozalash.
   */
  private resetAttempt() {
    this.plan = [];
    this.planIndex = 0;
    this.wrongTurns = 0;
    this.turn.reset();
    this.holdStart = undefined;
    this.holdAnchor = undefined;
    this.challengeStartTime = undefined;
    this.realScores = [];
    this.liveScores = [];
    this.attemptStart = undefined;
    this.stopFlash();
  }

  private stopFlash() {
    this.flashPlan = [];
    this.flashStart = undefined;
    this.flashSamples = [];
    this.flashDone = false;
    this.flashRgb.set(null);
  }

  /** Urinishni boshidan (yangi tasodifiy topshiriqlar bilan) boshlash. */
  private restartAttempt() {
    if (this.targetStep !== 'START') {
      this.updateStepWithDelay('START');
    }
    this.challengeDirection.set(null);
    // Chaqnatish to'xtaydi: START da urinish yangidan boshlanadi
    this.stopFlash();
  }

  /**
   * Rejadagi joriy burilishni boshlash.
   * neutralNow: yuz hozir to'g'ri turibdi, strelka darhol chiqadi. Aks holda (odam hali
   * oldingi tomonga burilgan) avval "Kameraga to'g'ri qarang" chiqadi: shunda bir tomonga
   * ketma-ket ikki burilishda ham odam keyingi topshiriqqa o'tganini ko'radi.
   */
  private enterTurn(neutralNow: boolean) {
    this.turn.reset(neutralNow);
    // Taymer strelka ekranga chiqib, birinchi marta tekshirilganda boshlanadi: checkTurn ga qarang.
    this.challengeStartTime = undefined;
    this.challengeDirection.set(neutralNow ? this.plan[this.planIndex] : null);
    this.updateStepWithDelay('CHALLENGE');
  }

  /** Joriy burilish bajarildi: keyingisiga yoki HOLD ga o'tish. */
  private advance() {
    this.planIndex++;
    if (this.planIndex < this.plan.length) {
      this.enterTurn(false); // odam hozirgina burildi
      return;
    }
    this.challengeDirection.set(null);
    this.holdStart = undefined;
    this.holdAnchor = undefined;
    this.updateStepWithDelay('HOLD');
    if (this.config.flash) {
      this.flashPlan = buildFlashPlan();
      this.flashSamples = [];
      this.flashDone = false;
      // Rang HOLD ekranga chiqqanda (flashTick birinchi chaqirilganda) boshlanadi
      this.flashStart = undefined;
    }
  }

  /**
   * Burilish topshirig'ini tekshirish.
   * true: topshiriq bajarildi.
   */
  private checkTurn(k: FaceKeypoints | null): boolean {
    const offset = turnOffset(k);
    if (offset === null) return false;

    const result = this.turn.update(offset, this.plan[this.planIndex]);
    if (result === 'WRONG') {
      this.wrongTurns++;
      if (this.wrongTurns >= this.MAX_WRONG_TURNS) {
        this.restartAttempt();
        return false;
      }
    }

    // Yuz to'g'ri holatga qaytguncha strelka o'rniga "Kameraga to'g'ri qarang"
    if (this.turn.awaitingCenter) {
      this.challengeDirection.set(null);
      this.challengeStartTime = undefined;
      return false;
    }
    this.challengeDirection.set(this.plan[this.planIndex]);

    if (result === 'PASS') return true;

    const now = Date.now();
    if (!this.challengeStartTime) {
      this.challengeStartTime = now;
    }
    // Timeout: o'sha challenge ga abadiy qotib qolmasdan, teskari yo'nalish beramiz
    // (bir tomonga burilish noqulay bo'lsa, odamga boshqa tomon qulayroq bo'lishi mumkin).
    if (now - this.challengeStartTime > this.CHALLENGE_TIMEOUT) {
      this.plan[this.planIndex] = opposite(this.plan[this.planIndex]);
      this.challengeDirection.set(this.plan[this.planIndex]);
      this.challengeStartTime = now;
    }
    return false;
  }

  private publishMetrics(face: FaceResult | undefined, detectMs: number) {
    const flashIndex = this.flashPhaseIndex(Date.now());
    this.metrics.set({
      step: this.targetStep,
      plan: this.plan.map((d, i) => (i === this.planIndex ? `[${d}]` : d)).join(', '),
      detectMs: Math.round(detectMs),
      turnOffset: turnOffset(keypointsFromMesh(face?.mesh)),
      turnLeft: this.TURN_RATIO_LEFT,
      turnRight: this.TURN_RATIO_RIGHT,
      awaitingCenter: this.targetStep === 'CHALLENGE' && this.turn.awaitingCenter,
      wrongTurns: this.wrongTurns,
      yaw: face?.rotation?.angle.yaw ?? null,
      real: face?.real ?? null,
      live: face?.live ?? null,
      flash: flashIndex === null ? null : this.flashPlan[flashIndex],
      fill: face ? this.lastFill : null,
      fillMin: this.FILL_MIN,
      fillMax: this.FILL_MAX,
    });
  }

  /**
   * HOLD: to'g'ri qarab, qimirlamay 2 soniya turish. Odam burilsa yoki ko'p siljisa,
   * faqat taymer qaytadan boshlanadi. true: 2 soniya to'ldi.
   */
  private checkHold(k: FaceKeypoints | null): boolean {
    const now = Date.now();
    const offset = turnOffset(k);
    if (!k || offset === null) {
      this.holdStart = undefined;
      return false;
    }
    const nose = k.nose;
    const eyeDist = eyeDistance(k);

    const turned = this.turn.isTurned(offset);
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

  private isFaceInsideOval(box: Rect, video: HTMLVideoElement): boolean {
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

    this.lastFill = null;
    if (!inside) {
      this.outsideCount++;
      if (this.outsideCount >= this.MAX_OUTSIDE_FRAMES) {
        this.restartAttempt();
      }
      this.updateFacInsideWithDelay('OUTSIDE_OVAL');
      return false;
    }
    this.outsideCount = 0;

    const faceArea = box.width * box.height;
    const ovalArea = Math.PI * rx * ry;
    const fillRatio = faceArea / ovalArea;
    this.lastFill = fillRatio;

    if (fillRatio < this.FILL_MIN) {
      this.updateFacInsideWithDelay('COME_CLOSE');
      return false;
    }

    if (fillRatio > this.FILL_MAX) {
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
    // Kamera hali kadr bermayotgan bo'lsa (0x0) detektor xato beradi
    if (!video.videoWidth || !video.videoHeight) {
      return { done: false, capture: false };
    }

    const detectStart = performance.now();
    const face = await this.engine.detect(video, { antispoof: this.config.antispoof });
    const detectMs = performance.now() - detectStart;
    try {
      return this.processResult(face, video);
    } finally {
      // Qaror qabul qilingandan keyin: shu kadrdagi holatni ko'rsatadi
      this.publishMetrics(face, detectMs);
    }
  }

  private processResult(
    face: FaceResult | undefined,
    video: HTMLVideoElement,
  ): { done: boolean; capture: boolean; reset?: boolean } {
    // Yuz topilmasa
    if (!face) {
      this.missCount++;
      this.lastFaceBox = undefined;

      if (this.missCount > this.MAX_ATTEMPTS_FACE_UNSTABLE) {
        this.updateFacInsideWithDelay('FACE_UNSTABLE');
        this.restartAttempt();
      }

      return { done: false, capture: false };
    }

    this.missCount = 0;
    const [x, y, width, height] = face.box;
    // Oval chegaralari 2.x dagi face-api qutisiga sozlangan: Human qutisi o'sha o'lchamga keltiriladi
    const box: Rect = toLegacyBox({ x, y, width, height });
    this.lastFaceBox = box;

    // ✅ Oval ichida ekanligini tekshirish
    const insideOval = this.isFaceInsideOval(box, video);
    if (!insideOval) {
      return { done: false, capture: false };
    }

    // Qadam almashishi hali ekranga chiqmagan bo'lsa (kechikish davri), yangi
    // qadam ko'rinmaguncha kutamiz: bir o'tishning ikki marta bajarilishi
    // (masalan, challenge yo'nalishining qayta tanlanib "sakrashi") shundan bo'lardi.
    if (this.stepTimeout) {
      return { done: false, capture: false };
    }

    const k = keypointsFromMesh(face.mesh);
    const step = this.step();

    // Anti-spoof ballari: urinish davomida oval ichidagi har kadr (faqat kuzatish uchun)
    if (step === 'CHALLENGE' || step === 'HOLD') {
      if (face.real !== undefined) this.realScores.push(face.real);
      if (face.live !== undefined) this.liveScores.push(face.live);
    }

    // ✅ Step bo'yicha jarayon
    if (step === 'START') {
      this.resetAttempt();
      this.attemptStart = Date.now();
      this.plan = buildPlan(this.TURNS_PER_ATTEMPT);
      const offset = turnOffset(k);
      this.enterTurn(offset !== null && !this.turn.isTurned(offset));
      return { done: false, capture: true, reset: true };
    }

    if (step === 'CHALLENGE') {
      // Reja yo'qolgan bo'lsa (bo'lmasligi kerak), qotib qolmasdan boshidan
      if (this.planIndex >= this.plan.length) {
        this.restartAttempt();
        return { done: false, capture: false };
      }
      if (this.checkTurn(k)) {
        // Kadrlar: boshlanishda (to'g'ri), birinchi burilishda va oxirida (to'g'ri) jami 3 ta.
        // Verify eng o'xshash kadrni oladi, burilgan yuz deyarli tanlanmaydi va har kadr
        // telefonda verify vaqtini oshiradi. Bitta burilgan kadr backend'da shubhali holatni
        // ko'rib chiqish uchun dalil sifatida qoladi.
        const capture = this.planIndex === 0;
        this.advance();
        return { done: false, capture };
      }
      return { done: false, capture: false };
    }

    if (step === 'HOLD') {
      const held = this.checkHold(k);
      // Rang chaqnatish tugashini ham kutamiz (u ~1.8 soniya, HOLD 2 soniya: odatda oldin tugaydi)
      const flashFinished = !this.config.flash || this.flashDone;
      if (held && flashFinished) {
        this.finishAttempt();
        return { done: true, capture: true };
      }
    }

    return { done: false, capture: false };
  }

  private finishAttempt() {
    this.report.set({
      real: this.config.antispoof ? summarizeScores(this.realScores) : null,
      live: this.config.antispoof ? summarizeScores(this.liveScores) : null,
      flash: this.config.flash ? scoreFlash(this.flashPlan, this.flashSamples) : null,
      wrongTurns: this.wrongTurns,
      durationMs: this.attemptStart ? Date.now() - this.attemptStart : 0,
    });
    this.flashRgb.set(null);
    this.updateStepWithDelay('DONE', 0);
  }

  // ---------- RANG CHAQNATISH ----------

  private flashPhaseIndex(now: number): number | null {
    if (this.flashStart === undefined || this.flashDone) return null;
    return flashPhaseAt(now - this.flashStart, this.flashPlan.length)?.index ?? null;
  }

  /**
   * HOLD paytida tez-tez (~100 ms) chaqiriladi: ekran rangini almashtiradi va yuz rangini o'lchaydi.
   * Detektsiyadan mustaqil: o'rtacha rang uchun model kerak emas, oxirgi topilgan yuz qutisi yetarli.
   */
  flashTick(video: HTMLVideoElement, now = Date.now()) {
    if (!this.config.flash || this.step() !== 'HOLD' || this.stepTimeout) return;
    if (!this.flashPlan.length || this.flashDone) return;

    this.flashStart ??= now;
    const phase = flashPhaseAt(now - this.flashStart, this.flashPlan.length, DEFAULT_FLASH_TIMING);
    if (!phase) {
      this.flashDone = true;
      this.flashRgb.set(null);
      return;
    }
    const [r, g, b] = FLASH_COLORS[this.flashPlan[phase.index]];
    this.flashRgb.set(`rgb(${r}, ${g}, ${b})`);

    if (phase.measure && this.lastFaceBox) {
      const sample = this.sampleColors(video, this.lastFaceBox);
      if (sample) this.flashSamples.push({ phase: phase.index, ...sample });
    }
  }

  private sampleColors(video: HTMLVideoElement, box: Rect): { face: Rgb; background: Rgb } | null {
    const canvas = this.sampleCanvas;
    const vw = video.videoWidth;
    const vh = video.videoHeight;
    if (!canvas || !vw || !vh) return null;
    const scale = this.FLASH_SAMPLE_WIDTH / vw;
    const w = Math.round(vw * scale);
    const h = Math.round(vh * scale);
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(video, 0, 0, w, h);
    const skin = faceSkinRect(box);
    const means = regionMeans(ctx.getImageData(0, 0, w, h).data, w, h, {
      x: skin.x * scale,
      y: skin.y * scale,
      width: skin.width * scale,
      height: skin.height * scale,
    });
    return means.inside && means.outside ? { face: means.inside, background: means.outside } : null;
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
