import { isBaseCurrency, parseQuickEntry, t as _ } from '@tl/core';
import type { Transaction, Wallet } from '@tl/shared';
import { db, type InboxItem } from './db';
import { recentEntries } from './history';
import { addWallet } from './manage';
import { addTransaction, type TransactionDraft } from './repo';

/**
 * Kotak masuk auto-catat: notifikasi yang belum lengkap menunggu satu jawaban pengguna. Isinya tidak
 * memengaruhi saldo, laporan, maupun jatah harian sampai dicatat lewat `acceptInbox`.
 */
const KEEP_MS = 30 * 86_400_000;
const WALLETS_KEY = 'captureWallets';
const ASK_KEY = 'captureAsk';
/** Bank; sumber lain adalah e-wallet. */
const BANKS = ['BCA', 'Mandiri', 'BRI'];

/** Dompet yang namanya memuat `text`, atau sebaliknya ("BANK BRI" -> dompet "BRI"). */
export function findWallet(wallets: readonly Wallet[], text: string): Wallet | undefined {
  const s = text.toLowerCase();
  if (!s) return undefined;
  return (
    wallets.find((w) => w.name.toLowerCase().includes(s)) ??
    wallets.find((w) => s.split(/[^a-z0-9]+/).includes(w.name.toLowerCase()))
  );
}

/** Dompet yang dipilih pengguna untuk sebuah sumber, mis. { ShopeePay: <id dompet> }. */
export async function sourceWallets(): Promise<Record<string, string>> {
  return ((await db.meta.get(WALLETS_KEY))?.value as Record<string, string> | undefined) ?? {};
}

/** `walletId` null = lupakan, sehingga sumber itu ditanyakan lagi. */
export async function setSourceWallet(source: string, walletId: string | null): Promise<void> {
  const next = { ...(await sourceWallets()) };
  if (walletId) next[source] = walletId;
  else delete next[source];
  await db.meta.put({ key: WALLETS_KEY, value: next });
}

export const alwaysAsk = async (): Promise<boolean> => (await db.meta.get(ASK_KEY))?.value === true;
export const setAlwaysAsk = (on: boolean) => db.meta.put({ key: ASK_KEY, value: on });

/** Yang tidak ditanggapi 30 hari dibuang, agar teks notifikasi tidak menumpuk di perangkat. */
export const dropStale = (now = Date.now()): Promise<number> =>
  db.inbox
    .where('postedAt')
    .below(now - KEEP_MS)
    .delete();

/** Isi transaksi dari notifikasi yang sudah lengkap (dompet dan arahnya diketahui). */
export async function toDraft(row: InboxItem): Promise<TransactionDraft> {
  if (!row.kind || !row.walletId) throw new Error(_('Pilih dompet dan arahnya dulu.'));
  const base = { amount: row.amount, walletId: row.walletId, occurredAt: row.postedAt };
  if (row.kind === 'transfer') {
    return { ...base, kind: 'transfer', toWalletId: row.toWalletId, note: '(otomatis)' };
  }
  // Kategori dari pihak lawan memakai riwayat dan kamus kata kunci yang sama dengan catat cepat.
  const categories = await db.categories.filter((c) => c.deletedAt === null).toArray();
  const guess = row.counterparty
    ? parseQuickEntry(
        `${row.counterparty} ${row.amount}`,
        [],
        categories,
        row.kind,
        await recentEntries(),
      )
    : null;
  // Nama sumber hanya berguna bila dompetnya bernama lain; di dompet BCA "BCA: …" cuma mengulang.
  const wallet = await db.wallets.get(row.walletId);
  const same = wallet?.name.toLowerCase().includes(row.source.toLowerCase());
  const label = [same ? '' : row.source, row.counterparty].filter(Boolean).join(': ');
  return {
    ...base,
    kind: row.kind,
    categoryId: guess?.categoryId ?? null,
    note: `${label} (otomatis)`.trim(),
  };
}

export interface InboxAnswer {
  /** 'new' = buat dompet bernama sumbernya. */
  walletId?: string | 'new' | null;
  kind?: 'income' | 'expense' | null;
}

/**
 * Catat satu isi Kotak masuk. null bila sudah dicatat atau dibuang (ketuk dua kali, dua tab), sehingga
 * satu notifikasi tidak pernah menjadi dua transaksi.
 */
export async function acceptInbox(id: string, answer: InboxAnswer): Promise<Transaction | null> {
  return db.transaction(
    'rw',
    [db.inbox, db.wallets, db.categories, db.transactions, db.meta],
    async () => {
      const row = await db.inbox.get(id);
      if (!row) return null;
      const kind = row.kind ?? answer.kind ?? null;
      // Dompet yang dihapus atau diarsipkan sejak notifikasinya masuk harus dipilih ulang.
      const known = row.walletId ? await db.wallets.get(row.walletId) : undefined;
      let walletId = known && known.deletedAt === null && !known.archived ? known.id : null;
      if (!walletId && answer.walletId) {
        walletId =
          answer.walletId === 'new'
            ? (
                await addWallet({
                  name: row.source,
                  kind: BANKS.includes(row.source) ? 'bank' : 'ewallet',
                  openingBalance: 0,
                })
              ).id
            : answer.walletId;
        await setSourceWallet(row.source, walletId);
        const chosen = walletId;
        // Yang lain dari sumber yang sama tidak perlu ditanya hal yang sama lagi.
        await db.inbox
          .filter((r) => r.source === row.source && r.walletId === null)
          .modify({ walletId: chosen });
      }
      const tx = await addTransaction(
        await toDraft(await resolveTopUp({ ...row, kind, walletId })),
      );
      await db.inbox.delete(id);
      return tx;
    },
  );
}

/** Isi saldo yang dompetnya baru diketahui: bila lawannya dompet sendiri, itu transfer. */
async function resolveTopUp(row: InboxItem): Promise<InboxItem> {
  if (!row.topUp || !row.walletId || !row.kind || row.kind === 'transfer') return row;
  const wallets = await db.wallets
    .filter((w) => w.deletedAt === null && !w.archived && isBaseCurrency(w))
    .toArray();
  const other = findWallet(wallets, row.counterparty);
  if (!other || other.id === row.walletId) return row;
  return row.kind === 'income'
    ? { ...row, kind: 'transfer', walletId: other.id, toWalletId: row.walletId }
    : { ...row, kind: 'transfer', toWalletId: other.id };
}

export const discardInbox = (id: string): Promise<void> => db.inbox.delete(id);
