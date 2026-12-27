import type { Recurring } from '@tl/shared';
import { describe, expect, it } from 'vitest';
import { allowanceAhead, billReminders, dailyReminders, isNewerVersion } from './glance';
import { occurrenceId } from './recurring';

const now = Date.parse('2026-12-18T10:00:00+07:00');
const bill = (over: Partial<Recurring>): Recurring => ({
  id: '018f0000-0000-7000-8000-000000000001',
  name: 'Listrik',
  kind: 'expense',
  amount: 245_000,
  walletId: 'w',
  toWalletId: null,
  categoryId: null,
  note: '',
  freq: 'monthly',
  dayOfMonth: 20,
  everyMonths: 1,
  startMonth: '2026-12',
  everyWeeks: 1,
  startDate: null,
  autoPost: false,
  archived: false,
  updatedAt: 1,
  deletedAt: null,
  ...over,
});
const remind = (items: Recurring[], txs: { id: string; deletedAt: number | null }[] = []) =>
  billReminders(items, txs, () => 'IDR', now);
const wib = (ms: number) => new Date(ms + 7 * 3_600_000).toISOString().slice(0, 16);

describe('billReminders', () => {
  it('sehari sebelum dan pada harinya, jam 9 WIB, untuk bulan-bulan berikutnya juga', () => {
    const r = remind([bill({})]);
    expect(r.map((x) => wib(x.at))).toEqual([
      '2026-12-19T09:00',
      '2026-12-20T09:00',
      '2027-01-19T09:00',
      '2027-01-20T09:00',
      '2027-02-19T09:00',
      '2027-02-20T09:00',
    ]);
    expect(r[0]).toMatchObject({ title: 'Tagihan jatuh tempo besok', body: 'Listrik Rp 245.000' });
    expect(new Set(r.map((x) => x.id)).size).toBe(6);
    expect(r.every((x) => x.id < 2 ** 31)).toBe(true);
  });
  it('yang sudah dibayar, otomatis, pemasukan, dan waktunya sudah lewat tidak diingatkan', () => {
    const b = bill({ dayOfMonth: 18 });
    // Hari ini jam 9 sudah lewat (sekarang jam 10).
    expect(wib(remind([b])[0]!.at)).toBe('2027-01-17T09:00');
    const paid = { id: occurrenceId(b.id, '2027-01'), deletedAt: null };
    expect(wib(remind([b], [paid])[0]!.at)).toBe('2027-02-17T09:00');
    expect(remind([bill({ autoPost: true }), bill({ kind: 'income' })])).toEqual([]);
  });
  it('beberapa tagihan pada hari yang sama jadi satu pemberitahuan', () => {
    const r = remind([
      bill({}),
      bill({ id: '018f0000-0000-7000-8000-000000000002', name: 'Air', amount: 90_000 }),
    ]);
    expect(r[0]!.body).toBe('Listrik Rp 245.000, Air Rp 90.000');
    expect(r).toHaveLength(6);
  });
});

it('allowanceAhead: jatah hari-hari berikutnya bila tidak belanja lagi', () => {
  const d = {
    allowance: 100,
    spentToday: 25,
    left: 75,
    tomorrow: 150,
    remaining: 300,
    reserved: 0,
    spent: 0,
    daysLeft: 3,
  };
  expect(allowanceAhead(d, now)).toEqual([
    { day: '2026-12-18', left: 75 },
    { day: '2026-12-19', left: 150 },
    { day: '2026-12-20', left: 300 },
  ]);
  expect(allowanceAhead({ ...d, remaining: -5 }, now)[1]!.left).toBe(0);
});

it('isNewerVersion', () => {
  expect(isNewerVersion('v0.10.0', '0.9.9')).toBe(true);
  expect(isNewerVersion('v0.4.1', '0.4.1')).toBe(false);
  expect(isNewerVersion('v0.4.0', '0.4.1')).toBe(false);
  expect(isNewerVersion('v0.5.0', '0.0.0-dev')).toBe(false);
  expect(isNewerVersion('beta', '0.4.1')).toBe(false);
});

describe('dailyReminders', () => {
  const at = (iso: string) => ({ occurredAt: Date.parse(iso), deletedAt: null });
  const plan = (txs: Parameters<typeof dailyReminders>[1], offset = 420, time = '20:00') =>
    dailyReminders(time, txs, now, offset);

  it('14 hari ke depan pada jam pilihan, tanpa nominal, id beda dari tagihan', () => {
    const all = plan([]);
    expect(all).toHaveLength(14);
    expect(wib(all[0]!.at)).toBe('2026-12-18T20:00');
    expect(all[0]!.id).toBe(202612182);
    expect(all.every((r) => r.daily && !/\d/.test(r.title + r.body))).toBe(true);
  });

  it('hari yang sudah ada catatannya dilewati; catatan terhapus tidak dihitung', () => {
    expect(wib(plan([at('2026-12-18T07:00:00+07:00')])[0]!.at)).toBe('2026-12-19T20:00');
    expect(plan([{ ...at('2026-12-18T07:00:00+07:00'), deletedAt: 1 }])).toHaveLength(14);
    expect(plan([at('2026-12-17T23:59:00+07:00')])).toHaveLength(14);
  });

  it('jam yang sudah lewat hari ini mulai besok; jam mengikuti zona waktu HP', () => {
    expect(wib(plan([], 420, '09:30')[0]!.at)).toBe('2026-12-19T09:30');
    expect(wib(plan([], 480)[0]!.at)).toBe('2026-12-18T19:00'); // 20.00 WITA
  });

  it('jam rusak = tidak ada pengingat', () => expect(plan([], 420, '25:00')).toEqual([]));
});
