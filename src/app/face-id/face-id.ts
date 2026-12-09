import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  inject,
  signal,
  viewChildren,
} from '@angular/core';
import { FaceIdService, FaceVerifyResult } from '@utamuratov/ngx-face-id';
import { finalize, from, switchMap } from 'rxjs';
import { Verdict } from '../shared/verdict';

const FACES = 'images/faces/';

const SAMPLES = [
  { label: 'Bir odam', pair: ['abama-1.jpg', 'abama-2.jpg'] },
  { label: 'Bir odam (2)', pair: ['decabrio-1.jpg', 'decabrio-2.jpg'] },
  { label: 'Boshqa odamlar', pair: ['abama-1.jpg', 'smith-2.jpg'] },
] as const;

/** Two photos against each other with verify$: the quickest way to see the model work. */
@Component({
  selector: 'app-face-id',
  imports: [Verdict],
  template: `
    <section class="space-y-5">
      <div>
        <h1 class="text-2xl font-bold">Ikki rasmni solishtirish</h1>
        <p class="mt-1 text-slate-500">
          Rasm ustiga bosib o‘zingiznikini yuklang yoki namunani tanlang.
        </p>
      </div>

      <div class="flex flex-wrap gap-2">
        @for (sample of samples; track sample.label) {
          <button
            class="rounded-full border border-slate-200 bg-white px-3 py-1 text-sm transition hover:border-blue-400 hover:text-blue-600"
            (click)="useSample(sample.pair)"
          >
            {{ sample.label }}
          </button>
        }
      </div>

      <div class="grid grid-cols-2 gap-3 sm:gap-4">
        @for (src of photos(); track $index; let i = $index) {
          <label
            class="group relative block aspect-square cursor-pointer overflow-hidden rounded-2xl border border-slate-200 bg-white"
          >
            <img #photo [src]="src" [alt]="i + 1 + '-rasm'" class="size-full object-cover" />
            <span
              class="absolute left-2 top-2 rounded-full bg-white/90 px-2 py-0.5 text-xs font-medium"
            >
              {{ i + 1 }}-rasm
            </span>
            <span
              class="absolute inset-0 grid place-items-center bg-slate-900/40 text-sm font-medium text-white opacity-0 transition group-hover:opacity-100"
            >
              Rasmni almashtirish
            </span>
            <input type="file" accept="image/*" class="sr-only" (change)="pick($event, i)" />
          </label>
        }
      </div>

      <button
        class="flex w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-3 font-medium text-white transition hover:bg-blue-700 disabled:opacity-60"
        [disabled]="loading()"
        (click)="compare()"
      >
        @if (loading()) {
          <span
            class="size-4 animate-spin rounded-full border-2 border-white border-t-transparent"
          ></span>
          Solishtirilmoqda...
        } @else {
          Solishtirish
        }
      </button>

      @if (result(); as r) {
        <app-verdict [result]="r" />
      }

      @if (error(); as message) {
        <div class="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-rose-800">
          <p class="font-semibold">Tekshirib bo‘lmadi</p>
          <p class="text-sm">{{ message }}</p>
        </div>
      }
    </section>
  `,
  styleUrl: './face-id.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FaceId {
  private faceId = inject(FaceIdService);
  private images = viewChildren<ElementRef<HTMLImageElement>>('photo');

  protected readonly samples = SAMPLES;
  protected photos = signal<string[]>(SAMPLES[0].pair.map((f) => FACES + f));
  protected loading = signal(false);
  protected result = signal<FaceVerifyResult | null>(null);
  protected error = signal<string | null>(null);

  constructor() {
    this.faceId.loadModels();
  }

  protected useSample(pair: readonly string[]) {
    this.photos.set(pair.map((f) => FACES + f));
    this.clear();
  }

  protected pick(event: Event, index: number) {
    const file = (event.target as HTMLInputElement).files?.item(0);
    if (!file) return;

    const url = URL.createObjectURL(file);
    this.photos.update((photos) => photos.map((p, i) => (i === index ? url : p)));
    this.clear();
  }

  protected compare() {
    const [first, second] = this.images().map((ref) => ref.nativeElement);
    this.loading.set(true);
    this.clear();

    // verify$ does not wait for the models itself, and a just-picked photo may still be decoding.
    from(Promise.all([this.faceId.loadModels(), first.decode(), second.decode()]))
      .pipe(
        switchMap(() => this.faceId.verify$(first, second)),
        finalize(() => this.loading.set(false)),
      )
      .subscribe({
        next: (result) => this.result.set(result),
        error: (err: unknown) =>
          this.error.set(err instanceof Error ? err.message : 'Noma’lum xato'),
      });
  }

  private clear() {
    this.result.set(null);
    this.error.set(null);
  }
}
