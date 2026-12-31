import { t as _ } from '@tl/core';
/**
 * Jembatan ke fitur khusus aplikasi Android (Capacitor). Semua modul native di-import dinamis
 * supaya web/PWA tidak memuatnya (anggaran JS awal).
 */
import {
  createLoginAttempt,
  exchangeCode,
  nativeLoginUrl,
  parseNativeCallback,
  setDefaultStorage,
  type KV,
  type Session,
} from './auth';

interface CapacitorGlobal {
  isNativePlatform?: () => boolean;
}

/** `window.Capacitor` disuntik oleh bridge native; di web nilainya undefined. */
export const isNative = (): boolean =>
  (globalThis as { Capacitor?: CapacitorGlobal }).Capacitor?.isNativePlatform?.() === true;

interface SecureTokenPlugin {
  get(): Promise<{ value: string | null }>;
  set(opts: { value: string }): Promise<void>;
  remove(): Promise<void>;
}

/** Penyimpanan sesi berbasis Android Keystore (AES-GCM), lihat SecureTokenPlugin.java. */
async function keystoreStorage(): Promise<KV> {
  const { registerPlugin } = await import('@capacitor/core');
  const plugin = registerPlugin<SecureTokenPlugin>('SecureToken');
  return {
    getItem: async () => (await plugin.get()).value,
    setItem: async (_key, value) => plugin.set({ value }),
    removeItem: async () => plugin.remove(),
  };
}

/** Panggil sekali saat aplikasi mulai: di native, token pindah ke Keystore. */
export async function initNativeStorage(): Promise<void> {
  if (!isNative()) return;
  setDefaultStorage(await keystoreStorage());
}

const ATTEMPT_KEY = 'login_attempt';
const ATTEMPT_TTL_MS = 10 * 60_000;

/** Buka login Google di browser sistem (Custom Tabs). Verifier disimpan sampai deep link kembali. */
export async function startNativeLogin(): Promise<void> {
  const attempt = await createLoginAttempt();
  localStorage.setItem(ATTEMPT_KEY, JSON.stringify({ ...attempt, at: Date.now() }));
  const { Browser } = await import('@capacitor/browser');
  await Browser.open({ url: nativeLoginUrl(attempt.challenge) });
}

/** Buka halaman luar (pembayaran): Android di Custom Tab, web di tab yang sama. */
export async function openExternal(url: string): Promise<void> {
  if (!isNative()) {
    window.location.href = url;
    return;
  }
  const { Browser } = await import('@capacitor/browser');
  await Browser.open({ url });
}

/** Mengambil verifier yang tersimpan (sekali pakai) bila belum kedaluwarsa. */
function takeVerifier(now = Date.now()): string | null {
  const raw = localStorage.getItem(ATTEMPT_KEY);
  localStorage.removeItem(ATTEMPT_KEY);
  try {
    const a = JSON.parse(raw ?? 'null') as { verifier?: unknown; at?: unknown } | null;
    if (
      typeof a?.verifier === 'string' &&
      typeof a.at === 'number' &&
      now - a.at < ATTEMPT_TTL_MS
    ) {
      return a.verifier;
    }
  } catch {
    /* rusak: anggap tidak ada */
  }
  return null;
}

export type NativeLoginResult =
  | { status: 'ignored' }
  | { status: 'cancelled' }
  | { status: 'failed'; message: string }
  | { status: 'ok'; session: Session };

/** Memproses deep link; mengabaikan URL yang bukan callback login kita. */
export async function handleLoginUrl(url: string): Promise<NativeLoginResult> {
  const parsed = parseNativeCallback(url);
  if (!parsed) return { status: 'ignored' };
  const verifier = takeVerifier();
  if ('error' in parsed) {
    return parsed.error === 'access_denied'
      ? { status: 'cancelled' }
      : { status: 'failed', message: _('Login gagal. Silakan coba lagi.') };
  }
  if (!verifier) {
    return { status: 'failed', message: _('Sesi login kedaluwarsa. Tekan Masuk lagi.') };
  }
  try {
    return { status: 'ok', session: await exchangeCode(parsed.code, { verifier }) };
  } catch (e) {
    return { status: 'failed', message: (e as Error).message };
  } finally {
    try {
      (await import('@capacitor/browser')).Browser.close().catch(() => {});
    } catch {
      /* Custom Tab mungkin sudah tertutup */
    }
  }
}

const handledUrls = new Set<string>();

/** Mendengarkan deep link (saat app berjalan) dan URL peluncur (cold start lewat deep link). */
export async function listenForLogin(
  onResult: (r: Exclude<NativeLoginResult, { status: 'ignored' }>) => void,
): Promise<() => void> {
  const { App } = await import('@capacitor/app');
  const dispatch = async (url: string) => {
    // URL yang sama bisa datang dua kali (appUrlOpen + getLaunchUrl, atau komponen dipasang ulang).
    if (handledUrls.has(url)) return;
    handledUrls.add(url);
    const r = await handleLoginUrl(url);
    if (r.status !== 'ignored') onResult(r);
  };
  const handle = await App.addListener('appUrlOpen', (e) => void dispatch(e.url));
  const launch = await App.getLaunchUrl();
  if (launch?.url) void dispatch(launch.url);
  return () => void handle.remove();
}

interface NotificationCapturePlugin {
  isEnabled(): Promise<{ enabled: boolean; connected: boolean; xiaomi: boolean }>;
  reconnect(): Promise<void>;
  openSettings(): Promise<void>;
  openBackgroundSettings(): Promise<void>;
  pending(): Promise<{ items: import('./autocatat').RawNotification[] }>;
  done(opts: { count: number }): Promise<void>;
  /** Ditolak bila gagal ditulis. */
  clear(): Promise<void>;
}

/**
 * Plugin dibungkus objek: proxy Capacitor meneruskan properti apa pun ke native, termasuk `then`,
 * sehingga mengembalikannya langsung dari fungsi async membuat `await` memanggil "then()" dan gagal.
 */
async function capturePlugin() {
  const { registerPlugin } = await import('@capacitor/core');
  return { plugin: registerPlugin<NotificationCapturePlugin>('NotificationCapture') };
}

/** `stalled` = izin sudah diberikan, tetapi HP tidak menjalankan pembaca notifikasinya. */
export type CaptureState = { state: 'off' | 'on' | 'stalled'; xiaomi: boolean };

/**
 * Auto-catat notifikasi hanya ada di APK Android; di web selalu `off`. Bila izinnya ada tetapi
 * pembacanya mati, sistem diminta menyambungkannya lagi sebelum disebut `stalled` (±4 detik).
 */
export function autoCaptureState(): Promise<CaptureState> {
  checking ??= checkCapture().finally(() => (checking = null));
  return checking;
}
let checking: Promise<CaptureState> | null = null;

async function checkCapture(): Promise<CaptureState> {
  if (!isNative()) return { state: 'off', xiaomi: false };
  const { plugin } = await capturePlugin();
  for (let i = 0; ; i++) {
    const { enabled, connected, xiaomi } = await plugin.isEnabled();
    if (!enabled || connected) return { state: enabled ? 'on' : 'off', xiaomi };
    if (i === 8) return { state: 'stalled', xiaomi };
    // Sesaat setelah aplikasi dibuka atau izin diberikan, sistem biasanya masih menyambungkan.
    if (i === 2) await plugin.reconnect();
    await new Promise((r) => setTimeout(r, 500));
  }
}

/** Layar agar aplikasi boleh berjalan di latar: "Mulai otomatis" di Xiaomi, info aplikasi di lainnya. */
export async function openBackgroundSettings(): Promise<void> {
  if (isNative()) await (await capturePlugin()).plugin.openBackgroundSettings();
}

export async function openNotificationAccessSettings(): Promise<void> {
  if (isNative()) await (await capturePlugin()).plugin.openSettings();
}

/**
 * Mencatat antrean notifikasi dari native. Dipanggil saat aplikasi dibuka dan kembali ke depan. null =
 * tidak ada yang perlu dicatat. Sisa antrean tetap dicatat walau akses notifikasinya sudah dicabut.
 */
export function runAutoCapture(): Promise<import('./autocatat').AutoRecordResult | null> {
  if (paused) return Promise.resolve(null);
  // Satu per satu: dua pemanggilan bersamaan akan membaca antrean yang sama.
  capturing ??= capture().finally(() => (capturing = null));
  return capturing;
}
let capturing: ReturnType<typeof capture> | null = null;
let paused = false;

export interface CaptureQueue {
  /** Catat semua yang masih di antrean. Ditolak bila gagal; isinya tetap di antrean. */
  flush(): Promise<void>;
  /** Buang antrean, termasuk yang masuk setelah flush(). Ditolak bila gagal ditulis. */
  clear(): Promise<void>;
}

/**
 * Jalankan `work` selagi auto-catat berhenti, supaya tidak menulis ke data yang sedang dihapus. Di web
 * antreannya selalu kosong.
 */
export async function withCapturePaused<T>(work: (queue: CaptureQueue) => Promise<T>): Promise<T> {
  paused = true;
  try {
    return await work({
      async flush() {
        // Yang sedang berjalan ditunggu; bila gagal, isinya masih di antrean dan dicoba lagi di sini.
        await capturing?.catch(() => {});
        await capture();
      },
      async clear() {
        if (isNative()) await (await capturePlugin()).plugin.clear();
      },
    });
  } finally {
    paused = false;
  }
}

async function capture(): Promise<import('./autocatat').AutoRecordResult | null> {
  if (!isNative()) return null;
  const { plugin } = await capturePlugin();
  const { enabled, connected } = await plugin.isEnabled();
  // Sambungkan lagi diam-diam bila terputus; hasilnya tampil di Profil.
  if (enabled && !connected) void autoCaptureState().catch(() => {});
  const { items } = await plugin.pending();
  if (items.length === 0) return null;
  const { processNotifications } = await import('./autocatat');
  const result = await processNotifications(items);
  await plugin.done({ count: items.length });
  return result;
}

/**
 * Kalimat setelah data dihapus: selama akses notifikasi menyala, HP ini tetap mencatat. Kosong bila
 * aksesnya mati atau di web. Bila statusnya tidak terbaca, kalimatnya bersyarat; tidak pernah gagal.
 */
export async function captureStillOn(): Promise<string> {
  if (!isNative()) return '';
  try {
    const { enabled } = await (await capturePlugin()).plugin.isEnabled();
    return enabled
      ? _(
          'Akses notifikasi masih menyala: notifikasi berikutnya tetap dicatat di HP ini sampai aksesnya dimatikan di pengaturan.',
        )
      : '';
  } catch (e) {
    console.error('Akses notifikasi tidak terbaca', (e as Error).name);
    return _(
      'Bila akses notifikasi masih menyala, notifikasi berikutnya tetap dicatat di HP ini sampai aksesnya dimatikan di pengaturan.',
    );
  }
}

interface SaveFilePlugin {
  save(opts: { name: string; type: string; data: string }): Promise<{ saved: boolean }>;
  open(opts: { types: string[] }): Promise<{ cancelled?: boolean; name?: string; data?: string }>;
}

/** Dialog "Simpan ke…" Android (SaveFilePlugin.java). `data` = base64; false = dibatalkan pengguna. */
export async function saveNativeFile(name: string, data: string, type: string): Promise<boolean> {
  const { registerPlugin } = await import('@capacitor/core');
  return (await registerPlugin<SaveFilePlugin>('SaveFile').save({ name, type, data })).saved;
}

/** Dialog "Pilih berkas" Android; isi dibaca native, dikembalikan sebagai base64. null = dibatalkan. */
export async function openNativeFile(
  types: string[],
): Promise<{ name: string; data: string } | null> {
  const { registerPlugin } = await import('@capacitor/core');
  const r = await registerPlugin<SaveFilePlugin>('SaveFile').open({ types });
  return r.cancelled || r.data === undefined ? null : { name: r.name ?? '', data: r.data };
}
