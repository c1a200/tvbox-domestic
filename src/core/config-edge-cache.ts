const CONFIG_EDGE_CACHE_TTL_MS = 30000;
const LIVE_EDGE_CACHE_TTL_MS = 60000;
// 空闲超过新鲜期后仍先返回旧正文并后台刷新，避免低访问频率下每次下载都冷启动。
// 配置旧正文只保留 5 分钟，避免错误响应或部署前的旧版本长期驻留边缘缓存；
// 直播内容变化更快，同样只保留 5 分钟。
const CONFIG_EDGE_STALE_TTL_MS = 5 * 60 * 1000;
const LIVE_EDGE_STALE_TTL_MS = 5 * 60 * 1000;
const DEFAULT_MAX_CACHEABLE_BODY_BYTES = 2 * 1024 * 1024;
const CACHED_AT_HEADER = 'X-TVBox-Edge-Cached-At';
const ORIGIN_CACHE_CONTROL_HEADER = 'X-TVBox-Origin-Cache-Control';
// 内部存储键带 schema 版本，部署后可绕过历史坏缓存；该参数只给 Cache API 使用，
// 不会出现在回源请求或客户端响应中。
const CONFIG_EDGE_CACHE_SCHEMA = 'v2';
const CONFIG_PATH_RE = /^(?:\/|\/(?:index\.json|config-full\.json)|\/auth\/[^/]+(?:\/(?:index\.json|config-full\.json))?\/?)$/;
const LIVE_AGGREGATE_PATH_RE = /^(?:\/(?:live|lives|live-config)|\/auth\/[^/]+\/(?:live|lives|live-config))\/?$/;
const LIVE_SOURCE_PATH_RE = /^(?:\/auth\/[^/]+)?\/(?:live|lives)\/[^/]+$/;
const CACHEABLE_LIVE_STATES = new Set(['ready', 'runtime-cache', 'rebuilt']);

export interface EdgeResponseCache {
  match(request: Request): Promise<Response | undefined>;
  put(request: Request, response: Response): Promise<void>;
  delete(request: Request): Promise<boolean>;
}

export interface EdgeCacheExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
}

export interface ConfigEdgeCacheOptions {
  cache?: EdgeResponseCache | null;
  ttlMs?: number;
  staleWhileRevalidateMs?: number;
  now?: () => number;
  maxBodyBytes?: number;
  // 只有 CF Worker 的分离式直播入口启用；Render 的 /live/<key> 是播放代理。
  cacheLiveSourceEntries?: boolean;
}

type ConfigCompute = (request?: Request) => Response | Promise<Response>;

type BufferedBodyResult =
  | { kind: 'complete'; bytes: Uint8Array }
  | { kind: 'too-large'; response: Response }
  | { kind: 'failed'; response: Response };

interface PreparedOriginResponse {
  delivered: Response;
  storageResponse?: Response;
}

export function isLiveAggregateEdgeCacheableRequest(request: Request): boolean {
  if (request.method !== 'GET') return false;
  try {
    return LIVE_AGGREGATE_PATH_RE.test(new URL(request.url).pathname);
  } catch {
    return false;
  }
}

export function isLiveSourceEdgeCacheableRequest(request: Request): boolean {
  if (request.method !== 'GET') return false;
  try {
    return LIVE_SOURCE_PATH_RE.test(new URL(request.url).pathname);
  } catch {
    return false;
  }
}

// 保留旧导出名以兼容调用方；当前覆盖启动配置和聚合直播入口。
export function isConfigEdgeCacheableRequest(request: Request): boolean {
  if (request.method !== 'GET') return false;
  try {
    const pathname = new URL(request.url).pathname;
    return CONFIG_PATH_RE.test(pathname) || LIVE_AGGREGATE_PATH_RE.test(pathname);
  } catch {
    return false;
  }
}

export function configEdgeCacheUrl(request: Request): string {
  const url = new URL(request.url);
  url.search = '';
  url.hash = '';
  return url.toString();
}

function backgroundRefreshRequest(request: Request): Request {
  const headers = new Headers(request.headers);
  for (const name of [
    'if-match',
    'if-none-match',
    'if-modified-since',
    'if-unmodified-since',
    'range',
    'if-range',
  ]) {
    headers.delete(name);
  }
  return new Request(configEdgeCacheUrl(request), {
    method: 'GET',
    headers,
  });
}

function edgeCacheStorageRequest(request: Request): Request {
  const url = new URL(configEdgeCacheUrl(request));
  url.searchParams.set('__tvbox_edge_cache', CONFIG_EDGE_CACHE_SCHEMA);
  return new Request(url.toString(), { method: 'GET' });
}

function matchesIfNoneMatch(header: string | null, etag: string): boolean {
  if (!header || !etag) return false;
  const normalizedEtag = etag.trim().replace(/^W\//, '');
  return header.split(',').some((raw) => {
    const token = raw.trim();
    if (token === '*') return true;
    return token.replace(/^W\//, '') === normalizedEtag;
  });
}

function clientHeaders(source: Headers, omitBodyHeaders = false): Headers {
  const headers = new Headers(source);
  headers.delete(CACHED_AT_HEADER);
  // Cache API 会按内部存储时长累加 Age；对外恢复较短的客户端缓存策略时，
  // 这个内部年龄不能泄漏，否则 Age 很快超过 max-age，客户端会反复重新下载。
  headers.delete('Age');
  const originalCacheControl = headers.get(ORIGIN_CACHE_CONTROL_HEADER);
  headers.delete(ORIGIN_CACHE_CONTROL_HEADER);
  if (originalCacheControl !== null) headers.set('Cache-Control', originalCacheControl);
  if (omitBodyHeaders) headers.delete('Content-Length');
  return headers;
}

function defaultEdgeCache(): EdgeResponseCache | null {
  if (typeof caches === 'undefined') return null;
  const edgeCaches = caches as unknown as { default?: EdgeResponseCache };
  return edgeCaches.default || null;
}

const pendingRefreshes = new WeakMap<EdgeResponseCache, Map<string, Promise<void>>>();

function pendingRefreshesFor(cache: EdgeResponseCache): Map<string, Promise<void>> {
  let pending = pendingRefreshes.get(cache);
  if (!pending) {
    pending = new Map();
    pendingRefreshes.set(cache, pending);
  }
  return pending;
}

function resolveMaxBodyBytes(value: number | undefined): number {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 1) {
    return Math.floor(value);
  }
  return DEFAULT_MAX_CACHEABLE_BODY_BYTES;
}

function responseWithBytes(
  response: Response,
  bytes: Uint8Array,
  headers = new Headers(response.headers),
): Response {
  headers.delete('Transfer-Encoding');
  headers.set('Content-Length', String(bytes.byteLength));
  return new Response(bytes, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function replayBufferedPrefix(
  response: Response,
  chunks: Uint8Array[],
  reader: ReadableStreamDefaultReader<Uint8Array>,
): Response {
  const headers = new Headers(response.headers);
  headers.delete('Content-Length');
  headers.delete('Transfer-Encoding');
  let finished = false;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
    },
    async pull(controller) {
      try {
        const next = await reader.read();
        if (next.done) {
          finished = true;
          controller.close();
          return;
        }
        controller.enqueue(next.value);
      } catch (error) {
        finished = true;
        controller.error(error);
      }
    },
    async cancel(reason) {
      if (!finished) await reader.cancel(reason).catch(() => undefined);
    },
  });
  return new Response(stream, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

async function bufferResponseBody(
  response: Response,
  maxBytes: number,
): Promise<BufferedBodyResult> {
  if (!response.body) {
    return { kind: 'complete', bytes: new Uint8Array(0) };
  }
  const declaredLength = Number(response.headers.get('Content-Length'));
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    return { kind: 'too-large', response };
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      const chunk = next.value;
      chunks.push(chunk);
      total += chunk.byteLength;
      if (total > maxBytes) {
        return {
          kind: 'too-large',
          response: replayBufferedPrefix(response, chunks, reader),
        };
      }
    }
  } catch {
    try {
      reader.releaseLock();
    } catch {
      // The reader may already be closed or errored.
    }
    return {
      kind: 'failed',
      response: new Response(null, { status: 502, statusText: 'Bad Gateway' }),
    };
  }
  reader.releaseLock();

  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { kind: 'complete', bytes };
}

function cacheableResponse(
  response: Response,
  bytes: Uint8Array,
  cachedAt: number,
  ttlMs: number,
  staleMs: number,
): Response {
  const headers = new Headers(response.headers);
  const originalCacheControl = headers.get('Cache-Control');
  if (originalCacheControl !== null) {
    headers.set(ORIGIN_CACHE_CONTROL_HEADER, originalCacheControl);
  }
  const storageTtlMs = Math.max(1, ttlMs) + Math.max(0, staleMs);
  headers.set('Cache-Control', `public, max-age=${Math.ceil(storageTtlMs / 1000)}`);
  headers.set(CACHED_AT_HEADER, String(cachedAt));
  headers.delete('Transfer-Encoding');
  headers.set('Content-Length', String(bytes.byteLength));
  return new Response(bytes, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function isCacheableLiveOriginResponse(response: Response): boolean {
  if (response.status !== 200) return false;
  const state = (response.headers.get('X-Live-Source-State') || '').trim().toLowerCase();
  return CACHEABLE_LIVE_STATES.has(state);
}

function bodyContainsLiveGenre(bytes: Uint8Array): boolean {
  if (bytes.byteLength === 0) return false;
  return new TextDecoder().decode(bytes).includes('#genre#');
}

function bodyContainsDeliverableSites(bytes: Uint8Array): boolean {
  if (bytes.byteLength === 0) return false;
  try {
    const parsed = JSON.parse(new TextDecoder().decode(bytes));
    return !!parsed
      && typeof parsed === 'object'
      && Array.isArray(parsed.sites)
      && parsed.sites.length > 0;
  } catch {
    return false;
  }
}

function isDeliverableOriginResponse(live: boolean, bytes: Uint8Array): boolean {
  return live ? bodyContainsLiveGenre(bytes) : bodyContainsDeliverableSites(bytes);
}

async function prepareOriginResponse(
  response: Response,
  live: boolean,
  cachedAt: number,
  ttlMs: number,
  staleMs: number,
  maxBodyBytes: number,
): Promise<PreparedOriginResponse> {
  if (response.status !== 200) return { delivered: response };
  if (live && !isCacheableLiveOriginResponse(response)) return { delivered: response };

  const buffered = await bufferResponseBody(response, maxBodyBytes);
  if (buffered.kind !== 'complete') return { delivered: buffered.response };
  const delivered = responseWithBytes(response, buffered.bytes);
  if (!isDeliverableOriginResponse(live, buffered.bytes)) {
    return { delivered };
  }
  return {
    delivered,
    storageResponse: cacheableResponse(
      response,
      buffered.bytes,
      cachedAt,
      ttlMs,
      staleMs,
    ),
  };
}

async function responseFromCache(
  request: Request,
  cached: Response,
  maxBodyBytes: number,
  live: boolean,
): Promise<Response | undefined> {
  const buffered = await bufferResponseBody(cached, maxBodyBytes);
  if (buffered.kind !== 'complete') return undefined;
  if (!isDeliverableOriginResponse(live, buffered.bytes)) return undefined;
  const etag = cached.headers.get('ETag') || '';
  if (matchesIfNoneMatch(request.headers.get('If-None-Match'), etag)) {
    return new Response(null, {
      status: 304,
      headers: clientHeaders(cached.headers, true),
    });
  }
  const headers = clientHeaders(cached.headers);
  return responseWithBytes(cached, buffered.bytes, headers);
}

function waitUntil(executionCtx: EdgeCacheExecutionContext, task: Promise<void>): void {
  try {
    executionCtx.waitUntil(task);
  } catch {
    void task;
  }
}

function refreshCacheInBackground(
  cache: EdgeResponseCache,
  cacheRequest: Request,
  compute: ConfigCompute,
  refreshRequest: Request,
  executionCtx: EdgeCacheExecutionContext,
  now: () => number,
  ttlMs: number,
  staleMs: number,
  live: boolean,
  maxBodyBytes: number,
): void {
  const pending = pendingRefreshesFor(cache);
  const key = cacheRequest.url;
  if (pending.has(key)) return;

  let task!: Promise<void>;
  task = (async () => {
    const response = await compute(refreshRequest);
    const prepared = await prepareOriginResponse(
      response,
      live,
      now(),
      ttlMs,
      staleMs,
      maxBodyBytes,
    );
    if (!prepared.storageResponse) {
      try {
        await prepared.delivered.body?.cancel();
      } catch {
        // The background refresh is best effort.
      }
      return;
    }
    await cache.put(cacheRequest, prepared.storageResponse);
  })()
    .catch(() => undefined)
    .finally(() => {
      if (pending.get(key) === task) pending.delete(key);
    });
  pending.set(key, task);
  waitUntil(executionCtx, task);
}

export async function serveConfigWithEdgeCache(
  request: Request,
  executionCtx: EdgeCacheExecutionContext,
  compute: ConfigCompute,
  options: ConfigEdgeCacheOptions = {},
): Promise<Response> {
  const liveSource = options.cacheLiveSourceEntries === true
    && isLiveSourceEdgeCacheableRequest(request);
  if (!isConfigEdgeCacheableRequest(request) && !liveSource) return compute(request);

  const cache = options.cache === undefined ? defaultEdgeCache() : options.cache;
  if (!cache) return compute(request);

  const now = options.now || Date.now;
  const liveAggregate = isLiveAggregateEdgeCacheableRequest(request);
  const live = liveAggregate || liveSource;
  const ttlMs = options.ttlMs ?? (live ? LIVE_EDGE_CACHE_TTL_MS : CONFIG_EDGE_CACHE_TTL_MS);
  const staleMs = options.staleWhileRevalidateMs
    ?? (live ? LIVE_EDGE_STALE_TTL_MS : CONFIG_EDGE_STALE_TTL_MS);
  const maxBodyBytes = resolveMaxBodyBytes(options.maxBodyBytes);
  const cacheRequest = edgeCacheStorageRequest(request);

  try {
    const cached = await cache.match(cacheRequest);
    if (cached) {
      const cachedAt = Number(cached.headers.get(CACHED_AT_HEADER));
      const age = now() - cachedAt;
      if (Number.isFinite(cachedAt) && age >= 0 && age < ttlMs) {
        try {
          const cachedResponse = await responseFromCache(request, cached, maxBodyBytes, live);
          if (cachedResponse) return cachedResponse;
          await cache.delete(cacheRequest).catch(() => false);
        } catch {
          await cache.delete(cacheRequest).catch(() => false);
        }
      }
      if (Number.isFinite(cachedAt) && age >= ttlMs && age < ttlMs + staleMs) {
        try {
          const staleResponse = await responseFromCache(request, cached, maxBodyBytes, live);
          if (staleResponse) {
            refreshCacheInBackground(
              cache,
              cacheRequest,
              compute,
              backgroundRefreshRequest(request),
              executionCtx,
              now,
              ttlMs,
              staleMs,
              live,
              maxBodyBytes,
            );
            return staleResponse;
          }
          await cache.delete(cacheRequest).catch(() => false);
        } catch {
          await cache.delete(cacheRequest).catch(() => false);
        }
      }
      await cache.delete(cacheRequest).catch(() => false);
    }
  } catch {
    // Cache API failures must never block config delivery.
  }

  const response = await compute(request);
  const prepared = await prepareOriginResponse(
    response,
    live,
    now(),
    ttlMs,
    staleMs,
    maxBodyBytes,
  );
  if (prepared.storageResponse) {
    const putTask = cache.put(cacheRequest, prepared.storageResponse).catch(() => undefined);
    waitUntil(executionCtx, putTask);
  }
  return prepared.delivered;
}
