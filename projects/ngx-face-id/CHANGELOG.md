# Changelog

## 2.1.0 (unreleased)

Liveness is harder to pass with a photo or a replayed video, and no step needs anything but turning the head,
so everyone can pass it, including people who cannot blink on request.

- **Two turns in random directions** (4 variants per attempt) instead of "turn → blink → move head".
  One turn already stops a photo; more turns add little against a video and cost the person 1–2 s each.
  The blink step was dropped: it was fake in 2.0.x (any landmark jitter counted, so a still photo passed it),
  and a real blink check was unreliable with face-api.js landmarks and not possible for everyone.
- A flat photo cannot pass a turn: rotating or tilting it does not move the nose relative to the eyes.
- A turn counts only if it starts after the face was seen looking straight. After a turn, the oval shows
  "🙂 Kameraga to'g'ri qarang" until the person looks straight again, then the next arrow. So two turns the same
  way in a row are still visibly two steps, and a head still turned from the last step does not pass the next.
- Turning clearly the wrong way (2 frames in a row) counts as a mistake and asks to look straight again; a
  one-frame slip does not. After 3 mistakes the attempt restarts with a new sequence. A video swinging left and
  right keeps making them.
- If a turn is not done in 5 seconds, the other direction is offered (it was a random one), since turning one way
  can be harder for some people or camera positions.
- **3 frames instead of 5** go to `capturedImages`: at the start (straight), at the first turn and at the end
  (straight). Verify picks the closest frame, so turned faces were almost never used but each one slowed verify on
  phones. The turned frame stays as evidence for reviewing doubtful results. Check any host code that expects
  5 frames or indexes them.
- **`verifyMultiple$` skips a frame with no face** (for example the turned one) instead of failing the whole check
  with "Yuz topilmadi"; it fails only when no frame has a face. Indexes in the result stay in frame order, and the
  new `details.frameIndexes` says which frame each distance belongs to. New `evaluateFrames` does this for given
  distances. The decision rule is unchanged: the closest frame decides, so a far turned frame never fails a person.
  `similarity` is still from the average distance, so the turned frame lowers that number but not `status`.
- HOLD checks that the person looks straight and stays still. If they turn or move, only the 2-second timer
  restarts, not the attempt.
- New `LivenessService.currentMetrics` signal (`LivenessMetrics`): per-frame turn offset, thresholds, plan,
  wrong turns and detection time, for tuning on real devices. The demo shows it under the camera with
  `?debug=1`. For observation only: its shape may change in a minor version.
- `BLINK` and `HEAD` steps are no longer used; they stay in `LivenessStep` (deprecated) so existing code still
  compiles. Removed unused anti-spoofing fields.

Still client-side only: a virtual camera, edited JavaScript or a video made for this sequence can bypass it.
See README "Xavfsizlik".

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
