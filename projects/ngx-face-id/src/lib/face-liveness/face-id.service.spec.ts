import { TestBed } from '@angular/core/testing';
import { NGX_FACE_ID_CONFIG, provideNgxFaceId } from '@utamuratov/ngx-face-id/config';
import { firstValueFrom } from 'rxjs';
import { FaceIdService } from './face-id.service';
import type { FaceResult } from '@vladmandic/human';
import type { MockInstance } from 'vitest';
import { FaceInput, HumanEngine } from './human-engine';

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

  it('passes when the closest frame is under 0.325', () => {
    const result = service.evaluate([0.45, 0.324, 0.5]);

    expect(result.status).toBe('PASS');
    expect(result.verySimilarFaceOrderIndex).toBe(1);
    expect(result.verySimilarFaceDistance).toBe(0.324);
  });

  it('is doubtful from 0.325 up to 0.37', () => {
    expect(service.evaluate([0.325]).status).toBe('SHUBHALI');
    expect(service.evaluate([0.369, 0.6]).status).toBe('SHUBHALI');
  });

  it('fails from 0.37', () => {
    expect(service.evaluate([0.37, 0.8]).status).toBe('FAIL');
  });

  it('decides on the best frame only, however bad the others are', () => {
    expect(service.evaluate([0.9, 0.9, 0.2]).status).toBe('PASS');
  });

  it('reports the worst frame at or above 0.39', () => {
    const result = service.evaluate([0.3, 0.4, 0.5, 0.39]);

    expect(result.veryStrangeFaceOrderIndex).toBe(2);
    expect(result.maxStrangeFaceDistance).toBe(0.5);
  });

  it('reports no strange frame when all are under 0.39', () => {
    const result = service.evaluate([0.3, 0.389]);

    expect(result.veryStrangeFaceOrderIndex).toBeUndefined();
    expect(result.maxStrangeFaceDistance).toBe(0.39);
  });

  it('returns min distance, average and per-frame similarity', () => {
    const result = service.evaluate([0.21, 0.42]);

    expect(result.distance).toBe(0.21);
    expect(result.avgDistance).toBeCloseTo(0.315);
    expect(result.details).toEqual({ distances: [0.21, 0.42], similarities: [98, 37] });
  });

  it('takes the similarity from the deciding frame, not the average', () => {
    // O'rtacha 0.37 (FAIL darajasi), lekin qaror eng yaqin kadr bo'yicha PASS
    const result = service.evaluate([0.3, 0.5, 0.31]);

    expect(result.status).toBe('PASS');
    expect(result.similarity).toBe(84);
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

  it('passes under 0.325', async () => {
    expect(await verifyAt(0.324)).toEqual({ distance: 0.324, similarity: 80, status: 'PASS' });
  });

  it('is doubtful from 0.325 up to 0.37', async () => {
    expect((await verifyAt(0.325)).status).toBe('SHUBHALI');
    expect((await verifyAt(0.369)).status).toBe('SHUBHALI');
  });

  it('fails from 0.37', async () => {
    expect((await verifyAt(0.37)).status).toBe('FAIL');
    expect((await verifyAt(0.45)).status).toBe('FAIL');
  });

  it('decides like evaluate on a single frame', () => {
    for (const d of [0.2, 0.324, 0.325, 0.35, 0.369, 0.37, 0.6]) {
      expect(service.statusFor(d)).toBe(service.evaluate([d]).status);
    }
  });
});

/** The percentage users see: tied to the decision, never contradicting it. */
describe('FaceIdService.distanceToSimilarity', () => {
  let service: FaceIdService;

  beforeEach(() => {
    TestBed.configureTestingModule({});
    service = TestBed.inject(FaceIdService);
  });

  it('is 100% up to 0.2, 80% at PASS, 60% at SHUBHALI, 0% from 0.5', () => {
    expect(service.distanceToSimilarity(0)).toBe(100);
    expect(service.distanceToSimilarity(0.2)).toBe(100);
    expect(service.distanceToSimilarity(0.3249)).toBe(80);
    expect(service.distanceToSimilarity(0.3699)).toBe(60);
    expect(service.distanceToSimilarity(0.5)).toBe(0);
    expect(service.distanceToSimilarity(0.9)).toBe(0);
  });

  it('is linear between the anchors', () => {
    expect(service.distanceToSimilarity(0.306)).toBe(83); // LFW: median same-person pair
    expect(service.distanceToSimilarity(0.43)).toBe(32); // LFW: closest 1% of strangers
  });

  it('rounds down at a boundary instead of crossing into the better band', () => {
    expect(service.distanceToSimilarity(0.325)).toBe(79);
    expect(service.distanceToSimilarity(0.37)).toBe(59);
  });

  it('matches the status everywhere: PASS >= 80, SHUBHALI 60-79, FAIL < 60', () => {
    for (let i = 0; i <= 1000; i++) {
      const d = i / 1000;
      const percent = service.distanceToSimilarity(d);
      const band = percent >= 80 ? 'PASS' : percent >= 60 ? 'SHUBHALI' : 'FAIL';
      expect(band, `distance ${d} -> ${percent}%`).toBe(service.statusFor(d));
    }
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
 * A phone camera photo (12 MP) at full size is ~750 MB of canvases and WebGL textures, and iOS
 * reloads the page. The network only ever sees a 150x150 crop, so the input is capped first.
 */
describe('FaceIdService.getDescriptor input size', () => {
  let service: FaceIdService;
  let detect: MockInstance<HumanEngine['detect']>;
  let descriptor: ReturnType<typeof vi.fn>;
  let drawn: { width: number; height: number }[];

  /** A face mesh with the five alignment points, enough for faceAlignment(). */
  const mesh = Array.from({ length: 468 }, (_, i) => [100 + (i % 7) * 10, 100 + (i % 5) * 12, 0]);
  const image = (width: number, height: number) =>
    ({ naturalWidth: width, naturalHeight: height }) as HTMLImageElement;

  beforeEach(() => {
    TestBed.configureTestingModule({});
    service = TestBed.inject(FaceIdService);
    drawn = [];
    // jsdom has no canvas: drawImage only records the target size
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (
      this: HTMLCanvasElement,
    ) {
      const canvas = this;
      return {
        drawImage: () => drawn.push({ width: canvas.width, height: canvas.height }),
      } as unknown as CanvasRenderingContext2D;
    } as unknown as HTMLCanvasElement['getContext']);
    detect = vi
      .spyOn(TestBed.inject(HumanEngine), 'detect')
      .mockResolvedValue({ mesh } as unknown as FaceResult);
    descriptor = vi.fn().mockResolvedValue(new Float32Array(128));
    vi.spyOn(
      service as unknown as { recognition: () => Promise<unknown> },
      'recognition',
    ).mockResolvedValue({ descriptor });
  });

  afterEach(() => vi.restoreAllMocks());

  const sizeOf = (canvas: FaceInput) => ({ width: canvas.width, height: canvas.height });

  it('scales a 12 MP photo down to 1024 px on the long side', async () => {
    await service.getDescriptor(image(3024, 4032));

    expect(drawn).toEqual([{ width: 768, height: 1024 }]);
    expect(detect.mock.calls[0][0]).toBe(descriptor.mock.calls[0][0]);
  });

  it('keeps a small photo at its natural size, not the size it is shown at', async () => {
    await service.getDescriptor({ ...image(640, 480), width: 48, height: 48 } as HTMLImageElement);

    expect(drawn).toEqual([{ width: 640, height: 480 }]);
  });

  it('passes a small canvas through untouched', async () => {
    const canvas = Object.assign(document.createElement('canvas'), { width: 640, height: 480 });

    await service.getDescriptor(canvas);

    expect(detect.mock.calls[0][0]).toBe(canvas);
    expect(sizeOf(canvas)).toEqual({ width: 640, height: 480 });
    expect(drawn).toEqual([]);
  });

  it('copies a large canvas down instead of using it as is', async () => {
    const canvas = Object.assign(document.createElement('canvas'), { width: 4032, height: 3024 });

    await service.getDescriptor(canvas);

    expect(drawn).toEqual([{ width: 1024, height: 768 }]);
    expect(detect.mock.calls[0][0]).not.toBe(canvas);
    expect(sizeOf(canvas)).toEqual({ width: 4032, height: 3024 });
  });

  it('frees the temporary canvas once the descriptor is ready', async () => {
    await service.getDescriptor(image(3024, 4032));

    expect(sizeOf(detect.mock.calls[0][0])).toEqual({ width: 0, height: 0 });
  });

  it('frees the temporary canvas when no face is found', async () => {
    detect.mockResolvedValue(undefined);

    await expect(service.getDescriptor(image(3024, 4032))).rejects.toThrowError('Yuz topilmadi');
    expect(sizeOf(detect.mock.calls[0][0])).toEqual({ width: 0, height: 0 });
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
    const result = service.evaluateFrames([0.3, 0.5, 0.31]);

    expect(result.status).toBe('PASS');
    expect(result.verySimilarFaceOrderIndex).toBe(0);
    expect(result.veryStrangeFaceOrderIndex).toBe(1);
  });

  it('skips a frame with no face instead of failing, keeping frame indexes', () => {
    const result = service.evaluateFrames([0.35, null, 0.3]);

    expect(result.status).toBe('PASS');
    expect(result.verySimilarFaceOrderIndex).toBe(2);
    expect(result.details?.distances).toEqual([0.35, 0.3]);
    expect(result.details?.frameIndexes).toEqual([0, 2]);
  });

  it('decides exactly as evaluate when every frame has a face', () => {
    const distances = [0.36, 0.45, 0.34];

    expect(service.evaluateFrames(distances).status).toBe(service.evaluate(distances).status);
  });

  it('fails with "Yuz topilmadi" only when no frame has a face', () => {
    expect(() => service.evaluateFrames([null, null, null])).toThrowError('Yuz topilmadi');
  });
});
