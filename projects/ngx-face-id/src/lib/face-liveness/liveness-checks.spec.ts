import {
  buildPlan,
  FaceKeypoints,
  keypointsFromMesh,
  MESH_EYE_OUTER_LEFT,
  MESH_EYE_OUTER_RIGHT,
  MESH_NOSE_TIP,
  opposite,
  toLegacyBox,
  TurnTracker,
  turnOffset,
} from './liveness-checks';

/**
 * Soxta yuz: ko'zlar tashqi burchaklari orasi 100.
 * noseShift: burun siljishi, ko'zlar orasiga nisbatan.
 */
function face(noseShift = 0): FaceKeypoints {
  return {
    leftEye: { x: 100, y: 100 },
    rightEye: { x: 200, y: 100 },
    nose: { x: 150 + noseShift * 100, y: 140 },
  };
}

/** Tekis rasmni kameraga nisbatan egish/burish: bir o'q bo'yicha bir tekis siqish. */
const squeeze = (k: FaceKeypoints, sx: number, sy: number): FaceKeypoints => {
  const s = (p: { x: number; y: number }) => ({ x: p.x * sx, y: p.y * sy });
  return { nose: s(k.nose), leftEye: s(k.leftEye), rightEye: s(k.rightEye) };
};

describe('keypointsFromMesh', () => {
  it('takes the nose tip and outer eye corners from the 468-point mesh', () => {
    const mesh = Array.from({ length: 468 }, () => [0, 0, 0]);
    mesh[MESH_NOSE_TIP] = [150, 140, -10];
    mesh[MESH_EYE_OUTER_LEFT] = [100, 100, 0];
    mesh[MESH_EYE_OUTER_RIGHT] = [200, 100, 0];

    expect(keypointsFromMesh(mesh)).toEqual(face(0));
  });

  it('returns null for a missing or short mesh', () => {
    expect(keypointsFromMesh(undefined)).toBeNull();
    expect(keypointsFromMesh([[1, 2]])).toBeNull();
  });
});

/** Takrorlanadigan "tasodifiy" sonlar (testlar har safar bir xil). */
function seeded(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
}

describe('turnOffset', () => {
  it('is positive for LEFT and negative for RIGHT', () => {
    expect(turnOffset(face(0.2))!).toBeCloseTo(0.2);
    expect(turnOffset(face(-0.2))!).toBeCloseTo(-0.2);
  });

  it('is null without keypoints or with collapsed eyes', () => {
    expect(turnOffset(null)).toBeNull();
    expect(turnOffset({ ...face(), rightEye: { x: 100.5, y: 100 } })).toBeNull();
  });

  it('does not change when a flat photo is rotated, tilted or moved closer', () => {
    const photo = face(0.02);
    for (const [sx, sy] of [
      [0.6, 1],
      [1, 0.6],
      [1.5, 1.5],
    ]) {
      expect(turnOffset(squeeze(photo, sx, sy))!).toBeCloseTo(0.02);
    }
  });
});

describe('TurnTracker', () => {
  const tracker = () => new TurnTracker(0.15, 0.11);

  it('passes a turn made after the prompt appears', () => {
    const t = tracker();

    expect(t.update(0, 'LEFT')).toBe('WAIT');
    expect(t.update(0.2, 'LEFT')).toBe('PASS');
  });

  it('passes on the first turned frame when the face was known to be straight', () => {
    const t = tracker();
    t.reset(true);

    expect(t.awaitingCenter).toBe(false);
    expect(t.update(0.2, 'LEFT')).toBe('PASS');
  });

  it('does not pass a turn still held from the previous one, and asks to look straight', () => {
    const t = tracker();
    t.reset(false);

    expect(t.update(0.2, 'LEFT')).toBe('WAIT');
    expect(t.awaitingCenter).toBe(true);
    expect(t.update(0.05, 'LEFT')).toBe('WAIT');
    expect(t.awaitingCenter).toBe(false);
    expect(t.update(0.2, 'LEFT')).toBe('PASS');
  });

  it('does not count turning back through the other side as a mistake', () => {
    const t = tracker();
    t.reset(false); // just turned RIGHT, now asked LEFT

    expect(t.update(-0.2, 'LEFT')).toBe('WAIT');
    expect(t.update(-0.2, 'LEFT')).toBe('WAIT');
    expect(t.update(0, 'LEFT')).toBe('WAIT');
    expect(t.update(0.2, 'LEFT')).toBe('PASS');
  });

  it('accepts a person whose resting pose leans to one side', () => {
    const t = tracker();

    expect(t.update(0.12, 'LEFT')).toBe('WAIT'); // not past the threshold: counts as straight
    expect(t.update(0.16, 'LEFT')).toBe('PASS');
  });

  it('ignores a one-frame slip the wrong way', () => {
    const t = tracker();
    t.update(0, 'LEFT');

    expect(t.update(-0.2, 'LEFT')).toBe('WAIT');
    expect(t.update(0.2, 'LEFT')).toBe('PASS');
  });

  it('reports a clear wrong turn once, then asks to look straight again', () => {
    const t = tracker();
    t.update(0, 'LEFT');

    expect(t.update(-0.2, 'LEFT')).toBe('WAIT');
    expect(t.update(-0.2, 'LEFT')).toBe('WRONG');
    expect(t.awaitingCenter).toBe(true);
    expect(t.update(-0.2, 'LEFT')).toBe('WAIT');
    expect(t.update(0.2, 'LEFT')).toBe('WAIT');
    t.update(0, 'LEFT');
    expect(t.update(0.2, 'LEFT')).toBe('PASS');
  });
});

describe('buildPlan', () => {
  it('asks for two turns by default', () => {
    const random = seeded(1);
    for (let i = 0; i < 100; i++) {
      expect(buildPlan(undefined, random).length).toBe(2);
    }
  });

  it('produces all 4 variants of two turns', () => {
    const random = seeded(4);
    const seen = new Set<string>();
    for (let i = 0; i < 200; i++) {
      seen.add(buildPlan(2, random).join(','));
    }

    expect(seen.size).toBe(4);
  });

  it('produces all 8 variants of three turns', () => {
    const random = seeded(3);
    const seen = new Set<string>();
    for (let i = 0; i < 500; i++) {
      seen.add(buildPlan(3, random).join(','));
    }

    expect(seen.size).toBe(8);
  });

  it('opposite flips the direction', () => {
    expect(opposite('LEFT')).toBe('RIGHT');
    expect(opposite('RIGHT')).toBe('LEFT');
  });
});

describe('toLegacyBox', () => {
  it('shrinks the Human box to the face-api box the oval thresholds were tuned on', () => {
    // A Human box 1.268x wider and 1.289x taller than face-api's, centred 6.7% higher
    const legacy = { x: 100, y: 100, width: 200, height: 220 };
    const human = {
      width: legacy.width * 1.268,
      height: legacy.height * 1.289,
      cx: legacy.x + legacy.width / 2 + 0.003 * legacy.width,
      cy: legacy.y + legacy.height / 2 - 0.067 * legacy.height,
    };
    const b = toLegacyBox({
      x: human.cx - human.width / 2,
      y: human.cy - human.height / 2,
      width: human.width,
      height: human.height,
    });

    expect(b.x).toBeCloseTo(legacy.x);
    expect(b.y).toBeCloseTo(legacy.y);
    expect(b.width).toBeCloseTo(legacy.width);
    expect(b.height).toBeCloseTo(legacy.height);
  });

  it('keeps the oval fill ratio of a face at the right distance below "too close"', () => {
    // Median Human box area is 1.64x face-api's: a face at fill 0.8 would read 1.31 > 1.1 unconverted
    const b = toLegacyBox({ x: 0, y: 0, width: 1.268, height: 1.289 });

    expect(b.width * b.height).toBeCloseTo(1);
  });
});
