import type { Storage } from './interface';

export interface MemoryCacheEntry {
  value: string | null;
  mtime: number;
  promise?: Promise<string | null>;
}

export type StorageCache = Map<string, MemoryCacheEntry>;

export class MemoryCachedStorage implements Storage {
  private delegate: Storage;
  private cache: StorageCache;
  private ttlMs: number;

  constructor(delegate: Storage, ttlMs = 15000, cache: StorageCache = new Map()) {
    this.delegate = delegate;
    this.ttlMs = ttlMs;
    this.cache = cache;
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
  }

  async put(key: string, value: string): Promise<void> {
    await this.delegate.put(key, value);
    this.cache.set(key, { value, mtime: Date.now() });
  }

  getDiagnostics(): Record<string, unknown> | Promise<Record<string, unknown>> {
    return this.delegate.getDiagnostics?.() ?? { mode: 'direct', remoteConfigured: false };
  }

  // Helper to clear cache (e.g. after sync completion)
  clear(): void {
    this.cache.clear();
  }
}
