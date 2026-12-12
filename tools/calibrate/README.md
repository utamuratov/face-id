# Verify chegaralarini o'lchash

`FACE_VERIFY_THRESHOLDS` (PASS 0.45, SHUBHALI 0.52, ...) qanday tanlanganini qayta tekshirish yoki
o'z rasmlaringizda o'lchash uchun. Kutubxonaning bir qismi emas, alohida o'rnatiladi.

Ikki ko'rsatkich (ISO/IEC 19795):
- **FMR** — begona odam o'tib ketish ulushi (xavfsizlik);
- **FNMR** — o'z egasi rad etilish ulushi (qulaylik). Yuz topilmagan rasm ham rad etish hisoblanadi.

## Ishga tushirish

```bash
cd tools/calibrate
npm install

# Rasmlar: <papka>/<odam>/<rasm>.jpg (LFW tuzilishi). LFW: https://ndownloader.figshare.com/files/5976018
# pairs.txt (ixtiyoriy) faqat shu ro'yxatdagi rasmlarni oladi: https://ndownloader.figshare.com/files/5976006
node embed.cjs v2 path/to/lfw out/v2-0.json path/to/pairs.txt   # 2.x: face-api detektori
node embed.cjs v3 path/to/lfw out/v3-0.json path/to/pairs.txt   # 3.0: Human detektori
npm run compare
```

Bir rasm ~0.2 s (v3) va ~0.6 s (v2). Tezlashtirish uchun parallel ishga tushiring:
`SHARD=0/4 node embed.cjs v3 ... out/v3-0.json`, `SHARD=1/4 ... out/v3-1.json` va hokazo.
`compare.cjs` bir prefiksli hamma fayllarni birlashtiradi.

`v3` kutubxonadagi bilan bir xil descriptor beradi: `FaceRecognitionNet` porti va bu skript LFW'da 0 farq bilan tekshirilgan.

## 3.0 natijasi (LFW, 2026-12-12)

7701 rasm, 8101 haqiqiy juftlik, 2 mln begona juftlik.

| Chegara                | FMR v2  | FMR v3  | FNMR v2 | FNMR v3 |
| ---------------------- | ------- | ------- | ------- | ------- |
| PASS < 0.45            | 0.0036% | 0.0029% | 55.0%   | 51.0%   |
| SHUBHALI < 0.52        | 0.041%  | 0.044%  | 28.2%   | 19.5%   |
| 2.x verify$ PASS < 0.5 | 0.020%  | 0.021%  | 34.0%   | 26.7%   |
| 2.x verify$ < 0.6      | 0.63%   | 0.71%   | 15.5%   | 4.6%    |

3.0 da `verify$` ham 0.45 / 0.52 bilan ishlaydi; 0.5 / 0.6 qatorlari 2.x bilan taqqoslash uchun.

Yuz topilmadi: v2 512 rasmda (6.6%), v3 3 rasmda (0.04%).

Human'ning o'z yuzni tanish modellari ham sinalgan. Hozirgi PASS FMR'ida ularning FNMR'i:

| Model                     | EER   | PASS FMR'ida FNMR | SHUBHALI FMR'ida FNMR |
| ------------------------- | ----- | ----------------- | --------------------- |
| v3 (tanlangan)            | 2.5%  | 48.5%             | 20.2%                 |
| Human faceres             | 5.7%  | 57.2%             | 38.0%                 |
| insightface-mobilenet     | 6.2%  | 60.8%             | 39.1%                 |
| faceres-deep              | 10.6% | 87.5%             | 73.3%                 |

LFW rasmlari har xil yillarda va burchaklarda olingan, shuning uchun FNMR liveness kadrlariga qaraganda ancha yuqori.
Haqiqiy qaror uchun o'z ma'lumotingizda (bazadagi rasm va liveness kadrlari) o'lchash afzal: rasmlarni odam bo'yicha papkalarga joylab, `pairs.txt`siz ishga tushiring.
Rasmlar shaxsiy ma'lumot: ularni va `out/`ni repo'ga qo'shmang (`.gitignore`da bor).
