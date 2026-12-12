/**
 * Liveness tekshiruvlarining sof (kamera va face-api'siz) mantiqi.
 * Hammasi 68 nuqtali landmark massivi (`FaceLandmarks68.positions`) bilan ishlaydi,
 * shuning uchun unit testda soxta nuqtalar bilan tekshiriladi.
 *
 * Asosiy qoida: haqiqiy odam tabiiy harakat bilan o'tishi kerak, rasm esa o'ta olmasligi kerak.
 * Shuning uchun hamma o'lchov piksel emas, yuzning o'z o'lchamlariga nisbat.
 */

export interface Pt {
  x: number;
  y: number;
}

export type TurnDirection = 'LEFT' | 'RIGHT';

export type LivenessAction = { kind: 'TURN'; direction: TurnDirection } | { kind: 'BLINK' };

const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);
const mid = (a: Pt, b: Pt): Pt => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

/**
 * Boshning chap/o'ngga burilishi: burun uchining ko'zlar o'rtasidan siljishi,
 * ko'zlar tashqi burchaklari orasidagi masofaga nisbatan.
 * Musbat: LEFT tomonga, manfiy: RIGHT tomonga. Ko'zlar topilmasa null.
 *
 * Tekis rasmni qo'lda burish bu nisbatni deyarli o'zgartirmaydi (hamma nuqta bir xil siqiladi),
 * haqiqiy bosh burilganda esa burun ko'zlarga nisbatan siljiydi.
 */
export function turnOffset(p: readonly Pt[]): number | null {
  const nose = p[30];
  const leftEye = p[36];
  const rightEye = p[45];
  const eyeDist = Math.abs(rightEye.x - leftEye.x);
  if (eyeDist < 1) return null;
  const centerX = (leftEye.x + rightEye.x) / 2;
  return (nose.x - centerX) / eyeDist;
}

/**
 * Ko'z ochiqligi: ikki ko'z qovoqlari orasidagi o'rtacha masofa,
 * ko'zlar o'rtasidan og'iz burchaklari o'rtasigacha bo'lgan masofaga nisbatan.
 *
 * Nega EAR (ko'z balandligi / ko'z kengligi) emas: rasmni orqaga egganda hamma vertikal
 * masofa qisqaradi, EAR tushadi va "ko'z yumildi" bo'lib ko'rinadi. Bu yerda ikkala masofa
 * ham vertikal, shuning uchun egilganda nisbat o'zgarmaydi. Faqat qovoq yopilsa tushadi.
 */
export function eyeOpenness(p: readonly Pt[]): number | null {
  const leftGap = (dist(p[37], p[41]) + dist(p[38], p[40])) / 2;
  const rightGap = (dist(p[43], p[47]) + dist(p[44], p[46])) / 2;
  const eyesMid = mid(mid(p[36], p[39]), mid(p[42], p[45]));
  const mouthMid = mid(p[48], p[54]);
  const faceHeight = dist(eyesMid, mouthMid);
  if (faceHeight < 1) return null;
  return (leftGap + rightGap) / 2 / faceHeight;
}

const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  const m = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[m] : (sorted[m - 1] + sorted[m]) / 2;
};

/**
 * Haqiqiy ko'z qisish: "ochiq → yopiq → yana ochiq" ketma-ketligi.
 * Ochiq holat (baseline) oxirgi kadrlarning medianasi, shuning uchun har bir odamning
 * ko'z shakliga moslashadi. Bir kadrlik shovqin baseline'ni buzmaydi.
 */
export class BlinkDetector {
  private history: number[] = [];
  private closedAt?: number;
  private baseline = 0;

  constructor(
    /**
     * Shu ulushdan pastga tushsa "yopiq" (20% yumilish). face-api'ning 68 nuqtali modeli yumuq
     * ko'zni to'liq yopmaydi (EAR ~0.30 dan ~0.22 gacha tushadi), shuning uchun chegara yumshoq.
     * Qimirlamay turgan rasmdagi shovqin ~5%, bunga yetmaydi.
     */
    private readonly closeRatio = 0.8,
    /** Shu ulushga qaytsa "yana ochiq". */
    private readonly reopenRatio = 0.9,
    /** Baseline uchun kamida shuncha ochiq kadr kerak. */
    private readonly minBaselineFrames = 3,
    private readonly historySize = 7,
    /**
     * Ko'z shundan uzoq "yopiq" tursa, bu ko'z qisish emas, boshqa narsa (masalan yuz holati
     * o'zgardi): baseline qaytadan yig'iladi. Ko'zni ataylab sekin yumib ochadiganlar uchun katta.
     */
    private readonly maxClosedMs = 4000,
  ) {}

  reset() {
    this.history = [];
    this.closedAt = undefined;
    this.baseline = 0;
  }

  /** Ochiq ko'z darajasi; hali yig'ilmagan bo'lsa null. */
  get openBaseline(): number | null {
    return this.history.length >= this.minBaselineFrames ? this.baseline : null;
  }

  get isClosed(): boolean {
    return this.closedAt !== undefined;
  }

  /** Debug: "yopiq" va "yana ochiq" chegaralari, baseline'ga ulush sifatida. */
  get ratios() {
    return { close: this.closeRatio, reopen: this.reopenRatio };
  }

  /** true: shu kadrda ko'z qisish tugadi (ko'z yana ochildi). */
  update(openness: number, now: number): boolean {
    if (this.closedAt !== undefined) {
      if (openness >= this.baseline * this.reopenRatio) {
        this.closedAt = undefined;
        return true;
      }
      if (now - this.closedAt > this.maxClosedMs) {
        this.reset();
      }
      return false;
    }

    if (
      this.history.length >= this.minBaselineFrames &&
      openness < this.baseline * this.closeRatio
    ) {
      this.closedAt = now;
      return false;
    }

    this.history.push(openness);
    if (this.history.length > this.historySize) this.history.shift();
    this.baseline = median(this.history);
    return false;
  }
}

export type TurnResult = 'PASS' | 'WAIT' | 'WRONG';

/**
 * Burilish topshirig'ini kuzatadi.
 * - Burilish faqat topshiriq chiqqandan keyin boshlangan bo'lsa hisoblanadi: avval yuz
 *   hech qaysi tomonga burilmagan holatda ko'rinishi kerak. Oldingi topshiriqdan qolgan
 *   burilish yangi topshiriqni darhol o'tkazib yubormaydi.
 * - Teskari tomonga aniq burilish (ketma-ket 2 kadr) WRONG. Bir lahzalik adashish hisoblanmaydi.
 */
export class TurnTracker {
  private seenNeutral = false;
  private wrongFrames = 0;

  constructor(
    private readonly leftRatio: number,
    private readonly rightRatio: number,
    private readonly wrongFramesToFail = 2,
  ) {}

  reset() {
    this.seenNeutral = false;
    this.wrongFrames = 0;
  }

  isTurned(offset: number): boolean {
    return offset > this.leftRatio || offset < -this.rightRatio;
  }

  update(offset: number, direction: TurnDirection): TurnResult {
    const turnedLeft = offset > this.leftRatio;
    const turnedRight = offset < -this.rightRatio;

    if (!turnedLeft && !turnedRight) {
      this.seenNeutral = true;
      this.wrongFrames = 0;
      return 'WAIT';
    }
    if (!this.seenNeutral) return 'WAIT';

    if (direction === 'LEFT' ? turnedLeft : turnedRight) return 'PASS';

    this.wrongFrames++;
    if (this.wrongFrames >= this.wrongFramesToFail) {
      this.wrongFrames = 0;
      this.seenNeutral = false;
      return 'WRONG';
    }
    return 'WAIT';
  }
}

const opposite = (d: TurnDirection): TurnDirection => (d === 'LEFT' ? 'RIGHT' : 'LEFT');

export const randomDirection = (random: () => number = Math.random): TurnDirection =>
  random() < 0.5 ? 'LEFT' : 'RIGHT';

/**
 * Har urinish uchun tasodifiy topshiriqlar: 2 ta burilish va 1 ta ko'z qisish, tartibi va
 * yo'nalishlari tasodifiy (8 xil variant). Oldindan yozilgan video ketma-ketlikni topishi qiyin.
 * Odam uchun esa ish hajmi avvalgidek: buriladi, ko'zini qisadi, yana buriladi.
 *
 * Ikki burilish yonma-yon kelsa, yo'nalishlari teskari bo'ladi: aks holda strelka o'zgarmay
 * qoladi va odam keyingi topshiriqqa o'tganini sezmaydi.
 */
export function buildPlan(random: () => number = Math.random): LivenessAction[] {
  const orders: ('TURN' | 'BLINK')[][] = [
    ['TURN', 'BLINK', 'TURN'],
    ['BLINK', 'TURN', 'TURN'],
    ['TURN', 'TURN', 'BLINK'],
  ];
  const order = orders[Math.min(orders.length - 1, Math.floor(random() * orders.length))];

  const plan: LivenessAction[] = [];
  for (const kind of order) {
    if (kind === 'BLINK') {
      plan.push({ kind: 'BLINK' });
      continue;
    }
    const prev = plan[plan.length - 1];
    const direction = prev?.kind === 'TURN' ? opposite(prev.direction) : randomDirection(random);
    plan.push({ kind: 'TURN', direction });
  }
  return plan;
}
