import { expect, test, type Page } from '@playwright/test';

/** Tulis baris langsung ke IndexedDB, seperti yang dilakukan auto-catat dan catatan berbulan-bulan. */
async function seed(page: Page, table: string, rows: Record<string, unknown>[]) {
  await page.evaluate(
    ([name, list]) =>
      new Promise<void>((done, fail) => {
        const open = indexedDB.open('keuangan');
        open.onerror = () => fail(open.error);
        open.onsuccess = () => {
          const read = open.result.transaction(['wallets', 'categories']);
          const wallet = read.objectStore('wallets').getAll();
          const cats = read.objectStore('categories').getAll();
          read.oncomplete = () => {
            const tx = open.result.transaction(name, 'readwrite');
            for (const row of list) {
              const cat = cats.result.find((c) => c.name === row.cat && c.kind === row.kind);
              delete row.cat;
              tx.objectStore(name).put({
                ...row,
                ...(name === 'transactions' && {
                  walletId: wallet.result[0].id,
                  categoryId: cat?.id ?? null,
                }),
              });
            }
            tx.oncomplete = () => (open.result.close(), done());
          };
        };
      }),
    [table, rows] as const,
  );
}

const shot = (page: Page, name: string) =>
  process.env.SHOT
    ? page.screenshot({
        path: `${process.env.SHOT}/${name}-${test.info().project.name}.png`,
        fullPage: true,
      })
    : null;

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  // Tunggu dompet awal tertulis. `databases()` dulu: `open()` sebelum aplikasi membuat basisnya akan
  // menghasilkan basis kosong yang merusak aplikasi.
  const wallets = () =>
    page.evaluate(async () => {
      if (!(await indexedDB.databases()).some((d) => d.name === 'keuangan')) return 0;
      return new Promise<number>((done) => {
        const open = indexedDB.open('keuangan');
        open.onsuccess = () => {
          const db = open.result;
          const q = db.transaction('wallets').objectStore('wallets').count();
          q.onsuccess = () => (db.close(), done(q.result));
        };
      });
    });
  await expect.poll(wallets).toBe(1);
});

test('laporan 12 bulan: rata-rata, bulan boros, dan transaksinya', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-27T05:00:00Z'));
  const rows = [];
  for (let m = 1; m <= 12; m++) {
    const at = Date.UTC(2026, m - 1, 10, 5);
    const add = (id: string, kind: string, amount: number, cat: string) =>
      rows.push({
        id: `t-${m}-${id}`,
        kind,
        amount,
        cat,
        currency: 'IDR',
        toWalletId: null,
        note: id,
        occurredAt: at,
        updatedAt: at,
        deletedAt: null,
      });
    add('gaji', 'income', 5_500_000, 'Gaji');
    add('makan', 'expense', 1_500_000 + m * 10_000, 'Makan & Minum');
    add('belanja', 'expense', m === 3 ? 3_000_000 : 1_000_000, 'Belanja');
  }
  await seed(page, 'transactions', rows);
  await page.goto('/reports');
  await page.getByRole('button', { name: '12 bulan', exact: true }).click();
  // Jan..Nov: 11 × 2,5 jt + 660 rb + 2 jt = 30.160.000 / 11; Desember masih berjalan, tidak dihitung.
  const average = page.getByRole('region', { name: 'Rata-rata per bulan' });
  await expect(average).toContainText('Rp 2.741.818');
  await expect(average).toContainText('Dari 11 bulan');
  await page.getByRole('button', { name: /^Maret 2026/ }).click();
  const detail = page.getByRole('region', { name: 'Maret 2026' });
  await expect(detail).toContainText('65% di atas rata-rata');
  await expect(detail.getByRole('listitem').first()).toContainText('+Rp 2.000.000');
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
  ).toBeLessThanOrEqual(0);
  await shot(page, 'laporan');
  await detail.getByRole('link', { name: 'Lihat transaksinya' }).click();
  await expect(page.getByRole('heading', { name: 'Riwayat', level: 1 })).toBeAttached();
  // Pemilih bulan ada dua (HP dan web); hanya satu yang tampil.
  await expect(page.getByText('Maret 2026', { exact: true }).filter({ visible: true })).toHaveCount(
    1,
  );
  await expect(page.getByText('belanja').first()).toBeAttached();
});

test('Kotak masuk: tidak memengaruhi saldo sampai dijawab', async ({ page }) => {
  const item = (id: string, over: object) => ({
    id,
    source: 'ShopeePay',
    text: 'ShopeePay. Pembayaran Rp38.500 ke Kopi Senja berhasil',
    amount: 38_500,
    counterparty: 'Kopi Senja',
    topUp: false,
    kind: 'expense',
    walletId: null,
    toWalletId: null,
    postedAt: Date.now() - 60_000,
    ...over,
  });
  await seed(page, 'inbox', [
    item('a', {}),
    item('b', {
      source: 'BCA',
      text: 'BCA. Transaksi QRIS Rp250.000 di Toko Buku sukses',
      amount: 250_000,
      counterparty: 'Toko Buku',
      kind: null,
      postedAt: Date.now() - 120_000,
    }),
  ]);
  await page.reload();
  await expect(page.getByText('Belum ada catatan hari ini')).toBeVisible();
  await shot(page, 'hari-ini');
  await page.getByRole('link', { name: /Notifikasi menunggu diperiksa/ }).click();

  const shopee = page.getByRole('article', { name: /ShopeePay/ });
  await expect(shopee.getByRole('button', { name: 'Catat' })).toBeDisabled();
  await shopee.getByRole('button', { name: 'Tunai' }).click();
  await shot(page, 'kotak');
  await shopee.getByRole('button', { name: 'Catat' }).click();
  await expect(shopee).toBeHidden();
  const auto = page.getByRole('region', { name: 'Sudah dicatat otomatis' });
  await expect(auto).toContainText('Rp 38.500');
  await expect(auto).toContainText('Makan & Minum');

  await page.getByRole('article', { name: /BCA/ }).getByRole('button', { name: 'Buang' }).click();
  await expect(page.getByText('Tidak ada yang menunggu')).toBeVisible();
  await expect(auto).not.toContainText('250.000');
});
