<script lang="ts">
  import { t as _ } from '@tl/core';
  import { onMount } from 'svelte';
  import {
    autoCaptureState,
    isNative,
    openBackgroundSettings,
    openNotificationAccessSettings,
    runAutoCapture,
    type CaptureState,
  } from '#lib/native';
  import { db } from '#lib/db';
  import { live } from '#lib/live.svelte';
  import CaptureRules from './CaptureRules.svelte';
  import ParserTest from './ParserTest.svelte';

  let capture = $state<CaptureState>();
  const enabled = $derived(!!capture && capture.state !== 'off');
  let status = $state('');
  const waiting = live(() => db.inbox.count(), 0);

  const refresh = async () => (capture = await autoCaptureState());
  onMount(() => {
    void refresh();
    // Kembali dari layar pengaturan sistem: periksa ulang izinnya.
    const onVisible = () => !document.hidden && void refresh();
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  });

  async function checkNow() {
    const r = await runAutoCapture();
    void refresh();
    status = r?.recorded
      ? _('{0} transaksi dicatat', r.recorded) + '.'
      : r?.waiting
        ? ''
        : _('Tidak ada notifikasi baru.');
  }
</script>

{#if isNative()}
  <section class="card flex flex-col gap-3 p-4 lg:p-5" aria-labelledby="auto-title">
    <h2 id="auto-title" class="section-title">{_('Auto-catat dari notifikasi')}</h2>
    <p class="text-sm text-muted">
      {_(
        'Membaca notifikasi BCA, Mandiri, BRI, GoPay, OVO, DANA, dan ShopeePay untuk mencatat transaksi. Seluruhnya diproses di HP ini; teks notifikasi tidak dikirim ke server kami. Notifikasi aplikasi lain tidak dibaca. Yang kurang jelas menunggu di Kotak masuk.',
      )}
    </p>
    {#if capture?.state === 'stalled'}
      <div class="notice notice-error flex flex-col gap-2" role="alert">
        <p class="font-semibold">
          {_('Izinnya aktif, tetapi HP ini tidak menjalankan pembaca notifikasi.')}
        </p>
        <p>{_('Transaksi dari notifikasi belum akan tercatat. Cara membetulkannya:')}</p>
        <ol class="flex list-decimal flex-col gap-1 pl-5">
          {#if capture.xiaomi}
            <li>{_('Ketuk "Buka Mulai otomatis", lalu nyalakan Secukupnya.')}</li>
          {:else}
            <li>
              {_('Ketuk "Buka info aplikasi", lalu izinkan Secukupnya memakai baterai di latar.')}
            </li>
          {/if}
          <li>{_('Ketuk "Kelola akses notifikasi", matikan Secukupnya, lalu nyalakan lagi.')}</li>
        </ol>
      </div>
    {:else}
      <p class="text-sm font-semibold">
        {!capture ? _('Memeriksa…') : enabled ? _('Aktif') : _('Belum diaktifkan')}
      </p>
    {/if}
    <div class="flex flex-wrap gap-2">
      {#if capture?.state === 'stalled'}
        <button class="btn btn-primary" onclick={openBackgroundSettings}>
          {capture.xiaomi ? _('Buka Mulai otomatis') : _('Buka info aplikasi')}
        </button>
      {/if}
      <button class="btn btn-secondary" onclick={openNotificationAccessSettings}>
        {enabled ? _('Kelola akses notifikasi') : _('Aktifkan akses notifikasi')}
      </button>
      {#if enabled}
        <button
          class="btn {capture?.state === 'stalled' ? 'btn-secondary' : 'btn-primary'}"
          onclick={checkNow}
        >
          {_('Periksa sekarang')}
        </button>
      {/if}
    </div>
    {#if status}<p class="notice notice-ok" role="status">{status}</p>{/if}
    {#if waiting.current}
      <a href="/inbox" class="btn btn-secondary">
        {_('Buka Kotak masuk ({0} menunggu)', waiting.current)}
      </a>
    {/if}
    {#if enabled}<CaptureRules />{/if}
    <ParserTest />
  </section>
{/if}
