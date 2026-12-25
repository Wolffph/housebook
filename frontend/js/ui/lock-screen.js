/** The lock screen of index.html: start, sign-in and errors that block the app. */
import { autoMessage, setAutoMessage } from '../sheets/confirm.js';
import { view } from './dom.js';
import { toast } from './toast.js';

/** Kept to bring the screen back after it was removed */
const LOCK_HTML = document.getElementById('lock').outerHTML;
/** Show the lock screen even if the app was already open (e.g. sign-in rejected) */
export function showLockScreen(text, label, onClick) {
  if (!document.getElementById('lock')) document.body.insertAdjacentHTML('afterbegin', LOCK_HTML);
  document.getElementById('lock').classList.remove('gone');
  updateLockScreen(text, label, onClick);
}
export function unlockUI() {
  const screen = document.getElementById('lock');
  if (!screen || screen.classList.contains('gone')) return;
  screen.classList.add('gone');
  setTimeout(() => {
    if (screen.classList.contains('gone')) screen.remove();
  }, 400);
  view.focus({ preventScroll: true });
  if (autoMessage) {
    setTimeout(() => toast(autoMessage), 500);
    setAutoMessage('');
  }
}
/** Sets text and button of the lock screen, if it is there; without onClick the button is disabled */
export function updateLockScreen(text, label, onClick, info = '') {
  const screen = document.getElementById('lock');
  if (!screen) return;
  screen.querySelector('p').textContent = text;
  const button = document.getElementById('unlock');
  button.disabled = !onClick;
  button.onclick = onClick;
  button.querySelector('span').textContent = label;
  document.getElementById('lockinfo').textContent = info;
}
