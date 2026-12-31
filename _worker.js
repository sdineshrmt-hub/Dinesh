/**
 * Cloudflare Pages advanced-mode worker. It runs only for /api/nvidia/* (see _routes.json).
 *
 * NVIDIA's NIM API does not send CORS headers, so browsers cannot call it directly.
 * This worker forwards /api/nvidia/models and /api/nvidia/chat/completions to
 * https://integrate.api.nvidia.com/v1/* using the caller's own Authorization header.
 * It stores nothing and logs no headers, keys or bodies.
 */

const NVIDIA_BASE = 'https://integrate.api.nvidia.com/v1';
const PREFIX = '/api/nvidia';
const ALLOWED_PATHS = new Set(['/models', '/chat/completions']);

function jsonError(status, message) {
  return new Response(JSON.stringify({ error: { message } }), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  });
}

export default {
  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname !== PREFIX && !url.pathname.startsWith(PREFIX + '/')) {
      return jsonError(404, 'Not found.');
    }
    const sub = url.pathname.slice(PREFIX.length) || '/';
    if (!ALLOWED_PATHS.has(sub)) return jsonError(404, 'Unknown NVIDIA API path.');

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
  },
};
