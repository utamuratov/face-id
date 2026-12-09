import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import {
  FaceIdService,
  FaceVerifyResult,
  LivenessService,
  NgxFaceLiveness,
} from '@utamuratov/ngx-face-id';
import { finalize, from, map, switchMap } from 'rxjs';

/**
 * The full flow BAM runs: the photo on file against the frames the liveness
 * check captured. Copy this page as the starting point in another app.
 */
@Component({
  selector: 'app-ngx-face-id',
  imports: [NgxFaceLiveness],
  template: `
    <div class="m-auto max-w-200 p-6">
      <h2 class="mb-2 text-2xl font-bold">Face liveness + verify</h2>

      @if (!referenceSrc()) {
        <p class="mb-4 text-gray-500">
          Solishtiriladigan rasmni tanlang (tizimda bu bazadagi rasm). Keyin kamera ochiladi.
        </p>
        <input
          type="file"
          accept="image/*"
          (change)="pickReference($event)"
          class="block w-full rounded-lg border border-gray-300 p-2"
        />
      } @else {
        <div class="mb-4 flex items-center gap-4">
          <img
            #reference
            [src]="referenceSrc()"
            alt="Reference"
            class="size-20 rounded-lg object-cover"
          />
          <button class="cursor-pointer text-blue-600 underline" (click)="restart()">
            Boshqa rasm tanlash
          </button>
        </div>

        <!-- One item keyed by the attempt: retry re-creates the component, which opens the camera in ngOnInit. -->
        @for (key of [attempt()]; track key) {
          <ngx-face-liveness (capturedImages)="verify(reference, $event)" />
        }

        @if (checking()) {
          <p class="mt-4">Tekshirilmoqda...</p>
        }

        @if (result(); as r) {
          <div class="mt-4 rounded-xl border border-gray-200 p-4">
            <p class="text-xl font-semibold">
              @switch (r.status) {
                @case ('PASS') {
                  ✅ Bu o‘sha odam
                }
                @case ('SHUBHALI') {
                  ❗️ Shubhali
                }
                @default {
                  ❌ Boshqa odam
                }
              }
            </p>
            <p>
              Eng yaqin freym: #{{ r.verySimilarFaceOrderIndex }}, distance
              {{ r.verySimilarFaceDistance }}
            </p>
            <p>O‘rtacha distance: {{ r.avgDistance }}</p>
            <p>Freymlar: {{ r.details?.distances?.join(', ') }}</p>
            <button
              class="mt-4 w-full cursor-pointer rounded-lg bg-blue-600 px-4 py-2 text-white hover:bg-blue-700"
              (click)="retry()"
            >
              Qayta urinish
            </button>
          </div>
        }

        @if (error(); as message) {
          <p class="mt-4 text-red-600">{{ message }}</p>
        }
      }
    </div>
  `,
  styleUrl: './ngx-face-id.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class NgxFaceId {
  private faceId = inject(FaceIdService);
  private liveness = inject(LivenessService);

  protected referenceSrc = signal<string | null>(null);
  protected attempt = signal(1);
  protected checking = signal(false);
  protected result = signal<FaceVerifyResult | null>(null);
  protected error = signal<string | null>(null);

  constructor() {
    // Start the model download (~12 MB, cached after the first visit) while the user picks a photo.
    this.faceId.loadModels();
  }

  protected pickReference(event: Event) {
    const file = (event.target as HTMLInputElement).files?.item(0);
    if (file) {
      this.referenceSrc.set(URL.createObjectURL(file));
    }
  }

  protected verify(reference: HTMLImageElement, blobs: Blob[]) {
    this.checking.set(true);
    this.error.set(null);

    // verifyMultiple$ does not wait for the models: on a slow network the liveness
    // steps can finish first, so wait for loadModels() (it returns the same promise).
    from(Promise.all([this.faceId.loadModels(), ...blobs.map(blobToImage)]))
      .pipe(
        map(([, ...frames]) => frames as HTMLImageElement[]),
        switchMap((frames) => this.faceId.verifyMultiple$(reference, frames)),
        finalize(() => this.checking.set(false)),
      )
      .subscribe({
        next: (result) => {
          this.result.set(result);
          // As in BAM: anything but PASS shows the "low similarity" step in the oval.
          if (result.status !== 'PASS') {
            this.liveness.updateStepWithDelay('MY_ID_FAIL', 0);
          }
        },
        error: (err: unknown) =>
          this.error.set(err instanceof Error ? err.message : 'Tekshirib bo‘lmadi'),
      });
  }

  protected retry() {
    this.result.set(null);
    this.error.set(null);
    this.attempt.update((n) => n + 1);
  }

  protected restart() {
    this.retry();
    this.referenceSrc.set(null);
  }
}

function blobToImage(blob: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Freymni o‘qib bo‘lmadi'));
    img.src = URL.createObjectURL(blob);
  });
}
