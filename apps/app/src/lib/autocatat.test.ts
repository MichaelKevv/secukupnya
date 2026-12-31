import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { KNOWN_SOURCES } from '@tl/core';
import { processNotifications as process, type RawNotification } from './autocatat';
import { addWallet } from './manage';
import { db } from './db';
import { acceptInbox, discardInbox, setAlwaysAsk, setSourceWallet } from './inbox';
import { ensureSeed } from './repo';

beforeEach(async () => {
  await Promise.all([
    db.wallets.clear(),
    db.categories.clear(),
    db.transactions.clear(),
    db.meta.clear(),
    db.inbox.clear(),
  ]);
  await ensureSeed();
});

const T0 = Date.parse('2026-12-20T05:00:00Z');
/** Jam tetap: isi Kotak masuk yang lebih tua dari 30 hari dibuang. */
const processNotifications = (items: RawNotification[]) => process(items, T0);
const n = (over: Partial<RawNotification> = {}): RawNotification => ({
  packageName: 'com.bca',
  title: 'BCA mobile',
  text: 'Pembayaran berhasil Rp25.000 ke Kopi Kenangan',
  postedAt: T0,
  ...over,
});

describe('processNotifications', () => {
  it('mencatat ke dompet yang namanya memuat nama sumber, dengan kategori dari kata kunci', async () => {
    const w = await addWallet({ name: 'BCA Tabungan', kind: 'bank', openingBalance: 0 });
    const r = await processNotifications([n()]);
    expect(r).toMatchObject({ recorded: 1, ignored: 0, duplicates: 0, waiting: 0 });
    const [t] = await db.transactions.toArray();
    expect(t).toMatchObject({ kind: 'expense', amount: 25_000, walletId: w.id, occurredAt: T0 });
    expect(t!.note).toBe('Kopi Kenangan (otomatis)');
    const cat = await db.categories.get(t!.categoryId!);
    expect(cat?.name).toBe('Makan & Minum');
  });

  it('tanpa dompet yang cocok: menunggu di Kotak masuk, tidak dicatat', async () => {
    const r = await processNotifications([
      n({ packageName: 'id.dana', text: 'Pembayaran berhasil Rp10.000 ke Toko A' }),
    ]);
    expect(r.recorded).toBe(0);
    expect(r.waiting).toBe(1);
    expect((await db.inbox.toArray())[0]).toMatchObject({ source: 'DANA', walletId: null });
    expect(await db.transactions.count()).toBe(0);
  });

  it('OTP/promo/paket asing diabaikan', async () => {
    await addWallet({ name: 'BCA', kind: 'bank', openingBalance: 0 });
    const r = await processNotifications([
      n({ text: 'Kode OTP 123456 untuk transaksi Rp50.000' }),
      n({ packageName: 'com.whatsapp', text: 'Transfer masuk Rp1.000.000' }),
    ]);
    expect(r).toMatchObject({ recorded: 0, ignored: 2 });
  });

  it('dedupe: notifikasi kembar dalam 2 menit dicatat sekali, juga lintas pemanggilan', async () => {
    await addWallet({ name: 'BCA', kind: 'bank', openingBalance: 0 });
    const r1 = await processNotifications([n(), n({ postedAt: T0 + 5_000 })]);
    expect(r1).toMatchObject({ recorded: 1, duplicates: 1 });
    const r2 = await processNotifications([n({ postedAt: T0 + 60_000 })]);
    expect(r2).toMatchObject({ recorded: 0, duplicates: 1 });
    // pembelian yang sama 10 menit kemudian = transaksi baru yang sah
    const r3 = await processNotifications([n({ postedAt: T0 + 10 * 60_000 })]);
    expect(r3.recorded).toBe(1);
    expect(await db.transactions.count()).toBe(2);
  });

  it('transfer masuk dicatat sebagai pemasukan', async () => {
    await addWallet({ name: 'BCA', kind: 'bank', openingBalance: 0 });
    await processNotifications([n({ text: 'Transfer masuk Rp1.500.000 dari BUDI' })]);
    expect((await db.transactions.toArray())[0]).toMatchObject({
      kind: 'income',
      amount: 1_500_000,
    });
  });
});

describe('isi saldo dan kebiasaan pengguna', () => {
  it('isi saldo antar dompet sendiri = satu transfer, walau bank dan e-wallet sama-sama memberi tahu', async () => {
    const bri = await addWallet({ name: 'BRI', kind: 'bank', openingBalance: 0 });
    const gopay = await addWallet({ name: 'GoPay', kind: 'ewallet', openingBalance: 0 });
    const masuk = n({
      packageName: 'com.gojek.gopay',
      title: 'GoPay',
      text: 'Top up Rp50.000 dari BRI berhasil',
    });
    expect((await processNotifications([masuk])).recorded).toBe(1);
    const keluar = n({
      packageName: 'id.co.bri.brimo',
      title: 'BRImo',
      text: 'Top Up GoPay sebesar Rp50.000 berhasil',
      postedAt: T0 + 20_000,
    });
    expect(await processNotifications([keluar])).toMatchObject({ recorded: 0, duplicates: 1 });
    const all = await db.transactions.toArray();
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ kind: 'transfer', walletId: bri.id, toWalletId: gopay.id });
  });

  it('kategori yang dikoreksi pengguna dipakai untuk notifikasi berikutnya', async () => {
    await addWallet({ name: 'BCA', kind: 'bank', openingBalance: 0 });
    await processNotifications([n()]);
    const hiburan = (await db.categories.toArray()).find((c) => c.name === 'Hiburan')!;
    const [t] = await db.transactions.toArray();
    await db.transactions.update(t!.id, { categoryId: hiburan.id });
    await processNotifications([n({ postedAt: T0 + 86_400_000 })]);
    const later = await db.transactions.where('occurredAt').above(T0).first();
    expect(later?.categoryId).toBe(hiburan.id);
  });
});

describe('Catatan Finansial myBCA', () => {
  const ringkas = (over: Partial<RawNotification> = {}) =>
    n({
      packageName: 'com.bca.mybca.omni.android',
      title: 'Catatan Finansial',
      text: 'Pengeluaran sebesar IDR 25,000.00 di kategori Transfer Rekening.',
      ...over,
    });
  const topUp = (postedAt: number) =>
    n({ packageName: 'id.dana', title: 'DANA', text: 'Berhasil top up saldo Rp25.000 dari BCA.', postedAt }); // prettier-ignore

  it('dicatat sebagai pengeluaran di dompet BCA', async () => {
    const w = await addWallet({ name: 'BCA', kind: 'bank', openingBalance: 0 });
    expect((await processNotifications([ringkas()])).recorded).toBe(1);
    expect((await db.transactions.toArray())[0]).toMatchObject({
      kind: 'expense',
      amount: 25_000,
      walletId: w.id,
      note: 'Transfer Rekening (otomatis)',
    });
  });

  it('pemasukan dengan nama pengirim: tercatat, dan kategori pilihan pengguna diingat', async () => {
    const w = await addWallet({ name: 'BCA', kind: 'bank', openingBalance: 0 });
    const masuk = (postedAt: number) =>
      ringkas({
        text: 'Pemasukan sebesar IDR 25,000.00 dari **DI ****NTO di kategori Transfer Rekening.',
        postedAt,
      });
    expect(await processNotifications([masuk(T0)])).toMatchObject({ recorded: 1, waiting: 0 });
    const [first] = await db.transactions.toArray();
    expect(first).toMatchObject({
      kind: 'income',
      amount: 25_000,
      walletId: w.id,
      note: '**DI ****NTO, Transfer Rekening (otomatis)',
    });
    const usaha = (await db.categories.toArray()).find((c) => c.name === 'Usaha')!;
    await db.transactions.update(first!.id, { categoryId: usaha.id });
    await processNotifications([masuk(T0 + 3_600_000)]);
    const [next] = await db.transactions
      .where('occurredAt')
      .equals(T0 + 3_600_000)
      .toArray();
    expect(next!.categoryId).toBe(usaha.id);
  });

  it('kategori dari BCA dicocokkan ke kategori kita', async () => {
    await addWallet({ name: 'BCA', kind: 'bank', openingBalance: 0 });
    const names = new Map((await db.categories.toArray()).map((c) => [c.id, c.name]));
    const cases = [
      ['Makanan', 'Makan & Minum'],
      ['Belanja Bulanan', 'Belanja'],
      ['Transportasi', 'Transport'],
      ['Kesehatan', 'Kesehatan'],
    ];
    for (const [i, [bca, ours]] of cases.entries()) {
      const at = T0 + i * 3_600_000;
      await processNotifications([
        ringkas({ text: `Pengeluaran sebesar IDR 15,000.00 di kategori ${bca}.`, postedAt: at }),
      ]);
      const [t] = await db.transactions.where('occurredAt').equals(at).toArray();
      expect(names.get(t!.categoryId!), bca).toBe(ours);
    }
  });

  it('BCA mobile memberi tahu transaksi yang sama: sekali saja, urutan mana pun', async () => {
    await addWallet({ name: 'BCA', kind: 'bank', openingBalance: 0 });
    await processNotifications([n(), ringkas({ postedAt: T0 + 5_000 })]);
    expect(await db.transactions.count()).toBe(1);
    const besok = T0 + 86_400_000;
    await processNotifications([ringkas({ postedAt: besok }), n({ postedAt: besok + 5_000 })]);
    expect(await db.transactions.count()).toBe(2);
  });

  it('dua belanja sama besar yang masing-masing diberitahukan dua kali tetap dua', async () => {
    await addWallet({ name: 'BCA', kind: 'bank', openingBalance: 0 });
    await processNotifications([
      n(),
      ringkas({ postedAt: T0 + 1_000 }),
      n({ postedAt: T0 + 30_000, text: 'Pembayaran berhasil Rp25.000 ke Warung B' }),
      ringkas({
        postedAt: T0 + 31_000,
        text: 'Pengeluaran sebesar IDR 25,000.00 di kategori Makanan.',
      }),
    ]);
    expect(await db.transactions.count()).toBe(2);
  });

  it.each([
    ['ringkasan lebih dulu', 0, 20_000],
    ['e-wallet lebih dulu', 20_000, 0],
  ])('isi saldo e-wallet jadi satu transfer: %s', async (_, a, b) => {
    const bca = await addWallet({ name: 'BCA', kind: 'bank', openingBalance: 0 });
    const dana = await addWallet({ name: 'DANA', kind: 'ewallet', openingBalance: 0 });
    // Terpisah, seperti saat aplikasi dibuka di antara keduanya.
    const items = [ringkas({ postedAt: T0 + a }), topUp(T0 + b)];
    for (const i of items.sort((x, y) => x.postedAt - y.postedAt)) await processNotifications([i]);
    const all = await db.transactions.toArray();
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ kind: 'transfer', walletId: bca.id, toWalletId: dana.id });
  });
});

describe('antrean yang sama dibaca ulang', () => {
  const MIN = 60_000;
  const kopi = (at = 0) => n({ postedAt: T0 + at });
  const roti = (at = 0) =>
    n({ text: 'Pembayaran berhasil Rp12.000 ke Toko Roti', postedAt: T0 + at });
  const amounts = async () =>
    (await db.transactions.toArray()).map((t) => t.amount).sort((a, b) => a - b);

  it('gagal di notifikasi kedua: tidak ada yang tertulis, lalu diulang tanpa ganda', async () => {
    await addWallet({ name: 'BCA', kind: 'bank', openingBalance: 0 });
    await db.outbox.clear();
    const dana = n({
      packageName: 'id.dana',
      text: 'Pembayaran berhasil Rp10.000 ke Toko A',
      postedAt: T0 - 1_000,
    });
    const items = [dana, kopi(), roti(1_000)];
    const add = db.transactions.add.bind(db.transactions);
    let calls = 0;
    const spy = vi
      .spyOn(db.transactions, 'add')
      .mockImplementation(((tx: never) =>
        ++calls === 2 ? Promise.reject(new Error('penuh')) : add(tx)) as never);
    await expect(processNotifications(items)).rejects.toThrow('penuh');
    spy.mockRestore();
    const left = [await db.transactions.count(), await db.inbox.count(), await db.outbox.count()];
    expect(await processNotifications(items)).toMatchObject({ recorded: 2, waiting: 1 });
    expect(await amounts()).toEqual([12_000, 25_000]);
    expect(await db.inbox.count()).toBe(1);
    expect(left).toEqual([0, 0, 0]);
    expect(await db.outbox.count()).toBe(2); // tetap ikut terkirim
  });

  it('penanda gagal ditulis: transaksinya juga batal', async () => {
    await addWallet({ name: 'BCA', kind: 'bank', openingBalance: 0 });
    const spy = vi.spyOn(db.meta, 'put').mockRejectedValue(new Error('penuh'));
    await expect(processNotifications([kopi()])).rejects.toThrow('penuh');
    spy.mockRestore();
    expect(await amounts()).toEqual([]);
    await processNotifications([kopi()]);
    expect(await amounts()).toEqual([25_000]);
  });

  it('antrean gagal dihapus, lalu ada notifikasi baru lebih dari 10 menit kemudian', async () => {
    await addWallet({ name: 'BCA', kind: 'bank', openingBalance: 0 });
    await processNotifications([kopi()]);
    const later = [kopi(), roti(30 * MIN)];
    expect(await processNotifications(later)).toMatchObject({ recorded: 1, duplicates: 1 });
    expect(await processNotifications(later)).toMatchObject({ recorded: 0, duplicates: 2 });
    expect(await amounts()).toEqual([12_000, 25_000]);
  });

  it('dompetnya baru ada saat dibaca ulang: tetap satu', async () => {
    await addWallet({ name: 'DANA', kind: 'ewallet', openingBalance: 0 });
    const topUp = n({
      packageName: 'id.dana',
      title: 'DANA',
      text: 'Berhasil top up saldo Rp25.000 dari BCA.',
    });
    expect((await processNotifications([topUp])).recorded).toBe(1);
    await addWallet({ name: 'BCA', kind: 'bank', openingBalance: 0 }); // kini terbaca sebagai transfer
    expect(await processNotifications([topUp])).toMatchObject({ recorded: 0, duplicates: 1 });
    expect(await amounts()).toEqual([25_000]);
  });

  it('dua belanja sah bernominal sama tetap dua, juga setelah dibaca ulang', async () => {
    await addWallet({ name: 'BCA', kind: 'bank', openingBalance: 0 });
    const items = [kopi(), kopi(3 * MIN), kopi(30 * MIN)];
    expect((await processNotifications(items)).recorded).toBe(3);
    expect((await processNotifications(items)).duplicates).toBe(3);
    expect(await amounts()).toEqual([25_000, 25_000, 25_000]);
  });

  it('pasangan Catatan Finansial dibaca ulang: tetap satu, tidak kembali ke Kotak masuk', async () => {
    await addWallet({ name: 'BCA', kind: 'bank', openingBalance: 0 });
    const items = [
      n({ text: 'Transaksi QRIS Rp25.000 di Kopi Senja sukses' }),
      n({
        packageName: 'com.bca.mybca.omni.android',
        title: 'Catatan Finansial',
        text: 'Pengeluaran sebesar IDR 25,000.00 di kategori Makanan.',
        postedAt: T0 + 5_000,
      }),
    ];
    await processNotifications(items);
    expect(await processNotifications([...items, roti(30 * MIN)])).toMatchObject({
      recorded: 1,
      waiting: 0,
    });
    expect(await amounts()).toEqual([12_000, 25_000]);
    expect(await db.inbox.count()).toBe(0);
  });
});

describe('paritas daftar paket Kotlin/Java <-> TypeScript', () => {
  it('NotifListenerService.ALLOWED sama dengan KNOWN_SOURCES', () => {
    const java = readFileSync(
      join(
        import.meta.dirname,
        '../../android/app/src/main/java/id/trilinedlabs/keuangan/NotifListenerService.java',
      ),
      'utf8',
    );
    const block = /ALLOWED = new HashSet<>\(Arrays\.asList\(([\s\S]*?)\)\);/.exec(java)![1]!;
    const pkgs = [...block.matchAll(/"([^"]+)"/g)].map((m) => m[1]!).sort();
    expect(pkgs).toEqual(Object.keys(KNOWN_SOURCES).sort());
  });
});

describe('Kotak masuk', () => {
  const dana = (over: Partial<RawNotification> = {}) =>
    n({ packageName: 'id.dana', title: 'DANA', text: 'Pembayaran berhasil Rp10.000 ke Kopi Senja', ...over }); // prettier-ignore
  const only = async () => (await db.inbox.toArray())[0]!;

  it('dicatat sekali walau diketuk dua kali, dan pilihannya diingat', async () => {
    const w = await addWallet({ name: 'Dompet HP', kind: 'ewallet', openingBalance: 0 });
    await processNotifications([dana(), dana({ text: 'Pembayaran berhasil Rp7.000 ke Toko B' })]);
    expect(await db.inbox.count()).toBe(2);
    const { id } = (await db.inbox.toArray()).find((r) => r.amount === 10_000)!;
    const got = await Promise.all([
      acceptInbox(id, { walletId: w.id }),
      acceptInbox(id, { walletId: w.id }),
    ]);
    expect(got.filter(Boolean)).toHaveLength(1);
    expect((await db.transactions.toArray())[0]).toMatchObject({
      kind: 'expense',
      amount: 10_000,
      walletId: w.id,
      occurredAt: T0,
      note: 'DANA: Kopi Senja (otomatis)',
    });
    // Yang masih menunggu dari sumber sama sudah tahu dompetnya; yang berikutnya langsung dicatat.
    expect((await only()).walletId).toBe(w.id);
    const next = await processNotifications([dana({ postedAt: T0 + 600_000 })]);
    expect(next.recorded).toBe(1);
    await setSourceWallet('DANA', null);
    const again = await processNotifications([dana({ postedAt: T0 + 1_200_000 })]);
    expect(again).toMatchObject({ recorded: 0, waiting: 1 });
  });

  it('arah tidak jelas: ditanyakan; tanpa jawaban ditolak dan tetap menunggu', async () => {
    await addWallet({ name: 'BCA', kind: 'bank', openingBalance: 0 });
    await processNotifications([n({ text: 'Transaksi QRIS Rp25.000 di Kopi Senja sukses' })]);
    const row = await only();
    expect(row.kind).toBeNull();
    await expect(acceptInbox(row.id, {})).rejects.toThrow('arahnya');
    expect(await db.inbox.count()).toBe(1);
    expect(await acceptInbox(row.id, { kind: 'income' })).toMatchObject({ kind: 'income' });
    expect(await db.inbox.count()).toBe(0);
  });

  it('dompet baru dibuat bersama transaksinya', async () => {
    await processNotifications([dana()]);
    const tx = await acceptInbox((await only()).id, { walletId: 'new' });
    expect(await db.wallets.get(tx!.walletId)).toMatchObject({ name: 'DANA', kind: 'ewallet' });
  });

  it('batas dompet gratis: pesan jelas, tidak ada yang tersimpan setengah', async () => {
    await addWallet({ name: 'Satu', kind: 'cash', openingBalance: 0 });
    await addWallet({ name: 'Dua', kind: 'cash', openingBalance: 0 });
    await processNotifications([dana()]);
    await expect(acceptInbox((await only()).id, { walletId: 'new' })).rejects.toThrow('gratis');
    expect(await db.inbox.count()).toBe(1);
    expect(await db.transactions.count()).toBe(0);
  });

  it('selalu tanya dulu: yang jelas pun menunggu, kembarannya tidak menggandakan', async () => {
    await addWallet({ name: 'DANA', kind: 'ewallet', openingBalance: 0 });
    await setAlwaysAsk(true);
    const r = await processNotifications([dana(), dana({ postedAt: T0 + 5_000 })]);
    expect(r).toMatchObject({ recorded: 0, waiting: 1, duplicates: 1 });
    await discardInbox((await only()).id);
    // Dibuang = tetap dianggap sudah dilihat.
    expect((await processNotifications([dana({ postedAt: T0 + 9_000 })])).waiting).toBe(0);
    expect(await db.transactions.count()).toBe(0);
  });

  it('isi saldo yang dompetnya baru dipilih = transfer', async () => {
    const bca = await addWallet({ name: 'BCA', kind: 'bank', openingBalance: 0 });
    const w = await addWallet({ name: 'Dompet HP', kind: 'ewallet', openingBalance: 0 });
    await processNotifications([dana({ text: 'Berhasil top up saldo Rp25.000 dari BCA.' })]);
    const tx = await acceptInbox((await only()).id, { walletId: w.id });
    expect(tx).toMatchObject({ kind: 'transfer', walletId: bca.id, toWalletId: w.id });
  });

  it('ringkasan myBCA menjawab arah yang belum jelas: satu transaksi, tidak ditanyakan lagi', async () => {
    await addWallet({ name: 'BCA', kind: 'bank', openingBalance: 0 });
    await processNotifications([
      n({ text: 'Transaksi QRIS Rp25.000 di Kopi Senja sukses' }),
      n({
        packageName: 'com.bca.mybca.omni.android',
        title: 'Catatan Finansial',
        text: 'Pengeluaran sebesar IDR 25,000.00 di kategori Makanan.',
        postedAt: T0 + 5_000,
      }),
    ]);
    expect(await db.inbox.count()).toBe(0);
    expect(await db.transactions.count()).toBe(1);
  });

  it('dompetnya dihapus sejak notifikasi masuk: harus dipilih ulang', async () => {
    const w = await addWallet({ name: 'DANA', kind: 'ewallet', openingBalance: 0 });
    await setAlwaysAsk(true);
    await processNotifications([dana()]);
    await db.wallets.update(w.id, { deletedAt: 1 });
    await expect(acceptInbox((await only()).id, {})).rejects.toThrow('dompet');
  });

  it('tidak ikut sync, dan dibuang setelah 30 hari', async () => {
    await db.outbox.clear();
    await processNotifications([dana()]);
    expect(await db.outbox.count()).toBe(0);
    await process([], T0 + 31 * 86_400_000);
    expect(await db.inbox.count()).toBe(0);
  });

  it('dompet mata uang asing tidak pernah dipakai untuk nominal Rupiah', async () => {
    await addWallet({ name: 'BCA Dollar', kind: 'bank', openingBalance: 0, currency: 'USD' });
    expect(await processNotifications([n()])).toMatchObject({ recorded: 0, waiting: 1 });
  });
});
