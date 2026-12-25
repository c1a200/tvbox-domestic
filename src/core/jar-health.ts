// 远程 JAR/扩展的服务端元数据预检。
//
// 这里能确认的是“入口是否可达、下载速度、响应体积、ZIP/JAR 结构和声明的
// MD5 是否正确”。JAR 内部的业务逻辑仍由客户端执行，因此预检失败只做软降级，
// 不能把它直接当作客户端不可用。
import type { Storage } from '../storage/interface';
import type { TVBoxSite, SearchQualityEntry } from './types';
import { parseSpiderString, getProxyJarKeyFromSpider, loadJarReadyKeys, lookupJarUrl } from './jar-proxy';
import { md5Hex, isValidZip } from './jar-validation';

export interface JarProbeResult {
  key: string;
  siteKey: string;
  result: 'ok' | 'error' | 'timeout' | 'not_probed';
  speedMs: number | null;
  httpStatus?: number;
  bytes?: number;
  md5Verified?: boolean;
  zipValid?: boolean;
  cached?: boolean;
  message?: string;
  probedAt?: string;
}

const JAR_PROBE_TIMEOUT_MS = 8000;
const JAR_PROBE_MAX_BYTES = 8 * 1024 * 1024;
// MD5 是纯 JS 实现，几 MB 的包会吃掉可观的 CPU 与内存。超过这个体积只做
// ZIP 结构校验，不再把整包复制一份去算摘要。
const JAR_PROBE_MD5_MAX_BYTES = 4 * 1024 * 1024;
const JAR_PROBE_CONCURRENCY = 3;
const JAR_RESOLVE_CONCURRENCY = 8;
const JAR_PROBE_SUCCESS_CACHE_MS = 6 * 60 * 60 * 1000;
const JAR_PROBE_FAILURE_CACHE_MS = 60 * 60 * 1000;
const JAR_PROBE_DEFAULT_BUDGET_MS = 45 * 1000;

export interface JarProbeHealthOptions {
  deadline?: number;
  budgetMs?: number;
  onProgress?: (completed: number, total: number) => void;
}

function remoteJarCandidate(raw: string | undefined): string | null {
  const trimmed = typeof raw === 'string' ? raw.trim() : '';
  if (!trimmed) return null;
  const parsed = parseSpiderString(trimmed);
  if (!/^https?:\/\//i.test(parsed.url) && !/\/jar\/[^/?#;]+/i.test(parsed.url)) return null;
  return trimmed;
}

export function siteJarString(site: TVBoxSite, globalSpider?: string): string | null {
  const own = typeof site.jar === 'string' ? site.jar.trim() : '';
  if (own) return remoteJarCandidate(own);
  // ext 在 type=3 中常是 Base64/JSON 配置而不是 JAR 地址。只有远程 URL
  // 才作为可探测的 JAR 来源；非 URL 的 ext 必须继续回退到全局 spider。
  const ext = typeof site.ext === 'string' ? site.ext : undefined;
  const extRemote = remoteJarCandidate(ext);
  if (extRemote) return extRemote;
  return remoteJarCandidate(globalSpider);
}

/**
 * 聚合后的站点自有 jar 与全局 spider 都可能已被改写为
 * {{BASE_URL}}/jar/<key>。探测前先通过 KV 映射还原为原始远程 URL，
 * 否则这些站点会永远跳过 JAR 预检，或把代理地址误当上游地址。
 */
export async function resolveProbeJarSource(storage: Storage, source?: string): Promise<string | undefined> {
  const trimmed = typeof source === 'string' ? source.trim() : '';
  if (!trimmed) return undefined;
  const parsed = parseSpiderString(trimmed);
  if (/^https?:\/\//i.test(parsed.url)) return trimmed;
  const key = getProxyJarKeyFromSpider(trimmed);
  if (!key) return undefined;
  const origin = await lookupJarUrl(key, storage);
  if (!origin || !/^https?:\/\//i.test(origin)) return undefined;
  return `${parsed.prefix}${origin}${parsed.md5 ? `;md5;${parsed.md5}` : ''}`;
}

function hasRemoteJar(site: TVBoxSite, globalSpider?: string): boolean {
  if (site.type !== 3) return false;
  return !!siteJarString(site, globalSpider);
}

export interface JarProbeFetchResult {
  result: 'ok' | 'error' | 'timeout';
  speedMs: number | null;
  status?: number;
  bytes?: Uint8Array;
  message?: string;
}

export async function fetchJarProbe(url: string, timeoutMs = JAR_PROBE_TIMEOUT_MS): Promise<JarProbeFetchResult> {
  const deadline = Date.now() + timeoutMs;
  let last: JarProbeFetchResult = { result: 'timeout', speedMs: null, message: 'timeout' };
  for (let attempt = 0; attempt < 2; attempt++) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) return last;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), remaining);
    const started = Date.now();
    try {
      const resp = await fetch(url, { headers: { 'User-Agent': 'okhttp/3.12.0' }, signal: controller.signal, redirect: 'follow' });
      const status = resp.status;
      if (!resp.ok) {
        try {
          await resp.body?.cancel();
        } catch {
          // Error response body is not needed.
        }
        const transient = status === 408 || status === 429 || status >= 500;
        last = { result: 'error', speedMs: null, status, message: 'HTTP ' + status };
        if (transient && attempt === 0 && Date.now() < deadline) continue;
        return last;
      }
      const contentLength = Number(resp.headers.get('content-length') || 0);
      if (contentLength > JAR_PROBE_MAX_BYTES) {
        try {
          await resp.body?.cancel();
        } catch {}
        return { result: 'error', speedMs: null, status, message: 'size-limit' };
      }
      const bytes = new Uint8Array(await resp.arrayBuffer());
      if (bytes.byteLength <= 0 || bytes.byteLength > JAR_PROBE_MAX_BYTES) {
        return { result: 'error', speedMs: null, status, message: 'size-invalid' };
      }
      return { result: 'ok', speedMs: Date.now() - started, status, bytes };
    } catch (error: unknown) {
      const aborted = error instanceof Error && error.name === 'AbortError';
      last = { result: aborted ? 'timeout' : 'error', speedMs: null, message: error instanceof Error ? error.message : String(error) };
      if (!aborted && attempt === 0 && Date.now() < deadline) continue;
      return last;
    } finally {
      clearTimeout(timer);
    }
  }
  return last;
}

export function previousJarProbe(entry: SearchQualityEntry | undefined): JarProbeResult | null {
  if (!entry || !entry.jarProbeResult) return null;
  return { key: entry.key, siteKey: entry.key, result: entry.jarProbeResult, speedMs: entry.jarSpeedMs ?? null, httpStatus: entry.jarHttpStatus, bytes: entry.jarBytes, md5Verified: entry.jarMd5Verified, zipValid: entry.jarZipValid, cached: entry.jarCached, probedAt: entry.jarProbedAt };
}

function isReusableJarProbe(previous: JarProbeResult | null, now = Date.now()): boolean {
  if (!previous || !previous.probedAt) return false;
  let cacheMs: number;
  if (previous.result === 'ok') cacheMs = JAR_PROBE_SUCCESS_CACHE_MS;
  else if (previous.result === 'error' || previous.result === 'timeout') cacheMs = JAR_PROBE_FAILURE_CACHE_MS;
  else return false;
  const probedAtMs = Date.parse(previous.probedAt);
  const ageMs = now - probedAtMs;
  return Number.isFinite(ageMs) && ageMs >= 0 && ageMs < cacheMs;
}

async function mapWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  mapper: (item: T) => Promise<R>,
): Promise<R[]> {
  if (items.length === 0) return [];
  const results = new Array<R>(items.length);
  let cursor = 0;
  const workers = Array.from(
    { length: Math.min(Math.max(1, concurrency), items.length) },
    async () => {
      while (cursor < items.length) {
        const index = cursor++;
        results[index] = await mapper(items[index]);
      }
    },
  );
  await Promise.all(workers);
  return results;
}

export function isRemoteJarSite(site: TVBoxSite, globalSpider?: string): boolean {
  return hasRemoteJar(site, globalSpider);
}

/**
 * 批量预检远程 JAR。返回以站点 key 为索引的结果。
 * - ok 结果复用 6 小时，error/timeout 只复用 60 分钟；
 * - 代理缓存已 ready 只作为元数据，不会让历史失败结果永久失效；
 * - 失败/超时记录为软降级，不把站点直接删除；
 * - 每个 JAR 最多下载 8MB，并发 3；同一 URL 只下载一次；
 * - 超出总预算时保留已有结论，剩下的标记为未探测，避免拖住整轮聚合。
 */
export async function probeJarHealth(
  storage: Storage,
  sites: TVBoxSite[],
  previousEntries: Map<string, SearchQualityEntry> = new Map(),
  globalSpider?: string,
  options: JarProbeHealthOptions = {},
): Promise<Map<string, JarProbeResult>> {
  const resultMap = new Map<string, JarProbeResult>();
  let readyKeys = new Set<string>();
  try { readyKeys = await loadJarReadyKeys(storage); } catch {}
  const tasks: Array<{ site: TVBoxSite; url: string; key: string | null; raw: string; cached: boolean }> = [];
  const pending: Array<{ site: TVBoxSite; candidate: string; previous: JarProbeResult | null; key: string | null; cached: boolean }> = [];
  const candidatesToResolve = new Set<string>();
  const now = Date.now();
  for (const site of sites) {
    if (!hasRemoteJar(site, globalSpider)) continue;
    const candidate = siteJarString(site, globalSpider);
    if (!candidate) continue;
    const candidateParsed = parseSpiderString(candidate);
    const key = getProxyJarKeyFromSpider(candidate) || candidateParsed.md5 || null;
    const cached = !!key && readyKeys.has(key);
    const previous = previousJarProbe(previousEntries.get(site.key));
    if (previous && isReusableJarProbe(previous, now)) {
      resultMap.set(site.key, { ...previous, cached });
      continue;
    }
    pending.push({ site, candidate, previous, key, cached });
    candidatesToResolve.add(candidate);
  }

  // 先复用历史结果，再把剩余代理 JAR 的 KV 映射解析按有界并发批量执行，
  // 避免上百个 {{BASE_URL}}/jar 条目串行等待 KV。
  const resolvedByCandidate = new Map<string, string | undefined>();
  await mapWithConcurrency([...candidatesToResolve], JAR_RESOLVE_CONCURRENCY, async (candidate) => {
    resolvedByCandidate.set(candidate, await resolveProbeJarSource(storage, candidate));
  });

  for (const item of pending) {
    const raw = resolvedByCandidate.get(item.candidate);
    if (!raw) continue;
    const parsed = parseSpiderString(raw);
    const key = item.key || parsed.md5 || null;
    const cached = !!key && readyKeys.has(key);
    tasks.push({ site: item.site, url: parsed.url, key, raw, cached });
  }

  let cursor = 0;
  let completed = 0;
  const deadline = Math.min(options.deadline ?? Number.POSITIVE_INFINITY, Date.now() + Math.max(1_000, options.budgetMs ?? JAR_PROBE_DEFAULT_BUDGET_MS));
  const processedUrls = new Set<string>();
  // Multiple sites (for example csp_* entries backed by the global spider)
  // can reference the same JAR URL. Download each URL once per probe round.
  const fetchedByUrl = new Map<string, Promise<Awaited<ReturnType<typeof fetchJarProbe>>>>();
  // 同一个 JAR 常被几十个站点共享。校验结果按 URL 记忆化，否则每个站点都
  // 重新哈希整包，单次调用的 CPU/内存预算会被瞬间耗尽，分片永远落不了盘。
  const validationByUrl = new Map<string, { md5?: string; zipValid?: boolean }>();
  const workers = Array.from({ length: Math.min(JAR_PROBE_CONCURRENCY, tasks.length) }, async () => {
    while (cursor < tasks.length) {
      // 超过本轮时间预算就不再发起新的下载：单个 JAR 最坏要 16 秒（两次
      // 8 秒超时），16 个分组足以让整个分片被平台掐断，游标永远落不了盘。
      // 宁可这一轮不判 JAR，也不能让分片整体失败。
      if (Date.now() >= deadline) return;
      const task = tasks[cursor++];
      if (!task) break;
      let pending = fetchedByUrl.get(task.url);
      if (!pending) {
        const remaining = deadline - Date.now();
        const timeoutMs = Number.isFinite(remaining)
          ? Math.max(1000, Math.min(JAR_PROBE_TIMEOUT_MS, remaining))
          : JAR_PROBE_TIMEOUT_MS;
        pending = fetchJarProbe(task.url, timeoutMs);
        fetchedByUrl.set(task.url, pending);
      }
      const probe = await pending;
      const isFirstForUrl = !processedUrls.has(task.url);
      processedUrls.add(task.url);
      const parsed = parseSpiderString(task.raw);
      let validation = validationByUrl.get(task.url);
      if (!validation) {
        validation = { zipValid: probe.bytes ? isValidZip(probe.bytes) : undefined };
        validationByUrl.set(task.url, validation);
      }
      let md5Ok: boolean | undefined;
      if (parsed.md5 && probe.bytes) {
        if (probe.bytes.byteLength > JAR_PROBE_MD5_MAX_BYTES) {
          // 大包跳过摘要，只保留 ZIP 结构结论，避免把分片 CPU 打满。
          md5Ok = undefined;
        } else {
          if (!validation.md5) validation.md5 = md5Hex(probe.bytes);
          md5Ok = validation.md5.toLowerCase() === parsed.md5.trim().toLowerCase();
        }
      }
      const zipValid = validation.zipValid;
      const result: JarProbeResult = {
        key: task.key || task.site.key,
        siteKey: task.site.key,
        result: probe.result,
        speedMs: probe.speedMs,
        httpStatus: probe.status,
        bytes: probe.bytes?.byteLength,
        md5Verified: md5Ok,
        zipValid,
        cached: task.cached,
        message: probe.message,
        probedAt: new Date().toISOString(),
      };
      // MD5 是权威声明；完整 ZIP 与声明不一致时标记错误，由质量门禁剔除。
      if (result.result === 'ok' && md5Ok === false) result.result = 'error';
      resultMap.set(task.site.key, result);
      if (isFirstForUrl) {
        completed += 1;
        options.onProgress?.(completed, new Set(tasks.map((item) => item.url)).size);
      }
    }
  });
  await Promise.all(workers);

  // 预算耗尽时保留已有结论，避免因为一个慢 JAR 阻塞整轮聚合。
  for (const task of tasks) {
    if (processedUrls.has(task.url) || resultMap.has(task.site.key)) continue;
    const previous = previousJarProbe(previousEntries.get(task.site.key));
    resultMap.set(task.site.key, previous
      ? { ...previous, cached: task.cached, message: previous.message || 'probe-budget-exceeded' }
      : {
          key: task.key || task.site.key,
          siteKey: task.site.key,
          result: 'not_probed',
          speedMs: null,
          cached: task.cached,
          message: 'probe-budget-exceeded',
        });
  }
  return resultMap;
}

export function applyJarProbeToEntry(entry: SearchQualityEntry, probe: JarProbeResult | undefined): SearchQualityEntry {
  if (!probe) return entry;
  return {
    ...entry,
    jarProbeResult: probe.result,
    jarProbedAt: probe.probedAt ?? entry.jarProbedAt,
    jarSpeedMs: probe.speedMs,
    jarHttpStatus: probe.httpStatus,
    jarBytes: probe.bytes,
    jarMd5Verified: probe.md5Verified,
    jarZipValid: probe.zipValid,
    jarCached: probe.cached,
  };
}

export { md5Hex, isValidZip };
