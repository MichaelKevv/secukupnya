import { describe, expect, it } from 'vitest';
import { monthSummary } from './balance';
import { axisTicks, categoryChanges, monthlyAverage, yearReport } from './yearreport';

const tx = (day: string, amount: number, over: Record<string, unknown> = {}) => ({
  kind: 'expense' as 'expense' | 'income' | 'transfer',
  amount,
  categoryId: 'makan' as string | null,
  deletedAt: null as number | null,
  occurredAt: Date.parse(`${day}T05:00:00Z`),
  currency: 'IDR',
  ...over,
});
const NOW = Date.parse('2026-12-27T05:00:00Z');

describe('yearReport', () => {
  const txs = [
    tx('2026-09-10', 100),
    tx('2026-11-10', 300),
    tx('2026-12-05', 50),
    tx('2026-11-12', 1_000, { kind: 'income' }),
    tx('2026-08-01', 999, { kind: 'transfer' }),
    tx('2026-08-01', 999, { currency: 'USD' }),
    tx('2026-08-01', 999, { deletedAt: 1 }),
  ];
  const months = yearReport(txs, '2026-12', NOW);

  it('12 bulan, terlama dulu; sebelum catatan pertama bukan bulan nol', () => {
    expect(months.map((m) => m.month)).toEqual([
      '2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06',
      '2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12',
    ]); // prettier-ignore
    expect(months.map((m) => m.state).join()).toBe(
      'none,none,none,none,none,none,none,none,done,done,done,running',
    );
  });
  it('angkanya sama dengan laporan bulanan, juga dengan tanggal gajian', () => {
    for (const day of [1, 25]) {
      for (const m of yearReport(txs, '2026-12', NOW, day)) {
        expect(m).toMatchObject({
          income: monthSummary(txs, m.month, day).income,
          expense: monthSummary(txs, m.month, day).expense,
        });
      }
    }
  });
  it('rata-rata: bulan tanpa belanja dihitung, bulan berjalan tidak', () => {
    expect(monthlyAverage(months, 'expense')).toBe(Math.round((100 + 0 + 300) / 3));
  });
  it('kurang dari dua bulan selesai: belum ada rata-rata', () => {
    expect(monthlyAverage(yearReport([tx('2026-11-10', 5)], '2026-12', NOW), 'expense')).toBeNull();
    expect(monthlyAverage(yearReport([], '2026-12', NOW), 'expense')).toBeNull();
  });
  it('setelah tanggal gajian, periode berjalan sudah berlabel bulan berikutnya', () => {
    const last = yearReport(txs, '2027-01', NOW, 25).at(-1);
    expect(last).toMatchObject({ month: '2027-01', state: 'running' });
  });
});

describe('categoryChanges', () => {
  const txs = [
    tx('2026-09-10', 100),
    tx('2026-10-10', 300),
    tx('2026-10-10', 40, { categoryId: 'kopi' }),
    tx('2026-11-10', 100),
    tx('2026-11-10', 900, { categoryId: 'hadiah' }),
    tx('2026-12-10', 500),
  ];
  const months = yearReport(txs, '2026-12', NOW);
  const up = (id: string | null) => (id === 'kopi' ? 'makan' : id);

  it('dibanding rata-rata bulan selesai lain, subkategori ikut induknya', () => {
    expect(categoryChanges(txs, months, '2026-11', 'expense', 1, up)).toEqual([
      { categoryId: 'hadiah', total: 900, usual: 0, diff: 900 },
      { categoryId: 'makan', total: 100, usual: 220, diff: -120 },
    ]);
  });
  it('bulan berjalan hanya menyebut yang sudah melampaui biasanya', () => {
    const r = categoryChanges(txs, months, '2026-12', 'expense', 1, up);
    expect(r.map((c) => c.categoryId)).toEqual(['makan']);
  });
  it('tanpa bulan pembanding: kosong', () => {
    const one = [tx('2026-11-10', 5)];
    expect(categoryChanges(one, yearReport(one, '2026-12', NOW), '2026-11', 'expense')).toEqual([]);
  });
});

it('axisTicks: bulat, menutupi nilai terbesar, paling banyak 5 garis', () => {
  expect(axisTicks(5_240_000)).toEqual([0, 2e6, 4e6, 6e6]);
  expect(axisTicks(0)).toEqual([0]);
  for (const max of [1, 3, 7, 99, 1234, 87_500, 11e6, 999_999_999]) {
    const t = axisTicks(max);
    expect(t.at(-1)).toBeGreaterThanOrEqual(max);
    expect(t.length).toBeLessThanOrEqual(5);
    expect(t.every(Number.isInteger)).toBe(true);
  }
});
