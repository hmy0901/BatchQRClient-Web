import { randomHex } from './crypto.js';

const OAUTH_STATE_KEY = 'bqr_google_oauth_state';

/**
 * Pure standard Google OAuth 2.0 Implicit Redirect Flow (zero external CDN script).
 * Works cleanly inside iOS Safari and standalone PWA.
 */
export function startGoogleOAuthRedirect(clientId) {
  const cleanClientId = String(clientId || '').trim();
  if (!cleanClientId) {
    throw new Error('請先設定 Google OAuth 2.0 Web Client ID，或使用下方直接輸入 Gmail 模式');
  }
  const state = randomHex(12);
  window.sessionStorage.setItem(OAUTH_STATE_KEY, state);

  const redirectUri = `${window.location.origin}${window.location.pathname}`;
  const params = new URLSearchParams({
    client_id: cleanClientId,
    redirect_uri: redirectUri,
    response_type: 'token',
    scope: 'openid email profile',
    prompt: 'select_account',
    state
  });

  window.location.assign(`https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`);
}

/**
 * Parses #access_token=... returned by Google OAuth redirect and verifies email via Google UserInfo API.
 */
export async function consumeGoogleOAuthCallback() {
  const hash = window.location.hash || '';
  if (!hash.includes('access_token=')) return null;

  const params = new URLSearchParams(hash.replace(/^#/, ''));
  const accessToken = params.get('access_token');
  const returnedState = params.get('state');
  const expectedState = window.sessionStorage.getItem(OAUTH_STATE_KEY);

  // Clean hash from address bar immediately
  window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
  window.sessionStorage.removeItem(OAUTH_STATE_KEY);

  if (!accessToken) return null;
  if (expectedState && returnedState && expectedState !== returnedState) {
    throw new Error('Google 登入狀態驗證不符 (state mismatch)');
  }

  const resp = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
    headers: { Authorization: `Bearer ${accessToken}` }
  });
  if (!resp.ok) {
    throw new Error(`無法取得 Google 帳號資訊：HTTP ${resp.status}`);
  }
  const info = await resp.json();
  const email = String(info.email || '').trim().toLowerCase();
  if (!email) {
    throw new Error('Google 授權未回傳 Email');
  }
  return { email, name: info.name || '' };
}
