<script lang="ts">
  import { isBaseCurrency, nameOf, t as _ } from '@tl/core';
  import { db } from '#lib/db';
  import { live } from '#lib/live.svelte';

  /** Aturan auto-catat: selalu tanya dulu, dan dompet yang pernah dipilih untuk tiap sumber. */
  const ask = live(async () => (await db.meta.get('captureAsk'))?.value === true, false);
  const chosen = live(
    async () =>
      Object.entries(
        ((await db.meta.get('captureWallets'))?.value ?? {}) as Record<string, string>,
      ),
    [],
  );
  const wallets = live(
    () =>
      db.wallets
        .filter((w) => w.deletedAt === null && !w.archived && isBaseCurrency(w))
        .sortBy('sortOrder'),
    [],
  );
  const inbox = () => import('#lib/inbox');
</script>

<label class="flex min-h-11 cursor-pointer items-center justify-between gap-3">
  <span class="text-sm">
    <span class="block font-semibold">{_('Selalu tanya dulu')}</span>
    <span class="block text-muted">{_('Semua notifikasi menunggu di Kotak masuk.')}</span>
  </span>
  <input
    type="checkbox"
    class="size-5 accent-accent"
    checked={ask.current}
    onchange={async (e) => {
      const on = e.currentTarget.checked;
      await (await inbox()).setAlwaysAsk(on);
    }}
  />
</label>
{#each chosen.current as [source, id] (source)}
  <label class="field-label">
    {_('Dompet untuk {0}', source)}
    <select
      class="field"
      value={wallets.current.some((w) => w.id === id) ? id : ''}
      onchange={async (e) => {
        const next = e.currentTarget.value || null;
        await (await inbox()).setSourceWallet(source, next);
      }}
    >
      <option value="">{_('Tanya lagi')}</option>
      {#each wallets.current as w (w.id)}<option value={w.id}>{nameOf(w)}</option>{/each}
    </select>
  </label>
{/each}
