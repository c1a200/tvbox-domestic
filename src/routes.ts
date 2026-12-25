// Hono 统一路由层

import { Hono } from 'hono';
import { MemoryCachedStorage, type RevalidatedConfigResponse } from './storage/cached';
export { MemoryCachedStorage };
import type { Storage } from './storage/interface';
import type { AppConfig, MacCMSSourceEntry, LiveSourceEntry, NameTransformConfig, EdgeProxyConfig, SearchQualityRunMode, SearchQualitySnapshot } from './core/types';
import { KV_MERGED_CONFIG, KV_MERGED_CONFIG_FULL, KV_STARTUP_SITE_POOL, KV_MANUAL_SOURCES, KV_LAST_UPDATE, KV_LAST_UPDATE_ERROR, KV_MACCMS_SOURCES, KV_LIVE_SOURCES, KV_LIVE_MERGED_DATA, KV_LIVE_MERGED_TXT, KV_LIVE_MERGED_TXT_FALLBACK, KV_LIVE_MERGED_TXT_VERSION, KV_LIVE_RUNTIME_TXT, KV_LIVE_RUNTIME_TXT_VERSION, KV_LIVE_RUNTIME_EMPTY_AT, KV_BLACKLIST, LIVE_PROXY_TTL, IMG_PROXY_TTL, KV_NAME_TRANSFORM, KV_CRON_INTERVAL, DEFAULT_CRON_INTERVAL, KV_CRON_TIME, DEFAULT_CRON_TIME, isValidCronTime, normalizeCronTime, cronTimeFromSchedule, KV_SOURCE_HEALTH, KV_SPEED_TEST_ENABLED, KV_EDGE_PROXIES, KV_SEARCH_QUOTA_REPORT, KV_PARSE_HEALTH_REPORT, KV_AGG_LOGS, KV_BG_SETTINGS, KV_DEDUP_CONFIG, KV_LIVE_DISABLED, KV_LIVE_MERGE_MODE, KV_IGNORE_AGGREGATED_LIVES, KV_SMART_BASE_URL_ENABLED, KV_SITE_PROBE_DEPTH, KV_SITE_AUTO_CLEAN, KV_SITE_HEALTH_MAP, KV_CHANNEL_MERGED_TREE, KV_CHANNEL_RUNTIME_TREE, KV_CHANNEL_CANDIDATE_URLS, KV_LIVE_TEXT_PREFIX, KV_CREDENTIAL_DISTRIBUTION, KV_SEARCH_QUALITY_CANDIDATES, KV_LIVE_MERGE_REPORT, KV_LIVE_ATTACH_AUTH, KV_LIVE_OUTPUT_FINGERPRINT, KV_CLIENT_AUTH_DISTRIBUTION, KV_SEARCH_QUOTA, KV_SEARCH_QUALITY_POOL, KV_LIVE_DISTRIBUTION, KV_CHANNEL_SPEED_MAP, KV_CHANNEL_QUALITY_SNAPSHOT } from './core/config';
import { getRequestBaseUrl, applyBaseUrlPlaceholder, assertHostAllowed } from './core/base-url';
import { logger } from './core/logger';
import { loadGroupOrder, saveGroupOrder } from './core/group-order';
import { validateMacCMS } from './core/maccms';
import { lookupJarUrl, isMd5Key, base64ToUint8Array, uint8ArrayToBase64, rewriteJarUrls, normalizeJarRequestKey, markJarReady, removeJarReady, parseSpiderString, KV_JAR_BIN_PREFIX } from './core/jar-proxy';
import { validateJarBytes } from './core/jar-validation';
import { BASE_URL_PLACEHOLDER } from './core/config';
import { lookupLiveSource, listLiveProxyEntries, listAllLiveProxyEntries, isLiveProxyEntryDistributable, recordLiveProxyValidation, removeLiveProxyEntry, updateLiveProxyManifest, parseLiveProxyManifest, KV_LIVE_PROXY_MANIFEST } from './core/live-source';
import { loadLiveDistribution, saveLiveDistribution, toLiveDistributionPolicy } from './core/live-distribution-store';
import { selectLiveDistribution } from './core/live-quality';
import { computeLiveOutputFingerprint, rebuildLiveOutput } from './core/live-output';
import { adminHtml } from './core/admin';
import { dashboardHtml } from './core/dashboard';
import { configEditorHtml } from './core/config-editor';
import { siteFingerprint, loadBlacklist, saveBlacklist, saveRegexRule, deleteRegexRule, updateRegexRule, validateRegexRule, testRegexAgainstSites, applyBlacklist, type Blacklist } from './core/blacklist';
import { loadSearchQuota, saveSearchQuota, applySiteBucketLimits, normalizeSiteBucketLimits, classifySearchSource, selectSiteDistribution, SEARCH_SOURCE_CATEGORIES, DEFAULT_STARTUP_REMOTE_TYPE3_LIMIT } from './core/search-quota';
import {
  loadQualityCandidates,
  loadQualityPool,
  loadQualitySchedule,
  loadQualitySnapshot,
  loadQualityStatus,
  saveQualitySchedule,
  updateQualityStatus,
  excludedQualityKeys,
  qualityPoolKeysFromPool,
  distributableKeysFromPool,
  qualityScoreForEntry,
  DEFAULT_CLIENT_FALLBACK_LIMIT,
  getQualityPoolHealth,
  isServerVerifiedGrade,
} from './core/quality';
import type { ChunkTrace } from './core/quality';
import { KV_QUALITY_DEBUG_TRACE } from './core/config';
import { loadClientDistribution, saveClientDistribution, findClientAuthCode, normalizeClientDistributionConfig, createClientAuthCode } from './core/client-auth-store';
import { mergeSourcePins, reconcileSourcePins, type SourcePinScopes } from './core/source-pins';
import { applyChannelSpeedToGroups, formatLiveGroupsAsTxt, filterLivesBySourceDetailed, parseLiveGroupsFromTxt } from './core/live-merger';
import { containsBlockedLiveUrl, isBlockedLiveSource, isBlockedLiveUrl } from './core/live-policy';
import { autoNameFromUrl, backupTypeMismatch, createSourceBackup, extractBackupItems, parseSourceList } from './core/source-list-parser';
import type { TVBoxConfig, TVBoxSite, SearchQuotaConfig, SiteQualityGrade, TVBoxLive, ClientAuthCode, ClientDistributionConfig, LiveDistributionConfig, SourceDistributionMode, SourceSelectionMode, ChannelProbeTrigger, ChannelProbeEvaluationMode, ChannelProbeSchedule } from './core/types';
import { mountChannelProbeRoutes } from './routes/channel-probe-admin';
import { loadPublishedSpeedMap as loadChannelSpeedMap } from './core/live-speed-store';
import { createLogViewerRouter } from './routes/log-viewer';
import { createStaticAssetsRouter } from './routes/static-assets';
import { clearDirtyMarker, getDirtyMarker, setDirtyMarker } from './core/dirty-marker';
import { createSourceManagementRouter } from './routes/source-management';

export interface AggregationTriggerResult {
  started: boolean;
  running: boolean;
  completed: boolean;
  status?: 'completed' | 'skipped' | 'running' | 'error';
  skipped?: boolean;
  timedOut?: boolean;
  abandoned?: boolean;
  runId?: string;
  startedAt?: string;
  updatedAt?: string;
  phase?: string;
  elapsedMs?: number;
  message?: string;
}

export interface AggregationStatusResult extends AggregationTriggerResult {
  lastResult?: AggregationTriggerResult | null;
}

export interface AppDeps {
  storage: Storage;
  config: AppConfig;
  triggerRefresh: () => Promise<AggregationTriggerResult | void>;
  triggerLivePrepare?: (options?: {
    batchSize?: number;
    timeoutMs?: number;
    concurrency?: number;
    forceNewRound?: boolean;
    deferRebuild?: boolean;
    rebuildOnly?: boolean;
  }) => Promise<unknown>; // 仅 Cloudflare 入口启用直播正文分片准备
  triggerLiveRebuild?: (reason?: string) => Promise<unknown>; // 仅 Cloudflare 入口启用后台重建
  // trace 由 /admin/quality/run-now 注入，用于定位分片卡在哪个阶段。
  triggerQuality?: (mode: SearchQualityRunMode, trace?: ChunkTrace) => Promise<void>;   // Node/Docker 入口启用质量分级
  onCronIntervalChange?: (intervalMinutes: number, time?: string) => void;
  enableChannelProbe?: boolean; // 仅 Node/Docker 入口启用
  triggerChannelProbe?: (
    trigger?: ChannelProbeTrigger,
    evaluationMode?: ChannelProbeEvaluationMode,
  ) => Promise<void>;
  onChannelProbeScheduleChange?: (schedule: ChannelProbeSchedule) => void;
  getChannelProbeInitialTime?: () => string;
  enableBuilder?: boolean;      // 仅 Node/Docker 入口启用（配置构建器）
  isSyncing?: () => boolean;
  aggregationStatus?: () => AggregationStatusResult | Promise<AggregationStatusResult>;
}

const ALIST_PROXY_MAX_BYTES = 2 * 1024 * 1024;
const ALIST_PROXY_TIMEOUT_MS = 8000;
const ALIST_PROXY_MAX_REDIRECTS = 5;
const JAR_FAILURE_BACKOFF_MS = 60_000;
const JAR_FAILURE_MAP_MAX_ENTRIES = 256;
const jarFailureRetryAt = new Map<string, number>();

function jarFailureScope(config: AppConfig): string {
  return config.platform;
}

function jarFailureRetrySeconds(scope: string, key: string, now = Date.now()): number {
  const cacheKey = `${scope}:${key}`;
  const retryAt = jarFailureRetryAt.get(cacheKey);
  if (!retryAt) return 0;
  const remainingMs = retryAt - now;
  if (remainingMs > 0) return Math.max(1, Math.ceil(remainingMs / 1000));
  jarFailureRetryAt.delete(cacheKey);
  return 0;
}

function noteJarFailure(scope: string, key: string, now = Date.now()): number {
  if (jarFailureRetryAt.size >= JAR_FAILURE_MAP_MAX_ENTRIES) {
    for (const [cacheKey, retryAt] of jarFailureRetryAt) {
      if (retryAt <= now) jarFailureRetryAt.delete(cacheKey);
    }
    while (jarFailureRetryAt.size >= JAR_FAILURE_MAP_MAX_ENTRIES) {
      const oldest = jarFailureRetryAt.keys().next().value;
      if (oldest === undefined) break;
      jarFailureRetryAt.delete(oldest);
    }
  }
  jarFailureRetryAt.set(`${scope}:${key}`, now + JAR_FAILURE_BACKOFF_MS);
  return Math.ceil(JAR_FAILURE_BACKOFF_MS / 1000);
}

function clearJarFailure(scope: string, key: string): void {
  jarFailureRetryAt.delete(`${scope}:${key}`);
}

function jarFailureResponse(c: any, retryAfterSeconds: number): Response {
  return c.json(
    { error: 'JAR temporarily unavailable' },
    502,
    {
      'Cache-Control': 'no-store',
      'Retry-After': String(retryAfterSeconds),
    },
  );
}

// ─── MacCMS 代理搜索处理 ────────────────────────────────
// 站点按 type=1(JSON) 下发并统一走 /api/<key> 代理，但上游形态并不统一：
// - 部分源只提供 XML 出口（如量子），JSON 解析会失败，需要改请求 JSON 出口；
// - 部分源根本不支持 wd 搜索，直接回“暂不支持搜索”纯文本；
// - 支持搜索的源多为逐字 LIKE 模糊匹配，会带出大量与关键词无关的条目。
// 这里在代理层统一收口：改 JSON 出口、按关键词过滤、搜索不支持时返回空结果。
const MACCMS_XML_AT = /at\/xml(?=[/?]|$)/i;

function normalizeMacCMSUpstream(api: string): string {
  return MACCMS_XML_AT.test(api) ? api.replace(MACCMS_XML_AT, 'at/json') : api;
}

/** 只保留标题命中关键词的条目；去空格并忽略大小写，避免格式差异漏掉。 */
function filterMacCMSSearchResults(
  data: Record<string, unknown>,
  keyword: string,
): Record<string, unknown> {
  const needle = keyword.replace(/\s+/g, '').toLowerCase();
  const list = Array.isArray(data.list) ? data.list as Array<Record<string, unknown>> : null;
  if (!list || !needle) return data;
  const filtered = list.filter((item) => {
    const name = typeof item?.vod_name === 'string' ? item.vod_name : '';
    return name.replace(/\s+/g, '').toLowerCase().includes(needle);
  });
  const limit = Number(data.limit) > 0 ? Number(data.limit) : 20;
  const total = filtered.length;
  return {
    ...data,
    list: filtered,
    total,
    pagecount: total > 0 ? Math.ceil(total / limit) : 0,
  };
}

function finalizeDeliveredConfig(parsed: TVBoxConfig): TVBoxConfig {
  if (Array.isArray(parsed.sites)) {
    parsed.sites = parsed.sites.map((site) => {
      if (
        (site.type === 0 || site.type === 1)
        && typeof site.api === 'string'
        && /^https?:\/\/[^?#]+\?$/i.test(site.api)
      ) {
        return { ...site, api: site.api.slice(0, -1) };
      }
      return site;
    });
  }
  const hasInheritedGlobalSpider = Array.isArray(parsed.sites)
    && parsed.sites.some((site) => site.type === 3 && !site.jar?.trim());
  if (!hasInheritedGlobalSpider) {
    delete parsed.spider;
  }
  return parsed;
}

type PinnedScopes = SourcePinScopes;
export type ConfigResponseKind = 'startup' | 'full';

export function configResponseCacheKey(
  kind: ConfigResponseKind,
  rootBaseUrl: string,
  authPrefix: string,
  lastUpdate = '',
): string {
  return `${kind}|${rootBaseUrl}|${authPrefix}|${lastUpdate}`;
}

function isPrivateOrLocalHostname(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) return true;
  if (host === '::1' || host === '0:0:0:0:0:0:0:1') return true;

  const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const octets = ipv4.slice(1).map((part) => Number(part));
    if (octets.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return true;
    const [a, b] = octets;
    return (
      a === 0 || a === 10 || a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 192 && b === 0) ||
      (a === 198 && (b === 18 || b === 19)) ||
      a >= 224
    );
  }

  if (host.includes(':')) {
    return (
      host === '::' ||
      host.startsWith('fe8') || host.startsWith('fe9') || host.startsWith('fea') || host.startsWith('feb') ||
      host.startsWith('fc') || host.startsWith('fd') || host.startsWith('ff')
    );
  }
  return false;
}

function validatePublicHttpUrl(raw: string): URL | null {
  try {
    const url = new URL(raw);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    if (!url.hostname || url.username || url.password) return null;
    if (isPrivateOrLocalHostname(url.hostname)) return null;
    return url;
  } catch {
    return null;
  }
}

async function fetchAListJson(rawUrl: string): Promise<Record<string, any>> {
  let current = validatePublicHttpUrl(rawUrl);
  if (!current) throw new Error('invalid_url');

  for (let redirects = 0; redirects <= ALIST_PROXY_MAX_REDIRECTS; redirects++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), ALIST_PROXY_TIMEOUT_MS);
    let response: Response;
    try {
      response = await fetch(current.toString(), {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: { 'User-Agent': 'TVBox-AList-Proxy/1.0' },
      });
    } finally {
      clearTimeout(timer);
    }

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location || redirects === ALIST_PROXY_MAX_REDIRECTS) throw new Error('invalid_redirect');
      current = validatePublicHttpUrl(new URL(location, current).toString());
      if (!current) throw new Error('invalid_redirect');
      continue;
    }
    if (!response.ok) throw new Error('upstream_' + response.status);

    const contentLength = Number(response.headers.get('content-length') || '0');
    if (contentLength > ALIST_PROXY_MAX_BYTES) throw new Error('too_large');
    const text = await response.text();
    if (new TextEncoder().encode(text).byteLength > ALIST_PROXY_MAX_BYTES) throw new Error('too_large');
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new Error('invalid_json');
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('invalid_json');
    return parsed as Record<string, any>;
  }
  throw new Error('too_many_redirects');
}

function macCMSKeyFromUrl(url: string, used: Set<string>): string {
  let base = autoNameFromUrl(url).toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '');
  if (!base || /^\d+$/.test(base)) base = 'maccms';
  let key = base;
  let suffix = 1;
  while (used.has(key)) {
    suffix++;
    key = `${base}-${suffix}`;
  }
  used.add(key);
  return key;
}

function normalizeImportedMacCMS(parsed: unknown): MacCMSSourceEntry[] {
  const rawItems = Array.isArray(parsed)
    ? parsed
    : (parsed && typeof parsed === 'object' && Array.isArray((parsed as { items?: unknown }).items)
      ? (parsed as { items: unknown[] }).items
      : []);
  const result: MacCMSSourceEntry[] = [];
  const usedKeys = new Set<string>();
  for (const item of rawItems) {
    if (!item || typeof item !== 'object') continue;
    const record = item as Record<string, unknown>;
    const api = typeof record.api === 'string' ? record.api.trim() : '';
    if (!api) continue;
    try {
      const parsedUrl = new URL(api);
      if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') continue;
    } catch {
      continue;
    }
    const name = typeof record.name === 'string' && record.name.trim() ? record.name.trim() : autoNameFromUrl(api);
    const key = typeof record.key === 'string' && record.key.trim() ? record.key.trim() : macCMSKeyFromUrl(api, usedKeys);
    if (usedKeys.has(key)) continue;
    usedKeys.add(key);
    const entry: MacCMSSourceEntry = { key, name, api };
    if (typeof record.disabled === 'boolean') entry.disabled = record.disabled;
    result.push(entry);
  }
  return result;
}

function normalizeImportedLives(parsed: unknown): LiveSourceEntry[] {
  const root = parsed as { lives?: unknown } | null;
  const rawLives = Array.isArray(parsed)
    ? parsed
    : root && typeof root === 'object' && Array.isArray(root.lives)
      ? root.lives
      : [];

  const result: LiveSourceEntry[] = [];
  for (const item of rawLives) {
    if (!item || typeof item !== 'object') continue;
    const record = item as Record<string, unknown>;
    const rawUrl = typeof record.url === 'string'
      ? record.url
      : typeof record.api === 'string'
        ? record.api
        : '';
    const url = rawUrl.trim();
    if (!url) continue;

    try {
      const parsedUrl = new URL(url);
      if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') continue;
    } catch {
      continue;
    }

    const entry: LiveSourceEntry = {
      name: typeof record.name === 'string' && record.name.trim()
        ? record.name.trim()
        : autoNameFromUrl(url),
      url,
    };
    if (typeof record.disabled === 'boolean') entry.disabled = record.disabled;
    if (isBlockedLiveSource(entry)) continue;
    result.push(entry);
  }
  return result;
}

function filterBlockedLiveEntries(lives: TVBoxLive[]): TVBoxLive[] {
  const result: TVBoxLive[] = [];
  for (const live of lives) {
    if (Array.isArray(live.channels)) {
      const channels = live.channels
        .map((channel) => ({
          ...channel,
          urls: channel.urls.filter((url) => !isBlockedLiveUrl(url)),
        }))
        .filter((channel) => channel.urls.length > 0);
      if (channels.length > 0) result.push({ ...live, channels });
      continue;
    }

    const url = live.url || live.api || '';
    if (!isBlockedLiveSource({ name: live.name, url })) result.push(live);
  }
  return result;
}

export function createApp(deps: AppDeps): Hono {
  const app = new Hono();

  const rawStorage = deps.storage;
  const storage = rawStorage instanceof MemoryCachedStorage
    ? rawStorage
    : new MemoryCachedStorage(rawStorage);

  const origTriggerRefresh = deps.triggerRefresh;
  const triggerRefresh = async () => origTriggerRefresh();

  const { config } = deps;

  // 同一 Worker 实例内合并直播刷新，避免并发请求重复下载同一批直播源。

  async function prefetchStorageKeys(keys: readonly string[]): Promise<void> {
    // Optional KV values may be missing or transiently unavailable; let the
    // regular loaders preserve their existing fallback semantics on retry.
    await Promise.all(keys.map((key) => storage.get(key).catch(() => null)));
  }

  async function prefetchClientContextStorage(): Promise<void> {
    await prefetchStorageKeys([
      KV_CLIENT_AUTH_DISTRIBUTION,
      KV_CREDENTIAL_DISTRIBUTION,
      KV_LIVE_MERGE_MODE,
      KV_LAST_UPDATE,
      ...(config.baseUrlMode === 'local' ? [KV_SMART_BASE_URL_ENABLED] : []),
    ]);
  }

  async function prefetchRootConfigStorage(
    liveMode: LiveOutputMode,
    includeQualityCandidates = true,
  ): Promise<void> {
    const keys = [
      KV_MERGED_CONFIG,
      KV_MERGED_CONFIG_FULL,
      KV_SEARCH_QUOTA,
      KV_BLACKLIST,
      KV_SEARCH_QUALITY_POOL,
      KV_LIVE_DISTRIBUTION,
      KV_LIVE_ATTACH_AUTH,
      KV_LIVE_PROXY_MANIFEST,
    ];
    if (includeQualityCandidates) keys.push(KV_SEARCH_QUALITY_CANDIDATES);
    if (liveMode === 'merged') {
      keys.push(
        KV_CHANNEL_MERGED_TREE,
        KV_CHANNEL_CANDIDATE_URLS,
        KV_CHANNEL_QUALITY_SNAPSHOT,
        KV_CHANNEL_SPEED_MAP,
        KV_LIVE_DISABLED,
        KV_IGNORE_AGGREGATED_LIVES,
        KV_LIVE_OUTPUT_FINGERPRINT,
        KV_LIVE_MERGED_TXT_VERSION,
        KV_LIVE_RUNTIME_TXT_VERSION,
        KV_LIVE_MERGED_TXT,
        KV_LIVE_RUNTIME_TXT,
      );
    }
    await prefetchStorageKeys(keys);
  }


  async function markOutputDirty(): Promise<void> {
    await setDirtyMarker(storage);
    // 旧运行输出与负缓存必须先失效，避免新策略/新清单被旧快速路径遮蔽。
    await storage.put(KV_LIVE_RUNTIME_EMPTY_AT, '');
    await storage.put(KV_LIVE_OUTPUT_FINGERPRINT, '');
  }

  /**
   * 统一重建下发输出。所有会改变直播质量池或下发池的管理操作
   * 都必须走这里，避免只标脏却继续返回旧指纹/TXT。
   */
  async function rebuildLiveOutputSafe(reason: string): Promise<{ ok: boolean; error?: string }> {
    try {
      await rebuildLiveOutput(storage, { reason });
      return { ok: true };
    } catch (error) {
      logger.errorFields('routes', 'live-output-rebuild-failed', {
        reason,
        message: error instanceof Error ? error.message : String(error),
      });
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  }

  // ─── 客户端鉴权与源分发上下文 ─────────────────────────
  //
  // 根链接仅在 requireAuth=false 时可用；强制鉴权后必须使用
  // /auth/<code>/...。鉴权码决定下发给该客户端的源集合，不包含任何网盘凭证。
  interface ClientAuthContext {
    distribution: ClientDistributionConfig;
    authCode?: ClientAuthCode;
    effectiveBaseUrl: string;
    rootBaseUrl: string;
    authPrefix: string;
  }

  interface ClientAuthFailure {
    status: number;
    message: string;
    code: string;
  }

  type LiveOutputMode = 'separated' | 'merged';

  interface ConfigRequestState {
    mergedConfigRaw: string | null;
    mergedConfigFullRaw: string | null;
    mergedConfig: TVBoxConfig | null;
    mergedConfigFull: TVBoxConfig | null;
    quota: SearchQuotaConfig;
    fullCandidateSites: TVBoxSite[];
    trustedKeys: Set<string>;
    blacklist: Blacklist;
    qualityPool: SearchQualitySnapshot | null;
    qualityCandidates: TVBoxSite[];
    liveDistribution: LiveDistributionConfig;
    liveMode: LiveOutputMode;
    liveAttachOverrides: Record<string, boolean>;
  }

  const AUTH_PATH_RE = /^\/auth\/([^/]+)(\/.*)?$/;

  async function resolveOrRejectClientContext(
    c: any,
    rootBaseUrl: string,
  ): Promise<{ context?: ClientAuthContext; response?: Response }> {
    const resolved = await resolveClientAuthContext(c, rootBaseUrl);
    if (resolved.failure) {
      return { response: clientAuthFailureResponse(c, resolved.failure) };
    }
    return { context: resolved.context! };
  }

  function applyAuthPrefixToProxyUrl(value: string, context: ClientAuthContext): string {
    if (!value || !context.authPrefix) return value;
    const prefix = context.authPrefix.replace(/\/+$/, '');
    const root = context.rootBaseUrl.replace(/\/+$/, '');

    try {
      const parsed = new URL(value);
      if (parsed.origin !== new URL(root).origin) return value;
      if (parsed.pathname === '/api/bg-settings') return value;
      if (/^\/auth\/[^/]+\//.test(parsed.pathname)) return value;
      if (!/^\/(?:jar\/|live(?:s)?(?:\/|$)|live\.json$|api\/|reader-proxy$)/.test(parsed.pathname)) return value;
      parsed.pathname = `${prefix}${parsed.pathname}`;
      return parsed.toString();
    } catch {
      const relativePath = value.split(/[?#]/, 1)[0];
      if (relativePath === '/api/bg-settings') return value;
      if (/^\/auth\/[^/]+\//.test(value)) return value;
      if (!/^\/(?:jar\/|live(?:s)?(?:\/|$)|live\.json$|api\/|reader-proxy$)/.test(relativePath)) return value;
      return `${prefix}${value}`;
    }
  }

  function applyAuthPrefixToConfigNode(node: any, context: ClientAuthContext, key = ''): any {
    if (typeof node === 'string') {
      const value = applyBaseUrlPlaceholder(node, context.rootBaseUrl);
      const normalizedKey = key.toLowerCase();
      if (context.authPrefix
        && (normalizedKey === 'ext' || normalizedKey === 'extend')
        && value.trim().startsWith('{')) {
        try {
          const parsed = JSON.parse(value);
          if (parsed && typeof parsed === 'object') {
            return JSON.stringify(applyAuthPrefixToConfigNode(parsed, context, normalizedKey));
          }
        } catch { /* Keep non-JSON ext untouched. */ }
      }
      if (!context.authPrefix) return value;
      const resourceKey = /^(?:api|url|jar|spider|lives?|parses?|urls?)$/.test(normalizedKey);
      if (!resourceKey) return value;
      return applyAuthPrefixToProxyUrl(value, context);
    }
    if (Array.isArray(node)) return node.map((item) => applyAuthPrefixToConfigNode(item, context, key));
    if (!node || typeof node !== 'object') return node;
    const next: Record<string, any> = {};
    for (const [childKey, childValue] of Object.entries(node)) {
      next[childKey] = applyAuthPrefixToConfigNode(childValue, context, childKey);
    }
    return next;
  }

  function applyAuthPrefixToProxyUrls(raw: string, context: ClientAuthContext): string {
    if (!raw || !context.authPrefix) return raw;
    try {
      return JSON.stringify(applyAuthPrefixToConfigNode(JSON.parse(raw), context));
    } catch {
      const prefix = context.authPrefix.replace(/\/+$/, '');
      const root = context.rootBaseUrl.replace(/\/+$/, '');
      const escapedRoot = root.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      return raw.replace(new RegExp(String.raw`(^|[?"'\s([=,:])${escapedRoot}(/jar/|/lives?(?:/[^?"'\s]*)?|/live\.json|/api/[^?"'\s]*)`, 'g'),
        (_m, lead: string, path: string) => `${lead}${root}${prefix}${path}`)
        .replace(/(["'])(\/(?:jar\/|lives?(?:\/|\b)|live\.json|api\/)[^"']*)\1/g,
          (_m, quote: string, path: string) => `${quote}${prefix}${path}${quote}`);
    }
  }

  function parseConfigObject(raw: string | null): TVBoxConfig | null {
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed as TVBoxConfig : null;
    } catch {
      return null;
    }
  }

  function configSites(config: TVBoxConfig | null): TVBoxSite[] {
    return config && Array.isArray(config.sites) ? config.sites : [];
  }

  function configSiteKeys(config: TVBoxConfig | null): Set<string> {
    const keys = new Set<string>();
    for (const site of configSites(config)) {
      if (site && typeof site.key === 'string') keys.add(site.key);
    }
    return keys;
  }

  async function loadConfigRequestState(
    includeQualityCandidates: boolean,
    preloadedLiveMode?: LiveOutputMode,
  ): Promise<ConfigRequestState> {
    const [
      mergedConfigRaw,
      mergedConfigFullRaw,
      quota,
      blacklist,
      qualityPool,
      qualityCandidates,
      liveDistribution,
      liveMode,
      liveAttachOverrides,
    ] = await Promise.all([
      storage.get(KV_MERGED_CONFIG),
      storage.get(KV_MERGED_CONFIG_FULL),
      loadSearchQuota(storage),
      loadBlacklist(storage),
      loadQualityPool(storage).catch(() => null),
      includeQualityCandidates
        ? loadQualityCandidates(storage).catch(() => [] as TVBoxSite[])
        : Promise.resolve([] as TVBoxSite[]),
      loadLiveDistribution(storage),
      preloadedLiveMode ? Promise.resolve(preloadedLiveMode) : loadLiveOutputMode(),
      loadLiveAttachOverrides(),
    ]);
    const mergedConfig = parseConfigObject(mergedConfigRaw);
    const mergedConfigFull = parseConfigObject(mergedConfigFullRaw);
    return {
      mergedConfigRaw,
      mergedConfigFullRaw,
      mergedConfig,
      mergedConfigFull,
      quota,
      fullCandidateSites: configSites(mergedConfigFull),
      trustedKeys: configSiteKeys(mergedConfig),
      blacklist,
      qualityPool,
      qualityCandidates,
      liveDistribution,
      liveMode,
      liveAttachOverrides,
    };
  }

  async function resolveClientAuthContext(
    c: import('hono').Context,
    rootBaseUrl: string,
  ): Promise<{ context?: ClientAuthContext; failure?: ClientAuthFailure }> {
    const distribution = await loadClientDistribution(storage);
    const path = c.req.path;
    const match = AUTH_PATH_RE.exec(path);

    if (!match) {
      if (distribution.requireAuth) {
        return {
          failure: {
            status: 401,
            code: 'auth_required',
            message: 'Authentication required. Use a /auth/<code>/ link or enable it in the admin console.',
          },
        };
      }
      return {
        context: {
          distribution,
          effectiveBaseUrl: rootBaseUrl.replace(/\/+$/, ''),
          rootBaseUrl: rootBaseUrl.replace(/\/+$/, ''),
          authPrefix: '',
        },
      };
    }

    const rawCode = match[1];
    let authCodeValue = rawCode;
    try {
      authCodeValue = decodeURIComponent(rawCode);
    } catch {
      return { failure: { status: 401, code: 'invalid_code', message: 'Invalid authentication code.' } };
    }
    if (!authCodeValue || authCodeValue.includes('/')) {
      return { failure: { status: 401, code: 'invalid_code', message: 'Invalid authentication code.' } };
    }
    const authCode = findClientAuthCode(distribution, authCodeValue);
    if (!authCode) {
      return {
        failure: {
          status: 403,
          code: 'forbidden',
          message: 'Invalid or disabled authentication code.',
        },
      };
    }

    const authPrefix = `/auth/${encodeURIComponent(authCode.code)}`;
    const base = rootBaseUrl.replace(/\/+$/, '');
    return {
      context: {
        distribution,
        authCode,
        effectiveBaseUrl: `${base}${authPrefix}`,
        rootBaseUrl: base,
        authPrefix,
      },
    };
  }

  function clientAuthFailureResponse(c: any, failure: ClientAuthFailure): Response {
    return c.json({ error: failure.message, code: failure.code }, failure.status);
  }

  /**
   * 按当前鉴权码裁剪站点。根链接只做基础启动裁剪，不额外按鉴权码筛选；
   * 鉴权链接在启动裁剪之后再按鉴权码的等级、类型、数量和置顶规则裁剪。
   */
  async function loadFullCandidateSites(): Promise<TVBoxSite[]> {
    try {
      const raw = await storage.get(KV_MERGED_CONFIG_FULL);
      if (!raw) return [];
      const parsed = JSON.parse(raw) as TVBoxConfig;
      return Array.isArray(parsed.sites) ? parsed.sites : [];
    } catch {
      return [];
    }
  }

  function mergeSiteObjects(primary: TVBoxSite[], fallback: TVBoxSite[]): TVBoxSite[] {
    const merged = new Map<string, TVBoxSite>();
    // Full snapshot first; the current/final config is newer and must win.
    for (const site of fallback) {
      if (site && typeof site.key === 'string') merged.set(site.key, site);
    }
    for (const site of primary) {
      if (site && typeof site.key === 'string') merged.set(site.key, site);
    }
    return [...merged.values()];
  }

  async function applySourceDistribution(
    parsed: TVBoxConfig,
    context: ClientAuthContext,
    state: ConfigRequestState,
  ): Promise<TVBoxConfig> {
    if (!Array.isArray(parsed.sites)) return parsed;
    const { quota, fullCandidateSites, trustedKeys, blacklist: sourceBlacklist, qualityPool } = state;
    const blockedKeys = new Set(quota.blockedKeys || []);
    const effectivePins = mergeSourcePins(quota, context.authCode || {});
    // 根链接置顶对所有鉴权码生效，鉴权码自己的置顶继续追加；
    // 其余鉴权策略仍独立覆盖根策略。
    const policy = context.authCode
      ? { ...context.authCode, ...effectivePins }
      : {
          sourceMode: 'all' as SourceDistributionMode,
          selectionMode: (quota.selectionMode || 'simple') as SourceSelectionMode,
          maxSites: quota.maxSites ?? -1,
          bucketLimits: quota.bucketLimits,
          selectedKeys: [] as string[],
          ...effectivePins,
        };
    const mode: SourceDistributionMode = policy.sourceMode || 'all';
    const selectionMode: SourceSelectionMode = policy.selectionMode === 'category' ? 'category' : 'simple';
    // 简单选择独立于历史分类限制，避免旧配置与总数量策略叠加。
    const effectiveBucketLimits = selectionMode === 'category' ? policy.bucketLimits : undefined;
    // The final merged config may have been truncated by an old pool policy.
    // Restore objects from the pre-quota snapshot, then let the current config
    // override duplicate keys with newer upstream fields.
    let sites = mergeSiteObjects(parsed.sites, fullCandidateSites);
    // Only the persisted final config is guaranteed to have passed the
    // blacklist. `parsed.sites` has already been merged with the full snapshot
    // by the startup builder, so trusting it would let a previously blocked
    // source slip back in. Re-check only the keys that are NOT present in the
    // stored final config, instead of hashing every served site.
    const restoredKeys = new Set(
      sites.filter((site) => !trustedKeys.has(site.key)).map((site) => site.key),
    );
    const hasFingerprintBlacklist = sourceBlacklist.sites.length > 0;
    const activeRegexRules = sourceBlacklist.regexRules.filter((rule) => rule.enabled);
    if (restoredKeys.size > 0 && (hasFingerprintBlacklist || activeRegexRules.length > 0)) {
      const blacklistedFingerprints = new Set(sourceBlacklist.sites);
      const overrideSet = new Set(sourceBlacklist.regexBlockOverrides);
      const restored = sites.filter((site) => restoredKeys.has(site.key));
      sites = sites.filter((site) => !restoredKeys.has(site.key));
      for (const site of restored) {
        if (hasFingerprintBlacklist && blacklistedFingerprints.has(await siteFingerprint(site))) continue;
        if (overrideSet.has(site.name || '')) {
          sites.push(site);
          continue;
        }
        let blockedByRegex = false;
        for (const rule of activeRegexRules) {
          try {
            const re = new RegExp(rule.pattern, 'i');
            const value = String((site as unknown as Record<string, unknown>)[rule.field] || '');
            if (re.test(value)) {
              blockedByRegex = true;
              break;
            }
          } catch {
            // Ignore malformed historical regex rules at serving time.
          }
        }
        if (!blockedByRegex) sites.push(site);
      }
    }
    // 管理端屏蔽是全局硬门禁，必须对根链接和每个鉴权码同时生效。
    // 候选快照可能恢复当前最终配置中已移除的源，因此要在恢复后再次过滤。
    if (blockedKeys.size > 0) {
      sites = sites.filter((site) => !blockedKeys.has(site.key));
    }
    const searchableKeys = new Set(
      sites.filter((site) => site.searchable === 1).map((site) => site.key),
    );

    // 根链接、鉴权码都从同一个已排序质量池开始。分类
    // and count limits are applied after this ordering, so a per-category N
    // means that category's own top N rather than whichever entries happened
    // to occur first in the merged config.
    const qualityHealth = getQualityPoolHealth(qualityPool);
    // An expired pool is historical evidence, not an authoritative ranking.
    // If no usable snapshot exists, the caller below falls back to the complete
    // deduplicated candidate set; it must not silently reintroduce a small cap.
    const effectiveQualityPool = qualityHealth.state === 'fresh' || qualityHealth.state === 'stale'
      ? qualityPool
      : null;
    const qualityEntries = new Map((effectiveQualityPool?.entries || []).map((entry) => [entry.key, entry]));
    // The persisted pool is already normalized and deterministically sorted.
    // Reuse that order so aggregation, admin previews and client distribution
    // cannot disagree because they recomputed a slightly different score.
    const qualityOrder = new Map<string, number>();
    (effectiveQualityPool?.entries || []).forEach((entry, index) => {
      if (!qualityOrder.has(entry.key)) qualityOrder.set(entry.key, index);
    });
    // 可搜索 JAR 由客户端执行，服务端无法直接验活。默认保留质量池中全部
    // untestable 候选；只有明确配置 0/N/-1 时才关闭、限制或全选该类。
    const hasUntestableLimit = effectiveBucketLimits?.quality?.untestable !== undefined;
    const maxUntestable = hasUntestableLimit
      ? effectiveBucketLimits!.quality!.untestable!
      : DEFAULT_CLIENT_FALLBACK_LIMIT;
    const allowUntestable = maxUntestable !== 0;
    const distributableKeys = distributableKeysFromPool(effectiveQualityPool, {
      includeUntestable: allowUntestable,
      maxUntestable,
      eligibleKeys: searchableKeys,
    });
    const qualityHasEntries = qualityEntries.size > 0;
    let provisionalKeys = new Set<string>();
    // During first boot (or after a failed quality run), keep the complete
    // deduplicated searchable candidate set. It is not yet quality-ranked,
    // but a full selection must not silently become a small provisional pool.
    if (!qualityHasEntries) {
      // 质量池不可用时不以“小型临时池”暗中截断全选策略；所有去重的
      // searchable 候选都保留，排序退回聚合顺序，待质量任务恢复后再排序。
      provisionalKeys = new Set(sites.filter((site) => site.searchable === 1).map((site) => site.key));
    }
    const isSearchableAllowed = (site: TVBoxSite): boolean => {
      if (site.searchable !== 1) return true;
      if (!qualityHasEntries) return true;
      return distributableKeys.has(site.key);
    };
    sites = sites.filter(isSearchableAllowed);

    if (mode === 'search') {
      sites = sites.filter((site) => site.searchable === 1);
    } else if (mode === 'selected') {
      const selectedSearchableKeys = qualityHasEntries ? distributableKeys : provisionalKeys;
      sites = sites.filter((site) => site.searchable !== 1 || selectedSearchableKeys.has(site.key));
    } else if (mode === 'custom') {
      const selectedKeys = new Set(policy.selectedKeys || []);
      sites = sites.filter((site) => selectedKeys.has(site.key));
    }

    if (qualityEntries.size > 0) {
      sites = sites.slice().sort((a, b) => {
        const aOrder = qualityOrder.get(a.key);
        const bOrder = qualityOrder.get(b.key);
        if (aOrder !== undefined || bOrder !== undefined) {
          if (aOrder === undefined) return 1;
          if (bOrder === undefined) return -1;
          if (aOrder !== bOrder) return aOrder - bOrder;
        }
        const aEntry = qualityEntries.get(a.key);
        const bEntry = qualityEntries.get(b.key);
        const aScore = aEntry ? qualityScoreForEntry(aEntry) : -1;
        const bScore = bEntry ? qualityScoreForEntry(bEntry) : -1;
        if (aScore !== bScore) return bScore - aScore;
        return a.key.localeCompare(b.key);
      });
    }

    // 所有硬门禁完成后统一按置顶顺序选择：总榜置顶优先，其次分类置顶，
    // 随后按质量池排序；简单和分类选择模式使用同一套排序。
    // 类型分桶覆盖可搜索源和不可搜索 JAR/扩展，置顶不能绕过屏蔽、
    // 质量池、sourceMode 或数量限制。
    sites = selectSiteDistribution(
      sites,
      {
        selectionMode,
        maxSites: policy.maxSites ?? -1,
        bucketLimits: effectiveBucketLimits,
        pinnedKeys: policy.pinnedKeys || [],
        categoryPinnedKeys: policy.categoryPinnedKeys || [],
        enforceTypeOnNonSearchable: true,
      },
      (site) => qualityEntries.get(site.key)?.grade || 'untestable',
    );

    const seenSiteKeys = new Set<string>();
    parsed.sites = sites.filter((site) => {
      if (seenSiteKeys.has(site.key)) return false;
      seenSiteKeys.add(site.key);
      return true;
    });
    return finalizeDeliveredConfig(parsed);
  }

  function applyClientPresentationToConfig(parsed: TVBoxConfig, context: ClientAuthContext): string {
    return JSON.stringify(applyAuthPrefixToConfigNode(parsed, context));
  }

  function applyClientPresentationToRawBody(raw: string, context: ClientAuthContext): string {
    const withBaseUrl = applyBaseUrlPlaceholder(raw, context.rootBaseUrl);
    return applyAuthPrefixToProxyUrls(withBaseUrl, context);
  }
  // ─── 本地字体（仅 Node 侧）──────────────────────────────
  if (config.platform === 'node') {
    app.route('/', createStaticAssetsRouter());
  }

  app.route('/', createLogViewerRouter(config));

  // ─── 版本信息 ──────────────────────────────────────────
  app.get('/version', (c) => {
    const { APP_VERSION, APP_COMMIT } = require('./core/version');
    return c.json({ version: APP_VERSION, commit: APP_COMMIT });
  });

  // ─── 占位符替换辅助 ────────────────────────────────────
  async function resolveBaseUrl(c: import('hono').Context): Promise<string | Response> {
    if (config.baseUrlMode === 'request') {
      return getRequestBaseUrl(c, config);
    }
    const smartEnabled = (await storage.get(KV_SMART_BASE_URL_ENABLED)) === 'true';
    const dmzEnabled = process.env.DMZ === '0';
    const fallback = (config.localBaseUrl || '').replace(/\/$/, '');

    if (smartEnabled) {
      const baseUrl = getRequestBaseUrl(c, config, fallback);
      if (!assertHostAllowed(baseUrl, fallback, dmzEnabled)) {
        logger.security('host-blocked', { host: baseUrl, fallback });
        return c.json({ error: 'Non-LAN access denied. Set DMZ=0 to allow.' }, 403);
      }
      return baseUrl;
    }
    return fallback;
  }

  /**
   * 直播输出模式是严格二选一的唯一事实来源：
   * - separated：按源分组，CF 下发给多个 /live/<key> 入口；
   * - merged：同名频道去重合并，主配置只允许一个 /live 入口。
   *
   * 任何配置请求都不得同时返回两种形态，避免客户端重复加载直播。
   */
  async function loadLiveOutputMode(): Promise<LiveOutputMode> {
    return (await storage.get(KV_LIVE_MERGE_MODE)) === 'merged' ? 'merged' : 'separated';
  }

  /**
   * 从已验证的直播代理清单构建 FongMi 分离入口。
   * CF 与 Node/Render 共用同一质量池与分类策略；调用方可传入
   * 当前请求的真实根地址，未传时保存占位符，响应阶段再按请求展开。
   */
  async function getSeparatedLives(
    baseUrlOverride?: string,
    preloadedDistribution?: LiveDistributionConfig,
  ): Promise<TVBoxLive[]> {
    const [distribution, allEntries] = await Promise.all([
      preloadedDistribution ? Promise.resolve(preloadedDistribution) : loadLiveDistribution(storage),
      listAllLiveProxyEntries(storage),
    ]);
    const entries = selectLiveDistribution(
      allEntries.filter(isLiveProxyEntryDistributable),
      toLiveDistributionPolicy(distribution),
    );
    const baseUrl = (
      baseUrlOverride
      || BASE_URL_PLACEHOLDER
    ).replace(/\/$/, '');
    return entries.map((entry) => ({
      name: entry.name || '直播源',
      type: 0,
      url: `${baseUrl}/live/${entry.key}`,
    }));
  }

  /**
   * 判断某一次主配置请求是否应附带直播源。
   * 独立 /live、/lives 链接不受该开关影响，始终按同一质量池与策略输出。
   */
  async function loadLiveAttachOverrides(): Promise<Record<string, boolean>> {
    try {
      const raw = await storage.get(KV_LIVE_ATTACH_AUTH);
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
      const overrides: Record<string, boolean> = {};
      for (const [key, value] of Object.entries(parsed)) {
        if (typeof value === 'boolean') overrides[key] = value;
      }
      return overrides;
    } catch {
      return {};
    }
  }

  async function shouldAttachLives(
    distribution: LiveDistributionConfig,
    authCode?: ClientAuthCode,
    preloadedOverrides?: Record<string, boolean>,
  ): Promise<boolean> {
    if (!authCode) return distribution.attachToRoot;
    // 鉴权码自身的显式选择优先于历史兼容覆盖值；旧覆盖值只用于迁移前
    // 已经保存过、但尚未写入 attachLives 的鉴权码。
    if (authCode.attachLives !== undefined) return authCode.attachLives;
    const overrides = preloadedOverrides ?? await loadLiveAttachOverrides();
    if (Object.prototype.hasOwnProperty.call(overrides, authCode.code)) {
      return overrides[authCode.code];
    }
    return distribution.attachToAuth;
  }

  function isSeparatedLivePointer(url: string): boolean {
    return /^\/lives?\/[^/?#]+/.test(url);
  }

  function replaceMainConfigLives(parsed: TVBoxConfig, lives: TVBoxLive[]): void {
    // 清除所有旧模式守卫，确保同一份配置不会同时携带合并 /live 与
    // 分离 /live/<key>。这里只替换主配置的 lives 字段，独立直播链接不受影响。
    parsed.lives = lives;
  }

  /**
   * 合并模式是否已有可安全下发的输出。这里只做只读就绪检查，
   * 不在配置请求路径触发回源或重建，避免应用端启动被阻塞。
   */
  async function hasUsableMergedLiveOutput(
    distribution: LiveDistributionConfig,
    preloadedMode?: LiveOutputMode,
  ): Promise<boolean> {
    const liveMergeMode = preloadedMode
      ?? ((await storage.get(KV_LIVE_MERGE_MODE)) === 'merged' ? 'merged' : 'separated');
    if (liveMergeMode !== 'merged') return false;
    const [expectedFingerprint, cacheFingerprint, prebuiltVersion, runtimeVersion] = await Promise.all([
      computeLiveOutputFingerprint(storage, toLiveDistributionPolicy(distribution)),
      storage.get(KV_LIVE_OUTPUT_FINGERPRINT),
      storage.get(KV_LIVE_MERGED_TXT_VERSION),
      storage.get(KV_LIVE_RUNTIME_TXT_VERSION),
    ]);
    const expectedVersion = `${liveMergeMode}:${expectedFingerprint}`;
    const freshCache = cacheFingerprint === expectedFingerprint
      && prebuiltVersion === expectedVersion
      && runtimeVersion === expectedVersion;
    if (!freshCache) return false;
    const prebuiltTxt = await storage.get(KV_LIVE_MERGED_TXT);
    if (prebuiltTxt && prebuiltTxt.trim()
      && prebuiltTxt !== KV_LIVE_MERGED_TXT_FALLBACK
      && prebuiltTxt.includes('#genre#')
      && !containsBlockedLiveUrl(prebuiltTxt)) {
      return true;
    }
    const runtimeTxt = await storage.get(KV_LIVE_RUNTIME_TXT);
    return Boolean(runtimeTxt && runtimeTxt.trim()
      && runtimeTxt.includes('#genre#')
      && !containsBlockedLiveUrl(runtimeTxt));
  }

  /**
   * 依当前模式生成主配置应携带的直播入口。
   * CF separated 输出多个 /live/<key>；merged 与 Node/Render 都只输出一个 /live。
   */
  async function resolveModeAwareLives(
    parsed: TVBoxConfig,
    options?: { distribution?: LiveDistributionConfig; mode?: LiveOutputMode },
  ): Promise<TVBoxLive[]> {
    const mode = options?.mode ?? await loadLiveOutputMode();
    const baseUrl = BASE_URL_PLACEHOLDER;

    if (mode === 'separated') {
      return getSeparatedLives(baseUrl, options?.distribution);
    }

    // 合并模式只有输出已经通过当前策略指纹校验时才下发聚合入口；
    // 否则宁可暂不附带，也不能让 App 解析空文本或旧模式产物。
    const distribution = options?.distribution ?? await loadLiveDistribution(storage);
    if (!(await hasUsableMergedLiveOutput(distribution, mode))) return [];

    // 合并模式只允许一个聚合入口。保留旧入口的请求参数，但只保留一个。
    const existing = Array.isArray(parsed.lives) ? parsed.lives : [];
    const aggregate = existing.find((live) => {
      const url = (live.url || live.api || '').trim();
      if (!url) return false;
      try {
        return !isSeparatedLivePointer(new URL(url, 'https://local.invalid').pathname);
      } catch {
        return false;
      }
    });
    const url = aggregate
      ? (aggregate.url || aggregate.api || `${baseUrl}/live`)
      : `${baseUrl}/live`;
    return [{
      ...(aggregate || { name: '直播(聚合)', type: 0 }),
      url,
    } as TVBoxLive];
  }

  /**
   * 所有主配置出口的统一直播模式应用函数：
   * 1) 未勾选附带直播时严格清空 lives；
   * 2) separated/merged 互斥，绝不返回另一种模式的入口。
   */
  async function applyLiveOutputMode(
    parsed: TVBoxConfig,
    options: {
      attachLives: boolean;
      distribution?: LiveDistributionConfig;
      mode?: LiveOutputMode;
    },
  ): Promise<TVBoxConfig> {
    if (!options.attachLives) {
      replaceMainConfigLives(parsed, []);
      return parsed;
    }
    const [distribution, mode] = await Promise.all([
      options.distribution ? Promise.resolve(options.distribution) : loadLiveDistribution(storage),
      options.mode ? Promise.resolve(options.mode) : loadLiveOutputMode(),
    ]);
    replaceMainConfigLives(parsed, await resolveModeAwareLives(parsed, { distribution, mode }));
    return parsed;
  }
  /**
   * 客户端启动配置裁剪。完整聚合结果始终保存在 KV_MERGED_CONFIG，
   * 输入必须已经过 applySourceDistribution，避免全量快照在裁剪后重新补回。
   *
   * 轻量模式：
   * - 非远程 type3 的可搜索源只保留质量顺序前 maxStartupQuickSearch 个，
   *   其余从根配置移除；原始 quickSearch=0 的普通可搜索源也不下发；
   * - 置顶源始终保留；
   * - 依赖远程 JAR/扩展的 type3 源默认不下发，置顶源除外，
   *   预算内优先保留 jarProbeResult=ok 的源；
   * - 不依赖远程扩展的本地功能性 type3 源保留；
   * - 不可搜索且依赖远程扩展的 type3 源移除；
   * - 完整源集合仍通过 /config-full.json 提供。
   */
  async function buildStartupConfig(
    parsed: TVBoxConfig,
    authCode: ClientAuthCode | undefined,
    state: ConfigRequestState,
  ): Promise<TVBoxConfig> {
    const quota = state.quota;
    const currentSites = Array.isArray(parsed.sites) ? parsed.sites : [];
    const candidateSites = state.qualityCandidates;
    const fullCandidateSites = state.fullCandidateSites;
    const qualityPool = state.qualityPool;
    // Restore the original quickSearch marker from the quality snapshots;
    // maxQuickSearch may have zeroed it in the current merged config. Only
    // sites that already survived distribution are restored here.
    const originalQuickSearch = new Map<string, number | undefined>();
    for (const site of [...candidateSites, ...fullCandidateSites]) {
      if (site && typeof site.key === 'string' && !originalQuickSearch.has(site.key)) {
        originalQuickSearch.set(site.key, site.quickSearch);
      }
    }
    const sitesWithOriginalQuickSearch = currentSites.map((site) => {
      if (!originalQuickSearch.has(site.key)) return site;
      return { ...site, quickSearch: originalQuickSearch.get(site.key) };
    });

    const leanStartup = quota.startupMode !== 'full' && quota.leanStartup !== false;
    const startupQuickLimit = quota.maxStartupQuickSearch ?? 0;
    const pins = mergeSourcePins(quota, authCode || {});
    const pinnedKeys = new Set([...pins.pinnedKeys, ...pins.categoryPinnedKeys]);
    // type=3 的远程插件（含自有远程 JAR、继承全局远程 spider、相对 /jar/
    // 路径与远程 JS API）会在客户端启动阶段触发下载/初始化；本地内联
    // ext 或自有非远程 JAR 的功能插件不在此列。
    const isRemotePluginUrl = (value: string): boolean => {
      if (!value) return false;
      const url = parseSpiderString(value).url;
      return /^https?:\/\//i.test(url) || /\/jar\/[^/?#;]+/i.test(url);
    };
    const isRemoteJsApi = (value: string): boolean => {
      if (!value) return false;
      return /^https?:\/\//i.test(parseSpiderString(value).url);
    };
    const globalSpider = typeof parsed.spider === 'string' ? parsed.spider.trim() : '';
    const globalSpiderRemote = isRemotePluginUrl(globalSpider);
    const isRemoteType3Plugin = (site: TVBoxSite): boolean => {
      if (site.type !== 3) return false;
      const jar = typeof site.jar === 'string' ? site.jar.trim() : '';
      const ext = typeof site.ext === 'string' ? site.ext.trim() : '';
      const api = typeof site.api === 'string' ? site.api.trim() : '';
      return isRemotePluginUrl(jar)
        || isRemoteJsApi(ext)
        || isRemoteJsApi(api)
        || (!jar && globalSpiderRemote);
    };

    let startupSites = sitesWithOriginalQuickSearch;
    if (!leanStartup) {
      let keptQuick = 0;
      startupSites = sitesWithOriginalQuickSearch.map((site) => {
        if (site.searchable !== 1 || site.quickSearch === 0) return site;
        if (startupQuickLimit > 0 && keptQuick >= startupQuickLimit) {
          return { ...site, quickSearch: 0 };
        }
        keptQuick++;
        return site;
      });
    } else {
      const jarProbeOkKeys = new Set<string>();
      const serverVerifiedKeys = new Set<string>();
      const startupQualityOrder = new Map<string, number>();
      for (const [index, entry] of (qualityPool?.entries || []).entries()) {
        if (entry.jarProbeResult === 'ok') jarProbeOkKeys.add(entry.key);
        if (isServerVerifiedGrade(entry.grade)) serverVerifiedKeys.add(entry.key);
        if (!startupQualityOrder.has(entry.key)) startupQualityOrder.set(entry.key, index);
      }
      // Only the default root entry tightens its startup quality bar. Explicit
      // auth policies and full config snapshots keep timeout/transient fallbacks,
      // and an unavailable/expired pool keeps the old unfiltered behavior so a
      // first boot cannot serve an empty config.
      const qualityHealth = getQualityPoolHealth(qualityPool);
      const rootStrictHealthy = !authCode
        && (qualityHealth.state === 'fresh' || qualityHealth.state === 'stale')
        && startupQualityOrder.size > 0;
      // Category selection may have regrouped sites by source type. Restore the
      // global quality-pool order before spending the startup budget.
      const byStartupQuality = (sites: TVBoxSite[]): TVBoxSite[] => {
        if (startupQualityOrder.size === 0) return sites;
        return sites.slice().sort((a, b) => {
          const aOrder = startupQualityOrder.get(a.key);
          const bOrder = startupQualityOrder.get(b.key);
          if (aOrder === undefined && bOrder === undefined) return 0;
          if (aOrder === undefined) return 1;
          if (bOrder === undefined) return -1;
          return aOrder - bOrder;
        });
      };
      const ordinaryQuickCandidates = byStartupQuality(
        sitesWithOriginalQuickSearch.filter((site) => (
          site.searchable === 1
          && site.quickSearch !== 0
          && !pinnedKeys.has(site.key)
          && !(site.type === 3 && isRemoteType3Plugin(site))
          && (!rootStrictHealthy || serverVerifiedKeys.has(site.key))
        )),
      );
      const allowedOrdinaryQuickKeys = new Set(
        (startupQuickLimit > 0
          ? ordinaryQuickCandidates.slice(0, startupQuickLimit)
          : ordinaryQuickCandidates
        ).map((site) => site.key),
      );
      // 可搜索、原本参与快速搜索且依赖远程扩展的 type3 源，按“预检通过优先，
      // 其余保持质量池顺序”竞争独立启动预算；置顶源不占预算且始终保留。
      const remoteType3Candidates = byStartupQuality(
        sitesWithOriginalQuickSearch.filter((site) => (
          site.type === 3
          && site.searchable === 1
          && site.quickSearch !== 0
          && isRemoteType3Plugin(site)
          && !pinnedKeys.has(site.key)
        )),
      );
      const rankedRemoteType3 = [
        ...remoteType3Candidates.filter((site) => jarProbeOkKeys.has(site.key)),
        ...remoteType3Candidates.filter((site) => !jarProbeOkKeys.has(site.key)),
      ];
      const allowedRemoteType3Keys = new Set(
        rankedRemoteType3
          .slice(0, Math.max(0, DEFAULT_STARTUP_REMOTE_TYPE3_LIMIT))
          .map((site) => site.key),
      );
      startupSites = sitesWithOriginalQuickSearch.filter((site) => {
        if (pinnedKeys.has(site.key)) return true;
        if (site.type === 3 && isRemoteType3Plugin(site)) {
          if (site.searchable !== 1 || site.quickSearch === 0) return false;
          return allowedRemoteType3Keys.has(site.key);
        }
        if (site.searchable === 1) {
          if (site.quickSearch === 0) return false;
          return allowedOrdinaryQuickKeys.has(site.key);
        }
        return true;
      });
      if (rootStrictHealthy && startupSites.length === 0) {
        const manualFallbackKeys = new Set((qualityPool?.entries || [])
          .filter((entry) => isServerVerifiedGrade(entry.grade) || entry.grade === 'transient' || entry.grade === 'timeout')
          .map((entry) => entry.key));
        // A platform-wide probe failure must not erase the root config. Keep
        // only a few ordinary fallbacks and avoid automatic quick searches.
        startupSites = byStartupQuality(sitesWithOriginalQuickSearch.filter((site) => (
          (site.type === 0 || site.type === 1)
          && site.searchable === 1
          && manualFallbackKeys.has(site.key)
        ))).slice(0, 3).map((site) => ({ ...site, quickSearch: 0 }));
      }
    }

    parsed.sites = startupSites;
    console.log('[startup] mode=' + (leanStartup ? 'lean' : 'full')
      + ' sites-kept=' + parsed.sites.length
      + ' quick-kept=' + parsed.sites.filter((site) => site.searchable === 1 && site.quickSearch !== 0).length
      + ' type3-kept=' + parsed.sites.filter((site) => site.type === 3).length);

    // 主配置是否附带直播由直播管理页统一控制；不再隐式截断为固定条数。
    // 关闭附带后，/live、/lives 与 /live.json 仍作为独立受鉴权链接可用。
    const liveDistribution = state.liveDistribution;
    const liveMode = state.liveMode;
    if (!(await shouldAttachLives(liveDistribution, authCode, state.liveAttachOverrides))) {
      replaceMainConfigLives(parsed, []);
    } else {
      replaceMainConfigLives(parsed, await resolveModeAwareLives(parsed, { distribution: liveDistribution, mode: liveMode }));
    }

    const parses = Array.isArray(parsed.parses) ? parsed.parses : [];
    const maxParses = quota.maxParses ?? 0;
    parsed.parses = maxParses > 0 ? parses.slice(0, maxParses) : parses;

    return finalizeDeliveredConfig(parsed);
  }
  // 完整配置保留非搜索扩展等功能性内容，但搜索源仍必须经过统一质量
  // 分发边界；applySourceDistribution 会排除不在质量池中的 searchable
  // 源，untestable 默认保留、只有鉴权/根策略显式设为 0 时才排除。
  function filterExcludedQualitySites(
    parsed: TVBoxConfig,
    state: ConfigRequestState,
  ): TVBoxConfig {
    const quota = state.quota;
    const blocked = new Set<string>(
      (quota.blockedKeys || []).filter((key): key is string => typeof key === 'string')
    );
    const qualityExcluded = new Set<string>();
    const pool = state.qualityPool;
    if (pool) {
      const health = getQualityPoolHealth(pool);
      // An expired snapshot is no longer authoritative. Do not apply its
      // exclusions before the complete provisional distribution has a chance
      // to select the current deduplicated fallback set.
      if (health.state === 'fresh' || health.state === 'stale') {
        for (const key of excludedQualityKeys(pool)) qualityExcluded.add(key);
      }
    }
    // 显式屏蔽仍然生效，质量池缺失不应导致屏蔽失效。

    if (blocked.size === 0 && qualityExcluded.size === 0) return parsed;
    if (!Array.isArray(parsed.sites)) return parsed;
    parsed.sites = parsed.sites.filter((site) => {
      if (blocked.has(site.key)) return false;
      // A non-searchable JAR/plugin is a functional extension, not a search
      // candidate. Keep it in /config-full.json even when its quality pool
      // entry is untestable or stale; searchable entries are still removed.
      return site.searchable !== 1 || !qualityExcluded.has(site.key);
    });
    return parsed;
  }

  const CONFIG_RESPONSE_CACHE_CONTROL = 'public, max-age=30, stale-while-revalidate=60';

  async function configEtag(body: string): Promise<string> {
    const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(body));
    const hex = Array.from(new Uint8Array(hash).subarray(0, 16))
      .map((byte) => byte.toString(16).padStart(2, '0'))
      .join('');
    return `"${hex}"`;
  }

  function ifNoneMatchMatches(header: string | undefined, etag: string): boolean {
    if (!header) return false;
    return header.split(',').some((raw) => {
      const token = raw.trim();
      if (token === '*') return true;
      return (token.startsWith('W/') ? token.slice(2) : token) === etag;
    });
  }

  async function configBody(
    body: string,
    headers: Record<string, string>,
    ifNoneMatch?: string,
    cachedEtag?: string,
  ): Promise<Response> {
    // 不手工压缩：Cloudflare 边缘可能在客户端未请求 gzip 时剥离
    // Content-Encoding，却保留压缩字节，导致 TVBox/影视仓 JSON 解析失败。
    // 始终保持原始 JSON，由平台按 Accept-Encoding 正常协商压缩。
    const etag = cachedEtag ?? await configEtag(body);
    const responseHeaders: Record<string, string> = {
      ...headers,
      ETag: etag,
      Vary: 'Accept-Encoding',
    };
    if (ifNoneMatchMatches(ifNoneMatch, etag)) {
      return new Response(null, { status: 304, headers: responseHeaders });
    }
    responseHeaders['Content-Length'] = String(new TextEncoder().encode(body).byteLength);
    return new Response(body, {
      status: 200,
      headers: responseHeaders,
    });
  }

  function scheduleBackgroundTask(c: any, task: Promise<unknown>): void {
    let hasContext = false;
    try {
      if (c.executionCtx) hasContext = true;
    } catch {
      // Hono throws when executionCtx is accessed outside the Worker runtime.
    }
    if (hasContext) c.executionCtx.waitUntil(task);
    else void task;
  }

  async function buildStartupConfigPayload(
    ctx: ClientAuthContext,
  ): Promise<RevalidatedConfigResponse | null> {
    const liveMode = await loadLiveOutputMode();
    await prefetchRootConfigStorage(liveMode, true);
    const state = await loadConfigRequestState(true, liveMode);
    if (!state.mergedConfigRaw) return null;

    let body: string;
    if (!state.mergedConfig) {
      body = applyClientPresentationToRawBody(state.mergedConfigRaw, ctx);
    } else {
      const distributed = await applySourceDistribution(state.mergedConfig, ctx, state);
      const startup = await buildStartupConfig(distributed, ctx.authCode, state);
      body = applyClientPresentationToConfig(startup, ctx);
    }
    return { body, etag: await configEtag(body) };
  }

  function fullConfigStageError(stage: string, error: unknown): Error {
    const message = error instanceof Error ? error.message : String(error);
    const wrapped = new Error(message) as Error & { configStage?: string };
    wrapped.configStage = stage;
    return wrapped;
  }

  function fullConfigErrorStage(error: unknown, fallback: string): string {
    const stage = error && typeof error === 'object'
      ? (error as { configStage?: unknown }).configStage
      : undefined;
    return typeof stage === 'string' && stage ? stage : fallback;
  }

  async function buildFullConfigPayload(
    ctx: ClientAuthContext,
  ): Promise<RevalidatedConfigResponse | null> {
    let stage = 'prefetch-full-config';
    try {
      const liveMode = await loadLiveOutputMode();
      await prefetchRootConfigStorage(liveMode, false);

      stage = 'load-full-config';
      const state = await loadConfigRequestState(false, liveMode);
      // 客户端入口必须读取黑名单过滤后的最终配置。KV_MERGED_CONFIG_FULL
      // 供管理端显示屏蔽源，包含不在最终来源边界内的站点，不能优先返回。
      const raw = state.mergedConfigRaw || state.mergedConfigFullRaw;
      if (!raw) return null;
      const parsed = state.mergedConfigRaw ? state.mergedConfig : state.mergedConfigFull;
      let body: string;
      if (!parsed) {
        body = applyClientPresentationToRawBody(raw, ctx);
      } else {
        stage = 'quality-filter';
        let next = filterExcludedQualitySites(parsed, state);
        stage = 'live-output-mode';
        next = await applyLiveOutputMode(next, {
          attachLives: await shouldAttachLives(
            state.liveDistribution,
            ctx.authCode,
            state.liveAttachOverrides,
          ),
          distribution: state.liveDistribution,
          mode: state.liveMode,
        });
        stage = 'source-distribution';
        next = await applySourceDistribution(next, ctx, state);
        stage = 'serialize-response';
        body = applyClientPresentationToConfig(next, ctx);
      }
      return { body, etag: await configEtag(body) };
    } catch (error: unknown) {
      throw fullConfigStageError(stage, error);
    }
  }

  async function configRevision(): Promise<string> {
    try {
      return (await storage.get(KV_LAST_UPDATE)) || '';
    } catch {
      return '';
    }
  }

  // ─── 主配置 ────────────────────────────────────────────
  async function respondStartupConfig(c: any, filename?: string): Promise<Response> {
    await prefetchClientContextStorage();
    const baseUrl = await resolveBaseUrl(c);
    if (baseUrl instanceof Response) return baseUrl;

    // Authenticate before any KV read, repair, or startup build work.
    const resolved = await resolveClientAuthContext(c, baseUrl);
    if (resolved.failure) {
      return c.json({ error: resolved.failure.message, code: resolved.failure.code }, resolved.failure.status as any);
    }
    const ctx = resolved.context!;

    const headers: Record<string, string> = {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': CONFIG_RESPONSE_CACHE_CONTROL,
      'Access-Control-Allow-Origin': '*',
    };
    if (filename) headers['Content-Disposition'] = `attachment; filename="${filename}"`;

    const cacheKey = configResponseCacheKey(
      'startup',
      ctx.rootBaseUrl,
      ctx.authPrefix,
      await configRevision(),
    );
    const cachedResponse = storage.getCachedResponse(cacheKey);
    if (cachedResponse !== null) {
      if (cachedResponse.stale) {
        const refreshTask = storage.revalidateCachedResponse(
          cacheKey,
          () => buildStartupConfigPayload(ctx),
          (error) => logger.warnFields('routes', 'startup-config-background-refresh-failed', {
            message: error instanceof Error ? error.message : String(error),
          }),
        );
        scheduleBackgroundTask(c, refreshTask);
      }
      return configBody(
        cachedResponse.body,
        headers,
        c.req.header('If-None-Match'),
        cachedResponse.etag,
      );
    }

    const payload = await buildStartupConfigPayload(ctx);
    if (!payload) {
      return c.json(
        {
          error: filename
            ? 'No config available yet.'
            : 'No config available yet. Add sources in /admin and trigger a refresh.',
        },
        503,
      );
    }

    storage.putCachedResponse(cacheKey, payload.body, payload.etag);
    return configBody(payload.body, headers, c.req.header('If-None-Match'), payload.etag);
  }
  const handleRootConfig = (c: any) => respondStartupConfig(c);
  app.get('/', handleRootConfig);
  app.get('/auth/:code', handleRootConfig);
  app.get('/auth/:code/', handleRootConfig);

  // ─── 纯直播配置 ────────────────────────────────────────
  const handleLive = async (c: any) => {
    const baseUrl = await resolveBaseUrl(c);
    if (baseUrl instanceof Response) return baseUrl;
    const authResolved = await resolveOrRejectClientContext(c, baseUrl);
    if (authResolved.response) return authResolved.response;
    const authContext = authResolved.context!;
    const renderLiveText = (text: string): string => applyAuthPrefixToProxyUrls(
      applyBaseUrlPlaceholder(text, authContext.rootBaseUrl),
      authContext,
    );
    const [liveDisabledRaw, liveDistribution, liveMergeModeRaw] = await Promise.all([
      storage.get(KV_LIVE_DISABLED),
      loadLiveDistribution(storage),
      storage.get(KV_LIVE_MERGE_MODE),
    ]);
    if (liveDisabledRaw === 'true') {
      return c.body('', 200, {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-store',
        'Access-Control-Allow-Origin': '*',
        'X-Live-Source-State': 'disabled',
      });
    }

    const liveMergeMode: LiveOutputMode = liveMergeModeRaw === 'merged' ? 'merged' : 'separated';

    // 客户端请求只读取聚合阶段/运行时重建好的缓存，绝不在请求路径回源。
    // 缓存必须与当前模式、策略和源清单指纹一致；旧 runtime 文本可能是
    // merged 时代产物，模式或策略已切换后继续返回会把错误线路下发给 App。
    const [expectedFingerprint, cacheFingerprint, prebuiltVersion, runtimeVersion] = await Promise.all([
      computeLiveOutputFingerprint(storage, toLiveDistributionPolicy(liveDistribution)),
      storage.get(KV_LIVE_OUTPUT_FINGERPRINT),
      storage.get(KV_LIVE_MERGED_TXT_VERSION),
      storage.get(KV_LIVE_RUNTIME_TXT_VERSION),
    ]);
    const expectedVersion = `${liveMergeMode}:${expectedFingerprint}`;
    const freshCache = cacheFingerprint === expectedFingerprint
      && prebuiltVersion === expectedVersion
      && runtimeVersion === expectedVersion;
    if (freshCache) {
      const prebuiltTxt = await storage.get(KV_LIVE_MERGED_TXT);
      const hasUsablePrebuiltTxt = Boolean(prebuiltTxt && prebuiltTxt.trim()
        && prebuiltTxt !== KV_LIVE_MERGED_TXT_FALLBACK
        && prebuiltTxt.includes('#genre#'))
        && !containsBlockedLiveUrl(prebuiltTxt!);
      if (hasUsablePrebuiltTxt && prebuiltTxt) {
        return c.body(renderLiveText(prebuiltTxt), 200, {
          'Content-Type': 'text/plain; charset=utf-8',
          'Cache-Control': 'no-store',
          'Access-Control-Allow-Origin': '*',
          'X-Live-Source-State': 'ready',
        });
      }

      const runtimeTxt = await storage.get(KV_LIVE_RUNTIME_TXT);
      const hasUsableRuntimeTxt = Boolean(runtimeTxt && runtimeTxt.trim() && runtimeTxt.includes('#genre#'))
        && !containsBlockedLiveUrl(runtimeTxt!);
      if (hasUsableRuntimeTxt && runtimeTxt) {
        return c.body(renderLiveText(runtimeTxt), 200, {
          'Content-Type': 'text/plain; charset=utf-8',
          'Cache-Control': 'no-store',
          'Access-Control-Allow-Origin': '*',
          'X-Live-Source-State': 'runtime-cache',
        });
      }
    }

    // 支持的运行时不阻塞客户端下载：旧缓存已失效时先返回空文本，再由
    // waitUntil 或 Node 后台任务去重重建，避免冷请求等待全量直播源。
    if (deps.triggerLiveRebuild) {
      const rebuildTask = Promise.resolve()
        .then(() => deps.triggerLiveRebuild!('live-request-recovery'))
        .catch((error: unknown) => {
          console.warn('[live] Background rebuild failed:', error instanceof Error ? error.message : String(error));
        });
      try {
        c.executionCtx.waitUntil(rebuildTask);
      } catch {
        void rebuildTask;
      }
      return c.body('', 200, {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-store',
        'Access-Control-Allow-Origin': '*',
        'X-Live-Source-State': 'rebuilding',
      });
    }

    // 缓存缺失或指纹不一致时必须走统一重建器。它会同时刷新 runtime tree、
    // merged/runtime TXT、版本号和指纹；只补版本号而不写 TXT 会让下一次请求
    // 把旧的超额缓存误判为最新。
    try {
      const rebuilt = await rebuildLiveOutputSafe('live-request-recovery');
      if (!rebuilt.ok) {
        throw new Error(rebuilt.error || 'unknown live output rebuild error');
      }
      const unifiedTxt = await storage.get(KV_LIVE_MERGED_TXT);
      if (unifiedTxt && unifiedTxt.trim() && unifiedTxt.includes('#genre#')) {
        return c.body(renderLiveText(unifiedTxt), 200, {
          'Content-Type': 'text/plain; charset=utf-8',
          'Cache-Control': 'no-store',
          'Access-Control-Allow-Origin': '*',
          'X-Live-Source-Filtered': '1',
          'X-Live-Source-State': 'rebuilt',
        });
      }
    } catch (error: unknown) {
      console.warn('[live] Cache rebuild failed:', error instanceof Error ? error.message : String(error));
    }

    return c.body('', 200, {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store',
      'Access-Control-Allow-Origin': '*',
      'X-Live-Source-State': 'unavailable',
    });
  };
  app.get('/live', handleLive);
  app.get('/lives', handleLive);
  app.get('/live-config', handleLive);
  app.get('/auth/:code/live', handleLive);
  app.get('/auth/:code/lives', handleLive);
  app.get('/auth/:code/live-config', handleLive);

  // ─── .json 下载别名 ────────────────────────────────────
  const handleIndexConfig = (c: any) => respondStartupConfig(c, 'tvbox-config.json');
  app.get('/index.json', handleIndexConfig);
  app.get('/auth/:code/index.json', handleIndexConfig);

  // 完整配置入口：不受轻量启动模式影响，始终返回功能完整但质量受控的
  // 聚合结果。它不会把质量池之外的 searchable 源重新带回客户端。
  const handleFullConfig = async (c: any) => {
    let stage = 'base-url';
    try {
      await prefetchClientContextStorage();
      const baseUrl = await resolveBaseUrl(c);
      if (baseUrl instanceof Response) return baseUrl;

      // Authenticate before any KV read, repair, or quality filtering work.
      stage = 'auth';
      const resolved = await resolveClientAuthContext(c, baseUrl);
      if (resolved.failure) {
        return c.json({ error: resolved.failure.message, code: resolved.failure.code }, resolved.failure.status as any);
      }
      const ctx = resolved.context!;

      const headers: Record<string, string> = {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': CONFIG_RESPONSE_CACHE_CONTROL,
        'Access-Control-Allow-Origin': '*',
        'Content-Disposition': 'attachment; filename="tvbox-config-full.json"',
      };
      const cacheKey = configResponseCacheKey(
        'full',
        ctx.rootBaseUrl,
        ctx.authPrefix,
        await configRevision(),
      );
      const cachedResponse = storage.getCachedResponse(cacheKey);
      if (cachedResponse !== null) {
        if (cachedResponse.stale) {
          const refreshTask = storage.revalidateCachedResponse(
            cacheKey,
            () => buildFullConfigPayload(ctx),
            (error) => logger.errorFields('routes', 'full-config-background-refresh-failed', {
              stage: fullConfigErrorStage(error, 'background-refresh'),
              message: error instanceof Error ? error.message : String(error),
            }),
          );
          scheduleBackgroundTask(c, refreshTask);
        }
        return configBody(
          cachedResponse.body,
          headers,
          c.req.header('If-None-Match'),
          cachedResponse.etag,
        );
      }

      stage = 'build-full-config';
      const payload = await buildFullConfigPayload(ctx);
      if (!payload) {
        return c.json({ error: 'No config available yet.' }, 503);
      }
      storage.putCachedResponse(cacheKey, payload.body, payload.etag);
      return configBody(payload.body, headers, c.req.header('If-None-Match'), payload.etag);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      logger.errorFields('routes', 'config-full-failed', {
        stage: fullConfigErrorStage(error, stage),
        message,
      });
      return c.json({ error: 'Full config processing failed.', code: 'config_full_failed' }, 500);
    }
  };
  app.get('/config-full.json', handleFullConfig);
  app.get('/auth/:code/config-full.json', handleFullConfig);
  const handleLiveJson = async (c: any) => {
    const baseUrl = await resolveBaseUrl(c);
    if (baseUrl instanceof Response) return baseUrl;
    const authResolved = await resolveOrRejectClientContext(c, baseUrl);
    if (authResolved.response) return authResolved.response;
    const authContext = authResolved.context!;
    const liveOutputMode = await loadLiveOutputMode();

    let lives: TVBoxLive[];
    if (liveOutputMode === 'separated') {
      // 分离模式只导出当前质量池中入选的独立代理入口。
      lives = await getSeparatedLives(authContext.rootBaseUrl);
    } else {
      // 合并模式只导出一个聚合入口，不能回放旧数据里的分离指针。
      lives = await resolveModeAwareLives({} as TVBoxConfig, { mode: liveOutputMode });
      lives = JSON.parse(
        applyBaseUrlPlaceholder(JSON.stringify(lives), authContext.rootBaseUrl),
      ) as TVBoxLive[];
    }

    lives = filterBlockedLiveEntries(lives);

    return c.body(applyAuthPrefixToProxyUrls(JSON.stringify({ lives }), authContext), 200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'public, max-age=1800, stale-while-revalidate=86400',
      'Access-Control-Allow-Origin': '*',
      'Content-Disposition': 'attachment; filename="tvbox-live.json"',
    });
  };
  app.get('/live.json', handleLiveJson);
  app.get('/lives.json', handleLiveJson);
  app.get('/auth/:code/live.json', handleLiveJson);
  app.get('/auth/:code/lives.json', handleLiveJson);
  // ─── 监控面板 ──────────────────────────────────────────
  app.get('/status', (c) => {
    return c.html(dashboardHtml);
  });

  app.get('/status-data', async (c) => {
    const [
      lastUpdateRaw,
      storedUpdateError,
      sources,
      macCMSSources,
      liveSources,
      cached,
      dirty,
    ] = await Promise.all([
      storage.get(KV_LAST_UPDATE),
      storage.get(KV_LAST_UPDATE_ERROR),
      storage.get(KV_MANUAL_SOURCES),
      storage.get(KV_MACCMS_SOURCES),
      storage.get(KV_LIVE_SOURCES),
      storage.get(KV_MERGED_CONFIG),
      getDirtyMarker(storage),
    ]);

    let siteCount = 0;
    let parseCount = 0;
    let liveCount = 0;
    if (cached) {
      try {
        const parsed = JSON.parse(cached);
        siteCount = parsed.sites?.length || 0;
        parseCount = parsed.parses?.length || 0;
        liveCount = parsed.lives?.length || 0;
      } catch {
        // ignore
      }
    }

    const parsedLastUpdate = lastUpdateRaw ? Date.parse(lastUpdateRaw) : Number.NaN;
    const lastUpdate = lastUpdateRaw && Number.isFinite(parsedLastUpdate)
      ? new Date(parsedLastUpdate).toISOString()
      : 'never';
    const legacyLastUpdateError = lastUpdateRaw?.startsWith('ERROR @') ? lastUpdateRaw : null;

    const warnings: string[] = [];
    if (config.dockerMissingBaseUrl) {
      warnings.push('docker_no_base_url');
    }

    return c.json({
      lastUpdate,
      lastUpdateError: storedUpdateError || legacyLastUpdateError || null,
      sourceCount: sources ? JSON.parse(sources).length : 0,
      macCMSCount: macCMSSources ? JSON.parse(macCMSSources).length : 0,
      liveSourceCount: liveSources ? JSON.parse(liveSources).length : 0,
      sites: siteCount,
      parses: parseCount,
      lives: liveCount,
      warnings,
      dirty,
    });
  });

  // ─── 源健康状态（无认证，Dashboard 需要访问）─────────────
  app.get('/source-status', async (c) => {
    const raw = await storage.get(KV_SOURCE_HEALTH);
    const records = raw ? JSON.parse(raw) : [];
    return c.json(records);
  });

  // ─── Admin 页面 ────────────────────────────────────────
  app.get('/admin', (c) => {
    c.header('Cache-Control', 'no-store, no-cache, must-revalidate');
    c.header('Pragma', 'no-cache');
    return c.html(adminHtml);
  });

  // ─── 存储诊断（需鉴权，仅返回掩码后的远端信息）─────────
  app.get('/admin/storage-diagnostics', async (c) => {
    if (!verifyAdmin(c.req.raw, config)) {
      return c.json({ error: 'Unauthorized' }, 401);
    }
    const diagnostics = await rawStorage.getDiagnostics?.({ includeWriteStats: c.req.query('writeStats') === '1' });
    // 诊断是异步的：这里同步一次账号级落盘计数，避免冷启动的 isolate 先把
    // kvWriteUsedToday 显示成 0，误导配额判断。
    const usage = await rawStorage.getAccountWriteUsage?.();
    if (usage && diagnostics) {
      diagnostics.kvWriteUsedToday = usage.used;
      diagnostics.kvWriteDailyBudget = usage.budget;
      diagnostics.kvWriteHardLimit = usage.hardLimit;
      diagnostics.kvWriteBudgetRemaining = usage.remaining;
    }
    // 当前实例的计数在重启后会归零，附带持久化的账号级累计值才能看清真实用量。
    const storedWriteStats = rawStorage.getStoredWriteStats ? await rawStorage.getStoredWriteStats() : null;
    return c.json({ ...(diagnostics || { mode: 'direct', remoteConfigured: false }), storedWriteStats });
  });

  // ─── Admin API（需鉴权）────────────────────────────────
  app.route('/', createSourceManagementRouter({ storage, config, onDirty: markOutputDirty }));

  // ─── 名称定制 API ──────────────────────────────────────
  app.get('/admin/name-transform', async (c) => {
    if (!verifyAdmin(c.req.raw, config)) {
      return c.json({ error: 'Unauthorized' }, 401);
    }
    const raw = await storage.get(KV_NAME_TRANSFORM);
    const transform: NameTransformConfig = raw ? JSON.parse(raw) : {};
    return c.json(transform);
  });

  app.put('/admin/name-transform', async (c) => {
    if (!verifyAdmin(c.req.raw, config)) {
      return c.json({ error: 'Unauthorized' }, 401);
    }

    let body: NameTransformConfig;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON' }, 400);
    }

    // 验证额外正则语法
    if (body.extraCleanPatterns) {
      for (const p of body.extraCleanPatterns) {
        try { new RegExp(p); } catch {
          return c.json({ error: `Invalid regex: ${p}` }, 400);
        }
      }
    }

    const transform: NameTransformConfig = {
      prefix: body.prefix || undefined,
      suffix: body.suffix || undefined,
      promoReplacement: body.promoReplacement || undefined,
      extraCleanPatterns: body.extraCleanPatterns?.length ? body.extraCleanPatterns : undefined,
    };

    await storage.put(KV_NAME_TRANSFORM, JSON.stringify(transform));
    await markOutputDirty();
    return c.json({ success: true });
  });

  // ─── 定时任务间隔与每日时刻 API ────────────────────────
  app.get('/admin/cron-interval', async (c) => {
    if (!verifyAdmin(c.req.raw, config)) {
      return c.json({ error: 'Unauthorized' }, 401);
    }
    const [raw, rawTime] = await Promise.all([
      storage.get(KV_CRON_INTERVAL),
      storage.get(KV_CRON_TIME),
    ]);
    const interval = raw ? parseInt(raw) : DEFAULT_CRON_INTERVAL;
    const time = normalizeCronTime(rawTime || cronTimeFromSchedule(config.cronSchedule));
    return c.json({ interval, time });
  });

  app.put('/admin/cron-interval', async (c) => {
    if (!verifyAdmin(c.req.raw, config)) {
      return c.json({ error: 'Unauthorized' }, 401);
    }

    let body: { interval?: number; time?: string };
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON' }, 400);
    }

    const interval = body.interval;
    if (typeof interval !== 'number' || !Number.isInteger(interval) || interval < 60 || interval > 525600) {
      return c.json({ error: 'interval must be an integer between 60 and 525600 minutes' }, 400);
    }

    const time = normalizeCronTime(body.time ?? DEFAULT_CRON_TIME);
    if (body.time !== undefined && !isValidCronTime(body.time)) {
      return c.json({ error: 'time must use HH:MM format' }, 400);
    }

    await Promise.all([
      storage.put(KV_CRON_INTERVAL, String(interval)),
      storage.put(KV_CRON_TIME, time),
    ]);

    if (deps.onCronIntervalChange) {
      deps.onCronIntervalChange(interval, time);
    }

    return c.json({ success: true, interval, time });
  });

  // ─── 站点测速开关 ──────────────────────────────────────
  app.get('/admin/speed-test', async (c) => {
    if (!verifyAdmin(c.req.raw, config)) {
      return c.json({ error: 'Unauthorized' }, 401);
    }
    const raw = await storage.get(KV_SPEED_TEST_ENABLED);
    return c.json({ enabled: raw !== 'false' });
  });

  app.put('/admin/speed-test', async (c) => {
    if (!verifyAdmin(c.req.raw, config)) {
      return c.json({ error: 'Unauthorized' }, 401);
    }

    let body: { enabled?: boolean };
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON' }, 400);
    }

    if (typeof body.enabled !== 'boolean') {
      return c.json({ error: 'enabled must be a boolean' }, 400);
    }

    await storage.put(KV_SPEED_TEST_ENABLED, String(body.enabled));
    await markOutputDirty();
    return c.json({ success: true, enabled: body.enabled });
  });

  // ─── 边缘函数代理配置 Admin API ──────────────────────
  app.get('/admin/edge-proxies', async (c) => {
    if (!verifyAdmin(c.req.raw, config)) return c.json({ error: 'Unauthorized' }, 401);
    const raw = await storage.get(KV_EDGE_PROXIES);
    return c.json(raw ? JSON.parse(raw) : {});
  });

  app.put('/admin/edge-proxies', async (c) => {
    if (!verifyAdmin(c.req.raw, config)) return c.json({ error: 'Unauthorized' }, 401);
    let body: { cf?: string; vercel?: string };
    try { body = await c.req.json(); } catch { return c.json({ error: 'Invalid JSON' }, 400); }
    // 清理尾部斜杠
    const clean = {
      cf: body.cf?.replace(/\/+$/, '') || undefined,
      vercel: body.vercel?.replace(/\/+$/, '') || undefined,
    };
    await storage.put(KV_EDGE_PROXIES, JSON.stringify(clean));
    return c.json({ success: true, ...clean });
  });

  // ─── Fetch 代理端点（仅 CF 版，供本地 Docker 中转请求）──
  if (config.platform === 'cf') {
    app.get('/fetch-proxy', async (c) => {
      // 认证：adminToken 或 refreshToken
      const auth = c.req.raw.headers.get('Authorization');
      const validTokens = [config.adminToken, config.refreshToken].filter(Boolean);
      if (validTokens.length > 0 && !validTokens.some((t) => auth === `Bearer ${t}`)) {
        return c.json({ error: 'Unauthorized' }, 401);
      }

      const targetUrl = c.req.query('url');
      if (!targetUrl || (!targetUrl.startsWith('http://') && !targetUrl.startsWith('https://'))) {
        return c.json({ error: 'Missing or invalid ?url= parameter' }, 400);
      }

      try {
        const resp = await fetch(targetUrl, {
          headers: {
            'User-Agent': c.req.header('X-Proxy-UA') || 'okhttp/3.12.0',
          },
          redirect: 'follow',
        });

        return new Response(resp.body, {
          status: resp.status,
          headers: {
            'Content-Type': resp.headers.get('Content-Type') || 'application/octet-stream',
            'Access-Control-Allow-Origin': '*',
          },
        });
      } catch (error: unknown) {
        const msg = error instanceof Error ? error.message : String(error);
        return c.json({ error: msg }, 502);
      }
    });
  }

  // ─── 搜索配额管理 ──────────────────────────────────────
  app.get('/admin/search-quota', async (c) => {
    if (!verifyAdmin(c.req.raw, config)) return c.json({ error: 'Unauthorized' }, 401);
    const quota = await loadSearchQuota(storage);
    return c.json(quota);
  });

  app.put('/admin/search-quota', async (c) => {
    if (!verifyAdmin(c.req.raw, config)) return c.json({ error: 'Unauthorized' }, 401);
    let body: Partial<SearchQuotaConfig>;
    try { body = await c.req.json(); } catch { return c.json({ error: 'Invalid JSON' }, 400); }

    const current = await loadSearchQuota(storage);
    // 快速搜索上限为 0 时明确不限制；字段缺失则保留当前值，避免管理页
    // 局部保存意外重置。旧版本自动写入的常量已由 loadSearchQuota 迁移。

    if (typeof body.maxQuickSearch === 'number' && Number.isFinite(body.maxQuickSearch)) {
      current.maxQuickSearch = Math.max(0, Math.floor(body.maxQuickSearch));
    }
    if (typeof body.maxStartupQuickSearch === 'number' && Number.isFinite(body.maxStartupQuickSearch)) {
      current.maxStartupQuickSearch = Math.max(0, Math.floor(body.maxStartupQuickSearch));
    }
    if (typeof body.maxParses === 'number' && Number.isFinite(body.maxParses)) {
      current.maxParses = Math.max(0, Math.floor(body.maxParses));
    }
    if (body.selectionMode === 'simple' || body.selectionMode === 'category') {
      current.selectionMode = body.selectionMode;
    }
    if (typeof body.maxSites === 'number' && Number.isFinite(body.maxSites) && Number.isInteger(body.maxSites)) {
      current.maxSites = body.maxSites === -1 ? -1 : Math.max(0, body.maxSites);
    }
    if (Array.isArray(body.blockedKeys)) {
      current.blockedKeys = [...new Set(body.blockedKeys.filter((key): key is string => typeof key === 'string'))];
    }
    // autoLimit is retired in schema 8; the two user-facing caps are explicit.
    if (typeof body.sortBySpeed === 'boolean') current.sortBySpeed = body.sortBySpeed;
    if (typeof body.leanStartup === 'boolean') current.leanStartup = body.leanStartup;
    if (body.startupMode === 'lean' || body.startupMode === 'full') current.startupMode = body.startupMode;
    if (typeof body.pruneDeadParses === 'boolean') current.pruneDeadParses = body.pruneDeadParses;
    if (body.bucketLimits !== undefined) {
      current.bucketLimits = normalizeSiteBucketLimits(body.bucketLimits);
    }
    if (Array.isArray(body.pinnedKeys)) current.pinnedKeys = body.pinnedKeys;
    if (Array.isArray(body.categoryPinnedKeys)) current.categoryPinnedKeys = body.categoryPinnedKeys;
    {
      const blocked = new Set(current.blockedKeys || []);
      const normalize = (keys: unknown): string[] => Array.isArray(keys)
        ? [...new Set(keys.filter((key): key is string => typeof key === 'string').map((key) => key.trim()).filter(Boolean))]
        : [];
      const desired = {
        pinnedKeys: normalize(current.pinnedKeys).filter((key) => !blocked.has(key)),
        categoryPinnedKeys: normalize(current.categoryPinnedKeys).filter((key) => !blocked.has(key)),
      };
      const pinned = reconcileSourcePins(current, desired);
      current.pinnedKeys = pinned.pinnedKeys;
      current.categoryPinnedKeys = pinned.categoryPinnedKeys;
      current.pinSelectedAt = pinned.pinSelectedAt;
    }

    await saveSearchQuota(storage, current);
    await markOutputDirty();
    return c.json({ success: true, ...current });
  });

  app.post('/admin/search-quota/pinned', async (c) => {
    if (!verifyAdmin(c.req.raw, config)) return c.json({ error: 'Unauthorized' }, 401);
    let body: { keys?: string[]; scope?: 'global' | 'category' };
    try { body = await c.req.json(); } catch { return c.json({ error: 'Invalid JSON' }, 400); }
    if (!Array.isArray(body.keys)) return c.json({ error: 'keys must be an array' }, 400);

    const current = await loadSearchQuota(storage);
    const blocked = new Set(current.blockedKeys || []);
    const globalPinned = new Set(current.pinnedKeys);
    const categoryPinned = new Set(current.categoryPinnedKeys || []);
    const scope = body.scope === 'category' ? 'category' : 'global';
    for (const key of body.keys) {
      if (typeof key !== 'string' || !key.trim() || blocked.has(key)) continue;
      const normalizedKey = key.trim();
      if (scope === 'category') {
        globalPinned.delete(normalizedKey);
        categoryPinned.add(normalizedKey);
      } else {
        categoryPinned.delete(normalizedKey);
        globalPinned.add(normalizedKey);
      }
    }
    const pinned = reconcileSourcePins(current, {
      pinnedKeys: [...globalPinned],
      categoryPinnedKeys: [...categoryPinned],
    });
    current.pinnedKeys = pinned.pinnedKeys;
    current.categoryPinnedKeys = pinned.categoryPinnedKeys;
    current.pinSelectedAt = pinned.pinSelectedAt;
    await saveSearchQuota(storage, current);
    await markOutputDirty();
    return c.json({
      success: true,
      pinnedKeys: current.pinnedKeys,
      categoryPinnedKeys: current.categoryPinnedKeys,
      pinSelectedAt: current.pinSelectedAt,
    });
  });

  app.delete('/admin/search-quota/pinned', async (c) => {
    if (!verifyAdmin(c.req.raw, config)) return c.json({ error: 'Unauthorized' }, 401);
    let body: { keys?: string[] };
    try { body = await c.req.json(); } catch { return c.json({ error: 'Invalid JSON' }, 400); }
    if (!Array.isArray(body.keys)) return c.json({ error: 'keys must be an array' }, 400);

    const current = await loadSearchQuota(storage);
    const removeSet = new Set(body.keys.filter((key): key is string => typeof key === 'string'));
    const pinned = reconcileSourcePins(current, {
      pinnedKeys: current.pinnedKeys.filter((key) => !removeSet.has(key)),
      categoryPinnedKeys: (current.categoryPinnedKeys || []).filter((key) => !removeSet.has(key)),
    });
    current.pinnedKeys = pinned.pinnedKeys;
    current.categoryPinnedKeys = pinned.categoryPinnedKeys;
    current.pinSelectedAt = pinned.pinSelectedAt;
    await saveSearchQuota(storage, current);
    await markOutputDirty();
    return c.json({
      success: true,
      pinnedKeys: current.pinnedKeys,
      categoryPinnedKeys: current.categoryPinnedKeys,
      pinSelectedAt: current.pinSelectedAt,
    });
  });

  // 报告（admin 需鉴权）
  app.get('/admin/search-quota/report', async (c) => {
    if (!verifyAdmin(c.req.raw, config)) return c.json({ error: 'Unauthorized' }, 401);
    const raw = await storage.get(KV_SEARCH_QUOTA_REPORT);
    let report: Record<string, unknown> | null = null;
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as unknown;
        if (parsed && typeof parsed === 'object') report = parsed as Record<string, unknown>;
      } catch {
        // 损坏的报告不能阻塞管理页；下面从已落盘的质量池和根配置重建只读报告。
      }
    }

    if (!report) {
      const [quota, qualityPool, fullRaw, mergedRaw] = await Promise.all([
        loadSearchQuota(storage),
        loadQualityPool(storage),
        storage.get(KV_MERGED_CONFIG_FULL),
        storage.get(KV_MERGED_CONFIG),
      ]);
      // 搜索页数字必须与客户端最终可见配置口径一致；KV_MERGED_CONFIG 是经过黑名单/配额处理后的最终版，优先使用它。
      const configRaw = mergedRaw || fullRaw;
      let sites: TVBoxSite[] = [];
      if (configRaw) {
        try {
          const parsedConfig = JSON.parse(configRaw) as TVBoxConfig;
          if (Array.isArray(parsedConfig.sites)) sites = parsedConfig.sites;
        } catch {
          // 根配置损坏时仍返回质量池统计，不伪装成报告为空。
        }
      }
      // KV_MERGED_CONFIG 是黑名单 + applySearchQuota 之后的最终配置，直接统计
      // searchable===1 即等价于上一次生效的配额报告口径，无需再与质量池求交。
      const searchableKeys = new Set(sites.filter(site => site.searchable === 1).map(site => site.key));
      const searchable = searchableKeys.size;
      const quickSearchable = sites.filter(site => site.searchable === 1 && site.quickSearch !== 0).length;
      const blockedCount = (quota.blockedKeys || []).length;
      report = {
        status: 'derived',
        source: 'quality-snapshot-fallback',
        derived: true,
        updatedAt: qualityPool?.updatedAt,
        totalSites: sites.length || qualityPool?.total || 0,
        jsExcluded: 0,
        searchable,
        quickSearchable,
        maxQuickSearch: quota.maxQuickSearch,
        autoLimit: quota.autoLimit === true,
        pinnedCount: [...new Set([...(quota.pinnedKeys || []), ...(quota.categoryPinnedKeys || [])])]
          .filter(key => searchableKeys.has(key)).length,
        blockedCount,
        truncated: 0,
        quickTruncated: 0,
        speedSorted: quota.sortBySpeed !== false,
        leanRemoved: 0,
        qualityGrades: qualityPool?.grades ?? null,
        qualityPoolHealth: getQualityPoolHealth(qualityPool),
        message: raw ? 'Stored report is invalid; derived from current config and quality pool.' : 'No stored report yet; derived from current config and quality pool.',
      };
    }

    const parseRaw = await storage.get(KV_PARSE_HEALTH_REPORT);
    if (parseRaw) {
      try {
        const parseReport = JSON.parse(parseRaw) as Record<string, unknown>;
        report.parseProbed = parseReport.probed;
        report.parseRemoved = parseReport.removed;
        report.parseTimeouts = parseReport.timeouts;
        report.parseHttpErrors = parseReport.httpErrors;
        report.parseNetworkErrors = parseReport.networkErrors;
        report.parseLimit = parseReport.parseLimit;
        report.parseTruncated = parseReport.parseTruncated;
        report.parseKept = parseReport.parseKept;
        report.parseProbeFailed = parseReport.failedProbe === true;
      } catch {}
    }
    // The stored report may describe the grading snapshot before blacklist or
    // final-config changes. Expose the effective pool explicitly so admin UI
    // never treats the snapshot total as the currently selectable total.
    const effectiveQualityPool = await loadQualityPool(storage);
    const effectivePoolKeys = qualityPoolKeysFromPool(effectiveQualityPool);
    const effectivePoolEntries = effectiveQualityPool?.entries.filter((entry) => effectivePoolKeys.has(entry.key)) || [];
    // Quality-pool membership is authoritative for distribution. The legacy
    // merged config may still be truncated by an old quota, so do not intersect
    // the pool with that snapshot. Explicit blacklist entries remain excluded from
    // the effective distributable count; the raw grading count is reported
    // separately so operators can distinguish coverage from serving.
    const configuredBlacklist = await loadBlacklist(storage);
    const blacklistedFingerprints = new Set(configuredBlacklist.sites);
    const qualityCandidateSites = await loadQualityCandidates(storage).catch(() => []);
    const candidateKeySet = new Set(effectiveQualityPool ? effectivePoolEntries.map((entry) => entry.key) : []);
    const candidateByKey = new Map(
      qualityCandidateSites
        .filter((site) => candidateKeySet.has(site.key))
        .map((site) => [site.key, site]),
    );
    const distributablePoolEntries = effectiveQualityPool
      ? (await Promise.all(effectivePoolEntries.map(async (entry) => {
          const site = candidateByKey.get(entry.key);
          if (!site) return entry;
          const fingerprint = await siteFingerprint(site);
          return blacklistedFingerprints.has(fingerprint) ? null : entry;
        }))).filter((entry): entry is NonNullable<typeof entry> => entry !== null)
      : [];
    // `qualityPoolCount` is the full valid pool ledger (including sources the
    // operator later blacklisted). `distributablePoolCount` is what root/auth
    // may actually send. Keeping them separate stops the admin UI from
    // reporting a selectable count that includes blocked entries.
    report.qualityPoolAssessedCount = effectiveQualityPool ? effectivePoolEntries.length : null;
    report.qualityPoolCount = effectiveQualityPool ? effectivePoolEntries.length : null;
    report.distributablePoolCount = effectiveQualityPool ? distributablePoolEntries.length : null;
    report.blockedPoolCount = effectiveQualityPool
      ? effectivePoolEntries.length - distributablePoolEntries.length
      : null;
    report.qualityPoolServerVerified = effectiveQualityPool
      ? effectivePoolEntries.filter((entry) => entry.grade === 'excellent'
        || entry.grade === 'good'
        || entry.grade === 'usable').length
      : null;
    report.qualityPoolClientFallback = effectiveQualityPool
      ? effectivePoolEntries.filter((entry) => entry.grade === 'untestable').length
      : null;

    return c.json(report);
  });

  // ─── 搜索源质量分级调度 API ─────────────────────────────
  app.get('/admin/quality-schedule', async (c) => {
    if (!verifyAdmin(c.req.raw, config)) return c.json({ error: 'Unauthorized' }, 401);
    const schedule = await loadQualitySchedule(storage, config.qualityTimezone);
    return c.json(schedule);
  });

  app.put('/admin/quality-schedule', async (c) => {
    if (!verifyAdmin(c.req.raw, config)) return c.json({ error: 'Unauthorized' }, 401);
    let body: { enabled?: boolean; followAggregation?: boolean; times?: unknown; repeatDays?: number; fullRepeatDays?: number; timezone?: string };
    try { body = await c.req.json(); } catch { return c.json({ error: 'Invalid JSON' }, 400); }
    const schedule = await saveQualitySchedule(storage, {
      enabled: body.enabled,
      followAggregation: typeof body.followAggregation === 'boolean' ? body.followAggregation : undefined,
      times: Array.isArray(body.times) ? (body.times as string[]) : undefined,
      repeatDays: typeof body.repeatDays === 'number' ? body.repeatDays : undefined,
      fullRepeatDays: typeof body.fullRepeatDays === 'number' ? body.fullRepeatDays : undefined,
    }, config.qualityTimezone);
    return c.json({ success: true, ...schedule });
  });

  // 质量分级结果（质量池 + 统计 + 实际数量 + 推荐值）
  app.get('/admin/quality-report', async (c) => {
    if (!verifyAdmin(c.req.raw, config)) return c.json({ error: 'Unauthorized' }, 401);
    const [snapshot, schedule, status, quota, searchQuotaRaw, parseHealthRaw, mergedRaw] = await Promise.all([
      loadQualitySnapshot(storage),
      loadQualitySchedule(storage, config.qualityTimezone),
      loadQualityStatus(storage),
      loadSearchQuota(storage),
      storage.get(KV_SEARCH_QUOTA_REPORT),
      storage.get(KV_PARSE_HEALTH_REPORT),
      storage.get(KV_MERGED_CONFIG),
    ]);

    const parseReport = (() => {
      if (!parseHealthRaw) return null;
      try {
        const parsed = JSON.parse(parseHealthRaw);
        return parsed && typeof parsed === 'object' ? parsed as Record<string, unknown> : null;
      } catch {
        return null;
      }
    })();
    const quotaReport = (() => {
      if (!searchQuotaRaw) return null;
      try {
        const parsed = JSON.parse(searchQuotaRaw);
        return parsed && typeof parsed === 'object' ? parsed as Record<string, unknown> : null;
      } catch {
        return null;
      }
    })();

    const numberOrNull = (value: unknown): number | null =>
      typeof value === 'number' && Number.isFinite(value) ? value : null;
    const parseLimit = numberOrNull(parseReport?.parseLimit) ?? (quota.maxParses ?? 0);
    const parsers = numberOrNull(parseReport?.parseKept);
    const poolKeys = qualityPoolKeysFromPool(snapshot);
    const actualPoolEntries = snapshot?.entries.filter((entry) => poolKeys.has(entry.key)) || [];
    const actualServerVerifiedPool = actualPoolEntries.filter((entry) => isServerVerifiedGrade(entry.grade)).length;
    const actualClientFallbackPool = actualPoolEntries.filter((entry) => entry.grade === 'untestable').length;
    const actualQualityPoolCount = snapshot ? actualPoolEntries.length : null;

    // Pool membership and client-visible distribution are separate contracts:
    // blacklist entries stay in the pool ledger but are never sent to a
    // client. Count distributable entries from the same authoritative quality
    // order used by root/auth, not from a possibly truncated merged config.
    const configuredBlacklist = await loadBlacklist(storage);
    const blacklistedFingerprints = new Set(configuredBlacklist.sites);
    const qualityCandidateSites = await loadQualityCandidates(storage).catch(() => []);
    const candidateByKey = new Map(qualityCandidateSites.map((site) => [site.key, site]));
    const distributablePoolEntries = snapshot
      ? (await Promise.all(actualPoolEntries.map(async (entry) => {
          const site = candidateByKey.get(entry.key);
          if (!site) return entry;
          const fingerprint = await siteFingerprint(site);
          return blacklistedFingerprints.has(fingerprint) ? null : entry;
        }))).filter((entry): entry is NonNullable<typeof entry> => entry !== null)
      : [];
    const actualDistributableCount = snapshot ? distributablePoolEntries.length : null;
    const actualBlockedPoolCount = snapshot
      ? actualPoolEntries.length - distributablePoolEntries.length
      : null;
    const actualSearchableCount = actualDistributableCount ?? numberOrNull(quotaReport?.searchable);
    const actual = {
      searchable: actualSearchableCount,
      parsers,
      parserLimit: parseLimit,
      // `assessedSourceCount` is the full searchable set included in grading;
      // `qualityPoolCount` is the full valid pool ledger, while
      // `distributablePoolCount` is what root/auth may actually send.
      assessedSourceCount: snapshot?.total ?? null,
      qualityPoolAssessedCount: actualQualityPoolCount,
      qualityPoolCount: actualQualityPoolCount,
      distributablePoolCount: actualDistributableCount,
      blockedPoolCount: actualBlockedPoolCount,
      serverVerifiedPool: snapshot ? actualServerVerifiedPool : null,
      clientFallbackPool: snapshot ? actualClientFallbackPool : null,
      testable: snapshot?.coverage?.testable ?? null,
      probed: snapshot?.coverage?.probed ?? null,
      notProbed: snapshot?.coverage?.notProbed ?? null,
      untestable: snapshot?.coverage?.untestable ?? null,
    };

    // 推荐解析器上限：客户端启动时会串行初始化解析器，保留 3 个已足够；
    // 健康解析器不足 3 个时按实际数量推荐，避免用户填一个永远取不满的值。
    const recommendedMaxParses = parsers !== null && parsers > 0
      ? Math.max(1, Math.min(3, parsers))
      : (snapshot?.recommendedMaxParses ?? 3);

    return c.json({
      snapshot,
      schedule,
      status,
      actual,
      recommendedMaxSearchable: 0,
      recommendedMaxParses,
    });
  });

  app.get('/admin/quality-status', async (c) => {
    if (!verifyAdmin(c.req.raw, config)) return c.json({ error: 'Unauthorized' }, 401);
    const [snapshot, schedule, status] = await Promise.all([
      loadQualitySnapshot(storage),
      loadQualitySchedule(storage, config.qualityTimezone),
      loadQualityStatus(storage),
    ]);
    return c.json({ snapshot, schedule, status, poolHealth: getQualityPoolHealth(snapshot) });
  });

  // 立即执行质量分级。请求只负责启动后台任务，完整结果通过状态接口轮询。
  app.post('/admin/quality/run', async (c) => {
    if (!verifyAdmin(c.req.raw, config)) return c.json({ error: 'Unauthorized' }, 401);
    if (!deps.triggerQuality) {
      return c.json({ error: 'Quality grading is not available in this runtime' }, 501);
    }
    const modeRaw = c.req.query('mode') || 'candidate';
    if (modeRaw !== 'candidate' && modeRaw !== 'full') {
      return c.json({ error: 'Invalid mode; expected candidate or full' }, 400);
    }
    const mode: SearchQualityRunMode = modeRaw;
    const status = await loadQualityStatus(storage);
    const startedAt = status.startedAt ? Date.parse(status.startedAt) : Number.NaN;
    const staleRunning = status.state === 'running'
      && (!Number.isFinite(startedAt) || Date.now() - startedAt > 30 * 60 * 1000);
    if (status.state === 'running' && !staleRunning && config.platform !== 'cf') {
      return c.json({ success: true, alreadyRunning: true, status });
    }
    const resuming = staleRunning || (config.platform === 'cf' && status.state === 'running');
    const runningStatus = config.platform === 'cf' && resuming && !staleRunning ? status : await updateQualityStatus(storage, resuming
      ? {
          state: 'running',
          mode: status.mode || mode,
          startedAt: new Date().toISOString(),
          finishedAt: undefined,
          total: status.total || 0,
          error: undefined,
        }
      : {
          state: 'running',
          mode,
          startedAt: new Date().toISOString(),
          finishedAt: undefined,
          processed: 0,
          cursor: 0,
          total: 0,
          error: undefined,
        });
    const task = deps.triggerQuality(resuming ? (status.mode || mode) : mode).catch(async (err: unknown) => {
      const message = err instanceof Error ? err.message : String(err);
      await updateQualityStatus(storage, { state: 'error', error: message, finishedAt: new Date().toISOString() });
    });
    scheduleBackgroundTask(c, task);
    return c.json({
      success: true,
      mode: resuming ? (status.mode || mode) : mode,
      resumed: resuming,
      staleRecovered: resuming,
      status: runningStatus,
    });
  });

  // 同步执行一个分片并回传阶段耗时。后台任务被平台掐断时看不到任何线索，
  // 这个入口把异常或耗时直接放进响应里，便于定位卡点。
  app.post('/admin/quality/run-now', async (c) => {
    if (!verifyAdmin(c.req.raw, config)) return c.json({ error: 'Unauthorized' }, 401);
    if (!deps.triggerQuality) {
      return c.json({ error: 'Quality grading is not available in this runtime' }, 501);
    }
    const mode: SearchQualityRunMode = c.req.query('mode') === 'candidate' ? 'candidate' : 'full';
    const trace: string[] = [];
    // 平台掐断时进程直接消失，来不及返回响应；按阶段落盘可以事后定位卡点。
    // 但一次分片有十几个阶段，逐条落盘就是十几次写入，这里按 5 条一批落盘，
    // 结束时再补一份最终记录，写入量降到原来的 1/5。
    let persistedLabels = 0;
    const persistTrace = () => {
      persistedLabels = trace.length;
      void storage.put(KV_QUALITY_DEBUG_TRACE, JSON.stringify(trace)).catch(() => undefined);
    };
    const sink: ChunkTrace = {
      push(label: string) {
        trace.push(label);
        if (trace.length - persistedLabels >= 5) persistTrace();
      },
    };
    const startedAt = Date.now();
    try {
      await deps.triggerQuality(mode, sink);
      if (trace.length !== persistedLabels) persistTrace();
      return c.json({ success: true, elapsedMs: Date.now() - startedAt, trace });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      if (trace.length !== persistedLabels) persistTrace();
      return c.json({ success: false, elapsedMs: Date.now() - startedAt, trace, error: message }, 500);
    }
  });

  app.get('/admin/quality/debug-trace', async (c) => {
    if (!verifyAdmin(c.req.raw, config)) return c.json({ error: 'Unauthorized' }, 401);
    const raw = await storage.get(KV_QUALITY_DEBUG_TRACE);
    return c.json({ trace: raw ? JSON.parse(raw) : null });
  });
  // 报告精简版（dashboard 无需鉴权）
  app.get('/search-quota/summary', async (c) => {
    const raw = await storage.get(KV_SEARCH_QUOTA_REPORT);
    if (!raw) return c.json({ enabled: false });
    try {
      const report = JSON.parse(raw) as Record<string, unknown>;
      const quota = await loadSearchQuota(storage);
      return c.json({ enabled: true, ...report, maxQuickSearch: quota.maxQuickSearch, startupSiteLimit: quota.startupSiteLimit ?? 0, maxParses: quota.maxParses, autoLimit: quota.autoLimit, blockedCount: (quota.blockedKeys || []).length });
    } catch {
      return c.json({ enabled: false });
    }
  });

  // ─── 客户端鉴权与源分发管理 API ───────────────────────────
  // 鉴权码只控制“下发哪些源”，不处理任何网盘凭证。
  async function handleGetClientDistribution(c: any) {
    if (!verifyAdmin(c.req.raw, config)) return c.json({ error: 'Unauthorized' }, 401);
    return c.json(await loadClientDistribution(storage));
  }

  async function handlePutClientDistribution(c: any) {
    if (!verifyAdmin(c.req.raw, config)) return c.json({ error: 'Unauthorized' }, 401);

    let body: Partial<ClientDistributionConfig>;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON' }, 400);
    }

    const authCodes: ClientAuthCode[] = [];
    const seenCodes = new Set<string>();
    if (body.authCodes !== undefined) {
      if (!Array.isArray(body.authCodes)) return c.json({ error: 'authCodes must be an array' }, 400);
      for (const raw of body.authCodes) {
        if (!raw || typeof raw !== 'object') return c.json({ error: 'authCodes entries must be objects' }, 400);
        const code = createClientAuthCode(raw as Partial<ClientAuthCode>);
        if (!/^[A-Za-z0-9_-]{1,64}$/.test(code.code)) {
          return c.json({ error: 'Each auth code must be 1-64 letters, numbers, underscores or hyphens' }, 400);
        }
        if (code.sourceMode === 'custom' && code.selectedKeys.length === 0) {
          return c.json({ error: 'Custom source mode requires at least one selected key' }, 400);
        }
        if (seenCodes.has(code.code)) return c.json({ error: 'Auth codes must be unique' }, 400);
        seenCodes.add(code.code);
        authCodes.push(code);
      }
    }

    const candidate = normalizeClientDistributionConfig({
      requireAuth: body.requireAuth === true,
      authCodes,
    });
    if (candidate.requireAuth && !candidate.authCodes.some((item) => item.enabled)) {
      return c.json({ error: 'At least one enabled auth code is required when requireAuth is enabled' }, 400);
    }

    let saved: ClientDistributionConfig;
    try {
      saved = await saveClientDistribution(storage, candidate);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      logger.warn('routes', `Client distribution save failed: ${message}`);
      return c.json({ error: 'Failed to persist client distribution.', code: 'client_distribution_save_failed' }, 500);
    }
    await markOutputDirty();
    return c.json({ success: true, ...saved });
  }

  app.get('/admin/client-distribution', handleGetClientDistribution);
  app.put('/admin/client-distribution', handlePutClientDistribution);

  app.put('/admin/client-distribution/auth-codes/:id', async (c) => {
    if (!verifyAdmin(c.req.raw, config)) return c.json({ error: 'Unauthorized' }, 401);
    const targetId = c.req.param('id').trim();
    if (!targetId) return c.json({ error: 'Auth code id is required' }, 400);
    let raw: Record<string, unknown>;
    try {
      const body = await c.req.json();
      if (!body || typeof body !== 'object' || Array.isArray(body)) return c.json({ error: 'Auth code must be an object' }, 400);
      raw = body as Record<string, unknown>;
    } catch { return c.json({ error: 'Invalid JSON' }, 400); }
    const requestedCode = typeof raw.code === 'string' ? raw.code.trim() : '';
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(requestedCode)) {
      return c.json({ error: 'Each auth code must be 1-64 letters, numbers, underscores or hyphens' }, 400);
    }
    const current = await loadClientDistribution(storage);
    const item = createClientAuthCode({ ...(raw as Partial<ClientAuthCode>), id: targetId, code: requestedCode });
    if (item.sourceMode === 'custom' && item.selectedKeys.length === 0) return c.json({ error: 'Custom source mode requires at least one selected key' }, 400);
    if (current.authCodes.some((entry) => entry.id !== targetId && entry.code === item.code)) return c.json({ error: 'Auth codes must be unique' }, 400);
    const existingIndex = current.authCodes.findIndex((entry) => entry.id === targetId);
    const authCodes = current.authCodes.slice();
    if (existingIndex >= 0) authCodes[existingIndex] = item;
    else authCodes.push(item);
    const candidate = normalizeClientDistributionConfig({ requireAuth: current.requireAuth, authCodes });
    if (candidate.requireAuth && !candidate.authCodes.some((entry) => entry.enabled)) return c.json({ error: 'At least one enabled auth code is required when requireAuth is enabled' }, 400);
    let saved: ClientDistributionConfig;
    try {
      saved = await saveClientDistribution(storage, candidate);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      logger.warn('routes', `Client auth code save failed: ${message}`);
      return c.json({ error: 'Failed to persist auth code.', code: 'client_auth_code_save_failed' }, 500);
    }
    await markOutputDirty();
    return c.json({ success: true, ...saved });
  });
  // ─── 背景设置公共接口（必须放在 /api/:key 之前以避免路由拦截） ────────
  app.get('/api/bg-settings', async (c) => {
    const raw = await storage.get(KV_BG_SETTINGS);
    if (!raw) return c.json({ type: 'default' });
    try {
      return c.json(JSON.parse(raw));
    } catch {
      return c.json({ type: 'default' });
    }
  });

  // ─── MacCMS API 代理（CF + Node）────────────────────────
  {
    const handleMacCMSApi = async (c: any) => {
      const baseUrl = await resolveBaseUrl(c);
      if (baseUrl instanceof Response) return baseUrl;
      const authResolved = await resolveOrRejectClientContext(c, baseUrl);
      if (authResolved.response) return authResolved.response;
      const authContext = authResolved.context!;
      const key = c.req.param('key');
      const raw = await storage.get(KV_MACCMS_SOURCES);
      const sources: MacCMSSourceEntry[] = raw ? JSON.parse(raw) : [];
      const source = sources.find((s) => s.key === key);

      if (!source) {
        return c.json({ error: 'Unknown MacCMS source' }, 404);
      }

      // 搜索请求：客户端以 wd 传关键词，需要按关键词过滤，避免逐字模糊匹配的噪声。
      const keyword = (c.req.query('wd') || '').trim();
      const isSearch = keyword.length > 0;
      const targetUrl = new URL(normalizeMacCMSUpstream(source.api));
      const reqUrl = new URL(c.req.url);
      reqUrl.searchParams.forEach((v, k) => targetUrl.searchParams.set(k, v));

      // 构造候选请求链：Node 优先走 edge（Vercel → CF），兜底直连
      const attempts: { label: string; url: string; headers: Record<string, string> }[] = [];

      if (config.platform === 'node') {
        const edgeRaw = await storage.get(KV_EDGE_PROXIES);
        if (edgeRaw) {
          const edge: EdgeProxyConfig = JSON.parse(edgeRaw);
          const encoded = encodeURIComponent(targetUrl.toString());
          if (edge.vercel) {
            attempts.push({
              label: 'vercel',
              url: `${edge.vercel.replace(/\/$/, '')}/api/proxy?url=${encoded}`,
              headers: {},
            });
          }
          if (edge.cf) {
            attempts.push({
              label: 'cf',
              url: `${edge.cf.replace(/\/$/, '')}/fetch-proxy?url=${encoded}`,
              headers: config.adminToken ? { Authorization: `Bearer ${config.adminToken}` } : {},
            });
          }
        }
      }

      attempts.push({ label: 'direct', url: targetUrl.toString(), headers: {} });

      let lastError = '';
      for (const { label, url, headers } of attempts) {
        try {
          const resp = await fetch(url, {
            headers: { 'User-Agent': 'okhttp/3.12.0', ...headers },
            signal: AbortSignal.timeout(8000),
          });
          if (!resp.ok) {
            lastError = `upstream ${resp.status}`;
            console.log(`[maccms-proxy] ${key} via ${label} fail: ${lastError}`);
            continue;
          }
          const text = await resp.text();
          let data: Record<string, unknown> | null = null;
          try {
            const parsed = JSON.parse(text) as unknown;
            data = parsed && typeof parsed === 'object' ? parsed as Record<string, unknown> : null;
          } catch {
            data = null;
          }
          if (!data) {
            // 上游回非 JSON（多为“暂不支持搜索”这类纯文本）：搜索请求直接返回空
            // 结果，避免客户端把它当成目录列表、搜出与关键词无关的内容。
            if (isSearch) {
              console.log(`[maccms-proxy] ${key} search unsupported via ${label}; returning empty`);
              return c.json(
                { code: 1, msg: '', page: 1, pagecount: 0, limit: 20, total: 0, list: [] },
                200,
                { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'public, max-age=300' },
              );
            }
            lastError = `upstream non-json via ${label}`;
            console.log(`[maccms-proxy] ${key} via ${label} fail: ${lastError}`);
            continue;
          }
          if (isSearch) data = filterMacCMSSearchResults(data, keyword);
          console.log(`[maccms-proxy] ${key} via ${label} ok`);
          return c.json(data, 200, {
            'Access-Control-Allow-Origin': '*',
            'Cache-Control': 'public, max-age=300',
          });
        } catch (error: unknown) {
          lastError = error instanceof Error ? error.message : String(error);
          console.log(`[maccms-proxy] ${key} via ${label} fail: ${lastError}`);
        }
      }

      return c.json({ error: lastError || 'All proxies failed' }, 502);
    };
    app.all('/api/:key', handleMacCMSApi);
    app.all('/auth/:code/api/:key', handleMacCMSApi);
  }

  // ─── JAR 代理 ─────────────────────────────────────────
  if (config.platform === 'cf') {
    // CF 版：用 CF Cache + KV 二进制缓存
    const failureScope = jarFailureScope(config);
    const handleCfJar = async (c: any) => {
      const baseUrl = await resolveBaseUrl(c);
      if (baseUrl instanceof Response) return baseUrl;
      const authResolved = await resolveOrRejectClientContext(c, baseUrl);
      if (authResolved.response) return authResolved.response;
      const rawKey = c.req.param('key');
      const key = normalizeJarRequestKey(rawKey);
      const expectedMd5 = isMd5Key(key) ? key : null;

      // 1. 查 CF Cache
      const cache = (caches as any).default as Cache;
      const cacheKey = new Request(c.req.url);
      const cached = await cache.match(cacheKey);
      if (cached) {
        if (cached.headers.get('X-TVBox-Jar-Validated') === '1') {
          clearJarFailure(failureScope, key);
          const cachedCopy = cached.clone();
          scheduleBackgroundTask(
            c,
            (async () => {
              // 命中已验证缓存也要补齐 KV 二进制，保证后续边缘未命中/预取校验
              // 时仍有持久化副本，而不是只留下 ready 标记。
              const existing = await storage.get(`${KV_JAR_BIN_PREFIX}${key}`);
              if (!existing) {
                const bytes = new Uint8Array(await cachedCopy.arrayBuffer());
                const validation = validateJarBytes(bytes, expectedMd5);
                if (!validation.valid) {
                  await removeJarReady(storage, key).catch(() => {});
                  return;
                }
                await storage.put(`${KV_JAR_BIN_PREFIX}${key}`, uint8ArrayToBase64(bytes));
              }
              await markJarReady(storage, key);
            })().catch(() => {}),
          );
          return cached;
        }
        const cachedBytes = new Uint8Array(await cached.arrayBuffer());
        const validation = validateJarBytes(cachedBytes, isMd5Key(key) ? key : null);
        if (validation.valid) {
          clearJarFailure(failureScope, key);
          const response = new Response(cachedBytes, {
            headers: {
              'Content-Type': 'application/octet-stream',
              'Cache-Control': `public, max-age=${isMd5Key(key) ? 86400 : 21600}`,
              'Access-Control-Allow-Origin': '*',
              'X-TVBox-Jar-Validated': '1',
            },
          });
          const cacheCopy = response.clone();
          scheduleBackgroundTask(
            c,
            (async () => {
              await storage.put(`${KV_JAR_BIN_PREFIX}${key}`, uint8ArrayToBase64(cachedBytes));
              await Promise.all([
                cache.put(cacheKey, cacheCopy),
                markJarReady(storage, key),
              ]);
            })().catch(() => {}),
          );
          return response;
        }
        console.log(`[jar-proxy] Rejected legacy cached JAR ${key}: zip=${validation.zipValid} md5=${validation.md5Verified}`);
        await cache.delete(cacheKey).catch(() => false);
        await removeJarReady(storage, key).catch(() => {});
      }

      const ttl = isMd5Key(key) ? 86400 : 21600; // MD5 key → 24h, URL hash → 6h
      const binaryHeaders = {
        'Content-Type': 'application/octet-stream',
        'Cache-Control': `public, max-age=${ttl}`,
        'Access-Control-Allow-Origin': '*',
        'X-TVBox-Jar-Validated': '1',
      };

      // 2. 优先读 KV 预缓存二进制。聚合阶段已预写入时，客户端无需等待慢上游。
      const binBase64 = await storage.get('jar_bin:' + key);
      if (binBase64) {
        try {
          const binary = base64ToUint8Array(binBase64);
          const validation = validateJarBytes(binary, expectedMd5);
          if (validation.valid) {
            clearJarFailure(failureScope, key);
            const response = new Response(binary, { headers: binaryHeaders });
            const cacheCopy = response.clone();
            scheduleBackgroundTask(
              c,
              Promise.all([
                cache.put(cacheKey, cacheCopy),
                markJarReady(storage, key),
              ]).then(() => undefined).catch(() => {}),
            );
            return response;
          }
          console.log(`[jar-proxy] Rejected cached JAR binary ${key}: zip=${validation.zipValid} md5=${validation.md5Verified}`);
          await removeJarReady(storage, key).catch(() => {});
        } catch (error: unknown) {
          console.log(`[jar-proxy] Invalid cached JAR binary ${key}: ${error instanceof Error ? error.message : error}`);
          await removeJarReady(storage, key).catch(() => {});
        }
      }

      const backoffSeconds = jarFailureRetrySeconds(failureScope, key);
      if (backoffSeconds > 0) {
        return jarFailureResponse(c, backoffSeconds);
      }

      // 3. 查 KV 原始 URL
      const originalUrl = await lookupJarUrl(key, storage);
      if (!originalUrl) {
        return c.json({ error: 'Unknown JAR key' }, 404, { 'Cache-Control': 'no-store' });
      }

      // 4. 回源必须带超时，避免上游卡住整个客户端启动。
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 7000);
      try {
        const resp = await fetch(originalUrl, {
          headers: { 'User-Agent': 'okhttp/3.12.0' },
          signal: controller.signal,
        });

        if (resp.ok) {
          const binary = new Uint8Array(await resp.arrayBuffer());
          const validation = validateJarBytes(binary, expectedMd5);
          if (validation.valid) {
            clearJarFailure(failureScope, key);
            const response = new Response(binary, { headers: binaryHeaders });
            const cacheCopy = response.clone();
            scheduleBackgroundTask(
              c,
              (async () => {
                // 必须先持久化二进制再标记 ready，避免 ready 索引指向空数据。
                await storage.put(`${KV_JAR_BIN_PREFIX}${key}`, uint8ArrayToBase64(binary));
                await Promise.all([
                  cache.put(cacheKey, cacheCopy),
                  markJarReady(storage, key),
                ]);
              })().catch(() => {}),
            );
            return response;
          }
          console.log(`[jar-proxy] Rejected origin JAR ${key}: zip=${validation.zipValid} md5=${validation.md5Verified}`);
          await removeJarReady(storage, key).catch(() => {});
          return jarFailureResponse(c, noteJarFailure(failureScope, key));
        }

        console.log(`[jar-proxy] Origin returned ${resp.status} for ${key}`);
      } catch (error: unknown) {
        console.log(`[jar-proxy] Origin fetch error for ${key}: ${error instanceof Error ? error.message : error}`);
      } finally {
        clearTimeout(timer);
      }

      return jarFailureResponse(c, noteJarFailure(failureScope, key));
    };
    app.get('/jar/:key', handleCfJar);
    app.get('/auth/:code/jar/:key', handleCfJar);
  } else {
    const failureScope = jarFailureScope(config);
    // Node.js 版：文件缓存。回源必须先完整读取并校验 ZIP/MD5，
    // 校验通过后原子写盘再返回，坏包不会污染缓存或下发给客户端。
    const fs = require('fs');
    const pathMod = require('path');
    const jarCacheDir = pathMod.resolve(process.env.DATA_DIR || pathMod.join(process.cwd(), 'data'), 'jars');
    if (!fs.existsSync(jarCacheDir)) fs.mkdirSync(jarCacheDir, { recursive: true });

    // 过期缓存可先返回、后台刷新。Render 保活实例上可避免每轮 TTL 到期后
    // 用户再次等待完整 JAR 下载。
    const backgroundRefreshes = new Map<string, Promise<void>>();
    const JAR_UPSTREAM_TIMEOUT_MS = 7000;
    function writeJarCacheAtomically(cachePath: string, bytes: Uint8Array): void {
      const tmpPath = `${cachePath}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`;
      try {
        fs.writeFileSync(tmpPath, Buffer.from(bytes));
        fs.renameSync(tmpPath, cachePath);
      } finally {
        try {
          if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
        } catch {}
      }
    }
    function readValidatedCachedJar(
      cachePath: string,
      expectedMd5: string | null,
    ): { state: 'missing' } | { state: 'invalid' } | { state: 'valid'; bytes: Uint8Array; mtimeMs: number } {
      if (!fs.existsSync(cachePath)) return { state: 'missing' };
      try {
        const stat = fs.statSync(cachePath);
        const bytes = new Uint8Array(fs.readFileSync(cachePath));
        if (validateJarBytes(bytes, expectedMd5).valid) {
          return { state: 'valid', bytes, mtimeMs: stat.mtimeMs };
        }
        fs.unlinkSync(cachePath);
        return { state: 'invalid' };
      } catch {
        try {
          if (fs.existsSync(cachePath)) fs.unlinkSync(cachePath);
        } catch {}
        return { state: 'invalid' };
      }
    }
    function refreshJarInBackground(
      key: string,
      originalUrl: string,
      cachePath: string,
      expectedMd5: string | null,
    ): void {
      if (backgroundRefreshes.has(key)) return;
      const task = (async () => {
        const resp = await fetch(originalUrl, {
          headers: { 'User-Agent': 'okhttp/3.12.0' },
          signal: AbortSignal.timeout(JAR_UPSTREAM_TIMEOUT_MS),
        });
        if (!resp.ok) throw new Error('HTTP ' + resp.status);
        const bytes = new Uint8Array(await resp.arrayBuffer());
        const validation = validateJarBytes(bytes, expectedMd5);
        if (!validation.valid) {
          throw new Error(`integrity check failed (zip=${validation.zipValid}, md5=${validation.md5Verified})`);
        }
        writeJarCacheAtomically(cachePath, bytes);
        console.log('[jar-proxy] Refreshed ' + key + '.jar (' + (bytes.byteLength / 1024).toFixed(1) + ' KB)');
      })()
        .catch((error: unknown) => {
          console.log('[jar-proxy] Background refresh error for ' + key + ': ' + (error instanceof Error ? error.message : error));
        })
        .finally(() => backgroundRefreshes.delete(key));
      backgroundRefreshes.set(key, task);
    }

    const handleNodeJar = async (c: any) => {
      const baseUrl = await resolveBaseUrl(c);
      if (baseUrl instanceof Response) return baseUrl;
      const authResolved = await resolveOrRejectClientContext(c, baseUrl);
      if (authResolved.response) return authResolved.response;
      const rawKey = c.req.param('key');
      const key = normalizeJarRequestKey(rawKey);
      const expectedMd5 = isMd5Key(key) ? key : null;

      const cachePath = pathMod.join(jarCacheDir, `${key}.jar`);
      const ttl = isMd5Key(key) ? 86400_000 : 21600_000;
      const cacheHeaders = {
        'Content-Type': 'application/octet-stream',
        'Cache-Control': `public, max-age=${ttl / 1000}`,
        'Access-Control-Allow-Origin': '*',
        'X-TVBox-Jar-Validated': '1',
      };

      // 文件缓存命中无需先查远端映射。启动预热/上一次请求写入后，这里直接
      // 返回本地字节，并异步补齐就绪索引。
      const cachedFile = readValidatedCachedJar(cachePath, expectedMd5);
      if (cachedFile.state === 'valid') {
        clearJarFailure(failureScope, key);
        void markJarReady(storage, key).catch(() => {});
        if (Date.now() - cachedFile.mtimeMs >= ttl) {
          void lookupJarUrl(key, storage).then((originalUrl) => {
            if (originalUrl) refreshJarInBackground(key, originalUrl, cachePath, expectedMd5);
          });
        }
        return new Response(cachedFile.bytes, { headers: cacheHeaders });
      }
      if (cachedFile.state === 'invalid') {
        console.log(`[jar-proxy] Removed invalid cached file for ${key}`);
        void removeJarReady(storage, key).catch(() => {});
      }

      const backoffSeconds = jarFailureRetrySeconds(failureScope, key);
      if (backoffSeconds > 0) {
        return jarFailureResponse(c, backoffSeconds);
      }

      const originalUrl = await lookupJarUrl(key, storage);
      if (!originalUrl) {
        return c.json({ error: 'Unknown JAR key' }, 404, { 'Cache-Control': 'no-store' });
      }

      try {
        const resp = await fetch(originalUrl, {
          headers: { 'User-Agent': 'okhttp/3.12.0' },
          signal: AbortSignal.timeout(JAR_UPSTREAM_TIMEOUT_MS),
        });
        if (!resp.ok) {
          console.log(`[jar-proxy] Origin returned ${resp.status} for ${key}`);
        } else {
          const bytes = new Uint8Array(await resp.arrayBuffer());
          const validation = validateJarBytes(bytes, expectedMd5);
          if (validation.valid) {
            clearJarFailure(failureScope, key);
            let persisted = false;
            try {
              writeJarCacheAtomically(cachePath, bytes);
              persisted = true;
            } catch (error: unknown) {
              console.log(`[jar-proxy] Cache write error for ${key}: ${error instanceof Error ? error.message : error}`);
            }
            // 写盘失败时仍可把已验证字节返回客户端，但不能标记 ready，
            // 否则后续预取会误以为本地已有可用文件而跳过。
            if (persisted) {
              void markJarReady(storage, key).catch(() => {});
            }
            console.log('[jar-proxy] Cached ' + key + '.jar (' + (bytes.byteLength / 1024).toFixed(1) + ' KB)');
            return new Response(bytes, { headers: cacheHeaders });
          }
          console.log(`[jar-proxy] Rejected origin JAR ${key}: zip=${validation.zipValid} md5=${validation.md5Verified}`);
          void removeJarReady(storage, key).catch(() => {});
        }
      } catch (error: unknown) {
        console.log(`[jar-proxy] Origin fetch error for ${key}: ${error instanceof Error ? error.message : error}`);
      }

      // 上游暂时失败时，过期文件仍可作为可用兜底。
      const fallbackFile = readValidatedCachedJar(cachePath, expectedMd5);
      if (fallbackFile.state === 'valid') {
        clearJarFailure(failureScope, key);
        void markJarReady(storage, key).catch(() => {});
        return new Response(fallbackFile.bytes, { headers: cacheHeaders });
      }

      return jarFailureResponse(c, noteJarFailure(failureScope, key));
    };
    app.get('/jar/:key', handleNodeJar);
    app.get('/auth/:code/jar/:key', handleNodeJar);
  }

  // ─── 直播源代理（CF / Node-Render 通用）────────────────
  {
    const emptyLiveSourceResponse = (state: string, headers: Record<string, string> = {}) => new Response('', {
      status: 200,
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-store',
        'Access-Control-Allow-Origin': '*',
        'X-Live-Source-State': state,
        ...headers,
      },
    });
    const LIVE_SOURCE_FILTER_VERSION = 2;

    /**
     * 分离模式下发的 /live/<key> 只读聚合阶段预构建文本。
     * 运行时绝不回源探测：上游抖动不能在客户端表现为 404/502 或数秒等待；
     * 缺失、失效或未就绪的入口统一返回 200 空文本，由应用端快速跳过。
     */
    const handleLiveSource = async (c: any) => {
      const baseUrl = await resolveBaseUrl(c);
      if (baseUrl instanceof Response) return baseUrl;
      const authResolved = await resolveOrRejectClientContext(c, baseUrl);
      if (authResolved.response) return authResolved.response;
      const authContext = authResolved.context!;
      const key = c.req.param('key');
      const isCfRuntime = config.platform === 'cf' && typeof caches !== 'undefined';
      const cache = isCfRuntime ? (caches as any).default as Cache : null;
      // Keep cache version independent of client auth prefixes; cache the root form only.
      // Cache keys include the manifest revision so a source that becomes blocked or
      // loses its prebuilt text cannot be served from an older cache entry.
      const [manifestRaw, runtimeRevisionRaw, distribution] = await Promise.all([
        storage.get(KV_LIVE_PROXY_MANIFEST),
        storage.get(KV_LIVE_RUNTIME_TXT_VERSION),
        loadLiveDistribution(storage),
      ]);
      // Old client URLs and edge cache entries must obey the same explicit
      // source blocks as root/auth configs and the aggregated live output.
      if ((distribution.blockedKeys || []).includes(key)) {
        return emptyLiveSourceResponse('blocked');
      }
      const manifest = parseLiveProxyManifest(manifestRaw);
      const manifestEntry = manifest?.entries.find((item) => item.key === key);
      const canDistributeManifestEntry = Boolean(manifestEntry && isLiveProxyEntryDistributable(manifestEntry));
      const manifestRevision = manifest
        ? `${manifest.version}:${manifestEntry?.checkedAt || manifest.signature || 'none'}`
        : 'none';
      // 测速表变化会推动统一输出重建并更新 runtime 版本；把它与清单修订号一起
      // 放入缓存键，确保成功/失败状态变化后不会继续命中旧的已筛文本。
      const runtimeRevision = runtimeRevisionRaw || 'none';
      const policyRevision = distribution.updatedAt || JSON.stringify(toLiveDistributionPolicy(distribution));
      const cacheRevision = `filter-${LIVE_SOURCE_FILTER_VERSION}:${runtimeRevision}:${manifestRevision}:${policyRevision}`;
      const cacheKey = cache
        ? new Request(`https://live-cache.internal/live/${encodeURIComponent(key)}?v=${encodeURIComponent(cacheRevision)}`)
        : null;
      if (!canDistributeManifestEntry) {
        // Manifest 是唯一资格来源：即使 KV 中残留旧 live:<key>/live_txt:<key>，
        // 已裁剪、未就绪或已被否决的 key 也绝不能继续下发。
        if (cacheKey) await cache!.delete(cacheKey);
        return emptyLiveSourceResponse(manifestEntry ? 'unavailable' : 'missing');
      }
      const cached = cacheKey ? await cache!.match(cacheKey) : undefined;
      if (cached) {
        const cachedText = await cached.clone().text();
        const headers = new Headers(cached.headers);
        headers.delete('content-length');
        headers.delete('content-encoding');
        headers.set('Cache-Control', 'public, max-age=60, stale-while-revalidate=300');
        headers.set('X-Live-Source-Cache', 'hit');
        // 缓存内容始终是已筛选文本；鉴权前缀只在返回客户端的最后一步添加。
        return new Response(applyAuthPrefixToProxyUrls(cachedText, authContext), { status: 200, headers });
      }

      const [source, prebuilt] = await Promise.all([
        lookupLiveSource(key, storage),
        storage.get(`${KV_LIVE_TEXT_PREFIX}${key}`),
      ]);
      if (!source || isBlockedLiveSource(source)) {
        if (source && isBlockedLiveSource(source)) {
          if (cacheKey) await cache!.delete(cacheKey);
          await removeLiveProxyEntry(key, storage);
        }
        return emptyLiveSourceResponse(source ? 'blocked' : 'missing');
      }

      if (!prebuilt || !prebuilt.trim() || !prebuilt.includes('#genre#')) {
        // 聚合阶段尚未准备好文本的入口不可下发；不回源、不报错，避免污染客户端体验。
        if (cacheKey) await cache!.delete(cacheKey);
        return emptyLiveSourceResponse('unavailable');
      }

      // 单源预构建文本只是候选池，不能直接下发。它与 /live 使用同一套
      // 当前 probeVersion、验真优先、后备保护、失败剔除、质量排序和条数上限。
      const channelSpeedMap = await loadChannelSpeedMap(storage);
      const channelLimit = toLiveDistributionPolicy(distribution).maxUrlsPerChannel;
      const verifiedGroups = applyChannelSpeedToGroups(
        parseLiveGroupsFromTxt(prebuilt),
        channelSpeedMap,
        undefined,
        channelLimit,
        {
          requirePlaybackVerification: true,
        },
      );
      const verifiedText = verifiedGroups.length > 0
        ? formatLiveGroupsAsTxt(verifiedGroups, channelLimit)
        : '';
      if (!verifiedText.trim() || !verifiedText.includes('#genre#')) {
        if (cache && cacheKey) {
          const cacheableEmpty = new Response('', {
            status: 200,
            headers: {
              'Content-Type': 'text/plain; charset=utf-8',
              'Cache-Control': 'public, max-age=60',
              'Access-Control-Allow-Origin': '*',
              'X-Live-Source-Filtered': '1',
              'X-Live-Source-Prebuild': '1',
              'X-Live-Source-State': 'unverified',
            },
          });
          scheduleBackgroundTask(c, cache.put(cacheKey, cacheableEmpty));
        }
        return emptyLiveSourceResponse('unverified', {
          'X-Live-Source-Filtered': '1',
          'X-Live-Source-Prebuild': '1',
        });
      }

      const cacheable = new Response(verifiedText, {
        status: 200,
        headers: {
          'Content-Type': 'text/plain; charset=utf-8',
          // 只缓存已筛选正文；版本化缓存键负责测速状态与清单变化时的失效。
          'Cache-Control': 'public, max-age=300',
          'Access-Control-Allow-Origin': '*',
          'X-Live-Source-Filtered': '1',
          'X-Live-Source-Prebuild': '1',
          'X-Live-Source-State': 'ready',
        },
      });
      if (cache && cacheKey) {
        scheduleBackgroundTask(c, cache.put(cacheKey, cacheable.clone()));
      }
      const headers = new Headers(cacheable.headers);
      headers.set('Cache-Control', 'public, max-age=60, stale-while-revalidate=300');
      headers.set('X-Live-Source-Cache', 'miss');
      return new Response(applyAuthPrefixToProxyUrls(verifiedText, authContext), {
        status: 200,
        headers,
      });
    };
    app.get('/live/:key', handleLiveSource);
    app.get('/lives/:key', handleLiveSource);
    app.get('/auth/:code/live/:key', handleLiveSource);
    app.get('/auth/:code/lives/:key', handleLiveSource);
  }
  // ─── 图片代理（CF 使用 Cache API，Node 直接回源）─────────
  {
    app.get('/img/*', async (c) => {
      // 从完整 URL 中提取原始图片地址（/img/ 之后的所有内容，含 query string）
      const fullUrl = c.req.url;
      const marker = '/img/';
      const markerIdx = fullUrl.indexOf(marker);
      const originalUrl = fullUrl.substring(markerIdx + marker.length);

      if (!originalUrl.startsWith('http://') && !originalUrl.startsWith('https://')) {
        return c.json({ error: 'Invalid image URL' }, 400);
      }

      // 1. 查 CF Cache（仅 CF 运行时）
      const cache = config.platform === 'cf' && typeof caches !== 'undefined'
        ? (caches as any).default as Cache
        : null;
      const cacheKey = cache ? new Request(c.req.url) : null;
      const cached = cacheKey ? await cache!.match(cacheKey) : undefined;
      if (cached) return cached;

      // 2. 回源拉取
      try {
        const resp = await fetch(originalUrl, {
          headers: { 'User-Agent': 'okhttp/3.12.0' },
        });

        if (!resp.ok) {
          return c.json({ error: `Origin returned ${resp.status}` }, 502);
        }

        // 3. 构建响应 + 异步写缓存
        const contentType = resp.headers.get('Content-Type') || 'image/jpeg';
        const response = new Response(resp.body, {
          headers: {
            'Content-Type': contentType,
            'Cache-Control': `public, max-age=${IMG_PROXY_TTL}`,
            'Access-Control-Allow-Origin': '*',
          },
        });

        if (cache && cacheKey) {
          scheduleBackgroundTask(c, cache.put(cacheKey, response.clone()));
        }
        return response;
      } catch (error: unknown) {
        const msg = error instanceof Error ? error.message : String(error);
        return c.json({ error: msg }, 502);
      }
    });
  }

  // ─── Live Sources Admin API ────────────────────────────
  app.get('/admin/lives', async (c) => {
    if (!verifyAdmin(c.req.raw, config)) {
      return c.json({ error: 'Unauthorized' }, 401);
    }
    const raw = await storage.get(KV_LIVE_SOURCES);
    const entries: LiveSourceEntry[] = raw ? JSON.parse(raw) : [];
    return c.json(entries.filter((entry) => !isBlockedLiveSource(entry)));
  });

  app.get('/admin/lives/export', async (c) => {
    if (!verifyAdmin(c.req.raw, config)) {
      return c.json({ error: 'Unauthorized' }, 401);
    }
    const raw = await storage.get(KV_LIVE_SOURCES);
    const entries: LiveSourceEntry[] = raw ? JSON.parse(raw) : [];
    return c.json(createSourceBackup('live-sources', entries.filter((entry) => !isBlockedLiveSource(entry))));
  });

  app.post('/admin/lives/import', async (c) => {
    if (!verifyAdmin(c.req.raw, config)) {
      return c.json({ error: 'Unauthorized' }, 401);
    }

    let body: { input?: string };
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON' }, 400);
    }

    const input = body.input?.trim();
    if (!input) return c.json({ error: 'input is required' }, 400);

    const raw = await storage.get(KV_LIVE_SOURCES);
    const entries: LiveSourceEntry[] = raw ? JSON.parse(raw) : [];
    const looksLikeBackup = input.startsWith('{') || input.startsWith('[');
    const listResult = parseSourceList(input);
    const namedInlineList = listResult.entries.some((entry) => entry.explicitName) || listResult.entries.length > 1;
    if (namedInlineList && !looksLikeBackup) {
      const existingUrls = new Set(entries.map((entry) => entry.url));
      const addedSources: string[] = [];
      let duplicates = listResult.duplicates;
      for (const parsedEntry of listResult.entries) {
        if (existingUrls.has(parsedEntry.url)) {
          duplicates++;
          continue;
        }
        const entry: LiveSourceEntry = { name: parsedEntry.name, url: parsedEntry.url };
        if (isBlockedLiveSource(entry)) continue;
        entries.push(entry);
        existingUrls.add(entry.url);
        addedSources.push(entry.url);
      }
      if (addedSources.length > 0) {
        await storage.put(KV_LIVE_SOURCES, JSON.stringify(entries));
        await markOutputDirty();
      }
      return c.json({ type: 'list', added: addedSources.length, duplicates, invalid: listResult.invalid, sources: addedSources });
    }

    let jsonText = input;
    let remoteWasFetched = false;
    if (/^https?:\/\//i.test(input)) {
      try {
        const resp = await fetch(input, {
          headers: {
            'Accept': 'application/json, text/plain, */*',
            'User-Agent': 'okhttp/3.12.0',
          },
        });
        if (!resp.ok) return c.json({ error: `Fetch failed: HTTP ${resp.status}` }, 502);
        jsonText = await resp.text();
        remoteWasFetched = true;
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        return c.json({ error: `Fetch failed: ${msg}` }, 502);
      }
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(jsonText);
    } catch {
      // 单行纯 URL 既可能是直播源，也可能是历史用法中的远程 TVBox 配置。
      // 若远程内容不是 JSON，则按直播源 URL 本身导入。
      if (!remoteWasFetched) return c.json({ error: 'Failed to parse JSON' }, 400);
      parsed = null;
    }

    const liveMismatch = backupTypeMismatch(parsed, 'live-sources');
    if (liveMismatch) {
      return c.json({ error: `Backup type mismatch: expected live-sources, got ${liveMismatch}` }, 400);
    }
    const backupItems = extractBackupItems(parsed, 'live-sources');
    if (backupItems) {
      parsed = backupItems;
    }
    const imported = parsed
      ? normalizeImportedLives(parsed)
      : (/^https?:\/\//i.test(input) ? [{ name: autoNameFromUrl(input), url: input }] : []);
    if (imported.length === 0) {
      return c.json({ error: 'No valid live sources found' }, 400);
    }

    const existingUrls = new Set(entries.map((entry) => entry.url));
    const seenImportedUrls = new Set<string>();
    const addedSources: string[] = [];
    let duplicates = 0;

    for (const entry of imported) {
      if (existingUrls.has(entry.url) || seenImportedUrls.has(entry.url)) {
        duplicates++;
        continue;
      }
      seenImportedUrls.add(entry.url);
      existingUrls.add(entry.url);
      entries.push(entry);
      addedSources.push(entry.url);
    }

    if (addedSources.length > 0) {
      await storage.put(KV_LIVE_SOURCES, JSON.stringify(entries));
      await markOutputDirty();
    }

    return c.json({ added: addedSources.length, duplicates, sources: addedSources });
  });

  app.post('/admin/lives', async (c) => {
    if (!verifyAdmin(c.req.raw, config)) {
      return c.json({ error: 'Unauthorized' }, 401);
    }

    let body: { name?: string; url?: string };
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON' }, 400);
    }

    const url = body.url?.trim();
    if (!url) return c.json({ error: 'URL is required' }, 400);

    try {
      new URL(url);
    } catch {
      return c.json({ error: 'Invalid URL format' }, 400);
    }

    const name = body.name?.trim() || autoNameFromUrl(url);
    if (isBlockedLiveSource({ name, url })) {
      return c.json({ error: 'This live source is blocked by policy' }, 400);
    }
    const raw = await storage.get(KV_LIVE_SOURCES);
    const entries: LiveSourceEntry[] = raw ? JSON.parse(raw) : [];

    if (entries.some((e) => e.url === url)) {
      return c.json({ error: 'Live source already exists' }, 409);
    }

    entries.push({ name, url });
    await storage.put(KV_LIVE_SOURCES, JSON.stringify(entries));
    await markOutputDirty();

    return c.json({ success: true });
  });

  app.delete('/admin/lives', async (c) => {
    if (!verifyAdmin(c.req.raw, config)) {
      return c.json({ error: 'Unauthorized' }, 401);
    }

    let body: { url?: string };
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON' }, 400);
    }

    const url = body.url?.trim();
    if (!url) return c.json({ error: 'URL is required' }, 400);

    const raw = await storage.get(KV_LIVE_SOURCES);
    const entries: LiveSourceEntry[] = raw ? JSON.parse(raw) : [];
    const filtered = entries.filter((e) => e.url !== url);
    await storage.put(KV_LIVE_SOURCES, JSON.stringify(filtered));
    await markOutputDirty();

    return c.json({ success: true });
  });

  app.put('/admin/lives', async (c) => {
    if (!verifyAdmin(c.req.raw, config)) {
      return c.json({ error: 'Unauthorized' }, 401);
    }

    let body: { oldUrl?: string; name?: string; url?: string };
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON' }, 400);
    }

    const oldUrl = body.oldUrl?.trim();
    if (!oldUrl) return c.json({ error: 'Old URL is required' }, 400);

    const url = body.url?.trim();
    if (!url) return c.json({ error: 'URL is required' }, 400);

    try {
      new URL(url);
    } catch {
      return c.json({ error: 'Invalid URL format' }, 400);
    }

    const name = body.name?.trim() || autoNameFromUrl(url);
    if (isBlockedLiveSource({ name, url })) {
      return c.json({ error: 'This live source is blocked by policy' }, 400);
    }
    const raw = await storage.get(KV_LIVE_SOURCES);
    const entries: LiveSourceEntry[] = raw ? JSON.parse(raw) : [];

    const index = entries.findIndex((e) => e.url === oldUrl);
    if (index === -1) {
      return c.json({ error: 'Live source not found' }, 404);
    }

    // 确保修改后的新 URL 不与其它已有直播源的 URL 冲突
    if (entries.some((e, idx) => idx !== index && e.url === url)) {
      return c.json({ error: 'Live source already exists' }, 409);
    }

    const entry = entries[index];
    entry.name = name;
    entry.url = url;

    await storage.put(KV_LIVE_SOURCES, JSON.stringify(entries));
    await markOutputDirty();

    return c.json({ success: true });
  });

  app.post('/admin/lives/toggle', async (c) => {
    if (!verifyAdmin(c.req.raw, config)) {
      return c.json({ error: 'Unauthorized' }, 401);
    }

    let body: { url?: string; disabled?: boolean };
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON' }, 400);
    }

    const url = body.url?.trim();
    if (!url) return c.json({ error: 'URL is required' }, 400);

    const raw = await storage.get(KV_LIVE_SOURCES);
    const entries: LiveSourceEntry[] = raw ? JSON.parse(raw) : [];
    const entry = entries.find((e) => e.url === url);
    if (!entry) return c.json({ error: 'Source not found' }, 404);
    if (!body.disabled && isBlockedLiveSource(entry)) {
      return c.json({ error: 'This live source is blocked by policy' }, 400);
    }

    entry.disabled = !!body.disabled;
    await storage.put(KV_LIVE_SOURCES, JSON.stringify(entries));
    await markOutputDirty();

    return c.json({ success: true, disabled: entry.disabled });
  });

  // ─── MacCMS Admin API ─────────────────────────────────
  app.get('/admin/maccms', async (c) => {
    if (!verifyAdmin(c.req.raw, config)) {
      return c.json({ error: 'Unauthorized' }, 401);
    }
    const raw = await storage.get(KV_MACCMS_SOURCES);
    const sources: MacCMSSourceEntry[] = raw ? JSON.parse(raw) : [];
    return c.json(sources);
  });

  app.get('/admin/maccms/export', async (c) => {
    if (!verifyAdmin(c.req.raw, config)) {
      return c.json({ error: 'Unauthorized' }, 401);
    }
    const raw = await storage.get(KV_MACCMS_SOURCES);
    const sources: MacCMSSourceEntry[] = raw ? JSON.parse(raw) : [];
    return c.json(createSourceBackup('maccms-sources', sources));
  });

  app.post('/admin/maccms/import', async (c) => {
    if (!verifyAdmin(c.req.raw, config)) {
      return c.json({ error: 'Unauthorized' }, 401);
    }

    let body: { input?: string };
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON' }, 400);
    }

    const input = body.input?.trim();
    if (!input) return c.json({ error: 'input is required' }, 400);

    const raw = await storage.get(KV_MACCMS_SOURCES);
    const sources: MacCMSSourceEntry[] = raw ? JSON.parse(raw) : [];
    const existingKeys = new Set(sources.map((source) => source.key));
    const existingApis = new Set(sources.map((source) => source.api));
    const addedSources: string[] = [];
    let duplicates = 0;
    let invalid: unknown[] = [];

    const listResult = parseSourceList(input);
    const looksLikeBackup = input.startsWith('{') || input.startsWith('[');
    const singleLineDirectSource = !input.includes('\n') && listResult.entries.length === 1 && listResult.invalid.length === 0 && /^https?:\/\//i.test(input);
    const listMode = !looksLikeBackup && (input.includes('\n') || singleLineDirectSource || listResult.entries.some((entry) => entry.explicitName));
    let imported: MacCMSSourceEntry[] = [];
    if (listMode) {
      invalid = listResult.invalid;
      duplicates = listResult.duplicates;
      const usedKeys = new Set(existingKeys);
      for (const parsedEntry of listResult.entries) {
        imported.push({
          key: macCMSKeyFromUrl(parsedEntry.url, usedKeys),
          name: parsedEntry.name,
          api: parsedEntry.url,
        });
      }
    } else {
      let jsonText = input;
      if (/^https?:\/\//i.test(input)) {
        try {
          const resp = await fetch(input, {
            headers: {
              'Accept': 'application/json, text/plain, */*',
              'User-Agent': 'okhttp/3.12.0',
            },
          });
          if (!resp.ok) return c.json({ error: `Fetch failed: HTTP ${resp.status}` }, 502);
          jsonText = await resp.text();
        } catch (err: unknown) {
          const msg = err instanceof Error ? err.message : String(err);
          return c.json({ error: `Fetch failed: ${msg}` }, 502);
        }
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(jsonText);
      } catch {
        return c.json({ error: 'Failed to parse JSON' }, 400);
      }
      const mcMismatch = backupTypeMismatch(parsed, 'maccms-sources');
      if (mcMismatch) {
        return c.json({ error: `Backup type mismatch: expected maccms-sources, got ${mcMismatch}` }, 400);
      }
      const backupItems = extractBackupItems(parsed, 'maccms-sources');
      imported = normalizeImportedMacCMS(backupItems || parsed);
      if (imported.length === 0) {
        return c.json({ error: 'No valid MacCMS sources found' }, 400);
      }
    }

    for (const entry of imported) {
      if (existingKeys.has(entry.key) || existingApis.has(entry.api)) {
        duplicates++;
        continue;
      }
      existingKeys.add(entry.key);
      existingApis.add(entry.api);
      sources.push(entry);
      addedSources.push(entry.key);
    }

    if (addedSources.length > 0) {
      await storage.put(KV_MACCMS_SOURCES, JSON.stringify(sources));
      await markOutputDirty();
    }

    return c.json({
      type: listMode ? 'list' : 'backup',
      added: addedSources.length,
      duplicates,
      invalid,
      sources: addedSources,
    });
  });
  app.post('/admin/maccms', async (c) => {
    if (!verifyAdmin(c.req.raw, config)) {
      return c.json({ error: 'Unauthorized' }, 401);
    }

    let body: MacCMSSourceEntry | MacCMSSourceEntry[];
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON' }, 400);
    }

    const newEntries = Array.isArray(body) ? body : [body];

    // 验证字段
    for (const entry of newEntries) {
      if (!entry.key?.trim() || !entry.name?.trim() || !entry.api?.trim()) {
        return c.json({ error: 'Each entry requires key, name, and api' }, 400);
      }
      try {
        new URL(entry.api);
      } catch {
        return c.json({ error: `Invalid URL: ${entry.api}` }, 400);
      }
    }

    const raw = await storage.get(KV_MACCMS_SOURCES);
    const sources: MacCMSSourceEntry[] = raw ? JSON.parse(raw) : [];
    const existingKeys = new Set(sources.map((s) => s.key));

    let added = 0;
    for (const entry of newEntries) {
      if (!existingKeys.has(entry.key)) {
        sources.push({ key: entry.key.trim(), name: entry.name.trim(), api: entry.api.trim() });
        existingKeys.add(entry.key);
        added++;
      }
    }

    await storage.put(KV_MACCMS_SOURCES, JSON.stringify(sources));
    await markOutputDirty();
    return c.json({ success: true, added, total: sources.length });
  });

  app.delete('/admin/maccms', async (c) => {
    if (!verifyAdmin(c.req.raw, config)) {
      return c.json({ error: 'Unauthorized' }, 401);
    }

    let body: { key?: string };
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON' }, 400);
    }

    const key = body.key?.trim();
    if (!key) return c.json({ error: 'key is required' }, 400);

    const raw = await storage.get(KV_MACCMS_SOURCES);
    const sources: MacCMSSourceEntry[] = raw ? JSON.parse(raw) : [];
    const filtered = sources.filter((s) => s.key !== key);
    await storage.put(KV_MACCMS_SOURCES, JSON.stringify(filtered));
    await markOutputDirty();

    return c.json({ success: true });
  });

  app.put('/admin/maccms', async (c) => {
    if (!verifyAdmin(c.req.raw, config)) {
      return c.json({ error: 'Unauthorized' }, 401);
    }

    let body: { oldKey?: string; key?: string; name?: string; api?: string };
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON' }, 400);
    }

    const oldKey = body.oldKey?.trim();
    if (!oldKey) return c.json({ error: 'Old Key is required' }, 400);

    const key = body.key?.trim();
    const name = body.name?.trim();
    const api = body.api?.trim();

    if (!key || !name || !api) {
      return c.json({ error: 'key, name, and api are required' }, 400);
    }

    try {
      new URL(api);
    } catch {
      return c.json({ error: `Invalid URL: ${api}` }, 400);
    }

    const raw = await storage.get(KV_MACCMS_SOURCES);
    const sources: MacCMSSourceEntry[] = raw ? JSON.parse(raw) : [];

    const index = sources.findIndex((s) => s.key === oldKey);
    if (index === -1) {
      return c.json({ error: 'MacCMS Source not found' }, 404);
    }

    // 确保修改后的新 Key 不与其它已有 MacCMS 源冲突
    if (sources.some((s, idx) => idx !== index && s.key === key)) {
      return c.json({ error: 'MacCMS Key already exists' }, 409);
    }

    const entry = sources[index];
    entry.key = key;
    entry.name = name;
    entry.api = api;

    await storage.put(KV_MACCMS_SOURCES, JSON.stringify(sources));
    await markOutputDirty();

    return c.json({ success: true });
  });

  app.post('/admin/maccms/toggle', async (c) => {
    if (!verifyAdmin(c.req.raw, config)) {
      return c.json({ error: 'Unauthorized' }, 401);
    }

    let body: { key?: string; disabled?: boolean };
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON' }, 400);
    }

    const key = body.key?.trim();
    if (!key) return c.json({ error: 'key is required' }, 400);

    const raw = await storage.get(KV_MACCMS_SOURCES);
    const sources: MacCMSSourceEntry[] = raw ? JSON.parse(raw) : [];
    const entry = sources.find((s) => s.key === key);
    if (!entry) return c.json({ error: 'Source not found' }, 404);

    entry.disabled = !!body.disabled;
    await storage.put(KV_MACCMS_SOURCES, JSON.stringify(sources));
    await markOutputDirty();

    return c.json({ success: true, disabled: entry.disabled });
  });

  app.post('/admin/maccms/validate', async (c) => {
    if (!verifyAdmin(c.req.raw, config)) {
      return c.json({ error: 'Unauthorized' }, 401);
    }

    let body: { api?: string };
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON' }, 400);
    }

    const api = body.api?.trim();
    if (!api) return c.json({ error: 'api is required' }, 400);

    const ok = await validateMacCMS(api, config.siteTimeoutMs);
    return c.json({ api, valid: ok });
  });

  // ─── Config Editor 页面 ─────────────────────────────────
  app.get('/admin/config-editor', (c) => {
    return c.html(configEditorHtml);
  });

  // ─── Config Editor API ─────────────────────────────────
  app.get('/admin/config-data', async (c) => {
    if (!verifyAdmin(c.req.raw, config)) {
      return c.json({ error: 'Unauthorized' }, 401);
    }

    // 管理页需要看到“所有历史源”，包括被黑名单屏蔽的源，因此列表数据以
    // 黑名单过滤前的完整快照为主。候选资格、屏蔽状态和最终是否真实下发
    // 分别通过 inFinal / blocked / inQualityPool 字段计算，避免把完整快照的
    // 源数量误当成最终下发数量。
    const full = await storage.get(KV_MERGED_CONFIG_FULL);
    const finalRaw = await storage.get(KV_MERGED_CONFIG);
    const listingRaw = full || finalRaw;
    if (!listingRaw) {
      return c.json({ sites: [], parses: [], lives: [] });
    }

    let listingParsed: TVBoxConfig;
    let finalParsed: TVBoxConfig;
    try {
      listingParsed = JSON.parse(listingRaw);
      finalParsed = finalRaw ? JSON.parse(finalRaw) : listingParsed;
    } catch {
      return c.json({ error: 'Config parse error' }, 500);
    }

    const blacklist = await loadBlacklist(storage);
    const siteSet = new Set(blacklist.sites);
    const parseSet = new Set(blacklist.parses);
    const liveSet = new Set(blacklist.lives);

    // 搜索页必须使用与搜索配额、质量池完全相同的候选集合。
    // JS HTTP 入口参与服务端可达性/速度分级；只有确定性 unusable 不下发，
    // timeout/transient 仍作为低优先级后备保留。
    const qualityPool = await loadQualityPool(storage);
    const qualityPoolHealth = getQualityPoolHealth(qualityPool);
    const qualityEntryMap = new Map(
      (qualityPool?.entries || []).map(entry => [entry.key, entry]),
    );
    const qualityRank = new Map<string, number>();
    (qualityPool?.entries || []).forEach((entry, index) => {
      if (!qualityRank.has(entry.key)) qualityRank.set(entry.key, index + 1);
    });
    const qualityPoolKeySet = qualityPoolHealth.state === 'fresh' || qualityPoolHealth.state === 'stale'
      ? qualityPoolKeysFromPool(qualityPool)
      : new Set<string>();
    const mergedCandidateSites = mergeSiteObjects(
      [...(listingParsed.sites || []), ...(finalParsed.sites || [])],
      await loadFullCandidateSites(),
    );
    const finalKeys = new Set((finalParsed.sites || []).map(site => site.key));

    const qualityReason = (site: TVBoxSite, blocked: boolean, inRuntimePool: boolean): string => {
      if (blocked) return 'blocked';
      const entry = qualityEntryMap.get(site.key);
      if (entry?.grade === 'unusable') return 'unusable';
      if (qualityPoolHealth.state === 'expired' || qualityPoolHealth.state === 'unavailable') {
        return 'quality-pool-expired';
      }
      if (site.searchable !== 1) return 'not-searchable';
      if (!entry) return 'not-in-quality-pool';
      if (!inRuntimePool) return 'not-in-quality-pool';
      return '';
    };

    // 预编译正则规则用于标记 regexBlocked。
    const activeRegexRules = blacklist.regexRules.filter(r => r.enabled);
    const compiledRegex: Array<{ re: RegExp; field: string }> = [];
    for (const rule of activeRegexRules) {
      try { compiledRegex.push({ re: new RegExp(rule.pattern, 'i'), field: rule.field }); } catch { /* skip */ }
    }
    const overrideSet = new Set(blacklist.regexBlockOverrides);
    const liveOverrideSet = new Set(blacklist.regexLiveBlockOverrides);

    // Build sites with fingerprint + blocked status + group.
    const sites = [];
    const seenSiteKeys = new Set<string>();
    for (const site of mergedCandidateSites) {
      if (seenSiteKeys.has(site.key)) continue;
      seenSiteKeys.add(site.key);
      const fp = await siteFingerprint(site);
      const api = site.api || '';
      let group = '其他';
      if (api.startsWith('csp_') || api.startsWith('py_') || api.startsWith('js_')) {
        group = api;
      } else if (api.startsWith('http')) {
        try { group = '远程: ' + new URL(api).hostname; } catch { group = '远程源'; }
      }
      const fpBlocked = siteSet.has(fp);
      let regexBlocked = false;
      let regexPattern = '';
      if (!overrideSet.has(site.name || '')) {
        for (const { re, field } of compiledRegex) {
          const value = String((site as unknown as Record<string, unknown>)[field] || '');
          if (re.test(value)) { regexBlocked = true; regexPattern = re.source; break; }
        }
      }
      const manualBlocked = fpBlocked;
      const blocked = manualBlocked || regexBlocked;
      const entry = qualityEntryMap.get(site.key);
      // Pool membership is independent of the blacklist: blocked sources stay
      // in the ledger so the admin can unblock them without a re-aggregation.
      const inQualityPool = site.searchable === 1 && qualityPoolKeySet.has(site.key) && !!entry;
      const inRuntimePool = !blocked && inQualityPool;
      const inFinal = finalKeys.has(site.key) || inRuntimePool;
      const sourceCategory = classifySearchSource(site);
      const isJs = sourceCategory === 'js';
      const isJar = sourceCategory === 'jar';
      sites.push({
        ...site,
        fingerprint: fp,
        blocked,
        manualBlocked,
        regexBlocked,
        regexPattern,
        group,
        inFinal,
        sourceCategory,
        isJs,
        isJar,
        inQualityPool,
        qualityRank: qualityRank.get(site.key) ?? null,
        qualityScore: entry?.qualityScore ?? (entry ? qualityScoreForEntry(entry) : null),
        qualityConfidence: entry?.qualityConfidence ?? null,
        qualityGrade: entry?.grade ?? null,
        qualityUpdatedAt: qualityPool?.updatedAt ?? null,
        qualityReason: inQualityPool ? undefined : qualityReason(site, blocked, inRuntimePool),
      });
    }

    const parses = (listingParsed.parses || []).map(p => ({
      ...p,
      blocked: parseSet.has(p.url),
    }));

    const lives = (listingParsed.lives || []).map(l => {
      const url = l.url || l.api || '';
      const manualBlocked = !!url && liveSet.has(url);
      let regexBlocked = false;
      let regexPattern = '';
      if (!liveOverrideSet.has(url)) {
        for (const { re, field } of compiledRegex) {
          const value = field === 'api'
            ? (l.api || l.url || '')
            : (field === 'name' ? (l.name || '') : '');
          if (value && re.test(value)) {
            regexBlocked = true;
            regexPattern = re.source;
            break;
          }
        }
      }
      return {
        ...l,
        blocked: manualBlocked || regexBlocked,
        manualBlocked,
        regexBlocked,
        regexPattern,
      };
    });

    const siteByKey = new Map(sites.map(site => [site.key, site]));
    // Preserve the persisted quality order. This is the single source order
    // used by both simple total limits and per-category limits.
    const qualityPoolKeys = (qualityPool?.entries || [])
      .filter(entry => siteByKey.get(entry.key)?.inQualityPool === true)
      .map(entry => entry.key);
    // The selectable/distributable set is the pool minus explicit blacklist
    // entries. Keep both keys and category counts so the UI never derives one
    // contract from the other.
    const distributablePoolKeys = qualityPoolKeys.filter(key => siteByKey.get(key)?.blocked !== true);
    const searchableKeys = sites
      .filter(site => site.inFinal && !site.blocked && site.searchable === 1)
      .map(site => site.key);
    const searchableCategoryCounts: Record<string, number> = {};
    const qualityPoolCategoryCounts: Record<string, number> = {};
    const distributablePoolCategoryCounts: Record<string, number> = {};
    const distributableCategoryCounts: Record<string, number> = {};
    for (const category of SEARCH_SOURCE_CATEGORIES) {
      searchableCategoryCounts[category] = 0;
      qualityPoolCategoryCounts[category] = 0;
      distributablePoolCategoryCounts[category] = 0;
      distributableCategoryCounts[category] = 0;
    }
    for (const site of sites) {
      if (site.inQualityPool !== true) continue;
      const category = site.sourceCategory || 'other';
      qualityPoolCategoryCounts[category] = (qualityPoolCategoryCounts[category] || 0) + 1;
      if (!site.blocked) {
        distributablePoolCategoryCounts[category] = (distributablePoolCategoryCounts[category] || 0) + 1;
      }
    }
    for (const site of sites) {
      if (!site.inFinal || site.blocked) continue;
      const category = site.sourceCategory || 'other';
      // 类型限制作用于全部可下发站点；JAR/扩展即使不可搜索也必须计入，
      // 否则前端会显示 0 个可用，但服务端仍可能保留它们。
      distributableCategoryCounts[category] = (distributableCategoryCounts[category] || 0) + 1;
      if (site.searchable !== 1) continue;
      searchableCategoryCounts[category] = (searchableCategoryCounts[category] || 0) + 1;
    }

    return c.json({
      sites,
      parses,
      lives,
      searchQuality: {
        qualityPoolCount: qualityPoolKeys.length,
        distributablePoolCount: distributablePoolKeys.length,
        blockedPoolCount: qualityPoolKeys.length - distributablePoolKeys.length,
        searchableCount: searchableKeys.length,
        assessedSourceCount: qualityPool?.total ?? 0,
        qualityPoolHealth,
        qualityPoolKeys,
        distributablePoolKeys,
        qualityPoolCategoryCounts,
        distributablePoolCategoryCounts,
        searchableCategoryCounts,
        distributableCategoryCounts,
      },
    });
  });

  app.post('/admin/blacklist', async (c) => {
    if (!verifyAdmin(c.req.raw, config)) {
      return c.json({ error: 'Unauthorized' }, 401);
    }

    let body: { type?: string; id?: string };
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON' }, 400);
    }

    const { type, id } = body;
    if (!type || !id) return c.json({ error: 'type and id are required' }, 400);
    if (!['sites', 'parses', 'lives'].includes(type)) {
      return c.json({ error: 'type must be sites, parses, or lives' }, 400);
    }

    const blacklist = await loadBlacklist(storage);
    const list = blacklist[type as keyof typeof blacklist] as string[];
    if (!list.includes(id)) {
      list.push(id);
    }
    await saveBlacklist(storage, blacklist);
    if (type === 'lives') await syncLiveBlacklist([id], true);
    await markOutputDirty();
    await patchMergedConfig();

    return c.json({ success: true });
  });

  app.post('/admin/blacklist/batch', async (c) => {
    if (!verifyAdmin(c.req.raw, config)) {
      return c.json({ error: 'Unauthorized' }, 401);
    }

    let body: { type?: string; ids?: string[] };
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON' }, 400);
    }

    const { type, ids } = body;
    if (!type || !Array.isArray(ids) || ids.length === 0) {
      return c.json({ error: 'type and ids[] are required' }, 400);
    }
    if (ids.length > 500) {
      return c.json({ error: 'Too many ids (max 500)' }, 400);
    }
    if (!['sites', 'parses', 'lives'].includes(type)) {
      return c.json({ error: 'type must be sites, parses, or lives' }, 400);
    }

    const blacklist = await loadBlacklist(storage);
    const list = blacklist[type as keyof typeof blacklist] as string[];
    let added = 0;
    for (const id of ids) {
      if (typeof id === 'string' && !list.includes(id)) {
        list.push(id);
        added++;
      }
    }
    await saveBlacklist(storage, blacklist);
    if (type === 'lives') await syncLiveBlacklist(ids, true);
    await markOutputDirty();
    await patchMergedConfig();

    return c.json({ success: true, added });
  });

  app.post('/admin/blacklist/batch-delete', async (c) => {
    if (!verifyAdmin(c.req.raw, config)) {
      return c.json({ error: 'Unauthorized' }, 401);
    }

    let body: { type?: string; ids?: string[]; regexNames?: string[]; regexLiveUrls?: string[] };
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON' }, 400);
    }

    const { type, ids, regexNames, regexLiveUrls } = body;
    if (!type || !Array.isArray(ids) || ids.length === 0) {
      return c.json({ error: 'type and ids[] are required' }, 400);
    }
    if (ids.length > 500) {
      return c.json({ error: 'Too many ids (max 500)' }, 400);
    }
    if (!['sites', 'parses', 'lives'].includes(type)) {
      return c.json({ error: 'type must be sites, parses, or lives' }, 400);
    }

    const blacklist = await loadBlacklist(storage);
    const key = type as keyof typeof blacklist;
    const idSet = new Set(ids.filter((id): id is string => typeof id === 'string'));
    const before = (blacklist[key] as string[]).length;
    (blacklist[key] as string[]) = (blacklist[key] as string[]).filter((v: string) => !idSet.has(v));
    const removed = before - (blacklist[key] as string[]).length;

    // 正则命中的站点不在 sites 黑名单中；恢复时写入 override，阻止同一
    // 条规则再次命中。这样“恢复”与“再次屏蔽”都能从编辑器闭环完成。
    let overridesAdded = 0;
    if (type === 'sites' && Array.isArray(regexNames)) {
      const overrideSet = new Set(blacklist.regexBlockOverrides);
      for (const name of regexNames) {
        if (typeof name === 'string' && name && !overrideSet.has(name)) {
          overrideSet.add(name);
          overridesAdded++;
        }
      }
      blacklist.regexBlockOverrides = [...overrideSet];
    }
    if (type === 'lives' && Array.isArray(regexLiveUrls)) {
      const liveOverrideSet = new Set(blacklist.regexLiveBlockOverrides);
      for (const url of regexLiveUrls) {
        if (typeof url === 'string' && url && !liveOverrideSet.has(url)) {
          liveOverrideSet.add(url);
          overridesAdded++;
        }
      }
      blacklist.regexLiveBlockOverrides = [...liveOverrideSet];
    }

    await saveBlacklist(storage, blacklist);
    if (type === 'lives') await syncLiveBlacklist(ids, false);
    await markOutputDirty();
    await patchMergedConfig();

    return c.json({ success: true, removed, overridesAdded });
  });

  app.delete('/admin/blacklist', async (c) => {
    if (!verifyAdmin(c.req.raw, config)) {
      return c.json({ error: 'Unauthorized' }, 401);
    }

    let body: { type?: string; id?: string; regexName?: string; regexLiveUrl?: string };
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON' }, 400);
    }

    const { type, id, regexName, regexLiveUrl } = body;
    if (!type || !id) return c.json({ error: 'type and id are required' }, 400);
    if (!['sites', 'parses', 'lives'].includes(type)) {
      return c.json({ error: 'type must be sites, parses, or lives' }, 400);
    }

    const blacklist = await loadBlacklist(storage);
    const key = type as keyof typeof blacklist;
    (blacklist[key] as string[]) = (blacklist[key] as string[]).filter((v: string) => v !== id);
    if (type === 'sites' && typeof regexName === 'string' && regexName) {
      const overrideSet = new Set(blacklist.regexBlockOverrides);
      overrideSet.add(regexName);
      blacklist.regexBlockOverrides = [...overrideSet];
    }
    if (type === 'lives' && typeof regexLiveUrl === 'string' && regexLiveUrl) {
      const liveOverrideSet = new Set(blacklist.regexLiveBlockOverrides);
      liveOverrideSet.add(regexLiveUrl);
      blacklist.regexLiveBlockOverrides = [...liveOverrideSet];
    }
    await saveBlacklist(storage, blacklist);
    if (type === 'lives') await syncLiveBlacklist([id], false);
    await markOutputDirty();
    await patchMergedConfig();

    return c.json({ success: true });
  });

  // ─── 黑名单变更后实时 patch merged_config ──────────────
  async function syncLiveBlacklist(ids: string[], blocked: boolean): Promise<void> {
    const sources = await listAllLiveProxyEntries(storage);
    const identifiers = new Set(ids);
    const pointerKeys = new Set<string>();
    for (const id of ids) {
      try {
        const match = new URL(id, 'https://live.internal').pathname.match(/\/(?:auth\/[^/]+\/)?lives?\/([^/]+)\/?$/);
        if (match) pointerKeys.add(decodeURIComponent(match[1]));
      } catch { /* Ignore malformed historical pointers. */ }
    }
    const matchingKeys = sources.filter((source) => identifiers.has(source.url)
      || identifiers.has(source.key) || pointerKeys.has(source.key)).map((source) => source.key);
    if (matchingKeys.length === 0) return;
    const current = await loadLiveDistribution(storage);
    const keys = new Set(current.blockedKeys || []);
    for (const key of matchingKeys) {
      if (blocked) keys.add(key); else keys.delete(key);
    }
    await saveLiveDistribution(storage, { blockedKeys: [...keys] });
    await rebuildLiveOutputSafe('live-blacklist-change');
  }

  async function patchMergedConfig(): Promise<void> {
    const fullRaw = await storage.get(KV_MERGED_CONFIG_FULL);
    if (!fullRaw) return;
    const blacklist = await loadBlacklist(storage);
    const hasBlacklist = blacklist.sites.length > 0 || blacklist.parses.length > 0 || blacklist.lives.length > 0 || blacklist.regexRules.some(r => r.enabled);

    let result: TVBoxConfig;
    if (!hasBlacklist) {
      result = JSON.parse(fullRaw);
    } else {
      const fullConfig: TVBoxConfig = JSON.parse(fullRaw);
      const { config: filtered } = await applyBlacklist(fullConfig, blacklist);
      result = filtered;
    }

    // 保留当前已合并的 Native lives（避免回退到 FongMi 格式）
    const currentRaw = await storage.get(KV_MERGED_CONFIG);
    if (currentRaw) {
      try {
        const current: TVBoxConfig = JSON.parse(currentRaw);
        if (Array.isArray(current.lives) && current.lives.length > 0 && current.lives[0]?.group) {
          result.lives = current.lives;
        }
      } catch { /* ignore parse error */ }
    }

    // 重新应用 JAR proxy rewrite（与 aggregator Step 7 一致）
    result = await rewriteJarUrls(result, BASE_URL_PLACEHOLDER, storage);
    await storage.put(KV_MERGED_CONFIG, JSON.stringify(result));
    await clearDirtyMarker(storage);
  }

  // ─── 正则黑名单 ─────────────────────────────────────────
  app.get('/admin/blacklist/regex', async (c) => {
    if (!verifyAdmin(c.req.raw, config)) return c.json({ error: 'Unauthorized' }, 401);
    const blacklist = await loadBlacklist(storage);
    return c.json({ rules: blacklist.regexRules, overrides: blacklist.regexBlockOverrides });
  });

  app.post('/admin/blacklist/regex', async (c) => {
    if (!verifyAdmin(c.req.raw, config)) return c.json({ error: 'Unauthorized' }, 401);
    if (deps.isSyncing?.()) return c.json({ error: 'Aggregation in progress, try later' }, 409);
    const body = await c.req.json<{ pattern: string; field: 'name' | 'api' | 'key'; enabled?: boolean }>();
    if (!body.pattern || !['name', 'api', 'key'].includes(body.field)) {
      return c.json({ error: 'Invalid input: pattern and field (name|api|key) required' }, 400);
    }
    const validation = validateRegexRule(body.pattern);
    if (!validation.ok) return c.json({ error: validation.error }, 400);
    const rule = {
      id: crypto.randomUUID().slice(0, 8),
      pattern: body.pattern,
      field: body.field,
      enabled: body.enabled !== false,
      createdAt: new Date().toISOString(),
    };
    const blacklist = await loadBlacklist(storage);
    await saveRegexRule(storage, blacklist, rule);
    await markOutputDirty();
    await patchMergedConfig();
    return c.json({ success: true, rule });
  });

  app.put('/admin/blacklist/regex/:id', async (c) => {
    if (!verifyAdmin(c.req.raw, config)) return c.json({ error: 'Unauthorized' }, 401);
    if (deps.isSyncing?.()) return c.json({ error: 'Aggregation in progress, try later' }, 409);
    const id = c.req.param('id');
    const body = await c.req.json<{ pattern?: string; field?: 'name' | 'api' | 'key'; enabled?: boolean }>();
    if (body.pattern) {
      const validation = validateRegexRule(body.pattern);
      if (!validation.ok) return c.json({ error: validation.error }, 400);
    }
    if (body.field && !['name', 'api', 'key'].includes(body.field)) {
      return c.json({ error: 'Invalid field' }, 400);
    }
    const blacklist = await loadBlacklist(storage);
    if (!blacklist.regexRules.find(r => r.id === id)) return c.json({ error: 'Rule not found' }, 404);
    await updateRegexRule(storage, blacklist, id, body);
    await markOutputDirty();
    await patchMergedConfig();
    return c.json({ success: true });
  });

  app.delete('/admin/blacklist/regex/:id', async (c) => {
    if (!verifyAdmin(c.req.raw, config)) return c.json({ error: 'Unauthorized' }, 401);
    const id = c.req.param('id');
    const blacklist = await loadBlacklist(storage);
    if (!blacklist.regexRules.find(r => r.id === id)) return c.json({ error: 'Rule not found' }, 404);
    await deleteRegexRule(storage, blacklist, id);
    await markOutputDirty();
    await patchMergedConfig();
    return c.json({ success: true });
  });

  app.post('/admin/blacklist/regex/test', async (c) => {
    if (!verifyAdmin(c.req.raw, config)) return c.json({ error: 'Unauthorized' }, 401);
    const body = await c.req.json<{ pattern: string; field: 'name' | 'api' | 'key' }>();
    if (!body.pattern || !['name', 'api', 'key'].includes(body.field)) {
      return c.json({ error: 'Invalid input' }, 400);
    }
    const validation = validateRegexRule(body.pattern);
    if (!validation.ok) return c.json({ error: validation.error }, 400);
    const raw = await storage.get(KV_MERGED_CONFIG_FULL);
    if (!raw) return c.json({ matched: [] });
    const fullConfig: TVBoxConfig = JSON.parse(raw);
    const result = testRegexAgainstSites(fullConfig.sites || [], body.pattern, body.field);
    return c.json(result);
  });

  // ─── 聚合日志 ──────────────────────────────────────────
  app.get('/admin/agg-logs', async (c) => {
    if (!verifyAdmin(c.req.raw, config)) {
      return c.json({ error: 'Unauthorized' }, 401);
    }
    const raw = await storage.get(KV_AGG_LOGS);
    const logs = raw ? JSON.parse(raw) : [];
    const limitStr = c.req.query('limit');
    const limit = limitStr ? Math.min(parseInt(limitStr) || 20, 50) : 20;
    const compact = c.req.query('compact') === '1' || c.req.query('compact') === 'true';
    const sliced = logs.slice(-limit).reverse();
    if (!compact) {
      return c.json({ total: logs.length, logs: sliced });
    }
    // Keep the admin log view small enough for high-latency deployments while
    // preserving exact totals so the UI can show "+N more".
    const maxItems = 10;
    const maxErrorLength = 240;
    const compactLogs = sliced.map((log: Record<string, unknown>) => {
      const addedSites = Array.isArray(log.addedSites) ? log.addedSites : [];
      const removedSites = Array.isArray(log.removedSites) ? log.removedSites : [];
      const failedSources = Array.isArray(log.failedSources) ? log.failedSources : [];
      const errorMessage = typeof log.errorMessage === 'string'
        ? log.errorMessage.slice(0, maxErrorLength)
        : undefined;
      return {
        id: log.id,
        startTime: log.startTime,
        endTime: log.endTime,
        durationMs: log.durationMs,
        success: log.success,
        errorMessage,
        totalSources: log.totalSources,
        okSources: log.okSources,
        finalSiteCount: log.finalSiteCount,
        finalParseCount: log.finalParseCount,
        finalLiveCount: log.finalLiveCount,
        blacklistRemovedSites: log.blacklistRemovedSites,
        blacklistRemovedParses: log.blacklistRemovedParses,
        blacklistRemovedLives: log.blacklistRemovedLives,
        addedSites: addedSites.slice(0, maxItems).map((site: Record<string, unknown>) => ({ key: site.key, name: site.name })),
        addedSiteCount: addedSites.length,
        addedTruncated: addedSites.length > maxItems,
        removedSites: removedSites.slice(0, maxItems).map((site: Record<string, unknown>) => ({ key: site.key, name: site.name })),
        removedSiteCount: removedSites.length,
        removedTruncated: removedSites.length > maxItems,
        failedSources: failedSources.slice(0, maxItems).map((source: Record<string, unknown>) => ({
          url: source.url,
          name: source.name,
          status: source.status,
          errorMessage: typeof source.errorMessage === 'string' ? source.errorMessage.slice(0, maxErrorLength) : undefined,
        })),
        failedSourceCount: failedSources.length,
        failedTruncated: failedSources.length > maxItems,
      };
    });
    return c.json({ total: logs.length, logs: compactLogs });
  });

  app.delete('/admin/agg-logs', async (c) => {
    if (!verifyAdmin(c.req.raw, config)) {
      return c.json({ error: 'Unauthorized' }, 401);
    }
    await storage.put(KV_AGG_LOGS, '[]');
    return c.json({ success: true });
  });

  app.get('/admin/dirty-marker', async (c) => {
    if (!verifyAdmin(c.req.raw, config)) {
      return c.json({ error: 'Unauthorized' }, 401);
    }
    return c.json({ dirty: await getDirtyMarker(storage) });
  });

  app.delete('/admin/dirty-marker', async (c) => {
    if (!verifyAdmin(c.req.raw, config)) {
      return c.json({ error: 'Unauthorized' }, 401);
    }
    await clearDirtyMarker(storage);
    return c.json({ success: true, dirty: false });
  });

  // ─── 分组排序 ──────────────────────────────────────────
  app.get('/admin/group-order', async (c) => {
    if (!verifyAdmin(c.req.raw, config)) {
      return c.json({ error: 'Unauthorized' }, 401);
    }
    const cfg = await loadGroupOrder(storage);
    return c.json(cfg);
  });

  app.put('/admin/group-order', async (c) => {
    if (!verifyAdmin(c.req.raw, config)) {
      return c.json({ error: 'Unauthorized' }, 401);
    }
    let body: { rules?: unknown; unmatchedPosition?: string; enabled?: boolean };
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON' }, 400);
    }
    const cfg = {
      rules: Array.isArray(body.rules) ? body.rules : [],
      unmatchedPosition: (body.unmatchedPosition === 'before' ? 'before' : 'after') as 'before' | 'after',
      enabled: body.enabled !== false,
    };
    await saveGroupOrder(storage, cfg);
    await markOutputDirty();
    return c.json({ success: true, ...cfg });
  });

  // ─── 去重配置 ──────────────────────────────────────────
  app.get('/admin/dedup-config', async (c) => {
    if (!verifyAdmin(c.req.raw, config)) {
      return c.json({ error: 'Unauthorized' }, 401);
    }
    const raw = await storage.get(KV_DEDUP_CONFIG);
    if (!raw) {
      return c.json({ similarDedup: true, similarDedupThreshold: 0.85 });
    }
    try {
      return c.json(JSON.parse(raw));
    } catch {
      return c.json({ similarDedup: true, similarDedupThreshold: 0.85 });
    }
  });

  app.put('/admin/dedup-config', async (c) => {
    if (!verifyAdmin(c.req.raw, config)) {
      return c.json({ error: 'Unauthorized' }, 401);
    }
    let body: { similarDedup?: boolean; similarDedupThreshold?: number };
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON' }, 400);
    }
    const cfg = {
      similarDedup: body.similarDedup !== false,
      similarDedupThreshold: typeof body.similarDedupThreshold === 'number'
        ? Math.max(0.5, Math.min(1.0, body.similarDedupThreshold))
        : 0.85,
    };
    await storage.put(KV_DEDUP_CONFIG, JSON.stringify(cfg));
    await markOutputDirty();
    return c.json({ success: true, ...cfg });
  });

  // ─── 背景设置 ──────────────────────────────────────────

  app.get('/admin/bg-settings', async (c) => {
    if (!verifyAdmin(c.req.raw, config)) {
      return c.json({ error: 'Unauthorized' }, 401);
    }
    const raw = await storage.get(KV_BG_SETTINGS);
    if (!raw) return c.json({ type: 'default' });
    try {
      return c.json(JSON.parse(raw));
    } catch {
      return c.json({ type: 'default' });
    }
  });

  app.put('/admin/bg-settings', async (c) => {
    if (!verifyAdmin(c.req.raw, config)) {
      return c.json({ error: 'Unauthorized' }, 401);
    }
    let body: { type?: string; imageUrl?: string; overlay?: number; solidColor?: string; gradient?: string };
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON' }, 400);
    }
    const cfg = {
      type: body.type || 'default',
      imageUrl: body.imageUrl || '',
      overlay: typeof body.overlay === 'number' ? Math.max(0, Math.min(100, body.overlay)) : 85,
      solidColor: body.solidColor || '#0a0e14',
      gradient: body.gradient || '',
    };
    await storage.put(KV_BG_SETTINGS, JSON.stringify(cfg));
    return c.json({ success: true, ...cfg });
  });

  // ─── 刷新 ─────────────────────────────────────────────
  app.get('/admin/aggregation-status', async (c) => {
    if (!verifyAdmin(c.req.raw, config)) {
      return c.json({ error: 'Unauthorized' }, 401);
    }
    if (deps.aggregationStatus) {
      return c.json(await deps.aggregationStatus());
    }
    return c.json({
      running: deps.isSyncing?.() === true,
      completed: false,
      message: deps.isSyncing?.() ? 'Aggregation is running' : 'Aggregation status is unavailable',
    });
  });

  app.post('/refresh', async (c) => {
    if (config.refreshToken || config.adminToken) {
      const auth = c.req.raw.headers.get('Authorization');
      const validTokens = [config.refreshToken, config.adminToken].filter(Boolean);
      if (!validTokens.some((t) => auth === `Bearer ${t}`)) {
        return c.json({ error: 'Unauthorized' }, 401);
      }
    }

    try {
      // 等待入口确认聚合已进入 running（或已有任务正在运行），再返回 202；
      // 不能让“调度 Promise 已创建”冒充“任务已真正启动”。
      const result = await triggerRefresh();
      const normalized: AggregationTriggerResult = result ?? {
        started: false,
        running: false,
        completed: false,
        status: 'error',
        message: 'Refresh trigger returned no result',
      };
      if (normalized.status === 'skipped' || normalized.skipped) {
        return c.json({
          success: false,
          ...normalized,
          error: normalized.message || 'Aggregation is already running',
        }, 409);
      }
      if (normalized.status === 'running' || (normalized.started && normalized.running)) {
        return c.json({
          success: true,
          ...normalized,
        }, 202);
      }
      if (normalized.status === 'completed' || normalized.completed) {
        return c.json({
          success: true,
          ...normalized,
        }, 200);
      }
      return c.json({
        success: false,
        ...normalized,
        error: normalized.message || 'Refresh failed',
      }, 500);
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : String(error);
      return c.json({ success: false, error: msg }, 500);
    }
  });

  // ─── 直播下发策略 API ─────────────────────────────────────
  const liveDistributionPayload = async () => {
    const distribution = await loadLiveDistribution(storage);
    const policy = toLiveDistributionPolicy(distribution);
    const candidates = await listAllLiveProxyEntries(storage);
    const selectedKeys = new Set(
      selectLiveDistribution(candidates, policy).map((entry) => entry.key),
    );
    const categories: Record<string, { total: number; selected: number }> = {};
    for (const entry of candidates) {
      const category = entry.category || 'other';
      const bucket = categories[category] || (categories[category] = { total: 0, selected: 0 });
      bucket.total += 1;
      if (selectedKeys.has(entry.key)) bucket.selected += 1;
    }
    return {
      distribution,
      counts: {
        candidates: candidates.length,
        qualityPool: candidates.filter(isLiveProxyEntryDistributable).length,
        selected: selectedKeys.size,
      },
      categories,
      entries: candidates.map((entry) => ({
        key: entry.key,
        name: entry.name || '',
        url: entry.url,
        kind: entry.kind || 'aggregated',
        format: entry.format || 'unknown',
        category: entry.category || 'other',
        health: entry.health,
        everSucceeded: entry.everSucceeded ?? !!entry.successfulAt,
        textReady: entry.textReady === true,
        lastFailure: entry.lastFailure,
        qualityScore: entry.qualityScore ?? 0,
        rank: entry.rank ?? 0,
        channelCount: entry.channelCount ?? null,
        totalEntries: entry.totalEntries ?? null,
        usableEntries: entry.usableEntries ?? null,
        playableRatio: entry.playableRatio ?? null,
        adRatio: entry.adRatio ?? null,
        downloadMs: entry.downloadMs ?? null,
        successfulAt: entry.successfulAt || null,
        checkedAt: entry.checkedAt,
        selected: selectedKeys.has(entry.key),
        distributable: isLiveProxyEntryDistributable(entry),
      })),
    };
  };

  app.get('/admin/live-distribution', async (c) => {
    if (!verifyAdmin(c.req.raw, config)) return c.json({ error: 'Unauthorized' }, 401);
    return c.json(await liveDistributionPayload());
  });

  // 手动推进一个直播正文准备分片。
  // CF 免费 Worker 不能在单个聚合任务内下载全部直播源，这里给运维提供
  // 可重复调用的推进入口；每个分片完成后立即刷新候选树与运行时输出。
  app.post('/admin/live-prepare-chunk', async (c) => {
    if (!verifyAdmin(c.req.raw, config)) return c.json({ error: 'Unauthorized' }, 401);
    if (!deps.triggerLivePrepare) {
      return c.json({ error: 'Live preparation is only available in the Cloudflare runtime' }, 501);
    }
    if (deps.isSyncing?.()) {
      return c.json({ success: false, skipped: true, reason: 'aggregation-running' }, 409);
    }
    const integerQuery = (name: string, fallback: number, min: number, max: number) => {
      const value = Number(c.req.query(name));
      return Number.isFinite(value) ? Math.min(max, Math.max(min, Math.floor(value))) : fallback;
    };
    const forceNewRound = /^(?:1|true|yes)$/i.test(c.req.query('force') || '');
    const deferRebuild = /^(?:1|true|yes)$/i.test(c.req.query('deferRebuild') || '');
    const rebuildOnly = /^(?:1|true|yes)$/i.test(c.req.query('rebuildOnly') || '');
    try {
      const result = await deps.triggerLivePrepare({
        batchSize: integerQuery('batchSize', 8, 1, 8),
        timeoutMs: integerQuery('timeoutMs', 6000, 1000, 15000),
        concurrency: integerQuery('concurrency', 3, 1, 3),
        forceNewRound,
        deferRebuild,
        rebuildOnly,
      });
      const summary = result && typeof result === 'object'
        ? result as {
          state?: unknown;
          readyEntries?: unknown[];
          preparedGroups?: unknown[];
          runtimeGroups?: unknown[];
          rebuilt?: boolean;
          changed?: boolean;
          version?: string;
        }
        : null;
      return c.json({
        success: true,
        result: summary ? {
          state: summary.state,
          readyEntries: summary.readyEntries?.length ?? 0,
          preparedGroups: summary.preparedGroups?.length ?? 0,
          runtimeGroups: summary.runtimeGroups?.length ?? 0,
          rebuilt: summary.rebuilt === true,
          changed: summary.changed === true,
          version: summary.version,
        } : result,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return c.json({ success: false, error: message }, 500);
    }
  });

  app.put('/admin/live-distribution', async (c) => {
    if (!verifyAdmin(c.req.raw, config)) return c.json({ error: 'Unauthorized' }, 401);
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON' }, 400);
    }
    const saved = await saveLiveDistribution(storage, body);
    const rebuild = await rebuildLiveOutputSafe('policy-save');
    return c.json({ success: true, rebuild, ...(await liveDistributionPayload()) });
  });

  app.get('/admin/live-merge-report', async (c) => {
    if (!verifyAdmin(c.req.raw, config)) return c.json({ error: 'Unauthorized' }, 401);
    const raw = await storage.get(KV_LIVE_MERGE_REPORT);
    if (!raw) return c.json({ updatedAt: null });
    try {
      return c.json(JSON.parse(raw));
    } catch {
      return c.json({ updatedAt: null });
    }
  });

  app.get('/admin/live-attach-auth', async (c) => {
    if (!verifyAdmin(c.req.raw, config)) return c.json({ error: 'Unauthorized' }, 401);
    const distribution = await loadLiveDistribution(storage);
    const distributionCodes = await loadClientDistribution(storage);
    const overrides = await loadLiveAttachOverrides();
    return c.json({
      attachToAuth: distribution.attachToAuth,
      configs: distributionCodes.authCodes.map((item) => ({
        code: item.code,
        label: item.label,
        enabled: item.enabled,
        attachLives: Object.prototype.hasOwnProperty.call(overrides, item.code)
          ? overrides[item.code]
          : item.attachLives ?? distribution.attachToAuth,
      })),
    });
  });

  app.put('/admin/live-attach-auth', async (c) => {
    if (!verifyAdmin(c.req.raw, config)) return c.json({ error: 'Unauthorized' }, 401);
    let body: { code?: string; enabled?: boolean };
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON' }, 400);
    }
    const code = body.code?.trim();
    if (!code || typeof body.enabled !== 'boolean') {
      return c.json({ error: 'code and enabled are required' }, 400);
    }
    const overrides = await loadLiveAttachOverrides();
    overrides[code] = body.enabled;
    await storage.put(KV_LIVE_ATTACH_AUTH, JSON.stringify(overrides));
    return c.json({ success: true, code, enabled: body.enabled });
  });

  // 立即验证单个直播入口：复用整源质量门禁，回写健康池，不阻塞其他请求。
  app.post('/admin/live-verify', async (c) => {
    if (!verifyAdmin(c.req.raw, config)) return c.json({ error: 'Unauthorized' }, 401);
    let body: { key?: string };
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON' }, 400);
    }
    const key = body.key?.trim();
    if (!key) return c.json({ error: 'key is required' }, 400);
    const source = await lookupLiveSource(key, storage);
    if (!source) return c.json({ error: 'Unknown live source key' }, 404);
    const channelSpeedMap = await loadChannelSpeedMap(storage);
    const isCfRuntime = config.platform === 'cf' && typeof caches !== 'undefined';
    const result = await filterLivesBySourceDetailed(
      [{ name: source.name || '直播源', url: source.url, ua: source.ua, header: source.header }],
      isCfRuntime ? 4500 : 8000,
      channelSpeedMap,
      {
        maxUrlsPerChannel: -1,
        maxChannels: 12000,
        minChannelsPerSource: 5,
        maxAdRatio: 0.5,
        minPlayableRatio: 0,
        storage,
        concurrency: 1,
        useCache: true,
        forceRefresh: true,
      },
    );
    const ok = result.groups.length > 0;
    const sourceText = ok ? formatLiveGroupsAsTxt(result.groups) : '';
    const validText = sourceText.trim() && sourceText.includes('#genre#') ? sourceText : '';
    const state = validText ? 'valid' : (result.failure === 'invalid' ? 'invalid' : 'transient');
    let entry: Awaited<ReturnType<typeof recordLiveProxyValidation>> = null;
    if (state === 'valid') {
      const manifest = await updateLiveProxyManifest(
        [{ name: source.name || '直播源', url: source.url, ua: source.ua, header: source.header }],
        storage,
        {
          validUrls: [source.url],
          transientUrls: [],
          invalidUrls: [],
          texts: { [source.url]: validText },
          checkedAt: new Date().toISOString(),
        },
      );
      entry = manifest.entries.find((item) => item.key === key) || null;
    } else {
      entry = await recordLiveProxyValidation(key, state, storage);
    }
    await rebuildLiveOutputSafe('manual-live-verify');
    return c.json({ success: true, state, entry });
  });

  // ─── 直播禁用开关 ─────────────────────────────────────────
  app.get('/admin/live-disabled', async (c) => {
    const raw = await storage.get(KV_LIVE_DISABLED);
    return c.json({ disabled: raw === 'true' });
  });

  app.put('/admin/live-disabled', async (c) => {
    if (config.adminToken) {
      const auth = c.req.raw.headers.get('Authorization');
      if (auth !== `Bearer ${config.adminToken}`) return c.json({ error: 'Unauthorized' }, 401);
    }
    if (deps.isSyncing?.()) {
      return c.json({ error: 'Aggregation in progress, try later' }, 409);
    }
    const body = await c.req.json<{ disabled: boolean }>();
    await storage.put(KV_LIVE_DISABLED, body.disabled ? 'true' : 'false');
    if (body.disabled) {
      const currentRaw = await storage.get(KV_MERGED_CONFIG);
      if (currentRaw) {
        try {
          const current: TVBoxConfig = JSON.parse(currentRaw);
          current.lives = [];
          await storage.put(KV_MERGED_CONFIG, JSON.stringify(current));
        } catch {
          await markOutputDirty();
        }
      }
      await storage.put(KV_LIVE_MERGED_DATA, '[]');
      await storage.put(KV_LIVE_MERGED_TXT, '');
      await clearDirtyMarker(storage);
      return c.json({ success: true, disabled: body.disabled, patched: true });
    }
    await markOutputDirty();
    try { await triggerRefresh(); } catch { /* best effort */ }
    return c.json({ success: true, disabled: body.disabled, patched: false });
  });

  // ─── 忽略第三方直播源开关 ──────────────────────────────────
  app.get('/admin/ignore-aggregated-lives', async (c) => {
    const raw = await storage.get(KV_IGNORE_AGGREGATED_LIVES);
    return c.json({ ignore: raw === 'true' });
  });

  app.put('/admin/ignore-aggregated-lives', async (c) => {
    if (config.adminToken) {
      const auth = c.req.raw.headers.get('Authorization');
      if (auth !== `Bearer ${config.adminToken}`) return c.json({ error: 'Unauthorized' }, 401);
    }
    if (deps.isSyncing?.()) {
      return c.json({ error: 'Aggregation in progress, try later' }, 409);
    }
    const body = await c.req.json<{ ignore: boolean }>();
    await storage.put(KV_IGNORE_AGGREGATED_LIVES, body.ignore ? 'true' : 'false');
    await markOutputDirty();
    // 开关影响源集合，先按当前候选树立即重建；随后再触发完整聚合刷新。
    const rebuild = await rebuildLiveOutputSafe('ignore-aggregated-lives');
    try { await triggerRefresh(); } catch { /* best effort */ }
    return c.json({ success: true, ignore: body.ignore, rebuild });
  });

  // ─── 直播合并模式 ─────────────────────────────────────────
  app.get('/admin/live-merge-mode', async (c) => {
    const raw = await storage.get(KV_LIVE_MERGE_MODE);
    return c.json({ mode: raw || 'separated' });
  });

  app.put('/admin/live-merge-mode', async (c) => {
    if (config.adminToken) {
      const auth = c.req.raw.headers.get('Authorization');
      if (auth !== `Bearer ${config.adminToken}`) return c.json({ error: 'Unauthorized' }, 401);
    }
    if (deps.isSyncing?.()) {
      return c.json({ error: 'Aggregation in progress, try later' }, 409);
    }
    const body = await c.req.json<{ mode: string }>();
    const mode = body.mode === 'merged' ? 'merged' : 'separated';
    await storage.put(KV_LIVE_MERGE_MODE, mode);
    await markOutputDirty();
    // 模式影响每个频道的线路聚合方式，先立即重建，避免旧模式输出继续命中断路。
    const rebuild = await rebuildLiveOutputSafe('merge-mode');
    try { await triggerRefresh(); } catch { /* best effort */ }
    return c.json({ success: true, mode, rebuild });
  });

  // ─── 智能 Base URL 开关 ──────────────────────────────────
  app.get('/admin/smart-base-url', async (c) => {
    const raw = await storage.get(KV_SMART_BASE_URL_ENABLED);
    return c.json({ enabled: raw === 'true' });
  });

  app.put('/admin/smart-base-url', async (c) => {
    if (config.adminToken) {
      const auth = c.req.raw.headers.get('Authorization');
      if (auth !== `Bearer ${config.adminToken}`) return c.json({ error: 'Unauthorized' }, 401);
    }
    const body = await c.req.json<{ enabled: boolean }>();
    await storage.put(KV_SMART_BASE_URL_ENABLED, body.enabled ? 'true' : 'false');
    return c.json({ success: true, enabled: body.enabled });
  });

  // ─── 站点验活设置 ───────────────────────────────────────
  app.get('/admin/site-probe-depth', async (c) => {
    const raw = await storage.get(KV_SITE_PROBE_DEPTH);
    return c.json({ depth: raw || 'deep' });
  });

  app.put('/admin/site-probe-depth', async (c) => {
    if (config.adminToken) {
      const auth = c.req.raw.headers.get('Authorization');
      if (auth !== `Bearer ${config.adminToken}`) return c.json({ error: 'Unauthorized' }, 401);
    }
    const body = await c.req.json<{ depth: 'shallow' | 'deep' }>();
    if (!['shallow', 'deep'].includes(body.depth)) return c.json({ error: 'Invalid depth' }, 400);
    await storage.put(KV_SITE_PROBE_DEPTH, body.depth);
    await markOutputDirty();
    return c.json({ success: true, depth: body.depth });
  });

  app.get('/admin/site-auto-clean', async (c) => {
    const raw = await storage.get(KV_SITE_AUTO_CLEAN);
    return c.json({ enabled: raw === 'true' });
  });

  app.put('/admin/site-auto-clean', async (c) => {
    if (config.adminToken) {
      const auth = c.req.raw.headers.get('Authorization');
      if (auth !== `Bearer ${config.adminToken}`) return c.json({ error: 'Unauthorized' }, 401);
    }
    const body = await c.req.json<{ enabled: boolean }>();
    await storage.put(KV_SITE_AUTO_CLEAN, body.enabled ? 'true' : 'false');
    await markOutputDirty();
    return c.json({ success: true, enabled: body.enabled });
  });

  app.get('/admin/site-health', async (c) => {
    if (!verifyAdmin(c.req.raw, config)) return c.json({ error: 'Unauthorized' }, 401);
    const raw = await storage.get(KV_SITE_HEALTH_MAP);
    const healthMap = raw ? JSON.parse(raw) : {};
    return c.json(healthMap);
  });

  // 频道级测速 admin 路由（仅 Node/Docker 启用）
  if (deps.enableChannelProbe) {
    mountChannelProbeRoutes(app, {
      storage,
      config,
      triggerChannelProbe: deps.triggerChannelProbe,
      onChannelProbeScheduleChange: deps.onChannelProbeScheduleChange,
      getChannelProbeInitialTime: deps.getChannelProbeInitialTime,
    });
  }

  // Builder 路由（仅 Node/Docker 启用，动态 import 避免 CF bundle 引入 fs/path）
  if (deps.enableBuilder) {
    import('./routes/builder').then(({ mountBuilderRoutes }) => {
      mountBuilderRoutes(app, { storage, config });
    });
  }

  // ─── 图片代理（供 reader 漫画阅读器使用）─────────────────
  app.get('/img-proxy', async (c) => {
    const url = c.req.query('url');
    if (!url) return c.text('missing url', 400);

    const referer = c.req.query('referer') || new URL(url).origin + '/';

    try {
      const resp = await fetch(url, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
          'Referer': referer,
          'Accept': 'image/webp,image/apng,image/*,*/*;q=0.8',
        },
      });

      if (!resp.ok) return c.body(null, resp.status as 502);

      return new Response(resp.body, {
        headers: {
          'Content-Type': resp.headers.get('content-type') || 'image/jpeg',
          'Cache-Control': 'public, max-age=86400',
          'Access-Control-Allow-Origin': '*',
        },
      });
    } catch {
      return c.body(null, 502);
    }
  });

  // ─── Reader 通用代理（受客户端鉴权控制，不接受 Cookie 透传）──
  const handleReaderProxy = async (c: any) => {
    const baseUrl = await resolveBaseUrl(c);
    if (baseUrl instanceof Response) return baseUrl;
    const authResolved = await resolveOrRejectClientContext(c, baseUrl);
    if (authResolved.response) return authResolved.response;

    const url = c.req.query('url');
    if (!url) return c.text('missing url', 400);

    let referer: string;
    try {
      referer = c.req.query('referer') || new URL(url).origin + '/';
    } catch {
      return c.text('invalid url', 400);
    }

    const headers: Record<string, string> = {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/148.0.0.0 Safari/537.36',
      'Referer': referer,
      'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'zh-CN,zh;q=0.9,en-US;q=0.8,en;q=0.7',
    };

    try {
      const resp = await fetch(url, { headers });

      return new Response(resp.body, {
        status: resp.status,
        headers: {
          'Content-Type': resp.headers.get('content-type') || 'text/plain',
          'Access-Control-Allow-Origin': '*',
        },
      });
    } catch {
      return c.body(null, 502);
    }
  };
  app.get('/reader-proxy', handleReaderProxy);
  app.get('/auth/:code/reader-proxy', handleReaderProxy);

  return app;
}

function verifyAdmin(request: Request, config: AppConfig): boolean {
  const token = config.adminToken;
  if (!token) return false;
  const auth = request.headers.get('Authorization');
  return auth === `Bearer ${token}`;
}
