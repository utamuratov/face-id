# @utamuratov/ngx-face-id

Brauzerda yuz bo'yicha tekshiruv (Angular, [face-api.js](https://github.com/justadudewhohacks/face-api.js)):

1. **Liveness:** kamera ochiladi, odam yuzini ovalga joylaydi va boshini 2 marta ko'rsatilgan tomonga buradi (yo'nalishlar har urinishda tasodifiy, burilishlar orasida kameraga to'g'ri qaraydi). Keyin 2 soniya to'g'ri qarab, qimirlamay turadi. Shu jarayonda 3 ta kadr olinadi: boshlanishda (to'g'ri), birinchi burilishda va oxirida (to'g'ri).
2. **Verify:** olingan kadrlar bazadagi rasm bilan solishtiriladi va `PASS`, `SHUBHALI` yoki `FAIL` natija qaytadi.

Misol: [DEMO](https://utamuratov.github.io/face-id/), manba kodi repo'dagi `src/app/` papkasida.

## O'rnatish

```bash
npm install @utamuratov/ngx-face-id face-api.js@0.22.2
```

Angular 19 va undan yuqori versiya talab qilinadi.

### Modellar

Modellar paket ichida keladi, ularni ilova o'zi tarqatadi. `angular.json` → `build.options.assets`ga quyidagini qo'shing:

```json
{
  "glob": "*",
  "input": "node_modules/@utamuratov/ngx-face-id/models",
  "output": "models"
}
```

Shulardan faqat 4 tasi yuklanadi: `tiny_face_detector`, `ssd_mobilenetv1`, `face_landmark_68`, `face_recognition` (jami ~12 MB).
Ular brauzerning Cache Storage'ida (`face-api-models-v1`) saqlanadi, shuning uchun ikkinchi tashrifda qayta yuklanmaydi.

### Sozlama

```ts
// app.config.ts
import { provideNgxFaceId } from '@utamuratov/ngx-face-id/config';

providers: [
  provideNgxFaceId({ modelsUrl: 'models' }), // standart qiymat: '/models'
];
```

`modelsUrl` oxirida `/` bo'lmaydi. Ilova `--base-href` bilan ishlasa (masalan `/admin/`), yo'lni nisbiy (`'models'`) yoki to'liq (`'/admin/models'`) bering.

`provideNgxFaceId`ni `@utamuratov/ngx-face-id/config`dan import qiling. Bu entry point face-api.js'ni import qilmaydi: asosiy `@utamuratov/ngx-face-id`dan import qilinsa, face-api.js va TensorFlow.js (~670 KB) ilovaning boshlang'ich bundle'iga tushadi va kamera ochilmaydigan sahifalarda ham yuklanadi.

Build `tfjs-core` uchun `node-fetch is not ESM` ogohlantirishini chiqaradi. Bu xavfsiz: `allowedCommonJsDependencies: ["node-fetch"]` bilan o'chiriladi.

## Ishlatish

To'liq misol: [`src/app/ngx-face-id/ngx-face-id.ts`](https://github.com/utamuratov/face-id/blob/main/src/app/ngx-face-id/ngx-face-id.ts).

```ts
import {
  FaceIdService,
  LivenessService,
  NgxFaceLiveness,
} from '@utamuratov/ngx-face-id';

@Component({
  imports: [NgxFaceLiveness],
  template: `<ngx-face-liveness (capturedImages)="verify($event)" />`,
})
export class StudentFaceId {
  private faceId = inject(FaceIdService);
  private liveness = inject(LivenessService);

  /** Bazadagi rasm, yuklangan <img>. */
  reference = input.required<HTMLImageElement>();

  constructor() {
    this.faceId.loadModels(); // yuklashni oldindan boshlaymiz
  }

  verify(blobs: Blob[]) {
    from(Promise.all([this.faceId.loadModels(), ...blobs.map(blobToImage)]))
      .pipe(
        map(([, ...frames]) => frames as HTMLImageElement[]),
        switchMap((frames) => this.faceId.verifyMultiple$(this.reference(), frames)),
      )
      .subscribe({
        next: (result) => {
          if (result.status !== 'PASS') {
            // Ovalda "O'xshashlik darajasi past!" yozuvi chiqadi
            this.liveness.updateStepWithDelay('MY_ID_FAIL', 0);
          }
        },
        error: () => {
          /* rasmda yuz topilmadi yoki modellar yuklanmadi */
        },
      });
  }
}
```

**Muhim:** `verify$` va `verifyMultiple$` modellar yuklanib bo'lishini o'zi kutmaydi. Shuning uchun `loadModels()`ni yuqoridagi kabi kuting.
Aks holda sekin internetda foydalanuvchi liveness'ni modellardan oldin tugatadi va tekshiruv xato bilan tugaydi.
`loadModels()` har chaqirilganda bir xil promise qaytaradi, modellar ikki marta yuklanmaydi.

## Natija

`verifyMultiple$(reference, frames)` qaror qabul qilishda **eng o'xshash** kadrga qaraydi (euclidean distance):

| Eng yaqin kadr masofasi | `status`   |
| ----------------------- | ---------- |
| < 0.45                  | `PASS`     |
| 0.45 – 0.52             | `SHUBHALI` |
| ≥ 0.52                  | `FAIL`     |

`FaceVerifyResult`da yana quyidagilar bor:
- `verySimilarFaceOrderIndex` / `verySimilarFaceDistance`: eng yaqin kadr (keyingi tekshiruvga yoki arxivga shu kadrni yuborish mumkin);
- `veryStrangeFaceOrderIndex`: 0.55 dan uzoq kadrlarning eng yomoni;
- `avgDistance` va `details.distances`: har bir kadr bo'yicha masofa.

Ikki rasmni solishtiradigan `verify$(a, b)` boshqa chegaralar bilan ishlaydi: `PASS` < 0.5, `SHUBHALI` < 0.6.

Chegaralar unit testlar bilan qotirilgan. Ularni o'zgartirish tekshiruvdan kim o'tishini o'zgartiradi, shuning uchun bu faqat major versiyada qilinadi.

## Xavfsizlik

Tekshiruv to'liq brauzerda bajariladi, shuning uchun foydalanuvchi natijani (`PASS`) brauzerda soxtalashtirishi mumkin.
Liveness qimirlamay turgan rasmni va oddiy qayta qo'yilgan videoni to'xtatadi: tekis rasmni burish burunni ko'zlarga nisbatan siljitmaydi, burilishlar har urinishda tasodifiy, teskari tomonga burilish xato sanaladi.
Lekin u virtual kamera yoki maxsus tayyorlangan videoga qarshi kafolat emas.

Agar natija muhim qarorga ta'sir qilsa, tanlangan kadrni (`verySimilarFaceOrderIndex`) backend'ga saqlang. Shunda shubhali holatni keyin ko'rib chiqish mumkin bo'ladi.

## Versiyalar

O'zgarishlar: [CHANGELOG.md](CHANGELOG.md).
