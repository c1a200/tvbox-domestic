import { parseSpiderString } from './jar-proxy';
import type { TVBoxSite } from './types';

export interface RemoteJsonExtProbe {
  url: string;
  siteKeys: string[];
  status?: number;
  result: 'ok' | 'error' | 'timeout';
  hardInvalid: boolean;
  reason?: string;
}

const EXT_PROBE_TIMEOUT_MS = 6000;
const EXT_PROBE_CONCURRENCY = 4;

function remoteJsonExtUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!/^https?:\/\//i.test(trimmed)) return null;
  const parsed = parseSpiderString(trimmed);
  if (!/^https?:\/\//i.test(parsed.url)) return null;
  try {
    const url = new URL(parsed.url);
    return /\.json$/i.test(url.pathname) ? trimmed : null;
  } catch {
    return null;
  }
}

async function probeRemoteJsonExt(url: string): Promise<Omit<RemoteJsonExtProbe, 'siteKeys'>> {
  const source = parseSpiderString(url).url.replace(/;md5;.*$/i, '');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), EXT_PROBE_TIMEOUT_MS);
  try {
    const response = await fetch(source, {
      headers: { 'User-Agent': 'okhttp/3.12.0' },
      redirect: 'follow',
      signal: controller.signal,
    });
    const status = response.status;
    if (!response.ok) {
      const hardInvalid = status === 404 || status === 410;
      return {
        url,
        status,
        result: 'error',
        hardInvalid,
        reason: 'HTTP ' + status,
      };
    }
    const text = (await response.text()).replace(/^\uFEFF/, '').trim();
    if (!text) {
      return { url, status, result: 'error', hardInvalid: true, reason: 'empty JSON extension' };
    }
    try {
      const parsed = JSON.parse(text);
      if (!parsed || typeof parsed !== 'object') {
        return { url, status, result: 'error', hardInvalid: true, reason: 'JSON extension is not an object' };
      }
      return { url, status, result: 'ok', hardInvalid: false };
    } catch {
      return { url, status, result: 'error', hardInvalid: true, reason: 'invalid JSON extension' };
    }
  } catch (error: unknown) {
    const aborted = error instanceof Error && error.name === 'AbortError';
    return {
      url,
      status: 0,
      result: aborted ? 'timeout' : 'error',
      hardInvalid: false,
      reason: aborted ? 'timeout' : (error instanceof Error ? error.message : String(error)),
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Probe remote JSON extensions used by type=3 sites. Only definitive failures
 * (404/410, empty or unparsable JSON) are marked hardInvalid. Timeouts,
 * authentication failures and transient upstream errors stay as fallback
 * candidates for the client to verify.
 */
export async function probeRemoteJsonExtHealth(sites: TVBoxSite[]): Promise<RemoteJsonExtProbe[]> {
  const byUrl = new Map<string, string[]>();
  for (const site of sites) {
    if (!site || site.type !== 3) continue;
    const url = remoteJsonExtUrl(site.ext);
    if (!url) continue;
    const owners = byUrl.get(url);
    if (owners) owners.push(site.key);
    else byUrl.set(url, [site.key]);
  }
  const entries = [...byUrl.entries()].map(([url, siteKeys]) => ({ url, siteKeys }));
  const results = new Array<RemoteJsonExtProbe>(entries.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(EXT_PROBE_CONCURRENCY, entries.length) }, async () => {
    while (cursor < entries.length) {
      const index = cursor++;
      const entry = entries[index];
      results[index] = { ...entry, ...(await probeRemoteJsonExt(entry.url)) };
    }
  });
  await Promise.all(workers);
  return results;
}

export interface RemoteJsonExtFilterResult {
  sites: TVBoxSite[];
  probes: RemoteJsonExtProbe[];
  invalidSiteKeys: Set<string>;
}

/**
 * Remove sites whose remote JSON extension is definitively broken, while
 * preserving recoverable failures and all non-JSON/inline extensions.
 */
export async function filterInvalidRemoteJsonExtSites(sites: TVBoxSite[]): Promise<RemoteJsonExtFilterResult> {
  const probes = await probeRemoteJsonExtHealth(sites);
  const invalidSiteKeys = new Set<string>();
  for (const probe of probes) {
    if (!probe.hardInvalid) continue;
    for (const key of probe.siteKeys) invalidSiteKeys.add(key);
  }
  return {
    sites: invalidSiteKeys.size > 0 ? sites.filter((site) => !invalidSiteKeys.has(site.key)) : sites,
    probes,
    invalidSiteKeys,
  };
}
