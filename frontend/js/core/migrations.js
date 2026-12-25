/** Profile schema: brings a stored profile up to date. Runs on the stored format, before decodeProfile. */
import { addM } from './dates.js';

/** Profile version; the steps in migrateProfile and backend/shared/ledger/schema.py must calculate the same */
export const SCHEMA = 5;

/**
 * Switches an item’s contracts from “debited in the previous month” (prev) to “counts in the month the payment leaves”,
 * for schema 5 and the structure import, same as schema.py (shift_previous_month_contracts). Per contract: prev is
 * removed, a day below 15 meant the 30th, anchor, end and skip move one month earlier; `markShifted` sets wasPrev. If
 * all regular (not occasional) contracts had prev, the plan’s stages and one-offs move one month earlier too. Returns
 * whether the item had such a contract.
 */
export function moveToPaymentMonth(item, markShifted) {
  const contracts = item.vertraege || [];
  const regular = contracts.filter(v => !v.occ);
  const allWerePrevious = regular.length > 0 && regular.every(v => v.prev);
  let found = false;
  contracts.forEach(v => {
    const wasPrevious = !!v.prev;
    delete v.prev;
    if (!wasPrevious) return;
    found = true;
    if ((+v.day || 1) < 15) v.day = 30;
    if (v.anchor) v.anchor = addM(v.anchor, -1);
    if (v.end) v.end = addM(v.end, -1);
    if (v.skip && v.skip.length) v.skip = v.skip.map(k => addM(k, -1));
    if (markShifted) v.wasPrev = true;
  });
  if (allWerePrevious && item.plan && typeof item.plan === 'object') {
    (item.plan.stages || []).forEach(stage => {
      if (stage.from) stage.from = addM(stage.from, -1);
    });
    (item.plan.outliers || []).forEach(o => {
      if (o.m) o.m = addM(o.m, -1);
    });
  }
  return found;
}

/** One step per schema version, on the stored profile */
const MIGRATIONS = {
  // 2: category flag `sens`; until then Health was always sensitive
  2: profile =>
    (profile.cats || []).forEach(c => {
      if (c.sens === undefined) c.sens = c.id === 'gk';
    }),
  // 3: inputs for a later wealth calculator (ausblick), empty until filled in; the scenario calculator (scen) is
  // dropped together with its data
  3: profile => {
    if (!profile.ausblick || typeof profile.ausblick !== 'object') profile.ausblick = {};
    delete profile.scen;
  },
  // 4: there is no wealth calculator, so its inputs are dropped
  4: profile => {
    delete profile.ausblick;
  },
  // 5: every payment counts in the month in which it leaves (moveToPaymentMonth). wasPrev tells init to shift the fixed
  // months (for) of the transactions and of the transfers into pots (potTx) too; only there are the transactions known
  5: profile => (profile.posten || []).forEach(item => moveToPaymentMonth(item, true)),
};

/** Raises the profile to SCHEMA. Older apps can’t write afterwards: the backend rejects them with 426. */
export function migrateProfile(profile) {
  for (let version = (+profile.schema || 1) + 1; version <= SCHEMA; version++) MIGRATIONS[version](profile);
  profile.schema = Math.max(+profile.schema || 1, SCHEMA);
  return profile;
}
