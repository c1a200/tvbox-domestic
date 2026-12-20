import type { Context } from 'hono';
import { BASE_URL_PLACEHOLDER } from './config';
import type { AppConfig } from './types';

function parseForwardedProto(value: string | undefined): string {
  if (!value || value.includes(',')) return '';
  const proto = value.trim().toLowerCase();
  return proto === 'http' || proto === 'https' ? proto : '';
}

/**
 * request 模式不登记任何公开域名：
 * - Cloudflare 使用当前请求 URL（同一 Worker 绑定多个域名时各自命中）；
 * - Render 使用请求自身的 Host；转发协议仅用于恢复 TLS 终止前的 HTTPS。
 */
export function getRequestBaseUrl(
  c: Context,
  config: Pick<AppConfig, 'platform' | 'baseUrlMode' | 'localBaseUrl'>,
  legacyFallback = '',
): string {
  let requestUrl: URL | null = null;
  try {
    requestUrl = new URL(c.req.url);
  } catch {
    // Keep the legacy fallback below for malformed non-HTTP test/runtime requests.
  }

  if (config.baseUrlMode === 'local') {
    const host = c.req.header('Host');
    const fallback = (config.localBaseUrl || legacyFallback).replace(/\/$/, '');
    if (!host) return fallback;
    const proto = c.req.header('X-Forwarded-Proto')?.split(',')[0].trim().toLowerCase() || 'http';
    return ['http', 'https'].includes(proto) ? `${proto}://${host}` : fallback;
  }

  if (config.platform === 'cf') {
    if (requestUrl) return requestUrl.origin;
    const fallback = (config.localBaseUrl || legacyFallback).replace(/\/$/, '');
    return fallback;
  }

  const fallbackOrigin = requestUrl?.origin
    || (config.localBaseUrl || legacyFallback).replace(/\/$/, '');
  if (!requestUrl) return fallbackOrigin;
  // Node reconstructs the request URL from Host, not X-Forwarded-Host. Never let
  // an arbitrary client select a different origin or downgrade an HTTPS URL.
  const proto = requestUrl.protocol === 'https:'
    || parseForwardedProto(c.req.header('X-Forwarded-Proto')) === 'https'
    ? 'https' : 'http';
  return `${proto}://${requestUrl.host}`;
}

export function applyBaseUrlPlaceholder(json: string, baseUrl: string): string {
  // Function replacers avoid interpreting "$&", "$'" and similar sequences in a
  // request-derived origin. Cover both raw and URL-encoded placeholders in any case.
  return json.replace(/\{\{BASE_URL\}\}|%7B%7BBASE_URL%7D%7D/gi, () => baseUrl);
}

function stripHostPort(host: string): string {
  if (host.startsWith('[')) {
    const closeIdx = host.indexOf(']');
    if (closeIdx === -1) return host;
    return host.substring(1, closeIdx);
  }
  const firstColonIdx = host.indexOf(':');
  if (firstColonIdx === -1) return host;
  if (host.indexOf(':', firstColonIdx + 1) !== -1) return host;
  return host.substring(0, firstColonIdx);
}

export function isLanHost(host: string): boolean {
  const lower = stripHostPort(host).toLowerCase();

  if (lower === 'localhost') return true;

  const ipv4Match = lower.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const a = Number(ipv4Match[1]);
    const b = Number(ipv4Match[2]);
    if (a > 255 || Number(ipv4Match[3]) > 255 || Number(ipv4Match[4]) > 255) return false;
    if (a === 127) return true;
    if (a === 10) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    return false;
  }

  if (lower === '::1') return true;
  if (lower.startsWith('::ffff:')) return false;
  if (/^f[cd][0-9a-f]{2}:/.test(lower)) return true;
  if (/^fe[89ab][0-9a-f]:/.test(lower)) return true;

  return false;
}

export function assertHostAllowed(actualBase: string, fallback: string, dmzEnabled: boolean): boolean {
  if (actualBase === fallback) return true;
  if (dmzEnabled) return true;
  try {
    return isLanHost(new URL(actualBase).hostname);
  } catch {
    return false;
  }
}
