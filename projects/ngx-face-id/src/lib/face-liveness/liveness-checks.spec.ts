import {
  BlinkDetector,
  buildPlan,
  eyeOpenness,
  Pt,
  TurnTracker,
  turnOffset,
} from './liveness-checks';

/**
 * Soxta 68 nuqtali yuz: ko'zlar tashqi burchaklari orasi 100, ko'zlardan og'izgacha 80.
 * eyeGap: qovoqlar orasi (ochiq ~10), noseShift: burun siljishi, ko'zlar orasiga nisbatan.
 */
function face({ eyeGap = 10, noseShift = 0 } = {}): Pt[] {
  const p: Pt[] = Array.from({ length: 68 }, () => ({ x: 150, y: 140 }));
  const eye = (start: number, x0: number) => {
    const top = 100 - eyeGap / 2;
    const bottom = 100 + eyeGap / 2;
    p[start] = { x: x0, y: 100 };
    p[start + 1] = { x: x0 + 10, y: top };
    p[start + 2] = { x: x0 + 20, y: top };
    p[start + 3] = { x: x0 + 30, y: 100 };
    p[start + 4] = { x: x0 + 20, y: bottom };
    p[start + 5] = { x: x0 + 10, y: bottom };
  };
  eye(36, 100);
  eye(42, 170);
  p[30] = { x: 150 + noseShift * 100, y: 140 };
  p[48] = { x: 125, y: 180 };
  p[54] = { x: 175, y: 180 };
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
    expect(turnOffset(face({ noseShift: 0.2 }))!).toBeCloseTo(0.2);
    expect(turnOffset(face({ noseShift: -0.2 }))!).toBeCloseTo(-0.2);
  });

  it('does not change when a flat photo is rotated or moved closer', () => {
    const photo = face({ noseShift: 0.02 });
    for (const [sx, sy] of [
      [0.6, 1],
      [1, 0.6],
      [1.5, 1.5],
    ]) {
      expect(turnOffset(squeeze(photo, sx, sy))!).toBeCloseTo(0.02);
    }
  });
});

describe('eyeOpenness', () => {
  it('drops when the eyelids close', () => {
    const open = eyeOpenness(face({ eyeGap: 10 }))!;
    const closed = eyeOpenness(face({ eyeGap: 3 }))!;

    expect(closed / open).toBeCloseTo(0.3);
  });

  it('does not drop when a photo is tilted back (an EAR check would see a blink)', () => {
    const open = eyeOpenness(face())!;

    expect(eyeOpenness(squeeze(face(), 1, 0.6))!).toBeCloseTo(open);
    expect(eyeOpenness(squeeze(face(), 0.6, 1))!).toBeCloseTo(open);
  });
});

describe('BlinkDetector', () => {
  const OPEN = 0.125;
  let t = 0;
  const feed = (d: BlinkDetector, values: number[], stepMs = 120) =>
    values.map((v) => d.update(v, (t += stepMs)));

  beforeEach(() => (t = 0));

  it('counts open, closed, open again', () => {
    const d = new BlinkDetector();
    const results = feed(d, [OPEN, OPEN, OPEN, OPEN * 0.6, OPEN * 0.95]);

    expect(results).toEqual([false, false, false, false, true]);
  });

  it('accepts a soft blink of about 25%, as face-api reports real blinks', () => {
    const d = new BlinkDetector();

    expect(feed(d, [OPEN, OPEN, OPEN, OPEN * 0.76, OPEN]).at(-1)).toBe(true);
  });

  it('accepts a slow, deliberate blink with the eyes closed for 2 seconds', () => {
    const d = new BlinkDetector();
    feed(d, [OPEN, OPEN, OPEN]);
    feed(d, Array(16).fill(OPEN * 0.5)); // ~2 s

    expect(feed(d, [OPEN]).at(-1)).toBe(true);
  });

  it('needs a few open frames first, so a blink right at the start is not misread', () => {
    const d = new BlinkDetector();

    expect(feed(d, [OPEN, OPEN * 0.5, OPEN]).some(Boolean)).toBe(false);
  });

  it('never fires on landmark noise of a still photo (±5%)', () => {
    const d = new BlinkDetector();
    const random = seeded(7);
    const noisy = Array.from({ length: 500 }, () => OPEN * (0.95 + random() * 0.1));

    expect(feed(d, noisy).some(Boolean)).toBe(false);
  });

  it('does not count a dip that never reopens, and recovers its baseline afterwards', () => {
    const d = new BlinkDetector();
    feed(d, [OPEN, OPEN, OPEN]);
    // Eyes "closed" for over 4 s: not a blink, baseline is rebuilt from the new level
    expect(feed(d, Array(40).fill(OPEN * 0.6)).some(Boolean)).toBe(false);

    const low = OPEN * 0.6;
    expect(feed(d, [low, low, low, low * 0.5, low]).at(-1)).toBe(true);
  });
});

describe('TurnTracker', () => {
  const tracker = () => new TurnTracker(0.15, 0.11);

  it('passes a turn made after the prompt appears', () => {
    const t = tracker();

    expect(t.update(0, 'LEFT')).toBe('WAIT');
    expect(t.update(0.2, 'LEFT')).toBe('PASS');
  });

  it('does not pass a turn still held from before the prompt', () => {
    const t = tracker();

    expect(t.update(0.2, 'LEFT')).toBe('WAIT');
    expect(t.update(0.2, 'LEFT')).toBe('WAIT');
    expect(t.update(0.05, 'LEFT')).toBe('WAIT');
    expect(t.update(0.2, 'LEFT')).toBe('PASS');
  });

  it('accepts a person whose resting pose leans to one side', () => {
    const t = tracker();

    expect(t.update(0.12, 'LEFT')).toBe('WAIT'); // not past the threshold: counts as neutral
    expect(t.update(0.16, 'LEFT')).toBe('PASS');
  });

  it('ignores a one-frame slip the wrong way', () => {
    const t = tracker();
    t.update(0, 'LEFT');

    expect(t.update(-0.2, 'LEFT')).toBe('WAIT');
    expect(t.update(0.2, 'LEFT')).toBe('PASS');
  });

  it('reports a clear wrong turn once, then waits for neutral again', () => {
    const t = tracker();
    t.update(0, 'LEFT');

    expect(t.update(-0.2, 'LEFT')).toBe('WAIT');
    expect(t.update(-0.2, 'LEFT')).toBe('WRONG');
    expect(t.update(-0.2, 'LEFT')).toBe('WAIT');
    expect(t.update(0.2, 'LEFT')).toBe('WAIT');
    t.update(0, 'LEFT');
    expect(t.update(0.2, 'LEFT')).toBe('PASS');
  });
});

describe('buildPlan', () => {
  it('always asks for two turns and one blink', () => {
    const random = seeded(1);
    for (let i = 0; i < 200; i++) {
      const plan = buildPlan(random);
      expect(plan.length).toBe(3);
      expect(plan.filter((a) => a.kind === 'BLINK').length).toBe(1);
    }
  });

  it('never gives the same direction twice in a row, so the arrow visibly changes', () => {
    const random = seeded(2);
    for (let i = 0; i < 200; i++) {
      const plan = buildPlan(random);
      plan.forEach((a, j) => {
        const next = plan[j + 1];
        if (a.kind === 'TURN' && next?.kind === 'TURN') {
          expect(next.direction).not.toBe(a.direction);
        }
      });
    }
  });

  it('produces all 8 variants', () => {
    const random = seeded(3);
    const seen = new Set<string>();
    for (let i = 0; i < 500; i++) {
      seen.add(
        buildPlan(random)
          .map((a) => (a.kind === 'TURN' ? a.direction : 'BLINK'))
          .join(','),
      );
    }

    expect(seen.size).toBe(8);
  });
});
