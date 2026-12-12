import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { LivenessService } from '@utamuratov/ngx-face-id';

/**
 * Calibration panel for the liveness thresholds, shown with ?debug=1.
 * Run a few real attempts on each phone and note "eng past" for a blink: if real blinks
 * stay above the close line, the blink threshold is too strict for that device.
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
            <span>ko‘z: {{ pct(m.eyeRatio) }} {{ m.eyesClosed ? '(yopiq)' : '' }}</span>
            <span>eng past: {{ pct(m.minEyeRatio) }} · ko‘z qisish: {{ m.blinks }}</span>
          </div>
          <!-- 0.4 … 1.2 of the open level; lines at the close and reopen thresholds -->
          <div class="relative h-3 rounded bg-white ring-1 ring-amber-200">
            <div
              class="absolute inset-y-0 left-0 rounded"
              [class]="m.eyesClosed ? 'bg-rose-400' : 'bg-emerald-400'"
              [style.width.%]="bar(m.eyeRatio, 0.4, 1.2)"
            ></div>
            <div
              class="absolute inset-y-0 w-px bg-rose-600"
              [style.left.%]="bar(m.blinkCloseRatio, 0.4, 1.2)"
            ></div>
            <div
              class="absolute inset-y-0 w-px bg-slate-500"
              [style.left.%]="bar(m.blinkReopenRatio, 0.4, 1.2)"
            ></div>
            @if (m.minEyeRatio !== null) {
              <div
                class="absolute -inset-y-0.5 w-0.5 bg-blue-600"
                [style.left.%]="bar(m.minEyeRatio, 0.4, 1.2)"
              ></div>
            }
          </div>
          <p class="mt-1 text-amber-800">
            qizil chiziq: yopiq ({{ pct(m.blinkCloseRatio) }}), kulrang: ochildi ({{
              pct(m.blinkReopenRatio)
            }}), ko‘k: eng past
          </p>
        </div>

        <div>
          <div class="mb-1 flex justify-between">
            <span>burilish: {{ num(m.turnOffset) }}</span>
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
  protected copied = signal(false);

  protected pct(v: number | null) {
    return v === null ? '—' : `${Math.round(v * 100)}%`;
  }

  protected num(v: number | null) {
    return v === null ? '—' : v.toFixed(3);
  }

  protected bar(v: number | null, min: number, max: number) {
    if (v === null) return 0;
    return Math.max(0, Math.min(100, ((v - min) / (max - min)) * 100));
  }

  protected copy() {
    const m = this.m();
    if (!m) return;
    navigator.clipboard
      ?.writeText(JSON.stringify({ ...m, userAgent: navigator.userAgent }, null, 2))
      .then(() => {
        this.copied.set(true);
        setTimeout(() => this.copied.set(false), 1500);
      })
      .catch(() => undefined);
  }
}
