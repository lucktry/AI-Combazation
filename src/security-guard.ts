import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

const ALLOWED_BRIDGE_HOSTS = new Set([
  'chat.deepseek.com',
  'chatgpt.com',
  'chat.openai.com',
  'claude.ai',
  'gemini.google.com',
  'aistudio.google.com',
  'kimi.moonshot.cn',
  'kimi.com',
  'chat.qwen.ai',
  'chatglm.cn',
  'grok.com',
]);

function extractHostAndPort(hostHeader: string | undefined): { hostname: string; port: string } {
  const raw = String(hostHeader || '').trim().toLowerCase();
  if (!raw) return { hostname: '', port: '' };
  if (raw.startsWith('[')) {
    const closeIdx = raw.indexOf(']');
    if (closeIdx < 0) return { hostname: raw, port: '' };
    const hostname = raw.slice(0, closeIdx + 1);
    const rest = raw.slice(closeIdx + 1);
    const port = rest.startsWith(':') ? rest.slice(1) : '';
    return { hostname, port };
  }
  const colonIdx = raw.lastIndexOf(':');
  if (colonIdx > -1) {
    return {
      hostname: raw.slice(0, colonIdx),
      port: raw.slice(colonIdx + 1),
    };
  }
  return { hostname: raw, port: '' };
}

function timingSafeEqualsString(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function isAllowedHostHeader(hostHeader: string | undefined, bindHost: string): boolean {
  if (!hostHeader || !hostHeader.trim()) return false;
  const { hostname } = extractHostAndPort(hostHeader);
  if (!hostname) return false;
  if (LOOPBACK_HOSTS.has(hostname)) return true;

  const normalizedBind = String(bindHost || '').trim().toLowerCase();
  if (normalizedBind && normalizedBind !== '0.0.0.0' && normalizedBind !== '::') {
    const bareBind = normalizedBind.replace(/^\[|\]$/g, '');
    const bareHost = hostname.replace(/^\[|\]$/g, '');
    if (bareHost === bareBind) return true;
  }
  return false;
}

export function isSameLocalOrigin(
  origin: string | undefined,
  reqHostHeader: string | undefined
): boolean {
  if (!origin || !origin.trim()) return false;
  let parsed: URL;
  try {
    parsed = new URL(origin.trim());
  } catch {
    return false;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return false;
  }
  const originHost = parsed.hostname.toLowerCase();
  if (!LOOPBACK_HOSTS.has(originHost)) {
    return false;
  }
  const reqHp = extractHostAndPort(reqHostHeader);
  const originPort = parsed.port || (parsed.protocol === 'https:' ? '443' : '80');
  const reqPort = reqHp.port || (parsed.protocol === 'https:' ? '443' : '80');
  return originPort === reqPort;
}

export function isAllowedBridgeOrigin(
  origin: string | undefined,
  reqHostHeader: string | undefined
): boolean {
  if (!origin || !origin.trim()) return true;
  const trimmed = origin.trim();
  if (trimmed.startsWith('chrome-extension://') || trimmed.startsWith('moz-extension://')) {
    return true;
  }
  if (isSameLocalOrigin(trimmed, reqHostHeader)) {
    return true;
  }
  try {
    const parsed = new URL(trimmed);
    return ALLOWED_BRIDGE_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

export function applySecurityHeaders(res: ServerResponse, options: { isHtml?: boolean } = {}): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'no-referrer');
  if (options.isHtml) {
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self' ws://127.0.0.1:* ws://localhost:*; font-src 'self' data:; object-src 'none'; base-uri 'self'; frame-ancestors 'self'"
    );
  }
}

function extractRequestToken(req: IncomingMessage): string {
  const headerToken = req.headers['x-combazation-token'];
  if (typeof headerToken === 'string' && headerToken.trim()) {
    return headerToken.trim();
  }
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.toLowerCase().startsWith('bearer ')) {
    return authHeader.slice(7).trim();
  }
  return '';
}

export function verifyHttpRequestSecurity(
  req: IncomingMessage,
  res: ServerResponse,
  options: {
    bindHost: string;
    authToken?: string;
    isNativePickerPath: boolean;
    requiresAuth?: boolean;
  }
): { ok: true } | { ok: false; status: number; error: string } {
  if (!isAllowedHostHeader(req.headers.host, options.bindHost)) {
    return {
      ok: false,
      status: 403,
      error: 'Invalid Host header blocked by local security policy',
    };
  }

  const originHeader = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
  if (originHeader) {
    if (!isSameLocalOrigin(originHeader, req.headers.host)) {
      return {
        ok: false,
        status: 403,
        error: 'Cross-origin request blocked by local security policy',
      };
    }
    if (!options.isNativePickerPath) {
      res.setHeader('Access-Control-Allow-Origin', originHeader);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
      res.setHeader(
        'Access-Control-Allow-Headers',
        'Content-Type, Authorization, X-Combazation-Token'
      );
    }
  }

  const expectedToken = (options.authToken || '').trim();
  if (expectedToken && options.requiresAuth) {
    const provided = extractRequestToken(req);
    if (!provided || !timingSafeEqualsString(provided, expectedToken)) {
      return {
        ok: false,
        status: 401,
        error: 'Unauthorized: missing or invalid local session token',
      };
    }
  }

  return { ok: true };
}

export function verifyWebSocketUpgradeSecurity(
  req: IncomingMessage,
  channel: 'ui' | 'bridge',
  options: { bindHost: string; authToken?: string }
): { ok: true } | { ok: false; status: number; error: string } {
  if (!isAllowedHostHeader(req.headers.host, options.bindHost)) {
    return {
      ok: false,
      status: 403,
      error: 'Invalid Host header blocked by local WebSocket security policy',
    };
  }

  const originHeader = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
  if (originHeader) {
    const allowed =
      channel === 'ui'
        ? isSameLocalOrigin(originHeader, req.headers.host)
        : isAllowedBridgeOrigin(originHeader, req.headers.host);
    if (!allowed) {
      return {
        ok: false,
        status: 403,
        error: `Cross-origin WebSocket upgrade blocked for /ws/${channel}`,
      };
    }
  }

  const expectedToken = (options.authToken || '').trim();
  if (expectedToken) {
    let provided = extractRequestToken(req);
    if (!provided) {
      try {
        const reqUrl = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);
        provided = (reqUrl.searchParams.get('token') || '').trim();
      } catch {
        provided = '';
      }
    }
    if (!provided || !timingSafeEqualsString(provided, expectedToken)) {
      return {
        ok: false,
        status: 401,
        error: 'Unauthorized WebSocket upgrade',
      };
    }
  }

  return { ok: true };
}
