<script lang="ts">
  import { dayKey, groupByDay, isBaseCurrency, nameOf, t as _ } from '@tl/core';
  import { onMount } from 'svelte';
  import { db, type InboxItem } from '#lib/db';
  import { live } from '#lib/live.svelte';
  import InboxCard from '#lib/components/InboxCard.svelte';
  import TransactionDays from '#lib/components/TransactionDays.svelte';

  const now = Date.now();
  const rows = live<InboxItem[] | null>(
    () => db.inbox.orderBy('postedAt').reverse().toArray(),
    null,
  );
  const wallets = live(
    () => db.wallets.filter((w) => w.deletedAt === null).sortBy('sortOrder'),
    [],
  );
  const categories = live(() => db.categories.filter((c) => c.deletedAt === null).toArray(), []);
  const usable = $derived(
    wallets.current
      .filter((w) => !w.archived && isBaseCurrency(w))
      .map((w) => ({ id: w.id, name: nameOf(w) })),
  );
  /** Dikenali dari akhiran catatannya, sama seperti yang ditulis auto-catat. */
  const auto = live(
    () =>
      db.transactions
        .where('occurredAt')
        .above(now - 86_400_000)
        .filter((t) => t.deletedAt === null && t.note.endsWith('(otomatis)'))
        .toArray(),
    [],
  );
  const groups = $derived(
    groupByDay(
      auto.current
        .filter((t) => dayKey(t.occurredAt) === dayKey(now))
        .sort((a, b) => b.occurredAt - a.occurredAt),
    ),
  );

  onMount(() => void import('#lib/inbox').then((m) => m.dropStale()));
</script>

<svelte:head>
  <title>{_('Kotak masuk')}</title>
</svelte:head>

<main class="page lg:max-w-3xl">
  <header class="page-head"><h1>{_('Kotak masuk')}</h1></header>

  {#if rows.current?.length}
    <p class="text-sm text-muted">
      {_('Notifikasi yang belum cukup jelas menunggu di sini. Belum ada yang masuk ke saldo.')}
    </p>
    {#each rows.current as row (row.id)}
      <InboxCard {row} wallets={usable} />
    {/each}
  {:else if rows.current}
    <div class="empty">
      <p class="font-semibold text-fg">{_('Tidak ada yang menunggu')}</p>
      <p class="mt-1">
        {_(
          'Notifikasi bank dan e-wallet yang kurang jelas akan muncul di sini, di HP Android yang auto-catatnya aktif.',
        )}
      </p>
    </div>
  {/if}

  {#if groups.length}
    <section class="flex flex-col gap-2" aria-labelledby="auto-done">
      <h2 id="auto-done" class="section-title">{_('Sudah dicatat otomatis')}</h2>
      <TransactionDays {groups} wallets={wallets.current} categories={categories.current} {now} />
    </section>
  {/if}
</main>
