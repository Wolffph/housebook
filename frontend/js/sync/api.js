/** Calls to the backend. */
import { Auth } from './auth.js';

/** Time limit per request: on a weak network nothing should hang forever. The AI may take longer. */
const timeoutFor = path =>
  path.startsWith('/state') ? 20000 : path === '/insights' ? 60000 : /^\/(export|bank)/.test(path) ? 30000 : 15000;
/** Errors without a server response (dead spot, time limit, unreadable response) carry network: true */
const noResponse = () => {
  const error = new Error('offline');
  error.network = true;
  return error;
};
const httpError = status => {
  const error = new Error(`api ${status}`);
  error.status = status;
  return error;
};
export const Api = {
  /** JSON request with the access token. Throws with `status` (and `body`, if any) or with `network` */
  async request(method, path, body, isRetry) {
    let token = Auth.token();
    if (!token && (await Auth.refresh())) token = Auth.token();
    if (!token) {
      const error = new Error('signed out');
      error.status = 401;
      throw error;
    }
    let response;
    try {
      response = await fetch(Auth.api() + path, {
        method,
        headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(timeoutFor(path)),
      });
    } catch {
      throw noResponse();
    }
    // 403: the permission in the token doesn’t fit (e.g. after a group change). Fetch a fresh one once and retry.
    if (response.status === 403 && !isRetry && (await Auth.refresh())) return this.request(method, path, body, true);
    if (!response.ok) {
      const error = httpError(response.status);
      try {
        error.body = await response.json();
      } catch {
        /* empty */
      }
      throw error;
    }
    if (response.status === 204) return null;
    try {
      return await response.json();
    } catch {
      throw noResponse();
    }
  },
  get(path) {
    return this.request('GET', path);
  },
  put(path, body) {
    return this.request('PUT', path, body);
  },
  post(path, body) {
    return this.request('POST', path, body);
  },
  del(path) {
    return this.request('DELETE', path);
  },
};
