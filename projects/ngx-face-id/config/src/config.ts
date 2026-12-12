import { EnvironmentProviders, InjectionToken, makeEnvironmentProviders } from '@angular/core';

export interface NgxFaceIdConfig {
  /**
   * Where the Human model files are served from, without a trailing slash.
   * The app serves them itself (copy `node_modules/@utamuratov/ngx-face-id/models`
   * into its assets), so a base-href app passes its prefix, e.g. `/admin/models`.
   */
  modelsUrl: string;
  /**
   * Run the anti-spoof and liveness models on each liveness frame and report their scores in
   * `LivenessReport.real` / `.live`. Observation only: no score rejects anyone yet.
   * Off makes each frame a little faster.
   */
  antispoof: boolean;
  /**
   * While the person holds still, tint the screen around the oval red, green and blue
   * (random order, 0.6 s each) and measure how the face colour follows, against a replay on
   * another screen. Reported in `LivenessReport.flash`. Observation only: no score rejects anyone yet.
   * Off by default until it is shown to separate a live face from a replay on real phones: until then
   * the person would see the colours change and gain nothing from it.
   */
  flash: boolean;
}

export const DEFAULT_NGX_FACE_ID_CONFIG: NgxFaceIdConfig = {
  modelsUrl: '/models',
  antispoof: true,
  flash: false,
};

export const NGX_FACE_ID_CONFIG = new InjectionToken<NgxFaceIdConfig>('NGX_FACE_ID_CONFIG', {
  providedIn: 'root',
  factory: () => DEFAULT_NGX_FACE_ID_CONFIG,
});

export function provideNgxFaceId(config: Partial<NgxFaceIdConfig>): EnvironmentProviders {
  return makeEnvironmentProviders([
    {
      provide: NGX_FACE_ID_CONFIG,
      useValue: { ...DEFAULT_NGX_FACE_ID_CONFIG, ...config },
    },
  ]);
}
