/**
 * BatchQRClient iOS PWA — Cloudflare Workers CORS 轉發代理
 *
 * 適用情境：
 * 1. iOS Safari PWA 無法直接跨域對逢甲大學打卡伺服器 (*.fcu.edu.tw) 發送 POST 請求，
 *    且瀏覽器 Fetch API 禁止手動覆寫 User-Agent 與跨轉址 Cookie。
 * 2. 本 Worker 支援「獨立單次請求記憶體 CookieJar + 302 轉址追蹤」，
 *    完整模擬 Android 版 OkHttp InMemoryCookieJar（保留 ASP.NET_SessionId / FCU_WAF 不互相汙染）。
 * 3. 同時支援轉發 GitHub OAuth Device Flow (github.com/login/device/code & /login/oauth/access_token)。
 *
 * 部署方式（免費版每日 100,000 次請求）：
 * - 方式 A：前往 Cloudflare Dashboard → Workers & Pages → Create Worker → 貼上本檔全部程式碼 → Deploy。
 * - 方式 B：於本資料夾執行 `npx wrangler deploy`。
 *
 * 選填環境變數 (Wrangler / Dashboard Settings → Variables)：
 * - PROXY_SECRET：若設定，請求須攜帶相符的 `X-Proxy-Key` Header 才會放行。
 * - ALLOWED_HOSTS：逗號分隔的允許目標網域白名單（預設允許 *.fcu.edu.tw, github.com, api.github.com）。
 */

const DEFAULT_ALLOWED_HOSTS = [
  '.fcu.edu.tw',
  'github.com',
  'api.github.com'
];

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Proxy-Key, X-Proxy-Target',
  'Access-Control-Max-Age': '86400'
};

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      ...CORS_HEADERS,
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store'
    }
  });
}

function isHostAllowed(hostname, env) {
  const host = String(hostname || '').toLowerCase();
  const rawList = (env?.ALLOWED_HOSTS || '').trim();
  const allowList = rawList
    ? rawList.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)
    : DEFAULT_ALLOWED_HOSTS;

  if (allowList.includes('*')) return true;
  return allowList.some((rule) => {
    if (rule.startsWith('.')) {
      return host === rule.slice(1) || host.endsWith(rule);
    }
    return host === rule;
  });
}

/**
 * Per-request isolated CookieJar so 302 redirects preserve ASP.NET_SessionId / FCU_WAF
 * without leaking cookies across different accounts.
 */
function mergeSetCookies(cookieMap, headers) {
  let setCookies = [];
  if (typeof headers.getSetCookie === 'function') {
    setCookies = headers.getSetCookie();
  } else {
    const single = headers.get('set-cookie');
    if (single) setCookies = single.split(/,(?=\s*[^;=]+=)/);
  }
  for (const raw of setCookies) {
    const pair = String(raw || '').split(';')[0].trim();
    const eq = pair.indexOf('=');
    if (eq > 0) {
      const name = pair.slice(0, eq).trim();
      const val = pair.slice(eq + 1).trim();
      if (name) cookieMap.set(name, val);
    }
  }
}

function buildCookieHeader(cookieMap) {
  if (cookieMap.size === 0) return '';
  return Array.from(cookieMap.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
}

async function fetchWithIsolatedRedirects({ url, method, headers, body, followRedirects = true, env }) {
  const cookieMap = new Map();
  let currentUrl = url;
  let currentMethod = String(method || 'POST').toUpperCase();
  let currentBody = currentMethod === 'GET' || currentMethod === 'HEAD' ? undefined : body;

  const baseHeaders = {};
  for (const [k, v] of Object.entries(headers || {})) {
    const lower = k.toLowerCase();
    if (lower === 'host' || lower === 'content-length' || lower === 'connection') continue;
    baseHeaders[k] = String(v);
  }

  let resp = null;
  const maxRedirects = followRedirects ? 6 : 0;

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const parsedUrl = new URL(currentUrl);
    if (!['http:', 'https:'].includes(parsedUrl.protocol)) {
      throw new Error('僅允許 HTTP/HTTPS 目標網址');
    }
    if (!isHostAllowed(parsedUrl.hostname, env)) {
      throw new Error(`目標網域不在白名單內：${parsedUrl.hostname}`);
    }

    const reqHeaders = new Headers(hop === 0 ? baseHeaders : {});
    if (hop > 0) {
      // Preserve UA / X-Requested-With / Accept across redirects
      for (const [k, v] of Object.entries(baseHeaders)) {
        const lower = k.toLowerCase();
        if (lower === 'user-agent' || lower === 'x-requested-with' || lower === 'accept') {
          reqHeaders.set(k, v);
        }
      }
    }
    const cookieStr = buildCookieHeader(cookieMap);
    if (cookieStr) {
      reqHeaders.set('Cookie', cookieStr);
    }

    resp = await fetch(currentUrl, {
      method: currentMethod,
      headers: reqHeaders,
      body: currentMethod === 'GET' || currentMethod === 'HEAD' ? undefined : currentBody,
      redirect: 'manual'
    });

    mergeSetCookies(cookieMap, resp.headers);

    const isRedirect = resp.status >= 300 && resp.status < 400;
    const location = resp.headers.get('location');
    if (!followRedirects || !isRedirect || !location) {
      break;
    }

    currentUrl = new URL(location, currentUrl).toString();
    if (resp.status === 301 || resp.status === 302 || resp.status === 303) {
      currentMethod = 'GET';
      currentBody = undefined;
    }
  }

  const outHeaders = {};
  resp.headers.forEach((v, k) => {
    outHeaders[k.toLowerCase()] = v;
  });
  const textBody = await resp.text();

  return {
    ok: resp.ok,
    status: resp.status,
    statusText: resp.statusText,
    finalUrl: currentUrl,
    headers: outHeaders,
    body: textBody
  };
}

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    // Health check endpoint
    const reqUrl = new URL(request.url);
    if (request.method === 'GET' && !reqUrl.searchParams.has('url')) {
      return jsonResponse({
        service: 'BatchQRClient CORS Proxy Worker',
        status: 'ok',
        usage: 'POST JSON { url, method, headers, body, followRedirects }'
      });
    }

    // Optional secret key protection
    const requiredSecret = (env?.PROXY_SECRET || '').trim();
    if (requiredSecret) {
      const provided = (request.headers.get('X-Proxy-Key') || '').trim();
      if (provided !== requiredSecret) {
        return jsonResponse({ ok: false, error: 'Unauthorized: invalid X-Proxy-Key' }, 401);
      }
    }

    try {
      // Mode 1: JSON Envelope POST (Primary mode used by BatchQRClient iOS PWA)
      const contentType = (request.headers.get('content-type') || '').toLowerCase();
      if (request.method === 'POST' && contentType.includes('application/json') && !reqUrl.searchParams.has('url')) {
        const payload = await request.json();
        if (!payload?.url) {
          return jsonResponse({ ok: false, error: 'Missing target url in JSON body' }, 400);
        }
        const result = await fetchWithIsolatedRedirects({
          url: String(payload.url),
          method: payload.method || 'POST',
          headers: payload.headers || {},
          body: payload.body ?? null,
          followRedirects: payload.followRedirects !== false,
          env
        });
        return jsonResponse(result, 200);
      }

      // Mode 2: Direct Query Proxy (?url=https://...)
      const targetUrl = (reqUrl.searchParams.get('url') || request.headers.get('X-Proxy-Target') || '').trim();
      if (!targetUrl) {
        return jsonResponse({ ok: false, error: 'Missing url parameter or JSON envelope' }, 400);
      }
      const forwardHeaders = {};
      for (const [k, v] of request.headers.entries()) {
        const lower = k.toLowerCase();
        if (lower === 'host' || lower === 'x-proxy-key' || lower === 'x-proxy-target' || lower.startsWith('cf-')) {
          continue;
        }
        forwardHeaders[k] = v;
      }
      const bodyText = request.method === 'GET' || request.method === 'HEAD' ? null : await request.text();
      const result = await fetchWithIsolatedRedirects({
        url: targetUrl,
        method: request.method,
        headers: forwardHeaders,
        body: bodyText,
        followRedirects: true,
        env
      });

      return new Response(result.body, {
        status: result.status,
        headers: {
          ...CORS_HEADERS,
          'Content-Type': result.headers['content-type'] || 'text/plain; charset=utf-8'
        }
      });
    } catch (err) {
      return jsonResponse({ ok: false, error: err?.message || String(err) }, 502);
    }
  }
};
