/*
 * Public API Surface of ngx-face-id
 */

export * from '@utamuratov/ngx-face-id/config';
export * from './lib/face-liveness/face-liveness';
export * from './lib/face-liveness/liveness.service';
export * from './lib/face-liveness/face-id.service';
export type {
  FlashColor,
  FlashReport,
  ScoreSummary,
} from './lib/face-liveness/liveness-signals';
