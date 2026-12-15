/**
 * Detektor va yuzni tanish tarmog'iga beriladigan rasmning eng uzun tomoni, px.
 *
 * Tarmoq faqat 150x150 tekislangan qirqimni ko'radi, detektor ham rasmni o'zi kichraytiradi:
 * kattaroq rasm aniqlik bermaydi, faqat xotira oladi. Telefon kamerasining 12 MP rasmi asl
 * o'lchamida canvas'lar va WebGL teksturalarida ~750 MB bo'lardi, iOS Safari esa bunday sahifani
 * qayta yuklaydi. 1024 px da pasport uslubidagi rasmda yuz ~300–400 px, qirqimdan ancha katta.
 */
export const MAX_INPUT_SIDE = 1024;

/** O'lchamni nisbatini saqlab `maxSide` ga sig'diradi; kichigi o'zgarmaydi. */
export function fitWithin(
  width: number,
  height: number,
  maxSide = MAX_INPUT_SIDE,
): { width: number; height: number } {
  const scale = Math.min(1, maxSide / Math.max(width, height));
  return { width: Math.round(width * scale), height: Math.round(height * scale) };
}

/**
 * Rasmning asl piksellaridan (sahifada ko'rsatilgan o'lchamidan emas) canvas, uzun tomoni
 * {@link MAX_INPUT_SIDE} gacha. Kichik canvas o'zi qaytadi, qolgan hollarda yangi canvas:
 * uni chaqirgan tomon {@link releaseCanvas} bilan bo'shatadi.
 */
export function toInputCanvas(img: HTMLImageElement | HTMLCanvasElement): HTMLCanvasElement {
  const isCanvas = img instanceof HTMLCanvasElement;
  const srcWidth = isCanvas ? img.width : img.naturalWidth || img.width;
  const srcHeight = isCanvas ? img.height : img.naturalHeight || img.height;
  const { width, height } = fitWithin(srcWidth, srcHeight);
  if (isCanvas && width === srcWidth && height === srcHeight) return img;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, width, height);
  return canvas;
}

/**
 * iOS Safari canvas xotirasini kechikib qaytaradi va hammasi uchun umumiy chegarasi bor:
 * o'lchamni 0 qilish xotirani darhol bo'shatadi.
 */
export function releaseCanvas(canvas: HTMLCanvasElement) {
  canvas.width = 0;
  canvas.height = 0;
}
