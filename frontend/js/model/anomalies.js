/** Unusual transactions, found by fixed rules (no AI): duplicates, high amounts, price rises, deviations from plan. */
import { addD, dParse, formatShortDate, TODAY } from '../core/dates.js';
import { e2, median } from '../core/numbers.js';
import { state } from '../core/state.js';
import { esc } from '../core/text.js';
import { planChanges } from './items.js';
import { merchantOf } from './matching.js';

/** The anomalies of the current render: transaction id → {type, t, text} */
export let ANOM = new Map();
export const setAnom = value => (ANOM = value);
export const ANOM_LABEL = {
  dup: 'Duplicate?',
  high: 'Unusually high',
  subscription: 'Got more expensive',
  plan: 'Not as planned',
};
export function anomalies() {
  const out = new Map(),
    ok = state.anomOk,
    recent = addD(TODAY, -60),
    byMerchant = new Map();
  state.tx
    .filter(t => t.a > 0 && !t.from && !t.k && !t.of && t.ta == null)
    .sort((a, b) => a.d.localeCompare(b.d) || a.id.localeCompare(b.id))
    .forEach(t => {
      const m = merchantOf(t.n).toLowerCase();
      if (m) (byMerchant.get(m) || byMerchant.set(m, []).get(m)).push(t);
    });
  const daysBetween = (t, u) => (dParse(t.d) - dParse(u.d)) / 864e5;
  byMerchant.forEach(list => {
    // the same amount within three days, or three times the usual amount (at least €20 more)
    list.forEach((t, i) => {
      if (t.d < recent || ok[t.id]) return;
      const duplicate = list
        .slice(0, i)
        .reverse()
        .find(u => Math.abs(u.a - t.a) < 0.005 && daysBetween(t, u) <= 3);
      if (duplicate) {
        out.set(t.id, {
          type: 'dup',
          t,
          text: `${e2(t.a)} at ${esc(merchantOf(t.n))} on ${formatShortDate(duplicate.d)} and on ${formatShortDate(t.d)}`,
        });
        return;
      }
      const prior = list.slice(0, i);
      if (prior.length >= 4) {
        const usual = median(prior.map(u => u.a));
        if (t.a > usual * 3 && t.a - usual > 20)
          out.set(t.id, { type: 'high', t, text: `${e2(t.a)} at ${esc(merchantOf(t.n))}, usually about ${e2(usual)}` });
      }
    });
    // a monthly charge with a steady amount that now costs more
    const last = list.slice(-4),
      latest = last[last.length - 1];
    if (last.length >= 3 && latest.d >= recent && !ok[latest.id] && !out.has(latest.id)) {
      const gaps = last.slice(1).map((t, i) => daysBetween(t, last[i])),
        earlier = last.slice(0, -1),
        usual = median(earlier.map(t => t.a));
      if (
        gaps.every(gap => gap >= 25 && gap <= 35) &&
        earlier.every(t => Math.abs(t.a - usual) <= usual * 0.03) &&
        latest.a > usual * 1.03 &&
        latest.a - usual >= 0.5
      )
        out.set(latest.id, {
          type: 'subscription',
          t: latest,
          text: `${esc(merchantOf(latest.n))} now costs ${e2(latest.a)} instead of ${e2(usual)}`,
        });
    }
  });
  planChanges().forEach((change, id) => {
    if (!out.has(id)) out.set(id, change);
  });
  return out;
}
