import { DecimalPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { FaceVerifyResult, FaceVerifyStatus } from '@utamuratov/ngx-face-id';

const LOOK: Record<
  FaceVerifyStatus,
  { icon: string; title: string; text: string; box: string; bar: string }
> = {
  PASS: {
    icon: '✓',
    title: 'Bu o‘sha odam',
    text: 'Yuzlar mos keldi.',
    box: 'border-emerald-200 bg-emerald-50 text-emerald-800',
    bar: 'bg-emerald-500',
  },
  SHUBHALI: {
    icon: '!',
    title: 'Shubhali',
    text: 'O‘xshashlik chegarada. Bunday holatda qo‘shimcha tekshiruv tavsiya etiladi.',
    box: 'border-amber-200 bg-amber-50 text-amber-800',
    bar: 'bg-amber-500',
  },
  FAIL: {
    icon: '✕',
    title: 'Boshqa odam',
    text: 'Yuzlar mos kelmadi.',
    box: 'border-rose-200 bg-rose-50 text-rose-800',
    bar: 'bg-rose-500',
  },
};

/**
 * Shows a FaceVerifyResult. The colour comes from `status` only: the thresholds
 * live in the library, so the demo never repeats (and never drifts from) them.
 */
@Component({
  selector: 'app-verdict',
  imports: [DecimalPipe],
  template: `
    @let r = result();
    @let l = look();
    <div class="rounded-2xl border p-4" [class]="l.box">
      <div class="flex items-center gap-3">
        <span
          class="grid size-10 shrink-0 place-items-center rounded-full bg-white text-xl font-bold"
        >
          {{ l.icon }}
        </span>
        <div>
          <p class="text-lg font-semibold">{{ l.title }}</p>
          <p class="text-sm opacity-80">{{ l.text }}</p>
        </div>
      </div>

      <dl class="mt-4 grid grid-cols-2 gap-2 text-sm sm:grid-cols-3">
        <div class="rounded-xl bg-white/70 p-3">
          <dt class="opacity-70">O‘xshashlik</dt>
          <dd class="text-lg font-semibold">{{ r.similarity }}%</dd>
        </div>
        <div class="rounded-xl bg-white/70 p-3">
          <dt class="opacity-70">Eng yaqin masofa</dt>
          <dd class="text-lg font-semibold">{{ r.distance | number: '1.3-3' }}</dd>
        </div>
        @if (r.avgDistance !== undefined) {
          <div class="rounded-xl bg-white/70 p-3">
            <dt class="opacity-70">O‘rtacha masofa</dt>
            <dd class="text-lg font-semibold">{{ r.avgDistance | number: '1.3-3' }}</dd>
          </div>
        }
      </dl>

      @if (frames().length > 1) {
        <div class="mt-4">
          <p class="mb-2 text-sm font-medium">
            Kadrlar bo‘yicha masofa (qanchalik qisqa bo‘lsa, shuncha o‘xshash)
          </p>
          <ul class="space-y-1.5">
            @for (f of frames(); track $index) {
              <li class="flex items-center gap-2 text-xs">
                <span class="w-14 shrink-0">Kadr {{ f.frame + 1 }}</span>
                <span class="h-2 flex-1 overflow-hidden rounded-full bg-white">
                  <span
                    class="block h-full rounded-full"
                    [class]="f.best ? l.bar : 'bg-slate-300'"
                    [style.width.%]="f.width"
                  ></span>
                </span>
                <span class="w-12 shrink-0 text-right tabular-nums" [class.font-semibold]="f.best">
                  {{ f.distance | number: '1.3-3' }}
                </span>
              </li>
            }
          </ul>
          <p class="mt-2 text-xs opacity-70">
            Qaror rangli kadr, ya'ni eng o‘xshash kadr bo‘yicha qabul qilinadi.
          </p>
        </div>
      }
    </div>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Verdict {
  result = input.required<FaceVerifyResult>();

  protected look = computed(() => LOOK[this.result().status]);

  protected frames = computed(() => {
    const r = this.result();
    const distances = r.details?.distances ?? [];
    // Distances rarely go past 1; clamp so one odd frame does not squash the rest.
    // frameIndexes: frames with no face are skipped, so label each bar with its own frame.
    const frameOf = (i: number) => r.details?.frameIndexes?.[i] ?? i;
    return distances.map((distance, i) => ({
      distance,
      frame: frameOf(i),
      width: Math.max(4, Math.min(distance, 1) * 100),
      best: frameOf(i) === r.verySimilarFaceOrderIndex,
    }));
  });
}
