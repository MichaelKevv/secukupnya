# PRD: Secukupnya

Dokumen ini menjawab **apa yang dibuat, untuk siapa, dan kapan dianggap selesai**. Cara membuatnya ada di
[CLAUDE.md](CLAUDE.md); ringkasan aturan untuk agen AI ada di [AGENTS.md](AGENTS.md).

Status per 31 Des 2026: v0.6.3 dirilis (web dan APK) berisi F1, F2, F4, F5, dan F6, ditambah perbaikan cadangan Android, "Keluar dan hapus data", dan auto-catat yang tercatat ganda. F3 ditunda sampai ada contoh tangkapan layar asli. Yang ditunda dari v0.6.3 ada di CLAUDE.md.

## 1. Masalah

Kebanyakan pencatat keuangan menunjukkan uang yang **sudah** habis. Yang ingin diketahui orang sebelum
membayar adalah: _hari ini masih boleh keluar berapa?_ Dua hal lain membuat orang berhenti mencatat: lupa,
dan mencatat terasa merepotkan.

## 2. Pengguna

| Pengguna               | Kebutuhan utama                                         |
| ---------------------- | ------------------------------------------------------- |
| Pekerja bergaji tetap  | Uang cukup sampai gajian berikutnya                     |
| Mahasiswa, anak kos    | Uang kiriman tidak habis di minggu kedua                |
| Pasangan (mulai v0.7)  | Melihat pengeluaran rumah tangga bersama, tanpa bertukar akun |

Ketiganya diasumsikan memakai HP Android kelas bawah sampai menengah, internet tidak selalu ada, dan uang
tersebar di tunai, bank, dan e-wallet. Asumsi ini belum diuji lewat wawancara pengguna.

## 3. Janji produk

1. **Satu angka jatah harian** yang berubah selagi nominal diketik.
2. **Teks, foto struk, dan notifikasi dibaca di perangkat**, tidak dikirim ke server kami. Pengecualian:
   catat suara memakai layanan suara HP, dan data yang disinkronkan tersimpan di server.
3. **Ringan, tanpa iklan, tetap jalan tanpa internet dan tanpa akun.**

Fitur yang melanggar salah satu janji ini tidak dibuat, walaupun pesaing punya.

## 4. Posisi terhadap pesaing

Dibaca dari halaman toko aplikasi pada 27 Des 2026. Kolom pesaing hanya mencatat yang disebut di halamannya;
"tidak disebut" belum tentu berarti tidak ada.

| Kemampuan                         | Secukupnya v0.5.4       | Catat Pengeluaran | Finku        |
| --------------------------------- | ----------------------- | ----------------- | ------------ |
| Jatah harian yang berubah langsung | Ada                     | Tidak disebut     | Tidak disebut |
| Catat lewat teks bebas            | Ada, di perangkat       | Ada, AI di server | Ada, AI      |
| Catat dari notifikasi             | Ada, terbukti di myBCA     | Ada               | Ada          |
| Konfirmasi notifikasi             | **Belum**               | Ada               | Tidak disebut |
| Tangkapan layar jadi catatan      | **Belum**               | Ada               | Ada          |
| Tren 12 bulan                     | **Belum**               | Ada               | Tidak disebut |
| Biaya admin transfer              | **Belum**               | Ada               | Tidak disebut |
| Keuangan bersama                  | **Belum**               | Tidak disebut     | Ada          |
| Impor PDF e-statement             | **Belum**               | Tidak disebut     | Ada          |
| Ada di Play Store                 | **Belum**               | Ada               | Ada          |

Sumber: [Catat Pengeluaran](https://play.google.com/store/apps/details?id=id.catatpengeluaran&hl=id),
[Finku Android](https://play.google.com/store/apps/details?id=com.finku&hl=id),
[Finku iPhone](https://apps.apple.com/id/app/finku-budget-money-manager/id1587320325).

## 5. v0.6: catatan lebih lengkap, usaha lebih sedikit

Semua fitur di versi ini berjalan di perangkat dan tidak menambah biaya server. Angka pada gambar adalah data
contoh.

### F1. Laporan 12 bulan

Menjawab: bulan mana yang boros, dan karena apa?

|                     HP                      |                   Web                    |
| :-----------------------------------------: | :--------------------------------------: |
| ![](docs/design/v0.6/laporan-hp.png) | ![](docs/design/v0.6/laporan-web.png) |

[Versi mode gelap](docs/design/v0.6/laporan-gelap.png)

- Ringkasan punya pilihan **Bulanan** dan **12 bulan**. Panah berpindah 12 bulan ke belakang.
- Grafik batang per bulan dengan garis rata-rata. Mengetuk batang mengganti rincian di bawahnya.
- Rincian menampilkan selisih terhadap rata-rata dan tiga kategori yang paling berubah.
- Tabel masuk, keluar, dan selisih untuk semua bulan.

**Selesai bila:**
- Bulan yang masih berjalan digambar berbeda dan **tidak ikut** rata-rata.
- Bulan sebelum catatan pertama tidak dihitung sebagai nol. Dengan kurang dari 2 bulan selesai, rata-rata
  diganti keterangan bahwa datanya belum cukup.
- "Biasanya" suatu kategori = rata-ratanya di bulan selesai lain dalam rentang itu.
- Periode mengikuti tanggal gajian; transfer, utang piutang, dan mata uang selain Rupiah tidak dihitung,
  sama seperti laporan bulanan.
- Jumlah tiap bulan sama persis dengan laporan Bulanan untuk bulan itu.

### F2. Kotak masuk auto-catat

Menjawab: notifikasi ini kenapa tidak tercatat?

|                 Kotak masuk                  |            Tanda di Hari ini             |
| :------------------------------------------: | :--------------------------------------: |
| ![](docs/design/v0.6/kotak-masuk.png) | ![](docs/design/v0.6/hari-ini.png) |

Sekarang notifikasi tanpa dompet yang cocok dilaporkan sumbernya, tetapi isinya dibuang. Itu diganti:

- Yang jelas (dompet, arah, dan nominal diketahui) tetap dicatat langsung.
- Yang kurang satu hal menunggu di Kotak masuk dengan **satu pertanyaan**: dari dompet mana, atau keluar/masuk.
- Hari ini menampilkan jumlah yang menunggu; barisnya hilang bila kosong.
- Profil punya pilihan **Selalu tanya dulu**, yang membuat semua notifikasi menunggu.

**Selesai bila:**
- Yang menunggu tidak mengubah saldo, laporan, atau jatah harian, dan layarnya mengatakan itu.
- Mengetuk Catat dua kali, atau notifikasi kembar, tetap menghasilkan satu transaksi.
- Memilih dompet diingat untuk sumber yang sama berikutnya, dan pilihan itu bisa diubah.
- OTP, promo, dan notifikasi tanpa nominal tidak pernah masuk.
- Isi Kotak masuk tidak dikirim ke server kami: tidak ikut sinkronisasi maupun berkas cadangan JSON, tetapi
  bisa ikut cadangan Android dan pindah HP. Yang lewat 30 hari terhapus saat aplikasi dibuka.
- Tersedia hanya di APK Android.

### F3. Bagikan tangkapan layar ke Secukupnya (Android)

- Secukupnya muncul di menu Bagikan untuk gambar. Bukti bayar atau transfer dibaca di HP, lalu lembar Catat
  terbuka dengan nominal, tanggal, dan dompet yang berhasil dikenali.
- Bukti pembayaran punya tata letak berbeda dari struk toko, jadi butuh pembaca sendiri dengan contoh asli.

**Selesai bila:** tidak ada yang tersimpan sebelum pengguna mengetuk Simpan; yang meragukan dibiarkan kosong;
kunci PIN tetap meminta PIN sebelum isi terlihat.

### F4. Pengingat mencatat harian (Android)

- Mati secara bawaan. Dinyalakan di Profil dengan jam pilihan, awalnya 20.00.
- Tidak muncul bila hari itu sudah ada catatan di HP tersebut.

**Selesai bila:** tidak meminta izin apa pun sebelum dinyalakan, teksnya tidak memuat nominal, dan
mengetuknya membuka lembar Catat.

### F5. Biaya admin transfer

- Formulir transfer punya isian opsional **Biaya admin**, dicatat sebagai pengeluaran terpisah dari dompet asal.

**Selesai bila:** dompet tujuan menerima nominal penuh, laporan hanya menghitung biayanya, dan transfer beserta
biayanya tersimpan bersamaan atau tidak sama sekali.

### F6. Beberapa transaksi dalam satu kalimat

- `kopi 20rb, parkir 2rb` menjadi dua catatan, dengan pratinjau untuk keduanya.

**Selesai bila:** `1,5jt` dan `Rp 20.000,00` tidak terpotong; bila satu bagian tidak terbaca, tidak ada yang
disimpan dan bagian itu ditunjukkan; kuota catat cepat paket gratis dihitung per transaksi.

### Urutan pengerjaan

F1, F2, F5, F6, F4, F3. F3 terakhir karena menunggu contoh tangkapan layar asli.

## 6. Setelah v0.6

| Versi       | Isi                                                                                      | Syarat                              |
| ----------- | ---------------------------------------------------------------------------------------- | ----------------------------------- |
| Play Store  | Pendaftaran, halaman toko, uji tertutup                                                  | Nama TrilinedLabs siap; auto-catat terbukti dengan notifikasi asli |
| v0.7        | Dompet bersama pasangan/keluarga                                                         | Rancangan hak akses di server       |
| Berikutnya  | Impor e-statement PDF, pecah kategori, template, kartu kredit, sisa anggaran terbawa      | Diurutkan dari permintaan pengguna  |

**Tidak dibuat untuk saat ini:** asisten obrolan AI (biaya berjalan dan data harus keluar dari perangkat),
sambungan langsung ke rekening bank, saran investasi atau pinjaman, iklan, aplikasi iPhone di App Store.

## 7. Ukuran keberhasilan

Aplikasi tidak memakai pelacak, jadi ukurannya terbatas pada yang bisa diperiksa tanpa mengintip data orang.

| Ukuran                                  | Target                               | Cara memeriksa            |
| --------------------------------------- | ------------------------------------ | ------------------------- |
| Mencatat satu transaksi                 | Paling banyak 3 ketukan dan 5 detik  | Uji di HP                 |
| JS awal per rute                        | Paling besar 100 KB gzip             | CI                        |
| Ukuran APK                              | Paling besar 10 MB                   | Berkas rilis              |
| Notifikasi asli yang dibaca benar       | Minimal 95% dari contoh, 0 salah nominal | Tes parser per sumber  |
| Penilaian Play Store                    | Minimal 4,6                          | Setelah terbit            |

## 8. Risiko

- **HP memblokir pembaca notifikasi** (terlihat di Xiaomi). Diatasi sebagian oleh peringatan di Profil dan F3.
- **Format notifikasi bank berubah.** F2 membuat yang meragukan tetap terlihat, bukan hilang.
- **Kebijakan Play Store** untuk akses notifikasi perlu diperiksa sebelum mendaftar.
- **Rute yang mendekati batas ukuran.** Grafik dan Kotak masuk harus dimuat saat dibutuhkan.

## 9. Keputusan

- **Laporan 12 bulan: gratis** (27 Des 2026).
- **Auto-catat: gratis selama masih percobaan** (27 Des 2026); diputuskan lagi setelah terbukti dengan notifikasi asli.

Masih terbuka: merek "Secukupnya" belum diperiksa di PDKI.
