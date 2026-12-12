import {
  buildFlashPlan,
  chromaticity,
  faceSkinRect,
  FLASH_COLORS,
  FlashColor,
  FlashSample,
  flashPhaseAt,
  regionMeans,
  Rgb,
  scoreFlash,
  summarizeScores,
} from './liveness-signals';

function seeded(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
}

describe('summarizeScores', () => {
  it('returns min, average and frame count', () => {
    const s = summarizeScores([0.9, 0.5, 0.7])!;

    expect(s.min).toBe(0.5);
    expect(s.avg).toBeCloseTo(0.7);
    expect(s.frames).toBe(3);
  });

  it('skips missing and invalid scores, null when none are left', () => {
    expect(summarizeScores([undefined, 0.8, null, NaN])).toEqual({ min: 0.8, avg: 0.8, frames: 1 });
    expect(summarizeScores([])).toBeNull();
    expect(summarizeScores([undefined, null])).toBeNull();
  });
});

describe('buildFlashPlan', () => {
  it('uses every colour once, in all 6 orders', () => {
    const random = seeded(7);
    const seen = new Set<string>();
    for (let i = 0; i < 300; i++) {
      const plan = buildFlashPlan(random);
      expect([...plan].sort()).toEqual(['BLUE', 'GREEN', 'RED']);
      seen.add(plan.join(','));
    }
    expect(seen.size).toBe(6);
  });
});

describe('flashPhaseAt', () => {
  const timing = { phaseMs: 600, settleMs: 200 };

  it('measures only after the colour settles in each phase', () => {
    expect(flashPhaseAt(0, 3, timing)).toEqual({ index: 0, measure: false });
    expect(flashPhaseAt(199, 3, timing)).toEqual({ index: 0, measure: false });
    expect(flashPhaseAt(200, 3, timing)).toEqual({ index: 0, measure: true });
    expect(flashPhaseAt(650, 3, timing)).toEqual({ index: 1, measure: false });
    expect(flashPhaseAt(1799, 3, timing)).toEqual({ index: 2, measure: true });
  });

  it('ends after the last phase', () => {
    expect(flashPhaseAt(1800, 3, timing)).toBeNull();
  });

  it('changes colour less than 3 times a second (photosensitivity)', () => {
    expect(1000 / timing.phaseMs).toBeLessThan(3);
  });
});

/**
 * Soxta kamera: yuz `skin` rangida, ekran rangi uni `gain` ulushda o'z tomoniga tortadi.
 * Tirik yuz: gain katta; boshqa ekrandagi video: gain ~0.
 */
function samplesFor(plan: FlashColor[], gain: number, bgGain = gain / 4, perPhase = 3): FlashSample[] {
  const skin: Rgb = [180, 130, 110];
  const wall: Rgb = [120, 120, 120];
  const mix = (base: Rgb, light: Rgb, g: number): Rgb => [
    base[0] * (1 - g) + light[0] * g,
    base[1] * (1 - g) + light[1] * g,
    base[2] * (1 - g) + light[2] * g,
  ];
  return plan.flatMap((color, phase) =>
    Array.from({ length: perPhase }, () => ({
      phase,
      face: mix(skin, FLASH_COLORS[color], gain),
      background: mix(wall, FLASH_COLORS[color], bgGain),
    })),
  );
}

describe('scoreFlash', () => {
  const plan: FlashColor[] = ['GREEN', 'RED', 'BLUE'];

  it('scores a face that follows the screen colour near 1', () => {
    const report = scoreFlash(plan, samplesFor(plan, 0.1))!;

    expect(report.score).toBeGreaterThan(0.95);
    expect(report.amplitude).toBeGreaterThan(0.02);
    expect(report.backgroundAmplitude).toBeLessThan(report.amplitude);
    expect(report.samplesPerPhase).toEqual([3, 3, 3]);
    expect(report.plan).toEqual(plan);
  });

  it('gives no amplitude when the face colour does not change (replay on a screen)', () => {
    const report = scoreFlash(plan, samplesFor(plan, 0))!;

    expect(report.amplitude).toBeCloseTo(0, 6);
  });

  it('scores a face that changes against the screen colour below 0', () => {
    const reversed: FlashColor[] = ['BLUE', 'GREEN', 'RED'];
    // The camera saw the colours of `reversed` while the screen showed `plan`
    const samples = samplesFor(reversed, 0.1);

    expect(scoreFlash(plan, samples)!.score).toBeLessThan(0);
  });

  it('is not fooled by a slow white-balance drift shared by all phases', () => {
    const drifted = samplesFor(plan, 0.1).map((s) => ({
      ...s,
      face: [s.face[0] * 1.1, s.face[1], s.face[2] * 0.9] as Rgb,
    }));

    expect(scoreFlash(plan, drifted)!.score).toBeGreaterThan(0.8);
  });

  it('works with one phase missing and is null with fewer than two phases', () => {
    const samples = samplesFor(plan, 0.1).filter((s) => s.phase !== 1);

    expect(scoreFlash(plan, samples)!.samplesPerPhase).toEqual([3, 0, 3]);
    expect(scoreFlash(plan, samples.filter((s) => s.phase === 0))).toBeNull();
    expect(scoreFlash(plan, [])).toBeNull();
  });
});

describe('chromaticity', () => {
  it('ignores brightness', () => {
    expect(chromaticity([200, 100, 100])).toEqual(chromaticity([100, 50, 50]));
    expect(chromaticity([0, 0, 0])).toEqual([1 / 3, 1 / 3, 1 / 3]);
  });
});

describe('regionMeans', () => {
  it('averages pixels inside and outside a rectangle', () => {
    // 4x2 RGBA: left half red, right half blue
    const w = 4;
    const h = 2;
    const data = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const k = (y * w + x) * 4;
        data.set(x < 2 ? [255, 0, 0, 255] : [0, 0, 255, 255], k);
      }

    const m = regionMeans(data, w, h, { x: 0, y: 0, width: 2, height: 2 }, 1);

    expect(m.inside).toEqual([255, 0, 0]);
    expect(m.outside).toEqual([0, 0, 255]);
  });

  it('returns null for an empty side', () => {
    const data = new Uint8ClampedArray(2 * 2 * 4);
    const m = regionMeans(data, 2, 2, { x: -5, y: -5, width: 20, height: 20 }, 1);

    expect(m.outside).toBeNull();
    expect(m.inside).toEqual([0, 0, 0]);
  });
});

describe('faceSkinRect', () => {
  it('takes the central lower part of the face box', () => {
    expect(faceSkinRect({ x: 100, y: 100, width: 200, height: 200 })).toEqual({
      x: 150,
      y: 180,
      width: 100,
      height: 80,
    });
  });
});
