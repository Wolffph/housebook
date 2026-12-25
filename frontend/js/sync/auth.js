/**
 * Sign-in via Cognito Managed Login (authorization code + PKCE) with email and password.
 * Face ID when opening the app is separate from it (app-lock.js).
 */
export const Auth = (() => {
  const TOKENS_KEY = 'hb.tokens';
  const PKCE_KEY = 'hb.pkce';
  let config = null;
  let tokens = null;
  let refreshing = null;
  const b64url = buf =>
    btoa(String.fromCharCode(...new Uint8Array(buf)))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
  const random = n => b64url(crypto.getRandomValues(new Uint8Array(n)));
  function loadTokens() {
    try {
      tokens = JSON.parse(localStorage.getItem(TOKENS_KEY));
    } catch {
      tokens = null;
    }
  }
  /** Remembers the tokens; null signs out */
  function saveTokens(newTokens) {
    tokens = newTokens;
    try {
      newTokens ? localStorage.setItem(TOKENS_KEY, JSON.stringify(newTokens)) : localStorage.removeItem(TOKENS_KEY);
    } catch {
      /* private mode */
    }
  }
  const decodeJwt = jwt =>
    JSON.parse(decodeURIComponent(escape(atob(jwt.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')))));
  /** Email address from the ID token, for display only (the access token has just an internal ID as username) */
  const emailFrom = idToken => {
    try {
      return idToken ? String(decodeJwt(idToken).email || '') : '';
    } catch {
      return '';
    }
  };
  /** Trades a code or refresh token at Cognito for new tokens and stores them */
  async function requestTokens(params) {
    const r = await fetch(`https://${config.authDomain}/oauth2/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      signal: AbortSignal.timeout(10000),
      body: new URLSearchParams({ client_id: config.clientId, ...params }),
    });
    if (!r.ok) {
      // Pass on Cognito’s reason, e.g. invalid_grant or an error of the login trigger
      let why = '';
      try {
        const j = await r.json();
        why = [j.error, j.error_description].filter(Boolean).join(': ');
      } catch {
        /* no JSON */
      }
      const e = new Error(why || `HTTP ${r.status}`);
      e.status = r.status;
      throw e;
    }
    const granted = await r.json();
    // Signed out while refreshing: write nothing back
    if (params.grant_type === 'refresh_token' && !tokens) return;
    saveTokens({
      access_token: granted.access_token,
      refresh_token: granted.refresh_token || (tokens && tokens.refresh_token),
      expires_at: Date.now() + granted.expires_in * 1000,
      email: emailFrom(granted.id_token) || (tokens && tokens.email) || '',
    });
  }
  return {
    /** config: config.json (authDomain, clientId, appUrl, apiUrl, scopes) */
    configure(appConfig) {
      config = appConfig;
      loadTokens();
    },
    /** Access token that is still valid for at least 30 seconds, or null */
    token() {
      return tokens && tokens.expires_at > Date.now() + 30000 ? tokens.access_token : null;
    },
    // Signed in is whoever has a valid token or can refresh one; this needs no network
    isSignedIn() {
      return !!(tokens && (tokens.refresh_token || this.token()));
    },
    // Claims from the access token, only for display and choosing the API; verification happens in the backend
    claims() {
      try {
        return decodeJwt(tokens.access_token);
      } catch {
        return {};
      }
    },
    sub() {
      return this.claims().sub || '';
    },
    // Display name: the email address from the ID token; older sessions have it after the next refresh
    user() {
      return (tokens && tokens.email) || '';
    },
    // Test person: the login gives the main account its name (hb_test) and its API (hb_test_api) if it is switched on
    // in the main stack. It is chosen only for this tab (/?person=<name> or Settings).
    testName() {
      return this.claims().hb_test || '';
    },
    usingTest() {
      const testName = this.testName();
      try {
        return !!testName && sessionStorage.getItem('hb.person') === testName;
      } catch {
        return false;
      }
    },
    // Own backend: the login writes the API of further persons into the token as hb_api. Only addresses under the app
    // domain count; without the claim it stays with the API from config.json (main account).
    api() {
      const claims = this.claims();
      const appHost = new URL(config.appUrl).host;
      const ownApiOrigin = address => {
        try {
          const url = new URL(address);
          const isOwn = url.protocol === 'https:' && url.host.endsWith(`.${appHost}`) && url.pathname === '/';
          return isOwn ? url.origin : null;
        } catch {
          return null;
        }
      };
      if (this.usingTest()) {
        const testApi = ownApiOrigin(claims.hb_test_api);
        if (!testApi) throw new Error('Test person without a valid API');
        return testApi;
      }
      return ownApiOrigin(claims.hb_api) || config.apiUrl;
    },
    // true: refreshed. false: Cognito rejects (400/401), the sign-in is gone. Network errors, timeouts and 5xx
    // throw (network: true); the sign-in stays. Several requests share one refresh.
    refresh() {
      if (!tokens || !tokens.refresh_token) return Promise.resolve(false);
      if (!refreshing)
        refreshing = requestTokens({ grant_type: 'refresh_token', refresh_token: tokens.refresh_token })
          .then(
            () => !!tokens,
            error => {
              if (error.status === 400 || error.status === 401) {
                saveTokens(null);
                return false;
              }
              const offline = new Error('offline');
              offline.network = true;
              throw offline;
            },
          )
          .finally(() => {
            refreshing = null;
          });
      return refreshing;
    },
    async login() {
      const verifier = random(32),
        state = random(16);
      const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
      sessionStorage.setItem(PKCE_KEY, JSON.stringify({ verifier, state }));
      const url = new URL(`https://${config.authDomain}/oauth2/authorize`);
      url.search = new URLSearchParams({
        response_type: 'code',
        client_id: config.clientId,
        redirect_uri: `${config.appUrl}/`,
        scope: config.scopes,
        code_challenge: challenge,
        code_challenge_method: 'S256',
        state,
      }).toString();
      location.assign(url.toString());
    },
    // Only our own login stores PKCE; a ?code without PKCE comes from elsewhere (bank consent)
    expectsRedirect() {
      return !!sessionStorage.getItem(PKCE_KEY);
    },
    async handleRedirect() {
      const params = new URLSearchParams(location.search);
      const saved = JSON.parse(sessionStorage.getItem(PKCE_KEY) || '{}');
      if (params.has('error') && saved.state) {
        history.replaceState(null, '', location.pathname + location.hash);
        sessionStorage.removeItem(PKCE_KEY);
        throw new Error([params.get('error'), params.get('error_description')].filter(Boolean).join(': '));
      }
      if (!params.has('code')) return;
      history.replaceState(null, '', location.pathname + location.hash);
      sessionStorage.removeItem(PKCE_KEY);
      if (!saved.state || params.get('state') !== saved.state) throw new Error('state does not match');
      await requestTokens({
        grant_type: 'authorization_code',
        code: params.get('code'),
        code_verifier: saved.verifier,
        redirect_uri: `${config.appUrl}/`,
      });
    },
    logout() {
      saveTokens(null);
      location.assign(
        `https://${config.authDomain}/logout?client_id=${encodeURIComponent(config.clientId)}&logout_uri=${encodeURIComponent(`${config.appUrl}/`)}`,
      );
    },
  };
})();
