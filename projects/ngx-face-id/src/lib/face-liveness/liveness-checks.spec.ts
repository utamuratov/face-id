import { buildPlan, opposite, Pt, TurnTracker, turnOffset } from './liveness-checks';

/**
 * Soxta 68 nuqtali yuz: ko'zlar tashqi burchaklari orasi 100.
 * noseShift: burun siljishi, ko'zlar orasiga nisbatan.
 */
function face(noseShift = 0): Pt[] {
  const p: Pt[] = Array.from({ length: 68 }, () => ({ x: 150, y: 140 }));
  p[36] = { x: 100, y: 100 };
  p[45] = { x: 200, y: 100 };
  p[30] = { x: 150 + noseShift * 100, y: 140 };
  return p;
}

/** Tekis rasmni kameraga nisbatan egish/burish: bir o'q bo'yicha bir tekis siqish. */
const squeeze = (p: Pt[], sx: number, sy: number) => p.map((q) => ({ x: q.x * sx, y: q.y * sy }));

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
