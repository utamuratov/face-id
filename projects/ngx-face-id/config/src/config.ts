import { EnvironmentProviders, InjectionToken, makeEnvironmentProviders } from '@angular/core';

export interface NgxFaceIdConfig {
  /**
   * Where the face-api.js weight files are served from, without a trailing slash.
   * The app serves them itself (copy `node_modules/@utamuratov/ngx-face-id/models`
   * into its assets), so a base-href app passes its prefix, e.g. `/admin/models`.
   */
  modelsUrl: string;
}

export const DEFAULT_NGX_FACE_ID_CONFIG: NgxFaceIdConfig = {
  modelsUrl: '/models',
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
