import {
  DEFAULT_API_CONFIG,
  DEFAULT_PRIVATE_CONFIG_PATH,
  DEFAULT_PRIVATE_CONFIG_REPO,
  DEFAULT_PWA_SETTINGS,
  DEFAULT_UPDATE_CONFIG,
  FALLBACK_CORS_PROXY_URL
} from './constants.js';
import { generateUuid, randomHex, verifyStoredBinding } from './crypto.js';

const IDB_NAME = 'BatchQRClientPWA_DB';
const IDB_VERSION = 1;
const IDB_STORE = 'kv';

const LS_KEYS = {
  DEVICE_ID: 'bqr_device_id',
  SELECTED_EMAIL: 'bqr_selected_bind_email',
  BOUND_EMAIL: 'bqr_bound_email',
  BOUND_SIG: 'bqr_bound_sig',
  PROFILES: 'bqr_profiles_json',
  API_CONFIG: 'bqr_api_config_json',
  UPDATE_CONFIG: 'bqr_update_config_json',
  PWA_SETTINGS: 'bqr_pwa_settings_json',
  SUBADMIN_CRED: 'bqr_subadmin_cred_json',
  SYNCED_HUB: 'bqr_synced_gist_hub_json',
  API_CONFIG_REPO: 'bqr_api_config_repo',
  API_CONFIG_PATH: 'bqr_api_config_path',
  API_READONLY_TOKEN: 'bqr_api_readonly_token',
  PRIVATE_API_SYNCED_AT: 'bqr_private_api_synced_at',
  MY_SHARE_IDS: 'bqr_my_share_ids_json'
};

// --- IndexedDB Helper ---

function openDb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      resolve(null);
      return;
    }
    const req = indexedDB.open(IDB_NAME, IDB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbGet(key) {
  try {
    const db = await openDb();
    if (!db) return null;
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(key);
      req.onsuccess = () => resolve(req.result ?? null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

async function idbSet(key, value) {
  try {
    const db = await openDb();
    if (!db) return;
    await new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore IDB quota/private-mode errors gracefully
  }
}

async function idbClearAll() {
  try {
    const db = await openDb();
    if (!db) return;
    await new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore
  }
}

function lsGet(key) {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function lsSet(key, val) {
  try {
    window.localStorage.setItem(key, val);
  } catch {
    // Ignore
  }
}

function lsRemove(key) {
  try {
    window.localStorage.removeItem(key);
  } catch {
    // Ignore
  }
}

// --- Dual-Persistent Fixed Device ID (localStorage + IndexedDB) ---

export async function getOrCreateDeviceId() {
  const fromLs = (lsGet(LS_KEYS.DEVICE_ID) || '').trim();
  const fromIdb = String((await idbGet(LS_KEYS.DEVICE_ID)) || '').trim();
  const resolved = fromLs || fromIdb || randomHex(8); // 16 hex chars matching Android ANDROID_ID length

  if (fromLs !== resolved) lsSet(LS_KEYS.DEVICE_ID, resolved);
  if (fromIdb !== resolved) await idbSet(LS_KEYS.DEVICE_ID, resolved);
  return resolved;
}

// --- Device Binding Dual Persistence ---

export async function loadDeviceBindingState() {
  const deviceId = await getOrCreateDeviceId();
  let selectedEmail = (lsGet(LS_KEYS.SELECTED_EMAIL) || '').trim().toLowerCase();
  let boundEmail = (lsGet(LS_KEYS.BOUND_EMAIL) || '').trim().toLowerCase();
  let boundSig = (lsGet(LS_KEYS.BOUND_SIG) || '').trim();

  // Fallback recovery from IndexedDB if iOS evicted localStorage
  if (!boundEmail || !boundSig) {
    const backup = await idbGet('binding_backup');
    if (backup && typeof backup === 'object') {
      if (!selectedEmail && backup.selectedEmail) selectedEmail = backup.selectedEmail;
      if (!boundEmail && backup.boundEmail) boundEmail = backup.boundEmail;
      if (!boundSig && backup.boundSig) boundSig = backup.boundSig;
      if (boundEmail && boundSig) {
        lsSet(LS_KEYS.SELECTED_EMAIL, selectedEmail || boundEmail);
        lsSet(LS_KEYS.BOUND_EMAIL, boundEmail);
        lsSet(LS_KEYS.BOUND_SIG, boundSig);
      }
    }
  }

  const isBound = await verifyStoredBinding(boundEmail, boundSig, deviceId);
  return {
    deviceId,
    selectedEmail: selectedEmail || (isBound ? boundEmail : ''),
    boundEmail: isBound ? boundEmail : '',
    isBound
  };
}

export async function saveSelectedBindEmail(email) {
  const norm = email.trim().toLowerCase();
  lsSet(LS_KEYS.SELECTED_EMAIL, norm);
  const backup = (await idbGet('binding_backup')) || {};
  await idbSet('binding_backup', { ...backup, selectedEmail: norm });
}

export async function saveDeviceBinding(email, sig) {
  const norm = email.trim().toLowerCase();
  lsSet(LS_KEYS.SELECTED_EMAIL, norm);
  lsSet(LS_KEYS.BOUND_EMAIL, norm);
  lsSet(LS_KEYS.BOUND_SIG, sig.trim());
  await idbSet('binding_backup', {
    selectedEmail: norm,
    boundEmail: norm,
    boundSig: sig.trim()
  });
}

// --- Profiles (Strict Zero Local Password for Shared Profiles) ---

export function sanitizeProfileForStorage(p) {
  const isShared = Boolean(p.isShared);
  return {
    id: p.id || generateUuid(),
    label: String(p.label || '').trim() || String(p.username || '').trim() || '未命名設定檔',
    username: String(p.username || '').trim(),
    // Security guarantee: shared profiles NEVER persist password or cachedToken locally
    password: isShared ? '' : String(p.password || ''),
    cachedToken: isShared ? '' : String(p.cachedToken || ''),
    enabled: p.enabled !== false,
    lastTokenStatus: String(
      p.lastTokenStatus || (isShared ? '雲端受控憑證（無本機密碼）' : '未驗證')
    ),
    lastTokenUpdatedAt: Number(p.lastTokenUpdatedAt) || 0,
    isShared,
    sharedByEmail: String(p.sharedByEmail || ''),
    shareId: String(p.shareId || ''),
    shareExp: Number(p.shareExp) || 0,
    shareGistId: String(p.shareGistId || ''),
    shareGistToken: String(p.shareGistToken || ''),
    isShareRevokedLocal: Boolean(p.isShareRevokedLocal)
  };
}

export function loadProfiles() {
  const raw = lsGet(LS_KEYS.PROFILES);
  if (!raw) return [];
  try {
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return [];
    return arr.map(sanitizeProfileForStorage);
  } catch {
    return [];
  }
}

export function saveProfiles(profiles) {
  const sanitized = profiles.map(sanitizeProfileForStorage);
  lsSet(LS_KEYS.PROFILES, JSON.stringify(sanitized));
  return sanitized;
}

// --- API Config ---

export function loadApiConfig() {
  const raw = lsGet(LS_KEYS.API_CONFIG);
  if (!raw) return { ...DEFAULT_API_CONFIG };
  try {
    const obj = JSON.parse(raw);
    return {
      ...DEFAULT_API_CONFIG,
      ...obj,
      timeoutSeconds: clampInt(obj.timeoutSeconds, 3, 120, DEFAULT_API_CONFIG.timeoutSeconds),
      accountRequestDelayMs: clampInt(obj.accountRequestDelayMs, 0, 60000, DEFAULT_API_CONFIG.accountRequestDelayMs)
    };
  } catch {
    return { ...DEFAULT_API_CONFIG };
  }
}

export function saveApiConfig(config) {
  const merged = {
    ...DEFAULT_API_CONFIG,
    ...config,
    timeoutSeconds: clampInt(config.timeoutSeconds, 3, 120, DEFAULT_API_CONFIG.timeoutSeconds),
    accountRequestDelayMs: clampInt(config.accountRequestDelayMs, 0, 60000, DEFAULT_API_CONFIG.accountRequestDelayMs)
  };
  lsSet(LS_KEYS.API_CONFIG, JSON.stringify(merged));
  return merged;
}

// --- Update / Master Admin Config ---

export function loadUpdateConfig() {
  const raw = lsGet(LS_KEYS.UPDATE_CONFIG);
  if (!raw) return { ...DEFAULT_UPDATE_CONFIG };
  try {
    const obj = JSON.parse(raw);
    return {
      ...DEFAULT_UPDATE_CONFIG,
      ...obj,
      tempGrantValidSeconds: clampInt(obj.tempGrantValidSeconds, 5, 86400, 30),
      tempGrantMaxUses: clampInt(obj.tempGrantMaxUses, 1, 100, 3)
    };
  } catch {
    return { ...DEFAULT_UPDATE_CONFIG };
  }
}

export function saveUpdateConfig(config) {
  const merged = {
    ...DEFAULT_UPDATE_CONFIG,
    ...config,
    tempGrantValidSeconds: clampInt(config.tempGrantValidSeconds, 5, 86400, 30),
    tempGrantMaxUses: clampInt(config.tempGrantMaxUses, 1, 100, 3)
  };
  lsSet(LS_KEYS.UPDATE_CONFIG, JSON.stringify(merged));
  return merged;
}

// --- PWA Settings (CORS Proxy, Google OAuth Client ID, Scan Mode) ---

export function loadPwaSettings() {
  const raw = lsGet(LS_KEYS.PWA_SETTINGS);
  if (!raw) return { ...DEFAULT_PWA_SETTINGS };
  try {
    const parsed = JSON.parse(raw);
    const lockCustomCorsProxy = Boolean(parsed.lockCustomCorsProxy);
    const storedUrl = String(parsed.corsProxyUrl || '').trim();
    const resolvedUrl = storedUrl || (lockCustomCorsProxy ? '' : FALLBACK_CORS_PROXY_URL);
    const zoomStartupMode =
      parsed.zoomStartupMode === 'FIXED_CUSTOM' ? 'FIXED_CUSTOM' : 'REMEMBER_LAST';
    const lastZoomRatio = clampFloat(parsed.lastZoomRatio, 1.0, 10.0, 1.0);
    const defaultZoomRatio = clampFloat(parsed.defaultZoomRatio, 1.0, 4.0, 1.0);
    return {
      ...DEFAULT_PWA_SETTINGS,
      ...parsed,
      lockCustomCorsProxy,
      corsProxyUrl: resolvedUrl,
      zoomStartupMode,
      lastZoomRatio,
      defaultZoomRatio
    };
  } catch {
    return { ...DEFAULT_PWA_SETTINGS };
  }
}

export function savePwaSettings(settings) {
  const lockCustomCorsProxy = Boolean(settings.lockCustomCorsProxy);
  const cleanUrl = String(settings.corsProxyUrl || '').trim();
  const zoomStartupMode =
    settings.zoomStartupMode === 'FIXED_CUSTOM' ? 'FIXED_CUSTOM' : 'REMEMBER_LAST';
  const lastZoomRatio = clampFloat(settings.lastZoomRatio, 1.0, 10.0, 1.0);
  const defaultZoomRatio = clampFloat(settings.defaultZoomRatio, 1.0, 4.0, 1.0);
  const merged = {
    ...DEFAULT_PWA_SETTINGS,
    ...settings,
    lockCustomCorsProxy,
    corsProxyUrl: cleanUrl || (lockCustomCorsProxy ? '' : FALLBACK_CORS_PROXY_URL),
    zoomStartupMode,
    lastZoomRatio,
    defaultZoomRatio
  };
  lsSet(LS_KEYS.PWA_SETTINGS, JSON.stringify(merged));
  return merged;
}

// --- Sub-Admin Credential ---

export function loadSubAdminCredential() {
  const raw = lsGet(LS_KEYS.SUBADMIN_CRED);
  if (!raw) return { email: '', gistId: '', gistToken: '', isActiveLocal: false };
  try {
    const obj = JSON.parse(raw);
    const email = String(obj.email || '').trim().toLowerCase();
    const gistId = String(obj.gistId || '').trim();
    const gistToken = String(obj.gistToken || '').trim();
    return {
      email,
      gistId,
      gistToken,
      isActiveLocal: Boolean(email && gistId && gistToken)
    };
  } catch {
    return { email: '', gistId: '', gistToken: '', isActiveLocal: false };
  }
}

export function saveSubAdminCredential(email, gistId, gistToken) {
  const cred = {
    email: email.trim().toLowerCase(),
    gistId: gistId.trim(),
    gistToken: gistToken.trim()
  };
  lsSet(LS_KEYS.SUBADMIN_CRED, JSON.stringify(cred));
  return { ...cred, isActiveLocal: Boolean(cred.email && cred.gistId && cred.gistToken) };
}

export function clearSubAdminCredential() {
  lsRemove(LS_KEYS.SUBADMIN_CRED);
}

// --- Synced Secret Gist Hub (Member-level, no sub-admin role) ---

export function loadSyncedGistHub() {
  const raw = lsGet(LS_KEYS.SYNCED_HUB);
  if (!raw) return { gistId: '', gistToken: '' };
  try {
    const obj = JSON.parse(raw);
    return {
      gistId: String(obj.gistId || '').trim(),
      gistToken: String(obj.gistToken || '').trim()
    };
  } catch {
    return { gistId: '', gistToken: '' };
  }
}

export function saveSyncedGistHub(gistId, gistToken) {
  const cleanId = gistId.trim();
  const cleanToken = gistToken.trim();
  if (cleanId && cleanToken) {
    lsSet(LS_KEYS.SYNCED_HUB, JSON.stringify({ gistId: cleanId, gistToken: cleanToken }));
  }
}

// --- Single-Repo Read-Only API Sync Source (received via BQR2/BQR2A/BQRS or set by Master Admin) ---

export function loadPrivateConfigRepo() {
  return (lsGet(LS_KEYS.API_CONFIG_REPO) || '').trim().replace(/^\/+|\/+$/g, '') || DEFAULT_PRIVATE_CONFIG_REPO;
}

export function loadPrivateConfigPath() {
  return (lsGet(LS_KEYS.API_CONFIG_PATH) || '').trim().replace(/^\/+/, '') || DEFAULT_PRIVATE_CONFIG_PATH;
}

export function savePrivateConfigRepo(repo, path = DEFAULT_PRIVATE_CONFIG_PATH) {
  const cleanRepo = String(repo || '').trim().replace(/^\/+|\/+$/g, '') || DEFAULT_PRIVATE_CONFIG_REPO;
  const cleanPath = String(path || '').trim().replace(/^\/+/, '') || DEFAULT_PRIVATE_CONFIG_PATH;
  lsSet(LS_KEYS.API_CONFIG_REPO, cleanRepo);
  lsSet(LS_KEYS.API_CONFIG_PATH, cleanPath);
  return { configRepo: cleanRepo, configPath: cleanPath };
}

export function loadApiReadOnlyToken() {
  return (lsGet(LS_KEYS.API_READONLY_TOKEN) || '').trim();
}

export function saveApiReadOnlyToken(token) {
  const clean = String(token || '').trim();
  if (clean) {
    lsSet(LS_KEYS.API_READONLY_TOKEN, clean);
  } else {
    lsRemove(LS_KEYS.API_READONLY_TOKEN);
  }
  return clean;
}

export function loadPrivateApiSyncedAt() {
  const raw = lsGet(LS_KEYS.PRIVATE_API_SYNCED_AT);
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

export function savePrivateApiSyncedAt(timestampMs) {
  const n = Number(timestampMs) || 0;
  if (n > 0) {
    lsSet(LS_KEYS.PRIVATE_API_SYNCED_AT, String(n));
  } else {
    lsRemove(LS_KEYS.PRIVATE_API_SYNCED_AT);
  }
  return n;
}

// --- Master Admin Hub & API Read-Only Credentials Backup Export/Import (100% compatible with Android HubConfigBackup) ---

export function exportHubCredentialsJson() {
  const updateCfg = loadUpdateConfig();
  const synced = loadSyncedGistHub();
  const gistId = String(updateCfg.gistId || '').trim() || synced.gistId;
  const gistToken = String(updateCfg.gistToken || '').trim() || synced.gistToken;
  const configRepo = String(updateCfg.configRepo || '').trim() || loadPrivateConfigRepo();
  const configPath = loadPrivateConfigPath();
  const readToken = String(updateCfg.apiReadOnlyToken || '').trim() || loadApiReadOnlyToken();

  return JSON.stringify(
    {
      schemaVersion: 1,
      exportedAt: Date.now(),
      gistId,
      gistToken,
      configRepo,
      configPath,
      configReadToken: readToken,
      apiReadOnlyToken: readToken
    },
    null,
    2
  );
}

export function importHubCredentialsJson(rawJson) {
  const trimmed = String(rawJson || '').trim();
  if (!trimmed) {
    throw new Error('JSON 內容不可為空');
  }
  const obj = JSON.parse(trimmed);
  if (!obj || typeof obj !== 'object') {
    throw new Error('JSON 格式無效');
  }
  const knownKeys = ['gistId', 'gistToken', 'configRepo', 'configPath', 'configReadToken', 'apiReadOnlyToken'];
  if (!knownKeys.some((k) => k in obj)) {
    throw new Error('JSON 中找不到任何中樞或 API 唯讀同步憑證欄位（gistId / gistToken / apiReadOnlyToken / configReadToken）');
  }

  const gistId = String(obj.gistId || '').trim();
  const gistToken = String(obj.gistToken || '').trim();
  const configRepo = String(obj.configRepo || '').trim().replace(/^\/+|\/+$/g, '') || DEFAULT_PRIVATE_CONFIG_REPO;
  const configPath = String(obj.configPath || '').trim().replace(/^\/+/, '') || DEFAULT_PRIVATE_CONFIG_PATH;
  const apiReadOnlyToken = String(obj.apiReadOnlyToken || obj.configReadToken || '').trim();

  const currentUpdate = loadUpdateConfig();
  saveUpdateConfig({
    ...currentUpdate,
    gistId,
    gistToken,
    configRepo,
    apiReadOnlyToken
  });
  if (gistId && gistToken) {
    saveSyncedGistHub(gistId, gistToken);
  }
  savePrivateConfigRepo(configRepo, configPath);
  saveApiReadOnlyToken(apiReadOnlyToken);

  return { gistId, gistToken, configRepo, configPath, apiReadOnlyToken };
}

// --- My Issued Share IDs ---

export function loadMyShareIds() {
  const raw = lsGet(LS_KEYS.MY_SHARE_IDS);
  if (!raw) return [];
  try {
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

export function recordMyShareId(shareId) {
  const set = new Set(loadMyShareIds());
  set.add(shareId.trim());
  lsSet(LS_KEYS.MY_SHARE_IDS, JSON.stringify(Array.from(set)));
}

// --- Android-compatible JSON Export / Import ---

export function exportConfigToJson(profiles, apiConfig, scanMode) {
  const ownProfiles = profiles.filter((p) => !p.isShared).map(sanitizeProfileForStorage);
  return JSON.stringify(
    {
      version: 1,
      exportedAt: Date.now(),
      scanMode: scanMode || 'CONFIRM',
      apiConfig,
      profiles: ownProfiles
    },
    null,
    2
  );
}

export function importConfigFromJson(rawJson) {
  const trimmed = String(rawJson || '').trim();
  if (!trimmed) throw new Error('JSON 內容為空');
  const parsed = JSON.parse(trimmed);
  if (Array.isArray(parsed)) {
    return {
      profiles: parsed.map(sanitizeProfileForStorage),
      apiConfig: null,
      scanMode: null
    };
  }
  const profiles = Array.isArray(parsed.profiles)
    ? parsed.profiles.map(sanitizeProfileForStorage)
    : [];
  const apiConfig = parsed.apiConfig && typeof parsed.apiConfig === 'object'
    ? { ...DEFAULT_API_CONFIG, ...parsed.apiConfig }
    : null;
  const scanMode = parsed.scanMode === 'DIRECT' || parsed.scanMode === 'CONFIRM'
    ? parsed.scanMode
    : null;
  return { profiles, apiConfig, scanMode };
}

// --- Factory Reset (keeps fixed deviceId intact OR clears all user data) ---

export async function factoryResetAllData({ keepDeviceId = true } = {}) {
  const currentDeviceId = keepDeviceId ? await getOrCreateDeviceId() : '';
  Object.values(LS_KEYS).forEach((k) => lsRemove(k));
  await idbClearAll();
  if (keepDeviceId && currentDeviceId) {
    lsSet(LS_KEYS.DEVICE_ID, currentDeviceId);
    await idbSet(LS_KEYS.DEVICE_ID, currentDeviceId);
  }
}

function clampInt(val, min, max, fallback) {
  const n = Number.parseInt(val, 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function clampFloat(val, min, max, fallback) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.round(Math.max(min, Math.min(max, n)) * 10) / 10;
}
