import { TestBed } from '@angular/core/testing';
import { NGX_FACE_ID_CONFIG, provideNgxFaceId } from '@utamuratov/ngx-face-id/config';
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
