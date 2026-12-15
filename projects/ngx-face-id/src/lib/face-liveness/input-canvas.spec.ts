import { fitWithin, MAX_INPUT_SIDE } from './input-canvas';

describe('fitWithin', () => {
  it('caps the long side at 1024 px', () => {
    expect(MAX_INPUT_SIDE).toBe(1024);
    expect(fitWithin(3024, 4032)).toEqual({ width: 768, height: 1024 });
    expect(fitWithin(4032, 3024)).toEqual({ width: 1024, height: 768 });
  });

  it('keeps the aspect ratio, rounding to whole pixels', () => {
    expect(fitWithin(1920, 1080)).toEqual({ width: 1024, height: 576 });
    expect(fitWithin(3000, 1001)).toEqual({ width: 1024, height: 342 });
  });

  it('never enlarges a smaller image', () => {
    expect(fitWithin(640, 480)).toEqual({ width: 640, height: 480 });
    expect(fitWithin(1024, 1024)).toEqual({ width: 1024, height: 1024 });
  });
});
