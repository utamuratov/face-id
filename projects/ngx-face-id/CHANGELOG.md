# Changelog

## 2.1.0 (unreleased)

Liveness is harder to pass with a photo or a replayed video. A real person does the same amount of work as before:
two head turns, one blink, then holds still for 2 seconds.

- **Blink is a real blink.** 2.0.x counted any frame-to-frame change in eye shape as a blink, so landmark jitter
  on a still photo passed this step in about a second. Now the eyes must close by at least 20% of their own open
  level and open again. Eye opening is measured against the eyes-to-mouth distance instead of the eye width, so
  tilting a photo back no longer looks like a blink.
- **Faster frames during the blink step** (as fast as detection allows, instead of every 300 ms), so short blinks
  are not missed. Other steps still run every 300 ms. Face-lost and outside-oval resets are now timed as well as
  counted, so the faster frames do not make them trigger sooner.
- **Random sequence per attempt:** two turns and one blink in random order and directions (8 variants), replacing
  the fixed "turn → blink → move head" order. When two turns come one after another they go opposite ways, so the
  arrow visibly changes.
- A turn counts only if it starts after the prompt appears: a head still turned from the previous step does not
  pass the next one.
- Turning clearly the wrong way (2 frames in a row) counts as a mistake. A one-frame slip does not. After 3 mistakes
  the attempt restarts with a new sequence; a video swinging left and right keeps making them.
- HOLD now checks that the person looks straight and stays still. If they turn or move, only the 2-second timer
  restarts, not the attempt.
- New `LivenessService.currentMetrics` signal (`LivenessMetrics`): per-frame eye openness, blink baseline, deepest
  blink, turn offset, wrong turns and detection time, for tuning thresholds on real devices. The demo shows it under
  the camera with `?debug=1`. For observation only: its shape may change in a minor version.
- The `HEAD` step is no longer used; it stays in `LivenessStep` (deprecated) so existing code still compiles.
- Removed unused anti-spoofing fields.

Still client-side only: a virtual camera or edited JavaScript can bypass it. See README "Xavfsizlik".

## 2.0.4

Liveness fixes: the "turn left/right" challenge no longer gets stuck on screen, and steps change more steadily.

- The challenge timed out after 5 seconds and was never renewed, so the prompt stayed and no turn was accepted.
  Now a new direction is given on timeout, and the timer starts only once the face is in the oval and the
  challenge is being checked.
- Step and oval-status changes are debounced as intended: a value shows only after it holds for its delay
  (300 ms for steps, 200/500 ms for the oval), and a one-frame jump does not flicker.
- A step change cannot fire twice while it is pending, so the challenge direction no longer re-rolls.
- Progress resets to the start only after 2 frames in a row outside the oval, not after one.
- Counters from a previous attempt (blinks, head position) are cleared when a new attempt starts.
- The turn threshold is relative to the distance between the eyes (0.11 right, 0.15 left) instead of
  fixed pixels, so it behaves the same at any camera resolution.
- Detection frames no longer overlap when one takes longer than 300 ms; frame errors are caught and logged.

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
