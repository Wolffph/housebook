/** The short notice at the bottom of the screen, optionally with Undo. */
import { esc } from '../core/text.js';
import { ico } from './icons.js';

let toastTimer;
export let lastMessage = '';
export let undoAction = null;
export const setLastMessage = value => (lastMessage = value);
export const setUndoAction = value => (undoAction = value);
/** Shows a notice; with onUndo it offers Undo and stays longer */
export function toast(message, onUndo) {
  const t = document.getElementById('toast');
  lastMessage = message;
  undoAction = onUndo || null;
  t.innerHTML = `${ico('check', 20, 2)}<span>${esc(message)}</span>${onUndo ? '<button data-act="undo">Undo</button>' : ''}`;
  t.classList.toggle('act', !!onUndo);
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(
    () => {
      t.classList.remove('show');
      undoAction = null;
    },
    onUndo ? 5000 : 2600,
  );
}
