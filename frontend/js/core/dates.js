/** Calendar helpers. Days are 'YYYY-MM-DD' strings, months 'YYYY-MM' keys, both in local time. */

/** Moment the app was loaded; after midnight the page reloads, so TODAY, CUR (month key) and DAY stay true */
export const LOADED_AT = new Date();
export const pad2 = n => String(n).padStart(2, '0');
export const isoDate = d => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
export const TODAY = isoDate(LOADED_AT),
  CUR = TODAY.slice(0, 7),
  DAY = LOADED_AT.getDate();
export const DAYS_THIS_MONTH = new Date(LOADED_AT.getFullYear(), LOADED_AT.getMonth() + 1, 0).getDate();
const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];
export const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
/** Day string -> Date at local midnight */
export const dParse = s => new Date(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10));
/** “Monday, 3 November” */
export const dLong = s => {
  const d = dParse(s);
  return `${WEEKDAYS[d.getDay()]}, ${d.getDate()} ${MONTH_NAMES[d.getMonth()]}`;
};
/** “3 Nov” */
export const dShort = s => {
  const d = dParse(s);
  return `${d.getDate()} ${MONTH_SHORT[d.getMonth()]}`;
};
/** Day of the month in a sentence: 1st, 2nd, 3rd, 4th … */
export const ordinal = n => `${n}${n % 100 > 10 && n % 100 < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th'}`;
export const monthName = k => MONTH_NAMES[+k.slice(5, 7) - 1];
export const monthYear = k => `${monthName(k)} ${k.slice(0, 4)}`;
/** Month key n months after k (before it if n is negative) */
export const addM = (k, n) => {
  const d = new Date(+k.slice(0, 4), +k.slice(5, 7) - 1 + n, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};
/** All month keys from a to b, both included */
export const range = (a, b) => {
  const out = [];
  for (let k = a; k <= b; k = addM(k, 1)) out.push(k);
  return out;
};
/** Day string n days after s */
export const addD = (s, n) => {
  const d = dParse(s);
  d.setDate(d.getDate() + n);
  return isoDate(d);
};
/** Number of months from a to b; negative if b is earlier */
export const monthsBetween = (a, b) => (+b.slice(0, 4) - +a.slice(0, 4)) * 12 + +b.slice(5, 7) - +a.slice(5, 7);
export const daysInMonth = k => new Date(+k.slice(0, 4), +k.slice(5, 7), 0).getDate();
/**
 * Day on which contract v is due in month m, at most the month’s last day. Every payment counts in the month in which
 * it leaves the account: rent paid on 30 November belongs to November.
 */
export const dueDate = (v, m) => `${m}-${pad2(Math.min(+v.day || 1, daysInMonth(m)))}`;
export const monthKey = d => d.slice(0, 7);
/** Days between transaction t and the day contract v is due in month m */
export const daysFromDueDate = (t, v, m) => Math.abs(Math.round((dParse(dueDate(v, m)) - dParse(t.d)) / 864e5));
/** Dates in sentences: show the year only if it would otherwise be ambiguous (from eleven months) */
const yearSuffix = k => (Math.abs(monthsBetween(CUR, k)) >= 11 ? `\u00a0${k.slice(0, 4)}` : '');
export const monthLabel = k => monthName(k) + yearSuffix(k);
export const formatLongDay = d => `${+d.slice(8, 10)}\u00a0${monthLabel(monthKey(d))}`;
/** “today”, “tomorrow” or a weekday within the next six days, otherwise '' */
export const nearDay = d => {
  const n = Math.round((dParse(d) - dParse(TODAY)) / 864e5);
  return n === 0 ? 'today' : n === 1 ? 'tomorrow' : n > 1 && n < 7 ? WEEKDAYS[dParse(d).getDay()] : '';
};
/** “today”, “tomorrow”, “on Monday”, “on 28 November” */
export const onDay = d => {
  const t = nearDay(d);
  return t === 'today' || t === 'tomorrow' ? t : `on ${t || formatLongDay(d)}`;
};
/** “3 Nov” with a non-breaking space */
export const formatShortDate = d => `${+d.slice(8, 10)}\u00a0${MONTH_SHORT[+d.slice(5, 7) - 1]}`;
/** [1, 2, …, n] */
export const oneTo = n => Array.from({ length: n }, (_, i) => i + 1);
/** “Nov 2026” */
export const shortMonth = k => `${MONTH_SHORT[+k.slice(5, 7) - 1]} ${k.slice(0, 4)}`;
