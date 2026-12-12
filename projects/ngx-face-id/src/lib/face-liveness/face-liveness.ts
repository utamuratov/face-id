import {
  Component,
  ElementRef,
  ViewChild,
  OnInit,
  computed,
  output,
  inject,
  PLATFORM_ID,
  signal,
  OnDestroy,
} from '@angular/core';
import { LIVENESS_FRAME_INTERVAL_MS, LivenessService } from './liveness.service';
import { isPlatformBrowser } from '@angular/common';

/** Taymer qadami; haqiqiy kadr oralig'ini `LivenessService.wantsFastFrames()` belgilaydi. */
const FAST_TICK_MS = 100;

@Component({
  selector: 'ngx-face-liveness',
  template: `
    <div class="camera-wrapper" [hidden]="loadingResourses()">
      @if (capturesImageSrc()) {
        <img [src]="capturesImageSrc()" alt="Captured Image" class="captured-image" />
      }
      <video #video autoplay muted playsinline class="camera-video"></video>

      <!-- Overlay -->
      <div class="overlay">
        <div class="oval-mask" [style.borderColor]="ovalColor()"></div>
        @let stepTxt = stepText();
        @if (stepTxt) {
          <p class="hint">{{ stepTxt }}</p>
        }

        <!-- Challenge yo'nalish ko'rsatkichi -->
        @if (currentChallenge()) {
          <div class="challenge-indicator">
            <div class="arrow" [class]="'arrow-' + currentChallenge()?.toLowerCase()">
              {{ getChallengeArrow() }}
            </div>
          </div>
        }
      </div>
    </div>
    @if (loadingResourses()) {
      <div class="loading-text-container">
        <p class="loading-text">{{ loadingMessage() }}</p>
      </div>
    }
  `,
  styleUrls: ['./face-liveness.scss'],
})
export class NgxFaceLiveness implements OnInit, OnDestroy {
  private platformId = inject(PLATFORM_ID);
  private isBrowser = isPlatformBrowser(this.platformId);
  loadingResourses = signal(true);
  loadingMessage = signal('Kamera yuklanmoqda...');
  private liveness = inject(LivenessService);

  @ViewChild('video') videoRef!: ElementRef<HTMLVideoElement>;
  intervalId?: ReturnType<typeof setInterval>;

  private attemptsImages: Blob[] = [];
  capturedImages = output<Blob[]>();
  capturesImageSrc = signal<string | null>(null);

  async ngOnInit() {
    if (!this.isBrowser) return;
    await this.start();
  }

  currentStep = computed(() => this.liveness.currentStep());
  currentFaceInsideStatus = computed(() => this.liveness.currentFaceInsideStatus());
  currentChallenge = computed(() => this.liveness.currentChallenge());

  ovalColor = computed(() => {
    const status = this.currentFaceInsideStatus();
    if (status === 'FACE_UNSTABLE') return '#ff0000'; // qizil
    if (status === 'OUTSIDE_OVAL') return '#ffa500'; // to'q sariq
    if (status === 'VERY_CLOSE') return '#ffff00'; // to'q sariq
    if (status === 'COME_CLOSE') return '#ffff00'; // sariq
    return '#65a0f8'; // default ko'k (sizning rangingiz)
  });

  stepText = computed(() => {
    const currentFaceStatus = this.currentFaceInsideStatus();

    if (currentFaceStatus === 'OUTSIDE_OVAL') {
      return '🔍 Yuzingizni oval ichiga joylashtiring';
    }
    if (currentFaceStatus === 'COME_CLOSE') {
      return '🔍 Kameraga yaqinroq turing';
    }
    if (currentFaceStatus === 'VERY_CLOSE') {
      return '📷 Kamera juda yaqin';
    }
    if (currentFaceStatus === 'FACE_UNSTABLE') {
      return '';
    }

    // IF FACE IS VALID
    switch (this.currentStep()) {
      case 'CHALLENGE':
        return this.getChallengeText();
      case 'BLINK':
        return "👁 Ko'zingizni yumib oching (bir necha marta)";
      case 'HEAD':
        return '↔️ Boshni biroz burang';
      case 'HOLD':
        return "✋ Kameraga qarang va to'g'ri turing (2 soniya)";
      case 'DONE':
        return '✅ Tekshirilmoqda...';
      case 'SPOOF_DETECTED':
        return '🚫 Xavfsizlik tekshiruvi muvaffaqiyatsiz!';
      case 'MY_ID_FAIL':
        return "❌ O'xshashlik darajasi past!";
      default:
        return '';
    }
  });

  getChallengeText(): string {
    const direction = this.currentChallenge();
    if (!direction) return '';

    switch (direction) {
      case 'LEFT':
        return '⬅️ Kameraga qarang va yuzingizni chapga buring';
      case 'RIGHT':
        return "➡️ Kameraga qarang va yuzingizni o'ngga buring";
      // case 'UP':
      //     return '⬆️ Yuqoriga qarang';
      // case 'DOWN':
      //     return '⬇️ Pastga qarang';
      default:
        return '';
    }
  }

  getChallengeArrow(): string {
    const direction = this.currentChallenge();
    if (!direction) return '';

    switch (direction) {
      case 'LEFT':
        return '←';
      case 'RIGHT':
        return '→';
      // case 'UP':
      //     return '↑';
      // case 'DOWN':
      //     return '↓';
      default:
        return '';
    }
  }

  async start() {
    this.liveness.reset();
    await this.openCamera();

    this.busy = false;
    this.lastFrameAt = 0;
    this.intervalId = setInterval(async () => {
      // Detektsiya 300 ms dan uzoq cho'zilsa (ayniqsa telefonda), oldingi kadr tugamasdan
      // yangisi boshlanmaydi: parallel chaqiruvlar holatni aralashtirib, qadamlarni beqaror qilardi.
      if (this.busy) return;
      // Odatda har 300 ms da bir kadr. Ko'z qisish qadamida esa detektor ulgurganicha tez:
      // ko'z qisish qisqa, siyrak kadrlarda "yopiq" holat tushib qolardi.
      const now = Date.now();
      if (
        !this.liveness.wantsFastFrames() &&
        now - this.lastFrameAt < LIVENESS_FRAME_INTERVAL_MS - 20
      ) {
        return;
      }
      this.lastFrameAt = now;
      this.busy = true;
      try {
        const done = await this.liveness.process(this.videoRef.nativeElement);
        if (!this.intervalId) return; // komponent yopilgan

        if (done.capture) {
          const blob = await this.capture();
          if (done.reset) {
            this.attemptsImages = [];
          }
          this.attemptsImages.push(blob);

          if (done.done) {
            clearInterval(this.intervalId);
            this.intervalId = undefined;
            this.sendToBackend(blob);
          }
        }
      } catch (err) {
        console.error('Liveness frame failed:', err);
      } finally {
        this.busy = false;
      }
    }, FAST_TICK_MS);
  }

  private busy = false;
  private lastFrameAt = 0;

  async openCamera() {
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const videoDevices = devices.filter((d) => d.kind === 'videoinput');

      if (!videoDevices.length) {
        this.loadingMessage.set('Kamera qurilmasi topilmadi!');
        throw new Error('No video devices found');
      }

      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          deviceId: videoDevices[0].deviceId,
        },
      });

      this.videoRef.nativeElement.srcObject = stream;
      this.loadingResourses.set(false);
    } catch (err) {
      console.error('Cannot access camera:', err);
      this.loadingMessage.set('Kameraga kirish rad etildi!');
    }
  }

  async capture(): Promise<Blob> {
    const video = this.videoRef.nativeElement;
    const canvas = document.createElement('canvas');

    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;

    canvas.getContext('2d')!.drawImage(video, 0, 0);

    return new Promise((res) => canvas.toBlob((b) => res(b!), 'image/jpeg', 0.9));
  }

  sendToBackend(blob: Blob) {
    this.capturedImages.emit(this.attemptsImages);
    this.capturesImageSrc.set(URL.createObjectURL(blob));
  }

  ngOnDestroy(): void {
    if (!this.isBrowser) return;
    this.cleanup();
  }

  private cleanup() {
    if (this.intervalId) {
      clearInterval(this.intervalId);
      this.intervalId = undefined;
    }

    const video = this.videoRef?.nativeElement;
    if (video) {
      video.pause();

      const stream = video.srcObject as MediaStream | null;
      if (stream) {
        stream.getTracks().forEach((track) => track.stop());
      }

      video.srcObject = null;
    }

    this.liveness.reset();
  }
}
