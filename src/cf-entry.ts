// Cloudflare Worker 入口

import { createApp } from './routes';
import { KVStorage, kvWriteQuotaCoolingDown } from './storage/kv';
import { MemoryCachedStorage, type StorageCache } from './storage/cached';
import type { Storage } from './storage/interface';
import { runAggregation } from './aggregator';
import { probeLiveUrlsBounded } from './core/channel-probe';
import { livePrepareStateMatchesInputs, loadLivePrepareState, runLivePrepareChunk } from './core/live-prepare';
import { loadLivePrepareInputs } from './core/live-inputs';
import { repairLiveProxyTextReadiness } from './core/live-source';
import { rebuildLiveOutput } from './core/live-output';
import { serveConfigWithEdgeCache } from './core/config-edge-cache';
import { DEFAULT_SPEED_TIMEOUT_MS, DEFAULT_SITE_TIMEOUT_MS, DEFAULT_FETCH_TIMEOUT_MS, DEFAULT_SPEED_TEST_CONCURRENCY, DEFAULT_SPEED_TEST_BUDGET_MS, KV_CRON_INTERVAL, KV_CRON_TIME, KV_LAST_UPDATE, KV_AGGREGATION_STATUS, KV_MERGED_CONFIG, DEFAULT_CRON_INTERVAL, DEFAULT_CRON_TIME, normalizeCronTime } from './core/config';
import { currentAggregationPhase } from './core/logger';
import {
  beginQualityRun,
  finishQualityRun,
  loadQualityCandidates,
  collectSearchableSites,
  loadQualityStatus,
  runQualityGradingChunk,
  resolveQualityRunMode,
  updateQualityStatus,
} from './core/quality';
import type { AppConfig, SearchQualityRunMode } from './core/types';
import type { AggregationStatusResult, AggregationTriggerResult } from './routes';

interface CfEnv {
  TVBOX_KV: KVNamespace;
  REFRESH_TOKEN?: string;
  ADMIN_TOKEN?: string;
  SPEED_TIMEOUT_MS?: string;
  SITE_TIMEOUT_MS?: string;
  FETCH_TIMEOUT_MS?: string;
  SPEED_TEST_CONCURRENCY?: string;
  SPEED_TEST_BUDGET_MS?: string;
  QUALITY_TIMEZONE?: string;
  LIVE_MAINTENANCE_INTERVAL_HOURS?: string;
}

let liveRebuildInFlight: Promise<void> | null = null;
const sharedStorageCache: StorageCache = new Map();

function createCachedStorage(env: CfEnv): MemoryCachedStorage {
  // Cloudflare 会在同一 isolate 内复用模块，共享短缓存可让后续请求直接命中
  // 刚读取的配置与分发策略，避免每次都等待多轮 KV 往返。
  return new MemoryCachedStorage(
    new KVStorage(env.TVBOX_KV),
    15000,
    sharedStorageCache,
  );
}

function triggerLiveRebuildDeduped(storage: Storage, reason = 'request-recovery'): Promise<void> {
  if (!liveRebuildInFlight) {
    liveRebuildInFlight = rebuildLiveOutput(storage, { reason })
      .then(() => undefined)
      .catch((error: unknown) => {
        console.warn('[live] Background rebuild failed:', error instanceof Error ? error.message : String(error));
        throw error;
      })
      .finally(() => {
        liveRebuildInFlight = null;
      });
  }
  return liveRebuildInFlight;
}

function buildConfig(env: CfEnv): AppConfig {
  return {
    platform: 'cf',
    baseUrlMode: 'request',
    adminToken: env.ADMIN_TOKEN,
    refreshToken: env.REFRESH_TOKEN,
    speedTimeoutMs: parseInt(env.SPEED_TIMEOUT_MS || '') || DEFAULT_SPEED_TIMEOUT_MS,
    siteTimeoutMs: parseInt(env.SITE_TIMEOUT_MS || '') || DEFAULT_SITE_TIMEOUT_MS,
    fetchTimeoutMs: parseInt(env.FETCH_TIMEOUT_MS || '') || DEFAULT_FETCH_TIMEOUT_MS,
    speedTestConcurrency: parseInt(env.SPEED_TEST_CONCURRENCY || '') || DEFAULT_SPEED_TEST_CONCURRENCY,
    speedTestBudgetMs: parseInt(env.SPEED_TEST_BUDGET_MS || '') || DEFAULT_SPEED_TEST_BUDGET_MS,
    qualityTimezone: env.QUALITY_TIMEZONE || 'Asia/Shanghai',
  };
}

const QUALITY_CHUNK_SIZE = 8;
const QUALITY_PROBE_VERSION = 3;
let qualityChunkInFlight: Promise<void> | null = null;

function zonedDateTimeParts(date: Date, timezone: string): { year: number; month: number; day: number; hour: number; minute: number } {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  const parts = Object.fromEntries(formatter.formatToParts(date).map((part) => [part.type, part.value]));
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour: Number(parts.hour) % 24,
    minute: Number(parts.minute),
  };
}

function localDayOrdinal(parts: { year: number; month: number; day: number }): number {
  return Math.floor(Date.UTC(parts.year, parts.month - 1, parts.day) / 86400000);
}

function localMinuteOfDay(parts: { hour: number; minute: number }): number {
  return parts.hour * 60 + parts.minute;
}

function cronTimeMinutes(value: string): number {
  const [hour, minute] = value.split(':').map(Number);
  return hour * 60 + minute;
}

/**
 * Worker 实例内的实时状态。KV 负责跨实例/冷启动恢复，内存状态负责轮询时
 * 及时展示 phase，避免每次状态查询都读 KV、消耗额度。
 */
const liveAggregationStatus = new Map<string, AggregationStatusResult>();
const AGGREGATION_STALE_MS = 8 * 60 * 1000;
const AGGREGATION_HEARTBEAT_MS = 30 * 1000;

function aggregationStatusKey(storage: Storage): string {
  return KV_AGGREGATION_STATUS;
}

function statusActivityMs(status: AggregationTriggerResult): number {
  const raw = status.updatedAt || status.startedAt;
  return raw ? Date.parse(raw) : Number.NaN;
}

function refreshStatusElapsed(status: AggregationStatusResult, now = Date.now()): void {
  const startedAt = status.startedAt ? Date.parse(status.startedAt) : Number.NaN;
  if (Number.isFinite(startedAt)) {
    status.elapsedMs = Math.max(0, now - startedAt);
  }
}

function staleAggregationStatus(status: AggregationStatusResult, now: number): AggregationStatusResult {
  const { lastResult: _previousLastResult, ...trigger } = status;
  const stale: AggregationTriggerResult = {
    ...trigger,
    running: false,
    completed: false,
    status: 'error',
    timedOut: true,
    updatedAt: new Date(now).toISOString(),
    phase: 'stale',
    message: 'Previous aggregation exceeded the stale-run threshold',
  };
  return { ...stale, lastResult: stale };
}

async function writeAggregationStatus(storage: Storage, status: AggregationStatusResult): Promise<void> {
  liveAggregationStatus.set(aggregationStatusKey(storage), status);
  try {
    await storage.put(aggregationStatusKey(storage), JSON.stringify(status));
  } catch (error) {
    // 状态落盘是诊断能力，不能反过来阻断聚合本身。
    console.warn('[aggregation] Failed to persist status:', error instanceof Error ? error.message : String(error));
  }
}

async function readAggregationStatus(storage: Storage): Promise<AggregationStatusResult> {
  const key = aggregationStatusKey(storage);
  const inMemory = liveAggregationStatus.get(key);
  if (inMemory) {
    const now = Date.now();
    const startedAt = inMemory.startedAt ? Date.parse(inMemory.startedAt) : Number.NaN;
    if (inMemory.running) {
      if (Number.isFinite(startedAt)) {
        inMemory.elapsedMs = Math.max(0, now - startedAt);
      }
      const phase = currentAggregationPhase();
      if (phase.updatedAt > startedAt && phase.phase !== inMemory.phase) {
        inMemory.phase = phase.phase;
        inMemory.message = `Aggregation is running (phase: ${phase.phase})`;
      }
      const activityAt = statusActivityMs(inMemory);
      if (
        Number.isFinite(startedAt)
        && (!Number.isFinite(activityAt) || now - activityAt >= AGGREGATION_STALE_MS)
      ) {
        const stale = staleAggregationStatus(inMemory as AggregationStatusResult, now);
        liveAggregationStatus.set(key, stale);
        try {
          await storage.put(key, JSON.stringify(stale));
        } catch {
          // 状态落盘失败不影响返回清理后的状态。
        }
        return { ...stale };
      }
      liveAggregationStatus.set(key, inMemory);
    }
    return { ...inMemory };
  }

  try {
    const raw = await storage.get(key);
    if (!raw) {
      return {
        started: false,
        running: false,
        completed: false,
        message: 'Aggregation status is unavailable',
        lastResult: null,
      };
    }
    const persisted = JSON.parse(raw) as AggregationStatusResult;
    const now = Date.now();
    refreshStatusElapsed(persisted, now);
    if (persisted.running) {
      const activityAt = statusActivityMs(persisted);
      if (!Number.isFinite(activityAt) || now - activityAt >= AGGREGATION_STALE_MS) {
        const stale = staleAggregationStatus(persisted, now);
        liveAggregationStatus.set(key, stale);
        try {
          await storage.put(key, JSON.stringify(stale));
        } catch {
          // 状态落盘失败不影响返回清理后的状态。
        }
        return { ...stale };
      }
      liveAggregationStatus.set(key, persisted);
    }
    return persisted;
  } catch (error) {
    console.warn('[aggregation] Failed to read status:', error instanceof Error ? error.message : String(error));
    return {
      started: false,
      running: false,
      completed: false,
      message: 'Aggregation status is unavailable',
      lastResult: null,
    };
  }
}

async function runAggregationTracked(
  storage: Storage,
  config: AppConfig,
  ctx: ExecutionContext,
  onStart?: (result: AggregationTriggerResult) => void,
): Promise<void> {
  const previous = await readAggregationStatus(storage);
  const previousStartedAt = previous.startedAt ? Date.parse(previous.startedAt) : Number.NaN;
  const previousElapsedMs = Number.isFinite(previousStartedAt)
    ? Math.max(0, Date.now() - previousStartedAt)
    : undefined;
  const previousActivityAt = statusActivityMs(previous);
  const previousActivityAgeMs = Number.isFinite(previousActivityAt)
    ? Date.now() - previousActivityAt
    : Number.POSITIVE_INFINITY;
  if (previous.running && previousActivityAgeMs >= 0 && previousActivityAgeMs < AGGREGATION_STALE_MS) {
    const skipped: AggregationTriggerResult = {
      started: false,
      running: true,
      completed: false,
      status: 'skipped',
      skipped: true,
      runId: previous.runId,
      startedAt: previous.startedAt,
      updatedAt: new Date().toISOString(),
      phase: previous.phase,
      elapsedMs: previousElapsedMs,
      message: 'Aggregation is already running',
    };
    console.log('[aggregation] Already running, skipping duplicate start');
    onStart?.(skipped);
    return;
  }

  const runStartedAtMs = Date.now();
  const runId = new Date(runStartedAtMs).toISOString();
  const startedAt = runId;
  const runningStatus: AggregationTriggerResult = {
    started: true,
    running: true,
    completed: false,
    status: 'running',
    runId,
    startedAt,
    updatedAt: startedAt,
    phase: 'starting',
    elapsedMs: 0,
    message: 'Aggregation is running (phase: starting)',
  };
  if (previous.running) {
    const stale: AggregationTriggerResult = {
      started: true,
      running: false,
      completed: false,
      status: 'error',
      timedOut: true,
      runId: previous.runId,
      startedAt: previous.startedAt,
      updatedAt: new Date().toISOString(),
      phase: previous.phase,
      elapsedMs: previousElapsedMs,
      message: 'Previous aggregation exceeded the stale-run threshold; retrying',
    };
    await writeAggregationStatus(storage, { ...stale, lastResult: stale });
    console.warn('[aggregation] Recovered stale running status; starting a new run');
  }
  await writeAggregationStatus(storage, runningStatus);
  onStart?.(runningStatus);

  const statusKey = aggregationStatusKey(storage);
  const heartbeat = setInterval(() => {
    const now = Date.now();
    const phase = currentAggregationPhase();
    const live: AggregationStatusResult = {
      started: true,
      running: true,
      completed: false,
      status: 'running',
      runId,
      startedAt,
      updatedAt: new Date(now).toISOString(),
      phase: phase.phase || 'running',
      elapsedMs: now - runStartedAtMs,
      message: `Aggregation is running (phase: ${phase.phase || 'running'})`,
      lastResult: liveAggregationStatus.get(statusKey)?.lastResult ?? null,
    };
    void writeAggregationStatus(storage, live);
  }, AGGREGATION_HEARTBEAT_MS);

  try {
    const result = await runAggregation(storage, config, {
      waitUntil: (task) => ctx.waitUntil(task),
    });
    if (result.status === 'skipped') {
      const skipped: AggregationTriggerResult = {
        started: true,
        running: false,
        completed: false,
        status: 'skipped',
        skipped: true,
        runId,
        startedAt,
        updatedAt: new Date().toISOString(),
        phase: 'skipped',
        elapsedMs: Date.now() - runStartedAtMs,
        message: `Refresh skipped (${result.reason})`,
      };
      await writeAggregationStatus(storage, { ...skipped, lastResult: skipped });
      console.log(`[aggregation] Skipped (${result.reason}) in ${skipped.elapsedMs}ms`);
      return;
    }
    const completed: AggregationTriggerResult = {
      started: true,
      running: false,
      completed: true,
      status: 'completed',
      runId,
      startedAt,
      updatedAt: new Date().toISOString(),
      phase: 'completed',
      elapsedMs: Date.now() - runStartedAtMs,
      message: 'Refresh completed',
    };
    await writeAggregationStatus(storage, { ...completed, lastResult: completed });
    console.log(`[aggregation] Completed in ${completed.elapsedMs}ms`);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    const failed: AggregationTriggerResult = {
      started: true,
      running: false,
      completed: false,
      status: 'error',
      runId,
      startedAt,
      updatedAt: new Date().toISOString(),
      phase: currentAggregationPhase().phase || 'failed',
      elapsedMs: Date.now() - runStartedAtMs,
      message,
    };
    await writeAggregationStatus(storage, { ...failed, lastResult: failed });
    console.error(`[aggregation] Background task failed: ${message}`);
  } finally {
    clearInterval(heartbeat);
  }
}

/** CF 单次执行一个分片；到期时自动开始新的一轮，running 时继续游标。 */
function runQualityChunkWithStatus(storage: Storage, requestedMode?: SearchQualityRunMode, timezone = 'Asia/Shanghai'): Promise<void> {
  if (!qualityChunkInFlight) {
    qualityChunkInFlight = advanceQualityChunk(storage, requestedMode, timezone).finally(() => {
      qualityChunkInFlight = null;
    });
  }
  return qualityChunkInFlight;
}

async function advanceQualityChunk(storage: Storage, requestedMode?: SearchQualityRunMode, timezone = 'Asia/Shanghai'): Promise<void> {
  let status = await loadQualityStatus(storage);
  const dueMode = await resolveQualityRunMode(storage, new Date(), timezone);
  const storedSites = await loadQualityCandidates(storage);
  const sites = collectSearchableSites(storedSites);
  if (sites.length === 0) {
    console.log('[quality] No candidate sites; run aggregation first');
    // 不推进计划：候选站点要等一次聚合才会写入，提前推进会让本轮计划
    // 被“空跑”消耗掉，用户要再等一整天。保持到期状态，下个 tick 重试。
    await finishQualityRun(storage, 0, 0, false, 'candidate', timezone);
    return;
  }
  const resuming = status.state === 'running';
  if (!resuming && !requestedMode && !dueMode) return;
  const mode: SearchQualityRunMode = requestedMode
    || (resuming && status.mode ? status.mode : (dueMode || 'candidate'));
  const compatibleCursor = resuming && status.batchSize === QUALITY_CHUNK_SIZE
    && status.probeVersion === QUALITY_PROBE_VERSION;
  const cursor = compatibleCursor ? (status.cursor || 0) : 0;
  if (!compatibleCursor) {
    // 新的一轮：重置游标和进度后再取回状态，避免沿用上一轮的 processed
    // 把“刚开始”误报成“已接近完成”。
    status = await beginQualityRun(storage, sites.length, QUALITY_CHUNK_SIZE, mode, QUALITY_PROBE_VERSION);
  }
  await updateQualityStatus(storage, { state: 'running', mode, cursor, batchSize: QUALITY_CHUNK_SIZE,
    probeVersion: QUALITY_PROBE_VERSION });
  let globalSpider: string | undefined;
  const mergedConfigRaw = await storage.get(KV_MERGED_CONFIG);
  if (mergedConfigRaw) {
    try {
      const mergedConfig = JSON.parse(mergedConfigRaw) as { spider?: unknown };
      if (typeof mergedConfig.spider === 'string') globalSpider = mergedConfig.spider;
    } catch { /* keep undefined */ }
  }
  const result = await runQualityGradingChunk(storage, sites, cursor, QUALITY_CHUNK_SIZE, mode, timezone, globalSpider,
    { prioritizeProbeable: true, groupProbeResources: true });
  const targetTotal = result.targetTotal;
  const processed = result.done ? targetTotal : Math.max(status.processed || 0, result.cursor);
  if (result.done) {
    await finishQualityRun(storage, processed, targetTotal, false, result.mode, timezone);
    console.log('[quality] Completed (' + result.mode + '): ' + processed + '/' + targetTotal);
  } else {
    await updateQualityStatus(storage, { state: 'running', mode: result.mode, cursor: result.cursor, processed, total: targetTotal, batchSize: QUALITY_CHUNK_SIZE });
    console.log('[quality] Chunk done (' + result.mode + '): ' + result.cursor + '/' + targetTotal);
  }
}
export default {
  async fetch(request: Request, env: CfEnv, ctx: ExecutionContext): Promise<Response> {
    let app: ReturnType<typeof createApp> | null = null;
    function getApp(): ReturnType<typeof createApp> {
      if (app) return app;
      const storage = createCachedStorage(env);
      const config = buildConfig(env);
      app = createApp({
        // 启动握手：返回值只代表运行状态已落盘；真实聚合任务单独交给 waitUntil 保活。
        triggerRefresh: () => {
          let resolveStart!: (result: AggregationTriggerResult) => void;
          let startSettled = false;
          const startSignal = new Promise<AggregationTriggerResult>((resolve) => {
            resolveStart = resolve;
          });
          const settleStart = (result: AggregationTriggerResult) => {
            if (startSettled) return;
            startSettled = true;
            resolveStart(result);
          };
          const task = runAggregationTracked(storage, config, ctx, settleStart)
            .catch((error: unknown) => {
              const message = error instanceof Error ? error.message : String(error);
              settleStart({ started: false, running: false, completed: false, status: 'error', message });
              console.error('[aggregation] Startup task failed:', message);
            });
          ctx.waitUntil(task);
          return startSignal;
        },
        storage,
        config,
        triggerLivePrepare: (options) => runLivePrepareChunk(storage, {
          batchSize: options?.batchSize ?? 8,
          timeoutMs: options?.timeoutMs ?? 6000,
          concurrency: options?.concurrency ?? 3,
          forceNewRound: options?.forceNewRound === true,
          deferRebuild: options?.deferRebuild === true,
          rebuildOnly: options?.rebuildOnly === true,
        }),
        triggerLiveRebuild: (reason) => triggerLiveRebuildDeduped(storage, reason),
        triggerQuality: (mode) => runQualityChunkWithStatus(storage, mode, config.qualityTimezone),
        isSyncing: () => liveAggregationStatus.get(aggregationStatusKey(storage))?.running === true,
        aggregationStatus: () => readAggregationStatus(storage),
      });
      return app;
    }

    return serveConfigWithEdgeCache(
      request,
      ctx,
      (requestOverride = request) => getApp().fetch(requestOverride, env, ctx),
      { cacheLiveSourceEntries: true },
    );
  },

  async scheduled(event: ScheduledEvent, env: CfEnv, ctx: ExecutionContext): Promise<void> {
    if (kvWriteQuotaCoolingDown(env.TVBOX_KV)) return;
    const storage = createCachedStorage(env);
    const config = buildConfig(env);

    // 聚合优先：先判断聚合是否到期，避免质量分片长期占用 cron 而饿死聚合。
    const [intervalRaw, cronTimeRaw, lastUpdateRaw] = await Promise.all([
      storage.get(KV_CRON_INTERVAL),
      storage.get(KV_CRON_TIME),
      storage.get(KV_LAST_UPDATE),
    ]);
    const intervalMinutes = intervalRaw ? parseInt(intervalRaw) : DEFAULT_CRON_INTERVAL;
    // cron_time 为空时保持默认每日时刻。
    const cronTime = normalizeCronTime(cronTimeRaw || DEFAULT_CRON_TIME);
    let aggregationDue = true;
    const now = new Date();
    if (intervalMinutes === 1440) {
      // 在到点后的首个定时检查执行，部署频率不改变用户的聚合周期。
      const timezone = config.qualityTimezone || 'Asia/Shanghai';
      const nowParts = zonedDateTimeParts(now, timezone);
      const scheduledMinute = cronTimeMinutes(cronTime);
      const nowMinute = localMinuteOfDay(nowParts);
      const nowDay = localDayOrdinal(nowParts);
      // Use the most recent due boundary. Before today's time, it is yesterday's boundary,
      // so a late schedule such as 23:30 runs at the first hourly tick after midnight.
      const dueBoundaryDay = nowMinute >= scheduledMinute ? nowDay : nowDay - 1;
      let alreadyRanAfterDueBoundary = false;
      if (lastUpdateRaw) {
        const lastUpdate = Date.parse(lastUpdateRaw);
        if (Number.isFinite(lastUpdate)) {
          const lastParts = zonedDateTimeParts(new Date(lastUpdate), timezone);
          const lastDay = localDayOrdinal(lastParts);
          const lastMinute = localMinuteOfDay(lastParts);
          alreadyRanAfterDueBoundary = lastDay > dueBoundaryDay
            || (lastDay === dueBoundaryDay && lastMinute >= scheduledMinute);
        }
      }
      aggregationDue = !alreadyRanAfterDueBoundary;
      if (!aggregationDue) {
        console.log('[scheduled] Daily aggregation not due: local ' + String(nowParts.hour).padStart(2, '0') + ':' + String(nowParts.minute).padStart(2, '0') + ', scheduled ' + cronTime);
      }
    } else if (lastUpdateRaw) {
      const lastUpdate = Date.parse(lastUpdateRaw);
      const elapsed = now.getTime() - lastUpdate;
      const intervalMs = intervalMinutes * 60 * 1000;
      aggregationDue = !(Number.isFinite(lastUpdate) && elapsed >= 0 && elapsed < intervalMs);
      if (!aggregationDue) {
        console.log('[scheduled] Aggregation not due: ' + Math.round(elapsed / 60000) + 'min since last update, interval is ' + intervalMinutes + 'min');
      }
    }

    if (aggregationDue) {
      console.log('[scheduled] Running aggregation (interval: ' + intervalMinutes + 'min)');
      ctx.waitUntil(runAggregationTracked(storage, config, ctx));
      return;
    }
    // not-due 分支也会读取并清理过期 running 状态。
    await readAggregationStatus(storage).catch(() => undefined);

    const qualityStatus = await loadQualityStatus(storage);
    const qualityDueMode = await resolveQualityRunMode(storage, new Date(), config.qualityTimezone);
    const qualityActive = qualityDueMode !== null || qualityStatus.state === 'running';
    if (qualityActive) {
      // Give grading its own invocation budget instead of competing with live
      // preparation, and keep advancing even while live inputs remain pending.
      ctx.waitUntil(runQualityChunkWithStatus(storage, undefined, config.qualityTimezone).catch(async (err: unknown) => {
        const message = err instanceof Error ? err.message : String(err);
        await updateQualityStatus(storage, { state: 'error', error: message, finishedAt: new Date().toISOString() });
      }));
      return;
    }

    // Frequent ticks only advance active work. Idle maintenance keeps its old
    // hourly frequency so live probes do not multiply KV writes.
    const scheduledAt = new Date(event.scheduledTime || now.getTime());
    const configuredHours = Number(env.LIVE_MAINTENANCE_INTERVAL_HOURS || 24);
    const maintenanceHours = Number.isInteger(configuredHours) && configuredHours >= 1
      && configuredHours <= 8760 ? configuredHours : 24;
    const scheduledMinute = Math.floor(scheduledAt.getTime() / 60_000);
    if (scheduledMinute % (maintenanceHours * 60) >= 2) return;

    // 没有待执行质量分片时，推进直播正文准备与少量直播测速。
    // 未完成正文预构建的直播入口绝不下发，因此必须先补齐直播分片。
    // 同时核对输入签名：新聚合可能已持久化新输入，但旧 prepare state 仍是
    // complete=true；若不识别签名变化，新直播源会被永久跳过。
    const livePrepareState = await loadLivePrepareState(storage);
    const livePrepareInputs = await loadLivePrepareInputs(storage);
    const livePrepareActive = !!livePrepareInputs
      && livePrepareInputs.sources.length > 0
      && !(livePrepareState?.complete === true
        && livePrepareStateMatchesInputs(livePrepareState, livePrepareInputs));

    ctx.waitUntil(
      (async () => {
        // 1) 无网络修复：升级前已落盘 live_txt 但清单缺少 textReady 的入口。
        // 该步骤只读正文，不回源，不占用子请求预算。
        const repaired = await repairLiveProxyTextReadiness(storage);
        if (repaired.changed) {
          await rebuildLiveOutput(storage, { reason: "readiness-repair" });
          console.log("[scheduled] Live text readiness repaired: " + repaired.repaired + " restored, " + repaired.revoked + " revoked");
        }

        if (livePrepareActive) {
          console.log("[scheduled] Running live prepare chunk (cursor=" + (livePrepareState?.cursor ?? 0) + "/" + (livePrepareState?.total ?? 0) + ")");
          const prepareResult = await runLivePrepareChunk(storage, {
            batchSize: 8,
            timeoutMs: 6000,
            concurrency: 3,
            deferRebuild: true,
          });
          console.log("[scheduled] Live prepare chunk done: " + prepareResult.state.cursor + "/" + prepareResult.state.total);
          if (prepareResult.state.complete) {
            const rebuilt = await runLivePrepareChunk(storage, { rebuildOnly: true });
            console.log("[scheduled] Live output rebuilt: " + rebuilt.runtimeGroups.length + " groups");
          }
          // prepare 与本轮小批探测叠加，不再直接 return，避免长期只有下载没有迭代验证。
          await probeLiveUrlsBounded(storage, {
            maxUrls: 16,
            timeoutMs: 3000,
            concurrency: 4,
            budgetMs: 12000,
          });
          return;
        }
        // 免费 Worker：前沿优先，一次最多 56 条；失败线路仅在重试到期后参与。
        await probeLiveUrlsBounded(storage, {
          maxUrls: 56,
          timeoutMs: 3000,
          concurrency: 5,
          budgetMs: 25000,
        });
      })().catch((err) => {
        console.warn("[scheduled] Non-aggregation tick failed:", err instanceof Error ? err.message : String(err));
      }),
    );
  },
};
