import {
  DEFAULT_PRIVATE_CONFIG_PATH,
  DEFAULT_PRIVATE_CONFIG_REPO,
  GIST_STATE_FILENAME
} from './constants.js';

const GISTS_API_URL = 'https://api.github.com/gists';

export function createEmptyStateDocument() {
  return {
    latestVersion: '',
    latestDirectUrl: '',
    latestBrowserDownloadUrl: '',
    latestSyncedAt: 0,
    apiConfig: null,
    subAdmins: {},
    pendingClaims: {},
    grants: {},
    accountShares: {}
  };
}

export function todayDateString() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function normalizeSubAdminForToday(record) {
  const today = todayDateString();
  if (record.lastResetDate !== today) {
    return { ...record, usedToday: 0, lastResetDate: today };
  }
  return record;
}

export function parseGistState(rawJson) {
  const trimmed = String(rawJson || '').trim();
  if (!trimmed) return createEmptyStateDocument();

  let root;
  try {
    root = JSON.parse(trimmed);
  } catch {
    return createEmptyStateDocument();
  }
  if (!root || typeof root !== 'object') return createEmptyStateDocument();

  const subAdmins = {};
  if (root.subAdmins && typeof root.subAdmins === 'object') {
    for (const [key, obj] of Object.entries(root.subAdmins)) {
      if (!obj || typeof obj !== 'object') continue;
      const email = String(obj.email || key || '').trim().toLowerCase();
      if (!email) continue;
      subAdmins[email] = {
        email,
        active: obj.active !== false,
        canIssueUpdate: Boolean(obj.canIssueUpdate),
        dailyQuota: clampInt(obj.dailyQuota, 1, 100, 2),
        usedToday: Math.max(0, Number.parseInt(obj.usedToday, 10) || 0),
        lastResetDate: String(obj.lastResetDate || ''),
        codeTtlSeconds: clampInt(obj.codeTtlSeconds, 5, 86400, 30),
        codeMaxUses: clampInt(obj.codeMaxUses, 1, 100, 5),
        claimed: Boolean(obj.claimed),
        deviceId: String(obj.deviceId || '')
      };
    }
  }

  const pendingClaims = {};
  if (root.pendingClaims && typeof root.pendingClaims === 'object') {
    for (const [key, obj] of Object.entries(root.pendingClaims)) {
      if (!obj || typeof obj !== 'object') continue;
      const claimId = String(obj.claimId || key || '').trim().toUpperCase();
      if (!claimId) continue;
      pendingClaims[claimId] = {
        claimId,
        canIssueUpdate: Boolean(obj.canIssueUpdate),
        dailyQuota: clampInt(obj.dailyQuota, 1, 100, 2),
        codeTtlSeconds: clampInt(obj.codeTtlSeconds, 5, 86400, 30),
        codeMaxUses: clampInt(obj.codeMaxUses, 1, 100, 5),
        claimed: Boolean(obj.claimed),
        claimedBy: String(obj.claimedBy || ''),
        createdAt: Number(obj.createdAt) || 0
      };
    }
  }

  const grants = {};
  if (root.grants && typeof root.grants === 'object') {
    for (const [key, obj] of Object.entries(root.grants)) {
      if (!obj || typeof obj !== 'object') continue;
      const grantId = String(obj.grantId || key || '').trim();
      if (!grantId) continue;
      const scannedEmails = Array.isArray(obj.scannedEmails)
        ? obj.scannedEmails.map((e) => String(e || '').trim().toLowerCase()).filter(Boolean)
        : [];
      grants[grantId] = {
        grantId,
        issuedBy: String(obj.issuedBy || ''),
        version: String(obj.version || ''),
        downloadUrl: String(obj.downloadUrl || ''),
        fallbackUrl: String(obj.fallbackUrl || ''),
        exp: Number(obj.exp) || 0,
        maxUses: clampInt(obj.maxUses, 1, 100, 5),
        scannedEmails,
        revoked: Boolean(obj.revoked),
        createdAt: Number(obj.createdAt) || 0
      };
    }
  }

  const accountShares = {};
  if (root.accountShares && typeof root.accountShares === 'object') {
    for (const [key, obj] of Object.entries(root.accountShares)) {
      if (!obj || typeof obj !== 'object') continue;
      const shareId = String(obj.shareId || key || '').trim();
      if (!shareId) continue;
      const rawClaimed = Array.isArray(obj.claimedBy)
        ? obj.claimedBy
        : Array.isArray(obj.usedBy)
          ? obj.usedBy
          : [];
      const claimedBy = rawClaimed.map((u) => String(u || '').trim().toLowerCase()).filter(Boolean);
      const sharedByEmail = String(obj.sharedByEmail || obj.createdBy || '').trim().toLowerCase();
      accountShares[shareId] = {
        shareId,
        sharedByEmail,
        ciphertext: String(obj.ciphertext || ''),
        encryptionKey: String(obj.encryptionKey || ''),
        exp: Number(obj.exp) || 0,
        maxUses: clampInt(obj.maxUses, 1, 100, 1),
        claimedBy,
        targetEmail: String(obj.targetEmail || '').trim().toLowerCase(),
        revoked: Boolean(obj.revoked),
        createdAt: Number(obj.createdAt) || 0,
        accountCount: Math.max(0, Number.parseInt(obj.accountCount, 10) || 0)
      };
    }
  }

  return {
    latestVersion: String(root.latestVersion || ''),
    latestDirectUrl: String(root.latestDirectUrl || ''),
    latestBrowserDownloadUrl: String(root.latestBrowserDownloadUrl || ''),
    latestSyncedAt: Number(root.latestSyncedAt) || 0,
    apiConfig: root.apiConfig && typeof root.apiConfig === 'object' ? root.apiConfig : null,
    subAdmins,
    pendingClaims,
    grants,
    accountShares
  };
}

export function serializeGistState(doc) {
  const normalizedSubAdmins = {};
  for (const [email, rec] of Object.entries(doc.subAdmins || {})) {
    const k = email.trim().toLowerCase();
    normalizedSubAdmins[k] = {
      email: (rec.email || k).trim().toLowerCase(),
      active: rec.active !== false,
      canIssueUpdate: Boolean(rec.canIssueUpdate),
      dailyQuota: clampInt(rec.dailyQuota, 1, 100, 2),
      usedToday: Math.max(0, Number.parseInt(rec.usedToday, 10) || 0),
      lastResetDate: String(rec.lastResetDate || ''),
      codeTtlSeconds: clampInt(rec.codeTtlSeconds, 5, 86400, 30),
      codeMaxUses: clampInt(rec.codeMaxUses, 1, 100, 5),
      claimed: Boolean(rec.claimed),
      deviceId: String(rec.deviceId || '')
    };
  }

  const out = {
    latestVersion: String(doc.latestVersion || ''),
    latestDirectUrl: String(doc.latestDirectUrl || ''),
    latestBrowserDownloadUrl: String(doc.latestBrowserDownloadUrl || ''),
    latestSyncedAt: Number(doc.latestSyncedAt) || 0,
    subAdmins: normalizedSubAdmins,
    pendingClaims: doc.pendingClaims || {},
    grants: doc.grants || {},
    accountShares: doc.accountShares || {}
  };
  if (doc.apiConfig && typeof doc.apiConfig === 'object') {
    out.apiConfig = doc.apiConfig;
  }
  return JSON.stringify(out, null, 2);
}

export async function fetchGistState(gistId, gistToken) {
  const id = String(gistId || '').trim();
  const token = String(gistToken || '').trim();
  if (!id || !token) {
    throw new Error('缺少 Gist ID 或 Gist Token');
  }

  const resp = await fetch(`${GISTS_API_URL}/${encodeURIComponent(id)}`, {
    method: 'GET',
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`
    },
    cache: 'no-store'
  });

  if (!resp.ok) {
    throw new Error(`讀取 Gist 狀態中樞失敗：HTTP ${resp.status}`);
  }

  const root = await resp.json();
  const stateFile = root.files?.[GIST_STATE_FILENAME];
  if (!stateFile) {
    return createEmptyStateDocument();
  }

  let content = stateFile.content || '';
  if (stateFile.truncated && stateFile.raw_url) {
    const rawResp = await fetch(stateFile.raw_url, {
      headers: { Authorization: `Bearer ${token}` },
      cache: 'no-store'
    });
    if (rawResp.ok) {
      content = await rawResp.text();
    }
  }
  return parseGistState(content);
}

export async function saveGistState(gistId, gistToken, document) {
  const id = String(gistId || '').trim();
  const token = String(gistToken || '').trim();
  if (!id || !token) {
    throw new Error('缺少 Gist ID 或 Gist Token');
  }

  const payload = {
    files: {
      [GIST_STATE_FILENAME]: {
        content: serializeGistState(document)
      }
    }
  };

  const resp = await fetch(`${GISTS_API_URL}/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json; charset=utf-8'
    },
    body: JSON.stringify(payload)
  });

  if (!resp.ok) {
    const errText = (await resp.text().catch(() => '')).slice(0, 180);
    throw new Error(`更新 Gist 狀態中樞失敗：HTTP ${resp.status} ${errText}`);
  }
  return document;
}

export async function ensureOrCreateStateGist(gistToken, existingGistId = '') {
  const token = String(gistToken || '').trim();
  if (!token) {
    throw new Error('請先輸入僅具 gist 權限的 Gist Token');
  }

  const cleanId = String(existingGistId || '').trim();
  if (cleanId) {
    try {
      const existing = await fetchGistState(cleanId, token);
      return { gistId: cleanId, doc: existing };
    } catch {
      // Fall through to create a new secret gist if existing ID is unreachable
    }
  }

  const initialDoc = createEmptyStateDocument();
  const resp = await fetch(GISTS_API_URL, {
    method: 'POST',
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json; charset=utf-8'
    },
    body: JSON.stringify({
      description: 'BatchQRClient Secret State Hub',
      public: false,
      files: {
        [GIST_STATE_FILENAME]: {
          content: serializeGistState(initialDoc)
        }
      }
    })
  });

  if (!resp.ok) {
    throw new Error(`建立 Secret Gist 失敗：HTTP ${resp.status}`);
  }
  const data = await resp.json();
  const newId = String(data.id || '').trim();
  if (!newId) {
    throw new Error('建立 Secret Gist 成功但未取得 gistId');
  }
  return { gistId: newId, doc: initialDoc };
}

function clampInt(val, min, max, fallback) {
  const n = Number.parseInt(val, 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

/**
 * Normalizes remote private api_config.json strictly matching Android GistStateManager.kt:
 * - Supports submitExtraHeaders as either a JSON object or newline-delimited string.
 * - Preserves user's local request behavior (autoLoginIfNoToken, timeoutSeconds, accountRequestDelayMs).
 */
export function normalizePrivateApiConfig(rawObj, baseConfig = {}) {
  const obj = rawObj && typeof rawObj === 'object' ? rawObj : {};
  let submitExtraHeaders = baseConfig.submitExtraHeaders || '';
  if ('submitExtraHeaders' in obj) {
    if (obj.submitExtraHeaders && typeof obj.submitExtraHeaders === 'object' && !Array.isArray(obj.submitExtraHeaders)) {
      submitExtraHeaders = Object.entries(obj.submitExtraHeaders)
        .map(([k, v]) => `${k}: ${v ?? ''}`)
        .join('\n');
    } else if (typeof obj.submitExtraHeaders === 'string') {
      submitExtraHeaders = obj.submitExtraHeaders;
    }
  }

  return {
    ...baseConfig,
    loginUrl: String(obj.loginUrl || '').trim() || baseConfig.loginUrl || '',
    loginMethod: String(obj.loginMethod || '').trim().toUpperCase() || baseConfig.loginMethod || 'POST',
    loginContentType: String(obj.loginContentType || '').trim() || baseConfig.loginContentType || 'application/x-www-form-urlencoded',
    loginBodyTemplate: typeof obj.loginBodyTemplate === 'string' && obj.loginBodyTemplate
      ? obj.loginBodyTemplate
      : baseConfig.loginBodyTemplate || '',
    loginTokenField: 'loginTokenField' in obj
      ? String(obj.loginTokenField ?? '')
      : (baseConfig.loginTokenField || ''),
    submitUrl: String(obj.submitUrl || '').trim() || baseConfig.submitUrl || '',
    submitMethod: String(obj.submitMethod || '').trim().toUpperCase() || baseConfig.submitMethod || 'POST',
    submitContentType: String(obj.submitContentType || '').trim() || baseConfig.submitContentType || 'application/x-www-form-urlencoded',
    submitAuthHeaderName: String(obj.submitAuthHeaderName || '').trim() || baseConfig.submitAuthHeaderName || 'Authorization',
    submitAuthHeaderTemplate: String(obj.submitAuthHeaderTemplate || '').trim() || baseConfig.submitAuthHeaderTemplate || 'Bearer {{token}}',
    submitExtraHeaders,
    submitBodyTemplate: typeof obj.submitBodyTemplate === 'string' && obj.submitBodyTemplate
      ? obj.submitBodyTemplate
      : baseConfig.submitBodyTemplate || ''
  };
}

/**
 * Read-only fetch of private repo api_config.json via GitHub Contents API raw accept header.
 * Web client NEVER writes or overwrites private repo api_config.json.
 * Supports automatic fallback between config/api_config.json and api_config.json.
 */
export async function fetchPrivateRepoApiConfig(
  authToken,
  configRepo = DEFAULT_PRIVATE_CONFIG_REPO,
  configPath = DEFAULT_PRIVATE_CONFIG_PATH,
  baseConfig = {}
) {
  const token = String(authToken || '').trim();
  if (!token) {
    throw new Error('缺少私人儲存庫 API 唯讀同步 Token');
  }
  const cleanRepo = String(configRepo || '').trim().replace(/^\/+|\/+$/g, '') || DEFAULT_PRIVATE_CONFIG_REPO;
  const primaryPath = String(configPath || '').trim().replace(/^\/+/, '') || DEFAULT_PRIVATE_CONFIG_PATH;
  const candidatePaths = Array.from(new Set([primaryPath, 'config/api_config.json', 'api_config.json']));

  let lastStatus = 0;
  for (const path of candidatePaths) {
    const url = `https://api.github.com/repos/${cleanRepo}/contents/${path}?t=${Date.now()}`;
    const resp = await fetch(url, {
      method: 'GET',
      headers: {
        Accept: 'application/vnd.github.raw+json',
        Authorization: `Bearer ${token}`
      },
      cache: 'no-store'
    });
    lastStatus = resp.status;
    if (resp.ok) {
      const text = await resp.text();
      const parsed = JSON.parse(text);
      if (!parsed || typeof parsed !== 'object') {
        throw new Error('私人儲存庫 api_config.json 格式無效');
      }
      return normalizePrivateApiConfig(parsed, baseConfig);
    }
    if (resp.status !== 404) {
      throw new Error(`讀取私人儲存庫 ${path} 失敗：HTTP ${resp.status}`);
    }
  }
  throw new Error(`找不到私人儲存庫 API 設定檔 (${cleanRepo})：HTTP ${lastStatus || 404}`);
}
