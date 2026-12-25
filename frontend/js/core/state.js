/** The app’s shared state: the loaded data (`state`), settings around it and the profile of a new person. */
import { CUR } from './dates.js';
import { SCHEMA } from './migrations.js';
import { nameHits } from './text.js';
import { catOf } from '../model/items.js';

/** The profile as loaded: fields the app does not know are saved again unchanged */
export let loadedProfile = {};
export let config = null;
export let appMode = 'live';
export const setLoadedProfile = value => (loadedProfile = value);
export const setConfig = value => (config = value);
export const setAppMode = value => (appMode = value);
let BUDGET_MONTHS = [];
export let PLAN_MONTHS = [];
export const setBudgetMonths = value => (BUDGET_MONTHS = value);
export const setPlanMonths = value => (PLAN_MONTHS = value);
export const DEFAULT_CATEGORY_NAMES = {
  lm: 'Groceries',
  rc: 'Restaurants',
  hd: 'Household',
  gk: 'Health',
  mo: 'Transport',
  fh: 'Leisure',
  ak: 'Purchases',
};
/** Pots of the loaded profile; these are the ones a new person starts with */
export let POTS = [
  { id: 'urlaub', name: 'Holiday account', icon: 'case' },
  { id: 'auto', name: 'Car account', icon: 'mo' },
  { id: 'nk', name: 'Service charge reserve', icon: 'hd' },
  { id: 'depot', name: 'Investments', icon: 'trend' },
];
export const setPots = value => (POTS = value);
/** Default for old profiles: which saving item flows into which pot, which pots count towards wealth */
export const SAVE_POT_DEFAULT = { p_urlaub: 'urlaub', p_depot: 'depot' },
  NET_WORTH_POTS_DEFAULT = ['depot', 'nk'];
let idCounter = 0;
/** New id with a type prefix, unique on this device */
export const newId = prefix => prefix + Date.now().toString(36) + (idCounter++).toString(36);
export let state = null;
export let migrationNote = false;
export const setState = value => (state = value);
export const setMigrationNote = value => (migrationNote = value);
/** Merchants that the bank books under another name */
const ALIASES = [[/takeaway/i, 'Lieferando']];
/** The better name for a merchant, or null if the name stays */
export const merchantAlias = name => {
  const alias = ALIASES.find(([pattern]) => pattern.test(name || ''));
  return alias && name !== alias[1] ? alias[1] : null;
};
/** Id of the category’s first subcategory whose keywords match the merchant name, otherwise '' */
export const subcategoryFor = (categoryId, name) =>
  ((catOf(categoryId).subs || []).find(sub => sub.match && nameHits(sub.match, name)) || {}).id || '';
const DEFAULT_ITEMS = [
  ['p_gehalt', 'in', 'Base salary'],
  ['p_var', 'in', 'Variable pay'],
  ['p_bonus', 'in', 'Bonus'],
  ['p_sonst', 'in', 'Other income'],
  ['p_wohnen', 'fix', 'Housing'],
  ['p_vers', 'fix', 'Insurance'],
  ['p_abos', 'fix', 'Subscriptions & phone'],
  ['p_urlaub', 'save', 'Holiday reserve'],
  ['p_depot', 'save', 'Investment plan'],
];
export function emptyProfile() {
  const emptyPlan = () => ({ stages: [{ from: CUR, a: 0 }], outliers: [] });
  return {
    schema: SCHEMA,
    cats: Object.keys(DEFAULT_CATEGORY_NAMES).map(id => ({
      id,
      name: DEFAULT_CATEGORY_NAMES[id],
      icon: id,
      archived: false,
      sens: id === 'gk',
    })),
    plans: Object.fromEntries(Object.keys(DEFAULT_CATEGORY_NAMES).map(id => [id, emptyPlan()])),
    items: DEFAULT_ITEMS.map(([id, g, name]) => ({ id, g, name, plan: emptyPlan() })),
    loans: [],
    pots: POTS,
    potTx: [],
    rules: {},
    actual: {},
  };
}
/** Everything init() sets, to put it back after a calculation on other data (sync/sync.js) */
export const captureModel = () => [state, POTS, loadedProfile, migrationNote, BUDGET_MONTHS, PLAN_MONTHS];
export function restoreModel(before) {
  [state, POTS, loadedProfile, migrationNote, BUDGET_MONTHS, PLAN_MONTHS] = before;
}
