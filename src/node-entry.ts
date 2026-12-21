// Node.js 入口

import { serve } from '@hono/node-server';
import { webcrypto } from 'crypto';
import { ProxyAgent, setGlobalDispatcher } from 'undici';

if (typeof (globalThis as any).crypto === 'undefined') {
  Object.defineProperty(globalThis, 'crypto', {
    value: webcrypto,
    writable: false,
    configurable: true
  });
}
import * as cron from 'node-cron';
import * as dotenv from 'dotenv';
import * as path from 'path';
import * as os from 'os';
import * as fs from 'fs';
import * as dns from 'dns';
import { createApp } from './routes';
import { runAggregation } from './aggregator';
import { syncUpstreamSources } from './core/upstream-sync';
import {
  collectJarEntriesForSites,
  JAR_PREFETCH_NODE_MAX_ENTRIES,
  KV_JAR_URL_INDEX,
  prefetchJarBinaries,
  isMd5Key,
  type JarEntry,
} from './core/jar-proxy';
import { validateJarBytes } from './core/jar-validation';
import { runChannelProbe, isProbeEnabled } from './core/channel-probe';
import {
  CHANNEL_PROBE_RESULT_VERSION,
  loadPublishedSpeedSnapshotSummary,
  loadWorkingSpeedState,
} from './core/live-speed-store';
import {
  isChannelProbeScheduleDue,
  loadChannelProbeSchedule,
  markChannelProbeRun,
  shouldRunScheduledFullProbeForState,
} from './core/channel-probe-schedule';
import { currentAggregationPhase } from './core/logger';
import { repairLiveProxyTextReadiness } from './core/live-source';
import { rebuildLiveOutput } from './core/live-output';
import {
  beginQualityRun,
  finishQualityRun,
  loadQualityCandidates,
  loadQualityPool,
  qualityTargetSites,
  collectSearchableSites,
  loadQualityStatus,
  runQualityGradingChunk,
  resolveQualityRunMode,
  updateQualityStatus,
} from './core/quality';
import {
  DEFAULT_SPEED_TIMEOUT_MS,
  DEFAULT_SITE_TIMEOUT_MS,
  DEFAULT_FETCH_TIMEOUT_MS,
  DEFAULT_SPEED_TEST_CONCURRENCY,
  DEFAULT_SPEED_TEST_BUDGET_MS,
  DEFAULT_QUALITY_PROBE_CHUNK_SIZE,
  DEFAULT_QUALITY_PROBE_YIELD_MS,
  KV_CRON_INTERVAL,
  KV_MERGED_CONFIG,
  KV_LAST_UPDATE,
  DEFAULT_CRON_INTERVAL,
  DEFAULT_CRON_TIME,
  KV_CRON_TIME,
  cronTimeFromSchedule,
  normalizeCronTime,
  dailyCronFromTime,
} from './core/config';
import type { Storage } from './storage/interface';
import { MemoryCachedStorage } from './storage/cached';
import type { AppConfig, SearchQualityRunMode, ChannelProbeTrigger, ChannelProbeEvaluationMode } from './core/types';

// 加载 .env（嵌入式/无文件系统环境下容错：nodejs-mobile 无 .env，依赖注入的环境变量）
try {
  dotenv.config();
} catch {
  // 忽略：无 .env 或文件系统受限时，回退到已注入的 process.env
}

// 配置全局 HTTP/HTTPS 代理，用于访问受地区限制或直连不稳定的上游源
const proxyUrl = process.env.HTTP_PROXY || process.env.HTTPS_PROXY;
if (proxyUrl) {
  try {
    const proxyAgent = new ProxyAgent(proxyUrl);
    setGlobalDispatcher(proxyAgent);
    console.log(`[proxy] Global undici dispatcher configured with proxy: ${proxyUrl}`);
  } catch (err: any) {
    console.error(`[proxy] Failed to configure global ProxyAgent: ${err.message}`);
  }
}

// ─── 存储初始化（SQLite → JSON 降级）───────────────────

function jarCacheDir(): string {
  return path.resolve(process.env.DATA_DIR || path.join(process.cwd(), 'data'), 'jars');
}

function createJarBinaryWriter(): (key: string, bytes: Uint8Array) => Promise<void> {
  const jarDir = jarCacheDir();
  return async (key: string, bytes: Uint8Array): Promise<void> => {
    await fs.promises.mkdir(jarDir, { recursive: true });
    const dest = path.join(jarDir, key + '.jar');
    const tmp = `${dest}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`;
    try {
      await fs.promises.writeFile(tmp, Buffer.from(bytes));
      await fs.promises.rename(tmp, dest);
    } finally {
      await fs.promises.unlink(tmp).catch(() => {});
    }
  };
}

async function isLocalJarBinaryReady(entry: JarEntry): Promise<boolean> {
  const dest = path.join(jarCacheDir(), `${entry.key}.jar`);
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await fs.promises.readFile(dest));
  } catch (error: unknown) {
    if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') return false;
    // 读取异常（权限/IO）不等于二进制损坏，保留 ready 交由下一轮复核。
    throw error;
  }
  const validation = validateJarBytes(
    bytes,
    entry.md5 || (isMd5Key(entry.key) ? entry.key : null),
  );
  if (validation.valid) return true;
  await fs.promises.unlink(dest).catch(() => {});
  return false;
}

async function warmCachedJarBinaries(storage: Storage): Promise<void> {
  try {
    const cached = await storage.get(KV_MERGED_CONFIG);
    if (!cached) return;
    const parsed = JSON.parse(cached) as { sites?: any[]; spider?: string };
    const entries = collectJarEntriesForSites(parsed.sites || [], parsed.spider);
    if (entries.length === 0) return;
    console.log('[jar-proxy] Startup warm: ' + entries.length + ' cached type=3 JARs');
    await prefetchJarBinaries(storage, entries, {
      writeBinary: createJarBinaryWriter(),
      isBinaryReady: isLocalJarBinaryReady,
      maxEntries: JAR_PREFETCH_NODE_MAX_ENTRIES,
    });
  } catch (error: unknown) {
    console.warn('[jar-proxy] Startup warm failed:', error instanceof Error ? error.message : String(error));
  }
}

async function repairCachedLiveReadiness(storage: Storage): Promise<void> {
  try {
    const repaired = await repairLiveProxyTextReadiness(storage);
    if (!repaired.changed) return;
    await rebuildLiveOutput(storage, { reason: 'startup-readiness-repair' });
    console.log(
      '[live] Startup readiness repaired: ' +
        repaired.repaired + ' restored, ' +
        repaired.revoked + ' revoked, ' +
        repaired.distributable + ' distributable'
    );
  } catch (error: unknown) {
    console.warn(
      '[live] Startup readiness repair failed:',
      error instanceof Error ? error.message : String(error)
    );
  }
}

function createStorage(): Storage {
  const dataDir = path.resolve(process.env.DATA_DIR || path.join(process.cwd(), 'data'));

  // 本地存储优先：Render 等 Node 环境不因远程 KV 慢/不可用而卡住。
  let localStorage: Storage;

  // 尝试 SQLite
  try {
    const { SQLiteStorage } = require('./storage/sqlite');
    const dbPath = path.join(dataDir, 'tvbox.db');
    localStorage = new SQLiteStorage(dbPath);
    console.log(`[storage] SQLite initialized: ${dbPath}`);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    console.warn(`[storage] SQLite unavailable (${msg}), falling back to JSON file`);
    const { JsonFileStorage } = require('./storage/json-file');
    const jsonPath = path.join(dataDir, 'tvbox-data.json');
    localStorage = new JsonFileStorage(jsonPath);
    console.log(`[storage] JSON file storage: ${jsonPath}`);
  }

  // 显式关闭远端同步：仅用本地 SQLite 运行，便于验证/调试，完全不消耗 KV 额度。
  // 支持 STORAGE_REMOTE_SYNC=off / CF_KV_DISABLE=1。
  const remoteDisabled =
    /^(?:0|false|off|no)$/i.test((process.env.STORAGE_REMOTE_SYNC || '').trim()) ||
    /^(?:1|true|on|yes)$/i.test((process.env.CF_KV_DISABLE || '').trim());
  if (remoteDisabled) {
    console.log('[storage] Remote KV sync disabled by env; using local storage only');
    return localStorage;
  }

  // Cloudflare KV 作为可选同步后端（保留 Render 上已配置的三个变量）。
  if (process.env.CF_ACCOUNT_ID && process.env.CF_KV_NAMESPACE_ID && process.env.CF_API_TOKEN) {
    try {
      const { CloudflareKVStorage } = require('./storage/cloudflare-kv');
      const { HybridStorage } = require('./storage/hybrid');
      const remote = new CloudflareKVStorage(
        process.env.CF_ACCOUNT_ID,
        process.env.CF_KV_NAMESPACE_ID,
        process.env.CF_API_TOKEN,
        parseInt(process.env.CF_KV_TIMEOUT_MS || '') || 2500
      );
      console.log(
        `[storage] Cloudflare KV sync enabled: namespace ${process.env.CF_KV_NAMESPACE_ID} ` +
        `(Render namespace must differ from Worker namespace)`
      );
      return new HybridStorage(localStorage, remote, {
        derivedSyncIntervalHours: Number(process.env.CF_KV_DERIVED_SYNC_INTERVAL_HOURS || 24),
      });
    } catch (err: any) {
      console.error('[storage] Failed to initialize Cloudflare KV sync backend:', err.message);
    }
  }

  return localStorage;
}

let liveRebuildInFlight: Promise<void> | null = null;

function triggerLiveRebuildDeduped(storage: Storage, reason = 'request-recovery'): Promise<void> {
  if (!liveRebuildInFlight) {
    liveRebuildInFlight = rebuildLiveOutput(storage, { reason })
      .then(() => undefined)
      .catch((error: unknown) => {
        console.warn(
          '[live] Background rebuild failed:',
          error instanceof Error ? error.message : String(error),
        );
        throw error;
      })
      .finally(() => {
        liveRebuildInFlight = null;
      });
  }
  return liveRebuildInFlight;
}

// ─── 配置 ────────────────────────────────────────────────

function isRenderRuntime(): boolean {
  return Boolean(
    process.env.RENDER
    || process.env.RENDER_EXTERNAL_URL
    || process.env.RENDER_SERVICE_ID
    || process.env.RENDER_EXTERNAL_HOSTNAME,
  );
}

async function buildConfig(port: number): Promise<AppConfig> {
  const requestMode = isRenderRuntime();
  const docker = !requestMode && isDocker();
  let lanIp = getLocalIp();
  let dockerMissingBaseUrl = false;

  if (docker && !process.env.BASE_URL) {
    try {
      const result = await dns.promises.lookup('host.docker.internal');
      lanIp = result.address;
    } catch {
      // host.docker.internal 不可用（Linux Docker 非 Desktop），保留容器 IP 但标记警告
      dockerMissingBaseUrl = true;
    }
  }

  const baseUrl = process.env.BASE_URL || `http://${lanIp || 'localhost'}:${port}`;
  return {
    platform: 'node',
    baseUrlMode: requestMode ? 'request' : 'local',
    adminToken: process.env.ADMIN_TOKEN,
    refreshToken: process.env.REFRESH_TOKEN,
    speedTimeoutMs: parseInt(process.env.SPEED_TIMEOUT_MS || '') || DEFAULT_SPEED_TIMEOUT_MS,
    siteTimeoutMs: parseInt(process.env.SITE_TIMEOUT_MS || '') || DEFAULT_SITE_TIMEOUT_MS,
    fetchTimeoutMs: parseInt(process.env.FETCH_TIMEOUT_MS || '') || DEFAULT_FETCH_TIMEOUT_MS,
    speedTestConcurrency: parseInt(process.env.SPEED_TEST_CONCURRENCY || '') || DEFAULT_SPEED_TEST_CONCURRENCY,
    speedTestBudgetMs: parseInt(process.env.SPEED_TEST_BUDGET_MS || '') || DEFAULT_SPEED_TEST_BUDGET_MS,
    cronSchedule: process.env.CRON_SCHEDULE || '0 5 * * *',
    qualityTimezone: process.env.QUALITY_TIMEZONE || 'Asia/Shanghai',
    ...(requestMode ? {} : { localBaseUrl: baseUrl.replace(/\/$/, '') }),
    dockerMissingBaseUrl,
    // 自动抓取（环境变量驱动）
    scrapeSourceUrl: process.env.SCRAPE_SOURCE_URL,
    scrapeSourceReferer: process.env.SCRAPE_SOURCE_REFERER,
    maccmsApiUrl: process.env.MACCMS_API_URL,
    maccmsAesKey: process.env.MACCMS_AES_KEY,
    maccmsAesIv: process.env.MACCMS_AES_IV,
  };
}

// ─── 启动 ────────────────────────────────────────────────

/** 将间隔分钟数转换为 cron 表达式；每日任务使用配置的本地时刻。 */
function intervalToCron(minutes: number, time = DEFAULT_CRON_TIME): string {
  const daily = dailyCronFromTime(time);
  switch (minutes) {
    case 60:   return '0 */1 * * *';
    case 180:  return '0 */3 * * *';
    case 360:  return '0 */6 * * *';
    case 720:  return '0 */12 * * *';
    case 1440: return daily;
    default:   return '* * * * *';
  }
}

/** 间隔分钟数转可读文本 */
function intervalLabel(minutes: number): string {
  if (minutes < 60) return `${minutes}min`;
  if (minutes < 1440) return `${minutes / 60}h`;
  return `${minutes / 1440}d`;
}

async function main() {
  const rawStorage = createStorage();
  const storage = rawStorage instanceof MemoryCachedStorage
    ? rawStorage
    : new MemoryCachedStorage(rawStorage);
  const port = parseInt(process.env.PORT || '') || 5678;
  const config = await buildConfig(port);

  type AggregationTriggerResult = {
    started: boolean;
    running: boolean;
    completed: boolean;
    status?: 'completed' | 'skipped' | 'running' | 'error';
    skipped?: boolean;
    timedOut?: boolean;
    runId?: string;
    startedAt?: string;
    updatedAt?: string;
    phase?: string;
    elapsedMs?: number;
    message?: string;
  };

  let refreshRunning = false;
  let refreshRunId = '';
  let refreshStartedAt = 0;
  let refreshTimedOut = false;
  let refreshLastPhase = '';
  let refreshLastResult: AggregationTriggerResult | null = null;
  const aggregationTimeoutMs = Math.max(
    60_000,
    parseInt(process.env.AGGREGATION_TIMEOUT_MS || '') || 420_000,
  );

  function aggregationStatus(): AggregationTriggerResult & { lastResult: AggregationTriggerResult | null } {
    const now = Date.now();
    const phase = currentAggregationPhase();
    if (refreshRunning && phase.updatedAt > refreshStartedAt) {
      refreshLastPhase = phase.phase;
    }
    const updatedAt = refreshRunning
      ? new Date(Math.max(phase.updatedAt, refreshStartedAt)).toISOString()
      : refreshLastResult?.updatedAt;
    return {
      started: false,
      running: refreshRunning,
      completed: false,
      status: refreshRunning ? 'running' : refreshLastResult?.status,
      timedOut: refreshTimedOut || undefined,
      runId: refreshRunId || undefined,
      startedAt: refreshStartedAt ? new Date(refreshStartedAt).toISOString() : undefined,
      updatedAt,
      phase: refreshLastPhase || undefined,
      elapsedMs: refreshStartedAt ? now - refreshStartedAt : undefined,
      message: refreshRunning
        ? `Aggregation is running${refreshLastPhase ? ` (phase: ${refreshLastPhase})` : ''}`
        : 'Aggregation is idle',
      lastResult: refreshLastResult,
    };
  }

  const runWithGuard = async (): Promise<AggregationTriggerResult> => {
    if (refreshRunning) {
      const runningResult = aggregationStatus();
      console.log(`[aggregation] Already running, skipping (phase: ${refreshLastPhase || 'unknown'})`);
      return {
        started: false,
        running: true,
        completed: false,
        status: 'skipped',
        skipped: true,
        timedOut: refreshTimedOut || undefined,
        runId: refreshRunId || undefined,
        startedAt: refreshStartedAt ? new Date(refreshStartedAt).toISOString() : undefined,
        updatedAt: new Date().toISOString(),
        phase: refreshLastPhase || undefined,
        elapsedMs: runningResult.elapsedMs,
        message: 'Aggregation is already running',
      };
    }

    refreshRunning = true;
    refreshTimedOut = false;
    refreshStartedAt = Date.now();
    refreshRunId = new Date(refreshStartedAt).toISOString();
    refreshLastPhase = 'starting';
    const runId = refreshRunId;
    const startedAt = refreshStartedAt;

    const upstreamAdminUrl = (process.env.UPSTREAM_ADMIN_URL || '').trim();
    const upstreamAdminToken = (process.env.UPSTREAM_ADMIN_TOKEN || '').trim();
    const upstreamSyncEnabled = process.env.UPSTREAM_SYNC_ENABLED !== 'false';
    const upstreamSyncTimeoutMs = Math.max(
      1_000,
      parseInt(process.env.UPSTREAM_SYNC_TIMEOUT_MS || '') || 15_000,
    );
    const aggregation = (async () => {
      if (upstreamSyncEnabled && upstreamAdminUrl) {
        refreshLastPhase = 'syncing-upstream-sources';
        const syncResult = await syncUpstreamSources(storage, {
          baseUrl: upstreamAdminUrl,
          adminToken: upstreamAdminToken,
          timeoutMs: upstreamSyncTimeoutMs,
        });
        if (syncResult.retainedLocalSnapshot) {
          console.warn(
            `[upstream-sync] Upstream returned empty source lists; retaining local snapshot ` +
            `manual=${syncResult.manualSources}, maccms=${syncResult.maccmsSources}, ` +
            `live=${syncResult.liveSources}`,
          );
        } else if (syncResult.synced) {
          console.log(
            `[upstream-sync] Synced manual=${syncResult.manualSources}, ` +
            `maccms=${syncResult.maccmsSources}, live=${syncResult.liveSources}`,
          );
        } else {
          console.warn(
            `[upstream-sync] Failed; retaining local snapshot: ${syncResult.error || 'disabled or not configured'}`,
          );
        }
      }
      refreshLastPhase = 'aggregating';
      return runAggregation(storage, config, {
        writeBinary: createJarBinaryWriter(),
        isBinaryReady: isLocalJarBinaryReady,
      });
    })();

    // 后台执行，不阻塞 HTTP 请求；状态接口负责报告真实完成/失败。
    aggregation.then((runResult) => {
      if (refreshRunId !== runId) return;
      refreshRunning = false;
      refreshTimedOut = false;
      if (runResult.status === 'skipped') {
        refreshLastPhase = 'skipped';
        refreshLastResult = {
          started: true,
          running: false,
          completed: false,
          status: 'skipped',
          skipped: true,
          runId,
          startedAt: new Date(startedAt).toISOString(),
          updatedAt: new Date().toISOString(),
          phase: 'skipped',
          elapsedMs: Date.now() - startedAt,
          message: `Refresh skipped (${runResult.reason})`,
        };
        console.log(`[aggregation] Skipped (${runResult.reason}) in ${Date.now() - startedAt}ms`);
        return;
      }
      refreshLastPhase = 'completed';
      refreshLastResult = {
        started: true,
        running: false,
        completed: true,
        status: 'completed',
        runId,
        startedAt: new Date(startedAt).toISOString(),
        updatedAt: new Date().toISOString(),
        phase: 'completed',
        elapsedMs: Date.now() - startedAt,
        message: 'Refresh completed',
      };
      console.log(`[aggregation] Completed in ${Date.now() - startedAt}ms`);
      void scheduleFullChannelProbeIfDue("post-aggregation", 0);
    }).catch((error: unknown) => {
      if (refreshRunId !== runId) return;
      refreshRunning = false;
      refreshTimedOut = false;
      const msg = error instanceof Error ? error.message : String(error);
      refreshLastResult = {
        started: true,
        running: false,
        completed: false,
        status: 'error',
        runId,
        startedAt: new Date(startedAt).toISOString(),
        updatedAt: new Date().toISOString(),
        phase: refreshLastPhase || undefined,
        elapsedMs: Date.now() - startedAt,
        message: msg,
      };
      console.error(`[aggregation] Background task failed: ${msg}`);
    });

    const timer = setTimeout(() => {
      if (refreshRunId !== runId || !refreshRunning) return;
      refreshTimedOut = true;
      refreshLastPhase = refreshLastPhase || 'unknown';
      refreshLastResult = {
        started: true,
        running: true,
        completed: false,
        status: 'running',
        timedOut: true,
        runId,
        startedAt: new Date(startedAt).toISOString(),
        updatedAt: new Date().toISOString(),
        phase: refreshLastPhase || undefined,
        elapsedMs: Date.now() - startedAt,
        message: 'Aggregation is still running after the soft timeout',
      };
      console.error(`[aggregation] Soft timeout after ${aggregationTimeoutMs}ms; still running in background`);
    }, aggregationTimeoutMs);
    aggregation.finally(() => clearTimeout(timer)).catch(() => {});

    return {
      started: true,
      running: true,
      completed: false,
      status: 'running',
      runId,
      startedAt: new Date(startedAt).toISOString(),
      updatedAt: new Date().toISOString(),
      phase: refreshLastPhase,
      elapsedMs: 0,
      message: 'Refresh started in background',
    };
  };

  const parsedStartupChannelProbeDelayMs = parseInt(process.env.STARTUP_CHANNEL_PROBE_DELAY_MS || "");
  const startupChannelProbeDelayMs = Number.isFinite(parsedStartupChannelProbeDelayMs)
    ? Math.max(0, parsedStartupChannelProbeDelayMs)
    : 120_000;
  const startupChannelProbeEnabled = process.env.STARTUP_CHANNEL_PROBE_ENABLED !== "false";
  type ScheduledChannelProbe = {
    trigger: ChannelProbeTrigger;
    evaluationMode: ChannelProbeEvaluationMode;
  };

  function channelProbeRequestPriority(request: ScheduledChannelProbe): number {
    if (request.evaluationMode === "incremental") return 50;
    if (request.trigger === "cron") return 130;
    if (request.trigger === "post-aggregation") return 120;
    return 110;
  }

  // 统一串行调度：所有触发共用一道门禁，避免与主聚合争抢上游带宽。
  // 全量请求优先于启动/手动增量；同一轮只执行一次，绝不把 cron 全量降级。
  let channelProbeScheduled = false;
  let channelProbeScheduledMode: ChannelProbeEvaluationMode | null = null;
  let channelProbeRunning = false;
  let channelProbeCurrent: ScheduledChannelProbe | null = null;
  let channelProbePending: ScheduledChannelProbe | null = null;
  let channelProbeWake: (() => void) | null = null;

  function wakeChannelProbeScheduler(): void {
    if (channelProbeWake) {
      const wake = channelProbeWake;
      channelProbeWake = null;
      wake();
    }
  }

  function currentScheduledChannelProbeMode(): ChannelProbeEvaluationMode | null {
    return channelProbeRunning
      ? channelProbeCurrent?.evaluationMode ?? channelProbeScheduledMode
      : channelProbeScheduledMode;
  }

  function hasQueuedFullChannelProbe(): boolean {
    return currentScheduledChannelProbeMode() === "full"
      || channelProbePending?.evaluationMode === "full";
  }

  function offerPendingChannelProbe(request: ScheduledChannelProbe): void {
    if (!channelProbePending
      || channelProbeRequestPriority(request) > channelProbeRequestPriority(channelProbePending)) {
      channelProbePending = request;
      wakeChannelProbeScheduler();
    }
  }

  function takeHigherPriorityPending(request: ScheduledChannelProbe): ScheduledChannelProbe {
    if (channelProbePending
      && channelProbeRequestPriority(channelProbePending) > channelProbeRequestPriority(request)) {
      const next = channelProbePending;
      channelProbePending = null;
      return next;
    }
    return request;
  }

  async function waitBeforeChannelProbe(delayMs: number, request: ScheduledChannelProbe): Promise<void> {
    const deadline = Date.now() + Math.max(0, delayMs);
    while (Date.now() < deadline) {
      const remaining = deadline - Date.now();
      await new Promise<void>((resolve) => {
        let settled = false;
        const timer = setTimeout(() => {
          if (settled) return;
          settled = true;
          channelProbeWake = null;
          resolve();
        }, Math.min(remaining, 1000));
        channelProbeWake = () => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve();
        };
      });
      if (channelProbePending
        && channelProbeRequestPriority(channelProbePending) > channelProbeRequestPriority(request)) {
        return;
      }
    }
  }

  async function shouldRunScheduledFullChannelProbe(trigger: ChannelProbeTrigger): Promise<boolean> {
    const [snapshot, working] = await Promise.all([
      loadPublishedSpeedSnapshotSummary(storage),
      loadWorkingSpeedState(storage),
    ]);
    const scheduleDue = await isChannelProbeScheduleDue(
      storage,
      new Date(),
      config.qualityTimezone || "Asia/Shanghai",
      currentCronTime,
    );
    const shouldRun = shouldRunScheduledFullProbeForState({
      snapshot,
      working,
      trigger,
      scheduleDue,
      currentProbeVersion: CHANNEL_PROBE_RESULT_VERSION,
    });
    if (shouldRun && snapshot && snapshot.probeVersion !== CHANNEL_PROBE_RESULT_VERSION) {
      console.log(
        "[channel-probe] Probe rules changed (" +
        (snapshot.probeVersion ?? "legacy") +
        " -> " +
        CHANNEL_PROBE_RESULT_VERSION +
        "); forcing full evaluation",
      );
    }
    return shouldRun;
  }

  async function scheduleFullChannelProbeIfDue(
    trigger: ChannelProbeTrigger,
    delayMs = 0,
  ): Promise<void> {
    if (trigger === "startup" && !startupChannelProbeEnabled) return;
    try {
      if (!(await shouldRunScheduledFullChannelProbe(trigger))) {
        console.log("[channel-probe] " + trigger + " full evaluation skipped: no scheduled slot is due");
        return;
      }
    } catch (err) {
      // A failed freshness check must not permanently suppress the catch-up.
      console.warn("[channel-probe] Failed to read schedule freshness; scheduling full evaluation:", err);
    }
    await scheduleChannelProbe(trigger, delayMs, "full");
  }

  async function scheduleChannelProbe(
    trigger: ChannelProbeTrigger,
    delayMs = 0,
    evaluationMode: ChannelProbeEvaluationMode = trigger === "cron" ? "full" : "incremental",
  ): Promise<void> {
    if (trigger === "startup" && !startupChannelProbeEnabled) return;
    const request: ScheduledChannelProbe = { trigger, evaluationMode };

    if (channelProbeScheduled) {
      // A queued/running full evaluation already covers every candidate and
      // absorbs both duplicate full requests and manual incremental checks.
      if (hasQueuedFullChannelProbe()) return;
      // Repeating an incremental request while one is already queued/running
      // adds no value; only a later full request may upgrade it.
      if (evaluationMode === "incremental"
        && currentScheduledChannelProbeMode() === "incremental") return;
      offerPendingChannelProbe(request);
      return;
    }

    channelProbeScheduled = true;
    channelProbeScheduledMode = evaluationMode;
    let effective = request;
    const runScheduled = async (): Promise<void> => {
      try {
        if (!(await isProbeEnabled(storage))) {
          console.log("[channel-probe] " + trigger + " probe skipped: disabled by user");
          return;
        }
        await waitBeforeChannelProbe(delayMs, effective);
        effective = takeHigherPriorityPending(effective);
        channelProbeScheduledMode = effective.evaluationMode;
        while (refreshRunning) {
          console.log("[channel-probe] " + effective.trigger + " probe waiting for aggregation to finish");
          await new Promise((resolve) => setTimeout(resolve, 30_000));
          effective = takeHigherPriorityPending(effective);
          channelProbeScheduledMode = effective.evaluationMode;
        }
        if (effective.evaluationMode === "full") {
          await markChannelProbeRun(
            storage,
            new Date(),
            config.qualityTimezone || "Asia/Shanghai",
            currentCronTime,
          );
        }
        channelProbeRunning = true;
        channelProbeCurrent = effective;
        console.log("[channel-probe] Running " + effective.evaluationMode + " probe via " + effective.trigger);
        await runChannelProbe(storage, {
          trigger: effective.trigger,
          evaluationMode: effective.evaluationMode,
        });
      } catch (err) {
        console.error("[channel-probe] " + trigger + " probe failed:", err);
      } finally {
        channelProbeRunning = false;
        channelProbeCurrent = null;
        channelProbeScheduledMode = null;
        channelProbeScheduled = false;
        const next = channelProbePending;
        channelProbePending = null;
        if (next) void scheduleChannelProbe(next.trigger, 0, next.evaluationMode);
      }
    };
    void runScheduled();
  }

  let qualityRunning = false;
  async function runQualityWithGuard(requestedMode?: SearchQualityRunMode): Promise<void> {
    if (qualityRunning) {
      console.log('[quality] Already running, skipping');
      return;
    }
    qualityRunning = true;
    try {
      const persisted = await loadQualityStatus(storage);
      const resuming = persisted.state === 'running';
      const dueMode = await resolveQualityRunMode(storage, new Date(), config.qualityTimezone);
      const mode: SearchQualityRunMode = requestedMode
        || (resuming && persisted.mode ? persisted.mode : (dueMode || 'candidate'));
      const storedSites = await loadQualityCandidates(storage);
      const allSites = collectSearchableSites(storedSites);
      if (allSites.length === 0) {
        console.log('[quality] No candidate sites; run aggregation first');
        // 不推进计划：候选站点要等一次聚合才会写入，提前推进会让本轮计划
        // 被“空跑”消耗掉，用户要再等一整天。保持到期状态，下个 tick 重试。
        await finishQualityRun(storage, 0, 0, false, mode, config.qualityTimezone);
        return;
      }

      const pool = await loadQualityPool(storage);
      const target = qualityTargetSites(allSites, pool, mode);
      const targetTotal = target.length > 0 ? target.length : allSites.length;
      let cursor = resuming ? Math.max(0, persisted.cursor || 0) : 0;
      if (!resuming) {
        await beginQualityRun(storage, targetTotal, DEFAULT_QUALITY_PROBE_CHUNK_SIZE, mode);
      } else {
        await updateQualityStatus(storage, {
          state: 'running',
          mode,
          total: targetTotal,
          batchSize: DEFAULT_QUALITY_PROBE_CHUNK_SIZE,
          error: undefined,
        });
      }

      let globalSpider: string | undefined;
      const mergedConfigRaw = await storage.get(KV_MERGED_CONFIG);
      if (mergedConfigRaw) {
        try {
          const mergedConfig = JSON.parse(mergedConfigRaw) as { spider?: unknown };
          if (typeof mergedConfig.spider === 'string') globalSpider = mergedConfig.spider;
        } catch { /* keep undefined */ }
      }
      let result = await runQualityGradingChunk(
        storage,
        allSites,
        cursor,
        DEFAULT_QUALITY_PROBE_CHUNK_SIZE,
        mode,
        config.qualityTimezone,
        globalSpider,
      );
      cursor = result.cursor;
      let processed = cursor;
      while (!result.done) {
        await updateQualityStatus(storage, {
          state: 'running',
          mode: result.mode,
          cursor,
          processed,
          total: result.targetTotal,
          batchSize: DEFAULT_QUALITY_PROBE_CHUNK_SIZE,
        });
        await new Promise<void>((resolve) => setTimeout(resolve, DEFAULT_QUALITY_PROBE_YIELD_MS));
        result = await runQualityGradingChunk(
          storage,
          allSites,
          cursor,
          DEFAULT_QUALITY_PROBE_CHUNK_SIZE,
          result.mode,
          config.qualityTimezone,
          globalSpider,
        );
        cursor = result.cursor;
        processed = cursor;
      }

      const finalTotal = result.targetTotal || targetTotal;
      await finishQualityRun(storage, finalTotal, finalTotal, true, result.mode, config.qualityTimezone);
      console.log('[quality] Completed (' + result.mode + '): ' + finalTotal + ' targets');
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      console.error('[quality] Error:', message);
      await updateQualityStatus(storage, { state: 'error', error: message, finishedAt: new Date().toISOString() });
    } finally {
      qualityRunning = false;
    }
  }

  // 动态 cron 管理
  let currentTask: cron.ScheduledTask | null = null;
  let currentSchedule = '';

  function scheduleCron(cronExpr: string) {
    if (currentTask) {
      currentTask.stop();
    }
    currentSchedule = cronExpr;
    currentTask = cron.schedule(cronExpr, async () => {
      if (cronExpr === '* * * * *') {
        const last = await storage.get(KV_LAST_UPDATE);
        const elapsed = Date.now() - Date.parse(last || '');
        if (Number.isFinite(elapsed) && elapsed >= 0 && elapsed < intervalMin * 60_000) return;
      }
      console.log(`[cron] Triggered at ${new Date().toISOString()}`);
      runWithGuard();
    }, { timezone: config.qualityTimezone || 'Asia/Shanghai' });
    console.log(`[cron] Scheduled: ${cronExpr}`);
  }

  // 读取 KV 中的间隔与每日时刻设置，否则沿用环境变量/默认值。
  const [storedInterval, storedCronTime] = await Promise.all([
    storage.get(KV_CRON_INTERVAL),
    storage.get(KV_CRON_TIME),
  ]);
  let currentCronTime = normalizeCronTime(storedCronTime || cronTimeFromSchedule(config.cronSchedule));
  let intervalMin: number;
  let initialSchedule: string;

  if (storedInterval) {
    intervalMin = parseInt(storedInterval) || DEFAULT_CRON_INTERVAL;
    initialSchedule = intervalToCron(intervalMin, currentCronTime);
  } else if (storedCronTime) {
    // 已保存每日时刻但尚未保存间隔时，也要优先使用该时刻，不能被旧的 CRON_SCHEDULE 覆盖。
    intervalMin = DEFAULT_CRON_INTERVAL;
    initialSchedule = intervalToCron(intervalMin, currentCronTime);
  } else {
    initialSchedule = config.cronSchedule || intervalToCron(DEFAULT_CRON_INTERVAL, currentCronTime);
    intervalMin = DEFAULT_CRON_INTERVAL;
  }

  scheduleCron(initialSchedule);

  // 频道测速使用独立持久化计划；每分钟检查一次 nextRunAt，支持每天多时段
  // 与每 N 天执行。到点时统一调度器会等待主聚合结束后再运行。
  await loadChannelProbeSchedule(
    storage,
    config.qualityTimezone || 'Asia/Shanghai',
    currentCronTime,
  );
  let channelProbeTask: cron.ScheduledTask | null = null;
  function scheduleChannelProbeCron() {
    if (channelProbeTask) channelProbeTask.stop();
    channelProbeTask = cron.schedule('* * * * *', () => {
      try {
        void scheduleFullChannelProbeIfDue('cron', 0);
      } catch (err) {
        console.error('[channel-probe-cron] Error:', err);
      }
    });
    console.log('[channel-probe-cron] Scheduled: every minute (runs when a configured slot is due)');
  }
  scheduleChannelProbeCron();

  // 搜索源质量分级独立 cron（每分钟检查计划；到期后异步执行）
  // 候选池重排与全量分级分别按各自周期判断，互不阻塞 HTTP 请求。
  cron.schedule('* * * * *', async () => {
    try {
      const dueMode = await resolveQualityRunMode(storage, new Date(), config.qualityTimezone);
      if (!dueMode) return;
      console.log('[quality-cron] Triggered (' + dueMode + ') at ' + new Date().toISOString());
      void runQualityWithGuard(dueMode);
    } catch (err) {
      console.error('[quality-cron] Error:', err);
    }
  });
  console.log('[quality-cron] Scheduled: every minute (runs when due)');

  const startupAggregationEnabled = process.env.STARTUP_AGGREGATION_ENABLED !== 'false';
  const startupAggregationDelayMs = Math.max(
    0,
    parseInt(process.env.STARTUP_AGGREGATION_DELAY_MS || '') || 5000,
  );
  const startupAggregationWarmDelayMs = Math.max(
    0,
    parseInt(process.env.STARTUP_AGGREGATION_WARM_DELAY_MS || '') || 600_000,
  );
  const startupAggregationMaxAgeMs = Math.max(
    60_000,
    parseInt(process.env.STARTUP_AGGREGATION_MAX_AGE_MS || '') || 24 * 60 * 60 * 1000,
  );

  async function scheduleStartupAggregation(): Promise<void> {
    if (!startupAggregationEnabled) {
      console.log('[aggregation] Automatic startup aggregation disabled');
      void scheduleFullChannelProbeIfDue("startup", startupChannelProbeDelayMs);
      return;
    }

    let cachedConfig: string | null = null;
    let lastUpdate: string | null = null;
    let jarUrlIndex: string | null = null;
    try {
      [cachedConfig, lastUpdate, jarUrlIndex] = await Promise.all([
        storage.get(KV_MERGED_CONFIG),
        storage.get(KV_LAST_UPDATE),
        storage.get(KV_JAR_URL_INDEX),
      ]);
    } catch (err) {
      console.warn('[aggregation] Failed to inspect startup cache:', err);
    }

    const parsedLastUpdate = lastUpdate ? Date.parse(lastUpdate) : Number.NaN;
    const cacheAgeMs = Number.isFinite(parsedLastUpdate) ? Date.now() - parsedLastUpdate : null;
    const hasFreshCache = Boolean(cachedConfig)
      && (lastUpdate === null || (cacheAgeMs !== null && cacheAgeMs >= 0 && cacheAgeMs <= startupAggregationMaxAgeMs));
    const needsJarRecovery = hasFreshCache
      && Boolean(cachedConfig && /\/jar\//i.test(cachedConfig))
      && !jarUrlIndex;
    const delayMs = needsJarRecovery
      ? startupAggregationDelayMs
      : (hasFreshCache ? startupAggregationWarmDelayMs : startupAggregationDelayMs);

    if (hasFreshCache && startupAggregationWarmDelayMs === 0 && !needsJarRecovery) {
      console.log('[aggregation] Fresh cached config found; skipping automatic startup aggregation');
      void scheduleFullChannelProbeIfDue("startup", startupChannelProbeDelayMs);
      return;
    }

    if (needsJarRecovery) {
      console.log('[aggregation] Fresh cached config references /jar/ without jar_url_index; scheduling recovery aggregation in ' + delayMs + 'ms');
    } else if (hasFreshCache) {
      console.log('[aggregation] Fresh cached config found; delaying automatic aggregation by ' + delayMs + 'ms');
    } else if (cachedConfig) {
      console.log('[aggregation] Cached config is stale; scheduling aggregation in ' + delayMs + 'ms');
    } else {
      console.log('[aggregation] No cached config; scheduling initialization in ' + delayMs + 'ms');
    }

    setTimeout(() => {
      console.log('[aggregation] Triggering automatic startup aggregation...');
      void runWithGuard()
        .catch((err: unknown) => { console.error('[aggregation] Startup run failed:', err); })
        .finally(() => { void scheduleFullChannelProbeIfDue("startup", startupChannelProbeDelayMs); });
    }, delayMs);
  }

  const app = createApp({
    storage,
    config,
    triggerRefresh: runWithGuard,
    triggerLiveRebuild: (reason) => triggerLiveRebuildDeduped(storage, reason),
    triggerQuality: runQualityWithGuard,
    enableChannelProbe: true,
    triggerChannelProbe: (trigger = "manual", evaluationMode = "incremental") =>
      scheduleChannelProbe(trigger, 0, evaluationMode),
    enableBuilder: true,
    isSyncing: () => refreshRunning,
    aggregationStatus,
    onCronIntervalChange: (intervalMinutes: number, time?: string) => {
      if (time) currentCronTime = normalizeCronTime(time);
      const newCron = intervalToCron(intervalMinutes, currentCronTime);
      console.log(`[cron] Interval changed to ${intervalLabel(intervalMinutes)} (${newCron})`);
      scheduleCron(newCron);
    },
    onChannelProbeScheduleChange: () => {
      scheduleChannelProbeCron();
    },
    getChannelProbeInitialTime: () => currentCronTime,
  });

  let displayHost = 'localhost';
  try {
    const u = new URL(config.localBaseUrl || process.env.RENDER_EXTERNAL_URL || '');
    displayHost = u.hostname;
  } catch { /* keep localhost */ }

  serve({ fetch: app.fetch, port }, (info) => {
    console.log('');
    console.log('  TVBox Source Aggregator');
    console.log(`  > Local:   http://localhost:${info.port}/`);
    if (displayHost !== 'localhost') {
      console.log(`  > Network: http://${displayHost}:${info.port}/`);
    }
    console.log(`  > Admin:   http://${displayHost}:${info.port}/admin`);
    console.log(`  > Status:  http://${displayHost}:${info.port}/status`);
    console.log(`  > Cron:    ${currentSchedule} (every ${intervalLabel(intervalMin)})`);
    if (config.dockerMissingBaseUrl) {
      console.log('');
      console.log('  ⚠️  检测到 Docker 环境但未配置 BASE_URL');
      console.log(`     当前地址 ${displayHost} 为容器内部 IP，TVBox 客户端可能无法访问`);
      console.log('     请在 .env 或 docker-compose.yml 中设置：BASE_URL=http://宿主机IP:端口');
    }
    console.log('');
    console.log(`  TVBox 填入地址: http://${displayHost}:${info.port}/`);
    console.log('');

    // JAR 预热与直播就绪修复均不阻塞 HTTP 服务；直播修复完成后再启动聚合，
    // 避免启动修复与聚合并发写同一份直播清单。
    void warmCachedJarBinaries(storage);
    void repairCachedLiveReadiness(storage).finally(() => {
      void scheduleStartupAggregation();
    });
  });

  // Render/Docker 滚动重启时给正在执行的聚合一段时间收尾。软超时只用于
  // 可观测性，不再释放单实例锁，避免两个任务并发写同一份配置。
  let shutdownRequested = false;
  const waitForAggregationOnShutdown = async (signal: string): Promise<void> => {
    if (shutdownRequested) return;
    shutdownRequested = true;
    const waitStartedAt = Date.now();
    console.log(`[shutdown] ${signal} received; waiting for active aggregation to finish`);
    while (refreshRunning && Date.now() - waitStartedAt < 15 * 60_000) {
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
    if (refreshRunning) {
      console.error('[shutdown] Aggregation still running after 15 minutes; exiting');
    } else {
      console.log(`[shutdown] Aggregation settled in ${Date.now() - waitStartedAt}ms`);
    }
    process.exit(0);
  };
  process.once('SIGTERM', () => { void waitForAggregationOnShutdown('SIGTERM'); });
  process.once('SIGINT', () => { void waitForAggregationOnShutdown('SIGINT'); });
}

function getLocalIp(): string | null {
  const interfaces = os.networkInterfaces();
  for (const name of Object.keys(interfaces)) {
    for (const iface of interfaces[name] || []) {
      if (iface.family === 'IPv4' && !iface.internal) {
        return iface.address;
      }
    }
  }
  return null;
}

function isDocker(): boolean {
  try {
    fs.accessSync('/.dockerenv');
    return true;
  } catch {
    try {
      const cgroup = fs.readFileSync('/proc/1/cgroup', 'utf8');
      return /docker|containerd/.test(cgroup);
    } catch {
      return false;
    }
  }
}

main();
