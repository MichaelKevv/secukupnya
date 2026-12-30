# AGENTS.md

Panduan singkat untuk agen AI yang mengerjakan repo ini. Bila berbeda dengan [CLAUDE.md](CLAUDE.md), ikuti
CLAUDE.md dan betulkan berkas ini.

- [PRD.md](PRD.md): apa yang dibuat dan syarat selesainya. Baca bagian fiturnya sebelum mulai.
- [CLAUDE.md](CLAUDE.md): arsitektur, status, keputusan, dan jebakan tiap bagian. Cari bagian yang akan diubah.

## Repo ini

Secukupnya, pencatat keuangan pribadi untuk web dan Android dari satu basis kode. Data utama di perangkat;
server hanya untuk akun dan sinkronisasi.

| Folder            | Isi                                                             |
| ----------------- | --------------------------------------------------------------- |
| `packages/core`   | Logika murni tanpa I/O. Hitungan uang dan aturan bisnis di sini |
| `packages/shared` | Skema Zod, kontrak sync, `brand.ts`                             |
| `apps/app`        | SvelteKit SPA, Dexie, dan proyek Android (Capacitor)            |
| `apps/api`        | Hono di Cloudflare Workers, D1                                  |

## Perintah

```bash
pnpm install
pnpm dev          # web, http://localhost:5173
pnpm lint         # format + pemeriksaan tipe
pnpm test         # tes unit semua paket
pnpm build && node apps/app/scripts/bundle-size.mjs   # batas 100 KB gzip per rute
pnpm --filter @tl/app e2e                              # setelah pnpm build
```

Build Android butuh JDK 21, Node 24, dan Android SDK; langkahnya ada di CLAUDE.md.

## Aturan yang tidak boleh dilanggar

1. **Uang adalah integer** dalam satuan terkecil. Jangan pernah float.
2. **Saldo dihitung dari transaksi**, tidak disimpan. Transfer = satu baris `kind: 'transfer'`.
3. **ID dibuat di klien** (UUIDv7), hapus = `deletedAt`, waktu disimpan UTC.
4. Mengubah atau menghapus baris memakai `nextStamp(lama.updatedAt)`, bukan `Date.now()` saja.
5. **Migrasi Dexie dan D1 hanya maju.** Jangan mengedit yang lama.
6. **Teks, foto, dan notifikasi diproses di perangkat.** Jangan mengirim atau mencatatnya ke log.
   Datanya tetap bisa ikut cadangan Android, jadi jangan menulis "hanya di perangkat ini".
7. **Tanpa tebakan yang diam-diam.** Bila nominal, dompet, atau arah meragukan, kosongkan atau tanyakan.
8. Pengenal teknis tetap `keuangan` (applicationId, skema tautan, nama basis data). Jangan diganti.
9. Tidak ada secret di repo. Repo ini publik, termasuk contoh dan tangkapan layarnya: pakai data karangan.

## Kebiasaan kode

- TypeScript `strict`. Berkas di bawah sekitar 300 baris. Tes untuk setiap logika baru di `core`.
- Teks UI Bahasa Indonesia lewat `_()`, lalu tambahkan terjemahannya ke `apps/app/src/lib/locales/en.ts`.
- Warna lewat token semantik (`text-muted`, `bg-surface`), bukan `slate-*`. Ikon dari `#lib/icons`.
- Kolom nominal memakai `{@attach moneyInput(currency)}`.
- Fitur baru dimuat lazy; banyak rute sudah mendekati batas 100 KB.
- Jangan mengimpor `BRAND` dari `@tl/shared` (menyeret Zod); pakai `@tl/shared/brand`.
- Tes E2E harus menunggu tanda tersimpan sebelum `page.goto`; memuat halaman membatalkan penyimpanan.

## Git dan rilis

- Conventional Commits, kecil. Kerjakan di branch, tanpa trailer atribusi AI.
- Push ke `main-prod` langsung memperbarui web dan server produksi; tag `vX.Y.Z` merilis APK publik.
  Lakukan keduanya hanya bila pemilik memintanya. Jangan force-push.
- Laporkan apa yang belum diuji, terutama yang hanya bisa diuji di HP.
