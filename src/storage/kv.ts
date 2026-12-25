// Cloudflare KV 适配

import type { Storage } from './interface';
import * as KV_KEYS from '../core/config';
import {
  KV_AGG_LOGS,
  KV_CHANNEL_PROBE_WORKING_MAP,
  KV_CHANNEL_QUALITY_SNAPSHOT,
  KV_CHANNEL_SPEED_MAP,
  KV_KV_WRITE_STATS,
  KV_LIVE_MERGE_REPORT,
  KV_LIVE_SOURCE_CACHE,
  KV_PARSE_HEALTH_REPORT,
  KV_SEARCH_QUALITY_CANDIDATES,
  KV_SEARCH_QUALITY_POOL,
  KV_SEARCH_QUALITY_SNAPSHOT,
  KV_SEARCH_QUALITY_STATUS,
  KV_SEARCH_QUOTA_REPORT,
  KV_STARTUP_SITE_POOL,
} from '../core/config';

/**
 * 免费 KV 每天只有 1000 次写入，配额用完后 Worker 内的 put 会连续失败。
 * 这里按 key 累计当日写入次数，只在累计到一定数量后落盘一份很小的计数，
 * 管理端据此可以定位真正的写入热点，而不是靠猜。
 *
 * 统计必须同时满足两个互相冲突的要求：够准，否则预算守卫形同虚设；
 * 够便宜，否则统计本身吃掉配额。因此：
 * - 计数在 isolate 内累加，按 UTC 自然日重置；
 * - 判断预算时最多每 5 分钟回读一次已落盘计数，冷启动也能拿到账号级用量；
 * - 落盘只在跨过 100 次整数区间或脏数据超过 30 分钟时发生，一天至多几十次。
 */
const WRITE_COUNT_SYNC_MS = 5 * 60 * 1000;
const WRITE_COUNT_FLUSH_STEP = 100;
const WRITE_COUNT_FLUSH_MAX_AGE_MS = 30 * 60 * 1000;
const WRITE_STATS_TOP_KEYS = 10;
/** 明细最多保留这么多 key，够定位热点，又不会把统计对象撑大。 */
const WRITE_STATS_DETAIL_KEYS = 40;
/**
 * 免费额度 1000 次/日。默认把软键的写入线压到 600（60%），给聚合、直播
 * 产物与统计留出余量，任何后台循环最多也只能写到这里。
 */
const DEFAULT_DAILY_WRITE_BUDGET = 600;

/**
 * 配额吃紧时可以推迟的键：诊断、测速快照、JAR 缓存、直播准备中间态等。
 * 真正下发给应用端的聚合产物、配置与调度开关不在此列（见 CRITICAL_WRITE_KEYS）。
 *
 * 质量分级的游标与结果池也不在此列：推迟状态写入会让分片永远停在
 * 原地，每个 tick 重复探测同一批站点，反而消耗更多读取与子请求。
 * 配额紧张时由调度端整片跳过，而不是写一半。
 */
// 与 live-source.ts 的 KV_LIVE_PROXY_MANIFEST 对应；存储层不反向依赖直播模块。
const KV_LIVE_PROXY_MANIFEST_KEY = 'live_proxy_manifest';

const DEFERRABLE_WRITE_KEYS = new Set<string>([
  KV_KV_WRITE_STATS,
  KV_AGG_LOGS,
  KV_LIVE_MERGE_REPORT,
  KV_LIVE_SOURCE_CACHE,
  // 直播准备与单源正文必须同进同退：只写清单不写正文会让 /live/<key>
  // 声称已就绪却没有内容，宁可整批推迟，下个 UTC 日从原游标继续。
  KV_LIVE_PROXY_MANIFEST_KEY,
  KV_KEYS.KV_LIVE_PREPARE_STATE,
  KV_KEYS.KV_LIVE_PREPARE_INPUTS,
  KV_KEYS.KV_CHANNEL_MERGED_TREE,
  KV_KEYS.KV_CHANNEL_CANDIDATE_URLS,
  KV_PARSE_HEALTH_REPORT,
  KV_SEARCH_QUOTA_REPORT,
  KV_STARTUP_SITE_POOL,
  KV_CHANNEL_PROBE_WORKING_MAP,
  KV_CHANNEL_QUALITY_SNAPSHOT,
  KV_CHANNEL_SPEED_MAP,
]);

/**
 * 前缀型软键：JAR 二进制缓存与单源直播正文都是派生数据，丢了下一轮还能
 * 重新生成，配额吃紧时优先放弃。
 *
 * 前缀字面量与 jar-proxy.ts 的 KV_JAR_PREFIX / KV_JAR_BIN_PREFIX 对应；
 * 这里不 import 那个模块，避免存储层与代理层互相依赖。
 */
const DEFERRABLE_WRITE_PREFIXES = ['jar_bin:', 'jar:', KV_KEYS.KV_LIVE_TEXT_PREFIX];

/**
 * 硬上限之后仍然必须落盘的键。
 *
 * 免费 KV 每天 1000 次写入，光靠“可推迟键”列表挡不住真正的热点：任何
 * 后台循环（质量分片、直播准备、测速、JAR 缓存）都能把额度烧穿，而写穿
 * 之后所有 put 都会 429。这里反过来列出“一天只写几次、缺了就不可用”的
 * 键，其余键一旦越过硬上限就一律推迟，保证配额不会被任何单一路径耗尽。
 */
const CRITICAL_WRITE_KEYS = new Set<string>([
  // 下发给应用端的聚合产物
  KV_KEYS.KV_MERGED_CONFIG,
  KV_KEYS.KV_MERGED_CONFIG_FULL,
  KV_KEYS.KV_LIVE_SOURCES,
  KV_KEYS.KV_LIVE_MERGED_DATA,
  KV_KEYS.KV_LIVE_MERGED_TXT,
  KV_KEYS.KV_LIVE_MERGED_TXT_VERSION,
  KV_KEYS.KV_LIVE_RUNTIME_TXT,
  KV_KEYS.KV_LIVE_RUNTIME_TXT_VERSION,
  KV_KEYS.KV_LIVE_RUNTIME_EMPTY_AT,
  KV_KEYS.KV_LIVE_OUTPUT_FINGERPRINT,
  KV_KEYS.KV_CHANNEL_RUNTIME_TREE,
  // 聚合输入与调度
  KV_KEYS.KV_SOURCE_URLS,
  KV_KEYS.KV_SOURCE_MAP,
  KV_KEYS.KV_SITE_UPSTREAM_MAP,
  KV_KEYS.KV_SITE_SNAPSHOT,
  KV_KEYS.KV_SOURCE_HEALTH,
  KV_KEYS.KV_SITE_HEALTH_MAP,
  KV_KEYS.KV_MANUAL_SOURCES,
  KV_KEYS.KV_MACCMS_SOURCES,
  KV_KEYS.KV_LAST_UPDATE,
  KV_KEYS.KV_LAST_UPDATE_ERROR,
  KV_KEYS.KV_CRON_INTERVAL,
  KV_KEYS.KV_CRON_TIME,
  KV_KEYS.KV_AGGREGATION_STATUS,
  // 管理配置：改动少，但必须立刻生效
  KV_KEYS.KV_BLACKLIST,
  KV_KEYS.KV_SEARCH_QUOTA,
  KV_KEYS.KV_CLIENT_AUTH_DISTRIBUTION,
  KV_KEYS.KV_LIVE_DISTRIBUTION,
  KV_KEYS.KV_LIVE_DISABLED,
  KV_KEYS.KV_LIVE_ATTACH_AUTH,
  KV_KEYS.KV_LIVE_MERGE_MODE,
  KV_KEYS.KV_IGNORE_AGGREGATED_LIVES,
  KV_KEYS.KV_NAME_TRANSFORM,
  KV_KEYS.KV_GROUP_ORDER,
  KV_KEYS.KV_DEDUP_CONFIG,
  KV_KEYS.KV_BG_SETTINGS,
  KV_KEYS.KV_EDGE_PROXIES,
  KV_KEYS.KV_SMART_BASE_URL_ENABLED,
  KV_KEYS.KV_SITE_PROBE_DEPTH,
  KV_KEYS.KV_SITE_AUTO_CLEAN,
  // 质量分级的断点：丢了就要从头重探，代价更高
  KV_KEYS.KV_SEARCH_QUALITY_STATUS,
  KV_KEYS.KV_SEARCH_QUALITY_SCHEDULE,
]);

/**
 * 账号级写入台账：KV 按账号累计配额，只看单个 isolate 会严重低估用量，
 * 这正是此前“面板已用九成、项目内仍显示个位数”的原因。
 */
interface WriteLedger {
  day: string;
  /** 本 isolate 当日写入次数，同 isolate 内所有实例共享。 */
  local: number;
  localKeys: Map<string, number>;
  /** 已落盘的账号级用量。 */
  persisted: number;
  localAtSync: number;
  syncedAt: number;
  lastFlushAt: number;
  lastFlushBucket: number;
  /** 是否存在尚未合并进落盘明细的本地写入。 */
  dirty: boolean;
  refreshing: Promise<void> | null;
}
const writeLedgers = new WeakMap<object, WriteLedger>();

function ledgerFor(kv: KVNamespace, day: string): WriteLedger {
  const existing = writeLedgers.get(kv);
  if (existing && existing.day === day) return existing;
  const now = Date.now();
  const fresh: WriteLedger = {
    day,
    local: 0,
    localKeys: new Map(),
    persisted: 0,
    localAtSync: 0,
    syncedAt: 0,
    // 冷启动时以当前时刻为基准：否则 Date.now() - 0 恒大于 30 分钟，
    // 第一次写入就会触发一次多余的状态落盘。
    lastFlushAt: now,
    lastFlushBucket: 0,
    dirty: false,
    refreshing: null,
  };
  writeLedgers.set(kv, fresh);
  return fresh;
}

function ledgerUsed(ledger: WriteLedger): number {
  return ledger.persisted + (ledger.local - ledger.localAtSync);
}

async function readStoredWriteCount(kv: KVNamespace, day: string): Promise<number> {
  try {
    const raw = await kv.get(KV_KV_WRITE_STATS);
    if (!raw) return 0;
    const parsed = JSON.parse(raw) as { day?: string; count?: number };
    if (parsed?.day === day && Number.isFinite(parsed.count)) return parsed.count as number;
  } catch {
    // 读不到历史计数时按 0 处理，不影响真实写入。
  }
  return 0;
}

/**
 * 用落盘值抬升账号级基线。
 *
 * localAtSync 只在真正 flush（本地增量已并入 persisted）时前移，
 * 这里绝不能动它：否则冷启动实例刚写入的那部分会被当成“已落盘”丢掉，
 * 预算守卫就会一直低估用量。
 */
async function syncWriteLedger(kv: KVNamespace, ledger: WriteLedger): Promise<void> {
  if (!ledger.refreshing) {
    ledger.refreshing = (async () => {
      const stored = await readStoredWriteCount(kv, ledger.day);
      if (stored > ledger.persisted) ledger.persisted = stored;
      ledger.syncedAt = Date.now();
    })().finally(() => {
      ledger.refreshing = null;
    });
  }
  await ledger.refreshing;
}

function utcDay(now: Date): string {
  return now.toISOString().slice(0, 10);
}

function summarizeWriteStats(
  day: string,
  count: number,
  byKey: Record<string, number>,
): Record<string, unknown> {
  const sorted = Object.entries(byKey).sort((a, b) => b[1] - a[1]);
  const top = sorted
    .slice(0, WRITE_STATS_TOP_KEYS)
    .map(([key, value]) => ({ key, count: value }));
  return {
    day,
    updatedAt: new Date().toISOString(),
    count,
    keys: Object.keys(byKey).length,
    top,
    // 账号级按 key 明细：跨 isolate 合并累计，才能看出真正吃掉配额的键。
    byKey: Object.fromEntries(sorted.slice(0, WRITE_STATS_DETAIL_KEYS)),
  };
}

function writeStatsFlushEnabled(): boolean {
  const raw = typeof process !== 'undefined' ? process.env?.KV_WRITE_STATS : undefined;
  return !(raw === 'off' || raw === '0' || raw === 'false');
}

function dailyWriteBudget(): number {
  const raw = typeof process !== 'undefined' ? process.env?.KV_WRITE_DAILY_BUDGET : undefined;
  const parsed = raw ? Number.parseInt(raw, 10) : Number.NaN;
  if (Number.isFinite(parsed) && parsed > 0) return parsed;
  return DEFAULT_DAILY_WRITE_BUDGET;
}

/**
 * 非关键键的硬上限：越过它，除了 CRITICAL_WRITE_KEYS 之外一律不写。
 * 这是配额的最终保险，避免任何热点键把免费额度写到 1000 触发 429。
 */
function hardWriteLimit(): number {
  const raw = typeof process !== 'undefined' ? process.env?.KV_WRITE_HARD_LIMIT : undefined;
  const parsed = raw ? Number.parseInt(raw, 10) : Number.NaN;
  if (Number.isFinite(parsed) && parsed > 0) return parsed;
  return dailyWriteBudget();
}

export interface KVWriteQuotaControl {
  readCooldown(): Promise<boolean>;
  reportFailure(error: unknown): Promise<void>;
  reportSuccess(): Promise<void>;
}

export const KV_WRITE_QUOTA_CACHE_KEY =
  'https://tvbox-source-aggregator.internal/__kv_write_quota_cooldown';
const QUOTA_COOLDOWN_MS = 6 * 60 * 60 * 1000;
const quotaCooldown = new WeakMap<object, number>();
const quotaControls = new WeakMap<object, KVWriteQuotaControl>();

function errorText(error: unknown): string {
  if (error instanceof Error) {
    const withCode = error as Error & { code?: unknown; status?: unknown; name?: unknown };
    return [
      withCode.message,
      withCode.name,
      withCode.code,
      withCode.status,
    ].filter((part) => part !== undefined && part !== null).join(' ');
  }
  if (error && typeof error === 'object') {
    const record = error as Record<string, unknown>;
    return [record.message, record.code, record.status, record.name]
      .filter((part) => part !== undefined && part !== null).join(' ');
  }
  return String(error);
}

export function isKVWriteQuotaError(error: unknown): boolean {
  // Workers KV free-plan exhaustion can surface as a structured 429, a JSON
  // payload, or a localized wrapper around code 10048. Match all of them so a
  // cold isolate does not keep probing PUT every two-minute cron tick.
  return /(?:^|\D)429(?:\D|$)|10048|free usage limit|daily.*(?:limit|quota)|quota.*(?:exceed|exceeded|limit)|write.*(?:limit|quota)|usage.*limit|too many (?:requests|writes)/i
    .test(errorText(error));
}

function memoryCooldownActive(kv: KVNamespace): boolean {
  return Date.now() < (quotaCooldown.get(kv) || 0);
}

export function kvWriteQuotaCoolingDown(kv: KVNamespace): boolean {
  return memoryCooldownActive(kv);
}

export async function isKVWriteQuotaCoolingDown(kv: KVNamespace): Promise<boolean> {
  return readSharedCooldown(kv);
}

function configuredQuotaControl(kv: KVNamespace): KVWriteQuotaControl | undefined {
  return quotaControls.get(kv);
}

function cacheStorage(): Cache | null {
  if (typeof caches === 'undefined') return null;
  return (caches as unknown as { default?: Cache }).default || null;
}

const QUOTA_CACHE_CONTROL = 'max-age=21600';

/**
 * Best-effort caching of the KV write-quota outage across Worker isolates in
 * the same colo. A cold isolate would otherwise try another PUT even though
 * the daily limit is already exhausted.
 */
export function ensureKVWriteQuotaControl(): KVWriteQuotaControl {
  const request = new Request(KV_WRITE_QUOTA_CACHE_KEY, { method: 'GET' });
  return {
    async readCooldown(): Promise<boolean> {
      const cache = cacheStorage();
      if (!cache) return false;
      const cached = await cache.match(request);
      return !!cached;
    },
    async reportFailure(): Promise<void> {
      const cache = cacheStorage();
      if (!cache) return;
      await cache.put(
        new Request(KV_WRITE_QUOTA_CACHE_KEY, { method: 'GET' }),
        new Response('1', { headers: { 'Cache-Control': QUOTA_CACHE_CONTROL } }),
      );
    },
    async reportSuccess(): Promise<void> {
      const cache = cacheStorage();
      if (!cache) return;
      await cache.delete(new Request(KV_WRITE_QUOTA_CACHE_KEY, { method: 'GET' }));
    },
  };
}

export function registerDefaultKVWriteQuotaControl(kv: KVNamespace): void {
  if (quotaControls.has(kv)) return;
  registerKVWriteQuotaControl(kv, ensureKVWriteQuotaControl());
}

export function registerKVWriteQuotaControl(kv: KVNamespace, control: KVWriteQuotaControl): void {
  quotaControls.set(kv, control);
}

async function readSharedCooldown(kv: KVNamespace): Promise<boolean> {
  if (memoryCooldownActive(kv)) return true;
  const control = configuredQuotaControl(kv);
  if (!control) return false;
  try {
    const blocked = await control.readCooldown();
    if (!blocked) return false;
    quotaCooldown.set(kv, Date.now() + QUOTA_COOLDOWN_MS);
    return true;
  } catch {
    // Cache is an optimization, never a reason to fail a read or hide a write.
    return false;
  }
}

async function markCooldown(kv: KVNamespace, error: unknown): Promise<void> {
  const until = Date.now() + QUOTA_COOLDOWN_MS;
  quotaCooldown.set(kv, until);
  const control = configuredQuotaControl(kv);
  if (!control) return;
  try {
    await control.reportFailure(error);
  } catch {
    // The isolate-local cooldown still prevents duplicate writes in this tab.
  }
}

export class KVStorage implements Storage {
  private writeStats = { put: 0, skipped: 0, deferred: 0 };
  private writeStatsDay = utcDay(new Date());
  private writeCounts = new Map<string, number>();

  constructor(private kv: KVNamespace) {
    if (!configuredQuotaControl(kv)) registerDefaultKVWriteQuotaControl(kv);
  }

  private currentWriteCounts(): { day: string; count: number; byKey: Map<string, number> } {
    const today = utcDay(new Date());
    if (today !== this.writeStatsDay) {
      // 跨过 UTC 零点后重新累计；历史计数已经由上一次 flush 落盘。
      this.writeStatsDay = today;
      this.writeCounts = new Map();
      this.writeStats.put = 0;
      this.writeStats.skipped = 0;
      this.writeStats.deferred = 0;
    }
    let count = 0;
    for (const value of this.writeCounts.values()) count += value;
    return { day: today, count, byKey: this.writeCounts };
  }

  /** 记录一次真实写入，并把它计入 isolate 级台账。 */
  private noteWrite(key: string): void {
    const ledger = ledgerFor(this.kv, this.writeStatsDay);
    ledger.local++;
    ledger.localKeys.set(key, (ledger.localKeys.get(key) || 0) + 1);
    ledger.dirty = true;
  }

  /**
   * 把当日用量写进一个小对象。flush 走原生 kv.put，不进入 put 主路径，
   * 避免统计写入反过来改变统计结果。触发条件是跨过 100 次整数区间，
   * 或脏数据超过 30 分钟；空闲实例一次都不写。
   */
  private async maybeFlushWriteStats(): Promise<void> {
    if (!writeStatsFlushEnabled()) return;
    const day = this.writeStatsDay;
    const ledger = ledgerFor(this.kv, day);
    const used = ledgerUsed(ledger);
    const bucket = Math.floor(used / WRITE_COUNT_FLUSH_STEP);
    const dueByStep = bucket > ledger.lastFlushBucket;
    const dueByAge = ledger.dirty && Date.now() - ledger.lastFlushAt >= WRITE_COUNT_FLUSH_MAX_AGE_MS;
    if ((!dueByStep && !dueByAge) || memoryCooldownActive(this.kv)) return;
    try {
      const previousRaw = await this.kv.get(KV_KV_WRITE_STATS);
      const previous = previousRaw ? JSON.parse(previousRaw) as {
        day?: string;
        count?: number;
        top?: unknown;
        byKey?: Record<string, number>;
        previous?: unknown;
      } : null;
      // 明细必须跨 isolate 合并：只存本实例的 key 会让诊断永远指向错误热点。
      const merged: Record<string, number> = previous?.day === day && previous.byKey
        ? { ...previous.byKey }
        : {};
      for (const [key, value] of ledger.localKeys) merged[key] = (merged[key] || 0) + value;
      const payload = {
        ...summarizeWriteStats(day, used, merged),
        ...(previous?.day && previous.day !== day
          ? { previous: { day: previous.day, count: previous.count, top: previous.top } }
          : {}),
      };
      await this.kv.put(KV_KV_WRITE_STATS, JSON.stringify(payload));
      ledger.persisted = used;
      ledger.localAtSync = ledger.local;
      // 明细已经合并进落盘值，清空避免下次重复累计。
      ledger.localKeys.clear();
      ledger.dirty = false;
      ledger.lastFlushAt = Date.now();
      ledger.lastFlushBucket = bucket;
    } catch {
      // 统计只是诊断能力，绝不能影响真实写入。
    }
  }

  /**
   * 当日已用写入量 = 已落盘的账号级计数 + 本 isolate 之后的写入。
   * 冷启动的 isolate 每 5 分钟回读一次落盘值，否则每个实例都从 0 开始，
   * 预算守卫在真实用量面前完全失效。
   */
  private async writesUsedToday(day: string): Promise<number> {
    const ledger = ledgerFor(this.kv, day);
    if (Date.now() - ledger.syncedAt >= WRITE_COUNT_SYNC_MS) {
      await syncWriteLedger(this.kv, ledger);
    }
    return ledgerUsed(ledger);
  }

  /** 配额接近上限时，先牺牲可推迟的写入，保住配置与直播产物。 */
  private async shouldDeferWrite(key: string, day: string): Promise<boolean> {
    if (!writeStatsFlushEnabled()) return false;
    if (CRITICAL_WRITE_KEYS.has(key)) return false;
    // 软键（诊断、测速快照、JAR 缓存、单源直播正文等派生数据）到预算线就停；
    // 其余键（聚合输入、直播清单与准备游标、质量结果池）放宽到硬上限，
    // 越过硬上限后同样让路，任何单一路径都无法把每日配额写穿。
    const soft = DEFERRABLE_WRITE_KEYS.has(key)
      || DEFERRABLE_WRITE_PREFIXES.some((prefix) => key.startsWith(prefix));
    const used = await this.writesUsedToday(day);
    return used >= (soft ? dailyWriteBudget() : hardWriteLimit());
  }

  async get(key: string): Promise<string | null> {
    return this.kv.get(key);
  }

  private async writeThrough(key: string, value: string): Promise<void> {
    if (await readSharedCooldown(this.kv)) throw new Error('KV daily write quota cooling down');
    try {
      await this.kv.put(key, value);
    } catch (error) {
      if (isKVWriteQuotaError(error)) await markCooldown(this.kv, error);
      throw error;
    }
    this.writeStats.put++;
    const counts = this.currentWriteCounts().byKey;
    counts.set(key, (counts.get(key) || 0) + 1);
    this.noteWrite(key);
    await this.maybeFlushWriteStats();
    if (quotaCooldown.has(this.kv)) {
      quotaCooldown.delete(this.kv);
      const control = configuredQuotaControl(this.kv);
      if (control) {
        try {
          await control.reportSuccess();
        } catch {
          // A cache cleanup failure must not discard a successful KV write.
        }
      }
    }
  }

  async putForced(key: string, value: string): Promise<void> {
    await this.writeThrough(key, value);
  }

  async put(key: string, value: string): Promise<void> {
    // Cloudflare 免费版 KV 每日写入配额很小（约 1000 次）。定时任务若反复
    // 提交完全相同的时间戳/状态，会很快耗尽配额并让聚合与直播预热停摆。
    // 这里先读后比，值未变化直接跳过写；多一次读换取更宝贵的写额度。
    const previous = await this.kv.get(key);
    if (previous === value) {
      this.writeStats.skipped++;
      return;
    }
    if (await this.shouldDeferWrite(key, utcDay(new Date()))) {
      this.writeStats.deferred++;
      return;
    }
    await this.writeThrough(key, value);
  }

  getDiagnostics(options: { includeWriteStats?: boolean } = {}): Record<string, unknown> {
    const { day, count, byKey } = this.currentWriteCounts();
    const top = summarizeWriteStats(day, count, Object.fromEntries(byKey));
    const ledger = writeLedgers.get(this.kv);
    return {
      mode: 'cloudflare-kv',
      remoteConfigured: true,
      kvPut: this.writeStats.put,
      kvPutSkippedUnchanged: this.writeStats.skipped,
      kvPutDeferredByBudget: this.writeStats.deferred,
      kvWriteDailyBudget: dailyWriteBudget(),
      kvWriteHardLimit: hardWriteLimit(),
      kvWriteUsedToday: ledger ? ledgerUsed(ledger) : count,
      kvWriteBudgetRemaining: Math.max(0, dailyWriteBudget() - (ledger ? ledgerUsed(ledger) : count)),
      kvWriteQuotaCoolingDown: kvWriteQuotaCoolingDown(this.kv),
      kvWriteToday: top,
      ...(options.includeWriteStats === true ? { kvWriteTodayKeys: top.top } : {}),
    };
  }

  /**
   * 已落盘的当日写入统计。每个 isolate 只累计自己这几分钟内的写入，诊断接口
   * 若只看当前实例，会在重启后显示 0，无法判断配额余量，因此这里读出持久化
   * 的账号级累计值。
   */
  async getStoredWriteStats(): Promise<Record<string, unknown> | null> {
    try {
      const raw = await this.kv.get(KV_KV_WRITE_STATS);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as Record<string, unknown> | null;
      return parsed && typeof parsed === 'object' ? parsed : null;
    } catch {
      return null;
    }
  }

  /**
   * 账号级写入用量快照：先同步一次落盘计数，再叠加本 isolate 的增量。
   * 诊断接口是异步的，用它替换 getDiagnostics 里仅凭当前 isolate 的估算，
   * 冷启动的实例也能看到接近真实的当日用量，而不是先显示 0。
   */
  async getAccountWriteUsage(): Promise<{
    day: string;
    used: number;
    budget: number;
    hardLimit: number;
    remaining: number;
  }> {
    const day = this.writeStatsDay;
    const used = await this.writesUsedToday(day);
    const budget = dailyWriteBudget();
    return { day, used, budget, hardLimit: hardWriteLimit(), remaining: Math.max(0, budget - used) };
  }
}

export interface KVWriteBudgetStatus {
  day: string;
  used: number;
  budget: number;
  remaining: number;
  exhausted: boolean;
}

/**
 * 定时任务用它判断是否还能继续做“可选但耗写”的工作（质量分级、JAR 预热、
 * 直播测速）。返回的是账号级估算，冷启动的 isolate 也能拿到接近真实的用量，
 * 从而在配额见底前主动让路，而不是等 put 开始返回 429。
 */
export async function kvWriteBudgetStatus(kv: KVNamespace): Promise<KVWriteBudgetStatus> {
  const day = utcDay(new Date());
  const ledger = ledgerFor(kv, day);
  if (Date.now() - ledger.syncedAt >= WRITE_COUNT_SYNC_MS) {
    await syncWriteLedger(kv, ledger).catch(() => undefined);
  }
  const used = ledgerUsed(ledger);
  const budget = dailyWriteBudget();
  return {
    day,
    used,
    budget,
    remaining: Math.max(0, budget - used),
    exhausted: used >= budget,
  };
}
