import { ApplicationConfig, provideBrowserGlobalErrorListeners } from '@angular/core';
import { provideRouter } from '@angular/router';
import { provideNgxFaceId } from '@utamuratov/ngx-face-id/config';

import { routes } from './app.routes';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideRouter(routes),
    // Relative to <base href>, so the demo also works when deployed under /face-id/.
    // ?flash=1 turns the colour flash on for phone tests (off by default in the library).
    provideNgxFaceId({
      modelsUrl: 'models',
      flash: new URLSearchParams(location.search).has('flash'),
    }),
  ],
};
