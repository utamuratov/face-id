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

/**
 * Boshning chap/o'ngga burilishi: burun uchining ko'zlar o'rtasidan siljishi,
 * ko'zlar tashqi burchaklari orasidagi masofaga nisbatan.
 * Musbat: LEFT tomonga, manfiy: RIGHT tomonga. Ko'zlar topilmasa null.
 *
 * Tekis rasmni qo'lda burish yoki egish bu nisbatni o'zgartirmaydi (hamma nuqta bir xil
 * siqiladi), haqiqiy bosh burilganda esa burun ko'zlarga nisbatan siljiydi: rasm bu
 * topshiriqdan o'ta olmaydi.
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

export type TurnResult = 'PASS' | 'WAIT' | 'WRONG';

/**
 * Burilish topshirig'ini kuzatadi.
 * - Burilish faqat yuz to'g'ri holatda ko'ringandan keyin boshlangan bo'lsa hisoblanadi.
 *   Oldingi topshiriqdan qolgan burilish yangi topshiriqni darhol o'tkazib yubormaydi;
 *   shu payt ekranda "Kameraga to'g'ri qarang" chiqadi (`awaitingCenter`).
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

  /** neutralNow: yuz hozir to'g'ri turgani ma'lum (keraksiz "to'g'ri qarang" chiqmasligi uchun). */
  reset(neutralNow = false) {
    this.seenNeutral = neutralNow;
    this.wrongFrames = 0;
  }

  /** Yuz hali to'g'ri holatga qaytmagan: topshiriq strelkasi ko'rsatilmaydi. */
  get awaitingCenter(): boolean {
    return !this.seenNeutral;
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

export const opposite = (d: TurnDirection): TurnDirection => (d === 'LEFT' ? 'RIGHT' : 'LEFT');

/**
 * Har urinish uchun tasodifiy burilishlar: `count` ta, har birining yo'nalishi tasodifiy
 * (2 ta bo'lsa 4, 3 ta bo'lsa 8 xil variant). Oldindan yozilgan video ketma-ketlikni topishi qiyin,
 * odam uchun esa har biri oddiy burilish.
 */
export function buildPlan(count = 2, random: () => number = Math.random): TurnDirection[] {
  return Array.from({ length: count }, () => (random() < 0.5 ? 'LEFT' : 'RIGHT'));
}
