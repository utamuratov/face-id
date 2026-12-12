import { alignedFaceRect, MESH_EYE_LEFT, MESH_EYE_RIGHT, MESH_MOUTH } from './face-recognition-net';

/**
 * Soxta mesh: ko'z va og'iz konturlari bitta nuqtada.
 * Ko'zlar (100, 100) va (200, 100), og'iz (150, 190): ko'zlardan og'izgacha ~103.
 */
function mesh(shift = { x: 0, y: 0 }) {
  const m: number[][] = Array.from({ length: 468 }, () => [0, 0, 0]);
  const put = (idx: number[], x: number, y: number) =>
    idx.forEach((i) => (m[i] = [x + shift.x, y + shift.y, 0]));
  put(MESH_EYE_LEFT, 100, 100);
  put(MESH_EYE_RIGHT, 200, 100);
  put(MESH_MOUTH, 150, 190);
  return m;
}

/**
 * Bu qirqim LFW'da o'lchangan descriptor'lar bilan bir xil bo'lishi kerak:
 * formula o'zgarsa, chegaralar (0.45 / 0.52) qayta o'lchanishi kerak.
 */
describe('alignedFaceRect', () => {
  it('is face-api align(): side = eye-to-mouth / 0.45, centred at 0.5 / 0.43', () => {
    const toMouth = Math.hypot(50, 90);
    const size = Math.floor(toMouth / 0.45);
    const refX = (100 + 200 + 150) / 3;
    const refY = (100 + 100 + 190) / 3;

    expect(alignedFaceRect(mesh(), 1000, 1000)).toEqual({
      x: Math.floor(refX - 0.5 * size),
      y: Math.floor(refY - 0.43 * size),
      width: size,
      height: size,
    });
  });

  it('clips at the image border', () => {
    const r = alignedFaceRect(mesh({ x: -100, y: -50 }), 300, 200)!;

    expect(r.x).toBe(0);
    expect(r.y).toBe(0);
    expect(r.width).toBeLessThanOrEqual(300);
    expect(r.height).toBeLessThanOrEqual(200);
  });

  it('is null without a full mesh or for a face outside the image', () => {
    expect(alignedFaceRect(undefined, 100, 100)).toBeNull();
    expect(alignedFaceRect([[1, 2, 3]], 100, 100)).toBeNull();
    expect(alignedFaceRect(mesh({ x: 5000, y: 0 }), 300, 300)).toBeNull();
  });
});
