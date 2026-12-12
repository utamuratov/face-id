# Verify chegaralarini o'lchash

`FACE_VERIFY_THRESHOLDS` (PASS 0.325, SHUBHALI 0.37, ...) qanday tanlanganini qayta tekshirish yoki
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
node embed.cjs v3 path/to/lfw out/v3-0.json path/to/pairs.txt   # 3.0: Human detektori, dlib tekislash
npm run compare
```

Bir rasm ~0.2 s (v3) va ~0.6 s (v2). Tezlashtirish uchun parallel ishga tushiring:
`SHARD=0/4 node embed.cjs v3 ... out/v3-0.json`, `SHARD=1/4 ... out/v3-1.json` va hokazo.
`compare.cjs` bir prefiksli hamma fayllarni birlashtiradi.

`v3` kutubxonadagi bilan bir xil descriptor beradi (uzunligi 1): `FaceRecognitionNet` va bu skript LFW'ning 40 rasmida tekshirilgan, eng katta farq 3·10⁻⁸.
`compare.cjs` `v2*` nomli to'plamni 2.x chegaralarida, qolganini 3.0 chegaralarida baholaydi va har bir 2.x chegarasi uchun bir xil FMR'dagi 3.0 FNMR'ini ham chiqaradi.

## 3.0 natijasi (LFW, 2026-12-12)

7701 rasm, 8101 haqiqiy juftlik, begona juftliklarning hammasi (v3: 29.6 mln; v2: yuz topilgan rasmlar orasida 25.8 mln).

| Chegara (v2 → v3)             | FMR v2  | FMR v3  | FNMR v2 | FNMR v3 |
| ----------------------------- | ------- | ------- | ------- | ------- |
| PASS < 0.45 → < 0.325         | 0.0032% | 0.0029% | 55.0%   | 35.3%   |
| SHUBHALI < 0.52 → < 0.37      | 0.042%  | 0.044%  | 28.2%   | 12.5%   |
| strange 0.55 → 0.39           | 0.12%   | 0.14%   | 21.0%   | 7.7%    |
| verify$ PASS < 0.5 → < 0.325  | 0.021%  | 0.0029% | 34.0%   | 35.3%   |

Yuz topilmadi: v2 512 rasmda (6.6%), v3 3 rasmda (0.04%). EER: v2 13.5%, v3 2.4%.

PASS darajasida (FMR 0.0029%) FNMR qadamlari, bitta o'zgarishdan keyin:

| Qadam                                       | FNMR  |
| ------------------------------------------- | ----- |
| v2 (face-api detektori va qirqimi)          | 55.0% |
| Human detektori, face-api qirqimi           | 51.0% |
| + descriptor uzunligi 1 (cosine)            | 41.3% |
| + dlib uslubida tekislash (5 nuqta) = v3    | 35.3% |

dlib'ning 7 nuqtali varianti (og'iz burchaklari bilan) 35.2% berdi: farq shovqin darajasida, shuning uchun dlib'ning o'zidagi 5 nuqta tanlandi.
LFW standart protokolida (6000 juft, 10 qism) aniqlik 98.0%; dlib muallifi 99.38% e'lon qilgan.

Human'ning o'z yuzni tanish modellari ham sinalgan (2 mln begona juftlik tanlanmasida, face-api qirqimi bilan). PASS va SHUBHALI FMR'ida ularning FNMR'i:

| Model                     | EER   | PASS FMR'ida FNMR | SHUBHALI FMR'ida FNMR |
| ------------------------- | ----- | ----------------- | --------------------- |
| v3 (tanlangan)            | 2.4%  | 35.3%             | 12.5%                 |
| Human faceres             | 5.7%  | 57.2%             | 38.0%                 |
| insightface-mobilenet     | 6.2%  | 60.8%             | 39.1%                 |
| faceres-deep              | 10.6% | 87.5%             | 73.3%                 |

LFW rasmlari har xil yillarda va burchaklarda olingan, shuning uchun FNMR liveness kadrlariga qaraganda ancha yuqori.
Haqiqiy qaror uchun o'z ma'lumotingizda (bazadagi rasm va liveness kadrlari) o'lchash afzal: rasmlarni odam bo'yicha papkalarga joylab, `pairs.txt`siz ishga tushiring.
Rasmlar shaxsiy ma'lumot: ularni va `out/`ni repo'ga qo'shmang (`.gitignore`da bor).
