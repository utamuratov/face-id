import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { LivenessService } from '@utamuratov/ngx-face-id';

/**
 * Calibration panel for the liveness thresholds, shown with ?debug=1.
 * The blue mark is the head; the red lines are the turn thresholds. If a natural turn on some
 * device does not reach a red line, the turn threshold is too strict there.
 */
@Component({
  selector: 'app-liveness-debug',
  template: `
    @if (m(); as m) {
      <div class="space-y-3 rounded-2xl border border-amber-300 bg-amber-50 p-4 font-mono text-xs">
        <div class="flex items-center justify-between font-sans text-sm">
          <span class="font-semibold text-amber-900">Debug</span>
          <span class="text-amber-800">{{ m.step }} · {{ m.detectMs }} ms/kadr</span>
        </div>
        <p>reja: {{ m.plan || '—' }}</p>

        <div>
          <div class="mb-1 flex justify-between">
            <span>
              burilish: {{ num(m.turnOffset) }}
              @if (m.awaitingCenter) {
                <span class="text-amber-700">(to‘g‘ri qarash kutilmoqda)</span>
              }
            </span>
            <span>xato burilish: {{ m.wrongTurns }}</span>
          </div>
          <!-- -0.4 … 0.4; mirrored so it moves the same way as the face on screen -->
          <div class="relative h-3 rounded bg-white ring-1 ring-amber-200">
            <div class="absolute inset-y-0 w-px bg-slate-300" style="left: 50%"></div>
            <div
              class="absolute inset-y-0 w-px bg-rose-600"
              [style.left.%]="bar(-m.turnLeft, -0.4, 0.4)"
            ></div>
            <div
              class="absolute inset-y-0 w-px bg-rose-600"
              [style.left.%]="bar(m.turnRight, -0.4, 0.4)"
            ></div>
            @if (m.turnOffset !== null) {
              <div
                class="absolute -inset-y-0.5 w-1.5 -translate-x-1/2 rounded bg-blue-600"
                [style.left.%]="bar(-m.turnOffset, -0.4, 0.4)"
              ></div>
            }
          </div>
        </div>

        <p>
          yaw: {{ num(m.yaw) }} · real: {{ num(m.real) }} · live: {{ num(m.live) }} · oval:
          {{ num(m.fill) }} ({{ m.fillMin }}…{{ m.fillMax }})
          @if (m.flash) {
            · rang: {{ m.flash }}
          }
        </p>

        @if (report(); as r) {
          <div class="rounded-lg bg-white p-2 ring-1 ring-amber-200">
            <p class="mb-1 font-sans font-semibold text-amber-900">
              Hisobot (kuzatish, hech kimni rad etmaydi)
            </p>
            <p>
              real: min {{ num(r.real?.min) }} · avg {{ num(r.real?.avg) }} ({{
                r.real?.frames ?? 0
              }}
              kadr)
            </p>
            <p>live: min {{ num(r.live?.min) }} · avg {{ num(r.live?.avg) }}</p>
            @if (r.flash; as f) {
              <p>
                rang: score {{ num(f.score) }} · yuz {{ num(f.amplitude) }} · fon
                {{ num(f.backgroundAmplitude) }} · kadr {{ f.samplesPerPhase.join('/') }}
              </p>
            } @else {
              <p>rang: o‘lchanmadi</p>
            }
            <p>{{ r.durationMs }} ms · xato burilish {{ r.wrongTurns }}</p>
          </div>
        }

        <button class="rounded-lg bg-amber-200 px-2 py-1 font-sans text-amber-900" (click)="copy()">
          {{ copied() ? 'Nusxalandi' : 'Qiymatlarni nusxalash' }}
        </button>
      </div>
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LivenessDebug {
  private liveness = inject(LivenessService);
  protected m = computed(() => this.liveness.currentMetrics());
  protected report = computed(() => this.liveness.lastReport());
  protected copied = signal(false);

  protected num(v: number | null | undefined) {
    return v === null || v === undefined ? '—' : v.toFixed(3);
  }

  protected bar(v: number | null, min: number, max: number) {
    if (v === null) return 0;
    return Math.max(0, Math.min(100, ((v - min) / (max - min)) * 100));
  }

  protected copy() {
    const m = this.m();
    if (!m) return;
    navigator.clipboard
      ?.writeText(
        JSON.stringify({ ...m, report: this.report(), userAgent: navigator.userAgent }, null, 2),
      )
      .then(() => {
        this.copied.set(true);
        setTimeout(() => this.copied.set(false), 1500);
      })
      .catch(() => undefined);
  }
}
