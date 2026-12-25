import type { Storage } from './interface';

export interface MemoryCacheEntry {
  value: string | null;
  mtime: number;
  promise?: Promise<string | null>;
}

export type StorageCache = Map<string, MemoryCacheEntry>;

interface ResponseCacheEntry {
  body: string;
  etag: string;
  expiresAt: number;
  staleUntil: number;
}

export interface CachedConfigResponse {
  body: string;
  etag: string;
  stale: boolean;
}

export interface RevalidatedConfigResponse {
  body: string;
  etag: string;
}

export interface MemoryCachedStorageOptions {
  responseTtlMs?: number;
  responseStaleMs?: number;
  now?: () => number;
}

// 最终配置响应独立于底层 KV 读缓存计 TTL。底层仍保持短缓存以尽快感知写入，
// 已生成的配置响应在新鲜期后继续立即返回旧正文，并在后台合并刷新。
export const RESPONSE_CACHE_TTL_MS = 30000;
// 旧正文只用于后台刷新期间的兜底；30 分钟足以覆盖低频入口，也限制缓存跨实例
// 失效时可能读到旧配置的最长时间。
export const RESPONSE_CACHE_STALE_MS = 30 * 60 * 1000;
const RESPONSE_CACHE_MAX_ENTRIES = 32;

// 管理配置等直接输入写入后必须立即失效，避免管理操作继续返回旧正文。
const CONFIG_RESPONSE_DEPENDENCY_KEYS = new Set([
  'merged_config',
  'merged_config_full',
  'startup_site_pool',
  'blacklist',
  'client_auth_distribution',
  'credential_distribution',
  'search_quota',
  'live_distribution',
  'live_attach_auth',
  'live_disabled',
  'live_merge_mode',
  'ignore_aggregated_lives',
  'name_transform',
  'group_order',
  'dedup_config',
  'edge_proxies',
  'smart_base_url_enabled',
]);

// 后台任务高频更新的派生运行态只把旧响应标记为 stale。请求立即拿到旧正文，
// 同时由后台 singleflight 合并刷新，避免测速/聚合写入触发同步重建。
const CONFIG_RESPONSE_SOFT_DEPENDENCY_KEYS = new Set([
  'search_quality_pool',
  'search_quality_candidates',
  'live_proxy_manifest',
  'live_merged_txt',
  'live_runtime_txt',
  'live_runtime_empty_at',
  'live_merged_txt_version',
  'live_runtime_txt_version',
  'live_output_fingerprint',
  'channel_merged_tree',
  'channel_runtime_tree',
  'channel_candidate_urls',
  'channel_speed_map',
  'channel_quality_snapshot',
]);
const CONFIG_RESPONSE_SOFT_DEPENDENCY_PREFIXES = ['live_txt:'];

// 后台状态、日志、测速工作区和 JAR 缓存不参与当前最终配置正文；
// 这些高频写入不能反复清空已经生成的配置响应。
const CONFIG_RESPONSE_INDEPENDENT_KEYS = new Set([
  'source_urls',
  'last_update',
  'last_update_error',
  'aggregation_status',
  'manual_sources',
  'maccms_sources',
  'live_sources',
  'live_scraped',
  'source_health',
  'source_url_blacklist',
  'live_merged_data',
  'speed_test_enabled',
  'cron_interval',
  'cron_time',
  'search_quality_snapshot',
  'search_quality_schedule',
  'search_quality_status',
  'search_quota_report',
  'parse_health_report',
  'channel_probe_working_map',
  'channel_probe_enabled',
  'channel_probe_interval',
  'channel_probe_schedule',
  'channel_probe_status',
  'live_merge_report',
  'live_source_cache',
  'live_prepare_state',
  'live_prepare_inputs',
  'agg_logs',
  'site_snapshot',
  'dirty_marker',
  'site_health_map',
  'site_probe_depth',
  'site_auto_clean',
  'builder_source_map',
  'site_upstream_map',
  'jar_url_index',
  'jar_ready_index',
]);
const CONFIG_RESPONSE_INDEPENDENT_PREFIXES = [
  'jar:',
  'jar_bin:',
  'live:',
  'aggregation_status:',
];

type ConfigResponseCacheImpact = 'none' | 'soft' | 'hard';

function configResponseImpactOfWrite(key: string): ConfigResponseCacheImpact {
  if (CONFIG_RESPONSE_DEPENDENCY_KEYS.has(key)) return 'hard';
  if (CONFIG_RESPONSE_SOFT_DEPENDENCY_KEYS.has(key)) return 'soft';
  if (CONFIG_RESPONSE_SOFT_DEPENDENCY_PREFIXES.some((prefix) => key.startsWith(prefix))) return 'soft';
  if (CONFIG_RESPONSE_INDEPENDENT_KEYS.has(key)) return 'none';
  if (CONFIG_RESPONSE_INDEPENDENT_PREFIXES.some((prefix) => key.startsWith(prefix))) return 'none';
  // 未知键保守失效，避免新配置输入接入后仍返回旧正文。
  return 'hard';
}

interface ResponseRefreshState {
  generation: number;
  promise: Promise<boolean>;
}

interface ResponseCacheState {
  entries: Map<string, ResponseCacheEntry>;
  refreshes: Map<string, ResponseRefreshState>;
  generation: number;
  revision: number;
}

// CF 每次请求都会创建新的 MemoryCachedStorage，但同一 isolate 复用同一个
// StorageCache。把最终配置响应和后台刷新任务挂在这个共享对象上，才能跨请求
// 命中并对并发刷新去重。
const responseCacheStates = new WeakMap<StorageCache, ResponseCacheState>();

function getResponseCacheState(cache: StorageCache): ResponseCacheState {
  let state = responseCacheStates.get(cache);
  if (!state) {
    state = {
      entries: new Map(),
      refreshes: new Map(),
      generation: 0,
      revision: 0,
    };
    responseCacheStates.set(cache, state);
  }
  return state;
}

function pruneResponseCache(entries: Map<string, ResponseCacheEntry>, now: number): void {
  for (const [key, entry] of entries) {
    if (entry.staleUntil <= now) entries.delete(key);
  }
  while (entries.size > RESPONSE_CACHE_MAX_ENTRIES) {
    const oldestKey = entries.keys().next().value;
    if (oldestKey === undefined) break;
    entries.delete(oldestKey);
  }
}

export class MemoryCachedStorage implements Storage {
  readonly localWriteBackfill: boolean;
  private delegate: Storage;
  private cache: StorageCache;
  private responseState: ResponseCacheState;
  private ttlMs: number;
  private responseTtlMs: number;
  private responseStaleMs: number;
  private responseNow: () => number;

  constructor(
    delegate: Storage,
    ttlMs = 15000,
    cache: StorageCache = new Map(),
    options: MemoryCachedStorageOptions = {},
  ) {
    this.delegate = delegate;
    this.localWriteBackfill = delegate.localWriteBackfill === true;
    this.ttlMs = ttlMs;
    this.cache = cache;
    this.responseState = getResponseCacheState(cache);
    this.responseTtlMs = options.responseTtlMs ?? RESPONSE_CACHE_TTL_MS;
    this.responseStaleMs = options.responseStaleMs ?? RESPONSE_CACHE_STALE_MS;
    this.responseNow = options.now ?? Date.now;
  }

  private pruneExpired(now: number): void {
    // 共享缓存会跨请求保留最近访问的键；超过阈值时顺手清理过期项，
    // 避免管理页或代理访问过的长尾键长期占用 Worker 内存。
    if (this.cache.size < 256) return;
    for (const [key, entry] of this.cache) {
      if (!entry.promise && now - entry.mtime >= this.ttlMs) this.cache.delete(key);
    }
  }

  async get(key: string): Promise<string | null> {
    const entry = this.cache.get(key);
    const now = Date.now();
    if (entry && (now - entry.mtime < this.ttlMs)) {
      return entry.value;
    }

    // 同一个 Worker 实例内的并发请求（并发下载/初始化等）
    // 共享一次底层 KV 读取，避免重复等待网络和拖垮 5 秒初始化窗口。
    if (entry?.promise) return entry.promise;

    const pending: MemoryCacheEntry = {
      value: entry?.value ?? null,
      mtime: entry?.mtime ?? 0,
    };
    const promise = this.delegate.get(key)
      .then((val) => {
        // 读取期间若已被 put 覆盖，不能用较旧的读结果回写共享缓存。
        if (this.cache.get(key) === pending) {
          const cachedAt = Date.now();
          this.cache.set(key, { value: val, mtime: cachedAt });
          this.pruneExpired(cachedAt);
        }
        return val;
      })
      .catch((err) => {
        if (this.cache.get(key) === pending) {
          if (entry) {
            this.cache.set(key, { value: entry.value, mtime: entry.mtime });
          } else {
            this.cache.delete(key);
          }
        }
        throw err;
      });

    pending.promise = promise;
    this.cache.set(key, pending);
    return promise;
  }

  async putForced(key: string, value: string): Promise<void> {
    const forced = this.delegate.putForced;
    if (forced) await forced.call(this.delegate, key, value);
    else await this.delegate.put(key, value);
    this.cache.set(key, { value, mtime: Date.now() });
    this.applyConfigResponseWriteImpact(key);
  }

  async put(key: string, value: string): Promise<void> {
    await this.delegate.put(key, value);
    this.cache.set(key, { value, mtime: Date.now() });
    this.applyConfigResponseWriteImpact(key);
  }

  getCachedResponse(key: string): CachedConfigResponse | null {
    const entries = this.responseState.entries;
    const entry = entries.get(key);
    if (!entry) return null;
    const now = this.responseNow();
    if (entry.staleUntil <= now) {
      entries.delete(key);
      return null;
    }
    // LRU：命中后移到末尾，容量不足时优先淘汰最久未用的响应。
    entries.delete(key);
    entries.set(key, entry);
    return {
      body: entry.body,
      etag: entry.etag,
      stale: entry.expiresAt <= now,
    };
  }

  putCachedResponse(key: string, body: string, etag: string): void {
    const now = this.responseNow();
    const entries = this.responseState.entries;
    const expiresAt = now + Math.max(0, this.responseTtlMs);
    entries.delete(key);
    entries.set(key, {
      body,
      etag,
      expiresAt,
      staleUntil: expiresAt + Math.max(0, this.responseStaleMs),
    });
    if (entries.size > RESPONSE_CACHE_MAX_ENTRIES) {
      pruneResponseCache(entries, now);
    }
  }

  revalidateCachedResponse(
    key: string,
    loader: () => Promise<RevalidatedConfigResponse | null>,
    onError?: (error: unknown) => void,
  ): Promise<boolean> {
    const state = this.responseState;
    const existing = state.refreshes.get(key);
    if (existing && existing.generation === state.generation) {
      return existing.promise;
    }

    const generation = state.generation;
    const revision = state.revision;
    let promise!: Promise<boolean>;
    promise = Promise.resolve()
      .then(loader)
      .then((payload) => {
        if (
          !payload
          || state.generation !== generation
          || state.revision !== revision
        ) return false;
        this.putCachedResponse(key, payload.body, payload.etag);
        return true;
      })
      .catch((error: unknown) => {
        try {
          onError?.(error);
        } catch {
          // Background refresh logging must never affect response delivery.
        }
        return false;
      })
      .finally(() => {
        const current = state.refreshes.get(key);
        if (current?.promise === promise) state.refreshes.delete(key);
      });
    state.refreshes.set(key, { generation, promise });
    return promise;
  }

  private applyConfigResponseWriteImpact(key: string): void {
    const impact = configResponseImpactOfWrite(key);
    if (impact === 'hard') this.invalidateResponseCache();
    else if (impact === 'soft') this.markResponseCacheStale();
  }

  private markResponseCacheStale(): void {
    const state = this.responseState;
    state.revision++;
    const now = this.responseNow();
    for (const entry of state.entries.values()) {
      entry.expiresAt = Math.min(entry.expiresAt, now);
    }
  }

  private invalidateResponseCache(): void {
    this.responseState.generation++;
    this.responseState.entries.clear();
    this.responseState.refreshes.clear();
  }

  getDiagnostics(options: { includeWriteStats?: boolean } = {}): Record<string, unknown> | Promise<Record<string, unknown>> {
    return this.delegate.getDiagnostics?.(options) ?? { mode: 'direct', remoteConfigured: false };
  }

  getStoredWriteStats(): Promise<Record<string, unknown> | null> {
    return this.delegate.getStoredWriteStats?.() ?? Promise.resolve(null);
  }

  async getAccountWriteUsage(): Promise<{
    day: string;
    used: number;
    budget: number;
    hardLimit: number;
    remaining: number;
  } | null> {
    return this.delegate.getAccountWriteUsage?.() ?? null;
  }

  // Helper to clear cache (e.g. after sync completion)
  clear(): void {
    this.cache.clear();
    this.invalidateResponseCache();
  }
}
