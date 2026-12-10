/*
 * Public API Surface of @utamuratov/ngx-face-id/config
 *
 * A separate entry point without face-api.js: an app imports provideNgxFaceId into its root config,
 * and face-api.js with TensorFlow.js stays in the lazy chunks that use the camera.
 */

export * from './config';
