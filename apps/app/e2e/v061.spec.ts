import { expect, test, type Page } from '@playwright/test';

const shot = (page: Page, name: string) =>
  process.env.SHOT
    ? page.screenshot({ path: `${process.env.SHOT}/${name}-${test.info().project.name}.png` })
    : null;

test('catat cepat: dua catatan dalam satu kalimat, atau tidak sama sekali', async ({ page }) => {
  await page.goto('/');
  const field = page.getByPlaceholder('bensin 20rb bca').filter({ visible: true }).first();
  const rows = page.getByRole('button', { name: /Ubah transaksi:/ });

  await field.fill('kopi 20rb, parkir');
  await expect(page.getByText('"parkir" belum ada nominalnya')).toBeVisible();
  await field.press('Enter');
  await expect(page.getByRole('alert')).toContainText('Tulis nominal untuk "parkir"');
  await expect(rows).toHaveCount(0);

  await field.fill('kopi 20rb, parkir 2rb');
  await expect(page.getByRole('button', { name: /^Pengeluaran\. Ketuk/ })).toHaveCount(2);
  await shot(page, 'dua-catatan');
  await field.press('Enter');
  await expect(rows).toHaveCount(2);
  await expect(field).toHaveValue('');
});

test('transfer dengan biaya admin: dompet tujuan menerima utuh', async ({ page }) => {
  await page.goto('/'); // dompet awal dibuat di sini
  await page.getByRole('link', { name: 'Dompet' }).filter({ visible: true }).first().click();
  await expect(page.getByRole('button', { name: 'Ubah Tunai' })).toBeVisible();
  await page
    .getByRole('button', { name: /Tambah dompet/ })
    .first()
    .click();
  await page.getByLabel('Nama').fill('BCA');
  await page.getByRole('button', { name: 'Simpan' }).filter({ visible: true }).click();
  await expect(page.getByRole('heading', { name: 'Transfer antar dompet' })).toBeVisible();

  await page.goto('/');
  await (
    test.info().project.name === 'web'
      ? page.getByRole('button', { name: 'Catat transaksi' })
      : page.getByRole('navigation').getByRole('button', { name: 'Catat' })
  ).click();
  const sheet = page.getByRole('dialog');
  await sheet.getByRole('button', { name: 'Transfer', exact: true }).click();
  await sheet.getByPlaceholder('0').first().fill('100000');
  await sheet.getByLabel('Biaya admin (opsional)').fill('2500');
  await expect(sheet.getByText(/^Tunai berkurang Rp\s102\.500$/)).toBeVisible();
  await shot(page, 'biaya-admin');
  await sheet.getByRole('button', { name: 'Simpan' }).filter({ visible: true }).click();
  await expect(sheet).toBeHidden();
  await expect(
    page.getByText('Biaya admin transfer').filter({ visible: true }).first(),
  ).toBeVisible();

  await page.goto('/wallets');
  await expect(page.getByText(/^-Rp\s102\.500$/).first()).toBeVisible();
  await expect(page.getByText(/^Rp\s100\.000$/).first()).toBeVisible();
});
