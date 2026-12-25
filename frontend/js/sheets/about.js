// Information sheets: about the AI, about the app, who sees the data, and what’s new after an update.

import { formatLongDay, isoDate } from '../core/dates.js';
import { appMode, config, state } from '../core/state.js';
import { esc, markdownToHtml } from '../core/text.js';
import { VERSION } from '../core/version.js';
import { Auth } from '../sync/auth.js';
import { registerActions } from '../ui/actions.js';
import { listRow } from '../ui/components.js';
import { ico } from '../ui/icons.js';
import { draft, head, setDraft, showSheet } from '../ui/sheet.js';
import { toast } from '../ui/toast.js';
import { aiExampleRows } from './insights.js';

/* ---------- the AI ---------- */

/** The read-only tools of the AI, for display. The backend runs them; a test checks that the names match. */
export const TOOLS = [
  {
    name: 'month_overview',
    label: 'Month overview',
    description:
      'Plan and actual per category (with a yearly budget also the state within the year), income, fixed costs, saving (closed months according to the bank, otherwise plan), advances and refunds without a category, and balance at month end.',
  },
  {
    name: 'balances',
    label: 'Balances',
    description: 'Balance at month end for a period, closed months according to the bank, otherwise by plan.',
  },
  {
    name: 'transactions',
    label: 'Transactions',
    description:
      'Individual transactions of a month: date, amount, category, merchant name without note. Sensitive categories only as a monthly total.',
  },
  {
    name: 'plan',
    label: 'Planning',
    description: 'Stages and one-offs of the plan per category and for income, fixed costs and saving.',
  },
  {
    name: 'loans',
    label: 'Loans',
    description:
      'Remaining debt, instalment, interest rate, extra repayments, remaining interest and expected payoff date per loan.',
  },
  { name: 'pots', label: 'Pots', description: 'Current balances of pots such as holiday account and reserves.' },
];
const AI_PROVIDERS = {
  qwen: 'Alibaba Cloud (Qwen)',
  anthropic: 'Anthropic',
  amazon: 'Amazon',
  openai: 'OpenAI',
  moonshotai: 'Moonshot AI',
  mistral: 'Mistral AI',
  meta: 'Meta',
  deepseek: 'DeepSeek',
  zai: 'Z.AI',
  minimax: 'MiniMax',
  nvidia: 'NVIDIA',
};
/** Model ID → [name, rough cost per monthly review] */
const AI_NAMES = { 'qwen.qwen3-235b-a22b-2507-v1:0': ['Qwen3 235B A22B 2507', 'about 0.1 cents'] };
/** Where Bedrock processes, by the region prefix of the model ID */
const REGIONS = { global: 'worldwide (global profile)', eu: 'in EU regions' };
/** The model of config.json (insightsModel: a Bedrock model ID, possibly with an eu./global. prefix) */
function aiModel() {
  const id = (config && config.insightsModel) || '';
  if (!id) return null;
  const scope = (id.match(/^(eu|global|us|apac)\./) || [])[1];
  const base = scope ? id.slice(scope.length + 1) : id;
  const [name, cost] = AI_NAMES[base] || [base, ''];
  const vendor = base.split('.')[0];
  return {
    id,
    name,
    cost,
    provider: AI_PROVIDERS[vendor] || vendor,
    where: REGIONS[scope] || 'only in Frankfurt (eu-central-1)',
  };
}
/** A list row with a value and what it is */
const valueRow = (value, label) => listRow({ t: esc(value), s: label });
export function openAiInfo() {
  const m = aiModel();
  setDraft({ type: 'info' });
  showSheet(`${head('About the AI', 'Done')}
  ${
    m
      ? `<h2>Monthly review</h2>${valueRow(m.name, 'Model')}${valueRow(m.provider, 'Provider')}${valueRow(`Amazon Bedrock, ${m.where}`, 'Processing')}${valueRow(`read-only, ${TOOLS.length} tools`, 'Access')}${m.cost ? valueRow(`${m.cost} per review`, 'Cost, roughly') : ''}
  <h2>Bank sync</h2>${valueRow(m.name, 'Model, same as for the review')}${valueRow('Merchant name, amount, direction and your previous choice for the merchant', 'What the AI sees')}${valueRow('Only a suggestion from your categories; you confirm it yourself', 'What it may do')}
  <p class="hint">The models run in your AWS account via Amazon Bedrock. ID: <code>${esc(m.id)}</code></p>`
      : '<p class="lede">No AI is connected in the preview.</p>'
  }
  <h2>How the AI sees a transaction</h2>
  <p class="lede">The AI sees the merchant name, but no notes. Sensitive categories such as Health appear only as monthly totals.</p>
  ${aiExampleRows()}`);
}
function modeLabel() {
  if (appMode !== 'live') return 'Preview with made-up data';
  return Auth.claims().hb_tenant ? 'Live, own backend' : 'Live, with your AWS account';
}
export function openAppInfo() {
  setDraft({ type: 'info' });
  const commit = config && config.commit ? config.commit.slice(0, 7) : '';
  const lastSync = state.sync && state.sync.at ? formatLongDay(isoDate(new Date(state.sync.at * 1000))) : '';
  showSheet(`${head('About the app')}
  ${valueRow(VERSION, 'Version')}${commit ? valueRow(commit, 'Repository commit') : ''}${valueRow(modeLabel(), 'Mode')}${lastSync ? valueRow(lastSync, 'Last bank sync') : ''}
  <p class="hint">The AI and Claude only read and never change anything. Notes stay private; of sensitive categories they see only the monthly total.</p>
  <button class="btn wide" data-act="aiinfo" style="margin-top:14px">About the AI</button>`);
}
/* ---------- your data ---------- */
export function openPrivacy() {
  setDraft({ type: 'info' });
  const ownBackend = appMode === 'live' && Auth.claims().hb_tenant;
  const row = (title, text) => listRow({ t: title, s: text });
  showSheet(`${head('Who sees your data')}
  <h2 class="statement">Only you, with your sign-in</h2>
  ${row('Own backend', 'Each person has their own database, key and backups. Your sign-in opens only your backend. This is checked twice, at the API and in the function behind it.')}
  ${row('AI analysis', 'Reads merchant names and amounts, no notes. Sensitive categories only as a monthly total. The model runs on AWS in Frankfurt and doesn’t learn from your data.')}
  ${row('Bank', 'Read-only through Enable Banking, with your own application. Consent lasts 180 days and can be revoked at the bank at any time.')}
  ${row('On this iPhone', 'The last snapshot is kept on the device, so the app is there instantly, even offline. The device lock protects it; signing out deletes it.')}
  ${row('Operation', `${ownBackend ? 'The app runs in the operator’s AWS account.' : 'The app runs in your AWS account.'} In the app, nobody but you sees your transactions. An administrator of the AWS account could change permissions. Every such change is recorded in the account’s log, called CloudTrail.`)}
  ${row('Deletion', 'On request your backend is deleted completely. Without the key, the backups become unreadable too.')}
  <button class="btn wide" data-act="exportall" style="margin-top:18px">Export all my data</button>`);
}
/* ---------- what’s new, from CHANGELOG.md ---------- */

/** localStorage key: the version whose news were last seen */
export const SEEN_KEY = 'hb.seen';
/** CHANGELOG.md: “## 1.2.0 · Title · Date”, below it “### New|Better|Fixed” with bullet points */
function parseChangelog(markdown) {
  const releases = [];
  let release = null,
    group = null;
  markdown.split('\n').forEach(line => {
    const heading = line.match(/^##\s+(\d+\.\d+\.\d+)\s*(?:·\s*(.*?))?\s*(?:·\s*(.+))?$/);
    if (heading) {
      release = { v: heading[1], title: (heading[2] || '').trim(), date: (heading[3] || '').trim(), groups: [] };
      group = null;
      releases.push(release);
      return;
    }
    const subheading = line.match(/^###\s+(.+)/);
    if (subheading && release) {
      group = { name: subheading[1].trim(), items: [] };
      release.groups.push(group);
      return;
    }
    const bullet = line.match(/^[-*]\s+(.+)/);
    if (bullet && release) {
      if (!group) {
        group = { name: '', items: [] };
        release.groups.push(group);
      }
      group.items.push(bullet[1]);
    }
  });
  return releases;
}
/** '1.2.3' → 1002003, to compare versions */
const versionNumber = v => v.split('.').reduce((sum, part) => sum * 1000 + (+part || 0), 0);
const versionShort = v => v.replace(/\.0$/, '');
const releaseBody = release =>
  release.groups
    .map(
      g =>
        `${g.name ? `<p class="news-g">${esc(g.name)}</p>` : ''}<ul>${g.items.map(i => `<li>${markdownToHtml(i).replace(/^<p>|<\/p>$/g, '')}</li>`).join('')}</ul>`,
    )
    .join('');
/** All releases, or with `since` those after that version up to the running one */
async function openNews(since) {
  let list = [];
  try {
    const response = await fetch('changelog.md', { cache: 'no-store' });
    if (response.ok) list = parseChangelog(await response.text());
  } catch {
    /* offline */
  }
  if (since)
    list = list.filter(x => versionNumber(x.v) > versionNumber(since) && versionNumber(x.v) <= versionNumber(VERSION));
  if (!list.length) {
    if (!since) toast('No change list found');
    return;
  }
  setDraft({ type: 'info' });
  const [first, ...rest] = list;
  showSheet(`${head(since ? 'New in the app' : 'What’s new')}
  <div class="news">
    <p class="news-v">Version ${esc(versionShort(first.v))}${first.date ? `, ${esc(first.date)}` : ''}</p>
    <h2 class="statement" style="margin-top:2px">${esc(first.title || 'New in this version')}</h2>
    ${releaseBody(first)}
    ${rest
      .slice(0, 8)
      .map(
        x =>
          `<details class="news-old"><summary><span><b>${esc(x.title || `Version ${versionShort(x.v)}`)}</b><span>Version ${esc(versionShort(x.v))}${x.date ? `, ${esc(x.date)}` : ''}</span></span>${ico('down', 18, 2)}</summary>${releaseBody(x)}</details>`,
      )
      .join('')}
  </div>`);
}
/** After an update, show once what was added. Without a marker (app older than this): the current version only. */
export function newsAfterUpdate() {
  let seen;
  try {
    seen = localStorage.getItem(SEEN_KEY);
    localStorage.setItem(SEEN_KEY, VERSION);
  } catch {
    return;
  }
  if (seen === VERSION) return;
  setTimeout(() => {
    if (!draft) openNews(seen || previousVersion());
  }, 600);
}
/** A version just below the running one */
const previousVersion = () => {
  const [major, minor, patch] = VERSION.split('.').map(Number);
  if (patch) return `${major}.${minor}.${patch - 1}`;
  return minor ? `${major}.${minor - 1}.999` : `${major - 1}.999.999`;
};

registerActions({
  aiinfo: () => openAiInfo(),
  appinfo: () => openAppInfo(),
  news: () => openNews(),
  privacy: () => openPrivacy(),
});
