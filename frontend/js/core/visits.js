/**
 * “Since your last visit”, remembered on this device only and separately for demo and test person: which transactions
 * and suggestions existed at the last opening and what balance the month was to end with (`account`, may be missing).
 * It is worked out once per app load, so that the block stays while switching back and forth.
 */
import { appMode } from './state.js';
import { Auth } from '../sync/auth.js';

export const visitKey = () => `hb.visit${appMode !== 'live' ? `.${appMode}` : ''}${Auth.usingTest() ? '.test' : ''}`;
export let lastVisit = null;
export const setLastVisit = value => (lastVisit = value);
