# Changelog

## 3.0.1

### Fixed

- **iOS Safari reloaded the page during verify with a large reference photo.** `getDescriptor` (and so
  `verify$`, `verifyMultiple$`, `compareFaces`) passed the image through canvas and WebGL at its full size. A
  12 MP phone camera photo took several hundred MB of GPU memory, and iOS killed and reloaded the tab
  right after liveness, when verify started. Images whose long side is over 1024 px are now scaled down
  first; smaller images and canvases are used as before. The network only sees a 150x150 aligned crop, so
  nothing is lost: on the demo sample upscaled to 3024x4032, the same-person distance was 0.277 at full
  size and 0.205 after scaling, against 0.199 for the original photo (a large face sampled straight down to
  150x150 aliases). Measured in Chrome (`tf.memory().numBytesInGPUAllocated` after one `verify$`): +710 MB
  before, +24 MB after.
- Temporary canvases (the scaled input and each captured liveness frame) are released right after use:
  Safari frees canvas memory late and has a shared limit for all canvases on a page.

No API or threshold changes.

## 3.0.0

face-api.js is replaced by [Human](https://github.com/vladmandic/human). Verify keeps the 2.x false-match rate
and rejects far fewer real people (on LFW at `PASS`: 55% → 35%), `verify$` is now as strict as
`verifyMultiple$`, liveness keeps its steps, and two new anti-spoof signals are recorded without rejecting
anyone yet.

### Breaking

- **Peer dependency:** `face-api.js` → `@vladmandic/human@^3.3.6`. Uninstall face-api.js and install Human.
- **Models changed.** The package ships `blazeface`, `facemesh`, `antispoof`, `liveness` (Human) and
  `face_recognition_model-*` (the same recognition weights as 2.x), ~10 MB instead of ~12 MB. Keep the
  `angular.json` assets entry: it copies the new files. A host serving models from its own folder must
  replace that folder's contents.
- Human models are cached in IndexedDB. The recognition weights stay in Cache Storage `face-api-models-v1`,
  so 2.x users do not download them again.
- `NgxFaceIdConfig` has two new fields, `antispoof` (default `true`) and `flash` (default `false`). A host that builds the
  whole config object itself (not through `provideNgxFaceId`) must add them.
- The public API of `FaceIdService`, `LivenessService` and `NgxFaceLiveness` is unchanged otherwise;
  `getDescriptor` now also accepts a canvas.
- `allowedCommonJsDependencies: ["node-fetch"]` is no longer needed.
- **New distance scale and thresholds.** Descriptors come from a dlib-style aligned face and have length 1,
  so distances are smaller than in 2.x: `PASS` < 0.325 (was 0.45), `SHUBHALI` < 0.37 (was 0.52), "strange
  frame" ≥ 0.39 (was 0.55). Each was picked at the 2.x false-match rate (see below). Code that compares `distance` with its own numbers must switch to `FACE_VERIFY_THRESHOLDS`;
  descriptors stored from 2.x `getDescriptor` must be recomputed.
- **`similarity` follows the decision.** It was `(1 − distance / 0.6) × 100`, so a person who passed often
  saw 20–30%. Now it is piecewise linear between the thresholds (≤ 0.2 → 100%, 0.325 → 80%, 0.37 → 60%,
  ≥ 0.5 → 0%) and always matches the status: `PASS` ≥ 80%, `SHUBHALI` 60–79%, `FAIL` < 60%
  (`FACE_SIMILARITY_BANDS`). A typical same-person pair on LFW shows ~83%. In `verifyMultiple$` it comes from
  the deciding (closest) frame instead of the average distance, which could show a low percentage next to
  `PASS`. Display only: the decision is still made on the distance.
- **`verify$` is as strict as `verifyMultiple$`** (2.x: `PASS` < 0.5, `SHUBHALI` < 0.6). Only `PASS` grants
  access, and a single pair of photos should not be looser than the best of three liveness frames. On LFW a
  different person now passes 0.0029% of the time instead of 0.021%, and a real person is rejected about as
  often as in 2.x (35% vs 34%). `FaceIdService.statusFor(distance)` applies the rule for both.

### Verify: same false-match rate, far fewer real people rejected

Human finds the face, it is aligned like dlib's face chip (eyes level, 150x150, the framing the model was
trained on; face-api's crop did not rotate the face), the 2.x recognition network (ported to Human's
TensorFlow.js, no face-api.js) makes the descriptor, and the descriptor is scaled to length 1. Measured on
LFW (7701 images, 8101 same-person pairs, every different-person pair: 29.6 million), counting "no face
found" as a rejection:

| Threshold 2.x → 3.0          | false match 2.x → 3.0 | real person rejected 2.x → 3.0 |
| ---------------------------- | --------------------- | ------------------------------ |
| PASS < 0.45 → < 0.325        | 0.0032% → 0.0029%     | 55% → 35%                      |
| SHUBHALI < 0.52 → < 0.37     | 0.042% → 0.044%       | 28% → 12.5%                    |
| `verify$` PASS < 0.5 → 0.325 | 0.021% → 0.0029%      | 34% → 35%                      |

Where the gain at `PASS` comes from: detection (the 2.x detector found no face in 6.6% of LFW images, Human
in 0.04%; 55% → 51%), length-1 descriptors (51% → 41%) and dlib alignment (41% → 35%). Equal-error rate:
13.5% → 2.4%. Human's own recognition models (faceres, insightface, mobilefacenet) were measured too and
rejected more real people at the same false-match rate, so they are not used; Human's `match.similarity` is
plain euclidean distance rescaled, so it brings nothing. Thresholds are exported as
`FACE_VERIFY_THRESHOLDS`. Scripts: `tools/calibrate`.

### Liveness

- Same steps and thresholds as 2.1: two random turns, look straight, hold still for 2 s, 3 frames.
  The turn is measured on Human's 468-point mesh (nose tip and outer eye corners, as before).
- Human's face box is larger than face-api's (median 1.27x wider, 1.29x taller, centred higher). It is
  converted back before the oval checks (`toLegacyBox`), so "come closer" / "too close" trigger at the same
  distance as in 2.x. Without that, a person at the right distance would have seen "Kamera juda yaqin".
- Detection runs on the WebGL backend.
- While the models load (first visit ~4 MB for liveness, then from IndexedDB) and the WebGL shaders warm up,
  the oval shows "⏳ Tekshiruv tayyorlanmoqda NN% · Birinchi marta biroz vaqt oladi" and no step starts.
  Before, the person saw "Yuzingizni oval ichiga joylashtiring" while nothing could happen yet. If loading
  fails, the oval says so and offers "Qayta urinish" instead of retrying every frame.

### New: anti-spoof signals (observation only)

- **Anti-spoof and liveness models** run on each frame in the oval (`antispoof: true`). Their scores are
  summarised per attempt.
- **Screen colour flash**, off by default (`flash: true` turns it on): while the person holds still, the area around the oval turns
  red, green and blue (random order, 0.6 s each, under 3 changes a second for photosensitivity). A live face
  reflects the screen light and its colour follows; a face replayed on another screen barely changes. Phases
  are compared pairwise, so slow camera white-balance drift cancels out. Adds about 0.2 s at most: the flash
  (~1.8 s) mostly runs within the 2 s hold. It stays off until phone tests show it really separates a live
  face from a replay: until then a person would see the colours change and gain nothing from it.
- Results come in the new `livenessReport` output and `LivenessService.lastReport` (`LivenessReport`):
  `real`, `live`, `flash`, `wrongTurns`, `durationMs`. **Nothing is rejected on them yet**: in testing the
  anti-spoof model scored a photo fed straight into the camera stream as real (0.91). Store the report with
  the frames; thresholds will be chosen from real devices and enabled in a later version.
- `LivenessMetrics` (debug panel, `?debug=1`) also shows `yaw`, `real`, `live`, `flash` and the oval fill
  ratio with its limits.

## 2.1.0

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
