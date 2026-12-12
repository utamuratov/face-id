/**
 * Liveness'ning qo'shimcha signallari: anti-spoof model ballari va ekran rangini chaqnatish.
 * Sof funksiyalar (kamera va modelsiz), unit testda tekshiriladi.
 *
 * Hozircha kuzatish rejimida: ballar hisoblanadi va hisobotda qaytadi, lekin hech kimni rad
 * etmaydi. Yomon kamera va xira yorug'likda haqiqiy odamning bali ham past chiqishi mumkin,
 * chegara real qurilmalardagi ma'lumot bilan tanlanadi.
 */

export type Rgb = readonly [number, number, number];

export interface ScoreSummary {
  /** Eng past ball (0..1). */
  min: number;
  /** O'rtacha ball (0..1). */
  avg: number;
  /** Nechta kadr bo'yicha. */
  frames: number;
}

/** Kadrlar bo'yicha ballar xulosasi; ball bo'lmasa null. NaN va noto'g'ri qiymatlar tashlanadi. */
export function summarizeScores(values: readonly (number | undefined | null)[]): ScoreSummary | null {
  const v = values.filter((x): x is number => typeof x === 'number' && Number.isFinite(x));
  if (!v.length) return null;
  return {
    min: Math.min(...v),
    avg: v.reduce((a, b) => a + b, 0) / v.length,
    frames: v.length,
  };
}

// ---------- RANG CHAQNATISH ----------

/**
 * Chaqnatiladigan ranglar. Tirik yuz ekran nurini qaytaradi, ya'ni yuz rangi ekran rangi tomon
 * siljiydi. Boshqa ekranda qo'yilgan video o'z nurini chiqaradi va nurni ko'zgudek qaytaradi:
 * undagi yuz rangi deyarli siljimaydi.
 *
 * Yorqinligi to'liq emas va har biri ~0.6 soniya turadi (sekundiga 3 martadan kam almashadi):
 * fotosensitivlik uchun xavfsiz chegara (WCAG 2.3.1).
 */
export const FLASH_COLORS: Readonly<Record<'RED' | 'GREEN' | 'BLUE', Rgb>> = {
  RED: [235, 60, 60],
  GREEN: [60, 220, 90],
  BLUE: [60, 90, 235],
};
export type FlashColor = keyof typeof FLASH_COLORS;

/** Ranglar tartibi har urinishda tasodifiy (Fisher–Yates). */
export function buildFlashPlan(random: () => number = Math.random): FlashColor[] {
  const plan = Object.keys(FLASH_COLORS) as FlashColor[];
  for (let i = plan.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [plan[i], plan[j]] = [plan[j], plan[i]];
  }
  return plan;
}

export interface FlashTiming {
  /** Har rang shuncha ms turadi. */
  phaseMs: number;
  /** Rang almashgandan keyin shuncha ms o'lchanmaydi: ekran o'tishi va kamera kechikishi. */
  settleMs: number;
}

export const DEFAULT_FLASH_TIMING: FlashTiming = { phaseMs: 600, settleMs: 200 };

/**
 * Chaqnatish boshlanganidan `elapsedMs` o'tganda qaysi faza: indeks va o'lchash mumkinmi.
 * Hamma faza tugagan bo'lsa null.
 */
export function flashPhaseAt(
  elapsedMs: number,
  phases: number,
  timing: FlashTiming = DEFAULT_FLASH_TIMING,
): { index: number; measure: boolean } | null {
  if (elapsedMs < 0) return { index: 0, measure: false };
  const index = Math.floor(elapsedMs / timing.phaseMs);
  if (index >= phases) return null;
  return { index, measure: elapsedMs - index * timing.phaseMs >= timing.settleMs };
}

export interface FlashSample {
  phase: number;
  /** Yuz markazi (burun, yonoqlar) o'rtacha rangi. */
  face: Rgb;
  /** Yuzdan tashqari kadr o'rtacha rangi: solishtirish uchun. */
  background: Rgb;
}

export interface FlashReport {
  /** Ranglar tartibi. */
  plan: FlashColor[];
  /**
   * Yuz rangi fazalar orasida kutilgan tomonga qanchalik mos siljigani, -1..1 (o'rtacha kosinus).
   * Tirik yuzda musbat bo'lishi kutiladi; 0 atrofida bo'lsa, signal yo'q (yorug' xona, video yoki
   * kamera rangni o'zi to'g'irlab qo'ygan).
   */
  score: number;
  /** Yuz rangining kutilgan tomonga siljishi, xromatiklik birligida (0.01 = 1%). */
  amplitude: number;
  /** Fon uchun xuddi shu siljish: yuz kameraga fondan yaqin, shuning uchun odatda kichikroq. */
  backgroundAmplitude: number;
  /** Har fazada nechta kadr o'lchandi. */
  samplesPerPhase: number[];
}

/** Rangning xromatikligi: yorqinlikdan qat'i nazar, rang qaysi tomonga og'gan (r+g+b = 1). */
export function chromaticity(c: Rgb): Rgb {
  const sum = c[0] + c[1] + c[2];
  if (sum <= 0) return [1 / 3, 1 / 3, 1 / 3];
  return [c[0] / sum, c[1] / sum, c[2] / sum];
}

const sub = (a: Rgb, b: Rgb): Rgb => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Rgb, b: Rgb) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a: Rgb) => Math.sqrt(dot(a, a));

function meanRgb(list: readonly Rgb[]): Rgb | null {
  if (!list.length) return null;
  const s = list.reduce<[number, number, number]>(
    (acc, c) => [acc[0] + c[0], acc[1] + c[1], acc[2] + c[2]],
    [0, 0, 0],
  );
  return [s[0] / list.length, s[1] / list.length, s[2] / list.length];
}

/**
 * Chaqnatish natijasi. Har juft faza (masalan qizil va ko'k) solishtiriladi: yuz rangidagi farq
 * ekran ranglari farqi tomon qanchalik siljigani. Juftlab solishtirish kameraning asta-sekin oq
 * balansni o'zgartirishini bekor qiladi, alohida "rangsiz" faza kerak bo'lmaydi.
 * Kamida ikkita fazada kadr bo'lmasa null.
 */
export function scoreFlash(plan: readonly FlashColor[], samples: readonly FlashSample[]): FlashReport | null {
  const perPhase = plan.map((_, i) => samples.filter((s) => s.phase === i));
  const face = perPhase.map((list) => meanRgb(list.map((s) => s.face)));
  const background = perPhase.map((list) => meanRgb(list.map((s) => s.background)));

  const cosines: number[] = [];
  const amplitudes: number[] = [];
  const bgAmplitudes: number[] = [];
  for (let i = 0; i < plan.length; i++) {
    for (let j = i + 1; j < plan.length; j++) {
      const fi = face[i];
      const fj = face[j];
      if (!fi || !fj) continue;
      const expected = sub(chromaticity(FLASH_COLORS[plan[i]]), chromaticity(FLASH_COLORS[plan[j]]));
      const unit = len(expected);
      const observed = sub(chromaticity(fi), chromaticity(fj));
      const observedLen = len(observed);
      const projection = dot(observed, expected) / unit;
      cosines.push(observedLen > 0 ? projection / observedLen : 0);
      amplitudes.push(projection);
      const bi = background[i];
      const bj = background[j];
      if (bi && bj) {
        bgAmplitudes.push(dot(sub(chromaticity(bi), chromaticity(bj)), expected) / unit);
      }
    }
  }
  if (!cosines.length) return null;

  const avg = (v: number[]) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : 0);
  return {
    plan: [...plan],
    score: avg(cosines),
    amplitude: avg(amplitudes),
    backgroundAmplitude: avg(bgAmplitudes),
    samplesPerPhase: perPhase.map((l) => l.length),
  };
}

/** Kadr ichidagi to'rtburchak, piksellarda. */
export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * RGBA piksellardan `inside` to'rtburchak ichidagi va tashqarisidagi o'rtacha rang.
 * `step`: har nechanchi pikselni olish (tezlik uchun).
 */
export function regionMeans(
  data: ArrayLike<number>,
  width: number,
  height: number,
  inside: Rect,
  step = 2,
): { inside: Rgb | null; outside: Rgb | null } {
  const x0 = Math.max(0, Math.floor(inside.x));
  const y0 = Math.max(0, Math.floor(inside.y));
  const x1 = Math.min(width, Math.ceil(inside.x + inside.width));
  const y1 = Math.min(height, Math.ceil(inside.y + inside.height));
  const inSum = [0, 0, 0];
  const outSum = [0, 0, 0];
  let inN = 0;
  let outN = 0;
  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      const k = (y * width + x) * 4;
      const target = x >= x0 && x < x1 && y >= y0 && y < y1 ? inSum : outSum;
      target[0] += data[k];
      target[1] += data[k + 1];
      target[2] += data[k + 2];
      if (target === inSum) inN++;
      else outN++;
    }
  }
  const mean = (s: number[], n: number): Rgb | null => (n ? [s[0] / n, s[1] / n, s[2] / n] : null);
  return { inside: mean(inSum, inN), outside: mean(outSum, outN) };
}

/**
 * Yuz qutisidan rang o'lchanadigan markaziy qism: burun va yonoqlar. Soch, fon va ko'zlar
 * (ko'zoynak yaltirashi) kirmaydi.
 */
export function faceSkinRect(box: Rect): Rect {
  return {
    x: box.x + box.width * 0.25,
    y: box.y + box.height * 0.4,
    width: box.width * 0.5,
    height: box.height * 0.4,
  };
}
