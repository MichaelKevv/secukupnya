import { isBaseCurrency, readNotification, type NotificationInput } from '@tl/core';
import { db, type InboxItem } from './db';
import { alwaysAsk, dropStale, findWallet, sourceWallets, toDraft } from './inbox';
import { addTransaction, updateTransaction } from './repo';

/** Notifikasi mentah dari antrean native. Diproses di perangkat; tidak ada yang dikirim ke server. */
export interface RawNotification extends NotificationInput {
  postedAt: number;
}

export interface AutoRecordResult {
  recorded: number;
  /** Bukan transaksi (OTP/promo/saldo) atau arahnya tidak jelas. */
  ignored: number;
  /** Notifikasi kembar dalam jendela dedupe. */
  duplicates: number;
  /** Masuk Kotak masuk: dompet atau arahnya belum diketahui, atau pengguna minta selalu ditanya. */
  waiting: number;
}

const SEEN_KEY = 'notifSeen';
/** Notifikasi yang sama (sumber, arah, nominal, pihak lawan) dalam 2 menit dianggap satu. */
const DEDUPE_MS = 2 * 60_000;

/** `ref` = transaksi atau isi Kotak masuk hasil notifikasi itu, bila pasangannya nanti lebih lengkap. */
type Seen = { key: string; at: number; ref?: string }[];

/**
 * Mencatat transaksi dari notifikasi bank/e-wallet. Dompet dicari dari pilihan pengguna sebelumnya
 * untuk sumber itu, lalu lewat NAMA ("BCA Tabungan" cocok untuk BCA). Tidak ada yang ditebak: yang
 * dompet atau arahnya belum jelas menunggu di Kotak masuk.
 *
 * Transaksi, isi Kotak masuk, dan penandanya ditulis bersama atau tidak sama sekali: antrean yang belum
 * sempat dihapus dibaca lagi, dan yang sudah tercatat harus dikenali.
 */
export async function processNotifications(
  items: readonly RawNotification[],
  now = Date.now(),
): Promise<AutoRecordResult> {
  const result = await db.transaction(
    'rw',
    [db.inbox, db.wallets, db.categories, db.transactions, db.meta],
    async () => record(items), // harus `async`: tanpanya Dexie menutup transaksi di `await` pertama
  );
  await dropStale(now);
  return result;
}

/** Berjalan di dalam transaksi Dexie: jangan menunggu apa pun selain Dexie (import(), fetch). */
async function record(items: readonly RawNotification[]): Promise<AutoRecordResult> {
  const result: AutoRecordResult = { recorded: 0, ignored: 0, duplicates: 0, waiting: 0 };
  // Nominal notifikasi selalu Rupiah, jadi dompet mata uang asing tidak pernah cocok.
  const wallets = await db.wallets
    .filter((w) => w.deletedAt === null && !w.archived && isBaseCurrency(w))
    .toArray();
  const chosen = await sourceWallets();
  const ask = await alwaysAsk();
  const seenRow = await db.meta.get(SEEN_KEY);
  let seen: Seen = Array.isArray(seenRow?.value) ? (seenRow!.value as Seen) : [];
  // Dihitung dari yang TERTUA: penanda notifikasi yang masih ada di antrean tidak boleh dibuang.
  const horizon = Math.min(...items.map((i) => i.postedAt)) - DEDUPE_MS * 5;
  if (items.length > 0) seen = seen.filter((s) => s.at >= horizon);
  const named = (text: string) => findWallet(wallets, text);

  for (const item of [...items].sort((a, b) => a.postedAt - b.postedAt)) {
    const parsed = readNotification(item);
    if (!parsed) {
      result.ignored++;
      continue;
    }
    // Notifikasi yang persis sama dibaca ulang dari antrean. `key` di bawah tidak cukup: isinya bisa
    // berubah bila dompet ditambah atau diganti nama di antaranya.
    const raw = `raw|${item.packageName}|${item.postedAt}|${parsed.fingerprint}`;
    if (seen.some((s) => s.key === raw)) {
      result.duplicates++;
      continue;
    }
    seen.push({ key: raw, at: item.postedAt });
    const wallet = wallets.find((w) => w.id === chosen[parsed.source]) ?? named(parsed.source);
    // Isi saldo antar dompet sendiri = transfer. Bank dan e-wallet sama-sama memberi tahu, jadi
    // kuncinya memakai pasangan dompet agar tercatat sekali.
    const other = parsed.topUp ? named(parsed.counterparty) : undefined;
    const transfer =
      wallet && other && other !== wallet
        ? parsed.kind === 'income'
          ? { from: other.id, to: wallet.id }
          : { from: wallet.id, to: other.id }
        : null;
    const near = (k: string) =>
      seen.find((s) => s.key === k && Math.abs(item.postedAt - s.at) <= DEDUPE_MS);
    const key = transfer
      ? `transfer|${transfer.from}|${transfer.to}|${parsed.amount}`
      : parsed.fingerprint;
    if (near(key)) {
      result.duplicates++;
      continue;
    }
    const row: InboxItem = {
      id: `${item.packageName}|${item.postedAt}|${key}`,
      source: parsed.source,
      text: `${item.title}. ${item.text}`.replace(/\s+/g, ' ').trim().slice(0, 300),
      amount: parsed.amount,
      counterparty: parsed.counterparty,
      topUp: parsed.topUp,
      kind: transfer ? 'transfer' : parsed.kind,
      walletId: transfer?.from ?? wallet?.id ?? null,
      toWalletId: transfer?.to ?? null,
      postedAt: item.postedAt,
    };
    // Ringkasan dan pemberitahuan rincinya berbicara tentang uang yang sama: dompet, arah, dan nominal
    // sama. Dipasangkan satu lawan satu, supaya dua belanja yang kebetulan sama besar tetap dua.
    const sides = transfer
      ? [`${transfer.from}|expense`, `${transfer.to}|income`]
      : !wallet
        ? []
        : parsed.kind
          ? [`${wallet.id}|${parsed.kind}`]
          : [`${wallet.id}|expense`, `${wallet.id}|income`];
    const mark = (summary: boolean, side: string) =>
      `${summary ? 'summary' : 'detail'}|${side}|${parsed.amount}`;
    const twin = sides.map((side) => near(mark(!parsed.summary, side))).find(Boolean);
    if (twin) {
      const waiting = twin.ref ? await db.inbox.get(twin.ref) : undefined;
      if (waiting?.kind === null && row.kind) {
        // Pasangannya menunggu karena arahnya tidak jelas, dan notifikasi ini menjawabnya.
        await db.inbox.delete(waiting.id);
        seen = seen.filter((s) => s.ref !== twin.ref);
      } else {
        seen = seen.filter((s) => s !== twin);
        seen.push({ key, at: item.postedAt });
        if (transfer && waiting) await db.inbox.put({ ...row, id: waiting.id });
        const tx = transfer && twin.ref ? await db.transactions.get(twin.ref) : undefined;
        if (tx?.deletedAt === null && tx.kind !== 'transfer') {
          await updateTransaction(tx.id, await toDraft(row));
        }
        result.duplicates++;
        continue;
      }
    }
    let ref = row.id;
    if (ask || !row.walletId || !row.kind) {
      await db.inbox.put(row);
      result.waiting++;
    } else {
      ref = (await addTransaction(await toDraft(row))).id;
      result.recorded++;
    }
    seen.push({ key, at: item.postedAt, ref });
    for (const side of sides)
      seen.push({ key: mark(parsed.summary, side), at: item.postedAt, ref });
  }
  await db.meta.put({ key: SEEN_KEY, value: seen });
  return result;
}
