# ORBIT

**Cari Coin** — tarik coin Solana dari DexScreener (profil baru, boost, CTO), semak liquidity / MC / volume / umur,
top holder, dan mint/freeze authority, lalu tunjuk mana yang lulus. Penapis boleh diubah dalam app; refresh setiap minit.

**Scan CA** —
Paste CA token Solana → harga, market cap, liquidity (DexScreener) + top holder (Helius).

- Ambil 20 akaun token terbesar (`getTokenLargestAccounts`), gabung ikut wallet pemilik.
- **Tapis** pool / bonding curve / vault: alamat pair DexScreener, alamat dikenali (`lib/known.ts`),
  pemilik ialah PDA (off-curve), atau akaun dimiliki program (Pump.fun, Raydium, Meteora, Orca, PumpSwap, locker…).
  Yang ditapis dipaparkan berasingan.
- % supply setiap wallet, dan **amaran merah jika top 10 pegang > 30%**.

## Jalankan

```bash
cp .env.example .env.local   # isi HELIUS_API_KEY
npm install
npm run dev
```

## Deploy ke Vercel

1. vercel.com → **Add New → Project** → import repo `wapeeyy/orbit` (Next.js dikesan automatik).
2. **Environment Variables**: `HELIUS_API_KEY` = kunci dari dashboard.helius.dev.
3. Deploy.

Atau CLI: `npx vercel --prod` (set `HELIUS_API_KEY` dalam project settings dulu).

Kunci Helius hanya digunakan di server (`app/api/token/route.ts`) — tak pernah dihantar ke browser.

## Had

`getTokenLargestAccounts` pulangkan maksimum 20 akaun, jadi selepas pool ditapis senarai wallet mungkin < 20.

## Langganan ORBIT Pro (RM100 / 30 hari)

- Tanpa langganan: 3 coin teratas dalam Cari Coin (dan laporan penuh untuk 3 coin tu sahaja).
- Bayar USDC atau SOL ke `PAY_WALLET`. Dua cara:
  1. **Solana Pay** (QR / butang wallet) — ada `reference` unik; app semak sendiri setiap 6 s dan aktifkan automatik.
  2. **Exchange / wallet lain** — pelanggan paste Transaction ID, server semak di blockchain.
- Server sahkan: transaksi berjaya, ≤ 72 jam, wallet penerima dapat ≥ 97% harga (USDC, atau SOL × harga Jupiter).
  Bayar 2× = 60 hari (maks 12 bulan). Setiap transaksi hanya boleh dituntut sekali (Upstash Redis).
- Kod akses = payload bertandatangan HMAC (tiada akaun/kata laluan). Pelanggan simpan kod untuk guna di peranti lain.

### Tanpa pangkalan data (lalai)

Bayaran melalui QR / butang wallet (Solana Pay) tak perlu apa-apa setup: browser pelanggan cipta rahsia rawak,
`reference = sha256("orbit-ref:" + rahsia)`. Reference nampak di blockchain, rahsia tak — jadi hanya pembayar boleh tuntut.
Kod akses deterministik (bayaran sama = kod sama) dan hanya bayaran lebih baru boleh sambung tempoh, jadi tak boleh "replay".
Paste TxID (bayar terus dari exchange) hanya hidup bila Upstash Redis disambung.

### Upstash Redis (free trial 7 hari, tawaran $10 & paste TxID)

Dah disambung (`upstash-kv-amber-envelope`). Tanpa database ni, butang free trial disembunyikan.
Trial: 1 setiap wallet (tandatangan), 1 setiap peranti, maks 3 sebulan setiap rangkaian, wallet mesti ada ≥3 transaksi.
Lepas trial tamat: Pro $10 bulan pertama dalam 48 jam (sekali setiap wallet).

Plan & harga: Pro $23/bulan · $230/tahun, Ultra $59/bulan · $590/tahun (`lib/pay.ts` → `plans()`).

1. **Storage → Create Database → Upstash (Redis)** → sambung ke projek `orbit`. Ini isi `KV_REST_API_URL` & `KV_REST_API_TOKEN`.
2. Pilihan — **Settings → Environment Variables**: `PRICE_USDC`, `ORBIT_SECRET`, `PAY_WALLET` (lalai: `ADukwrnGbjfBPY9CSErNuog1LBibbkdnd9kpnbH5fjeY`).
3. Redeploy.

Kalau `ORBIT_SECRET` tak diset, `HELIUS_API_KEY` digunakan — tukar kunci Helius = semua kod akses lama jadi tak sah.

## App phone (PWA)

`app/manifest.ts`, `public/sw.js`, ikon dalam `public/`. iPhone: Safari → Share → Add to Home Screen.
Android: Chrome → Install app. Panduan pelanggan: `public/orbit-guide.pdf`.

### Alert Telegram (Ultra)

1. Bot dibuat di @BotFather. Vercel env: `TELEGRAM_BOT_TOKEN`, `TELEGRAM_BOT_NAME` (username tanpa @).
2. Selepas deploy, owner buka `/api/tg/setup` sekali (dengan kod owner) untuk sambung webhook ke `/api/tg/hook`. Ia semak token dengan `getMe` dahulu.
   Tukar token (BotFather `/revoke`) = kemas kini env di Vercel, redeploy, buka `/api/tg/setup` semula.
3. `.github/workflows/alerts.yml` panggil `/api/cron` setiap 5 minit untuk hantar alert harga & smart-money.

### Penjadual (cron) — satu sahaja, dengan `CRON_SECRET`

`/api/cron` (alert, whale, Discover, renewal reminders) dan `/api/picks/refresh` (Scalp & Hold) perlu dipanggil
**sekali seminit**. Sekarang ada dua penjadual: **cron-job.org** (tanpa `wait`, jawab serta-merta) dan
**GitHub Actions** `alerts.yml` (`?wait=1`, sandaran). Dua-dua laluan kini jalankan kerja yang sama
(tick, satu pusingan whale, Discover, renewal reminders), jadi **satu penjadual sudah cukup**.

1. Jana rahsia rawak (contoh `openssl rand -hex 32`). Jangan tampal di mana-mana chat.
2. Vercel → Project → Settings → Environment Variables: tambah `CRON_SECRET` (Production + Preview), redeploy.
   Selagi `CRON_SECRET` tidak diset, route kekal terbuka seperti dulu (tiada alert terputus semasa peralihan).
3. cron-job.org → setiap job (`/api/cron`, `/api/picks/refresh`) → Advanced → Headers:
   `Authorization: Bearer <CRON_SECRET>`.
4. GitHub → repo → Settings → Secrets and variables → Actions → `CRON_SECRET` (nilai sama) — workflow hantar
   header itu sendiri kalau secret wujud.
5. Pilih **satu** penjadual: disyorkan kekalkan cron-job.org dan matikan jadual GitHub
   (Actions → ORBIT alerts → ⋯ → Disable workflow). Atau sebaliknya: matikan job cron-job.org dan kekalkan GitHub.
   Kesan sampingan: tiada — `?wait=1` kini juga jalankan renewal reminders, whale dan Discover.

### Peringatan renew (tiada auto-renew)

3 hari dan 1 hari sebelum plan berbayar tamat (`lib/remind.ts`, dipanggil oleh `/api/cron`):
- **Telegram** — Ultra yang dah connect alert, atau sesiapa (Pro/Ultra) yang tekan *Renewal reminders → Connect Telegram* di tab Pro.
- **Notifikasi telefon (Web Push)** — *Renewal reminders → Turn on notifications*. iPhone: mesti Add to Home Screen dulu.
  Kunci VAPID diterbitkan dari `ORBIT_SECRET` (tiada setup); boleh ganti dengan `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY`.
- **Dalam app** — banner dan kotak bayar terbuka sendiri dalam 3 hari terakhir.
Bila renew, link Telegram & notifikasi dipindah ke kod baru.

### Link admin untuk bot AI (baca sahaja)

`/admin` → **AI bot link** → Create. Link `https://www.orbitonsol.com/admin?token=…` buka **page admin yang sama** (data dirender di server,
jadi bot tanpa JavaScript pun nampak), tanpa alat yang boleh ubah apa-apa. Token sama juga jalan di `/api/admin?token=…` (JSON) dan
`/api/admin/feed?token=…&format=text` (ringkasan). Kalau link bocor: **New link** (yang lama terus mati) atau **Turn off**.
