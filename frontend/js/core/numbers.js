/** Number formats for amounts and percentages, the parser for typed amounts and small statistics. */

export const nf0 = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 0 });
export const nf1 = new Intl.NumberFormat('en-GB', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
export const nf2 = new Intl.NumberFormat('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** v must already be rounded: "|| 0" turns −0 into 0, otherwise "−€0" would appear */
const euro = (v, nf) => `${v < 0 ? '−' : ''}€${nf.format(Math.abs(v) || 0)}`;
/** Euro amounts for the screen: e0 whole, e2 with cents; signed… also marks a gain with “+” */
export const e0 = v => euro(Math.round(v) || 0, nf0);
export const e2 = v => euro(Math.round(v * 100) / 100 || 0, nf2);
export const signed0 = v => (Math.round(v) > 0 ? '+' : '') + e0(v);
export const signed2 = v => (Math.round(v * 100) > 0 ? '+' : '') + e2(v);
/** Share (0.25) as “25%” */
export const pct = v => `${nf0.format(Math.round(v * 100)).replace('-', '−')}%`;
/** Sum of an object’s values */
export const sum = o => Object.values(o).reduce((a, b) => a + b, 0);
/**
 * Amount typed by a person. The decimal key of a phone follows its region, so both "12,5" and "12.5" mean twelve and a
 * half. The last separator is the decimal one, unless exactly three digits follow and it groups thousands
 * ("1,234", "1.234").
 */
export function parseAmount(s) {
  const text = String(s || '')
    .replace(/[^\d.,−-]/g, '')
    .replace('−', '-');
  const at = Math.max(text.lastIndexOf(','), text.lastIndexOf('.'));
  const fraction = at < 0 ? '' : text.slice(at + 1);
  const isDecimal = at >= 0 && !(fraction.length === 3 && /[1-9]/.test(text.slice(0, at)));
  const value = parseFloat(
    isDecimal ? `${text.slice(0, at).replace(/[.,]/g, '')}.${fraction}` : text.replace(/[.,]/g, ''),
  );
  return isFinite(value) ? value : 0;
}
/** Median of an already sorted, non-empty list */
export const medianOfSorted = xs => {
  const h = xs.length >> 1;
  return xs.length % 2 ? xs[h] : (xs[h - 1] + xs[h]) / 2;
};
/** Rounded number without currency, with a real minus sign */
export const formatWhole = v => nf0.format(Math.round(v) || 0).replace('-', '−');
export const mean = a => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
/** Median of an unsorted list, 0 if it is empty */
export const median = a => (a.length ? medianOfSorted(a.slice().sort((x, y) => x - y)) : 0);
/** Rounding up to a multiple of 5, to the nearest 10 or 100, and to cents */
export const ceil5 = v => Math.ceil(v / 5) * 5;
export const roundTo10 = v => Math.round(v / 10) * 10;
export const roundTo100 = v => Math.round(v / 100) * 100;
export const roundCents = v => Math.round(v * 100) / 100;
/** Amount to prefill an input: no thousands separator, decimal dot, cents only if there are any (1234.50) */
export const inputAmount = v => {
  const r = roundCents(v);
  return Number.isInteger(r) ? String(r) : r.toFixed(2);
};
/** Euros as whole cents, for splits whose parts must add up exactly */
export const toCents = v => Math.round(v * 100);
