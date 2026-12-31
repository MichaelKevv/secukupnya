import { afterEach, beforeEach, expect, it, vi } from 'vitest';

/** "Keluar dan hapus data": tidak ada catatan yang hilang diam-diam, dan kegagalannya terlihat. */
vi.stubGlobal('$state', <T>(v: T) => v); // vitest di sini tanpa compiler Svelte

const kv = new Map<string, string>();
const session = { token: 't', expiresAt: Date.now() + 1e9, user: { id: 'u1', email: 'a@b.c' } };
/** Tiruan antrean di NotifListenerService. */
let queue: object[] = [];
/** Nominal transaksi yang diterima server palsu. */
let pushed: number[] = [];
let logout: () => Promise<Response>;
/** Server menolak token (401). */
let revoked = false;
const item = (amount = '10.000') => ({
  packageName: 'com.gojek.gopay',
  title: 'DANA',
  text: `Pembayaran Rp${amount} ke Kopi Senja berhasil`,
  postedAt: Date.now(),
});
const clear = vi.fn(async () => void (queue = []));
const pending = vi.fn(async () => ({ items: [...queue] }));
let access = { enabled: true, connected: true, xiaomi: false };
const reconnect = vi.fn(async () => {});
const plugin = {
  isEnabled: vi.fn(async () => access),
  reconnect,
  pending,
  done: async ({ count }: { count: number }) => void queue.splice(0, count),
  clear,
};

beforeEach(() => {
  vi.resetModules();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  kv.clear();
  queue = [];
  pushed = [];
  revoked = false;
  access = { enabled: true, connected: true, xiaomi: false };
  reconnect.mockClear();
  plugin.isEnabled.mockReset().mockImplementation(async () => access);
  logout = async () => Response.json({ ok: true });
  clear.mockReset().mockImplementation(async () => void (queue = []));
  pending.mockReset().mockImplementation(async () => ({ items: [...queue] }));
  vi.doMock('@capacitor/core', () => ({ registerPlugin: () => plugin }));
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => kv.get(k) ?? null,
    setItem: (k: string, v: string) => void kv.set(k, v),
    removeItem: (k: string) => void kv.delete(k),
  });
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (url.includes('/auth/logout')) return logout();
    if (revoked) return new Response('{}', { status: 401 });
    if (url.includes('/sync/pull'))
      return Response.json({ changes: [], cursor: 0, hasMore: false });
    if (!url.includes('/sync/push')) return new Response('{}', { status: 500 });
    const { changes } = JSON.parse(String(init!.body)) as {
      changes: { entity: string; record: { amount: number } }[];
    };
    pushed.push(...changes.filter((c) => c.entity === 'transaction').map((c) => c.record.amount));
    return Response.json({ accepted: changes.length });
  });
});
afterEach(async () => {
  const { db } = await import('./db');
  await Promise.all(db.tables.map((t) => t.clear()));
  db.close();
  vi.doUnmock('@capacitor/core');
  vi.stubGlobal('Capacitor', undefined);
  vi.restoreAllMocks();
});

async function open(native = true) {
  kv.set('session', JSON.stringify(session));
  vi.stubGlobal('Capacitor', { isNativePlatform: () => native });
  const { account } = await import('./account.svelte');
  account.session = session;
  const { db } = await import('./db');
  const repo = await import('./repo');
  await repo.ensureSeed();
  await (await import('./manage')).addWallet({ name: 'GoPay', kind: 'ewallet', openingBalance: 0 });
  const add = (amount: number) =>
    repo.addTransaction({ kind: 'expense', amount, walletId: repo.seedId(0, 0) });
  await add(1_000);
  const sync = await import('./autosync.svelte');
  const { runAutoCapture } = await import('./native');
  const amounts = async () => (await db.transactions.toArray()).map((t) => t.amount).sort();
  /** Belum keluar dan semua catatan masih ada. */
  const intact = async () => {
    expect(account.session).not.toBeNull();
    expect(kv.has('session')).toBe(true);
    expect(await amounts()).toContain(1_000);
    expect(account.wiping).toBeNull();
  };
  return { account, db, add, amounts, intact, runAutoCapture, ...sync };
}
const yes = () => true;

it('notifikasi di antrean dicatat dan terkirim sebelum datanya dihapus', async () => {
  const { account, db, signOutAndWipe } = await open();
  queue = [item()];
  const result = await signOutAndWipe(yes);
  expect(pushed).toEqual(expect.arrayContaining([1_000, 10_000]));
  expect(result).toBe('done');
  expect(queue).toEqual([]);
  expect(account.session).toBeNull();
  expect(await db.transactions.count()).toBe(0);
});

it('auto-catat yang sedang berjalan ditunggu, dan hasilnya terkirim', async () => {
  const { db, signOutAndWipe, runAutoCapture } = await open();
  queue = [item()];
  const capturing = runAutoCapture();
  const result = await signOutAndWipe(yes);
  expect(await capturing).toMatchObject({ recorded: 1 });
  expect(pushed).toContain(10_000);
  expect(result).toBe('done');
  expect(await db.transactions.count()).toBe(0);
});

it('notifikasi masuk selagi konfirmasi terbuka: dicatat, dan penghapusan dibatalkan', async () => {
  const { amounts, intact, signOutAndWipe } = await open();
  const result = await signOutAndWipe(() => {
    queue = [item()];
    return true;
  });
  expect(await amounts()).toContain(10_000);
  await intact();
  expect(result).toBe('unsent');
  expect(clear).not.toHaveBeenCalled();
  // Dicoba lagi: sekarang terkirim, lalu terhapus.
  expect(await signOutAndWipe(yes)).toBe('done');
  expect(pushed).toContain(10_000);
});

it('auto-catat berjalan saat konfirmasi dijawab: hasilnya tidak ikut terhapus', async () => {
  const { amounts, intact, signOutAndWipe, runAutoCapture } = await open();
  const result = await signOutAndWipe(() => {
    queue = [item()];
    void runAutoCapture();
    return true;
  });
  expect(await amounts()).toContain(10_000);
  await intact();
  expect(result).toBe('unsent');
});

it('dicatat saat konfirmasi dijawab (web): catatannya tidak pernah hilang', async () => {
  const { add, amounts, signOutAndWipe } = await open(false);
  let adding: Promise<unknown> | undefined;
  await signOutAndWipe(() => {
    adding = add(7_000);
    return true;
  });
  await adding;
  expect(await amounts()).toContain(7_000);
});

it('dicatat tepat sebelum dihapus, setelah outbox diperiksa: dibatalkan', async () => {
  const { add, amounts, intact, signOutAndWipe } = await open();
  clear.mockImplementationOnce(async () => void (await add(7_000)));
  const result = await signOutAndWipe(yes);
  expect(await amounts()).toContain(7_000);
  await intact();
  expect(result).toBe('unsent');
});

it('basis data gagal dihapus: belum keluar dan semuanya utuh', async () => {
  const { db, intact, signOutAndWipe } = await open();
  await db.photos.put({ txId: 'x', blob: new Blob(['x']) });
  vi.spyOn(db.inbox, 'clear').mockRejectedValue(new Error('penuh'));
  const result = await signOutAndWipe(yes);
  await intact();
  expect(await db.photos.count()).toBe(1);
  expect(result).toBe('kept');
});

it.each([false, true])(
  'sesi berakhir saat sync (token gagal dihapus: %s): diminta masuk lagi',
  async (stuck) => {
    const { account, amounts, signOutAndWipe } = await open();
    if (stuck) {
      const { setDefaultStorage } = await import('./auth');
      setDefaultStorage({
        getItem: (k) => kv.get(k) ?? null,
        setItem: (k, v) => void kv.set(k, v),
        removeItem: () => Promise.reject(new Error('keystore')),
      });
    }
    revoked = true;
    const ask = vi.fn(yes);
    expect(await signOutAndWipe(ask)).toBe('expired');
    expect(ask).not.toHaveBeenCalled();
    expect(account.problem).toBe('expired');
    expect(await amounts()).toContain(1_000);
    expect(clear).not.toHaveBeenCalled();
  },
);

it('auto-catat gagal: berhenti sebelum bertanya, antrean utuh', async () => {
  const { intact, signOutAndWipe } = await open();
  queue = [item()];
  pending.mockRejectedValue(new Error('baca'));
  const ask = vi.fn(yes);
  const result = await signOutAndWipe(ask);
  expect(queue).toHaveLength(1);
  await intact();
  expect(result).toBe('capture');
  expect(ask).not.toHaveBeenCalled();
});

it('auto-catat gagal setelah konfirmasi: tidak ada yang dihapus', async () => {
  const { intact, signOutAndWipe } = await open();
  const result = await signOutAndWipe(() => {
    queue = [item()];
    pending.mockRejectedValue(new Error('baca'));
    return true;
  });
  expect(queue).toHaveLength(1);
  await intact();
  expect(result).toBe('capture');
});

it('dibatalkan pengguna: tidak ada yang berubah', async () => {
  const { intact, signOutAndWipe } = await open();
  expect(await signOutAndWipe(() => false)).toBe('cancelled');
  await intact();
  expect(clear).not.toHaveBeenCalled();
});

it('antrean gagal dikosongkan: belum keluar, dan auto-catat jalan lagi', async () => {
  const { intact, signOutAndWipe, runAutoCapture } = await open();
  clear.mockRejectedValueOnce(new Error('tulis'));
  expect(await signOutAndWipe(yes)).toBe('kept');
  await intact();
  pending.mockClear();
  await runAutoCapture();
  expect(pending).toHaveBeenCalledTimes(1);
});

it('token gagal dihapus: dilaporkan belum keluar, dan semua catatan sudah terkirim', async () => {
  const { account, db, signOutAndWipe } = await open();
  const { setDefaultStorage } = await import('./auth');
  setDefaultStorage({
    getItem: (k) => kv.get(k) ?? null,
    setItem: (k, v) => void kv.set(k, v),
    removeItem: () => Promise.reject(new Error('keystore')),
  });
  queue = [item()];
  expect(await signOutAndWipe(yes)).toBe('signedin');
  expect(account.session).toEqual(session);
  expect(pushed).toEqual(expect.arrayContaining([1_000, 10_000]));
  expect(await db.transactions.count()).toBe(0);
  expect(account.wiping).toBeNull();
});

it('pengosongan terakhir gagal: dilaporkan walau data sudah terhapus', async () => {
  const { account, db, signOutAndWipe } = await open();
  clear.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('tulis'));
  expect(await signOutAndWipe(yes)).toBe('partial');
  expect(account.session).toBeNull();
  expect(await db.transactions.count()).toBe(0);
  expect(await db.wallets.count()).toBeGreaterThan(0); // aplikasi tetap bisa dipakai
});

it('notifikasi yang masuk selagi data dihapus tidak dicatat dan ikut dibuang', async () => {
  const { db, signOutAndWipe, runAutoCapture } = await open();
  clear.mockImplementationOnce(async () => {
    queue = [item()];
    expect(await runAutoCapture()).toBeNull(); // aplikasi kembali ke depan
  });
  expect(await signOutAndWipe(yes)).toBe('done');
  expect(clear).toHaveBeenCalledTimes(2);
  expect(queue).toEqual([]);
  expect(await db.transactions.count()).toBe(0);
});

it('jaringan menggantung saat keluar tidak menahan penghapusan', async () => {
  const { db, signOutAndWipe } = await open();
  logout = () => new Promise(() => {});
  const late = new Promise((r) => setTimeout(() => r('macet'), 2_000));
  expect(await Promise.race([signOutAndWipe(yes), late])).toBe('done');
  expect(await db.transactions.count()).toBe(0);
});

it('ketukan ganda: hanya satu penghapusan, dan tahapnya terlihat', async () => {
  const { account, signOutAndWipe } = await open();
  const ask = vi.fn(() => {
    expect(account.wiping).toBe('checking');
    return true;
  });
  clear.mockImplementationOnce(async () => expect(account.wiping).toBe('deleting'));
  const both = [signOutAndWipe(ask), signOutAndWipe(ask)];
  expect(await Promise.all(both)).toEqual(['done', 'cancelled']);
  expect(ask).toHaveBeenCalledTimes(1);
  expect(account.wiping).toBeNull();
});

it('di web plugin Android tidak disentuh', async () => {
  const { account, db, signOutAndWipe } = await open(false);
  expect(await signOutAndWipe(yes)).toBe('done');
  expect(clear).not.toHaveBeenCalled();
  expect(pending).not.toHaveBeenCalled();
  expect(account.session).toBeNull();
  expect(await db.transactions.count()).toBe(0);
});

it('akses notifikasi dicabut: sisa antrean tetap dicatat, lalu kosong', async () => {
  const { amounts, runAutoCapture } = await open();
  access = { enabled: false, connected: false, xiaomi: false };
  queue = [item()];
  expect(await runAutoCapture()).toMatchObject({ recorded: 1 });
  expect(await amounts()).toContain(10_000);
  expect(queue).toEqual([]);
  expect(reconnect).not.toHaveBeenCalled();
});

it('akses dicabut dan pencatatan gagal: antrean utuh, lalu tercatat saat dicoba lagi', async () => {
  const { db, amounts, runAutoCapture } = await open();
  access = { enabled: false, connected: false, xiaomi: false };
  queue = [item()];
  const broken = vi.spyOn(db.meta, 'get').mockRejectedValue(new Error('basis data'));
  await expect(runAutoCapture()).rejects.toThrow('basis data');
  expect(queue).toHaveLength(1);
  expect(clear).not.toHaveBeenCalled();
  broken.mockRestore();
  await runAutoCapture();
  expect(await amounts()).toContain(10_000);
  expect(queue).toEqual([]);
});

it('akses ada tetapi layanan terputus: antrean dicatat, tidak dibuang, dan disambungkan lagi', async () => {
  const { amounts, runAutoCapture } = await open();
  access = { enabled: true, connected: false, xiaomi: false };
  queue = [item()];
  expect(await runAutoCapture()).toMatchObject({ recorded: 1 });
  expect(await amounts()).toContain(10_000);
  expect(clear).not.toHaveBeenCalled();
  await vi.waitFor(() => expect(reconnect).toHaveBeenCalledTimes(1), 3_000);
  access = { enabled: true, connected: true, xiaomi: false };
});

it('hapus data dengan akses dicabut: sisa antrean terkirim dulu', async () => {
  const { db, signOutAndWipe } = await open();
  access = { enabled: false, connected: false, xiaomi: false };
  queue = [item()];
  const result = await signOutAndWipe(yes);
  expect(pushed).toContain(10_000);
  expect(result).toBe('done');
  expect(await db.transactions.count()).toBe(0);
});

it('kalimat setelah hapus data: hanya bila akses menyala, bersyarat bila tidak terbaca', async () => {
  await open();
  const { captureStillOn } = await import('./native');
  expect(await captureStillOn()).toMatch(/^Akses notifikasi masih menyala: .*tetap dicatat/);
  access = { enabled: true, connected: false, xiaomi: false };
  expect(await captureStillOn()).toMatch(/^Akses notifikasi masih menyala/);
  access = { enabled: false, connected: false, xiaomi: false };
  expect(await captureStillOn()).toBe('');
  plugin.isEnabled.mockRejectedValueOnce(new Error('plugin'));
  expect(await captureStillOn()).toMatch(/^Bila akses notifikasi masih menyala, /);
  plugin.isEnabled.mockClear();
  vi.stubGlobal('Capacitor', { isNativePlatform: () => false });
  expect(await captureStillOn()).toBe('');
  expect(plugin.isEnabled).not.toHaveBeenCalled();
});
