/**
 * The stored format and its translation: stored data never changes, code speaks English.
 *
 * Profiles and transactions were first written with German keys and short codes. Rewriting them would put real data
 * at risk, so the format stays. decodeProfile() translates a profile when it is read into memory, encodeProfile()
 * before it is written. Codes inside transactions get a name here. backend/shared/ledger/stored.py does the same.
 */
/** Kind of a transaction or suggestion (k). 'in', 'fix', 'save', 'var' and 'pot' are used as they are */
export const KIND = {
  transfer: 'umb',
  unassigned: 'al',
  ignored: 'ign',
  credit: 'gut',
  refund: 'erst',
  loan: 'kredit',
};
/** Source of a transaction (s); 'bank' and 'applepay' are used as they are */
export const SOURCE = { manual: 'manuell', part: 'teil' };
/** Origin of a suggestion (src) */
export const ORIGIN = { contract: 'vertrag', rule: 'regel', history: 'historie', ai: 'ki' };
/** Kind of a pot movement (k); 'template' and 'transfer' are used as they are */
export const POT_MOVE = { manual: 'manuell', correction: 'korr' };
/** Stands in for the item (p) and category (c) of loan instalments */
export const LOAN_ITEM = 'kredit';
const DECODED_KEYS = {
  posten: 'items',
  vertraege: 'contracts',
  vormerk: 'upcoming',
  einrichtung: 'setup',
  aboFlags: 'subscriptionFlags',
  kauf: 'purchases',
  jetzt: 'paidNow',
  erstattung: 'refundMatch',
  kredit_match: 'loanMatch',
};
const STORED_KEYS = Object.fromEntries(Object.entries(DECODED_KEYS).map(([stored, name]) => [name, stored]));
/** Maps whose keys the user made (merchants, months, ids): those keys are data and are never translated */
const USER_KEYED = new Set([
  'rules',
  'dismissed',
  'actual',
  'reviews',
  'aboFlags',
  'subscriptionFlags',
  'anomOk',
  'kredit_match',
  'loanMatch',
]);
/** Deep copy of value with the object keys in `names` renamed */
function renameKeys(value, names) {
  if (Array.isArray(value)) return value.map(v => renameKeys(v, names));
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, v]) => {
      const inner =
        USER_KEYED.has(key) && v && typeof v === 'object'
          ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, renameKeys(x, names)]))
          : renameKeys(v, names);
      return [Object.hasOwn(names, key) ? names[key] : key, inner];
    }),
  );
}
export const decodeProfile = profile => renameKeys(profile, DECODED_KEYS);
export const encodeProfile = profile => renameKeys(profile, STORED_KEYS);
