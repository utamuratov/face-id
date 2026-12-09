import { isMobile } from './is-mobile';

describe('isMobile', () => {
  const desktopUa =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';

  function stub(userAgent: string, narrow: boolean) {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(userAgent);
    window.matchMedia = vi.fn().mockReturnValue({ matches: narrow }) as typeof window.matchMedia;
  }

  afterEach(() => vi.restoreAllMocks());

  it('is false on a wide desktop browser', () => {
    stub(desktopUa, false);

    expect(isMobile()).toBe(false);
  });

  it('is true for a phone user agent', () => {
    stub('Mozilla/5.0 (Linux; Android 14) Mobile Safari/537.36', false);

    expect(isMobile()).toBe(true);
  });

  it('is true for a narrow desktop window', () => {
    stub(desktopUa, true);

    expect(isMobile()).toBe(true);
  });
});
