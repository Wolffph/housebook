/**
 * The sheet, the window that slides up from the bottom (transaction, split, plan, pots and so on): opening, header,
 * footer and closing.
 */
import { registerActions } from './actions.js';
import { roundButton } from './components.js';
import { backdrop, sheetEl } from './dom.js';

/** What the open sheet edits; {type, …}, null while none is open */
export let draft = null;
export const setDraft = value => (draft = value);
/**
 * Set while you come from confirming (also in its sub-sheets): the open transaction, the chosen category and how to go
 * on (sorting.js, openCheck)
 */
export let check = null;
export const setCheck = value => (check = value);
/** Sheets with nothing to save close with “Done” */
const VIEW_ONLY = new Set(['pot', 'info', 'catlist', 'merchants', 'merchant', 'datasheet', 'banklink', 'push']);
/** Close labels shown as an X; anything that says more (“Back”, “Leave it”) is shown as text */
const X_LABELS = new Set(['Done', 'Cancel', 'Close']);
/** Header of a sheet. title is ready-made HTML; closeAttrs says what the button on the right does (otherwise close) */
export const head = (
  title,
  closeLabel = draft && VIEW_ONLY.has(draft.type) ? 'Done' : 'Cancel',
  closeAttrs = 'data-act="close"',
) =>
  `<div class="sheet-head"><h2 id="sheet-title">${title}</h2>${X_LABELS.has(closeLabel) ? roundButton('x', closeLabel, closeAttrs) : `<button class="pill" ${closeAttrs}>${closeLabel}</button>`}</div>`;
/** Buttons at the bottom edge of the sheet, even when the content above scrolls */
export const footer = (html, margin = '') =>
  `<div style="position:sticky;z-index:1;bottom:calc(-20px - env(safe-area-inset-bottom,0px));margin:${margin || '0'} -20px 0;padding:1px 20px 4px;background:var(--bg)">${html}</div>`;
/** While a sheet is open, a toast at the bottom would cover its buttons: so it sits at the top */
function toastTop(on) {
  const t = document.getElementById('toast');
  t.style.top = on ? 'calc(env(safe-area-inset-top, 0px) + 8px)' : '';
  t.style.bottom = on ? 'auto' : '';
}
/** Type of the draft shown last */
let shownType;
/** A new sheet starts at the top, the same one redrawn stays where it was */
export function showSheet(html, focusSelector) {
  const isNewSheet = !sheetEl.classList.contains('show') || shownType !== (draft && draft.type);
  shownType = draft && draft.type;
  sheetEl.innerHTML = html;
  sheetEl.style.transform = sheetEl.style.transition = '';
  if (isNewSheet) sheetEl.scrollTop = 0;
  toastTop(true);
  sheetEl.classList.add('show');
  document.documentElement.classList.add('sheet-open');
  sheetEl.setAttribute('aria-hidden', 'false');
  backdrop.classList.add('show');
  if (focusSelector)
    setTimeout(() => {
      const field = sheetEl.querySelector(focusSelector);
      if (field) field.focus({ preventScroll: true });
    }, 60);
}
export function closeSheet() {
  check = null;
  toastTop(false);
  document.documentElement.classList.remove('sheet-open');
  sheetEl.style.transform = sheetEl.style.transition = '';
  sheetEl.classList.remove('show');
  sheetEl.setAttribute('aria-hidden', 'true');
  backdrop.classList.remove('show');
  if (document.activeElement && sheetEl.contains(document.activeElement)) document.activeElement.blur();
  draft = null;
}
/** Pulling down on the header closes the sheet; if you don’t pull far enough, it springs back */
let pull = null;
sheetEl.addEventListener('pointerdown', e => {
  if (e.target.closest('.sheet-head') && !e.target.closest('button')) pull = { y: e.clientY, at: Date.now(), dy: 0 };
});
document.addEventListener('pointermove', e => {
  if (!pull) return;
  pull.dy = Math.max(0, e.clientY - pull.y);
  sheetEl.style.transition = 'none';
  sheetEl.style.transform = `translate(-50%, ${pull.dy}px)`;
});
const endSheetDrag = e => {
  if (!pull) return;
  const { dy, at } = pull;
  pull = null;
  sheetEl.style.transition = sheetEl.style.transform = '';
  if (e.type === 'pointerup' && (dy > 90 || (dy > 24 && dy / (Date.now() - at) > 0.5))) closeSheet();
};
document.addEventListener('pointerup', endSheetDrag);
document.addEventListener('pointercancel', endSheetDrag);

registerActions({
  close: () => closeSheet(),
});
