<script lang="ts">
  import { t as _ } from '@tl/core';
  import { askNotificationPermission } from '#lib/device';
  import { DAILY_DEFAULT, dailyReminderTime, setDailyReminder } from '#lib/glance';

  /** Pengingat mencatat harian: mati sampai dinyalakan, izin baru diminta saat itu. */
  const saved = dailyReminderTime();
  let on = $state(saved !== null);
  let time = $state(saved ?? DAILY_DEFAULT);
  let error = $state('');

  async function apply(want: boolean) {
    error = '';
    try {
      if (want && !(await askNotificationPermission())) {
        error = _('Izinkan notifikasi untuk Secukupnya di pengaturan HP, lalu coba lagi.');
        on = false;
        return;
      }
      await setDailyReminder(want ? time : null);
      on = want;
    } catch {
      on = dailyReminderTime() !== null;
      error = _('Pengingat belum bisa diatur. Coba lagi.');
    }
  }
</script>

<label class="flex min-h-11 cursor-pointer items-center gap-3">
  <span class="flex-1">
    <span class="block text-sm font-semibold">{_('Ingatkan mencatat')}</span>
    <span class="block text-xs text-muted">
      {_('Sekali sehari, hanya bila hari itu belum ada catatan.')}
    </span>
  </span>
  <input
    type="checkbox"
    class="size-5 accent-accent"
    bind:checked={on}
    onchange={(e) => apply(e.currentTarget.checked)}
  />
</label>
{#if on}
  <label class="flex min-h-11 items-center gap-3 text-sm">
    <span class="flex-1">{_('Jam pengingat')}</span>
    <input
      type="time"
      class="field num w-32 shrink-0"
      value={time}
      onchange={(e) => {
        time = e.currentTarget.value || DAILY_DEFAULT;
        void apply(true);
      }}
    />
  </label>
{/if}
{#if error}<p class="text-sm text-expense" role="alert">{error}</p>{/if}
