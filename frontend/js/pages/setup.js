/**
 * Setup for new people: appears only if their own backend has no profile yet (or in the preview with ?demo&neu).
 * Welcome, spending, income and fixed costs, pots, balance with summary. Everything can be changed later under
 * Settings and the plan.
 */
import { addM, CUR, monthName, ordinal, TODAY } from '../core/dates.js';
import { SCHEMA } from '../core/migrations.js';
import { e0, parseAmount } from '../core/numbers.js';
import { newId } from '../core/state.js';
import { esc } from '../core/text.js';
import { VERSION } from '../core/version.js';
import { init } from '../model/init.js';
import { route } from '../router.js';
import { SEEN_KEY } from '../sheets/about.js';
import { Store } from '../sync/store.js';
import { iconTile } from '../ui/components.js';
import { view } from '../ui/dom.js';
import { ico, TONES } from '../ui/icons.js';
import { toast } from '../ui/toast.js';

const WIZARD_CATS = [
  ['lm', 'Groceries', 300],
  ['rc', 'Restaurants', 80],
  ['hd', 'Household', 40],
  ['gk', 'Health', 30],
  ['mo', 'Transport', 80],
  ['fh', 'Leisure', 60],
  ['ak', 'Purchases', 60],
];
/** Made-up examples, picked at random: they show what pots are good for and are not a template */
const WIZARD_POTS = [
  ['World trip', 'case', 'The big trip in a few years'],
  ['New bike', 'mo', 'So it doesn’t hurt all at once'],
  ['Emergency fund', 'lock', 'A cushion of about three months’ spending'],
  ['Gifts', 'gift', 'Birthdays and Christmas'],
  ['New sofa', 'hd', 'The next bigger purchase'],
  ['Tech', 'ak', 'For when laptop or phone give up'],
  ['Concerts', 'fh', 'Tickets and festivals'],
  ['Training', 'book', 'Courses and books'],
  ['Car reserve', 'mo', 'Repairs, inspection, tyres'],
];
export let wizard = null;
export function startWizard(demo) {
  const picked = [...WIZARD_POTS].sort(() => Math.random() - 0.5).slice(0, 3);
  wizard = {
    step: 0,
    demo,
    err: '',
    cats: WIZARD_CATS.map(([id, name, a]) => ({ id, name, icon: id, on: true, sens: id === 'gk', a: String(a) })),
    newCat: '',
    inc: '',
    day: '28',
    other: '',
    housing: '',
    insurance: '',
    subscriptions: '',
    pots: picked.map(([name, icon, note]) => ({ name, icon, note, on: true })),
    newPot: '',
    start: '',
  };
  document.body.classList.add('wizard');
  paintWizard();
}
function paintWizard() {
  view.innerHTML = wizardPage();
  (document.scrollingElement || document.documentElement).scrollTop = 0;
}
/* ---------- Building blocks ---------- */
const wizardAmount = a => Math.max(0, parseAmount(a) || 0);
function wizardSums() {
  const income = wizardAmount(wizard.inc) + wizardAmount(wizard.other),
    fixed = wizardAmount(wizard.housing) + wizardAmount(wizard.insurance) + wizardAmount(wizard.subscriptions);
  const budgeted = wizard.cats.filter(c => c.on).reduce((s, c) => s + wizardAmount(c.a), 0);
  return { income, fixed, budgeted, rest: income - fixed - budgeted };
}
const wizardMoney = (
  key,
  label,
  placeholder,
  hint = '',
) => `<label class="wz-line"><span class="wz-l"><span>${label}</span>${hint ? `<span class="wz-ls">${hint}</span>` : ''}</span>
  <span class="wz-amt"><input data-wz="${key}" inputmode="decimal" value="${esc(wizard[key])}" placeholder="${placeholder}" aria-label="${label} in euros"><span>€</span></span></label>`;
const wizardHead = (eyebrow, title, lede) =>
  `<p class="wz-eyebrow">${eyebrow}</p><h1 class="wz-title">${title}</h1>${lede ? `<p class="wz-lede">${lede}</p>` : ''}`;
function wizardFrame(body, next, opts = {}) {
  const step = wizard.step,
    progress = Math.round((step / (STEP_COUNT - 1)) * 100);
  return `<div class="wz">
    ${
      step
        ? `<div class="wz-top"><button class="wz-back" data-act="wzback" aria-label="Back">${ico('back', 22, 2)}</button>
      <div class="wz-prog" role="progressbar" aria-valuemin="1" aria-valuemax="${STEP_COUNT - 1}" aria-valuenow="${step}" aria-label="Step ${step} of ${STEP_COUNT - 1}"><span style="width:${progress}%"></span></div>
      <span class="wz-count">${step} / ${STEP_COUNT - 1}</span></div>`
        : ''
    }
    <div class="wz-body">${body}</div>
    <div class="wz-foot">${wizard.err ? `<p class="wz-err" role="alert">${ico('warn', 16, 2)}${esc(wizard.err)}</p>` : ''}
      <button class="btn primary" data-act="wznext">${next}${ico('fwd', 18, 2.2)}</button>${opts.skip ? `<button class="wz-skip" data-act="wzskip">${opts.skip}</button>` : ''}</div>
  </div>`;
}
/* ---------- Steps ---------- */
function welcomeStep() {
  return wizardFrame(
    `<div class="wz-hero">
        <div class="wz-logo"><img src="icons/icon.svg" width="96" height="96" alt=""></div>
        ${wizard.demo ? '<span class="wz-pill">Preview, nothing is saved</span>' : ''}
        <h1 class="wz-title wz-center">Welcome to your Haushaltsbuch</h1>
        <p class="wz-lede wz-center">Set up in two minutes. Estimates are enough, you can change everything later.</p></div>
      <div class="wz-feats">
        <div class="wz-feat"><span class="wz-fi">${ico('plan', 20, 1.9)}</span><span><b>Plan ahead, don’t backfill</b><span>You set what comes in and goes out each month. The app shows how the month ends.</span></span></div>
        <div class="wz-feat"><span class="wz-fi">${ico('swap', 20, 1.9)}</span><span><b>Connect your bank if you like</b><span>Transactions then arrive by themselves, read-only. Possible any time in Settings.</span></span></div>
        <div class="wz-feat"><span class="wz-fi">${ico('lock', 20, 1.9)}</span><span><b>Your data stays yours</b><span>Own database with its own key. Only your sign-in opens it.</span></span></div>
      </div>`,
    'Set up',
  );
}
function categoryStep() {
  const sums = wizardSums();
  const on = wizard.cats.filter(c => c.on),
    off = wizard.cats.filter(c => !c.on);
  return wizardFrame(
    `${wizardHead('Spending', 'What do you spend money on?', 'The amount is your plan per month. Remove what doesn’t fit and add your own categories.')}
        <div>${on
          .map(c => {
            const i = wizard.cats.indexOf(c);
            return `<div class="wz-cat">
          ${iconTile(c.icon, TONES[c.id] || 'grey')}
          <span class="wz-cm"><span class="wz-cn">${esc(c.name)}</span>
            <button class="wz-sens" data-act="wzsens" data-i="${i}" aria-pressed="${c.sens}">${ico('lock', 12, 2.2)}${c.sens ? 'Sensitive' : 'Normal'}</button></span>
          <span class="wz-amt sm"><input data-wzc="${i}" inputmode="decimal" value="${esc(c.a)}" placeholder="0" aria-label="Plan for ${esc(c.name)} in euros"><span>€</span></span>
          <button class="wz-del" data-act="${c.custom ? 'wzcatdel' : 'wzcat'}" data-i="${i}" aria-label="${esc(c.name)}: remove">${ico('x', 16, 2.2)}</button></div>`;
          })
          .join('')}
          <div class="wz-add"><span class="wz-ic">${ico('plus', 18, 2.2)}</span><input data-wz="newCat" value="${esc(wizard.newCat)}" placeholder="Own category, e.g. Pet" autocomplete="off" enterkeyhint="done"><button class="wz-addbtn" data-act="wzcatadd">Add</button></div>
          <div class="wz-total"><span>Planned per month</span><b id="wz-vari">${e0(sums.budgeted)}</b></div></div>
        ${off.length ? `<p class="wz-sub">Not included</p><div class="wz-chips">${off.map(c => `<button class="chip" data-act="wzcat" data-i="${wizard.cats.indexOf(c)}">${ico('plus', 14, 2.4)}${esc(c.name)}</button>`).join('')}</div>` : ''}
        <p class="wz-note">${ico('lock', 14, 2)}<span><b>Sensitive</b> means: the AI analysis sees only the monthly total, no single transactions. Tap to switch.</span></p>`,
    'Continue',
  );
}
function moneyStep() {
  const sums = wizardSums();
  return wizardFrame(
    `${wizardHead('Income and fixed costs', 'What comes in, what goes out regularly?', 'Amounts per month. You can leave them empty and plan later.')}
        <p class="wz-sub">Income</p>
        <div>${wizardMoney('inc', 'Net income', '0')}
          <label class="wz-line"><span class="wz-l"><span>Payday</span><span class="wz-ls">Day of month</span></span>
            <span class="wz-amt"><select data-wz="day" aria-label="Payday">${Array.from({ length: 31 }, (_, i) => `<option ${+wizard.day === i + 1 ? 'selected' : ''} value="${i + 1}">${ordinal(i + 1)}</option>`).join('')}</select></span></label>
          ${wizardMoney('other', 'Other income', '0', 'Child benefit, side job')}</div>
        <p class="wz-sub">Fixed costs</p>
        <div>${wizardMoney('housing', 'Housing', '0', 'Rent with service charges')}${wizardMoney('insurance', 'Insurance', '0')}${wizardMoney('subscriptions', 'Subscriptions and phone', '0')}</div>
        <div class="wz-sum"><span>Left after fixed costs</span><b id="wz-left">${e0(sums.income - sums.fixed)}</b></div>
        <p class="wz-note">${ico('info', 14, 2)}<span>You can add single contracts with a date later in Cash flow, such as rent on the 1st. The bank sync then assigns them itself.</span></p>`,
    'Continue',
  );
}
function potStep() {
  return wizardFrame(
    `${wizardHead('Pots', 'What are you putting money aside for?', 'A pot is an imaginary account, a memory aid. The money stays in your current account; you just note what it’s meant for.')}
        <p class="wz-sub">Three made-up examples, keep what fits</p>
        <div class="wz-pots">${wizard.pots
          .map(
            (p, i) => `<button class="wz-pot" data-act="wzpot" data-i="${i}" aria-pressed="${p.on}">
          <span class="wz-check">${ico('check', 14, 3)}</span>${iconTile(p.icon, 'mint')}
          <span class="t1">${esc(p.name)}</span><span class="wz-pd">${esc(p.note || 'Own pot')}</span></button>`,
          )
          .join('')}</div>
        <div><div class="wz-add"><span class="wz-ic">${ico('plus', 18, 2.2)}</span><input data-wz="newPot" value="${esc(wizard.newPot)}" placeholder="Own pot, e.g. Holiday" autocomplete="off" enterkeyhint="done"><button class="wz-addbtn" data-act="wzpotadd">Add</button></div></div>
        <p class="wz-note">${ico('info', 14, 2)}<span>No pot is fine too. Under Wealth you can add some and move money at any time.</span></p>`,
    'Continue',
  );
}
function balanceStep() {
  const sums = wizardSums(),
    lastMonth = monthName(addM(CUR, -1)),
    lastDay = new Date(+CUR.slice(0, 4), +CUR.slice(5, 7) - 1, 0).getDate();
  const bar = (v, c) => (sums.income > 0 && v > 0 ? `<span style="flex:${v};background:var(${c})"></span>` : '');
  const potCount = wizard.pots.filter(p => p.on).length;
  return wizardFrame(
    `${wizardHead('Opening balance', `How much was in the account at the end of ${lastMonth}?`, 'The app uses it to project your balance to the end of the month. With a connected bank it closes each month itself.')}
        <div class="wz-big"><span class="wz-bl">Current account on ${lastDay} ${lastMonth}</span>
          <span class="wz-bi"><input data-wz="start" inputmode="decimal" value="${esc(wizard.start)}" placeholder="0" aria-label="Balance in euros"><span>€</span></span></div>
        <p class="wz-sub">Your month in the plan</p>
        <div class="wz-month">
          ${sums.income > 0 ? `<div class="wz-bar">${bar(sums.fixed, '--ink')}${bar(sums.budgeted, '--ink3')}${bar(Math.max(0, sums.rest), '--blue-h')}</div>` : ''}
          <div class="wz-mrow"><span>Income</span><b>${e0(sums.income)}</b></div>
          <div class="wz-mrow"><span><i style="background:var(--ink)"></i>Fixed costs</span><b>− ${e0(sums.fixed)}</b></div>
          <div class="wz-mrow"><span><i style="background:var(--ink3)"></i>Planned spending</span><b>− ${e0(sums.budgeted)}</b></div>
          <div class="wz-mrow last"><span><i style="background:var(--blue-h)"></i>Buffer</span><b class="${sums.rest < 0 ? 'neg' : ''}">${e0(sums.rest)}</b></div>
          <p class="wz-mnote">${sums.rest < 0 ? 'The plan exceeds your income. You can adjust it any time under Month.' : potCount ? `Plus ${potCount === 1 ? 'one pot' : `${potCount} pots`} as a memory aid.` : 'You can split the buffer into pots later.'}</p></div>`,
    wizard.demo ? 'View preview' : 'Start Haushaltsbuch',
    { skip: wizard.start ? '' : 'Continue without balance' },
  );
}
const STEPS = [welcomeStep, categoryStep, moneyStep, potStep, balanceStep];
const STEP_COUNT = STEPS.length;
const wizardPage = () => STEPS[wizard.step]();
function wizardCheck() {
  if (wizard.step !== 1) return '';
  const names = wizard.cats.filter(c => c.on).map(c => c.name.toLowerCase());
  if (!names.length) return 'Keep at least one category.';
  return new Set(names).size !== names.length ? 'Two categories have the same name.' : '';
}
export function wizardAct(action, button) {
  const i = +button.dataset.i;
  const scrollTop = ['wzsens', 'wzpot', 'wzcat', 'wzcatdel', 'wzcatadd', 'wzpotadd'].includes(action)
    ? (document.scrollingElement || document.documentElement).scrollTop
    : 0;
  switch (action) {
    case 'wzskip':
      wizard.start = '';
    // fall through
    case 'wznext':
      wizard.err = wizardCheck();
      if (wizard.err) {
        paintWizard();
        return;
      }
      if (wizard.step >= STEP_COUNT - 1) {
        finishWizard();
        return;
      }
      wizard.step++;
      break;
    case 'wzback':
      wizard.err = '';
      wizard.step = Math.max(0, wizard.step - 1);
      break;
    case 'wzcat':
      wizard.cats[i].on = !wizard.cats[i].on;
      wizard.err = '';
      break;
    case 'wzsens':
      wizard.cats[i].sens = !wizard.cats[i].sens;
      break;
    case 'wzcatdel':
      wizard.cats.splice(i, 1);
      break;
    case 'wzcatadd': {
      const n = wizard.newCat.trim().slice(0, 40);
      if (!n) return;
      if (wizard.cats.some(c => c.name.toLowerCase() === n.toLowerCase())) {
        wizard.err = `${n} already exists.`;
        break;
      }
      wizard.cats.push({ id: newId('c'), name: n, icon: 'tag', on: true, sens: false, a: '', custom: true });
      wizard.newCat = '';
      wizard.err = '';
      break;
    }
    case 'wzpot':
      wizard.pots[i].on = !wizard.pots[i].on;
      break;
    case 'wzpotadd': {
      const n = wizard.newPot.trim().slice(0, 40);
      if (!n) return;
      wizard.pots.push({ name: n, icon: 'case', note: '', on: true });
      wizard.newPot = '';
      break;
    }
  }
  paintWizard();
  if (scrollTop) (document.scrollingElement || document.documentElement).scrollTop = scrollTop;
}
/** Input without redrawing (focus stays), only the sums follow */
export function wizardInput(input) {
  if (input.dataset.wz) wizard[input.dataset.wz] = input.value;
  if (input.dataset.wzc) wizard.cats[+input.dataset.wzc].a = input.value;
  const sums = wizardSums(),
    show = (id, v) => {
      const el = document.getElementById(id);
      if (el) el.textContent = v;
    };
  show('wz-vari', e0(sums.budgeted));
  show('wz-left', e0(sums.income - sums.fixed));
  const skip = document.querySelector('.wz-skip');
  if (skip) skip.style.display = wizard.start.trim() ? 'none' : '';
}
/** Profile from the answers; same shape as a grown profile */
function wizardProfile() {
  const plan = a => ({ stages: [{ from: CUR, a: wizardAmount(a) }], outliers: [] });
  const cats = wizard.cats
    .filter(c => c.on)
    .map(c => ({ id: c.id, name: c.name, icon: c.icon, archived: false, sens: c.sens }));
  const items = [
    ['p_gehalt', 'in', 'Net income', wizard.inc, +wizard.day || 28],
    ['p_sonst', 'in', 'Other income', wizard.other, 1],
    ['p_wohnen', 'fix', 'Housing', wizard.housing, 1],
    ['p_vers', 'fix', 'Insurance', wizard.insurance, 1],
    ['p_abos', 'fix', 'Subscriptions and phone', wizard.subscriptions, 1],
    ['p_sparen', 'save', 'Saving', '', 1],
  ].map(([id, g, name, a, day]) => ({ id, g, name, day, plan: plan(a) }));
  const actual = wizard.start.trim() ? { [addM(CUR, -1)]: parseAmount(wizard.start) } : {};
  return {
    schema: SCHEMA,
    setup: TODAY,
    cats,
    plans: Object.fromEntries(wizard.cats.filter(c => c.on).map(c => [c.id, plan(c.a)])),
    items,
    loans: [],
    pots: wizard.pots.filter(p => p.on).map(p => ({ id: newId('t'), name: p.name, icon: p.icon, nw: false })),
    potTx: [],
    rules: {},
    actual,
    reserve: 0,
  };
}
function finishWizard() {
  const demo = wizard.demo,
    profile = wizardProfile();
  document.body.classList.remove('wizard');
  wizard = null;
  init({ profile, tx: [], pending: [], version: 0, sync: null, bal: [] });
  try {
    localStorage.setItem(SEEN_KEY, VERSION);
  } catch {
    /* private mode */
  }
  if (!demo) Store.saveProfile();
  location.hash = '#account';
  route();
  toast(demo ? 'Preview: nothing saved' : 'All set up. Welcome.');
}
