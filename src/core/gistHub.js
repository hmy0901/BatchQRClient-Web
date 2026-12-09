import { GIST_STATE_FILENAME, PRIVATE_API_CONFIG_CONTENTS_URL } from './constants.js';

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

function encodeUtf8Base64(str) {
  const bytes = new TextEncoder().encode(String(str));
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return typeof btoa === 'function' ? btoa(binary) : Buffer.from(bytes).toString('base64');
}

/**
 * Reads private repo config/api_config.json via GitHub Contents API raw accept header
 * using either the member's single-repo read-only PAT or Master Admin's GitHub OAuth token.
 */
export async function fetchPrivateRepoApiConfig(authToken) {
  const token = String(authToken || '').trim();
  if (!token) {
    throw new Error('缺少私人儲存庫 API 唯讀同步 Token');
  }

  const resp = await fetch(`${PRIVATE_API_CONFIG_CONTENTS_URL}?t=${Date.now()}`, {
    method: 'GET',
    headers: {
      Accept: 'application/vnd.github.raw+json',
      Authorization: `Bearer ${token}`
    },
    cache: 'no-store'
  });

  if (!resp.ok) {
    throw new Error(`讀取私人儲存庫 api_config.json 失敗：HTTP ${resp.status}`);
  }
  const text = await resp.text();
  const parsed = JSON.parse(text);
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('私人儲存庫 api_config.json 格式無效');
  }
  return parsed;
}

/**
 * Writes complete apiConfig JSON into private repo hmy0901/BatchQRClient/config/api_config.json
 * via GitHub Contents API using Master Admin's logged-in GitHub OAuth token.
 */
export async function pushPrivateRepoApiConfig(adminGithubToken, apiConfig) {
  const token = String(adminGithubToken || '').trim();
  if (!token) {
    throw new Error('缺少主管理員 GitHub OAuth Token');
  }

  // Fetch existing file SHA if present
  let existingSha = '';
  const getResp = await fetch(PRIVATE_API_CONFIG_CONTENTS_URL, {
    method: 'GET',
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`
    },
    cache: 'no-store'
  });
  if (getResp.ok) {
    const meta = await getResp.json();
    existingSha = String(meta?.sha || '').trim();
  } else if (getResp.status !== 404) {
    throw new Error(`查詢私人儲存庫 api_config.json 失敗：HTTP ${getResp.status}`);
  }

  const bodyObj = {
    message: 'chore: update config/api_config.json from BatchQRClient-Web',
    content: encodeUtf8Base64(JSON.stringify(apiConfig, null, 2))
  };
  if (existingSha) {
    bodyObj.sha = existingSha;
  }

  const putResp = await fetch(PRIVATE_API_CONFIG_CONTENTS_URL, {
    method: 'PUT',
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json; charset=utf-8'
    },
    body: JSON.stringify(bodyObj)
  });

  if (!putResp.ok) {
    const errText = (await putResp.text().catch(() => '')).slice(0, 180);
    throw new Error(`寫入私人儲存庫 api_config.json 失敗：HTTP ${putResp.status} ${errText}`);
  }
  return true;
}
