import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DEFAULT_PUBLIC_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');

const PAGE_ROUTES = new Map([
  ['/', { file: 'index.html', type: 'text/html; charset=utf-8' }],
  ['/index.html', { file: 'index.html', type: 'text/html; charset=utf-8' }],
  ['/style.css', { file: 'style.css', type: 'text/css; charset=utf-8' }],
  ['/app.js', { file: 'app.js', type: 'text/javascript; charset=utf-8' }],
  ['/favicon.svg', { file: 'favicon.svg', type: 'image/svg+xml; charset=utf-8' }]
]);

const COMMON_HEADERS = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'x-frame-options': 'DENY',
  'permissions-policy': 'camera=(), microphone=(), geolocation=()',
  'content-security-policy':
    "default-src 'none'; style-src 'self'; script-src 'self'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'cross-origin-resource-policy': 'same-origin'
};

function sendJson(res, method, status, body, extraHeaders = {}) {
  const payload = Buffer.from(JSON.stringify(body), 'utf8');
  res.writeHead(status, {
    ...COMMON_HEADERS,
    'cache-control': 'no-store',
    'content-type': 'application/json; charset=utf-8',
    'content-length': payload.length,
    ...extraHeaders
  });
  res.end(method === 'HEAD' ? undefined : payload);
}

function sendText(res, method, status, contentType, text) {
  const payload = Buffer.from(text, 'utf8');
  res.writeHead(status, {
    ...COMMON_HEADERS,
    'cache-control': 'no-store',
    'content-type': contentType,
    'content-length': payload.length
  });
  res.end(method === 'HEAD' ? undefined : payload);
}

export function createApp({ service, publicDir = DEFAULT_PUBLIC_DIR } = {}) {
  if (!service || typeof service.get !== 'function') {
    throw new TypeError('createApp requires a service with a get() method');
  }

  return async function handle(req, res) {
    const method = req.method || 'GET';
    let pathname;
    try {
      pathname = new URL(req.url || '/', 'http://dashboard.local').pathname;
    } catch {
      sendJson(res, method, 400, {
        ok: false,
        error: { code: 'bad_request', message: 'リクエストを解釈できませんでした。' }
      });
      return;
    }

    if (method !== 'GET' && method !== 'HEAD') {
      sendJson(
        res,
        method,
        405,
        { ok: false, error: { code: 'method_not_allowed', message: 'GETのみ利用できます。' } },
        { allow: 'GET, HEAD' }
      );
      return;
    }

    if (pathname === '/api/usage') {
      try {
        const result = await service.get();
        sendJson(res, method, result.httpStatus, result.body);
      } catch {
        sendJson(res, method, 500, {
          ok: false,
          error: {
            code: 'internal_error',
            message: '使用量の取得中に予期しないエラーが発生しました。'
          }
        });
      }
      return;
    }

    if (pathname === '/healthz') {
      sendJson(res, method, 200, {
        ok: true,
        service: 'openkodo-usage-dashboard',
        time: new Date().toISOString()
      });
      return;
    }

    const route = PAGE_ROUTES.get(pathname);
    if (route) {
      try {
        const body = await readFile(path.join(publicDir, route.file));
        res.writeHead(200, {
          ...COMMON_HEADERS,
          'cache-control': 'no-store',
          'content-type': route.type,
          'content-length': body.length
        });
        res.end(method === 'HEAD' ? undefined : body);
      } catch {
        sendText(res, method, 500, 'text/plain; charset=utf-8', '画面ファイルを読み込めませんでした。');
      }
      return;
    }

    sendText(res, method, 404, 'text/plain; charset=utf-8', 'Not found');
  };
}
