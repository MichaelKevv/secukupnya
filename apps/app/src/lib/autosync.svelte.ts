import { t as _ } from '@tl/core';
import { liveQuery } from 'dexie';
import { account } from './account.svelte';
import { API_URL, clearSession, endSession, loadSession, logout, type Session } from './auth';
import { fetchBilling, paymentCleared, paymentPending } from './billing';
import { db } from './db';
import {
  initNativeStorage,
  isNative,
  listenForLogin,
  runAutoCapture,
  withCapturePaused,
  type CaptureQueue,
} from './native';
import { savePlan } from './plan';
import { settings } from './settings.svelte';

/**
 * Sinkronisasi otomatis: saat aplikasi dibuka atau kembali ke depan, sesaat setelah ada perubahan,
 * saat internet kembali, dan tiap menit selama layar terlihat. Tanpa login tidak melakukan apa pun.
 * Kode sync (dengan skema Zod) baru dimuat saat benar-benar dipakai.
 */
const AFTER_CHANGE_MS = 1500;
const POLL_MS = 60_000;
const TIMEOUT_MS = 30_000;
/** Setelah kembali dari halaman pembayaran: konfirmasi Midtrans bisa datang beberapa saat kemudian. */
const PAY_CHECKS_MS = [0, 5_000, 15_000, 45_000];

/** Ada selama pengguna belum keluar sendiri: sesi yang hilang berarti kedaluwarsa, bukan keluar. */
const SIGNED_IN_KEY = 'signed_in';
const remember = (value: boolean) => {
  if (value) localStorage.setItem(SIGNED_IN_KEY, '1');
  else localStorage.removeItem(SIGNED_IN_KEY);
};

let pending = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
let running: Promise<boolean> | null = null;
/** Data sedang dihapus: sync baru tidak boleh dimulai. */
let frozen = false;
let started: Promise<void> | undefined;
let payTimers: ReturnType<typeof setTimeout>[] = [];

/** Aman dipanggil berulang; pemanggil berikutnya menunggu pembacaan sesi yang sama. */
export const startSync = (): Promise<void> => (started ??= start());

async function start(): Promise<void> {
  await initNativeStorage(); // Android: token ada di Keystore
  account.session = await loadSession();
  if (!account.session && localStorage.getItem(SIGNED_IN_KEY)) account.problem = 'expired';
  // Dipasang untuk seluruh aplikasi: kembali dari browser bisa memulai ulang aplikasi di Hari ini.
  if (isNative()) {
    void listenForLogin((r) => {
      if (r.status === 'ok') signedIn(r.session);
      else account.loginMessage = r.status === 'cancelled' ? _('Login dibatalkan.') : r.message;
    });
  }
  liveQuery(() => db.outbox.count()).subscribe((n) => {
    pending = n;
    if (n > 0) scheduleSync();
  });
  // Internet kembali, tab dibuka lagi, atau HP akan menidurkan aplikasi yang masih punya antrean.
  addEventListener('online', auto);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden || pending > 0) auto();
    if (!document.hidden) watchPayment();
  });
  setInterval(() => {
    if (document.hidden) return;
    auto();
    if (account.paying) void refreshBilling();
  }, POLL_MS);
  if (account.session) {
    auto();
    void refreshBilling();
    watchPayment();
  }
}

/** Cek status paket beberapa kali selama ada pembayaran yang belum dikonfirmasi. */
function watchPayment(): void {
  account.paying = !!account.session && paymentPending(null);
  payTimers.forEach(clearTimeout);
  payTimers = account.paying
    ? PAY_CHECKS_MS.map((ms) => setTimeout(() => account.paying && void refreshBilling(), ms))
    : [];
}

/** Pemicu otomatis berhenti bila server meminta Premium; tombol Sinkronkan tetap bisa mencoba lagi. */
function auto(): void {
  if (account.session && account.problem !== 'premium') void syncNow();
}

function scheduleSync(): void {
  clearTimeout(timer);
  timer = setTimeout(auto, AFTER_CHANGE_MS);
}

/** Dipanggil setelah login berhasil (web: halaman callback, Android: deep link). */
export function signedIn(session: Session): void {
  remember(true);
  account.session = session;
  account.problem = null;
  account.loginMessage = '';
  void syncNow();
  void refreshBilling();
}

async function refreshBilling(): Promise<void> {
  if (!account.session) return;
  const status = await fetchBilling(account.session.token);
  if (!status || !account.session) return; // offline, atau sudah keluar selagi menunggu
  account.billing = status;
  account.paying = paymentPending(status);
  savePlan(status);
}

/** Sinkron sekarang; panggilan saat sync sedang jalan ikut menunggu yang sama. True bila berhasil. */
export function syncNow(): Promise<boolean> {
  return (running ??= run().finally(() => {
    running = null;
    account.busy = false;
    if (pending > 0 && !account.problem) scheduleSync(); // dicatat selama sync berjalan
  }));
}

async function run(): Promise<boolean> {
  if (!account.session || frozen) return false;
  account.busy = true;
  try {
    const session = await loadSession();
    if (!session) {
      await expire();
      return false;
    }
    const [lib, prefs] = await Promise.all([import('./sync'), import('./prefs')]);
    const work = async () => {
      await lib.claimSyncUser(session.user.id);
      await prefs.adoptStartDay();
      await lib.syncOnce({
        baseUrl: API_URL,
        getToken: async () => session.token,
        fetchImpl: (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) }),
      });
      await prefs.applyStartDay();
    };
    // Dua tab memakai database yang sama: bergantian.
    await (navigator.locks ? navigator.locks.request('sync', work) : work());
    account.problem = null;
    account.lastAt = Date.now();
    return true;
  } catch (e) {
    const status = (e as { status?: number }).status;
    if (status === 401) await expire();
    else if (status === 402) {
      account.problem = 'premium';
      void refreshBilling();
    } else {
      const name = (e as Error).name;
      const network = name === 'TypeError' || name === 'TimeoutError' || name === 'AbortError';
      account.problem = network ? 'offline' : 'failed';
      if (!network) console.error('Sync gagal', name, status ?? '');
    }
    return false;
  }
}

async function expire(): Promise<void> {
  await clearSession().catch(() => {}); // server sudah menolaknya; tetap minta masuk lagi
  forget();
  remember(true);
  account.problem = 'expired';
}

function forget(): void {
  remember(false);
  savePlan(null);
  paymentCleared();
  account.session = null;
  account.billing = null;
  account.paying = false;
  account.problem = null;
  account.lastAt = 0;
}

/** Keluar; data tetap di perangkat. */
export async function signOut(): Promise<void> {
  await logout();
  forget();
}

/**
 * - `done`: sudah keluar dan data terhapus.
 * - `cancelled`: pengguna membatalkan, atau penghapusan lain sedang berjalan.
 * - `capture`: notifikasi di antrean gagal dicatat. `unsent`: ada catatan yang belum terkirim.
 * - `kept`: gagal menghapus. Pada ketiganya pengguna masih masuk dan semua catatan utuh.
 * - `expired`: sesi ternyata berakhir saat sync; semua catatan utuh, tetapi harus masuk lagi dulu.
 * - `signedin`: data terhapus, tetapi sesinya gagal dihapus, jadi catatan bisa tersinkron kembali.
 * - `partial`: sudah keluar dan catatan terhapus, tetapi langkah sesudahnya gagal.
 */
export type WipeResult =
  'done' | 'cancelled' | 'capture' | 'unsent' | 'expired' | 'kept' | 'signedin' | 'partial';

/**
 * Keluar lalu hapus data dari perangkat ini. Tidak ada catatan yang boleh hilang: antrean notifikasi
 * dicatat dan dikirim dulu, lalu diperiksa lagi setelah `ask` (konfirmasi pengguna), tepat sebelum
 * menghapus.
 */
export async function signOutAndWipe(ask: () => boolean): Promise<WipeResult> {
  if (account.wiping) return 'cancelled';
  account.wiping = 'checking';
  try {
    try {
      await runAutoCapture();
    } catch (e) {
      return failed('capture', e);
    }
    await running; // sync yang sudah berjalan bisa melewatkan hasil auto-catat barusan
    const synced = await syncNow();
    if (!account.session) return 'expired';
    if (!synced || (await db.outbox.count()) > 0) return 'unsent';
    if (!ask()) return 'cancelled';
    account.wiping = 'deleting';
    frozen = true;
    return await withCapturePaused(wipe);
  } catch (e) {
    return failed('kept', e); // mis. basis data tidak terbaca; wipe() menangani sendiri yang sesudahnya
  } finally {
    frozen = false;
    account.wiping = null;
  }
}

async function wipe(queue: CaptureQueue): Promise<WipeResult> {
  try {
    await queue.flush();
  } catch (e) {
    return failed('capture', e);
  }
  await running; // bisa menulis lagi setelah dihapus
  if ((await db.outbox.count()) > 0) return 'unsent';
  const lib = await import('./sync');
  try {
    // Isinya sudah dicatat flush(); yang terbuang hanya yang masuk sesudahnya (disebut di dialog).
    // Dikosongkan sebelum menghapus agar kegagalannya diketahui selagi catatan masih utuh.
    await queue.clear();
    if (!(await lib.wipeLocalData(true))) return 'unsent';
  } catch (e) {
    return failed('kept', e);
  }
  try {
    const revoke = await endSession();
    void revoke(); // jaringan yang menggantung tidak menahan penghapusan
  } catch (e) {
    return failed('signedin', e);
  }
  forget();
  try {
    settings.setStartDay(1);
    await (await import('./repo')).ensureSeed();
    await queue.clear(); // notifikasi yang masuk selagi data dihapus
  } catch (e) {
    return failed('partial', e);
  }
  return 'done';
}

function failed(result: WipeResult, e: unknown): WipeResult {
  console.error('Keluar dan hapus data gagal:', result, (e as Error).name);
  return result;
}

/** Setelah akun di server dihapus. */
export const accountRemoved = forget;
