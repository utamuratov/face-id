/**
 * Liveness tekshiruvlarining sof (kamera va modelsiz) mantiqi: unit testda soxta nuqtalar bilan
 * tekshiriladi.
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
 * Burilish va qimirlamay turishni o'lchash uchun kerakli nuqtalar (kadr koordinatalarida, ko'zgusiz).
 * leftEye: kadrning chap tomonidagi ko'z tashqi burchagi (odamning o'ng ko'zi), rightEye: o'ng tomondagisi.
 */
export interface FaceKeypoints {
  nose: Pt;
  leftEye: Pt;
  rightEye: Pt;
}

/**
 * Human facemesh (468 nuqta, MediaPipe tartibi) dan kerakli nuqtalar:
 * 1: burun uchi, 33: kadrning chap tomonidagi ko'z tashqi burchagi, 263: o'ng tomondagisi.
 * 68 nuqtali face-api'dagi 30, 36, 45 bilan bir xil joylar.
 */
export const MESH_NOSE_TIP = 1;
export const MESH_EYE_OUTER_LEFT = 33;
export const MESH_EYE_OUTER_RIGHT = 263;

/** Mesh to'liq bo'lmasa (yuz topilmagan yoki model natija bermagan) null. */
export function keypointsFromMesh(
  mesh: readonly (readonly (number | undefined)[])[] | undefined,
): FaceKeypoints | null {
  const at = (i: number): Pt | null => {
    const [x, y] = mesh?.[i] ?? [];
    return typeof x === 'number' && typeof y === 'number' ? { x, y } : null;
  };
  const nose = at(MESH_NOSE_TIP);
  const leftEye = at(MESH_EYE_OUTER_LEFT);
  const rightEye = at(MESH_EYE_OUTER_RIGHT);
  return nose && leftEye && rightEye ? { nose, leftEye, rightEye } : null;
}

/** Ko'zlar tashqi burchaklari orasidagi masofa: hamma nisbatlar shunga bo'linadi. */
export const eyeDistance = (k: FaceKeypoints): number => Math.abs(k.rightEye.x - k.leftEye.x);

/**
 * Boshning chap/o'ngga burilishi: burun uchining ko'zlar o'rtasidan siljishi,
 * ko'zlar tashqi burchaklari orasidagi masofaga nisbatan.
 * Musbat: LEFT tomonga, manfiy: RIGHT tomonga. Ko'zlar topilmasa null.
 *
 * Tekis rasmni qo'lda burish yoki egish bu nisbatni o'zgartirmaydi (hamma nuqta bir xil
 * siqiladi), haqiqiy bosh burilganda esa burun ko'zlarga nisbatan siljiydi: rasm bu
 * topshiriqdan o'ta olmaydi.
 */
export function turnOffset(k: FaceKeypoints | null): number | null {
  if (!k) return null;
  const eyeDist = eyeDistance(k);
  if (eyeDist < 1) return null;
  const centerX = (k.leftEye.x + k.rightEye.x) / 2;
  return (k.nose.x - centerX) / eyeDist;
}

/** Kadrdagi to'rtburchak, piksellarda. */
export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Human qutisini 2.x dagi face-api TinyFaceDetector qutisi o'lchamiga keltirish.
 * Human qutisi kattaroq (peshona va jag'ni ham oladi): LFW'ning 268 rasmida median bo'yicha
 * 1.27x keng, 1.29x baland (maydoni 1.64x) va markazi balandligining 6.7% iga yuqori.
 * Oval chegaralari (ichida, "yaqinroq turing" 0.42, "juda yaqin" 1.1) face-api qutisiga
 * sozlangan: keltirilmasa, to'g'ri masofada turgan odamga "Kamera juda yaqin" chiqardi.
 */
export const HUMAN_BOX_TO_LEGACY = { width: 1 / 1.268, height: 1 / 1.289, shiftX: -0.003, shiftY: 0.067 };

export function toLegacyBox(box: Box): Box {
  const width = box.width * HUMAN_BOX_TO_LEGACY.width;
  const height = box.height * HUMAN_BOX_TO_LEGACY.height;
  const cx = box.x + box.width / 2 + HUMAN_BOX_TO_LEGACY.shiftX * width;
  const cy = box.y + box.height / 2 + HUMAN_BOX_TO_LEGACY.shiftY * height;
  return { x: cx - width / 2, y: cy - height / 2, width, height };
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
