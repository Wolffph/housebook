/** Settings page: reserve slider, bank and household, this iPhone, your data, the app and the account. */
import { formatLongDay, isoDate, MONTH_SHORT, pad2, TODAY } from '../core/dates.js';
import { e0 } from '../core/numbers.js';
import { appMode, state } from '../core/state.js';
import { esc } from '../core/text.js';
import { VERSION } from '../core/version.js';
import { active } from '../model/items.js';
import { freeSeries, preview, buildTimeline } from '../model/timeline.js';
import { rerender } from '../router.js';
import { bankWarning } from '../sheets/bank-link.js';
import { isPushOn } from '../sheets/notifications.js';
import { testPersonRows } from '../sheets/test-person.js';
import { appLockCredential } from '../sync/app-lock.js';
import { Auth } from '../sync/auth.js';
import { Store } from '../sync/store.js';
import { signOut } from '../sync/sync.js';
import { registerActions, registerInputs, registerUndoable } from '../ui/actions.js';
import { redrawMasthead } from '../ui/charts.js';
import {
  chevron,
  heroNumber,
  iconTile,
  listRow,
  masthead,
  roundButton,
  settingRow,
  slider,
  switchRow,
  topBar,
} from '../ui/components.js';
import { lastMessage, setLastMessage, toast } from '../ui/toast.js';

function faceRow() {
  if (appMode !== 'live') return '';
  const on = !!appLockCredential();
  return switchRow(on ? 'lockoff' : 'lockon', on, 'Face ID on opening', '', { sym: 'face' });
}
/** Notifications: the switch only shows the state, turning on and off happens in the sheet */
function pushRow() {
  const on = isPushOn(),
    isBlocked = 'Notification' in window && Notification.permission === 'denied';
  return `<button class="row with-icon" data-act="push" aria-label="Notifications, ${on ? 'on' : 'off'}">${iconTile('bell')}<span class="grow"><span class="t1">Notifications</span>${isBlocked ? '<span class="t2">Turned off in iPhone Settings</span>' : ''}</span><span class="tgl${on ? ' on' : ''}" aria-hidden="true"></span></button>`;
}
const group = (name, ...rows) => `<div class="group" role="group" aria-label="${name}">${rows.join('')}</div>`;
/* ---------- Reserve: slider with its effect, only the button saves ---------- */
/**
 * What is free with a reserve of v, like the card on Account: today, otherwise the first payday with something free
 */
function freeWith(v) {
  const series = preview(
    () => {
      const old = state.reserve;
      state.reserve = v;
      return () => {
        state.reserve = old;
      };
    },
    () => freeSeries(buildTimeline()),
  );
  const first = series.find(day => day.v > 0);
  return first ? { d: first.d, v: first.v, i: series.indexOf(first), series } : { v: 0, series };
}
const fromWhen = x => (x.i ? `from ${formatLongDay(x.d)} ` : '');
function reserveOutcome(v) {
  const now = freeWith(state.reserve);
  if (v === state.reserve)
    return now.v > 0
      ? `With ${e0(v)} in reserve, ${fromWhen(now)}<b class="blue">${e0(now.v)} is free</b>.`
      : `With ${e0(v)} in reserve, nothing is free at the moment.`;
  const next = freeWith(v);
  if (!(next.v > 0))
    return `With ${e0(v)} in reserve, <b>nothing would be free</b>.${now.v > 0 ? ` Right now, ${fromWhen(now)}${e0(now.v)} is free.` : ''}`;
  return `With ${e0(v)} in reserve, ${fromWhen(next)}<b class="blue">${e0(next.v)} would be free</b> instead of ${e0(Math.max(0, now.series[next.i].v))}.`;
}
const reserveHead = v => masthead(heroNumber(v), 'always stays in the account as your reserve.', { id: 'set-head' });
const reserveButton = v =>
  v === state.reserve
    ? ''
    : `<button class="btn primary" data-act="reserveSlider" data-v="${v}">Set reserve to ${e0(v)}</button>`;
function reservePart() {
  const v = state.reserve,
    max = Math.max(10000, Math.ceil(v / 1000) * 1000);
  return `${reserveHead(v)}
  ${slider({ id: 'reserve-slider', min: 0, max, step: 100, value: v, leftText: e0(0), rightText: e0(max), label: 'Reserve in euros' })}
  <div class="outcome" id="set-outcome" aria-live="polite">${reserveOutcome(v)}</div><div id="set-button">${reserveButton(v)}</div>`;
}

export function settingsPage() {
  const live = appMode === 'live',
    user = live ? Auth.user() : '';
  const who = !live
    ? 'Preview with made-up data.'
    : `Signed in${user ? ` as ${esc(user)}` : ''}${Auth.usingTest() ? ', currently as the test person' : ''}.`;
  const row = (act, t, sym, o = {}) => settingRow(act, t, o.s || '', o.v || '', { sym, cls: 'muted' });
  return `${topBar('Settings', roundButton('x', 'Close', 'data-act="closeOverlay"'))}
  ${reservePart()}
  <div class="set-suggestion">${settingRow('reserve', 'Suggestion and emergency fund')}</div>
  ${group(
    'Bank and household',
    row('banklink', 'Bank sync and consent', 'loan', { s: bankWarning() }),
    row('merchants', 'Merchants and rules', 'tag'),
    row('catlist', 'Categories', 'shapes', { v: `${active().length}${chevron}` }),
    listRow({ t: 'Items and contracts', sym: 'calendar', href: '#month/flow' }),
  )}
  ${group('On this iPhone', pushRow(), faceRow())}
  ${group('Your data', row('datasheet', 'Export and import', 'download'), row('privacy', 'Who sees your data', 'lock'), row('aiinfo', 'About the AI', 'eye'))}
  ${group('App', row('news', 'What’s new', 'sparkle'), row('appinfo', 'About the app', 'info', { v: `Version ${esc(VERSION)}` }))}
  ${testPersonRows() || live ? group('Account', testPersonRows(), live ? row('logout', 'Sign out', 'outgoing') : '') : ''}
  <p class="hint set-who">${who}</p>
  <input type="file" id="simportf" accept="application/json,.json" hidden>`;
}
export function syncLabel() {
  if (appMode === 'demo') return 'Preview without backend';
  if (!state.sync || !state.sync.at) return 'Bank sync not set up yet';
  const d = new Date(state.sync.at * 1000),
    day = isoDate(d) === TODAY ? 'today' : `on ${d.getDate()} ${MONTH_SHORT[d.getMonth()]}`;
  return `Bank sync ${day} at ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

registerActions({
  logout() {
    if (appMode === 'live') signOut();
  },
});
registerUndoable({
  reserveSlider(b) {
    state.reserve = +b.dataset.v;
    Store.saveProfile();
    setLastMessage(`Reserve: ${e0(state.reserve)}`);
    rerender();
    toast(lastMessage);
  },
});
registerInputs({
  /** While dragging, redraw only number, effect and button; the slider stays put */
  'reserve-slider'(el) {
    const v = +el.value;
    redrawMasthead('set-head', reserveHead(v));
    document.getElementById('set-outcome').innerHTML = reserveOutcome(v);
    document.getElementById('set-button').innerHTML = reserveButton(v);
  },
});
