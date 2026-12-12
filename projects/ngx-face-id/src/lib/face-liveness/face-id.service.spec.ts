import { TestBed } from '@angular/core/testing';
import { NGX_FACE_ID_CONFIG, provideNgxFaceId } from '@utamuratov/ngx-face-id/config';
import { firstValueFrom } from 'rxjs';
import { FaceIdService } from './face-id.service';

/**
 * Pins the decision rule that runs in production.
 * A change here changes who passes Face ID: update these numbers only on purpose.
 */
describe('FaceIdService.evaluate', () => {
  let service: FaceIdService;

  beforeEach(() => {
    TestBed.configureTestingModule({});
    service = TestBed.inject(FaceIdService);
  });

  it('passes when the closest frame is under 0.45', () => {
    const result = service.evaluate([0.6, 0.449, 0.7]);

    expect(result.status).toBe('PASS');
    expect(result.verySimilarFaceOrderIndex).toBe(1);
    expect(result.verySimilarFaceDistance).toBe(0.449);
  });

  it('is doubtful from 0.45 up to 0.52', () => {
    expect(service.evaluate([0.45]).status).toBe('SHUBHALI');
    expect(service.evaluate([0.519, 0.6]).status).toBe('SHUBHALI');
  });

  it('fails from 0.52', () => {
    expect(service.evaluate([0.52, 0.8]).status).toBe('FAIL');
  });

  it('decides on the best frame only, however bad the others are', () => {
    expect(service.evaluate([0.9, 0.9, 0.3]).status).toBe('PASS');
  });

  it('reports the worst frame at or above 0.55', () => {
    const result = service.evaluate([0.4, 0.56, 0.7, 0.55]);

    expect(result.veryStrangeFaceOrderIndex).toBe(2);
    expect(result.maxStrangeFaceDistance).toBe(0.7);
  });

  it('reports no strange frame when all are under 0.55', () => {
    const result = service.evaluate([0.4, 0.54]);

    expect(result.veryStrangeFaceOrderIndex).toBeUndefined();
    expect(result.maxStrangeFaceDistance).toBe(0.55);
  });

  it('returns min distance, average and per-frame similarity', () => {
    const result = service.evaluate([0.3, 0.6]);

    expect(result.distance).toBe(0.3);
    expect(result.avgDistance).toBeCloseTo(0.45);
    expect(result.similarity).toBe(25);
    expect(result.details).toEqual({ distances: [0.3, 0.6], similarities: [50, 0] });
  });
});

/** Two photos: exactly the same thresholds as verifyMultiple$. Only PASS grants access. */
describe('FaceIdService.verify$', () => {
  let service: FaceIdService;
  const img = {} as HTMLImageElement;

  beforeEach(() => {
    TestBed.configureTestingModule({});
    service = TestBed.inject(FaceIdService);
  });

  afterEach(() => vi.restoreAllMocks());

  const verifyAt = (distance: number) => {
    vi.spyOn(service, 'compareFaces').mockResolvedValue(distance);
    return firstValueFrom(service.verify$(img, img));
  };

  it('passes under 0.45', async () => {
    expect(await verifyAt(0.449)).toEqual({ distance: 0.449, similarity: 25, status: 'PASS' });
  });

  it('is doubtful from 0.45 up to 0.52', async () => {
    expect((await verifyAt(0.45)).status).toBe('SHUBHALI');
    expect((await verifyAt(0.519)).status).toBe('SHUBHALI');
  });

  it('fails from 0.52', async () => {
    expect((await verifyAt(0.52)).status).toBe('FAIL');
    expect((await verifyAt(0.55)).status).toBe('FAIL');
  });

  it('decides like evaluate on a single frame', () => {
    for (const d of [0.3, 0.449, 0.45, 0.5, 0.519, 0.52, 0.7]) {
      expect(service.statusFor(d)).toBe(service.evaluate([d]).status);
    }
  });
});

describe('FaceIdService.distanceToSimilarity', () => {
  it('maps 0 to 100% and 0.6 or more to 0%', () => {
    const service = TestBed.inject(FaceIdService);

    expect(service.distanceToSimilarity(0)).toBe(100);
    expect(service.distanceToSimilarity(0.3)).toBe(50);
    expect(service.distanceToSimilarity(0.6)).toBe(0);
    expect(service.distanceToSimilarity(0.9)).toBe(0);
  });
});

describe('NGX_FACE_ID_CONFIG', () => {
  it('serves models from /models by default', () => {
    TestBed.configureTestingModule({});

    expect(TestBed.inject(NGX_FACE_ID_CONFIG).modelsUrl).toBe('/models');
  });

  it('takes the models URL from provideNgxFaceId', () => {
    TestBed.configureTestingModule({
      providers: [provideNgxFaceId({ modelsUrl: '/admin/models' })],
    });

    expect(TestBed.inject(NGX_FACE_ID_CONFIG).modelsUrl).toBe('/admin/models');
  });
});

/**
 * Liveness frames: straight, turned, straight. A turned face is far from the photo on file,
 * and the detector may miss it entirely; neither may fail a real person.
 */
describe('FaceIdService.evaluateFrames', () => {
  let service: FaceIdService;

  beforeEach(() => {
    TestBed.configureTestingModule({});
    service = TestBed.inject(FaceIdService);
  });

  it('passes when only the turned frame is far', () => {
    const result = service.evaluateFrames([0.4, 0.7, 0.42]);

    expect(result.status).toBe('PASS');
    expect(result.verySimilarFaceOrderIndex).toBe(0);
    expect(result.veryStrangeFaceOrderIndex).toBe(1);
  });

  it('skips a frame with no face instead of failing, keeping frame indexes', () => {
    const result = service.evaluateFrames([0.48, null, 0.41]);

    expect(result.status).toBe('PASS');
    expect(result.verySimilarFaceOrderIndex).toBe(2);
    expect(result.details?.distances).toEqual([0.48, 0.41]);
    expect(result.details?.frameIndexes).toEqual([0, 2]);
  });

  it('decides exactly as evaluate when every frame has a face', () => {
    const distances = [0.5, 0.6, 0.47];

    expect(service.evaluateFrames(distances).status).toBe(service.evaluate(distances).status);
  });

  it('fails with "Yuz topilmadi" only when no frame has a face', () => {
    expect(() => service.evaluateFrames([null, null, null])).toThrowError('Yuz topilmadi');
  });
});
