const LABEL_NOTE_REGEX = /<span\b[^>]*\bid\s*=\s*["']LabelNote["'][^>]*>([\s\S]*?)<\/span>/i;
const TITLE_REGEX = /<title\b[^>]*>([\s\S]*?)<\/title>/i;
const SCRIPT_STYLE_REGEX = /<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi;
const HTML_COMMENT_REGEX = /<!--[\s\S]*?-->/g;
const BR_TAG_REGEX = /<br\s*\/?>/gi;
const BLOCK_END_TAG_REGEX = /<\/(p|div|li|tr|h[1-6])>/gi;
const HTML_TAG_REGEX = /<[^>]+>/g;
const HORIZONTAL_SPACE_REGEX = /[ \t\r\u00A0]+/g;

export function renderTemplate(template, vars, contentType) {
  const ct = String(contentType || '').toLowerCase();
  const isJson = ct.includes('json');
  const isForm = ct.includes('x-www-form-urlencoded');
  let output = String(template || '');

  for (const [key, rawVal] of Object.entries(vars)) {
    const val = String(rawVal ?? '');
    let encoded = val;
    if (isJson) {
      encoded = JSON.stringify(val).slice(1, -1);
    } else if (isForm) {
      encoded = encodeURIComponent(val).replace(/%20/g, '+');
    }
    output = output.split(`{{${key}}}`).join(encoded);
  }
  return output;
}

export function parseExtraHeaders(rawHeaders, vars) {
  const result = {};
  if (!rawHeaders) return result;
  for (const rawLine of String(rawHeaders).split(/\r?\n/)) {
    const line = rawLine.trim();
    const idx = line.indexOf(':');
    if (idx <= 0) continue;
    const name = line.slice(0, idx).trim();
    let value = line.slice(idx + 1).trim();
    for (const [k, v] of Object.entries(vars)) {
      value = value.split(`{{${k}}}`).join(String(v ?? ''));
    }
    if (name) result[name] = value;
  }
  return result;
}

export function isHtmlResponse(rawBody, contentType = '') {
  const trimmed = String(rawBody || '').trim();
  const ct = String(contentType || '').toLowerCase();
  return (
    ct.includes('text/html') ||
    ct.includes('application/xhtml') ||
    /^<!doctype/i.test(trimmed) ||
    /^<html/i.test(trimmed) ||
    LABEL_NOTE_REGEX.test(trimmed)
  );
}

export function extractDisplaySummary(rawBody, contentType = '') {
  const trimmed = String(rawBody || '').trim();
  if (!trimmed) return '';
  if (!isHtmlResponse(trimmed, contentType)) return trimmed;

  const noteMatch = trimmed.match(LABEL_NOTE_REGEX);
  if (noteMatch?.[1]) {
    const cleaned = cleanHtmlText(noteMatch[1]);
    if (cleaned) return cleaned;
  }

  const titleMatch = trimmed.match(TITLE_REGEX);
  if (titleMatch?.[1]) {
    const cleanedTitle = cleanHtmlText(titleMatch[1]);
    if (cleanedTitle) return cleanedTitle;
  }

  const withoutBlocks = trimmed
    .replace(SCRIPT_STYLE_REGEX, ' ')
    .replace(HTML_COMMENT_REGEX, ' ');
  const plain = cleanHtmlText(withoutBlocks);
  return plain.length > 240 ? `${plain.slice(0, 240)}…` : plain;
}

function cleanHtmlText(htmlFragment) {
  const withBreaks = String(htmlFragment)
    .replace(BR_TAG_REGEX, '\n')
    .replace(BLOCK_END_TAG_REGEX, '\n')
    .replace(HTML_TAG_REGEX, '');
  const decoded = decodeHtmlEntities(withBreaks);
  return decoded
    .split('\n')
    .map((line) => line.replace(HORIZONTAL_SPACE_REGEX, ' ').trim())
    .filter(Boolean)
    .join('\n')
    .trim();
}

function decodeHtmlEntities(input) {
  return String(input)
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/gi, "'")
    .replace(/&#(x[0-9a-f]+|\d+);/gi, (match, raw) => {
      const code = /^x/i.test(raw)
        ? Number.parseInt(raw.slice(1), 16)
        : Number.parseInt(raw, 10);
      if (Number.isFinite(code) && code >= 0 && code <= 0x10ffff) {
        try {
          return String.fromCodePoint(code);
        } catch {
          return match;
        }
      }
      return match;
    });
}

export function extractToken(body, headersMap, fieldSpec) {
  const spec = String(fieldSpec || '').trim();
  const findHeader = (name) => {
    const lower = name.toLowerCase();
    for (const [k, v] of Object.entries(headersMap || {})) {
      if (k.toLowerCase() === lower) return String(v || '');
    }
    return '';
  };

  if (/^header:/i.test(spec)) {
    const name = spec.slice(7).trim();
    return findHeader(name).replace(/^Bearer\s+/i, '').trim();
  }
  if (/^cookie:/i.test(spec)) {
    const cookieName = spec.slice(7).trim().toLowerCase();
    const rawCookie = findHeader('set-cookie');
    for (const segment of rawCookie.split(/,(?=\s*[^;=]+=)/)) {
      const pair = segment.split(';')[0].trim();
      const eq = pair.indexOf('=');
      if (eq > 0 && pair.slice(0, eq).trim().toLowerCase() === cookieName) {
        return pair.slice(eq + 1).trim();
      }
    }
    return '';
  }

  const trimmed = String(body || '').trim();
  if (trimmed && spec) {
    let parsedRoot = null;
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      try {
        parsedRoot = JSON.parse(trimmed);
      } catch {
        parsedRoot = null;
      }
    }
    if (parsedRoot !== null) {
      const parts = spec.split('.').filter(Boolean);
      const byPath = traverseJson(parsedRoot, parts);
      if (byPath) return byPath;
      const leaf = parts[parts.length - 1];
      const recursive = findKeyRecursive(parsedRoot, leaf);
      if (recursive) return recursive;
    }
  }

  const authHeader = findHeader('authorization').replace(/^Bearer\s+/i, '').trim();
  return authHeader || '';
}

function unwrapJsonString(node) {
  if (typeof node !== 'string') return node;
  const t = node.trim();
  if (t.startsWith('{') || t.startsWith('[')) {
    try {
      return JSON.parse(t);
    } catch {
      return node;
    }
  }
  return node;
}

function traverseJson(current, parts) {
  let node = current;
  for (const part of parts) {
    node = unwrapJsonString(node);
    if (Array.isArray(node)) {
      const idx = Number.parseInt(part, 10);
      node = Number.isInteger(idx) && idx >= 0 && idx < node.length ? node[idx] : null;
    } else if (node && typeof node === 'object') {
      const key =
        Object.keys(node).find((k) => k === part) ||
        Object.keys(node).find((k) => k.toLowerCase() === part.toLowerCase());
      node = key !== undefined ? node[key] : null;
    } else {
      return '';
    }
    if (node === null || node === undefined) return '';
  }
  if (typeof node === 'string') return node.trim();
  if (typeof node === 'number' || typeof node === 'boolean') return String(node);
  return '';
}

function findKeyRecursive(node, targetKey) {
  const unwrapped = unwrapJsonString(node);
  if (Array.isArray(unwrapped)) {
    for (const item of unwrapped) {
      const found = findKeyRecursive(item, targetKey);
      if (found) return found;
    }
  } else if (unwrapped && typeof unwrapped === 'object') {
    for (const [k, v] of Object.entries(unwrapped)) {
      if (k.toLowerCase() === targetKey.toLowerCase() && v !== null && v !== undefined) {
        if (typeof v === 'string' && v.trim()) return v.trim();
        if (typeof v === 'number' || typeof v === 'boolean') return String(v);
      }
    }
    for (const v of Object.values(unwrapped)) {
      const found = findKeyRecursive(v, targetKey);
      if (found) return found;
    }
  }
  return '';
}

async function sendHttpRequest({
  url,
  method,
  contentType,
  body,
  headers,
  timeoutSeconds,
  corsProxyUrl,
  corsProxySecret
}) {
  const controller = new AbortController();
  const timeoutMs = Math.max(3, Math.min(120, Number(timeoutSeconds) || 15)) * 1000;
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  const normalizedMethod = String(method || 'POST').toUpperCase();
  const proxy = String(corsProxyUrl || '').trim();

  try {
    if (proxy) {
      const reqHeaders = { 'Content-Type': 'application/json' };
      if (corsProxySecret) reqHeaders['X-Proxy-Key'] = corsProxySecret;

      const forwardHeaders = { ...headers };
      if (normalizedMethod !== 'GET' && normalizedMethod !== 'HEAD') {
        forwardHeaders['Content-Type'] = `${contentType}; charset=utf-8`;
      }

      const resp = await fetch(proxy, {
        method: 'POST',
        headers: reqHeaders,
        credentials: 'omit',
        cache: 'no-store',
        body: JSON.stringify({
          url,
          method: normalizedMethod,
          headers: forwardHeaders,
          body: normalizedMethod === 'GET' || normalizedMethod === 'HEAD' ? null : body,
          followRedirects: true
        }),
        signal: controller.signal
      });

      if (!resp.ok) {
        const errText = await resp.text().catch(() => '');
        throw new Error(`CORS 轉發代理異常 (HTTP ${resp.status})${errText ? `：${errText.slice(0, 120)}` : ''}`);
      }
      const env = await resp.json();
      return {
        ok: Boolean(env.ok),
        status: Number(env.status) || 0,
        statusText: String(env.statusText || ''),
        finalUrl: String(env.finalUrl || url),
        headers: env.headers || {},
        body: String(env.body || '')
      };
    }

    // Direct browser fetch (strictly incognito: credentials: 'omit', cache: 'no-store')
    const directHeaders = {};
    for (const [k, v] of Object.entries(headers || {})) {
      // Browser fetch forbids setting User-Agent manually
      if (k.toLowerCase() === 'user-agent') continue;
      directHeaders[k] = v;
    }
    if (normalizedMethod !== 'GET' && normalizedMethod !== 'HEAD') {
      directHeaders['Content-Type'] = `${contentType}; charset=utf-8`;
    }

    let resp;
    try {
      resp = await fetch(url, {
        method: normalizedMethod,
        headers: directHeaders,
        credentials: 'omit',
        cache: 'no-store',
        body: normalizedMethod === 'GET' || normalizedMethod === 'HEAD' ? undefined : body,
        signal: controller.signal
      });
    } catch (err) {
      if (err?.name === 'AbortError') {
        throw new Error(`連線逾時 (${timeoutSeconds}s)`);
      }
      throw new Error(
        'CORS 跨域阻擋或網路錯誤：iOS Safari 需於「設定 → CORS 轉發代理網址」填入部署後的 Cloudflare Worker URL 才能跨域打卡'
      );
    }

    const respHeaders = {};
    resp.headers.forEach((v, k) => {
      respHeaders[k.toLowerCase()] = v;
    });
    const text = await resp.text();
    return {
      ok: resp.ok,
      status: resp.status,
      statusText: resp.statusText,
      finalUrl: resp.url || url,
      headers: respHeaders,
      body: text
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function testProfileLogin(profile, apiConfig, pwaSettings) {
  const start = performance.now();
  const url = String(apiConfig.loginUrl || '').trim();
  if (!url) {
    return {
      success: false,
      httpCode: null,
      extractedToken: '',
      responseBody: '',
      elapsedMs: 0,
      message: '尚未設定登入 URL'
    };
  }

  try {
    const vars = {
      username: profile.username,
      password: profile.password,
      label: profile.label
    };
    const renderedBody = renderTemplate(apiConfig.loginBodyTemplate, vars, apiConfig.loginContentType);
    const extra = parseExtraHeaders(apiConfig.submitExtraHeaders, vars);

    const resp = await sendHttpRequest({
      url,
      method: apiConfig.loginMethod,
      contentType: apiConfig.loginContentType,
      body: renderedBody,
      headers: extra,
      timeoutSeconds: apiConfig.timeoutSeconds,
      corsProxyUrl: pwaSettings?.corsProxyUrl,
      corsProxySecret: pwaSettings?.corsProxySecret
    });

    const elapsedMs = Math.round(performance.now() - start);
    const contentType = resp.headers['content-type'] || '';
    const tokenField = String(apiConfig.loginTokenField || '').trim();
    const token = extractToken(resp.body, resp.headers, tokenField);
    const isHtml = isHtmlResponse(resp.body, contentType);
    const htmlSummary = isHtml ? extractDisplaySummary(resp.body, contentType) : '';
    const isSuccess = resp.ok && (!tokenField || Boolean(token));

    let msg;
    if (!resp.ok) {
      msg = `HTTP ${resp.status} · ${htmlSummary || resp.statusText || '連線失敗'}`;
    } else if (tokenField && token) {
      msg = `HTTP ${resp.status} · 已取得 Token (${token.slice(0, 12)}…)`;
    } else if (tokenField) {
      msg = `HTTP ${resp.status} · ${htmlSummary || `成功但未找到欄位「${tokenField}」`}`;
    } else if (htmlSummary) {
      msg = `HTTP ${resp.status} · ${htmlSummary}`;
    } else {
      msg = `HTTP ${resp.status} · 連線成功`;
    }

    return {
      success: isSuccess,
      httpCode: resp.status,
      extractedToken: token,
      responseHeaders: resp.headers || {},
      finalUrl: resp.finalUrl || url,
      responseBody: htmlSummary
        ? `【萃取摘要】\n${htmlSummary}\n\n【完整回應】\n${resp.body}`
        : resp.body,
      elapsedMs,
      message: msg
    };
  } catch (err) {
    return {
      success: false,
      httpCode: null,
      extractedToken: '',
      responseHeaders: {},
      finalUrl: url,
      responseBody: err?.message || String(err),
      elapsedMs: Math.round(performance.now() - start),
      message: `連線異常：${err?.message || String(err)}`
    };
  }
}

export async function submitQrForProfile({
  profile,
  qrContent,
  apiConfig,
  pwaSettings,
  onStatusUpdate = () => {},
  onTokenRefreshed = () => {}
}) {
  const start = performance.now();
  const submitUrl = String(apiConfig.submitUrl || '').trim();
  if (!submitUrl) {
    return {
      profileId: profile.id,
      profileLabel: profile.label,
      username: profile.username,
      status: 'ERROR',
      httpCode: null,
      summaryText: '尚未設定掃碼送出 URL',
      responseBody: '',
      elapsedMs: 0,
      usedAutoLogin: false,
      errorMessage: '尚未設定掃碼送出 URL'
    };
  }

  let tokenToUse = profile.cachedToken || '';
  let usedAutoLogin = false;

  if (!tokenToUse && apiConfig.autoLoginIfNoToken && apiConfig.loginUrl) {
    onStatusUpdate('LOGGING_IN');
    const loginRes = await testProfileLogin(profile, apiConfig, pwaSettings);
    usedAutoLogin = true;
    if (loginRes.extractedToken) {
      tokenToUse = loginRes.extractedToken;
      onTokenRefreshed(tokenToUse, loginRes.message);
    } else if (!loginRes.success) {
      onTokenRefreshed('', loginRes.message);
      return {
        profileId: profile.id,
        profileLabel: profile.label,
        username: profile.username,
        status: 'ERROR',
        httpCode: loginRes.httpCode,
        summaryText: `自動登入失敗：${loginRes.message}`,
        responseBody: loginRes.responseBody,
        elapsedMs: Math.round(performance.now() - start),
        usedAutoLogin: true,
        errorMessage: `自動登入失敗：${loginRes.message}`
      };
    }
  }

  onStatusUpdate('SUBMITTING');

  try {
    const vars = {
      qr: qrContent,
      token: tokenToUse,
      username: profile.username,
      password: profile.password,
      label: profile.label
    };
    const renderedBody = renderTemplate(apiConfig.submitBodyTemplate, vars, apiConfig.submitContentType);
    const headers = parseExtraHeaders(apiConfig.submitExtraHeaders, vars);
    const authName = String(apiConfig.submitAuthHeaderName || '').trim();
    if (authName && tokenToUse) {
      headers[authName] = String(apiConfig.submitAuthHeaderTemplate || 'Bearer {{token}}')
        .split('{{token}}').join(tokenToUse)
        .split('{{username}}').join(profile.username);
    }

    const resp = await sendHttpRequest({
      url: submitUrl,
      method: apiConfig.submitMethod,
      contentType: apiConfig.submitContentType,
      body: renderedBody,
      headers,
      timeoutSeconds: apiConfig.timeoutSeconds,
      corsProxyUrl: pwaSettings?.corsProxyUrl,
      corsProxySecret: pwaSettings?.corsProxySecret
    });

    const elapsedMs = Math.round(performance.now() - start);
    const contentType = resp.headers['content-type'] || '';
    const summary = extractDisplaySummary(resp.body, contentType) || `(空回應 · ${resp.statusText})`;

    return {
      profileId: profile.id,
      profileLabel: profile.label,
      username: profile.username,
      status: resp.ok ? 'SUCCESS' : 'ERROR',
      httpCode: resp.status,
      summaryText: summary,
      responseHeaders: resp.headers || {},
      finalUrl: resp.finalUrl || submitUrl,
      responseBody: resp.body || `(空回應 · ${resp.statusText})`,
      elapsedMs,
      usedAutoLogin,
      errorMessage: resp.ok ? null : `HTTP ${resp.status} ${resp.statusText}`
    };
  } catch (err) {
    const msg = err?.message || String(err);
    return {
      profileId: profile.id,
      profileLabel: profile.label,
      username: profile.username,
      status: 'ERROR',
      httpCode: null,
      summaryText: msg,
      responseHeaders: {},
      finalUrl: submitUrl,
      responseBody: msg,
      elapsedMs: Math.round(performance.now() - start),
      usedAutoLogin,
      errorMessage: msg
    };
  }
}
