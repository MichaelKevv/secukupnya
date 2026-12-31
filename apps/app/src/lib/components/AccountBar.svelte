<script lang="ts">
  import { t as _, tc, dateLocale } from '@tl/core';
  import { account } from '#lib/account.svelte';
  import { deleteAccount, loginEnabled, loginUrl } from '#lib/auth';
  import { captureStillOn, isNative, startNativeLogin } from '#lib/native';
  import Subscription from './Subscription.svelte';

  // Dimuat juga oleh layout saat aplikasi dibuka; di sini hanya dipakai untuk tombol.
  const syncLib = () => import('#lib/autosync.svelte');

  /** Pesan hasil tombol (akun dihapus, gagal keluar, dst.); selain itu status sync. */
  let notice = $state('');
  /** Pilihan keluar sedang ditampilkan (simpan data di HP atau hapus). */
  let leaving = $state(false);

  const locked = $derived(account.busy || account.wiping !== null);

  const status = $derived.by(() => {
    if (account.wiping === 'deleting') return _('Menghapus data…');
    if (account.busy) return _('Menyinkronkan…');
    if (account.wiping) return _('Memeriksa…');
    switch (account.problem) {
      case 'premium':
        return _('Sinkronisasi butuh Premium. Data tetap aman di perangkat.');
      case 'expired':
        return _('Sesi berakhir. Masuk lagi untuk sinkron.');
      case 'offline':
        return _('Tidak ada koneksi. Perubahan dikirim otomatis saat tersambung lagi.');
      case 'failed':
        return _('Sinkron gagal. Data tetap aman di perangkat; coba lagi nanti.');
    }
    if (!account.lastAt) return '';
    const time = new Date(account.lastAt).toLocaleTimeString(dateLocale(), {
      hour: '2-digit',
      minute: '2-digit',
    });
    return _('Tersinkron {0}', time);
  });

  async function sync() {
    notice = '';
    await (await syncLib()).syncNow();
  }

  async function signIn() {
    notice = '';
    account.loginMessage = '';
    if (isNative()) {
      try {
        await startNativeLogin();
      } catch {
        notice = _('Tidak bisa membuka browser untuk login.');
      }
      return;
    }
    window.location.href = loginUrl(`${window.location.origin}/auth/callback`);
  }

  async function signOut() {
    notice = '';
    try {
      await (await syncLib()).signOut();
      leaving = false;
    } catch {
      notice = _('Gagal keluar. Coba lagi.');
    }
  }

  /** Keluar lalu hapus data dari perangkat ini (HP bersama). Urutan amannya ada di autosync. */
  async function signOutAndWipe() {
    notice = '';
    const result = await (await syncLib()).signOutAndWipe(() => confirm(wipeQuestion()));
    if (result === 'cancelled') return;
    leaving = false;
    const text = {
      done: _(
        'Anda sudah keluar dan data keuangan di HP ini dihapus. Masuk lagi untuk mengembalikan catatan Anda, kecuali foto struk dan isi Kotak masuk.',
      ),
      capture: _('Notifikasi belum berhasil dicatat, jadi data TIDAK dihapus. Coba lagi.'),
      unsent: _('Data belum tersimpan di server, jadi TIDAK dihapus dari HP ini. Coba lagi.'),
      expired: _('Sesi berakhir, jadi data TIDAK dihapus dari HP ini. Masuk lagi, lalu coba lagi.'),
      kept: _('Data gagal dihapus dan Anda belum keluar. Coba lagi.'),
      signedin: _(
        'Data di HP ini sudah dihapus, tetapi Anda belum keluar, jadi catatan bisa tersinkron kembali. Coba lagi.',
      ),
      partial: _(
        'Anda sudah keluar, tetapi sebagian data mungkin masih ada di HP ini. Hapus data aplikasi (atau data situs, di browser) lewat pengaturan perangkat.',
      ),
    }[result];
    notice = text;
    if (result !== 'done') return;
    // Menyusul: membaca status akses tidak boleh menunda kabar bahwa datanya sudah terhapus.
    const more = await captureStillOn();
    if (more && notice === text) notice = `${text} ${more}`;
  }

  function wipeQuestion(): string {
    const text = _(
      'Hapus semua data keuangan dari HP ini? Catatan tetap ada di akun Anda. Foto struk dan isi Kotak masuk tidak ada di akun, jadi hilang permanen. PIN, tema, bahasa, dan setelan pengingat di HP ini tetap ada.',
    );
    if (!isNative()) return text;
    return `${text}\n\n${_('Notifikasi yang masuk selagi data dihapus tidak dicatat. Bila cadangan Android aktif, data lama dapat kembali saat aplikasi dipasang ulang.')}`;
  }

  async function removeAccount() {
    const ok = confirm(
      _(
        'Hapus akun dan SEMUA data Anda di server? Data di perangkat ini tetap ada. Tindakan ini tidak bisa dibatalkan.',
      ),
    );
    if (!ok) return;
    try {
      await deleteAccount();
      (await syncLib()).accountRemoved();
      notice = _('Akun dan data di server telah dihapus.');
    } catch (e) {
      notice = (e as Error).message;
    }
  }
</script>

{#if loginEnabled()}
  <section class="card flex flex-col gap-2 p-4 text-sm" aria-label={_('Akun dan sinkronisasi')}>
    <h2 class="section-title">{_('Akun & sinkronisasi')}</h2>
    {#if account.session}
      <p class="truncate font-semibold">{account.session.user.email}</p>
      <p class="text-muted" role="status">{notice || status}</p>
      {#if account.billing}<Subscription billing={account.billing} />{/if}
      <div class="mt-1 flex flex-wrap gap-2">
        <button class="btn btn-primary" disabled={locked} onclick={sync}>
          {_('Sinkronkan')}
        </button>
        <button
          class="btn btn-secondary"
          disabled={account.wiping !== null}
          onclick={() => (leaving = !leaving)}
        >
          {tc('akun', 'Keluar')}
        </button>
        <button
          class="btn btn-ghost text-expense"
          disabled={account.wiping !== null}
          onclick={removeAccount}
        >
          {_('Hapus akun')}
        </button>
      </div>
      {#if leaving}
        <div class="mt-2 flex flex-col gap-2 rounded-xl border border-line p-3">
          <p class="font-semibold">{_('Keluar dari akun')}</p>
          <p class="text-muted">
            {_(
              'Bila HP ini dipakai orang lain, hapus datanya agar tidak terlihat atau ikut masuk ke akun mereka.',
            )}
          </p>
          <button class="btn btn-secondary" disabled={locked} onclick={signOut}>
            {_('Keluar, data tetap di HP ini')}
          </button>
          <button class="btn btn-danger" disabled={locked} onclick={signOutAndWipe}>
            {_('Keluar dan hapus data keuangan dari HP ini')}
          </button>
          <button
            class="btn btn-ghost"
            disabled={account.wiping !== null}
            onclick={() => (leaving = false)}
          >
            {_('Batal')}
          </button>
        </div>
      {/if}
    {:else}
      <p class="text-muted">{_('Masuk untuk menyinkronkan data antara HP dan web. Opsional.')}</p>
      {#if notice || account.loginMessage || status}
        <p class="text-muted" role="status">{notice || account.loginMessage || status}</p>
      {/if}
      <button
        class="btn btn-secondary mt-1 w-full"
        disabled={account.wiping !== null}
        onclick={signIn}
      >
        {_('Masuk dengan Google')}
      </button>
      <p class="text-xs text-muted">
        {_('Data apa yang disimpan saat Anda masuk:')}
        <a class="font-semibold text-accent underline" href="/privacy">{_('Kebijakan privasi')}</a>
      </p>
    {/if}
  </section>
{/if}
