import { wizard, wizardAct, wizardInput } from './pages/setup.js';
import { ACTIONS, CHANGES, INPUTS, UNDOABLE } from './ui/actions.js';
import { backdrop } from './ui/dom.js';
import { closeSheet, draft } from './ui/sheet.js';
import { offerUndo, snapshot } from './ui/undo.js';

/** Taps and inputs: finds the handler that a module registered in ui/actions.js */

document.addEventListener('click', e => {
  const button = e.target.closest('[data-act]');
  if (!button) return;
  const name = button.dataset.act;
  if (name.startsWith('wz') && wizard) {
    wizardAct(name, button);
    return;
  }
  const before = UNDOABLE.has(name) ? snapshot() : null;
  ACTIONS[name]?.(button);
  if (before) offerUndo(before);
});

/** The setup has fields of its own. Otherwise by field id, for repeated fields without one by the type of the open sheet */
document.addEventListener('input', e => {
  const field = e.target;
  if (wizard && (field.dataset.wz || field.dataset.wzc)) wizardInput(field);
  else (INPUTS[field.id] ?? INPUTS[draft?.type])?.(field);
});
document.addEventListener('change', e => {
  const field = e.target;
  if (wizard && field.dataset.wz) wizardInput(field);
  else CHANGES[field.id || field.name]?.(field);
});

backdrop.addEventListener('click', closeSheet);
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && draft) closeSheet();
});
// iOS: no pinch zoom
document.addEventListener('gesturestart', e => e.preventDefault());
