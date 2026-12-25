/** Routing: which page the address shows, how it is painted, and the way back from overlays. */
import { state } from './core/state.js';
import { anomalies, setAnom } from './model/anomalies.js';
import { setBalanceCache } from './model/forecast.js';
import { resetDataStart } from './model/items.js';
import { setTimelineCache } from './model/timeline.js';
import { resetUpcomingCache } from './model/upcoming.js';
import { accountPage } from './pages/account.js';
import { categoryPage } from './pages/category.js';
import { monthPage } from './pages/month.js';
import { searchPage } from './pages/search.js';
import { settingsPage } from './pages/settings.js';
import { wizard } from './pages/setup.js';
import { wealthPage } from './pages/wealth.js';
import { yearPage } from './pages/year.js';
import { Sync } from './sync/sync.js';
import { registerActions } from './ui/actions.js';
import { updateFinger, setAccountChart, setFinger } from './ui/charts.js';
import { scroller, view } from './ui/dom.js';
import { ico, icoFilled } from './ui/icons.js';
import { closeSheet, draft } from './ui/sheet.js';

/*
 * The address is #page or #page/detail, e.g. #category/lm. The bar at the bottom shows three areas. OVERLAY_ROUTES are
 * pages that slide up like a window: they have no bar and X goes back; OVERLAY_PARENT says where to without history.
 */
const VIEWS = {
  account: accountPage,
  month: monthPage,
  category: categoryPage,
  search: searchPage,
  year: yearPage,
  wealth: wealthPage,
  settings: settingsPage,
};
const OVERLAY_PARENT = { category: 'month', year: 'month', search: 'account', settings: 'account' };
const OVERLAY_ROUTES = new Set(Object.keys(OVERLAY_PARENT));
/** The pages lying under the open overlays, the topmost last */
export const backStack = [];
/** Swiping turns the month in the month and category views and the year in the year table: [back, forward] */
const PAGE_ARROWS = { month: ['mprev', 'mnext'], category: ['mprev', 'mnext'], year: ['pyprev', 'pynext'] };
let swipe = null;
view.addEventListener(
  'touchstart',
  e => {
    swipe = null;
    if (
      e.touches.length !== 1 ||
      !PAGE_ARROWS[state.route] ||
      e.target.closest('.finger, .scroll, input, select, textarea')
    )
      return;
    const touch = e.touches[0],
      table = e.target.closest('.ytab-wrap');
    swipe = {
      x: touch.clientX,
      y: touch.clientY,
      at: Date.now(),
      edge: table
        ? { left: table.scrollLeft <= 2, right: table.scrollLeft + table.clientWidth >= table.scrollWidth - 2 }
        : null,
    };
  },
  { passive: true },
);
view.addEventListener(
  'touchend',
  e => {
    if (!swipe) return;
    const touch = e.changedTouches[0],
      dx = touch.clientX - swipe.x,
      dy = touch.clientY - swipe.y,
      isSwipe = Math.abs(dx) > 60 && Math.abs(dy) < Math.abs(dx) * 0.5 && Date.now() - swipe.at < 700;
    const edge = swipe.edge;
    swipe = null;
    if (!isSwipe) return;
    if (edge && ((dx < 0 && !edge.right) || (dx > 0 && !edge.left))) return; // The table first scrolls to its edge
    const act = PAGE_ARROWS[state.route][dx < 0 ? 1 : 0],
      button = view.querySelector(`[data-act="${act}"]`);
    if (button && !button.disabled) {
      if (edge && act === 'pyprev') button.dataset.edge = '1';
      button.click();
      delete button.dataset.edge;
    }
  },
  { passive: true },
);
/** Paints page r; transition names the animation: 'up', 'down', 'tab', 'prev' or 'next' */
export function render(r, keepScroll, transition) {
  if (transition && document.startViewTransition && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    const el = document.documentElement;
    el.dataset.vt = transition;
    // If a new page change overtakes the animation, ready and finished reject (“Transition was skipped”); that is not
    // an error
    const running = document.startViewTransition(() => paint(r, keepScroll));
    running.ready.catch(() => {});
    running.finished.catch(() => {}).finally(() => delete el.dataset.vt);
  } else paint(r, keepScroll);
}
function paint(r, keepScroll) {
  const y = scroller.scrollTop;
  setBalanceCache(new Map());
  setTimelineCache({});
  try {
    state.route = r;
    setFinger(setAccountChart(null));
    resetUpcomingCache();
    resetDataStart();
    setAnom(anomalies());
    document.body.classList.toggle('overlay', OVERLAY_ROUTES.has(r));
    view.innerHTML = VIEWS[r](state.arg);
    // The selected area gets the filled icon
    document.querySelectorAll('.tab[data-tab]').forEach(tab => {
      const on = tab.dataset.tab === r;
      if (on) tab.setAttribute('aria-current', 'page');
      else tab.removeAttribute('aria-current');
      tab.querySelector('svg').outerHTML = (on ? icoFilled : ico)(`n_${tab.dataset.tab}`, 25);
    });
    updateFinger();
    Sync.updateNotice();
  } finally {
    setBalanceCache(null);
    setTimelineCache(null);
  }
  scroller.scrollTop = keepScroll ? y : 0;
  markScrolled();
}
/** After a bit of scrolling the header sits on glass (app.css) */
const markScrolled = () => document.documentElement.classList.toggle('scrolled', scroller.scrollTop >= 72);
window.addEventListener('scroll', markScrolled, { passive: true });
export const rerender = () => render(state.route, true);
const address = () => state.route + (state.arg ? `/${state.arg}` : '');
/**
 * Remembers the way before a page change: an overlay puts the open page on the stack, returning to it (X or the
 * browser’s Back) takes it off again
 */
export function enterRoute(page, arg) {
  const target = page + (arg ? `/${arg}` : ''),
    i = backStack.lastIndexOf(target);
  if (i >= 0) backStack.length = i;
  else if (!OVERLAY_ROUTES.has(page)) backStack.length = 0;
  else if (state.route && state.route !== page) backStack.push(address());
  state.arg = arg;
}
/** Shows the page of the current address. An overlay comes in from below and leaves downwards, areas cross-fade */
export function route() {
  if (!state) return;
  let [page, arg = ''] = decodeURIComponent(location.hash.slice(1)).split('/');
  if (!VIEWS[page]) page = 'account';
  const previous = state.route,
    toOverlay = OVERLAY_ROUTES.has(page),
    fromOverlay = OVERLAY_ROUTES.has(previous);
  let transition = 'tab';
  if (!previous || (previous === page && state.arg === arg)) transition = null;
  else if (toOverlay && !fromOverlay) transition = 'up';
  else if (fromOverlay && !toOverlay) transition = 'down';
  enterRoute(page, arg);
  if (draft) closeSheet();
  render(page, false, transition);
}
/** Jumps to a page, also from a sheet */
export function goTo(page) {
  if (draft) closeSheet();
  if (location.hash === `#${page}`) rerender();
  else location.hash = `#${page}`;
}
window.addEventListener('hashchange', route);
/** Charts are drawn for the screen width */
let resizeTimer,
  viewWidth = innerWidth;
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    if (innerWidth === viewWidth || !state || !state.route) return;
    viewWidth = innerWidth;
    if (!wizard) rerender();
    if (draft && draft.fresh) draft.fresh();
  }, 120);
});

registerActions({
  /** X of an overlay: back to where you came from */
  closeOverlay: () =>
    goTo(backStack.length ? backStack[backStack.length - 1] : OVERLAY_PARENT[state.route] || 'account'),
});
