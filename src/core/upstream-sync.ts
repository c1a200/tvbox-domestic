import {
  KV_LIVE_SOURCES,
  KV_MACCMS_SOURCES,
  KV_MANUAL_SOURCES,
} from './config';
import type { LiveSourceEntry, MacCMSSourceEntry, SourceEntry } from './types';
import type { Storage } from '../storage/interface';

export interface UpstreamSyncOptions {
  baseUrl: string;
  adminToken: string;
  timeoutMs: number;
}

export interface UpstreamSyncResult {
  attempted: boolean;
  synced: boolean;
  manualSources: number;
  maccmsSources: number;
  liveSources: number;
  error?: string;
}

function normalizeBaseUrl(value: string): string {
  return value.trim().replace(/\/+$/, '');
}

async function fetchJsonArray<T>(
  url: string,
  adminToken: string,
  timeoutMs: number,
): Promise<T[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status} from ${url}`);
    }
    const parsed: unknown = await response.json();
    if (!Array.isArray(parsed)) {
      throw new Error(`Expected a JSON array from ${url}`);
    }
    return parsed as T[];
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Mirror the upstream admin source lists into this independent local instance.
 * All three lists are fetched before anything is written, so a partial remote
 * failure never destroys the last good local snapshot.
 */
export async function syncUpstreamSources(
  storage: Storage,
  options: UpstreamSyncOptions,
): Promise<UpstreamSyncResult> {
  const baseUrl = normalizeBaseUrl(options.baseUrl);
  if (!baseUrl) {
    return {
      attempted: false,
      synced: false,
      manualSources: 0,
      maccmsSources: 0,
      liveSources: 0,
    };
  }
  if (!options.adminToken) {
    return {
      attempted: true,
      synced: false,
      manualSources: 0,
      maccmsSources: 0,
      liveSources: 0,
      error: 'UPSTREAM_ADMIN_TOKEN is empty',
    };
  }

  try {
    const [manualSources, maccmsSources, liveSources] = await Promise.all([
      fetchJsonArray<SourceEntry>(`${baseUrl}/admin/sources`, options.adminToken, options.timeoutMs),
      fetchJsonArray<MacCMSSourceEntry>(`${baseUrl}/admin/maccms`, options.adminToken, options.timeoutMs),
      fetchJsonArray<LiveSourceEntry>(`${baseUrl}/admin/lives`, options.adminToken, options.timeoutMs),
    ]);

    await storage.put(KV_MANUAL_SOURCES, JSON.stringify(manualSources));
    await storage.put(KV_MACCMS_SOURCES, JSON.stringify(maccmsSources));
    await storage.put(KV_LIVE_SOURCES, JSON.stringify(liveSources));

    return {
      attempted: true,
      synced: true,
      manualSources: manualSources.length,
      maccmsSources: maccmsSources.length,
      liveSources: liveSources.length,
    };
  } catch (error: unknown) {
    return {
      attempted: true,
      synced: false,
      manualSources: 0,
      maccmsSources: 0,
      liveSources: 0,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}
