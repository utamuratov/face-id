import { ALIGN_POINTS, FaceAlignment, faceAlignment, toUnitLength } from './face-recognition-net';

/** Soxta mesh: tekislash nuqtalari shablonda, `place` bilan rasmga ko'chirilgan. */
function mesh(place: (x: number, y: number) => [number, number]) {
  const m: number[][] = Array.from({ length: 468 }, () => [0, 0, 0]);
  for (const p of ALIGN_POINTS) m[p.mesh] = [...place(p.x, p.y), 0];
  return m;
}

const apply = ({ a, b, tx, ty }: FaceAlignment, x: number, y: number) => [a * x - b * y + tx, b * x + a * y + ty];

/**
 * Bu tekislash LFW'da o'lchangan descriptor'lar bilan bir xil bo'lishi kerak:
 * shablon yoki nuqtalar o'zgarsa, chegaralar (0.325 / 0.37) qayta o'lchanishi kerak.
 */
describe('faceAlignment', () => {
  it('is dlib face chip 150 / padding 0.25: eyes, inner corners and nose bottom', () => {
    expect(ALIGN_POINTS.map((p) => p.mesh)).toEqual([33, 133, 362, 263, 2]);
    // dlib shablonidagi 36-nuqta: (0.121737 + 0.25) / 1.5 * 150
    expect(ALIGN_POINTS[0].x).toBeCloseTo(37.1737, 3);
    expect(ALIGN_POINTS[0].y).toBeCloseTo(46.6423, 3);
  });

  it('is the identity when the face already sits on the template', () => {
    const t = faceAlignment(mesh((x, y) => [x, y]))!;

    expect(t.a).toBeCloseTo(1, 9);
    expect(t.b).toBeCloseTo(0, 9);
    expect(t.tx).toBeCloseTo(0, 6);
    expect(t.ty).toBeCloseTo(0, 6);
  });

  it('undoes rotation, scale and shift of a tilted face', () => {
    const angle = (25 * Math.PI) / 180;
    const place = (x: number, y: number): [number, number] => [
      3 * (Math.cos(angle) * x - Math.sin(angle) * y) + 400,
      3 * (Math.sin(angle) * x + Math.cos(angle) * y) + 120,
    ];
    const t = faceAlignment(mesh(place))!;

    for (const p of ALIGN_POINTS) {
      const [x, y] = apply(t, ...place(p.x, p.y));
      expect(x).toBeCloseTo(p.x, 6);
      expect(y).toBeCloseTo(p.y, 6);
    }
  });

  it('is null without a full mesh or for collapsed points', () => {
    expect(faceAlignment(undefined)).toBeNull();
    expect(faceAlignment([[1, 2, 3]])).toBeNull();
    expect(faceAlignment(mesh(() => [10, 10]))).toBeNull();
  });
});

describe('toUnitLength', () => {
  it('scales the descriptor to length 1 and keeps its direction', () => {
    expect(Array.from(toUnitLength(Float32Array.from([3, 4])))).toEqual([
      expect.closeTo(0.6, 6),
      expect.closeTo(0.8, 6),
    ]);
  });

  it('leaves a zero vector alone', () => {
    expect(Array.from(toUnitLength(new Float32Array(3)))).toEqual([0, 0, 0]);
  });
});
