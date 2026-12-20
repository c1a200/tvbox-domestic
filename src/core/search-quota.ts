// 搜索配额控制（复用站点测速结果）。
// 点播源排序：总榜置顶可跨分类优先；分类置顶只在所属分类内优先，
// 分类之间仍严格按 XML → JSON → JAR → JS → Remote → Other 的优先级下发。

import type { ClientAuthCode, SiteBucketLimits, SourceCategory, SourceSelectionMode, TVBoxParse, TVBoxSite, SearchQuotaConfig, SearchQuotaReport, SiteHealthMap, SiteQualityGrade, SiteQualityGrades, SearchQualitySnapshot } from './types';
import { SOURCE_CATEGORIES } from './types';
import { isSiteProbeable, type SiteProbeResult } from './speedtest';
import type { Storage } from '../storage/interface';
import { KV_SEARCH_QUOTA } from './config';
import { normalizeSourcePins } from './source-pins';
const QUOTA_SCHEMA_VERSION = 10;

export type SearchSourceCategory = SourceCategory;

export const SEARCH_SOURCE_CATEGORIES: readonly SearchSourceCategory[] = SOURCE_CATEGORIES;

/**
 * 以 TVBox 站点接口机制分类。质量等级只描述性能与可用性，不能当作源类型。
 */
export function classifySearchSource(site: Pick<TVBoxSite, 'type' | 'api' | 'jar' | 'ext'>): SearchSourceCategory {
  const api = typeof site.api === 'string' ? site.api : '';
  const hasRemoteJarOrExt = /^https?:\/\//i.test(typeof site.jar === 'string' ? site.jar : '')
    || /^https?:\/\//i.test(typeof site.ext === 'string' ? site.ext : '');
  if (site.type === 3 && /^https?:\/\//i.test(api)) return 'js';
  if (site.type === 3) return 'jar';
  if (site.type === 0) return 'xml';
  if (site.type === 1) return 'json';
  if (site.type === 4) return 'remote';
  if (hasRemoteJarOrExt) return 'jar';
  return 'other';
}

export function searchSourceCategoryOrder(category: SearchSourceCategory): number {
  const index = SEARCH_SOURCE_CATEGORIES.indexOf(category);
  return index < 0 ? SEARCH_SOURCE_CATEGORIES.length : index;
}

function defaultSearchLimit(): number {
  // 全局可搜索源上限已退役。候选源是否下发及其数量由鉴权码策略决定。
  // 该字段仅为兼容旧 KV 保留，始终归零且不参与裁剪。
  return 0;
}

function defaultQuickSearchLimit(): number {
  // CF 与 Render 使用相同的启动/快速搜索预算，避免部署环境不同导致客户端等待差异。
  return 20;
}

function defaultStartupQuickSearchLimit(): number {
  // 根配置只保留质量靠前的少量快速源，完整集合仍由 /config-full.json 提供。
  return 20;
}

function defaultParseLimit(): number {
  // 客户端启动时会逐个初始化解析器；只保留响应最快的健康项。
  // 启动阶段每个解析器都可能串行等待，10 个会直接放大成十几秒。
  return 3;
}

/**
 * 轻量启动根配置中保留的远程 JAR/扩展 type=3 可搜索源数量上限。
 * 这些源会在 TVBox 启动阶段触发远程插件下载/初始化，是启动慢的主要来源。
 * 默认不主动下发；置顶源不受该预算限制，完整集合仍由 /config-full.json 提供。
 */
export const DEFAULT_STARTUP_REMOTE_TYPE3_LIMIT = 0;

function createDefaultSearchQuota(): SearchQuotaConfig {
  return {
    maxQuickSearch: defaultQuickSearchLimit(),
    maxStartupQuickSearch: defaultStartupQuickSearchLimit(),
    maxParses: defaultParseLimit(),
    autoLimit: false,
    pinnedKeys: [],
    categoryPinnedKeys: [],
    pinSelectedAt: {},
    blockedKeys: [],
    sortBySpeed: true,
    leanStartup: true,
    startupMode: 'lean',
    pruneDeadParses: true,
    selectionMode: 'simple',
    maxSites: -1,
    quotaSchemaVersion: QUOTA_SCHEMA_VERSION,
  };
}

function normalizeLimit(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? Math.floor(value)
    : 0;
}

function parseThreeStateLimit(value: unknown): number | undefined {
  const number = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(number) || !Number.isInteger(number)) return undefined;
  if (number === -1 || number >= 0) return number;
  return undefined;
}

function normalizeSelectionMode(value: unknown, fallback: SourceSelectionMode): SourceSelectionMode {
  return value === 'category' || value === 'simple' ? value : fallback;
}

function normalizeKeyList(value: unknown, max = 2000): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(
    value
      .filter((key): key is string => typeof key === 'string')
      .map((key) => key.trim())
      .filter(Boolean),
  )].slice(0, max);
}

export function normalizeSiteBucketLimits(value: unknown): SiteBucketLimits | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const source = value as Record<string, unknown>;
  const normalizeMap = (raw: unknown, allowed?: Set<string>): Partial<Record<string, number>> => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    const out: Record<string, number> = {};
    for (const [key, item] of Object.entries(raw as Record<string, unknown>)) {
      if (!key || (allowed && !allowed.has(key))) continue;
      const limit = parseThreeStateLimit(item);
      if (limit !== undefined) out[key] = limit;
    }
    return out;
  };
  const quality = normalizeMap(
    source.quality,
    new Set(['excellent', 'good', 'usable', 'untestable', 'transient', 'timeout']),
  );
  const rawType = source.type && typeof source.type === 'object' && !Array.isArray(source.type)
    ? source.type as Record<string, unknown>
    : {};
  const type: Partial<Record<SourceCategory, number>> = {};
  for (const category of SOURCE_CATEGORIES) {
    const limit = parseThreeStateLimit(rawType[category]);
    if (limit !== undefined) type[category] = limit;
  }
  const legacyMap: Record<string, SourceCategory[]> = { '0': ['xml'], '1': ['json'], '3': ['jar', 'js'], '4': ['remote'] };
  for (const [legacyKey, categories] of Object.entries(legacyMap)) {
    const legacyLimit = parseThreeStateLimit(rawType[legacyKey]);
    if (legacyLimit === undefined) continue;
    for (const category of categories) {
      if (type[category] === undefined) type[category] = legacyLimit;
    }
  }
  if (Object.keys(quality).length === 0 && Object.keys(type).length === 0) return undefined;
  return {
    ...(Object.keys(quality).length ? { quality: quality as SiteBucketLimits['quality'] } : {}),
    ...(Object.keys(type).length ? { type: type as SiteBucketLimits['type'] } : {}),
  };
}

/** 从 KV 加载搜索配额配置，并兼容旧版本缺少字段的数据。 */
export async function loadSearchQuota(storage: Storage): Promise<SearchQuotaConfig> {
  const raw = await storage.get(KV_SEARCH_QUOTA);
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as Partial<SearchQuotaConfig> & { maxSearchable?: unknown };
      const fallback = createDefaultSearchQuota();
      const quotaVersion = parsed.quotaSchemaVersion ?? 1;
      const legacyParserSchema = quotaVersion < 8;
      const legacyFallbackSchema = quotaVersion < 9;
      const bucketLimits = normalizeSiteBucketLimits(parsed.bucketLimits);
      // Schema <= 8 used untestable:0 as an implicit client-fallback cap.
      // Migrate that old default to unlimited; explicit schema 9 choices remain.
      if (legacyFallbackSchema && bucketLimits?.quality?.untestable === 0) {
        bucketLimits.quality.untestable = -1;
      }

      // Only the parser cap is a global runtime guard now. The legacy
      // searchable-source cap is ignored so old KV values cannot truncate the pool.
      const pinned = normalizeSourcePins({
        pinnedKeys: parsed.pinnedKeys,
        categoryPinnedKeys: parsed.categoryPinnedKeys,
        pinSelectedAt: parsed.pinSelectedAt,
      });
      return {
        maxQuickSearch: fallback.maxQuickSearch,
        maxStartupQuickSearch: fallback.maxStartupQuickSearch,
        // Legacy startup-site values are intentionally ignored after schema 8:
        // the root startup config is always derived from the automatic quick cap.
        startupSiteLimit: 0,
        maxParses: legacyParserSchema
          ? fallback.maxParses
          : normalizeLimit(parsed.maxParses),
        bucketLimits,
        selectionMode: normalizeSelectionMode(parsed.selectionMode, bucketLimits ? 'category' : 'simple'),
        maxSites: parseThreeStateLimit(parsed.maxSites) ?? -1,
        autoLimit: false,
        pinnedKeys: pinned.pinnedKeys,
        categoryPinnedKeys: pinned.categoryPinnedKeys,
        pinSelectedAt: pinned.pinSelectedAt,
        blockedKeys: normalizeKeyList(parsed.blockedKeys),
        sortBySpeed: parsed.sortBySpeed !== false,
        leanStartup: parsed.leanStartup !== false,
        startupMode: parsed.startupMode === 'full' ? 'full' : 'lean',
        pruneDeadParses: parsed.pruneDeadParses !== false,
        quotaSchemaVersion: QUOTA_SCHEMA_VERSION,
      };
    } catch {}
  }
  return createDefaultSearchQuota();
}

/** 保存搜索配额配置。 */
export async function saveSearchQuota(storage: Storage, config: SearchQuotaConfig): Promise<void> {
  const fallback = createDefaultSearchQuota();
  const pinned = normalizeSourcePins(config);
  await storage.put(KV_SEARCH_QUOTA, JSON.stringify({
    // Automatic startup/quick-search guards are deployment-specific and are
    // never taken from stale form values.
    maxQuickSearch: fallback.maxQuickSearch,
    maxStartupQuickSearch: fallback.maxStartupQuickSearch,
    startupSiteLimit: 0,
    maxParses: normalizeLimit(config.maxParses),
    bucketLimits: normalizeSiteBucketLimits(config.bucketLimits),
    selectionMode: normalizeSelectionMode(config.selectionMode, config.bucketLimits ? 'category' : 'simple'),
    maxSites: parseThreeStateLimit(config.maxSites) ?? -1,
    autoLimit: false,
    pinnedKeys: pinned.pinnedKeys,
    categoryPinnedKeys: pinned.categoryPinnedKeys,
    pinSelectedAt: pinned.pinSelectedAt,
    blockedKeys: normalizeKeyList(config.blockedKeys),
    sortBySpeed: config.sortBySpeed === true,
    leanStartup: config.leanStartup !== false,
    startupMode: config.startupMode === 'full' ? 'full' : 'lean',
    pruneDeadParses: config.pruneDeadParses !== false,
    quotaSchemaVersion: QUOTA_SCHEMA_VERSION,
  }));
}

function hasRemoteJarOrExt(site: TVBoxSite): boolean {
  return (
    (typeof site.jar === 'string' && /^https?:\/\//i.test(site.jar))
    || (typeof site.ext === 'string' && /^https?:\/\//i.test(site.ext))
  );
}

function withSourceLabel(site: TVBoxSite, siteSourceMap: Map<string, string>): TVBoxSite {
  if (site.searchable !== 1) return site;
  const sourceName = siteSourceMap.get(site.key);
  if (sourceName && site.name && !site.name.includes('「')) {
    const label = sourceName.length > 6 ? sourceName.substring(0, 6) : sourceName;
    return { ...site, name: site.name + ' 「' + label + '」' };
  }
  return site;
}

/**
 * 判断站点是否可以在轻量启动模式下剔除。
 *
 * 只处理“不可搜索的 type=3 远程扩展站点”：这些站点仍会触发客户端下载/
 * 初始化远程 JAR 或扩展，却不参与搜索，是 TVBox/影视仓启动慢的主要来源。
 * type=0/1/4、可搜索站点和置顶站点都不会被此函数命中。
 */
export function isLeanStartupRemovableSite(site: TVBoxSite): boolean {
  return site.searchable !== 1 && hasRemoteJarOrExt(site);
}
/**
 * 提前排除 type=3 + HTTP URL 的 JS 源。
 * 这些源不应参与站点测速，也不应进入搜索配额候选。
 */
export function excludeJsUrlSites(sites: TVBoxSite[]): { sites: TVBoxSite[]; jsExcluded: number } {
  let jsExcluded = 0;
  const next = sites.map(site => {
    if (site.type === 3 && site.searchable === 1 && /^https?:\/\//.test(site.api)) {
      jsExcluded++;
      return { ...site, searchable: 0 };
    }
    return site;
  });
  return { sites: next, jsExcluded };
}


// 对已排序的源应用质量等级/站点类型分桶上限。
// 未配置=不限制；0=该桶明确不选；正数=桶内保留前 N 个；-1=全选/不限制。
// 置顶源不能绕过 0 的明确排除；正数上限中置顶源占用名额，不会突破上限。
//
// 类型分桶覆盖配置文件中的全部站点，包括不可搜索的 JAR/扩展。质量分桶
// 仍只对可搜索源计数，因为不可搜索源没有可比较的搜索质量。这样“JAR=0”
// 会真正移除 JAR 扩展，“JAR=N”会保留按当前顺序排列的前 N 个 JAR。
export function applySiteBucketLimits(
  sites: TVBoxSite[],
  limits: SearchQuotaConfig['bucketLimits'] | ClientAuthCode['bucketLimits'],
  gradeForSite: (site: TVBoxSite) => SiteQualityGrade,
  options: { enforceTypeOnNonSearchable?: boolean } = {},
): TVBoxSite[] {
  if (!limits) return sites;
  const qualityLimits = limits.quality || {};
  const typeLimits = limits.type || {};
  const qualityCounts: Record<string, number> = {};
  const typeCounts: Record<string, number> = {};
  return sites.filter((site) => {
    const searchable = site.searchable === 1;
    const typeKey = classifySearchSource(site);
    const typeLimit = typeLimits[typeKey];

    // 可搜索源始终受类型限制；不可搜索扩展仅在调用方明确要求时纳入，
    // 以保持聚合阶段内部使用的旧行为可控。
    const typeControlled = searchable || options.enforceTypeOnNonSearchable === true;
    if (typeControlled) {
      if (typeLimit === 0) return false;
      if (typeof typeLimit === 'number' && typeLimit > 0) {
        const count = typeCounts[typeKey] || 0;
        if (count >= typeLimit) return false;
      }
    }

    if (searchable) {
      const grade = gradeForSite(site);
      const qualityLimit = qualityLimits[grade as keyof typeof qualityLimits];
      if (qualityLimit === 0) return false;
      if (typeof qualityLimit === 'number' && qualityLimit > 0) {
        const count = qualityCounts[grade] || 0;
        if (count >= qualityLimit) return false;
      }
      if (typeof qualityLimit === 'number' && qualityLimit > 0) {
        qualityCounts[grade] = (qualityCounts[grade] || 0) + 1;
      }
    }

    if (typeControlled && typeof typeLimit === 'number' && typeLimit > 0) {
      typeCounts[typeKey] = (typeCounts[typeKey] || 0) + 1;
    }
    return true;
  });
}

type SemanticSiteFields = TVBoxSite & {
  playurl?: string;
  ua?: string;
  header?: string | Record<string, unknown>;
  timeout?: number | string;
};

function stableJsonStringify(value: unknown): string {
  if (value === null) return 'null';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : 'null';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'string') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map((item) => stableJsonStringify(item)).join(',') + ']';
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record)
      .filter((key) => record[key] !== undefined)
      .sort();
    return '{' + keys.map((key) => JSON.stringify(key) + ':' + stableJsonStringify(record[key])).join(',') + '}';
  }
  return JSON.stringify(String(value));
}

function serializeStableConfigValue(value: unknown): string {
  if (value === undefined || value === null) return '';
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return '';
    if (trimmed[0] === '{' || trimmed[0] === '[') {
      try {
        return stableJsonStringify(JSON.parse(trimmed));
      } catch {
        return trimmed;
      }
    }
    return trimmed;
  }
  return stableJsonStringify(value);
}

function normalizeSiteApiForSemanticKey(api: unknown, type: number): string {
  const raw = typeof api === 'string' ? api.trim() : '';
  if (!raw || (type !== 0 && type !== 1) || !/^https?:\/\//i.test(raw)) return raw;
  try {
    const url = new URL(raw);
    const protocol = url.protocol.toLowerCase();
    const auth = url.username
      ? url.username + (url.password ? ':' + url.password : '') + '@'
      : '';
    // MacCMS 的 ac=list 只是列表探测参数，与省略它或显式传空值的请求等价。
    const pairs: Array<[string, string]> = [];
    for (const [key, value] of url.searchParams.entries()) {
      if (key.toLowerCase() === 'ac' && value.trim().toLowerCase() === 'list') continue;
      pairs.push([key, value]);
    }
    pairs.sort((a, b) => (
      a[0] === b[0]
        ? (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0)
        : (a[0] < b[0] ? -1 : 1)
    ));
    const params = new URLSearchParams();
    for (const [key, value] of pairs) params.append(key, value);
    const search = params.toString();
    const pathname = url.pathname.replace(/\/+$/, '');
    return `${protocol}//${auth}${url.host.toLowerCase()}${pathname}${search ? '?' + search : ''}`;
  } catch {
    return raw;
  }
}

function buildSemanticSiteKey(site: TVBoxSite): string {
  const extended = site as SemanticSiteFields;
  const type = typeof site.type === 'number' && Number.isFinite(site.type) ? site.type : 0;
  const playUrl = extended.playUrl ?? extended.playurl ?? '';
  return JSON.stringify([
    type,
    normalizeSiteApiForSemanticKey(site.api, type),
    typeof site.jar === 'string' ? site.jar.trim() : '',
    serializeStableConfigValue(site.ext),
    typeof playUrl === 'string' ? playUrl.trim() : String(playUrl),
    site.playerType ?? '',
    site.pan ?? '',
    extended.ua ?? '',
    serializeStableConfigValue(extended.header),
    extended.timeout === undefined || extended.timeout === null ? '' : String(extended.timeout),
    site.searchable ?? '',
    site.filterable ?? '',
    site.click ?? '',
  ]);
}

/**
 * 按最终源对象的语义去重：同一 API 的等价写法（尾部 /、空 ?、ac=list、
 * query 顺序）且播放行为字段一致时只保留排序靠前的一条。name/key、分类、
 * style、quickSearch 等展示或辅助字段不参与身份判定。
 */
export function deduplicateSemanticSites(sites: readonly TVBoxSite[]): TVBoxSite[] {
  const seen = new Set<string>();
  const output: TVBoxSite[] = [];
  for (const site of sites) {
    const semanticKey = buildSemanticSiteKey(site);
    if (seen.has(semanticKey)) continue;
    seen.add(semanticKey);
    output.push(site);
  }
  return output;
}

/**
 * 选择最终点播源。
 *
 * - 总榜置顶按选择时间排在最前，可跨分类占用下发名额；
 * - 分类置顶只在本分类内排到普通源之前，不改变分类之间的下发优先级；
 * - 分类之间按 SEARCH_SOURCE_CATEGORIES 顺序选择，分类内保持传入的质量顺序。
 *
 * 调用前必须完成可用性、屏蔽、质量池和 sourceMode 等硬门禁。
 */
export function selectSiteDistribution(
  sites: TVBoxSite[],
  policy: {
    selectionMode?: SourceSelectionMode;
    maxSites?: number;
    bucketLimits?: SearchQuotaConfig['bucketLimits'] | ClientAuthCode['bucketLimits'];
    pinnedKeys?: readonly string[];
    categoryPinnedKeys?: readonly string[];
    enforceTypeOnNonSearchable?: boolean;
  },
  gradeForSite: (site: TVBoxSite) => SiteQualityGrade,
): TVBoxSite[] {
  const globalOrder = new Map((policy.pinnedKeys || []).map((key, index) => [key, index] as const));
  const categoryOrder = new Map((policy.categoryPinnedKeys || []).map((key, index) => [key, index] as const));
  const seenKeys = new Set<string>();
  const deduped = sites.filter((site) => {
    if (seenKeys.has(site.key)) return false;
    seenKeys.add(site.key);
    return true;
  });

  const globalKeys = new Set(globalOrder.keys());
  const globallyPinned = deduped
    .filter((site) => globalOrder.has(site.key))
    .sort((a, b) => (globalOrder.get(a.key) as number) - (globalOrder.get(b.key) as number));
  const byCategory = new Map<SearchSourceCategory, TVBoxSite[]>();
  for (const category of SEARCH_SOURCE_CATEGORIES) byCategory.set(category, []);
  for (const site of deduped) {
    if (globalKeys.has(site.key)) continue;
    const category = classifySearchSource(site);
    const bucket = byCategory.get(category) || byCategory.get('other');
    if (bucket) bucket.push(site);
  }

  const ordered: TVBoxSite[] = [...globallyPinned];
  for (const category of SEARCH_SOURCE_CATEGORIES) {
    const bucket = byCategory.get(category) || [];
    const categoryPinned = bucket
      .filter((site) => categoryOrder.has(site.key))
      .sort((a, b) => (categoryOrder.get(a.key) as number) - (categoryOrder.get(b.key) as number));
    const pinnedSet = new Set(categoryPinned.map((site) => site.key));
    ordered.push(...categoryPinned, ...bucket.filter((site) => !pinnedSet.has(site.key)));
  }

  // 语义去重必须发生在 maxSites 截断和分桶之前，避免等价副本占用下发名额。
  const semanticOrdered = deduplicateSemanticSites(ordered);
  const maxSites = typeof policy.maxSites === 'number' && Number.isFinite(policy.maxSites)
    ? Math.floor(policy.maxSites)
    : -1;
  if ((policy.selectionMode || 'simple') === 'simple') {
    return maxSites >= 0 ? semanticOrdered.slice(0, maxSites) : semanticOrdered;
  }

  return policy.bucketLimits
    ? applySiteBucketLimits(
        semanticOrdered,
        policy.bucketLimits,
        gradeForSite,
        { enforceTypeOnNonSearchable: policy.enforceTypeOnNonSearchable === true },
      )
    : semanticOrdered;
}

const QUALITY_EXCELLENT_MS = 1000;
const QUALITY_GOOD_MS = 3000;
const QUALITY_USABLE_MS = 6000;

function createEmptyQualityGrades(): SiteQualityGrades {
  return {
    excellent: { count: 0, cumulative: 0 },
    good: { count: 0, cumulative: 0 },
    usable: { count: 0, cumulative: 0 },
    untestable: { count: 0, cumulative: 0 },
    transient: { count: 0, cumulative: 0 },
    timeout: { count: 0, cumulative: 0 },
    unusable: { count: 0, cumulative: 0 },
    poolTotal: 0,
    serverVerifiedTotal: 0,
    clientFallbackTotal: 0,
    transientTotal: 0,
  };
}

/**
 * 基于本次验活结果、历史连续失败次数和测速延迟，对“未截断的可搜索候选池”分级。
 * 探测预算耗尽时复用历史健康记录，避免把此前稳定可用的源误归为 unknown。
 * 不额外发请求；只有确定性失效源不进入 poolTotal，临时失败与超时仍作为
 * 低优先级后备保留。
 */
function getSiteQualityGrade(
  site: TVBoxSite,
  probeMap?: Map<string, SiteProbeResult>,
  healthMap?: SiteHealthMap,
): SiteQualityGrade {
  // 客户端 JAR/扩展或网盘登录型源没有可由服务端直接请求的 URL；
  // 它们不是“超时”，应作为客户端可验证候选保留。
  if (!isSiteProbeable(site)) return 'untestable';
  const probe = probeMap?.get(site.key);
  const health = healthMap?.[site.key];
  const failures = probe?.consecutiveFailures ?? health?.consecutiveFailures ?? 0;
  const hasPriorSuccess = !!health?.lastSuccessTime || !!probe?.lastSuccessTime;
  const historicalHealthy = !!health && failures < 3
    && (health.lastProbeResult === 'ok' || hasPriorSuccess);
  const historicalInvalid = health?.lastFailureKind === 'invalid'
    || health?.httpStatus === 404
    || health?.httpStatus === 410;

  // 本次没有完成探测：优先使用历史健康度，避免预算耗尽导致好源被降级。
  if (!probe || probe.result === 'not_probed') {
    if (historicalInvalid) return 'unusable';
    return historicalHealthy ? 'usable' : 'transient';
  }

  if (probe.failureKind === 'invalid'
    || probe.httpStatus === 404
    || probe.httpStatus === 410) return 'unusable';
  if (probe.result === 'error' || probe.result === 'empty' || probe.result === 'timeout') {
    return 'transient';
  }

  const speed = probe.speedMs;
  if (failures >= 3 || speed == null) return 'transient';
  if (speed <= QUALITY_EXCELLENT_MS) return 'excellent';
  if (speed <= QUALITY_GOOD_MS) return 'good';
  if (speed <= QUALITY_USABLE_MS) return 'usable';
  return 'timeout';
}

function buildQualityGrades(
  candidateSites: TVBoxSite[],
  probeMap?: Map<string, SiteProbeResult>,
  healthMap?: SiteHealthMap,
): SiteQualityGrades {
  const grades = createEmptyQualityGrades();
  for (const site of candidateSites) {
    const grade = getSiteQualityGrade(site, probeMap, healthMap);
    grades[grade].count++;
    if (grade !== 'unusable') {
      grades.poolTotal++;
      if (grade === 'untestable') grades.clientFallbackTotal++;
      else if (grade === 'transient') grades.transientTotal++;
      else if (grade !== 'timeout') grades.serverVerifiedTotal++;
    }
  }

  let cumulative = 0;
  for (const grade of ['excellent', 'good', 'usable', 'untestable', 'transient', 'timeout'] as const) {
    cumulative += grades[grade].count;
    grades[grade].cumulative = cumulative;
  }
  grades.unusable.cumulative = grades.unusable.count;
  return grades;
}
export interface SearchQuotaApplyOptions {
  speedMap?: Map<string, number | null>;
  probeMap?: Map<string, SiteProbeResult>;
  healthMap?: SiteHealthMap;
  qualityPool?: SearchQualitySnapshot | null;
  jsExcluded?: number;
  totalSites?: number;
}

/**
 * 搜索配额控制。
 *
 * 1. 置顶源通过全部过滤后优先排到 sites 最前。
 * 2. 复用站点测速结果，把较快的可搜索源排在前面。
 * 3. 保留完整质量候选池；全局不再按可搜索源数量截断，数量策略由鉴权码负责。
 * 4. maxQuickSearch > 0 时只限制快速搜索标记，不删除站点。
 * 5. 置顶只影响顺序，仍受质量、分桶和快速搜索约束。
 * 6. 名称标识只加给最终仍可搜索的源。
 */
export function applySearchQuota(
  sites: TVBoxSite[],
  config: SearchQuotaConfig,
  siteSourceMap: Map<string, string>,
  options: SearchQuotaApplyOptions = {},
): { sites: TVBoxSite[]; qualityPoolSites: TVBoxSite[]; quotaReport: SearchQuotaReport } {
  const quickLimit = normalizeLimit(config.maxQuickSearch);
  const speedMap = options.speedMap;
  const totalSites = options.totalSites ?? sites.length;
  const qualityPool = options.qualityPool;
  const qualityEntries = new Map<string, SearchQualitySnapshot['entries'][number]>();
  const qualityOrder = new Map<string, number>();
  if (qualityPool && Array.isArray(qualityPool.entries)) {
    qualityPool.entries.forEach((entry, index) => {
      if (!qualityEntries.has(entry.key)) {
        qualityEntries.set(entry.key, entry);
        qualityOrder.set(entry.key, index);
      }
    });
  }
  const gradeForSite = (site: TVBoxSite): SiteQualityGrade => {
    const persisted = qualityEntries.get(site.key);
    if (persisted) return persisted.grade;
    return getSiteQualityGrade(site, options.probeMap, options.healthMap);
  };

  // 只有确定性失效的 unusable 被排除；临时失败和超时仍作为低优先级后备，
  // 置顶也不能绕过这一硬门禁。
  const isUsableForSearch = (site: TVBoxSite): boolean => {
    const grade = gradeForSite(site);
    return grade !== 'unusable';
  };
  let candidates = sites.filter(site => site.searchable === 1 && isUsableForSearch(site));

  // 质量分级始终优先参与保留决策；sortBySpeed 只控制同质量级别内是否按速度排序。
  // 这样即使关闭速度排序，快但连续失败/响应无效的源也不会挤掉稍慢但稳定可用的好源。
  const qualityRank: Record<SiteQualityGrade, number> = {
    excellent: 0,
    good: 1,
    usable: 2,
    untestable: 3,
    transient: 4,
    timeout: 5,
    unusable: 6,
  };
  const hasPool = qualityEntries.size > 0;
  const hasProbe = !!options.probeMap && options.probeMap.size > 0;
  const hasHealth = !!options.healthMap && Object.keys(options.healthMap).length > 0;
  const hasQualityData = hasPool || hasProbe || hasHealth;
  const hasSpeed = !!speedMap && speedMap.size > 0;
  const compareSpeed = (a: TVBoxSite, b: TVBoxSite): number => {
    if (!config.sortBySpeed || !speedMap) return 0;
    const aSpeed = speedMap.get(a.key);
    const bSpeed = speedMap.get(b.key);
    const aValid = typeof aSpeed === 'number' && Number.isFinite(aSpeed);
    const bValid = typeof bSpeed === 'number' && Number.isFinite(bSpeed);
    if (aValid && bValid) return (aSpeed as number) - (bSpeed as number);
    if (aValid) return -1;
    if (bValid) return 1;
    return 0;
  };

  let speedSorted = false;
  if (hasQualityData) {
    candidates = [...candidates].sort((a, b) => {
      if (hasPool) {
        const aOrder = qualityOrder.get(a.key) ?? Number.MAX_SAFE_INTEGER;
        const bOrder = qualityOrder.get(b.key) ?? Number.MAX_SAFE_INTEGER;
        if (aOrder !== bOrder) return aOrder - bOrder;
      } else {
        const aRank = qualityRank[gradeForSite(a)];
        const bRank = qualityRank[gradeForSite(b)];
        if (aRank !== bRank) return aRank - bRank;
      }
      const speedDiff = compareSpeed(a, b);
      if (speedDiff !== 0) return speedDiff;
      return a.key.localeCompare(b.key);
    });
  } else if (config.sortBySpeed) {
    const before = candidates.map(site => site.key).join('\n');
    candidates = [...candidates].sort((a, b) => compareSpeed(a, b));
    speedSorted = candidates.map(site => site.key).join('\n') !== before;
  }
  // 保存完整质量候选池，供根链接和鉴权码从同一份有序数据中选择。
  // 全局搜索配额不再删除候选源。
  const startupCandidateSites = candidates.slice();
  const keptCandidates = candidates;
  const quickCandidates = keptCandidates.filter(site => site.searchable === 1 && site.quickSearch !== 0);
  const allowedQuickKeys = new Set(
    quickLimit > 0
      ? quickCandidates.slice(0, quickLimit).map(site => site.key)
      : quickCandidates.map(site => site.key),
  );

  const orderedKeys = new Set(keptCandidates.map(site => site.key));
  const rest = sites.filter(site => !orderedKeys.has(site.key));
  let orderedSites = [...keptCandidates, ...rest];
  // Bucket limits are a serving policy, not a pool-membership rule. Applying
  // them here would remove candidates before the root/auth distribution layer
  // gets a chance to expose them, which is how untestable sources became
  // invisible in CF. Keep the complete ordered candidate set; distribution
  // applies the explicit policy at request time.
  let quickTruncated = 0;
  sites = orderedSites.map(site => {
    let next = site;
    if (next.searchable !== 1 && next.quickSearch !== 0) {
      next = { ...next, quickSearch: 0 };
    }
    if (next.searchable === 1 && next.quickSearch !== 0 && !allowedQuickKeys.has(next.key)) {
      next = { ...next, quickSearch: 0 };
      quickTruncated++;
    }
    return next;
  });

  const beforeLean = sites.length;
  if (config.leanStartup !== false) {
    sites = sites.filter(site => !isLeanStartupRemovableSite(site));
  }
  const leanRemoved = beforeLean - sites.length;
  // 来源标识：只给最终仍可搜索的源加标识。
  sites = sites.map(site => withSourceLabel(site, siteSourceMap));
  const labeledCandidates = startupCandidateSites.map(site => withSourceLabel(site, siteSourceMap));
  // 质量统计覆盖完整候选池，供搜索页分类和鉴权码选择使用。
  const allSearchableCandidates = candidates;
  const qualityGrades = qualityPool?.grades
    ? qualityPool.grades
    : buildQualityGrades(allSearchableCandidates, options.probeMap, options.healthMap);

  const searchable = sites.filter(site => site.searchable === 1).length;
  const quickSearchable = sites.filter(site => site.searchable === 1 && site.quickSearch !== 0).length;
  const pinnedKeySet = new Set([...(config.pinnedKeys || []), ...(config.categoryPinnedKeys || [])]);
  const pinnedCount = candidates.filter(site => pinnedKeySet.has(site.key)).length;

  return {
    sites,
    quotaReport: {
      totalSites,
      jsExcluded: options.jsExcluded ?? 0,
      searchable,
      quickSearchable,
      maxQuickSearch: quickLimit,
      autoLimit: config.autoLimit === true,
      pinnedCount,
      truncated: 0,
      quickTruncated,
      speedSorted,
      leanRemoved,
      qualityGrades,
    },
    qualityPoolSites: labeledCandidates,
  };
}
export interface ParseHealthReport {
  probed: number;
  removed: number;
  timeouts: number;
  httpErrors: number;
  networkErrors: number;
  invalidBodies: number;
  failedProbe?: boolean;
  kept: number;
  removedNames: string[];
  parseLimit?: number;
  parseTruncated?: number;
  parseKept?: number;
}

interface ParseProbeResult {
  parse: TVBoxParse;
  ms: number;
  keep: boolean;
}

function isProbeableParse(parse: TVBoxParse): boolean {
  return typeof parse.url === 'string' && /^https?:\/\//i.test(parse.url);
}

const PARSE_BODY_MAX_BYTES = 64 * 1024;
const PARSE_ERROR_PAGE_MARKERS = [
  '江湖路远，后会无期',
  '资源搜索 - 云解析',
  '江湖路远 · 后会有期',
  '禁用/关闭站点',
  '网站建设中',
  '域名出售',
  'domain for sale',
  '404 Not Found',
  'Welcome to nginx',
];

async function readResponseTextLimited(response: Response, maxBytes = PARSE_BODY_MAX_BYTES): Promise<string> {
  const body = response.body;
  if (!body || typeof body.getReader !== 'function') return '';
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (total < maxBytes) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      const remaining = maxBytes - total;
      const slice = value.byteLength > remaining ? value.subarray(0, remaining) : value;
      chunks.push(slice);
      total += slice.byteLength;
      if (slice.byteLength < value.byteLength) break;
    }
  } finally {
    try {
      await reader.cancel();
    } catch {
      // Reading the probe body is best effort.
    }
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder('utf-8').decode(merged);
}

function parseBodyInvalidReason(body: string): 'empty-body' | 'placeholder-page' | null {
  const trimmed = body.trim();
  if (!trimmed) return 'empty-body';
  const lower = trimmed.toLowerCase();
  if (PARSE_ERROR_PAGE_MARKERS.some((marker) => lower.includes(marker.toLowerCase()))) {
    return 'placeholder-page';
  }
  return null;
}

type ParseProbeOutcome =
  | { kind: 'response'; status: number; invalidReason?: 'empty-body' | 'placeholder-page' }
  | { kind: 'timeout' }
  | { kind: 'network' };

async function probeParseOnce(url: string, deadline: number): Promise<ParseProbeOutcome> {
  const remaining = deadline - Date.now();
  if (remaining <= 0) return { kind: 'timeout' };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), remaining);
  try {
    const response = await fetch(url, {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
      headers: { 'User-Agent': 'okhttp/3.12.13' },
    });
    const status = response.status;
    if (status >= 200 && status < 400) {
      let body = '';
      try {
        body = await readResponseTextLimited(response);
      } catch (error: unknown) {
        try {
          await response.body?.cancel();
        } catch {
          // Ignore body cleanup failure.
        }
        if (error instanceof Error && error.name === 'AbortError') {
          return { kind: 'timeout' };
        }
        return { kind: 'network' };
      }
      const invalidReason = parseBodyInvalidReason(body);
      return invalidReason
        ? { kind: 'response', status, invalidReason }
        : { kind: 'response', status };
    }
    try {
      await response.body?.cancel();
    } catch {
      // Response body is not needed for non-2xx probes.
    }
    return { kind: 'response', status };
  } catch (error: unknown) {
    if (error instanceof Error && error.name === 'AbortError') {
      return { kind: 'timeout' };
    }
    return { kind: 'network' };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 探测解析器入口，剔除明确失效项，并按响应时间排序后限制发布数量。
 *
 * 客户端会逐个初始化 parses；一个 8 秒超时就会直接拖慢首屏。这里主动探测并
 * 移除超时、网络错误和明确的 4xx/5xx，保留 401/403/429，避免把临时受限的
 * 解析器永久删掉。HTTP 200 但正文为空或命中占位/错误页特征的入口也视为失效。
 * 无法探测的非 HTTP 项仍会保留，排在健康项之后。
 */
export async function probeAndPruneParses(
  parses: TVBoxParse[],
  timeoutMs = 3500,
  concurrency = 12,
  maxParses = 0,
  pruneDeadParses = true,
): Promise<{ parses: TVBoxParse[]; report: ParseHealthReport }> {
  const candidates = parses.filter(isProbeableParse);
  const results: ParseProbeResult[] = parses
    .filter((parse) => !isProbeableParse(parse))
    .map((parse) => ({ parse, ms: Number.POSITIVE_INFINITY, keep: true }));
  let timeouts = 0;
  let httpErrors = 0;
  let networkErrors = 0;
  let invalidBodies = 0;
  let cursor = 0;

  // Cloudflare Worker 的子请求在批量探测时可能整体失败（DNS/出口/WAF 等）。
  // 这时无法把“网络异常”等同于“源已失效”，否则一次部署就可能把全部
  // parses 清空。只有出现足够多的明确响应时，才信任本轮失败结论；否则
  // 回退为按配置上限截断原始候选，保证客户端仍可用。
  const minTrustedResponses = candidates.length >= 4
    ? Math.max(2, Math.ceil(candidates.length * 0.1))
    : 1;
  let definitiveResponses = 0;

  const workers = Array.from({ length: Math.min(Math.max(1, concurrency), candidates.length) }, async () => {
    while (cursor < candidates.length) {
      const parse = candidates[cursor++];
      const startedAt = Date.now();
      const deadline = startedAt + timeoutMs;
      let keep = false;
      let outcome = await probeParseOnce(parse.url, deadline);
      const transient = outcome.kind === 'network'
        || (outcome.kind === 'response'
          && (outcome.status === 408 || outcome.status === 429 || outcome.status >= 500));
      if (transient && Date.now() < deadline) {
        outcome = await probeParseOnce(parse.url, deadline);
      }
      if (outcome.kind === 'response') {
        definitiveResponses++;
        const status = outcome.status;
        if (status >= 200 && status < 400) {
          if (outcome.invalidReason) {
            invalidBodies++;
            keep = false;
          } else {
            keep = true;
          }
        } else if (status === 401 || status === 403 || status === 429) {
          // 401/403/429 可能是地区限制、鉴权或临时限流，不能据此永久删除。
          keep = true;
        } else {
          // 其他 4xx/5xx 是已证实的失效入口，保留在 keep=false 分支等待剔除。
          httpErrors++;
          keep = false;
        }
      } else if (outcome.kind === 'timeout') {
        timeouts++;
      } else {
        networkErrors++;
      }
      results.push({ parse, ms: Date.now() - startedAt, keep });
    }
  });

  await Promise.all(workers);

  const failedProbe = pruneDeadParses
    && candidates.length > 0
    && definitiveResponses < minTrustedResponses;
  results.sort((a, b) => {
    if (a.keep !== b.keep) return a.keep ? -1 : 1;
    return a.ms - b.ms;
  });

  const dead = results.filter((result) => !result.keep);
  let next = pruneDeadParses && !failedProbe
    ? results.filter((result) => result.keep).map((result) => result.parse)
    : results.map((result) => result.parse);
  const parseTruncated = maxParses > 0 ? Math.max(0, next.length - maxParses) : 0;
  if (parseTruncated > 0) next = next.slice(0, maxParses);

  return {
    parses: next,
    report: {
      probed: candidates.length,
      removed: pruneDeadParses && !failedProbe ? dead.length : 0,
      timeouts,
      httpErrors,
      networkErrors,
      invalidBodies,
      failedProbe,
      kept: next.length,
      removedNames: failedProbe ? [] : dead.map((result) => result.parse.name).filter(Boolean),
      parseLimit: maxParses,
      parseTruncated,
      parseKept: next.length,
    },
  };
}
