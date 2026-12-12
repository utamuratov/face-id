import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import {
  FaceIdService,
  FaceVerifyResult,
  LivenessService,
  NgxFaceLiveness,
} from '@utamuratov/ngx-face-id';
import { ActivatedRoute } from '@angular/router';
import { finalize, from, map, switchMap } from 'rxjs';
import { LivenessDebug } from '../shared/liveness-debug';
import { Verdict } from '../shared/verdict';

const STEPS = ['Rasm', 'Kamera', 'Natija'];

/**
 * The full production flow: the photo on file against the frames the liveness
 * check captured. Copy this page as the starting point in another app.
 */
@Component({
  selector: 'app-ngx-face-id',
  imports: [NgxFaceLiveness, Verdict, LivenessDebug],
  template: `
    <section class="space-y-5">
      <div>
        <h1 class="text-2xl font-bold">Liveness + verify</h1>
        <p class="mt-1 text-slate-500">
          Tirik odam kamera oldida ekanini tekshiradi, keyin yuzini bazadagi rasm bilan
          solishtiradi.
        </p>
      </div>

      <ol class="flex items-center gap-2 text-sm">
        @for (label of steps; track label; let i = $index) {
          <li class="flex flex-1 items-center gap-2">
            <span
              class="grid size-7 shrink-0 place-items-center rounded-full text-xs font-semibold"
              [class]="
                i < step()
                  ? 'bg-blue-600 text-white'
                  : i === step()
                    ? 'bg-blue-100 text-blue-700 ring-2 ring-blue-600'
                    : 'bg-slate-200 text-slate-500'
              "
            >
              {{ i < step() ? '✓' : i + 1 }}
            </span>
            <span [class]="i === step() ? 'font-medium text-slate-900' : 'text-slate-500'">
              {{ label }}
            </span>
            @if (!$last) {
              <span
                class="h-px flex-1"
                [class]="i < step() ? 'bg-blue-600' : 'bg-slate-200'"
              ></span>
            }
          </li>
        }
      </ol>

      @if (!referenceSrc()) {
        <label
          class="flex cursor-pointer flex-col items-center gap-2 rounded-2xl border-2 border-dashed border-slate-300 bg-white px-6 py-12 text-center transition hover:border-blue-400 hover:bg-blue-50/40"
        >
          <span class="grid size-12 place-items-center rounded-full bg-blue-50 text-2xl">🖼️</span>
          <span class="font-medium">Solishtiriladigan rasmni tanlang</span>
          <span class="text-sm text-slate-500">
            Tizimda bu odamning bazadagi rasmi bo‘ladi. Yuz aniq ko‘rinadigan rasm tanlang.
          </span>
          <input type="file" accept="image/*" class="sr-only" (change)="pickReference($event)" />
        </label>
      } @else {
        <div class="flex items-center gap-3 rounded-2xl border border-slate-200 bg-white p-3">
          <img
            #reference
            [src]="referenceSrc()"
            alt="Bazadagi rasm"
            class="size-14 rounded-xl object-cover"
          />
          <div class="min-w-0 flex-1">
            <p class="font-medium">Bazadagi rasm</p>
            <p class="text-sm text-slate-500">Kadrlar shu rasm bilan solishtiriladi</p>
          </div>
          <button
            class="rounded-lg px-3 py-1.5 text-sm font-medium text-blue-600 transition hover:bg-blue-50"
            (click)="restart()"
          >
            Almashtirish
          </button>
        </div>

        <div class="overflow-hidden rounded-2xl border border-slate-200 bg-white">
          <!-- One item keyed by the attempt: retry re-creates the component, which opens the camera in ngOnInit. -->
          @for (key of [attempt()]; track key) {
            <ngx-face-liveness (capturedImages)="verify(reference, $event)" />
          }
        </div>

        @if (debug) {
          <app-liveness-debug />
        }

        @if (step() === 1) {
          <ul class="grid gap-2 text-sm text-slate-600 sm:grid-cols-3">
            <li class="rounded-xl bg-white p-3">💡 Yorug‘ joyda turing</li>
            <li class="rounded-xl bg-white p-3">🙂 Yuzni ovalga joylang</li>
            <li class="rounded-xl bg-white p-3">↔️ Ko‘rsatmaga qarab boshni buring</li>
          </ul>
        }

        @if (checking()) {
          <div class="flex items-center gap-3 rounded-2xl border border-slate-200 bg-white p-4">
            <span
              class="size-5 animate-spin rounded-full border-2 border-blue-600 border-t-transparent"
            ></span>
            Kadrlar solishtirilmoqda...
          </div>
        }

        @if (result(); as r) {
          <app-verdict [result]="r" />
        }

        @if (error(); as message) {
          <div class="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-rose-800">
            <p class="font-semibold">Tekshirib bo‘lmadi</p>
            <p class="text-sm">{{ message }}</p>
          </div>
        }

        @if (result() || error()) {
          <button
            class="w-full rounded-xl bg-blue-600 px-4 py-3 font-medium text-white transition hover:bg-blue-700"
            (click)="retry()"
          >
            Qayta urinish
          </button>
        }
      }
    </section>
  `,
  styleUrl: './ngx-face-id.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class NgxFaceId {
  private faceId = inject(FaceIdService);
  private liveness = inject(LivenessService);

  protected readonly steps = STEPS;
  /** ?debug=1: threshold calibration panel under the camera. */
  protected readonly debug = inject(ActivatedRoute).snapshot.queryParamMap.has('debug');
  protected referenceSrc = signal<string | null>(null);
  protected attempt = signal(1);
  protected checking = signal(false);
  protected result = signal<FaceVerifyResult | null>(null);
  protected error = signal<string | null>(null);

  protected step = computed(() => {
    if (!this.referenceSrc()) return 0;
    if (this.checking() || this.result() || this.error()) return 2;
    return 1;
  });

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
          // As in production: anything but PASS shows the "low similarity" step in the oval.
          if (result.status !== 'PASS') {
            this.liveness.updateStepWithDelay('MY_ID_FAIL', 0);
          }
        },
        error: (err: unknown) =>
          this.error.set(err instanceof Error ? err.message : 'Noma’lum xato'),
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
    img.onerror = () => reject(new Error('Kadrni o‘qib bo‘lmadi'));
    img.src = URL.createObjectURL(blob);
  });
}
