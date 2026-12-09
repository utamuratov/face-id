# face-id

`@utamuratov/ngx-face-id` kutubxonasi va uning demo ilovasi.

- Kutubxona: [`projects/ngx-face-id/`](projects/ngx-face-id/), qo'llanma [README](projects/ngx-face-id/README.md)
- Demo (boshqa tizimlar uchun misol): [`src/app/`](src/app/). Jonli versiya: https://utamuratov.github.io/face-id/
  (`main`ga har push'dan keyin [`.github/workflows/pages.yml`](.github/workflows/pages.yml) yangilaydi)
  - `/liveness`: to'liq oqim, ya'ni bazadagi rasm, liveness, kadrlar va `verifyMultiple$`. BAM'da ishlayotgan oqim shu
  - `/comparision`: ikki rasmni `verify$` bilan solishtirish

Demo kutubxonani manba kodidan import qiladi (`tsconfig.json` → `paths`). Import yo'li xuddi paketdagidek: `@utamuratov/ngx-face-id`.

## Buyruqlar

| Nima         | Buyruq                                     |
| ------------ | ------------------------------------------ |
| Demo         | `npx ng serve face-id`                     |
| Testlar      | `npx ng test ngx-face-id --watch=false`    |
| Paket build  | `npx ng build ngx-face-id` → `dist/ngx-face-id` |
| Nashr        | `cd dist/ngx-face-id && npm publish`       |

Liveness kamerani talab qiladi: `localhost` yoki HTTPS orqali oching.
