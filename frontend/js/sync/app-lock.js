/**
 * App lock with Face ID: a local passkey for this device only; locks on start and after 5 minutes in the background.
 */
import { appMode } from '../core/state.js';
import { rerender } from '../router.js';
import { registerActions } from '../ui/actions.js';
import { ico } from '../ui/icons.js';
import { toast } from '../ui/toast.js';

const LOCK_KEY = 'hb.lock';
const LOCK_AFTER = 5 * 60e3;
const toBase64Url = buffer =>
  btoa(String.fromCharCode(...new Uint8Array(buffer)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
const fromBase64Url = text => Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
/** This device’s passkey as {id, at}, null while the lock is off */
export const appLockCredential = () => {
  try {
    return JSON.parse(localStorage.getItem(LOCK_KEY));
  } catch {
    return null;
  }
};
let hiddenAt = 0;
let isLocked = false;
let wasLockedWhenHidden = false;
async function enableLock() {
  if (!window.PublicKeyCredential) {
    toast('This browser can’t do a Face ID lock');
    return;
  }
  try {
    const credential = await navigator.credentials.create({
      publicKey: {
        rp: { name: 'Haushaltsbuch', id: location.hostname },
        user: { id: crypto.getRandomValues(new Uint8Array(16)), name: 'Haushaltsbuch', displayName: 'App lock' },
        challenge: crypto.getRandomValues(new Uint8Array(32)),
        pubKeyCredParams: [
          { type: 'public-key', alg: -7 },
          { type: 'public-key', alg: -257 },
        ],
        authenticatorSelection: {
          authenticatorAttachment: 'platform',
          userVerification: 'required',
          residentKey: 'discouraged',
        },
        timeout: 60000,
        attestation: 'none',
      },
    });
    localStorage.setItem(LOCK_KEY, JSON.stringify({ id: toBase64Url(credential.rawId), at: Date.now() }));
    toast('Face ID is on');
    rerender();
  } catch {
    toast('Face ID wasn’t set up');
  }
}
/** Asks for Face ID; true if it succeeds or the lock is off */
async function verifyFace() {
  const passkey = appLockCredential();
  if (!passkey) return true;
  try {
    return !!(await navigator.credentials.get({
      publicKey: {
        challenge: crypto.getRandomValues(new Uint8Array(32)),
        rpId: location.hostname,
        allowCredentials: [{ type: 'public-key', id: fromBase64Url(passkey.id) }],
        userVerification: 'required',
        timeout: 60000,
      },
    }));
  } catch {
    return false;
  }
}
/** Covers the app; askNow asks for Face ID straight away */
export function showAppLock(askNow) {
  let el = document.getElementById('applock');
  if (!el) {
    el = document.createElement('div');
    el.id = 'applock';
    el.className = 'applock';
    el.innerHTML = `<div class="stairs" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i><i></i><i></i></div><h1>Haushaltsbuch</h1><p>Locked</p><button class="btn primary" data-act="unlockapp">${ico('face', 20, 2)}<span>Open with Face ID</span></button>`;
    document.body.appendChild(el);
  }
  isLocked = true;
  if (askNow) unlockApp();
}
function removeAppLock() {
  isLocked = false;
  const el = document.getElementById('applock');
  if (el) el.remove();
}
async function unlockApp() {
  if (await verifyFace()) removeAppLock();
}
document.addEventListener('visibilitychange', () => {
  if (!appLockCredential() || appMode !== 'live') return;
  if (document.hidden) {
    wasLockedWhenHidden = isLocked;
    hiddenAt = Date.now();
    showAppLock(false);
    return;
  }
  if (!wasLockedWhenHidden && Date.now() - hiddenAt < LOCK_AFTER) removeAppLock();
  else unlockApp();
});

registerActions({
  unlockapp: () => unlockApp(),
  lockon: () => enableLock(),
  lockoff: () =>
    verifyFace().then(ok => {
      if (ok) {
        localStorage.removeItem(LOCK_KEY);
        toast('Face ID is off');
        rerender();
      }
    }),
});
