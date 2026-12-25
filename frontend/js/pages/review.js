/** Monthly review: written once a month by the AI, stored in the profile and shown on Account and under Month. */
import { addD, CUR, daysInMonth, monthName, pad2, TODAY } from '../core/dates.js';
import { appMode, state } from '../core/state.js';
import { esc, markdownToHtml } from '../core/text.js';
import { rerender } from '../router.js';
import { Api } from '../sync/api.js';
import { Store } from '../sync/store.js';
import { registerActions } from '../ui/actions.js';
import { toast } from '../ui/toast.js';

let reviewBusy = null;
export async function makeReview(k, force) {
  if (reviewBusy || (!force && state.reviews[k])) return;
  if (appMode !== 'live') {
    state.reviews[k] = { text: '', err: 'There’s no AI review in the preview.' };
    rerender();
    return;
  }
  reviewBusy = k;
  rerender();
  try {
    const r = await Api.post('/insights', { mode: 'review', month: k });
    state.reviews[k] = { text: r.answer || '', at: TODAY };
    const keep = Object.keys(state.reviews).sort().slice(-12);
    Object.keys(state.reviews).forEach(month => {
      if (!keep.includes(month)) delete state.reviews[month];
    });
    Store.saveProfile();
  } catch (e) {
    state.reviews[k] = { text: '', err: 'The review couldn’t be created right now.', at: TODAY };
  }
  reviewBusy = null;
  rerender();
}
/**
 * The review is created at month close. On Account it shows for 7 days (see todayReview), under Month always for the
 * closed month.
 */
export function reviewCard(k, onAccountPage) {
  const stored = state.reviews[k],
    hasText = stored && stored.text,
    running = reviewBusy === k,
    button = t => `<button class="btn" data-act="review" data-m="${k}">${t}</button>`;
  return `<section><h2>Your ${monthName(k)}</h2>${running ? '<p class="lede">The AI is reading your month …</p>' : hasText ? `<div class="outcome answer">${markdownToHtml(stored.text)}</div>` : stored && stored.err ? `<p class="lede">${esc(stored.err)}</p>` : ''}
  <div class="btn-row">${running || hasText ? '' : button(stored && stored.err ? 'Try again' : 'Create review')}${onAccountPage ? `<button class="btn" data-act="rvhide" data-m="${k}">Hide</button>` : ''}<button class="btn" data-act="aiinfo">About the AI</button></div></section>`;
}
/**
 * On Account: review of the last closed month, unless hidden, until 7 days after month end. If the month was closed
 * late, the 7 days count from the day the review was created. After that only under Month.
 */
const REVIEW_DAYS = 7;
export function todayReview() {
  const closed = Object.keys(state.actual)
      .filter(k => k < CUR)
      .sort(),
    k = closed[closed.length - 1],
    stored = k && state.reviews[k];
  if (!k || state.dismissed[`rv:${k}`] || !(stored || reviewBusy === k)) return '';
  const end = `${k}-${pad2(daysInMonth(k))}`,
    from = stored && stored.at > end ? stored.at : end;
  if (reviewBusy !== k && TODAY > addD(from, REVIEW_DAYS)) return '';
  return reviewCard(k, true);
}

registerActions({
  rvhide(b) {
    state.dismissed[`rv:${b.dataset.m}`] = true;
    Store.saveProfile();
    toast('Review hidden, still shown with its month');
    rerender();
  },
  review: b => makeReview(b.dataset.m, true),
});
