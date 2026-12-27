<script lang="ts">
  import {
    axisTicks,
    categoryChanges,
    compactRupiah,
    dateLocale,
    formatRupiah,
    monthlyAverage,
    nameOf,
    periodOf,
    rollup,
    shiftMonth,
    t as _,
    yearReport,
  } from '@tl/core';
  import type { Category, Transaction } from '@tl/shared';
  import Icon from './Icon.svelte';
  import * as icons from '#lib/icons';

  /** Laporan 12 bulan: bulan mana yang boros, dan karena apa. */
  let {
    txs,
    categories,
    kind,
    startDay,
  }: {
    txs: Transaction[];
    categories: Category[];
    kind: 'expense' | 'income';
    startDay: number;
  } = $props();

  const now = Date.now();
  const current = $derived(periodOf(now, startDay));
  let back = $state(0);
  let picked = $state<string | null>(null);

  const months = $derived(yearReport(txs, shiftMonth(current, -12 * back), now, startDay));
  const filled = $derived(months.filter((m) => m.state !== 'none'));
  const done = $derived(months.filter((m) => m.state === 'done').length);
  const average = $derived(monthlyAverage(months, kind));
  const ticks = $derived(axisTicks(Math.max(0, ...months.map((m) => m[kind]))));
  const top = $derived(ticks.at(-1) || 1);
  /** Bulan yang dirinci: pilihan pengguna, atau bulan selesai terakhir. */
  const selected = $derived(
    filled.find((m) => m.month === picked) ??
      months.findLast((m) => m.state === 'done') ??
      filled.at(-1),
  );
  const changes = $derived(
    selected
      ? categoryChanges(txs, months, selected.month, kind, startDay, rollup(categories)).map(
          (c) => ({ ...c, category: categories.find((x) => x.id === c.categoryId) }),
        )
      : [],
  );
  const percent = $derived(
    selected && average ? Math.round((selected[kind] / average - 1) * 100) : null,
  );

  const fmt = (options: Intl.DateTimeFormatOptions) => {
    const f = new Intl.DateTimeFormat(dateLocale(), { ...options, timeZone: 'UTC' });
    return (month: string) => f.format(new Date(`${month}-01T00:00:00Z`));
  };
  const short = fmt({ month: 'short' });
  const long = fmt({ month: 'long', year: 'numeric' });
  const year = (m: string) => m.slice(0, 4);
  const range = $derived.by(() => {
    const [a, b] = [months[0]!.month, months[11]!.month];
    return year(a) === year(b)
      ? `${short(a)} – ${short(b)} ${year(b)}`
      : `${short(a)} ${year(a)} – ${short(b)} ${year(b)}`;
  });
  const color = $derived(kind === 'expense' ? 'var(--expense)' : 'var(--income)');
  /** Belanja di atas biasanya = buruk; pemasukan di atas biasanya = baik. */
  const tone = (diff: number) =>
    diff > 0 === (kind === 'expense') ? 'text-expense' : 'text-income';
  const plain = (n: number) => formatRupiah(n).replace(/Rp\s?/, '');

  function move(step: number) {
    back += step;
    picked = null;
  }
</script>

<div
  class="flex items-center justify-between gap-1 rounded-xl border border-line bg-surface p-1 shadow-[var(--shadow)] lg:w-80"
>
  <button
    class="btn btn-ghost btn-icon"
    aria-label={_('12 bulan sebelumnya')}
    disabled={months[0]!.state === 'none'}
    onclick={() => move(1)}
  >
    <Icon svg={icons.left} />
  </button>
  <span class="text-[0.9375rem] font-bold" aria-live="polite">{range}</span>
  <button
    class="btn btn-ghost btn-icon"
    aria-label={_('12 bulan berikutnya')}
    disabled={back === 0}
    onclick={() => move(-1)}
  >
    <Icon svg={icons.right} />
  </button>
</div>

{#if !filled.length}
  <p class="empty">{_('Belum ada catatan di rentang ini.')}</p>
{:else}
  <div
    class="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] lg:items-start lg:gap-6"
  >
    <section class="card p-4 lg:p-6" aria-labelledby="avg-title">
      <h2 id="avg-title" class="section-title">{_('Rata-rata per bulan')}</h2>
      {#if average !== null}
        <p class="num mt-0.5 text-[1.625rem] font-extrabold lg:text-[2rem]">
          {formatRupiah(average)}
        </p>
        <p class="text-[0.8125rem] text-muted">
          {_('Dari {0} bulan yang sudah selesai.', done)}
        </p>
      {:else}
        <p class="mt-1 text-sm text-muted">
          {_('Muncul setelah ada dua bulan yang selesai.')}
        </p>
      {/if}

      <div class="relative mt-7 h-44 lg:h-56" style="--c:{color}">
        {#each ticks as v (v)}
          <div
            class="absolute inset-x-0 border-t {v === 0 ? 'border-line-strong' : 'border-line'}"
            style="bottom:{(v / top) * 100}%"
          >
            <span
              class="num absolute -top-2 left-0 bg-surface pr-1.5 text-[11px] leading-4 text-muted"
            >
              {compactRupiah(v)}
            </span>
          </div>
        {/each}
        <div class="absolute inset-y-0 right-0 left-9 grid grid-cols-12">
          {#each months as m (m.month)}
            {#if m.state === 'none'}
              <span></span>
            {:else}
              <button
                class="group relative flex h-full items-end justify-center"
                aria-pressed={m === selected}
                aria-label="{long(m.month)}: {formatRupiah(m[kind])}{m.state === 'running'
                  ? `, ${_('masih berjalan')}`
                  : ''}"
                onclick={() => (picked = m.month)}
              >
                <span
                  class="bar {m.state === 'running' ? 'running' : ''} {m === selected ? 'on' : ''}"
                  style="height:{(m[kind] / top) * 100}%"
                ></span>
                {#if m === selected}
                  <span
                    class="num absolute left-1/2 -translate-x-1/2 text-xs font-extrabold whitespace-nowrap"
                    style="bottom:calc({(m[kind] / top) * 100}% + 4px)"
                    aria-hidden="true"
                  >
                    {compactRupiah(m[kind])}
                  </span>
                {/if}
              </button>
            {/if}
          {/each}
        </div>
        {#if average !== null}
          <div
            class="pointer-events-none absolute right-0 left-9 border-t-[1.5px] border-dashed border-fg"
            style="bottom:{(average / top) * 100}%"
          ></div>
        {/if}
      </div>
      <div class="mt-1.5 ml-9 grid grid-cols-12 text-center text-[11px]" aria-hidden="true">
        {#each months as m (m.month)}
          <span class={m === selected ? 'font-extrabold' : 'text-muted'}>{short(m.month)}</span>
        {/each}
      </div>
      <p class="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
        {#if average !== null}
          <span class="flex items-center gap-1.5">
            <i class="w-4 border-t-2 border-dashed border-fg"></i>{_('Rata-rata')}
          </span>
        {/if}
        {#if filled.at(-1)?.state === 'running'}
          <span class="flex items-center gap-1.5" style="--c:{color}">
            <i class="bar running size-2.5!"></i>{_('Bulan ini, masih berjalan')}
          </span>
        {/if}
      </p>
    </section>

    {#if selected}
      <section class="card p-4 lg:p-6" aria-labelledby="pick-title" aria-live="polite">
        <h2 id="pick-title" class="section-title">{long(selected.month)}</h2>
        <p class="num mt-0.5 text-[1.375rem] font-extrabold">{formatRupiah(selected[kind])}</p>
        {#if selected.state === 'running'}
          <p class="mt-0.5 text-sm text-muted">
            {_('Masih berjalan, jadi belum dibandingkan dengan rata-rata.')}
          </p>
        {:else if percent !== null}
          <p class="mt-0.5 text-sm">
            {#if percent === 0}
              <span class="text-muted">{_('Sama dengan rata-rata.')}</span>
            {:else}
              <strong class={tone(percent)}>
                {percent > 0
                  ? _('{0}% di atas rata-rata.', percent)
                  : _('{0}% di bawah rata-rata.', -percent)}
              </strong>
            {/if}
          </p>
        {/if}
        {#if changes.length}
          <h3 class="mt-3 text-[0.8125rem] font-semibold text-muted">
            {selected.state === 'running' ? _('Sudah melebihi biasanya') : _('Yang paling berubah')}
          </h3>
          <ul class="mt-1 divide-y divide-line">
            {#each changes as c (c.categoryId ?? 'none')}
              <li class="grid grid-cols-[1.75rem_minmax(0,1fr)_auto] items-center gap-x-1 py-2.5">
                <span aria-hidden="true">{c.category?.icon ?? ''}</span>
                <span class="min-w-0">
                  <span class="block truncate text-sm font-semibold">
                    {c.category ? nameOf(c.category) : _('Tanpa kategori')}
                  </span>
                  <span class="num block text-xs text-muted">
                    {_('biasanya {0}', formatRupiah(c.usual))}
                  </span>
                </span>
                <b class="num text-sm {tone(c.diff)}">
                  {c.diff > 0 ? '+' : '−'}{formatRupiah(Math.abs(c.diff))}
                </b>
              </li>
            {/each}
          </ul>
        {/if}
        <a href="/history?month={selected.month}" class="btn btn-secondary mt-3 w-full">
          {_('Lihat transaksinya')}
        </a>
      </section>
    {/if}
  </div>

  <section class="flex flex-col gap-2" aria-labelledby="table-title">
    <h2 id="table-title" class="section-title">
      {_('Per bulan')} <span class="font-medium text-muted">(Rp)</span>
    </h2>
    <div class="card overflow-x-auto">
      <table class="num w-full text-right text-[0.8125rem] lg:text-sm">
        <thead class="text-xs text-muted">
          <tr>
            <th class="py-2.5 pl-4 text-left font-semibold">{_('Bulan')}</th>
            <th class="px-2 font-semibold">{_('Masuk')}</th>
            <th class="px-2 font-semibold">{_('Keluar')}</th>
            <th class="pr-4 pl-2 font-semibold">{_('Selisih')}</th>
          </tr>
        </thead>
        <tbody>
          {#each filled.toReversed() as m (m.month)}
            <tr class="h-11 border-t border-line">
              <th class="pl-4 text-left font-bold">{short(m.month)}</th>
              <td class="px-2">{plain(m.income)}</td>
              <td class="px-2">{plain(m.expense)}</td>
              <td class="pr-4 pl-2 font-bold">{plain(m.income - m.expense)}</td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  </section>
{/if}

<style>
  .bar {
    display: block;
    width: min(62%, 1.5rem);
    min-height: 2px;
    border-radius: 4px 4px 0 0;
    background: color-mix(in srgb, var(--c) 34%, var(--surface));
  }
  .group:hover .bar {
    background: color-mix(in srgb, var(--c) 55%, var(--surface));
  }
  .group .bar.on {
    background: var(--c);
  }
  .bar.running,
  .group:hover .bar.running {
    background: repeating-linear-gradient(
      135deg,
      color-mix(in srgb, var(--c) 60%, var(--surface)) 0 2px,
      color-mix(in srgb, var(--c) 14%, var(--surface)) 2px 5px
    );
  }
  .group .bar.running.on {
    background: repeating-linear-gradient(
      135deg,
      var(--c) 0 3px,
      color-mix(in srgb, var(--c) 30%, var(--surface)) 3px 5px
    );
  }
</style>
