<script lang="ts">
  import { dateLocale, dayKey, dayLabel, formatRupiah, t as _ } from '@tl/core';
  import type { InboxItem } from '#lib/db';

  /** Satu notifikasi yang menunggu; hanya menanyakan yang belum diketahui. */
  let { row, wallets }: { row: InboxItem; wallets: { id: string; name: string }[] } = $props();

  const clock = new Intl.DateTimeFormat(dateLocale(), {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Jakarta',
  });

  let walletId = $state<string | 'new' | null>(null);
  let kind = $state<'income' | 'expense' | null>(null);
  let busy = $state(false);
  let error = $state('');

  const nameById = (id: string | null) => wallets.find((w) => w.id === id)?.name;
  const askWallet = $derived(!nameById(row.walletId));
  const way = $derived(row.kind ?? kind);
  const ready = $derived((!askWallet || walletId !== null) && way !== null);
  const sign = $derived(way === 'expense' ? '−' : way === 'income' ? '+' : '');
  const chip = (on: boolean) =>
    `btn ${on ? 'btn-primary' : 'btn-secondary'} max-w-full px-3.5 whitespace-normal`;

  async function run(action: (m: typeof import('#lib/inbox')) => Promise<unknown>) {
    if (busy) return;
    busy = true;
    error = '';
    try {
      await action(await import('#lib/inbox'));
    } catch (e) {
      error = e instanceof Error ? e.message : _('Terjadi kesalahan');
    } finally {
      busy = false;
    }
  }
</script>

<article class="card flex flex-col gap-3 p-4" aria-label="{row.source} {formatRupiah(row.amount)}">
  <header class="flex items-start justify-between gap-3">
    <div class="min-w-0">
      <h2 class="text-[0.9375rem] font-bold">{row.source}</h2>
      <p class="num text-xs text-muted">
        {dayLabel(dayKey(row.postedAt), Date.now())}, {clock.format(row.postedAt)}
      </p>
    </div>
    <p class="num text-lg font-bold {way === 'income' ? 'text-income' : ''}">
      {sign}{formatRupiah(row.amount)}
    </p>
  </header>
  <p class="text-[0.8125rem] break-words text-muted">{row.text}</p>

  {#if row.kind === 'transfer'}
    <p class="text-sm font-semibold">
      {_('Pindah dari {0} ke {1}', nameById(row.walletId) ?? '?', nameById(row.toWalletId) ?? '?')}
    </p>
  {:else if !askWallet}
    <p class="text-sm font-semibold">{_('Dompet {0}', nameById(row.walletId) ?? '')}</p>
  {/if}
  {#if row.kind === null}
    <fieldset>
      <legend class="mb-2 text-[0.8125rem] font-bold">{_('Uangnya keluar atau masuk?')}</legend>
      <div class="flex flex-wrap gap-2">
        {#each [['expense', _('Keluar')], ['income', _('Masuk')]] as const as [k, label] (k)}
          <button class={chip(kind === k)} aria-pressed={kind === k} onclick={() => (kind = k)}>
            {label}
          </button>
        {/each}
      </div>
    </fieldset>
  {/if}
  {#if askWallet}
    <fieldset>
      <legend class="mb-2 text-[0.8125rem] font-bold">
        {way === 'income' ? _('Masuk ke dompet mana?') : _('Dari dompet mana?')}
      </legend>
      <div class="flex flex-wrap gap-2">
        {#each wallets as w (w.id)}
          <button
            class={chip(walletId === w.id)}
            aria-pressed={walletId === w.id}
            onclick={() => (walletId = w.id)}
          >
            {w.name}
          </button>
        {/each}
        <button
          class={chip(walletId === 'new')}
          aria-pressed={walletId === 'new'}
          onclick={() => (walletId = 'new')}
        >
          {_('+ Dompet {0}', row.source)}
        </button>
      </div>
      <p class="mt-2 text-xs text-muted">
        {_('Pilihan ini dipakai untuk notifikasi {0} berikutnya.', row.source)}
      </p>
    </fieldset>
  {/if}

  {#if error}<p class="notice notice-error" role="alert">{error}</p>{/if}
  <div class="grid grid-cols-2 gap-2">
    <button
      class="btn btn-secondary"
      disabled={busy}
      onclick={() => run((m) => m.discardInbox(row.id))}
    >
      {_('Buang')}
    </button>
    <button
      class="btn btn-primary"
      disabled={busy || !ready}
      onclick={() => run((m) => m.acceptInbox(row.id, { walletId, kind }))}
    >
      {_('Catat')}
    </button>
  </div>
</article>
