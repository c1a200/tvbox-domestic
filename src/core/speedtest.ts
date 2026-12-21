import { TVBOX_UA, DEFAULT_SPEED_TEST_CONCURRENCY, DEFAULT_SPEED_TEST_BUDGET_MS } from './config';
import { logger } from './logger';
import { failureKindForHttpStatus, isInvalidProbeFailure } from './probe-classification';
import type { ProbeFailureKind, TVBoxSite } from './types';

export type ProbeResult = 'ok' | 'empty' | 'error' | 'timeout' | 'not_probed';

export interface SiteProbeResult {
  key: string;
  speedMs: number | null;
  result: ProbeResult;
  httpStatus?: number;
  failureKind?: ProbeFailureKind;
  consecutiveFailures?: number;
  lastSuccessTime?: string;
}

export interface SiteProbeOptions {
  headers?: Record<string, string>;
}

async function siteProbe(
  url: string,
  siteType: number,
  timeoutMs: number,
  deep: boolean,
  options: SiteProbeOptions = {},
  externalSignal?: AbortSignal,
): Promise<{ speedMs: number | null; result: ProbeResult; httpStatus?: number; failureKind?: ProbeFailureKind }> {
  const controller = new AbortController();
  const abortFromExternal = () => controller.abort();
  if (externalSignal?.aborted) controller.abort();
  else externalSignal?.addEventListener('abort', abortFromExternal, { once: true });
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const start = Date.now();
    const resp = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': TVBOX_UA, ...(options.headers || {}) },
    });
    const speedMs = Date.now() - start;

    if (!resp.ok) {
      await resp.body?.cancel().catch(() => undefined);
      return {
        speedMs: null,
        result: 'error',
        httpStatus: resp.status,
        failureKind: failureKindForHttpStatus(resp.status),
      };
    }

    const body = await resp.text();

    if (!deep) {
      return body.length > 0
        ? { speedMs, result: 'ok', httpStatus: resp.status }
        : { speedMs: null, result: 'empty', httpStatus: resp.status, failureKind: 'transient' };
    }

    const valid = validateResponseContent(siteType, body);
    return valid
      ? { speedMs, result: 'ok', httpStatus: resp.status }
      : { speedMs: null, result: 'empty', httpStatus: resp.status, failureKind: 'transient' };
  } catch (e: unknown) {
    const message = e instanceof Error ? e.message : String(e);
    if (/too many subrequests|subrequest limit|response closed due to connection limit/i.test(message)) {
      logger.warn('speedtest', 'Runtime request budget exhausted; preserving prior source evidence');
      return { speedMs: null, result: 'not_probed' };
    }
    if (e instanceof Error && e.name === 'AbortError') {
      return { speedMs: null, result: 'timeout', failureKind: 'transient' };
    }
    return { speedMs: null, result: 'error', failureKind: 'transient' };
  } finally {
    clearTimeout(timer);
    externalSignal?.removeEventListener('abort', abortFromExternal);
  }
}

async function siteProbeWithRetry(
  url: string,
  siteType: number,
  timeoutMs: number,
  deep: boolean,
  deadline: number,
  retries = 1,
  options: SiteProbeOptions = {},
  externalSignal?: AbortSignal,
): Promise<{ speedMs: number | null; result: ProbeResult; httpStatus?: number; failureKind?: ProbeFailureKind }> {
  for (let attempt = 0; attempt <= retries; attempt++) {
    // 外部硬预算已中止时立即退出，不再重试，避免拖住聚合。
    if (externalSignal?.aborted) return { speedMs: null, result: 'not_probed' };
    const remainingMs = deadline - Date.now();
    if (remainingMs <= 0) return { speedMs: null, result: 'not_probed' };

    const attemptTimeoutMs = Math.min(timeoutMs, remainingMs);
    const result = await siteProbe(url, siteType, attemptTimeoutMs, deep, options, externalSignal);
    if (result.result === 'ok' || result.result === 'not_probed' || result.failureKind === 'invalid') return result;
    if (attempt === retries || Date.now() >= deadline) return result;

    const waitMs = Math.min(500, Math.max(0, deadline - Date.now()));
    if (waitMs > 0) await new Promise(r => setTimeout(r, waitMs));
  }
  return { speedMs: null, result: 'error', failureKind: 'transient' };
}

function validateResponseContent(siteType: number, body: string): boolean {
  if (!body || body.length < 10) return false;

  if (siteType === 1) {
    try {
      const json = JSON.parse(body);
      if (Array.isArray(json.list) && json.list.length > 0) return true;
      if (Array.isArray(json.class) && json.class.length > 0) return true;
      return false;
    } catch {
      return false;
    }
  }

  if (siteType === 0) {
    if (body.includes('<list>') || body.includes('<video>') || body.includes('<class>')) return true;
    try {
      const json = JSON.parse(body);
      if (Array.isArray(json.list) && json.list.length > 0) return true;
      if (Array.isArray(json.class) && json.class.length > 0) return true;
      return false;
    } catch {
      return false;
    }
  }

  return body.length > 0;
}

export async function batchSiteSpeedTest(
  sites: TVBoxSite[],
  timeoutMs: number,
  deep = false,
  concurrency: number = DEFAULT_SPEED_TEST_CONCURRENCY,
  budgetMs: number = DEFAULT_SPEED_TEST_BUDGET_MS,
  headersByKey?: Map<string, Record<string, string>>,
): Promise<Map<string, SiteProbeResult>> {
  const tasks: Array<{ key: string; url: string; type: number; headers?: Record<string, string> }> = [];

  const orderedSites = [...sites].sort((a, b) => {
    const score = (site: TVBoxSite) => {
      let value = 0;
      if (site.searchable === 1) value += 100;
      if (site.quickSearch !== 0) value += 10;
      return value;
    };
    return score(b) - score(a);
  });

  for (const site of orderedSites) {
    const url = getTestableUrl(site);
    if (url) {
      tasks.push({ key: site.key, url, type: site.type, headers: headersByKey?.get(site.key) });
    }
  }

  if (tasks.length === 0) return new Map();

  logger.infoFields('speedtest', 'batch-start', { sites: tasks.length, deep, concurrency });

  const probeMap = new Map<string, SiteProbeResult>();
  const deadline = Date.now() + budgetMs;
  const batchController = new AbortController();
  let cursor = 0;
  let active = 0;
  let budgetExhausted = false;
  let updateCounter = 0;

  await new Promise<void>((resolve) => {
    let settled = false;
    let hardStopTimer: ReturnType<typeof setTimeout> | undefined;
    const finish = () => {
      if (settled) return;
      settled = true;
      if (hardStopTimer) clearTimeout(hardStopTimer);
      resolve();
    };

    function scheduleNext() {
      if (settled) return;
      while (active < concurrency && cursor < tasks.length) {
        if (Date.now() >= deadline) {
          budgetExhausted = true;
          break;
        }

        const task = tasks[cursor++];
        active++;
        updateCounter++;

        siteProbeWithRetry(task.url, task.type, timeoutMs, deep, deadline, 1, { headers: task.headers }, batchController.signal).then((probe) => {
          if (settled) return;
          probeMap.set(task.key, { key: task.key, ...probe });
          active--;

          if (updateCounter % 100 === 0) {
            logger.infoFields('speedtest', 'progress', { completed: probeMap.size, total: tasks.length });
          }

          scheduleNext();
        }).catch((error: unknown) => {
          if (settled) return;
          probeMap.set(task.key, { key: task.key, speedMs: null, result: 'error' });
          active--;
          logger.warn('speedtest', 'probe rejected: ' + (error instanceof Error ? error.message : String(error)));
          scheduleNext();
        });
      }

      if (active === 0) finish();
    }

    // 硬预算：即使个别探测未及时返回，也不让整个聚合无限等待。
    hardStopTimer = setTimeout(() => {
      budgetExhausted = true;
      batchController.abort();
      finish();
    }, Math.max(1000, deadline - Date.now() + 1000));

    scheduleNext();
  });

  if (budgetExhausted) {
    let completed = 0;
    let marked = 0;
    for (const task of tasks) {
      if (probeMap.has(task.key)) {
        completed++;
      } else {
        probeMap.set(task.key, { key: task.key, speedMs: null, result: 'not_probed' });
        marked++;
      }
    }
    logger.warnFields('speedtest', 'budget-exhausted', { completed, notProbed: marked, total: tasks.length });
  }

  const ok = [...probeMap.values()].filter(v => v.result === 'ok').length;
  const empty = [...probeMap.values()].filter(v => v.result === 'empty').length;
  const timedOut = [...probeMap.values()].filter(v => v.result === 'timeout').length;
  const invalid = [...probeMap.values()].filter(v => isInvalidProbeFailure(v)).length;
  const notProbed = [...probeMap.values()].filter(v => v.result === 'not_probed').length;
  logger.infoFields('speedtest', 'batch-done', { ok, empty, timeout: timedOut, invalid, notProbed, error: probeMap.size - ok - empty - timedOut - notProbed, total: probeMap.size });

  return probeMap;
}

/**
 * 是否具备可靠的服务端站点探测条件。
 *
 * type=3 是客户端插件/JS 运行时，不等价于标准 HTTP API。即使 api
 * 字段恰好是 http(s) 地址，客户端仍可能需要执行脚本、注入请求头、
 * 登录态或 JAR 才能完成搜索；对它做普通 GET 会产生“接口很快但应用
 * 实际不可用”的假阳性。因此 type=3 一律交给客户端验证，不能进入
 * 服务端 excellent/good/usable 排名。
 */
export function isSiteProbeable(site: TVBoxSite): boolean {
  if (site.type === 3) return false;
  return getTestableUrl(site) !== null;
}

export function appendSpeedToName(sites: TVBoxSite[], speedMap: Map<string, SiteProbeResult>): TVBoxSite[] {
  return sites.map((site) => {
    const probe = speedMap.get(site.key);
    if (!probe || probe.speedMs == null) return site;
    const seconds = (probe.speedMs / 1000).toFixed(1);
    return { ...site, name: `${site.name || site.key} [${seconds}s]` };
  });
}

export function filterUnreachableSites(
  sites: TVBoxSite[],
  speedMap: Map<string, SiteProbeResult>,
  protectedKeys: Set<string> = new Set(),
): { sites: TVBoxSite[]; filtered: number } {
  if (speedMap.size === 0) return { sites, filtered: 0 };

  const reachable: TVBoxSite[] = [];
  const invalid: TVBoxSite[] = [];
  let probed = 0;
  let transientFailures = 0;

  for (const site of sites) {
    if (protectedKeys.has(site.key)) {
      reachable.push(site);
      continue;
    }
    const probe = speedMap.get(site.key);
    if (!probe || probe.result === 'not_probed') {
      // 预算耗尽或未参与探测的源不能当作不可达，否则会误删大量有效源。
      reachable.push(site);
      continue;
    }

    probed++;
    if (probe.result === 'ok') {
      reachable.push(site);
    } else if (isInvalidProbeFailure(probe)) {
      invalid.push(site);
    } else {
      // 超时、空响应、401/403、429、5xx、反爬和网络错误都可能恢复，
      // 必须保留在候选池中；否则一次局部波动会让源永久消失。
      transientFailures++;
      reachable.push(site);
    }
  }

  logger.infoFields('speedtest', 'filter-done', {
    filtered: invalid.length,
    kept: reachable.length,
    transientFailures,
    probed,
    notProbed: speedMap.size - probed,
  });
  return { sites: reachable, filtered: invalid.length };
}

export function getTestableUrl(site: TVBoxSite): string | null {
  const api = site.api || '';

  if (site.type === 1 || site.type === 0) {
    if (!api.startsWith('http')) return null;
    return api.includes('?') ? `${api}&ac=list` : `${api}?ac=list`;
  }

  // type=3 is a client runtime/plugin, not a standard HTTP API. A direct
  // GET can be fast while the application still needs JS/JAR execution,
  // headers or login state. Never use it as a server-side quality probe.
  if (site.type === 3) return null;

  return null;
}
