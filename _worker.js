/**
 * Cloudflare Pages advanced-mode worker. It runs only for /api/nvidia/* and /api/check* (see _routes.json).
 *
 * 1) NVIDIA proxy — NVIDIA's NIM API does not send CORS headers, so browsers cannot call it directly.
 *    /api/nvidia/models and /api/nvidia/chat/completions are forwarded to
 *    https://integrate.api.nvidia.com/v1/* using the caller's own Authorization header.
 *
 * 2) Link-check fetch — /api/check?url=... fetches a public publisher page server-side (Cloudflare's
 *    network) so automated link monitoring works on sites that block cross-origin browser requests.
 *    Private / local / metadata addresses are rejected, the response is capped at 1.5 MB, and only the
 *    page status, content type, final URL and body are returned for the browser to analyse.
 *
 * Nothing is stored or logged by this worker (no keys, headers or bodies).
 */

const NVIDIA_BASE = 'https://integrate.api.nvidia.com/v1';
const NVIDIA_PREFIX = '/api/nvidia';
const NVIDIA_PATHS = new Set(['/models', '/chat/completions']);
const CHECK_PATH = '/api/check';
const MAX_CHECK_BYTES = 1_500_000;
const CHECK_TIMEOUT_MS = 20_000;
const CHECK_USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function jsonError(status, message) {
  return new Response(JSON.stringify({ error: { message } }), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

function checkError(status, error, message) {
  return json({ ok: false, error, message }, status);
}

function isPrivateHost(raw) {
  const host = raw.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!host) return true;
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal') || host.endsWith('.home.arpa')) return true;
  if (host === '::1' || host === '::' || host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80') || host.startsWith('ff')) return true;
  if (host.startsWith('::ffff:127.') || host.startsWith('::ffff:10.') || host.startsWith('::ffff:192.168.') || host.startsWith('::ffff:169.254.')) return true;
  if (host.startsWith('::ffff:172.')) {
    const b = Number(host.split('.')[0].replace('::ffff:', ''));
    if (b >= 16 && b <= 31) return true;
  }
  if (/^[\d.]+$/.test(host)) {
    const m = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
    if (!m) return true; // non-canonical numeric host (e.g. 127.1, 2130706433)
    const a = Number(m[1]), b = Number(m[2]), c = Number(m[3]);
    if (m.slice(1).some((x) => Number(x) > 255)) return true;
    if (a === 0 || a === 10 || a === 127 || a >= 224) return true;
    if (a === 169 && b === 254) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a === 198 && (b === 18 || b === 19)) return true;
    if (a === 192 && b === 0) return true;
    if (a === 198 && b === 51) return true;
    if (a === 203 && b === 0 && c === 113) return true;
    return false;
  }
  if (!host.includes('.')) return true; // single-label internal hostname
  return false;
}

async function handleCheck(request) {
  const reqUrl = new URL(request.url);
  if (request.method !== 'GET') return checkError(405, 'method', 'Use GET for /api/check.');
  const raw = (reqUrl.searchParams.get('url') || '').trim();
  if (!raw || raw.length > 2048) return checkError(400, 'invalid', 'Provide a url parameter (max 2048 characters).');
  let target;
  try {
    target = new URL(raw);
  } catch {
    return checkError(400, 'invalid', 'The URL is not valid.');
  }
  if (target.protocol !== 'http:' && target.protocol !== 'https:') {
    return checkError(400, 'invalid', 'Only http:// and https:// URLs can be checked.');
  }
  if (target.username || target.password) {
    return checkError(400, 'invalid', 'URLs with embedded credentials cannot be checked.');
  }
  if (isPrivateHost(target.hostname)) {
    return checkError(400, 'invalid', 'Private, local and internal addresses cannot be checked.');
  }
  if (target.port && !['80', '443', '8080', '8443'].includes(target.port)) {
    return checkError(400, 'invalid', `Port ${target.port} is not supported for link checks.`);
  }

  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CHECK_TIMEOUT_MS);
  try {
    let res;
    try {
      res = await fetch(target.toString(), {
        method: 'GET',
        redirect: 'follow',
        signal: controller.signal,
        headers: {
          'User-Agent': CHECK_USER_AGENT,
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'en-US,en;q=0.9',
        },
        cf: { cacheTtl: 0, cacheEverything: false },
      });
    } catch (err) {
      if (controller.signal.aborted) {
        return json({ ok: false, error: 'timeout', message: `The page took longer than ${Math.round(CHECK_TIMEOUT_MS / 1000)} seconds to respond.` });
      }
      return json({ ok: false, error: 'fetch_failed', message: 'The checking server could not fetch this page (DNS, TLS, network, timeout or bot protection error).' });
    }

    const finalUrl = res.url || target.toString();
    try {
      const fu = new URL(finalUrl);
      if ((fu.protocol !== 'http:' && fu.protocol !== 'https:') || isPrivateHost(fu.hostname)) {
        try { await res.body?.cancel(); } catch { /* ignore */ }
        return json({ ok: false, error: 'fetch_failed', message: 'The page redirected to an address that is not allowed.' });
      }
    } catch {
      try { await res.body?.cancel(); } catch { /* ignore */ }
      return json({ ok: false, error: 'fetch_failed', message: 'The page redirected to an invalid URL.' });
    }

    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    const elapsedMs = Date.now() - started;
    if (contentType && !/html|xml|text\/plain/.test(contentType)) {
      try { await res.body?.cancel(); } catch { /* ignore */ }
      return json({ ok: true, status: res.status, finalUrl, contentType, body: '', truncated: false, bytes: 0, elapsedMs });
    }

    let body = '';
    let truncated = false;
    let bytes = 0;
    if (res.body) {
      const reader = res.body.getReader();
      const decoder = new TextDecoder('utf-8');
      const chunks = [];
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value || value.byteLength === 0) continue;
        if (bytes + value.byteLength > MAX_CHECK_BYTES) {
          const remaining = MAX_CHECK_BYTES - bytes;
          if (remaining > 0) {
            chunks.push(decoder.decode(value.subarray(0, remaining), { stream: true }));
            bytes += remaining;
          }
          truncated = true;
          try { await reader.cancel(); } catch { /* ignore */ }
          break;
        }
        bytes += value.byteLength;
        chunks.push(decoder.decode(value, { stream: true }));
      }
      chunks.push(decoder.decode());
      body = chunks.join('');
    }

    return json({
      ok: true, status: res.status, finalUrl, contentType, body, truncated, bytes,
      elapsedMs: Date.now() - started,
    });
  } finally {
    clearTimeout(timer);
  }
}

async function handleNvidia(request, url) {
  const sub = url.pathname.slice(NVIDIA_PREFIX.length) || '/';
  if (!NVIDIA_PATHS.has(sub)) return jsonError(404, 'Unknown NVIDIA API path.');

  if (request.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: { allow: 'GET, POST, OPTIONS', 'cache-control': 'no-store' },
    });
  }
  if (sub === '/models' && request.method !== 'GET') return jsonError(405, 'Use GET for /models.');
  if (sub === '/chat/completions' && request.method !== 'POST') return jsonError(405, 'Use POST for /chat/completions.');

  const auth = request.headers.get('authorization') || '';
  if (!/^Bearer\s+\S+/i.test(auth)) {
    return jsonError(401, 'Missing NVIDIA API key. Add your key in AI models.');
  }

  const headers = new Headers();
  headers.set('authorization', auth);
  headers.set('accept', request.headers.get('accept') || 'application/json');
  if (request.method === 'POST') {
    headers.set('content-type', request.headers.get('content-type') || 'application/json');
  }

  let upstream;
  try {
    upstream = await fetch(NVIDIA_BASE + sub + url.search, {
      method: request.method,
      headers,
      body: request.method === 'POST' ? request.body : undefined,
    });
  } catch {
    return jsonError(502, 'The proxy could not reach NVIDIA. Try again in a moment.');
  }

  const out = new Headers();
  out.set('content-type', upstream.headers.get('content-type') || 'application/json; charset=utf-8');
  out.set('cache-control', 'no-store');
  return new Response(upstream.body, { status: upstream.status, headers: out });
}

export default {
  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === CHECK_PATH) return handleCheck(request);
    if (url.pathname === NVIDIA_PREFIX || url.pathname.startsWith(NVIDIA_PREFIX + '/')) {
      return handleNvidia(request, url);
    }
    return jsonError(404, 'Not found.');
  },
};
