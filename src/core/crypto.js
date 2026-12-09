import { BINDING_DOMAIN_SECRET, DEFAULT_PRIVATE_CONFIG_REPO } from './constants.js';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

const AES_KEY_BYTES = 32;
const GCM_IV_BYTES = 12;
const GCM_TAG_BITS = 128;

function getSubtle() {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error('瀏覽器不支援 Web Crypto API（請使用 HTTPS 或 localhost 開啟）');
  }
  return subtle;
}

export function randomBytes(length) {
  const arr = new Uint8Array(length);
  globalThis.crypto.getRandomValues(arr);
  return arr;
}

export function randomHex(byteLength) {
  return bytesToHex(randomBytes(byteLength));
}

export function generateUuid() {
  if (globalThis.crypto?.randomUUID) {
    return globalThis.crypto.randomUUID();
  }
  const b = randomBytes(16);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = bytesToHex(b);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export function bytesToHex(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

export function encodeBase64Url(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  const b64 = typeof btoa === 'function'
    ? btoa(binary)
    : Buffer.from(bytes).toString('base64');
  return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function decodeBase64Url(input) {
  const normalized = String(input || '').trim().replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (normalized.length % 4)) % 4;
  const padded = normalized + '='.repeat(padLen);
  if (typeof atob === 'function') {
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  }
  return new Uint8Array(Buffer.from(padded, 'base64'));
}

export async function sha256Hex(input) {
  const hashBuffer = await getSubtle().digest('SHA-256', encoder.encode(String(input)));
  return bytesToHex(new Uint8Array(hashBuffer));
}

// --- Cryptographic Signatures (100% identical to Android ConfigRepository.kt) ---

export async function computeRequestSignature(email, deviceId) {
  return sha256Hex(`REQ|${email.trim().toLowerCase()}|${deviceId}|${BINDING_DOMAIN_SECRET}`);
}

export async function computeApprovalSignature(email, deviceId, reqSig) {
  return sha256Hex(`APPROVE|${email.trim().toLowerCase()}|${deviceId}|${reqSig}|${BINDING_DOMAIN_SECRET}`);
}

export async function computeSubAdminAssignSignature(email, gistId) {
  const full = await sha256Hex(`SUBADMIN|${email.trim().toLowerCase()}|${gistId}|${BINDING_DOMAIN_SECRET}`);
  return full.slice(0, 16);
}

export async function computeAnySubAdminAssignSignature(claimId, gistId) {
  const full = await sha256Hex(`SUBADMIN_ANY|${claimId.trim().toUpperCase()}|${gistId}|${BINDING_DOMAIN_SECRET}`);
  return full.slice(0, 16);
}

export async function computeGistHubSyncSignature(gistId, gistToken) {
  const full = await sha256Hex(`HUBSYNC|${gistId.trim()}|${gistToken.trim()}|${BINDING_DOMAIN_SECRET}`);
  return full.slice(0, 16);
}

// --- BQR1 / BQR2 / BQR2A / BQRA / BQRS / BQRU Protocol Builders & Parsers ---

export async function createBindingRequestCode(email, deviceId) {
  const norm = email.trim().toLowerCase();
  const sig16 = (await computeRequestSignature(norm, deviceId)).slice(0, 16);
  return `BQR1|${norm}|${deviceId}|${sig16}`;
}

export async function parseBindingRequest(raw) {
  const trimmed = String(raw || '').trim();
  if (trimmed.startsWith('BQR1|')) {
    const parts = trimmed.split('|');
    if (parts.length !== 4) return null;
    const email = parts[1].trim().toLowerCase();
    const deviceId = parts[2].trim();
    const sig16 = parts[3].trim();
    if (!email || !deviceId || sig16.length < 16) return null;
    const fullReqSig = await computeRequestSignature(email, deviceId);
    if (sig16.toLowerCase() !== fullReqSig.slice(0, 16).toLowerCase()) return null;
    return { email, deviceId, sig: fullReqSig };
  }
  if (trimmed.startsWith('{')) {
    try {
      const obj = JSON.parse(trimmed);
      if (obj.type !== 'batchqr_bind_req') return null;
      const email = String(obj.email || '').trim().toLowerCase();
      const deviceId = String(obj.deviceId || '').trim();
      const sig = String(obj.sig || '').trim();
      if (!email || !deviceId || !sig) return null;
      const expected = await computeRequestSignature(email, deviceId);
      if (sig.toLowerCase() !== expected.toLowerCase()) return null;
      return { email, deviceId, sig };
    } catch {
      return null;
    }
  }
  return null;
}

export async function createBindingApprovalCode({
  email,
  deviceId,
  isSubAdminApprover = false,
  gistId = '',
  gistToken = '',
  configRepo = DEFAULT_PRIVATE_CONFIG_REPO,
  apiReadOnlyToken = ''
}) {
  const normEmail = email.trim().toLowerCase();
  const cleanDev = deviceId.trim();
  const fullReqSig = await computeRequestSignature(normEmail, cleanDev);
  const approveSig16 = (await computeApprovalSignature(normEmail, cleanDev, fullReqSig)).slice(0, 16);
  const prefix = isSubAdminApprover ? 'BQR2A' : 'BQR2';
  const cleanGistId = String(gistId || '').trim();
  const cleanGistToken = String(gistToken || '').trim();
  const cleanRepo = String(configRepo || '').trim().replace(/^\/+|\/+$/g, '') || DEFAULT_PRIVATE_CONFIG_REPO;
  const cleanApiToken = String(apiReadOnlyToken || '').trim();

  // Unified 8-part standard format compatible with Android v1.2.4+ & Web v1.2.5+
  if (cleanApiToken) {
    return `${prefix}|${normEmail}|${cleanDev}|${approveSig16}|${cleanGistId}|${cleanGistToken}|${cleanRepo}|${cleanApiToken}`;
  }
  if (cleanGistId && cleanGistToken) {
    return `${prefix}|${normEmail}|${cleanDev}|${approveSig16}|${cleanGistId}|${cleanGistToken}`;
  }
  return `${prefix}|${normEmail}|${cleanDev}|${approveSig16}`;
}

export async function verifyBindingApprovalCode(raw, localDeviceId, expectedEmail = '') {
  const trimmed = String(raw || '').trim();
  const normalizedExpected = expectedEmail.trim().toLowerCase();
  let email = '';
  let deviceId = '';
  let sig = '';
  let embeddedGistId = '';
  let embeddedGistToken = '';
  let embeddedConfigRepo = '';
  let embeddedApiReadOnlyToken = '';

  if (trimmed.startsWith('BQR2|') || trimmed.startsWith('BQR2A|')) {
    const parts = trimmed.split('|');
    // Support 4-part (basic), 6-part (gist hub), 7-part (legacy Web api token), and 8-part (Android/Web unified repo+token)
    if (parts.length !== 4 && parts.length !== 6 && parts.length !== 7 && parts.length !== 8) {
      throw new Error('非有效的核准 QR 碼格式');
    }
    email = parts[1].trim().toLowerCase();
    deviceId = parts[2].trim();
    sig = parts[3].trim();
    if (parts.length >= 6) {
      embeddedGistId = parts[4].trim();
      embeddedGistToken = parts[5].trim();
    }
    if (parts.length === 7) {
      embeddedConfigRepo = DEFAULT_PRIVATE_CONFIG_REPO;
      embeddedApiReadOnlyToken = parts[6].trim();
    } else if (parts.length === 8) {
      embeddedConfigRepo = parts[6].trim().replace(/^\/+|\/+$/g, '') || DEFAULT_PRIVATE_CONFIG_REPO;
      embeddedApiReadOnlyToken = parts[7].trim();
    }
  } else if (trimmed.startsWith('{')) {
    let obj;
    try {
      obj = JSON.parse(trimmed);
    } catch {
      throw new Error('核准憑證 JSON 格式錯誤');
    }
    if (obj.type !== 'batchqr_bind_approve') {
      throw new Error('此 QR 碼並非裝置核准憑證');
    }
    email = String(obj.email || '').trim().toLowerCase();
    deviceId = String(obj.deviceId || '').trim();
    sig = String(obj.sig || '').trim();
  } else {
    throw new Error('非有效的核准 QR 碼格式');
  }

  if (deviceId !== localDeviceId) {
    throw new Error('此核准憑證不屬於本機裝置');
  }
  if (normalizedExpected && email !== normalizedExpected) {
    throw new Error(`核准帳號 (${email}) 與選取的 Google 帳號不符`);
  }
  const expectedReqSig = await computeRequestSignature(email, localDeviceId);
  const expectedApproveSig = await computeApprovalSignature(email, localDeviceId, expectedReqSig);
  const legacyShortReqApproveSig = await computeApprovalSignature(email, localDeviceId, expectedReqSig.slice(0, 16));
  const sigLower = sig.toLowerCase();
  const validSig =
    sigLower === expectedApproveSig.toLowerCase() ||
    sigLower === expectedApproveSig.slice(0, 16).toLowerCase() ||
    sigLower === legacyShortReqApproveSig.toLowerCase() ||
    sigLower === legacyShortReqApproveSig.slice(0, 16).toLowerCase();
  if (!validSig) {
    throw new Error('核准憑證簽章驗證失敗');
  }

  return {
    email,
    deviceId,
    sig: expectedApproveSig.slice(0, 16),
    embeddedGistId,
    embeddedGistToken,
    embeddedConfigRepo,
    embeddedApiReadOnlyToken
  };
}

export async function verifyStoredBinding(boundEmail, boundSig, deviceId) {
  if (!boundEmail || !boundSig || !deviceId) return false;
  const expectedReq = await computeRequestSignature(boundEmail, deviceId);
  const expectedFull = await computeApprovalSignature(boundEmail, deviceId, expectedReq);
  return (
    boundSig.toLowerCase() === expectedFull.toLowerCase() ||
    boundSig.toLowerCase() === expectedFull.slice(0, 16).toLowerCase()
  );
}

export async function createSubAdminAssignCode(email, gistId, gistToken) {
  const norm = email.trim().toLowerCase();
  const sig16 = await computeSubAdminAssignSignature(norm, gistId.trim());
  return `BQRA|${norm}|${gistId.trim()}|${gistToken.trim()}|${sig16}`;
}

export async function createAnySubAdminAssignCode(claimId, gistId, gistToken) {
  const cleanClaimId = claimId.trim().toUpperCase();
  const sig16 = await computeAnySubAdminAssignSignature(cleanClaimId, gistId.trim());
  return `BQRA|ANY|${cleanClaimId}|${gistId.trim()}|${gistToken.trim()}|${sig16}`;
}

export async function parseSubAdminAssignCode(raw) {
  const trimmed = String(raw || '').trim();
  if (!trimmed.startsWith('BQRA|')) return null;
  const parts = trimmed.split('|');
  if (parts.length === 6 && parts[1].toUpperCase() === 'ANY') {
    const claimId = parts[2].trim().toUpperCase();
    const gistId = parts[3].trim();
    const gistToken = parts[4].trim();
    const sig = parts[5].trim();
    if (!claimId || !gistId || !gistToken || !sig) return null;
    const expected = await computeAnySubAdminAssignSignature(claimId, gistId);
    if (sig.toLowerCase() !== expected.toLowerCase()) return null;
    return { email: 'ANY', gistId, gistToken, sig, claimId, isAnyClaim: true };
  }
  if (parts.length !== 5) return null;
  const email = parts[1].trim().toLowerCase();
  const gistId = parts[2].trim();
  const gistToken = parts[3].trim();
  const sig = parts[4].trim();
  if (!email || !gistId || !gistToken || !sig) return null;
  const expected = await computeSubAdminAssignSignature(email, gistId);
  if (sig.toLowerCase() !== expected.toLowerCase()) return null;
  return { email, gistId, gistToken, sig, claimId: '', isAnyClaim: false };
}

export async function createGistHubSyncCode(
  gistId,
  gistToken,
  apiReadOnlyToken = '',
  configRepo = DEFAULT_PRIVATE_CONFIG_REPO
) {
  const id = String(gistId || '').trim();
  const token = String(gistToken || '').trim();
  const apiToken = String(apiReadOnlyToken || '').trim();
  const repo = String(configRepo || '').trim().replace(/^\/+|\/+$/g, '') || DEFAULT_PRIVATE_CONFIG_REPO;
  const sig = await computeGistHubSyncSignature(id, token);
  // Unified 6-part format compatible with Android v1.2.4+ & Web v1.2.5+
  if (apiToken) {
    return `BQRS|${id}|${token}|${sig}|${repo}|${apiToken}`;
  }
  return `BQRS|${id}|${token}|${sig}`;
}

export async function parseGistHubSyncCode(raw) {
  const trimmed = String(raw || '').trim();
  if (!trimmed.startsWith('BQRS|')) return null;
  const parts = trimmed.split('|');
  // Support 4-part (legacy hub), 5-part (legacy Web token), and 6-part (Android/Web unified repo+token)
  if (parts.length !== 4 && parts.length !== 5 && parts.length !== 6) return null;
  const gistId = parts[1].trim();
  const gistToken = parts[2].trim();
  const sig = parts[3].trim();
  if (!gistId || !gistToken || sig.length < 16) return null;
  const expected = await computeGistHubSyncSignature(gistId, gistToken);
  if (sig.toLowerCase() !== expected.toLowerCase()) return null;

  let configRepo = '';
  let apiReadOnlyToken = '';
  if (parts.length === 5) {
    configRepo = DEFAULT_PRIVATE_CONFIG_REPO;
    apiReadOnlyToken = parts[4].trim();
  } else if (parts.length === 6) {
    configRepo = parts[4].trim().replace(/^\/+|\/+$/g, '') || DEFAULT_PRIVATE_CONFIG_REPO;
    apiReadOnlyToken = parts[5].trim();
  }
  return { gistId, gistToken, configRepo, apiReadOnlyToken };
}

export function createGistUpdateCode(grantId, gistId, gistToken) {
  return `BQRU|${grantId.trim()}|${gistId.trim()}|${gistToken.trim()}`;
}

export function parseGistUpdateCode(raw) {
  const trimmed = String(raw || '').trim();
  if (!trimmed.startsWith('BQRU|')) return null;
  const parts = trimmed.split('|');
  if (parts.length !== 4) return null;
  const grantId = parts[1].trim();
  const gistId = parts[2].trim();
  const gistToken = parts[3].trim();
  if (!grantId || !gistId || !gistToken) return null;
  return { grantId, gistId, gistToken };
}

// --- AES-256-GCM Encrypted Account Sharing (100% compatible with Android AccountShareManager.kt) ---

export function generateAesKeyBase64() {
  return encodeBase64Url(randomBytes(AES_KEY_BYTES));
}

export async function encryptStringAesGcm(plaintext, keyBase64) {
  const keyBytes = decodeBase64Url(keyBase64);
  if (keyBytes.length !== AES_KEY_BYTES) {
    throw new Error('AES-256 金鑰長度無效');
  }
  const iv = randomBytes(GCM_IV_BYTES);
  const cryptoKey = await getSubtle().importKey(
    'raw',
    keyBytes,
    { name: 'AES-GCM' },
    false,
    ['encrypt']
  );
  const cipherBuffer = await getSubtle().encrypt(
    { name: 'AES-GCM', iv, tagLength: GCM_TAG_BITS },
    cryptoKey,
    encoder.encode(plaintext)
  );
  const cipherBytes = new Uint8Array(cipherBuffer);
  const combined = new Uint8Array(iv.length + cipherBytes.length);
  combined.set(iv, 0);
  combined.set(cipherBytes, iv.length);
  return encodeBase64Url(combined);
}

export async function decryptStringAesGcm(ciphertextBase64, keyBase64) {
  const keyBytes = decodeBase64Url(keyBase64);
  if (keyBytes.length !== AES_KEY_BYTES) {
    throw new Error('解密金鑰無效');
  }
  const combined = decodeBase64Url(ciphertextBase64);
  if (combined.length <= GCM_IV_BYTES + 16) {
    throw new Error('密文格式損毀');
  }
  const iv = combined.slice(0, GCM_IV_BYTES);
  const encrypted = combined.slice(GCM_IV_BYTES);
  const cryptoKey = await getSubtle().importKey(
    'raw',
    keyBytes,
    { name: 'AES-GCM' },
    false,
    ['decrypt']
  );
  const plainBuffer = await getSubtle().decrypt(
    { name: 'AES-GCM', iv, tagLength: GCM_TAG_BITS },
    cryptoKey,
    encrypted
  );
  return decoder.decode(plainBuffer);
}

export async function encryptAccounts(accounts, keyBase64) {
  const payload = accounts.map((acc) => ({
    label: acc.label || '',
    username: acc.username || '',
    password: acc.password || ''
  }));
  return encryptStringAesGcm(JSON.stringify(payload), keyBase64);
}

export async function decryptAccounts(ciphertextBase64, keyBase64) {
  const plain = await decryptStringAesGcm(ciphertextBase64, keyBase64);
  const arr = JSON.parse(plain);
  if (!Array.isArray(arr)) {
    throw new Error('解密資料格式無效');
  }
  const items = [];
  arr.forEach((obj, idx) => {
    if (!obj || typeof obj !== 'object') return;
    const username = String(obj.username || '').trim();
    const password = String(obj.password || '');
    const label = String(obj.label || '').trim() || username || `匯入帳號 ${idx + 1}`;
    if (username || password) {
      items.push({ label, username, password });
    }
  });
  if (items.length === 0) {
    throw new Error('解密成功但未包含有效帳號資料');
  }
  return items;
}

export function formatTimestamp(millis) {
  if (!millis || millis <= 0) return '無期限';
  const d = new Date(millis);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function buildShareLinksAndMessage({
  shareId,
  exp,
  maxUses,
  accountCount,
  targetEmail,
  sharedByEmail,
  pwaBaseUrl = ''
}) {
  const cleanBase = pwaBaseUrl
    ? pwaBaseUrl.replace(/[?#].*$/, '')
    : (typeof window !== 'undefined' ? `${window.location.origin}${window.location.pathname}` : '');
  const pwaLink = cleanBase ? `${cleanBase}?id=${encodeURIComponent(shareId)}` : `?id=${encodeURIComponent(shareId)}`;
  const customLink = `batchqr://import?id=${shareId}`;
  const expStr = !exp || exp <= 0 ? '無期限' : formatTimestamp(exp);
  const targetNote = targetEmail ? `\n限定領取帳號：${targetEmail}` : '';

  const message =
    `【BatchQRClient 雲端受控帳號分享】\n` +
    `分享者：${sharedByEmail}\n` +
    `包含 ${accountCount} 組帳號（本機不留存密碼，到期或撤銷立即失效）\n` +
    `有效期限：${expStr} · 上限 ${maxUses} 人${targetNote}\n` +
    `iOS PWA 領取連結：\n${pwaLink}\n` +
    `Android App 連結：\n${customLink}\n` +
    `（或複製代碼貼上匯入：${shareId}）`;

  return { pwaLink, customLink, message };
}

const RAW_SHARE_ID_REGEX = /^SH[0-9A-F]{6,16}$/i;
const LINK_REGEX = /(?:batchqr:\/\/import\?[^\s\u3000）】>]+|https?:\/\/[^\s\u3000）】>]*[?&]id=SH[0-9A-F]{6,16}[^\s\u3000）】>]*)/i;

export function parseShareReference(rawText) {
  const trimmed = String(rawText || '').trim();
  if (!trimmed) return null;

  if (RAW_SHARE_ID_REGEX.test(trimmed)) {
    return { shareId: trimmed.toUpperCase(), gistId: '', gistToken: '' };
  }

  const matched = trimmed.match(LINK_REGEX)?.[0] || trimmed;
  try {
    // Support both batchqr://import?id=... and https://.../ ?id=...
    const normalizedUrl = matched.replace(/^batchqr:\/\//i, 'https://batchqr.local/');
    const url = new URL(normalizedUrl);
    const shareId = (url.searchParams.get('id') || '').trim().toUpperCase();
    if (!shareId || !RAW_SHARE_ID_REGEX.test(shareId)) return null;
    return {
      shareId,
      gistId: (url.searchParams.get('g') || '').trim(),
      gistToken: (url.searchParams.get('t') || '').trim()
    };
  } catch {
    return null;
  }
}

export function isNewerVersion(remoteTag, currentVersionName) {
  const norm = (v) =>
    String(v || '')
      .trim()
      .replace(/^[vV]/, '')
      .split('-')[0]
      .split('.')
      .map((p) => Number.parseInt(p, 10) || 0);
  const r = norm(remoteTag);
  const l = norm(currentVersionName);
  const len = Math.max(r.length, l.length);
  for (let i = 0; i < len; i++) {
    const rv = r[i] || 0;
    const lv = l[i] || 0;
    if (rv > lv) return true;
    if (rv < lv) return false;
  }
  return false;
}
