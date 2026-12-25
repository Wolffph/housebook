/** The “To do” list: everything waiting for the user, most urgent first. */
import { LOADED_AT, addM, CUR, DAY, monthKey, monthName, TODAY } from '../core/dates.js';
import { e0 } from '../core/numbers.js';
import { newId, state } from '../core/state.js';
import { esc } from '../core/text.js';
import { isClosed } from '../model/items.js';
import { pendingKind, savingsPlan } from '../model/pending.js';
import { potFor, potOf } from '../model/pots.js';
import { goTo, rerender } from '../router.js';
import { safePending } from '../sheets/confirm.js';
import { monthPlanTask } from '../sheets/month-plan.js';
import { pendingSavingTransfers } from '../sheets/pots.js';
import { unassignedTitle, unassignedTx } from '../sheets/unassigned.js';
import { upcomingTasks } from '../sheets/upcoming.js';
import { Store } from '../sync/store.js';
import { registerActions, registerUndoable } from '../ui/actions.js';
import { toast } from '../ui/toast.js';

export function tasks() {
  // prio: the smaller, the more urgent. Without bank consent no more transactions arrive, so it comes first
  const list = [],
    lastMonth = addM(CUR, -1);
  // Savings instalment with a pot but a different amount than planned: ask separately how much should go into the pot
  const deviating = state.pending.filter(p => pendingKind(p) === 'save' && savingsPlan(p) && !savingsPlan(p).same),
    safeCount = safePending().length,
    otherCount = state.pending.length - deviating.length - safeCount;
  deviating.forEach(p => {
    const savings = savingsPlan(p);
    list.push({
      prio: 1,
      sym: 'piggyBank',
      t: `${esc(savings.x.name)}: ${e0(p.a)} instead of ${e0(savings.plan)}`,
      s: `Came in differently than planned. Check the amount, then it goes into ${esc(potOf(potFor(savings.x.id)).name)}`,
      attrs: `data-act="verify" data-id="${p.id}"`,
    });
  });
  if (safeCount)
    list.push({
      key: 'safe',
      prio: 1,
      t: 'Confirm safe suggestions',
      s: 'By rule, same as last time or recognised from the contract',
      num: safeCount,
      attrs: 'data-act="psafe"',
    });
  if (otherCount)
    list.push({
      key: 'pending',
      prio: 1,
      t: 'Confirm transactions',
      s: 'Categories are already suggested',
      num: otherCount,
      attrs: 'data-act="verify"',
    });
  pendingSavingTransfers().forEach(t =>
    list.push({
      prio: 3,
      sym: 'swap',
      t: `${e0(t.a)} to move into ${esc(potOf(t.pot).name)}`,
      s: `${esc(t.label)} for ${monthName(CUR)}`,
      attrs: `data-act="tpl" data-p="${t.pot}" data-a="${t.a}" data-l="${esc(t.label)}"`,
    }),
  );
  const validUntil = state.sync && state.sync.valid_until,
    daysLeft = validUntil ? Math.ceil((new Date(validUntil) - LOADED_AT) / 864e5) : null;
  if (daysLeft != null && daysLeft <= 14)
    list.push({
      prio: 0,
      sym: 'clock',
      t:
        daysLeft > 0
          ? `Bank consent expires in ${daysLeft === 1 ? 'one day' : `${daysLeft} days`}`
          : 'Bank consent has expired',
      s: 'Renew it in Settings, under Bank sync and consent',
      attrs: `data-act="bankinfo"`,
    });
  const unassigned = unassignedTx();
  if (unassigned.length)
    list.push({
      prio: 3,
      sym: 'receipt',
      t: unassignedTitle(unassigned),
      s: 'They then count in their category',
      attrs: 'data-act="alsheet"',
    });
  const monthPlan = monthPlanTask();
  if (monthPlan) list.push({ sym: 'calendar', ...monthPlan });
  list.push(...upcomingTasks());
  const lastMonthEnd = `${lastMonth}-31`,
    lastMonthOpen = state.pending.filter(x => x.d <= lastMonthEnd).length;
  const isStillOpen = !isClosed(lastMonth) && state.tx.some(t => monthKey(t.d) === lastMonth);
  if (isStillOpen && lastMonthOpen)
    (list.find(t => t.key === 'pending') || list.find(t => t.key === 'safe') || list.find(t => t.prio === 1)).s =
      `After that, ${monthName(lastMonth)} closes by itself`;
  else if (isStillOpen && DAY >= 5)
    list.push({
      prio: 2,
      sym: 'check',
      t: `${monthName(lastMonth)} is still open`,
      s: 'The bank sync didn’t close it',
      attrs: `data-act="goclose" data-m="${lastMonth}"`,
    });
  return list.sort((a, b) => a.prio - b.prio);
}

registerActions({
  goclose(b) {
    state.month = state.closeMan = b.dataset.m;
    goTo('month');
    setTimeout(() => {
      const f = document.getElementById('closebal');
      if (f) {
        f.scrollIntoView({ block: 'center' });
        f.focus({ preventScroll: true });
      }
    }, 150);
  },
});
registerUndoable({
  tpl(b) {
    state.potTx.push({ id: newId('q'), pot: b.dataset.p, d: TODAY, a: +b.dataset.a, n: b.dataset.l, k: 'template' });
    toast(`${e0(+b.dataset.a)} moved to ${potOf(b.dataset.p).name}`);
    Store.saveProfile();
    rerender();
  },
});
