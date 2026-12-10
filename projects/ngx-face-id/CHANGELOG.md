# Changelog

## 2.0.3

- `provideNgxFaceId`, `NGX_FACE_ID_CONFIG`, `NgxFaceIdConfig` and `DEFAULT_NGX_FACE_ID_CONFIG` are also served from
  a new entry point, `@utamuratov/ngx-face-id/config`, which does not import face-api.js. Import the provider from it
  in the root app config: face-api.js and TensorFlow.js then stay in the lazy chunks that open the camera.
  The main entry point still exports the same symbols, so existing imports keep working. No behaviour changes.

## 2.0.2

Docs and comments only: wording cleanup in the README and code comments. No behaviour changes.

## 2.0.1

Docs only: the README links to the demo on GitHub Pages (https://utamuratov.github.io/face-id/). No code changes.

## 2.0.0

The library now carries the code that runs in production, unchanged in behaviour.

### Breaking

- `FaceIdService.evaluate` decides on the closest frame: PASS under 0.45, SHUBHALI under 0.52, FAIL otherwise.
  1.x required every frame under 0.55 and an average under 0.51.
- Models load from `provideNgxFaceId({ modelsUrl })` (default `/models`) instead of a hard-coded `/models`.

### Added

- Model weights are kept in Cache Storage (`face-api-models-v1`) and not downloaded again on every visit.
- `LivenessService` and its step types are exported: a host can show `MY_ID_FAIL` with
  `updateStepWithDelay('MY_ID_FAIL', 0)`.
- `FaceVerifyResult` reports the closest and the worst frame (`verySimilarFace*`, `veryStrangeFace*`, `avgDistance`).

### Changed

- Liveness: debounced step and oval-status changes, easier turn thresholds, 300 ms frame interval,
  `isMobile` also treats a window narrower than 768 px as mobile.
- Challenge hint text: "Kameraga qarang va yuzingizni chapga/o'ngga buring".
