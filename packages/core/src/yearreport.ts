import type { Transaction } from '@tl/shared';
import { monthSummary } from './balance';
import { isBaseCurrency } from './money';
import { periodOf } from './period';
import { categoryBreakdown, shiftMonth } from './report';

type Tx = Pick<Transaction, 'kind' | 'amount' | 'categoryId' | 'deletedAt' | 'occurredAt'> & {
  currency?: string;
};
type Kind = 'income' | 'expense';

export interface ReportMonth {
  month: string;
  income: number;
  expense: number;
  /** `none` = sebelum catatan pertama atau di masa depan; bukan bulan tanpa pengeluaran. */
  state: 'none' | 'done' | 'running';
}

/** 12 periode yang berakhir di `endMonth`, terlama dulu. Angkanya sama dengan laporan bulanan. */
export function yearReport(
  txs: readonly Tx[],
  endMonth: string,
  nowMs: number,
  startDay = 1,
): ReportMonth[] {
  let firstMs = Infinity;
  for (const t of txs) {
    if (t.deletedAt === null && t.kind !== 'transfer' && isBaseCurrency(t)) {
      firstMs = Math.min(firstMs, t.occurredAt);
    }
  }
  const first = firstMs === Infinity ? null : periodOf(firstMs, startDay);
  const current = periodOf(nowMs, startDay);
  return Array.from({ length: 12 }, (_, i) => {
    const month = shiftMonth(endMonth, i - 11);
    const { income, expense } = monthSummary(txs, month, startDay);
    const none = first === null || month < first || month > current;
    return {
      month,
      income,
      expense,
      state: none ? 'none' : month === current ? 'running' : 'done',
    };
  });
}

/** Rata-rata bulan yang sudah selesai; null bila kurang dari dua, karena belum berarti apa-apa. */
export function monthlyAverage(months: readonly ReportMonth[], kind: Kind): number | null {
  const done = months.filter((m) => m.state === 'done');
  if (done.length < 2) return null;
  return Math.round(done.reduce((sum, m) => sum + m[kind], 0) / done.length);
}

export interface CategoryChange {
  categoryId: string | null;
  total: number;
  /** Rata-rata kategori ini di bulan selesai LAIN dalam rentang yang sama. */
  usual: number;
  diff: number;
}

/**
 * Kategori yang paling berbeda dari biasanya pada `month`, terbesar dulu. Bulan berjalan hanya
 * melaporkan yang sudah melampaui biasanya: sisanya terlihat "hemat" cuma karena bulannya belum habis.
 */
export function categoryChanges(
  txs: readonly Tx[],
  months: readonly ReportMonth[],
  month: string,
  kind: Kind,
  startDay = 1,
  up: (id: string | null) => string | null = (id) => id,
  limit = 3,
): CategoryChange[] {
  const others = months.filter((m) => m.state === 'done' && m.month !== month);
  if (others.length === 0) return [];
  const totals = (m: string) => {
    const sums = new Map<string | null, number>();
    for (const r of categoryBreakdown(txs, m, kind, startDay)) {
      const id = up(r.categoryId);
      sums.set(id, (sums.get(id) ?? 0) + r.total);
    }
    return sums;
  };
  const now = totals(month);
  const past = new Map<string | null, number>();
  for (const m of others) {
    for (const [id, v] of totals(m.month)) past.set(id, (past.get(id) ?? 0) + v);
  }
  const running = months.find((m) => m.month === month)?.state === 'running';
  return [...new Set([...now.keys(), ...past.keys()])]
    .map((categoryId) => {
      const total = now.get(categoryId) ?? 0;
      const usual = Math.round((past.get(categoryId) ?? 0) / others.length);
      return { categoryId, total, usual, diff: total - usual };
    })
    .filter((c) => (running ? c.diff > 0 : c.diff !== 0))
    .sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff))
    .slice(0, limit);
}

/** Angka sumbu yang bulat (kelipatan 1, 2, atau 5), dari 0 sampai menutupi `max`; paling banyak 5. */
export function axisTicks(max: number): number[] {
  if (!(max > 0)) return [0];
  const power = 10 ** Math.floor(Math.log10(max / 4));
  const step = Math.max(1, [1, 2, 5, 10].find((n) => n * power * 4 >= max)! * power);
  return Array.from({ length: Math.ceil(max / step) + 1 }, (_, i) => i * step);
}
