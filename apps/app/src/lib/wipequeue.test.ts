import { afterEach, beforeEach, expect, it, vi } from 'vitest';

/** "Keluar dan hapus data" di Android: antrean notifikasi ikut kosong, dan kegagalannya terlihat. */
vi.stubGlobal('$state', <T>(v: T) => v); // vitest di sini tanpa compiler Svelte

const kv = new Map<string, string>();
const session = { token: 't', expiresAt: Date.now() + 1e9, user: { id: 'u1', email: 'a@b.c' } };
/** Tiruan antrean di NotifListenerService. */
let queue: object[] = [];
const item = () => ({
  packageName: 'id.dana',
  title: 'DANA',
  text: 'Pembayaran berhasil Rp10.000 ke Kopi Senja',
  postedAt: Date.now(),
});
const clear = vi.fn(async () => void (queue = []));
const plugin = {
  isEnabled: async () => ({ enabled: true, connected: true, xiaomi: false }),
  pending: vi.fn(async () => ({ items: [...queue] })),
  done: async ({ count }: { count: number }) => void queue.splice(0, count),
  clear,
};

beforeEach(() => {
  vi.resetModules();
  kv.clear();
  queue = [];
  clear.mockReset().mockImplementation(async () => void (queue = []));
  plugin.pending.mockClear();
  vi.doMock('@capacitor/core', () => ({ registerPlugin: () => plugin }));
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => kv.get(k) ?? null,
    setItem: (k: string, v: string) => void kv.set(k, v),
    removeItem: (k: string) => void kv.delete(k),
  });
  vi.stubGlobal('fetch', async () => new Response('{}', { status: 500 }));
});
afterEach(async () => {
  const { db } = await import('./db');
  await Promise.all(db.tables.map((t) => t.clear()));
  db.close();
  vi.doUnmock('@capacitor/core');
  vi.stubGlobal('Capacitor', undefined);
});

async function open(native = true) {
  kv.set('session', JSON.stringify(session));
  vi.stubGlobal('Capacitor', { isNativePlatform: () => native });
  const { account } = await import('./account.svelte');
  account.session = session;
  const { db } = await import('./db');
  const repo = await import('./repo');
  await repo.ensureSeed();
  await repo.addTransaction({ kind: 'expense', amount: 1_000, walletId: repo.seedId(0, 0) });
  const { signOutAndWipe } = await import('./autosync.svelte');
  const { runAutoCapture } = await import('./native');
  return { account, db, signOutAndWipe, runAutoCapture };
}

it('antrean ikut dikosongkan, termasuk yang masuk selagi data dihapus', async () => {
  const { account, db, signOutAndWipe, runAutoCapture } = await open();
  queue = [item()];
  clear.mockImplementationOnce(async () => {
    queue = [item()]; // notifikasi baru, tepat setelah antrean dikosongkan
    expect(await runAutoCapture()).toBeNull(); // aplikasi kembali ke depan: tidak boleh dicatat
  });
  await signOutAndWipe();
  expect(queue).toEqual([]);
  expect(plugin.pending).not.toHaveBeenCalled();
  expect(account.session).toBeNull();
  expect(await db.transactions.count()).toBe(0);
  expect(await db.inbox.count()).toBe(0);
  await runAutoCapture(); // setelah selesai, auto-catat jalan lagi
  expect(plugin.pending).toHaveBeenCalledTimes(1);
});

it('antrean gagal dikosongkan: belum keluar dan tidak ada data yang dihapus', async () => {
  const { account, db, signOutAndWipe, runAutoCapture } = await open();
  queue = [item()];
  clear.mockRejectedValueOnce(new Error('tulis'));
  await expect(signOutAndWipe()).rejects.toThrow('tulis');
  expect(account.session).not.toBeNull();
  expect(kv.has('session')).toBe(true);
  expect(await db.transactions.count()).toBe(1);
  await runAutoCapture();
  expect(plugin.pending).toHaveBeenCalledTimes(1);
});

it('pengosongan terakhir gagal: tetap dilaporkan walau data sudah terhapus', async () => {
  const { account, db, signOutAndWipe } = await open();
  clear.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('tulis'));
  await expect(signOutAndWipe()).rejects.toThrow('tulis');
  expect(account.session).toBeNull();
  expect(await db.transactions.count()).toBe(0);
  expect(await db.wallets.count()).toBeGreaterThan(0); // aplikasi tetap bisa dipakai
});

it('auto-catat yang sedang berjalan ditunggu, hasilnya ikut terhapus', async () => {
  const { db, signOutAndWipe, runAutoCapture } = await open();
  queue = [item()];
  const capturing = runAutoCapture();
  await signOutAndWipe();
  expect(await capturing).toMatchObject({ waiting: 1 });
  expect(await db.inbox.count()).toBe(0);
  expect(queue).toEqual([]);
});

it('di web plugin Android tidak disentuh', async () => {
  const { account, db, signOutAndWipe } = await open(false);
  await signOutAndWipe();
  expect(clear).not.toHaveBeenCalled();
  expect(account.session).toBeNull();
  expect(await db.transactions.count()).toBe(0);
});
