# @utamuratov/ngx-face-id

Brauzerda yuz bo'yicha tekshiruv (Angular, [Human](https://github.com/vladmandic/human)):

1. **Liveness:** kamera ochiladi, odam yuzini ovalga joylaydi va boshini 2 marta ko'rsatilgan tomonga buradi (yo'nalishlar har urinishda tasodifiy, burilishlar orasida kameraga to'g'ri qaraydi). Keyin 2 soniya to'g'ri qarab, qimirlamay turadi. Jarayonda 3 ta kadr olinadi: boshlanishda (to'g'ri), birinchi burilishda va oxirida (to'g'ri).
2. **Verify:** olingan kadrlar bazadagi rasm bilan solishtiriladi va `PASS`, `SHUBHALI` yoki `FAIL` natija qaytadi.

Misol: [DEMO](https://utamuratov.github.io/face-id/), manba kodi repo'dagi `src/app/` papkasida.

## O'rnatish

```bash
npm install @utamuratov/ngx-face-id @vladmandic/human@^3.3.6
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

Jami ~10 MB:

| Fayl                         | Vazifasi                                   | Hajmi  |
| ---------------------------- | ------------------------------------------ | ------ |
| `blazeface`                  | yuzni topish                               | 0.6 MB |
| `facemesh`                   | 468 nuqta: burilish, qimirlamay turish     | 1.6 MB |
| `antispoof`, `liveness`      | anti-spoof ballari (kuzatish uchun)        | 1.5 MB |
| `face_recognition_model-*`   | yuzni tanish (verify), 2.x dagi o'sha model | 6.5 MB |

Human modellari brauzerning IndexedDB'sida, yuzni tanish modeli Cache Storage'da (`face-api-models-v1`) saqlanadi: ikkinchi tashrifda qayta yuklanmaydi.
2.x dan yangilanganda yuzni tanish modeli qayta yuklanmaydi, chunki u o'zgarmagan.

### Sozlama

```ts
// app.config.ts
import { provideNgxFaceId } from '@utamuratov/ngx-face-id/config';

providers: [
  provideNgxFaceId({ modelsUrl: 'models' }), // standart qiymat: '/models'
];
```

| Sozlama     | Standart    | Nima qiladi                                                                                     |
| ----------- | ----------- | ----------------------------------------------------------------------------------------------- |
| `modelsUrl` | `'/models'` | Modellar manzili, oxirida `/` siz                                                               |
| `antispoof` | `true`      | Har kadrda anti-spoof va liveness modellari ishlaydi, ballar hisobotga yoziladi. O'chirilsa kadr tezroq tekshiriladi |
| `flash`     | `false`     | HOLD paytida oval atrofi qizil, yashil, ko'k rangda chaqnaydi (jami ~1.8 s), yuz rangi o'zgarishi o'lchanadi. Sinov bosqichida, hozircha o'chiq |

`antispoof` va `flash` hozircha **faqat kuzatadi**: hech kimni rad etmaydi, natija `livenessReport`da qaytadi (pastga qarang).

Ilova `--base-href` bilan ishlasa (masalan `/admin/`), `modelsUrl`ni nisbiy (`'models'`) yoki to'liq (`'/admin/models'`) bering.

`provideNgxFaceId`ni `@utamuratov/ngx-face-id/config`dan import qiling. Bu entry point Human'ni import qilmaydi: Human va TensorFlow.js (~320 KB gzip) faqat kamera yoki verify ochilganda yuklanadi.

## Ishlatish

To'liq misol: [`src/app/ngx-face-id/ngx-face-id.ts`](https://github.com/utamuratov/face-id/blob/main/src/app/ngx-face-id/ngx-face-id.ts).

```ts
import {
  FaceIdService,
  LivenessReport,
  LivenessService,
  NgxFaceLiveness,
} from '@utamuratov/ngx-face-id';

@Component({
  imports: [NgxFaceLiveness],
  template: `
    <ngx-face-liveness
      (livenessReport)="report = $event"
      (capturedImages)="verify($event)"
    />
  `,
})
export class StudentFaceId {
  private faceId = inject(FaceIdService);
  private liveness = inject(LivenessService);

  /** Bazadagi rasm, yuklangan <img>. */
  reference = input.required<HTMLImageElement>();
  report?: LivenessReport;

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
          // result va this.report ni kadr bilan birga backend'ga saqlang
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

Bazadagi rasmni oldindan kichraytirish shart emas: uzun tomoni 1024 px dan katta rasm solishtirishdan oldin kichraytiriladi (3.0.1).
Telefon kamerasining 12 MP rasmi asl o'lchamida iOS Safari'da sahifani qayta yuklatardi.

### Kuzatish hisoboti (`livenessReport`)

`capturedImages`dan oldin chiqadi. Hozircha hech narsani rad etmaydi: chegaralarni real ma'lumot bilan tanlash uchun uni kadrlar bilan birga saqlang.

| Maydon                | Ma'nosi                                                                                 |
| --------------------- | --------------------------------------------------------------------------------------- |
| `real.min` / `.avg`   | Anti-spoof modeli, 0..1 (1: haqiqiy yuz); oval ichidagi kadrlar bo'yicha                 |
| `live.min` / `.avg`   | Liveness modeli, 0..1 (1: tirik)                                                        |
| `flash.score`         | Yuz rangi ekran rangi tomon qanchalik mos o'zgardi, -1..1 (tirik yuzda musbat kutiladi)  |
| `flash.amplitude`     | O'sha o'zgarish kattaligi (0.01 = 1%); `backgroundAmplitude`: fon uchun xuddi shu        |
| `wrongTurns`, `durationMs` | Shu urinishdagi teskari burilishlar va davomiyligi                                  |

Demo'da `?debug=1` bilan kamera ostida har kadrdagi qiymatlar va oxirgi hisobot ko'rinadi.

## Natija

`verifyMultiple$(reference, frames)` qaror qabul qilishda **eng o'xshash** kadrga qaraydi. Ikki rasmni solishtiradigan `verify$(a, b)` xuddi shu chegaralar bilan ikki rasm orasidagi masofaga qaraydi.
Masofa: uzunligi 1 ga keltirilgan descriptor'lar orasidagi euclidean masofa (0..2; cosine o'xshashlik bilan bir xil tartib).

| Eng yaqin kadr masofasi | `status`   |
| ----------------------- | ---------- |
| < 0.325                 | `PASS`     |
| 0.325 – 0.37            | `SHUBHALI` |
| ≥ 0.37                  | `FAIL`     |

`similarity`: foydalanuvchiga ko'rsatish uchun o'xshashlik foizi, qarorga bog'langan: **PASS ≥ 80%, SHUBHALI 60–79%, FAIL < 60%**, hech qachon statusga zid chiqmaydi.
Chegaralar orasida chiziqli: masofa ≤ 0.2 → 100%, 0.325 → 80%, 0.37 → 60%, ≥ 0.5 → 0%. LFW'da bir odamning odatdagi jufti ~83%, begonalarning eng o'xshash 1% i ~32% va undan past.
`verifyMultiple$`da foiz qaror chiqargan (eng yaqin) kadrdan olinadi.

`FaceVerifyResult`da yana quyidagilar bor:
- `verySimilarFaceOrderIndex` / `verySimilarFaceDistance`: eng yaqin kadr (keyingi tekshiruvga yoki arxivga shu kadrni yuborish mumkin);
- `veryStrangeFaceOrderIndex`: 0.39 dan uzoq kadrlarning eng yomoni;
- `avgDistance` va `details.distances`: har bir kadr bo'yicha masofa.

Kirishga faqat `PASS` ruxsat beradi; `SHUBHALI` va `FAIL` sabab sifatida yozib qo'yish uchun.
Chegaralar `FACE_VERIFY_THRESHOLDS`da va unit testlar bilan qotirilgan.

3.0 masofalari 2.x dagidan kichik: 2.x dagi 0.45 / 0.52 bilan solishtirmang. `getDescriptor` bilan saqlangan 2.x descriptor'larini qayta hisoblang.

### Chegaralar qanday tanlangan

3.0 da yuzni Human topadi, dlib uslubida tekislanadi (ko'zlar gorizontal, yuz 150x150 ichida bir xil o'rinda; model shunday rasmlarda o'qitilgan), descriptor'ni 2.x dagi yuzni tanish modeli beradi va uning uzunligi 1 ga keltiriladi.
Chegaralar ochiq [LFW](http://vis-www.cs.umass.edu/lfw/) to'plamida o'lchandi: 7701 rasm, bir odamning 8101 juft rasmi va begona odamlarning **hamma** jufti (29.6 mln).
Ko'rsatkichlar xalqaro usulda (ISO/IEC 19795): **FMR** (begona odam o'tib ketadi) va **FNMR** (o'z egasi rad etiladi; yuz topilmagan rasm ham rad etish deb sanaladi).
Har bir 3.0 chegarasi 2.x dagi FMR'ga teng qilib tanlandi: xavfsizlik o'zgarmadi, o'lchangan narsa haqiqiy odamni rad etish.

| Chegara (2.x → 3.0)            | FMR 2.x | FMR 3.0 | FNMR 2.x | FNMR 3.0 |
| ------------------------------ | ------- | ------- | -------- | -------- |
| PASS < 0.45 → < 0.325          | 0.0032% | 0.0029% | 55%      | 35%      |
| SHUBHALI < 0.52 → < 0.37       | 0.042%  | 0.044%  | 28%      | 12.5%    |
| `verify$` PASS < 0.5 → < 0.325 | 0.021%  | 0.0029% | 34%      | 35%      |

Nimadan yutildi (PASS darajasida, FNMR):
- yuzni topish: 2.x detektori LFW rasmlarining 6.6% ida yuz topmasdi, Human 0.04% ida (55% → 51%);
- descriptor uzunligini 1 ga keltirish (51% → 41%);
- dlib uslubida tekislash (41% → 35%).

`verify$` 2.x da yumshoqroq edi; endi u `verifyMultiple$` bilan bir xil: begona odam 7 baravar kam o'tadi, haqiqiy odamni rad etish esa 2.x darajasida qoldi.
Human'ning o'z yuzni tanish modellari (faceres, insightface, mobilefacenet) ham sinaldi: bir xil FMR'da ular ko'proq odamni rad etdi (faceres: PASS darajasida 57%, SHUBHALI darajasida 38%). Human'ning `match.similarity` usuli ham oddiy euclidean masofa (0..1 ga o'girilgan), undan foyda yo'q.
LFW'dagi FNMR liveness kadrlariga qaraganda ancha yuqori: unda rasmlar har xil yillarda va burchaklarda olingan. Ishlab chiqarishda 3 ta kadrdan eng yaqini olinadi, bu FNMR'ni yanada pasaytiradi.
O'lchash skriptlari: repo'dagi [`tools/calibrate`](https://github.com/utamuratov/face-id/tree/main/tools/calibrate). Ularni o'z rasmlaringizda ham ishga tushirish mumkin.

Chegaralarni o'zgartirish tekshiruvdan kim o'tishini o'zgartiradi, shuning uchun bu faqat major versiyada qilinadi.

## Xavfsizlik

Tekshiruv to'liq brauzerda bajariladi, shuning uchun foydalanuvchi natijani (`PASS`) brauzerda soxtalashtirishi mumkin.
Liveness qimirlamay turgan rasmni va oddiy qayta qo'yilgan videoni to'xtatadi: tekis rasmni burish burunni ko'zlarga nisbatan siljitmaydi, burilishlar har urinishda tasodifiy, teskari tomonga burilish xato sanaladi.
Lekin u virtual kamera yoki maxsus tayyorlangan videoga qarshi kafolat emas.

Anti-spoof modeli va rang chaqnatish hozircha rad etmaydi. Sinovda anti-spoof modeli kamera oqimiga to'g'ridan-to'g'ri berilgan rasmni ham "haqiqiy" deb baholadi (real 0.91), demak uning bali yolg'iz o'zi ishonchli emas.
Ular boshqa ekranda yoki qog'ozda ko'rsatilgan yuzni ajratishga yordam berishi kutiladi; chegara real qurilmalardagi ma'lumot bilan tanlangach, keyingi versiyada yoqiladi.

Agar natija muhim qarorga ta'sir qilsa, tanlangan kadrni (`verySimilarFaceOrderIndex`) va `livenessReport`ni backend'ga saqlang. Shunda shubhali holatni keyin ko'rib chiqish mumkin bo'ladi.

## Versiyalar

O'zgarishlar: [CHANGELOG.md](CHANGELOG.md).
