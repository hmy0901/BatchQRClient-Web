import {
  DEFAULT_GITHUB_CLIENT_ID,
  DEFAULT_RELEASE_API_URL,
  EXPECTED_ADMIN_LOGIN
} from './constants.js';

const DEVICE_CODE_URL = 'https://github.com/login/device/code';
const ACCESS_TOKEN_URL = 'https://github.com/login/oauth/access_token';
const DEVICE_GRANT_TYPE = 'urn:ietf:params:oauth:grant-type:device_code';

async function postFormViaProxyOrDirect(targetUrl, formParams, corsProxyUrl = '', corsProxySecret = '') {
  const bodyStr = new URLSearchParams(formParams).toString();
  const proxy = String(corsProxyUrl || '').trim();

  if (proxy) {
    const headers = { 'Content-Type': 'application/json' };
    if (corsProxySecret) headers['X-Proxy-Key'] = corsProxySecret;
    const resp = await fetch(proxy, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        url: targetUrl,
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/x-www-form-urlencoded',
          'User-Agent': 'BatchQRClient-OAuth'
        },
        body: bodyStr,
        followRedirects: true
      })
    });
    if (!resp.ok) {
      throw new Error(`CORS 代理轉發失敗：HTTP ${resp.status}`);
    }
    const envelope = await resp.json();
    if (!envelope.ok && envelope.status >= 400) {
      throw new Error(`GitHub OAuth 回傳錯誤：HTTP ${envelope.status}`);
    }
    return JSON.parse(envelope.body || '{}');
  }

  // Direct attempt (note: github.com OAuth endpoints usually require CORS proxy from browser)
  let resp;
  try {
    resp = await fetch(targetUrl, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/x-www-form-urlencoded'
      },
      body: bodyStr
    });
  } catch {
    throw new Error(
      '瀏覽器 CORS 限制阻擋直接連線 github.com Device Flow。請先在「設定 → CORS 轉發代理網址」填入您部署的 Cloudflare Worker 網址，或改用下方「GitHub Personal Access Token」直接驗證主管理員。'
    );
  }
  if (!resp.ok) {
    throw new Error(`GitHub OAuth 失敗：HTTP ${resp.status}`);
  }
  return resp.json();
}

export async function requestGitHubDeviceCode(clientId, corsProxyUrl = '', corsProxySecret = '') {
  const cleanClientId = String(clientId || '').trim() || DEFAULT_GITHUB_CLIENT_ID;
  const json = await postFormViaProxyOrDirect(
    DEVICE_CODE_URL,
    { client_id: cleanClientId, scope: 'repo' },
    corsProxyUrl,
    corsProxySecret
  );
  const deviceCode = String(json.device_code || '').trim();
  const userCode = String(json.user_code || '').trim();
  const verificationUri = String(json.verification_uri || 'https://github.com/login/device').trim();
  const expiresInSec = Math.max(60, Number.parseInt(json.expires_in, 10) || 900);
  const intervalSec = Math.max(3, Number.parseInt(json.interval, 10) || 5);

  if (!deviceCode || !userCode) {
    const err = json.error_description || json.error || '回傳格式錯誤';
    throw new Error(`GitHub Device Flow 錯誤：${err}`);
  }
  return { deviceCode, userCode, verificationUri, expiresInSec, intervalSec };
}

export async function pollGitHubDeviceToken({
  clientId,
  device,
  corsProxyUrl = '',
  corsProxySecret = '',
  signal
}) {
  const cleanClientId = String(clientId || '').trim() || DEFAULT_GITHUB_CLIENT_ID;
  const expiresAtMs = Date.now() + device.expiresInSec * 1000;
  let intervalSec = device.intervalSec;

  while (Date.now() < expiresAtMs) {
    await sleepAbortable(intervalSec * 1000, signal);
    const json = await postFormViaProxyOrDirect(
      ACCESS_TOKEN_URL,
      {
        client_id: cleanClientId,
        device_code: device.deviceCode,
        grant_type: DEVICE_GRANT_TYPE
      },
      corsProxyUrl,
      corsProxySecret
    );

    const token = String(json.access_token || '').trim();
    if (token) {
      return verifyAdminGitHubToken(token);
    }

    const err = String(json.error || '');
    if (err === 'authorization_pending') {
      continue;
    } else if (err === 'slow_down') {
      intervalSec += 5;
      continue;
    } else if (err === 'expired_token') {
      throw new Error('驗證碼已過期，請重新登入');
    } else if (err === 'access_denied') {
      throw new Error('使用者已取消 GitHub 授權');
    } else {
      throw new Error(`GitHub 授權失敗：${json.error_description || err || '未知授權錯誤'}`);
    }
  }
  throw new Error('GitHub 授權等待逾時，請重試');
}

export async function verifyAdminGitHubToken(accessToken) {
  const token = String(accessToken || '').trim();
  if (!token) throw new Error('Token 不可為空');

  const userResp = await fetch('https://api.github.com/user', {
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`
    }
  });
  if (!userResp.ok) {
    throw new Error(`驗證 GitHub 使用者身分失敗：HTTP ${userResp.status}`);
  }
  const userJson = await userResp.json();
  const login = String(userJson.login || '').trim();
  if (!login) {
    throw new Error('無法取得 GitHub 使用者帳號名稱');
  }

  const isOwner = login.toLowerCase() === EXPECTED_ADMIN_LOGIN.toLowerCase();
  let hasRepoAdmin = isOwner;
  if (!isOwner) {
    const repoResp = await fetch('https://api.github.com/repos/hmy0901/BatchQRClient', {
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token}`
      }
    });
    if (repoResp.ok) {
      const repoJson = await repoResp.json();
      hasRepoAdmin = Boolean(repoJson.permissions?.admin);
    }
  }

  if (!hasRepoAdmin) {
    throw new Error(`帳號 @${login} 不具備管理員權限`);
  }
  return { accessToken: token, username: login };
}

export async function fetchLatestRelease(updateConfig) {
  const apiUrl = String(updateConfig.releaseApiUrl || '').trim() || DEFAULT_RELEASE_API_URL;
  const headers = { Accept: 'application/vnd.github+json' };
  const token = String(updateConfig.githubToken || '').trim();
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const resp = await fetch(apiUrl, { headers, cache: 'no-store' });
  if (!resp.ok) {
    throw new Error(`GitHub API HTTP ${resp.status}`);
  }
  const json = await resp.json();
  const tagName = String(json.tag_name || '').trim();
  const releaseName = String(json.name || tagName).trim();
  const releaseNotes = String(json.body || '').trim();
  const assets = Array.isArray(json.assets) ? json.assets : [];

  let assetId = null;
  let assetName = '';
  let browserDownloadUrl = '';

  for (const asset of assets) {
    const name = String(asset?.name || '');
    if (name.toLowerCase().endsWith('.apk')) {
      assetId = asset.id || null;
      assetName = name;
      browserDownloadUrl = String(asset.browser_download_url || '');
      break;
    }
  }

  return {
    tagName,
    releaseName,
    releaseNotes,
    assetId,
    assetName,
    browserDownloadUrl: browserDownloadUrl || String(json.html_url || '')
  };
}

export async function resolveLatestReleaseDownloadInfo(updateConfig, corsProxyUrl = '', corsProxySecret = '') {
  const release = await fetchLatestRelease(updateConfig);
  const token = String(updateConfig.githubToken || '').trim();
  let directUrl = release.browserDownloadUrl;

  if (token && release.assetId && corsProxyUrl) {
    try {
      const base = (updateConfig.releaseApiUrl || DEFAULT_RELEASE_API_URL).split('/releases')[0];
      const assetApiUrl = `${base}/releases/assets/${release.assetId}`;
      const headers = { 'Content-Type': 'application/json' };
      if (corsProxySecret) headers['X-Proxy-Key'] = corsProxySecret;
      const resp = await fetch(corsProxyUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          url: assetApiUrl,
          method: 'GET',
          headers: {
            Accept: 'application/octet-stream',
            Authorization: `Bearer ${token}`,
            'User-Agent': 'BatchQRClient-Updater'
          },
          followRedirects: false
        })
      });
      if (resp.ok) {
        const env = await resp.json();
        const loc = env.headers?.location || env.headers?.Location || '';
        if (loc) directUrl = loc;
      }
    } catch {
      // Fallback to browserDownloadUrl
    }
  }

  return {
    version: release.tagName,
    directUrl,
    browserDownloadUrl: release.browserDownloadUrl
  };
}

function sleepAbortable(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error('已取消登入'));
      return;
    }
    const timer = setTimeout(() => {
      cleanup();
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      cleanup();
      reject(new Error('已取消登入'));
    };
    const cleanup = () => {
      if (signal) signal.removeEventListener('abort', onAbort);
    };
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
  });
}
