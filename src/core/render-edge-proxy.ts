import {
  isConfigEdgeCacheableRequest,
  serveConfigWithEdgeCache,
  type ConfigEdgeCacheOptions,
  type EdgeCacheExecutionContext,
} from './config-edge-cache';

export const DEFAULT_RENDER_EDGE_HOST = 'box.176111.xyz';
export const DEFAULT_RENDER_UPSTREAM_ORIGIN = 'https://box666.onrender.com';
export const DEFAULT_TVGATE_UPSTREAM_ORIGIN = 'https://tvgate.onrender.com';
const RENDER_WARMUP_PATH = '/version';
const TVGATE_WARMUP_PATH = '/healthz';
const RENDER_WARMUP_TIMEOUT_MS = 25000;

const HOP_BY_HOP_HEADERS = [
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'host',
];

const CONDITIONAL_HEADERS = [
  'if-match',
  'if-none-match',
  'if-modified-since',
  'if-unmodified-since',
  'range',
  'if-range',
];

const UPSTREAM_REQUEST_HEADERS_TO_STRIP = [
  'cf-connecting-ip',
  'cf-ipcountry',
  'cf-ray',
  'cf-visitor',
  'cf-worker',
  'cdn-loop',
  'x-forwarded-for',
  'x-real-ip',
];

const UPSTREAM_RESPONSE_HEADERS_TO_STRIP = [
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'age',
  'cf-apo-via',
  'cf-cache-status',
  'cf-edge-cache',
  'cf-mitigated',
  'cf-polished',
  'cf-ray',
  'rndr-id',
  'x-render-origin-server',
];

export interface RenderEdgeProxyOptions extends ConfigEdgeCacheOptions {
  upstreamOrigin?: string;
  fetchImpl?: typeof fetch;
}

export interface RenderWarmupOptions {
  upstreamOrigin?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

function normalizeOrigin(origin: string): string {
  return origin.replace(/\/+$/, '');
}

export async function warmRenderUpstream(
  options: RenderWarmupOptions = {},
): Promise<boolean> {
  const upstreamOrigin = normalizeOrigin(
    options.upstreamOrigin || DEFAULT_RENDER_UPSTREAM_ORIGIN,
  );
  return warmUpstreamEndpoint(`${upstreamOrigin}${RENDER_WARMUP_PATH}`, options);
}

export async function warmTvgateUpstream(
  options: RenderWarmupOptions = {},
): Promise<boolean> {
  const upstreamOrigin = normalizeOrigin(
    options.upstreamOrigin || DEFAULT_TVGATE_UPSTREAM_ORIGIN,
  );
  return warmUpstreamEndpoint(`${upstreamOrigin}${TVGATE_WARMUP_PATH}`, options);
}

async function warmUpstreamEndpoint(
  url: string,
  options: RenderWarmupOptions,
): Promise<boolean> {
  const fetchImpl = options.fetchImpl || fetch;
  const timeoutMs = options.timeoutMs ?? RENDER_WARMUP_TIMEOUT_MS;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(url, {
      method: 'GET',
      headers: { 'cache-control': 'no-cache' },
      signal: controller.signal,
    });
    await response.arrayBuffer().catch(() => undefined);
    return response.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export function isRenderEdgeHostname(
  hostname: string,
  expected = DEFAULT_RENDER_EDGE_HOST,
): boolean {
  return hostname.trim().toLowerCase().replace(/\.$/, '') === expected;
}

export function isRenderEdgeRequest(
  request: Request,
  expectedHost = DEFAULT_RENDER_EDGE_HOST,
): boolean {
  try {
    return isRenderEdgeHostname(new URL(request.url).hostname, expectedHost);
  } catch {
    return false;
  }
}

function upstreamUrl(requestUrl: string, upstreamOrigin: string): string {
  const source = new URL(requestUrl);
  return `${upstreamOrigin}${source.pathname}${source.search}`;
}

function buildUpstreamRequest(
  request: Request,
  upstreamOrigin: string,
  configFetch: boolean,
): Request {
  const publicUrl = new URL(request.url);
  const headers = new Headers(request.headers);
  for (const name of HOP_BY_HOP_HEADERS) headers.delete(name);
  for (const name of UPSTREAM_REQUEST_HEADERS_TO_STRIP) headers.delete(name);

  headers.set('x-forwarded-host', publicUrl.host);
  headers.set('x-forwarded-proto', publicUrl.protocol.replace(':', ''));

  if (configFetch) {
    for (const name of CONDITIONAL_HEADERS) headers.delete(name);
    headers.delete('cache-control');
    headers.delete('pragma');
    headers.set('accept-encoding', 'identity');
  }

  const method = request.method.toUpperCase();
  const hasBody = method !== 'GET' && method !== 'HEAD';
  const init: RequestInit & { duplex?: 'half' } = {
    method,
    headers,
    body: hasBody ? request.body : undefined,
    redirect: 'manual',
  };
  if (hasBody) init.duplex = 'half';
  return new Request(upstreamUrl(request.url, upstreamOrigin), init);
}

function rewriteUpstreamOrigin(
  value: string,
  upstreamOrigin: string,
  publicOrigin: string,
): string | null {
  if (!value.startsWith(upstreamOrigin)) return null;
  const suffix = value.slice(upstreamOrigin.length);
  if (suffix === '' || suffix.startsWith('/') || suffix.startsWith('?') || suffix.startsWith('#')) {
    return `${publicOrigin}${suffix}`;
  }
  return null;
}

function sanitizeUpstreamHeaders(
  source: Headers,
  configFetch: boolean,
  upstreamOrigin: string,
  publicOrigin: string,
): Headers {
  const headers = new Headers(source);
  for (const name of UPSTREAM_RESPONSE_HEADERS_TO_STRIP) headers.delete(name);
  if (configFetch) {
    // The cached body is always requested as identity; the edge handles client compression.
    headers.delete('vary');
  }
  const location = headers.get('location');
  if (location) {
    const rewritten = rewriteUpstreamOrigin(location, upstreamOrigin, publicOrigin);
    if (rewritten !== null) headers.set('location', rewritten);
  }
  return headers;
}

async function fetchRenderUpstream(
  request: Request,
  upstreamOrigin: string,
  fetchImpl: typeof fetch,
  configFetch: boolean,
): Promise<Response> {
  const publicOrigin = new URL(request.url).origin;
  const upstreamRequest = buildUpstreamRequest(request, upstreamOrigin, configFetch);

  let upstreamResponse: Response;
  try {
    upstreamResponse = await fetchImpl(upstreamRequest);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.warn('[render-edge] upstream fetch failed:', message);
    return new Response('Render upstream unavailable', {
      status: 502,
      statusText: 'Bad Gateway',
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-store',
      },
    });
  }

  const headers = sanitizeUpstreamHeaders(
    upstreamResponse.headers,
    configFetch,
    upstreamOrigin,
    publicOrigin,
  );
  return new Response(upstreamResponse.body, {
    status: upstreamResponse.status,
    statusText: upstreamResponse.statusText,
    headers,
  });
}

export async function handleRenderEdgeRequest(
  request: Request,
  executionCtx: EdgeCacheExecutionContext,
  options: RenderEdgeProxyOptions = {},
): Promise<Response> {
  const upstreamOrigin = normalizeOrigin(
    options.upstreamOrigin || DEFAULT_RENDER_UPSTREAM_ORIGIN,
  );
  const fetchImpl = options.fetchImpl || fetch;

  if (isConfigEdgeCacheableRequest(request)) {
    return serveConfigWithEdgeCache(
      request,
      executionCtx,
      (requestOverride = request) =>
        fetchRenderUpstream(requestOverride, upstreamOrigin, fetchImpl, true),
      {
        cache: options.cache,
        ttlMs: options.ttlMs,
        staleWhileRevalidateMs: options.staleWhileRevalidateMs,
        now: options.now,
      },
    );
  }

  return fetchRenderUpstream(request, upstreamOrigin, fetchImpl, false);
}
