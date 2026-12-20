const fs = require('fs');
const path = require('path');
const { buildSync } = require('esbuild');

const root = path.resolve(__dirname, '..');
const outDir = path.join(root, '.tmp-regression-build');
fs.mkdirSync(outDir, { recursive: true });
const outfile = path.join(outDir, 'config-edge-cache.cjs');
const cfEntryOutfile = path.join(outDir, 'cf-entry.cjs');

buildSync({
  entryPoints: [path.join(root, 'src/core/config-edge-cache.ts')],
  bundle: true,
  platform: 'node',
  target: 'node18',
  format: 'cjs',
  outfile,
});

buildSync({
  entryPoints: [path.join(root, 'src/cf-entry.ts')],
  bundle: true,
  platform: 'node',
  target: 'node18',
  format: 'cjs',
  outfile: cfEntryOutfile,
});

const {
  configEdgeCacheUrl,
  isConfigEdgeCacheableRequest,
  isLiveSourceEdgeCacheableRequest,
  serveConfigWithEdgeCache,
} = require(outfile);
const cfWorker = require(cfEntryOutfile).default;

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

class MemoryEdgeCache {
  constructor() {
    this.entries = new Map();
  }

  async match(request) {
    const entry = this.entries.get(request.url);
    return entry ? entry.clone() : undefined;
  }

  async put(request, response) {
    this.entries.set(request.url, response.clone());
  }

  async delete(request) {
    return this.entries.delete(request.url);
  }
}

const CONFIG_CACHE_PARAM = '__tvbox_edge_cache';
const CONFIG_CACHE_VERSION = 'v2';

function configCacheKey(url) {
  const key = new URL(url);
  key.search = '';
  key.searchParams.set(CONFIG_CACHE_PARAM, CONFIG_CACHE_VERSION);
  return key.toString();
}

function configJson(marker, sites = [{ key: marker }]) {
  return JSON.stringify({ sites });
}

function createContext() {
  const tasks = [];
  return {
    tasks,
    waitUntil(promise) {
      tasks.push(promise);
    },
  };
}

async function flush(context) {
  await Promise.all(context.tasks.splice(0));
}

(async () => {
  {
    const cacheable = [
      'https://box.example/',
      'https://box.example/index.json',
      'https://box.example/config-full.json',
      'https://box.example/auth/code-a',
      'https://box.example/auth/code-a/',
      'https://box.example/auth/code-a/index.json',
      'https://box.example/auth/code-a/config-full.json',
      'https://box.example/live',
      'https://box.example/lives',
      'https://box.example/live-config',
      'https://box.example/auth/code-a/live',
      'https://box.example/auth/code-a/lives',
      'https://box.example/auth/code-a/live-config',
    ];
    for (const url of cacheable) {
      assert(isConfigEdgeCacheableRequest(new Request(url)), url + ' must be edge-cacheable');
    }
    const nonCacheable = [
      new Request('https://box.example/', { method: 'POST' }),
      new Request('https://box.example/admin'),
      new Request('https://box.example/auth/code-a/other.json'),
    ];
    for (const request of nonCacheable) {
      assert(!isConfigEdgeCacheableRequest(request), new URL(request.url).pathname + ' must bypass config edge cache');
    }
    assert(
      configEdgeCacheUrl(new Request('https://box.example/config-full.json?cachebuster=1')) ===
        'https://box.example/config-full.json',
      'config cache URLs must ignore query strings',
    );
    for (const url of [
      'https://box.example/live/abc',
      'https://box.example/lives/abc',
      'https://box.example/auth/code-a/live/abc',
      'https://box.example/auth/code-a/lives/abc',
    ]) {
      assert(isLiveSourceEdgeCacheableRequest(new Request(url)),
        url + ' must be recognized as a single live source path');
      assert(!isConfigEdgeCacheableRequest(new Request(url)),
        url + ' must remain opt-in for the CF Worker live source cache');
    }
    for (const url of [
      'https://box.example/live/abc/extra',
      'https://box.example/auth/code-a/live/abc/extra',
      'https://box.example/live/abc/',
    ]) {
      assert(!isLiveSourceEdgeCacheableRequest(new Request(url)),
        url + ' must not match the single live source cache');
    }
  }

  {
    const cache = new MemoryEdgeCache();
    const context = createContext();
    let now = 1000;
    let calls = 0;
    const compute = async () => {
      calls++;
      return new Response('{"sites":[{"key":"source-a"}]}', {
        status: 200,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Disposition': 'attachment; filename="tvbox-config-full.json"',
          'Cache-Control': 'public, max-age=30, stale-while-revalidate=60',
          'Access-Control-Allow-Origin': '*',
          ETag: '"etag-a"',
          'Content-Length': '30',
        },
      });
    };

    const first = await serveConfigWithEdgeCache(
      new Request('https://box.example/config-full.json?first=1'),
      context,
      compute,
      { cache, now: () => now },
    );
    assert(first.status === 200 && calls === 1, 'first config request must compute once');
    await flush(context);
    assert(cache.entries.size === 1, 'successful config response must be written to edge cache');

    const second = await serveConfigWithEdgeCache(
      new Request('https://box.example/config-full.json?second=2'),
      context,
      compute,
      { cache, now: () => now + 5000 },
    );
    assert(second.status === 200 && calls === 1, 'query variants must hit the same edge cache entry');
    assert(await second.text() === '{"sites":[{"key":"source-a"}]}', 'cached body must be preserved');
    assert(second.headers.get('etag') === '"etag-a"', 'cached ETag must be preserved');
    assert(second.headers.get('content-length') === '30',
      'cached 200 content length must be preserved');
    assert(second.headers.get('content-disposition') === 'attachment; filename="tvbox-config-full.json"',
      'cached download header must be preserved');
    assert(second.headers.get('cache-control') === 'public, max-age=30, stale-while-revalidate=60',
      'cached cache-control must be preserved');
    assert(second.headers.get('access-control-allow-origin') === '*',
      'cached CORS header must be preserved');
    assert(second.headers.get('x-tvbox-edge-cached-at') === null,
      'internal edge-cache timestamp must not leak to clients');
    assert(second.headers.get('x-tvbox-origin-cache-control') === null,
      'internal origin cache-control metadata must not leak to clients');

    await serveConfigWithEdgeCache(
      new Request('https://other.example/config-full.json'),
      context,
      compute,
      { cache, now: () => now + 6000 },
    );
    await flush(context);
    assert(calls === 2 && cache.entries.size === 2,
      'the same pathname on another host must use an isolated cache entry');

    await serveConfigWithEdgeCache(
      new Request('https://box.example/auth/code-b/config-full.json'),
      context,
      compute,
      { cache, now: () => now + 7000 },
    );
    await flush(context);
    assert(calls === 3 && cache.entries.size === 3,
      'different auth paths must use isolated cache entries');

    const notModified = await serveConfigWithEdgeCache(
      new Request('https://box.example/config-full.json', {
        headers: { 'If-None-Match': 'W/"etag-a"' },
      }),
      context,
      compute,
      { cache, now: () => now + 8000 },
    );
    assert(notModified.status === 304 && calls === 3, 'matching If-None-Match must return 304 from edge cache');
    assert(await notModified.text() === '', '304 edge-cache response must have an empty body');
    assert(notModified.headers.get('etag') === '"etag-a"', '304 edge-cache response must keep its ETag');
    assert(notModified.headers.get('content-disposition') === 'attachment; filename="tvbox-config-full.json"',
      '304 edge-cache response must keep its download header');
    assert(notModified.headers.get('content-length') === null,
      '304 edge-cache response must not carry the cached 200 content length');
    assert(notModified.headers.get('x-tvbox-origin-cache-control') === null,
      '304 edge-cache response must not leak internal cache metadata');

    await serveConfigWithEdgeCache(
      new Request('https://box.example/config-full.json', {
        headers: { 'If-None-Match': '"different"' },
      }),
      context,
      compute,
      { cache, now: () => now + 9000 },
    );
    await flush(context);
    assert(calls === 3, 'non-matching If-None-Match must still be served from edge cache');
  }

  {
    const cache = new MemoryEdgeCache();
    const context = createContext();
    const body = '{"sites":[{"key":"edge-hit"}]}';
    const now = Date.now();
    cache.entries.set(configCacheKey('https://tvbox.example/config-full.json'), new Response(body, {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': 'attachment; filename="tvbox-config-full.json"',
        ETag: '"edge-hit"',
        Age: '336',
        'Cache-Control': 'public, max-age=86430',
        'X-TVBox-Origin-Cache-Control': 'public, max-age=30, stale-while-revalidate=60',
        'X-TVBox-Edge-Cached-At': String(now),
      },
    }));
    const originalCaches = global.caches;
    try {
      global.caches = { default: cache };
      const env = {
        get TVBOX_KV() {
          throw new Error('KV must not be accessed on a Worker config cache HIT');
        },
      };
      const response = await cfWorker.fetch(
        new Request('https://tvbox.example/config-full.json?client=1'),
        env,
        context,
      );
      assert(response.status === 200 && await response.text() === body,
        'CF Worker must serve config directly from its edge cache');
      assert(response.headers.get('cache-control') === 'public, max-age=30, stale-while-revalidate=60',
        'CF Worker cache HIT must restore the client cache-control header');
      assert(response.headers.get('x-tvbox-edge-cached-at') === null
        && response.headers.get('x-tvbox-origin-cache-control') === null
        && response.headers.get('age') === null,
      'CF Worker cache HIT must strip internal cache metadata and age');
      await flush(context);
      assert(context.tasks.length === 0,
        'CF Worker fresh cache HIT must not schedule any compute or refresh work');
    } finally {
      if (originalCaches === undefined) delete global.caches;
      else global.caches = originalCaches;
    }
  }

  {
    const cache = new MemoryEdgeCache();
    const context = createContext();
    let now = 1000;
    let calls = 0;
    const staleContext = createContext();
    let releaseRefresh;
    const refreshGate = new Promise((resolve) => {
      releaseRefresh = resolve;
    });
    const compute = async () => {
      calls++;
      if (calls === 2) await refreshGate;
      return new Response(configJson('body-' + calls), {
        status: 200,
        headers: {
          ETag: '"etag-' + calls + '"',
          'Cache-Control': 'public, max-age=30, stale-while-revalidate=300',
        },
      });
    };

    await serveConfigWithEdgeCache(
      new Request('https://box.example/index.json'),
      context,
      compute,
      { cache, now: () => now },
    );
    await flush(context);
    now += 30000;
    const stale = await serveConfigWithEdgeCache(
      new Request('https://box.example/index.json'),
      staleContext,
      compute,
      { cache, now: () => now },
    );
    assert(stale.status === 200 && await stale.text() === configJson('body-1'),
      'stale edge cache entries must return immediately during revalidation');
    assert(stale.headers.get('cache-control') === 'public, max-age=30, stale-while-revalidate=300',
      'stale responses must preserve the client cache-control policy');
    const duplicate = await serveConfigWithEdgeCache(
      new Request('https://box.example/index.json?duplicate=1'),
      staleContext,
      compute,
      { cache, now: () => now + 100 },
    );
    assert(await duplicate.text() === configJson('body-1') && staleContext.tasks.length === 1,
      'concurrent stale requests must reuse one background refresh');
    releaseRefresh();
    await flush(staleContext);
    assert(calls === 2, 'expired edge cache entries must trigger exactly one background recompute');

    const fresh = await serveConfigWithEdgeCache(
      new Request('https://box.example/index.json'),
      context,
      compute,
      { cache, now: () => now + 200 },
    );
    assert(await fresh.text() === configJson('body-2') && fresh.headers.get('etag') === '"etag-2"',
      'the refreshed response must become the next cache hit');

    now += 40000;
    const staleAgain = await serveConfigWithEdgeCache(
      new Request('https://box.example/index.json'),
      staleContext,
      compute,
      { cache, now: () => now },
    );
    assert(await staleAgain.text() === configJson('body-2'),
      'a second expired entry must also serve stale before revalidation');
    await flush(staleContext);
    const refreshAgain = await serveConfigWithEdgeCache(
      new Request('https://box.example/index.json'),
      context,
      compute,
      { cache, now: () => now + 1 },
    );
    assert(await refreshAgain.text() === configJson('body-3'),
      'background refresh state must be released after a completed refresh');
  }

  {
    const cache = new MemoryEdgeCache();
    const context = createContext();
    let now = 1000;
    let calls = 0;
    const seenRequests = [];
    const compute = async (requestOverride) => {
      calls++;
      assert(requestOverride instanceof Request, 'config compute must receive a Request');
      seenRequests.push(requestOverride);
      return new Response(configJson('cacheable-body-' + calls), {
        status: 200,
        headers: {
          ETag: '"etag-' + calls + '"',
          'Cache-Control': 'public, max-age=30, stale-while-revalidate=1800',
        },
      });
    };

    await serveConfigWithEdgeCache(
      new Request('https://box.example/config-full.json?initial=1'),
      context,
      compute,
      { cache, now: () => now },
    );
    await flush(context);
    now += 30000;

    const conditionalStale = await serveConfigWithEdgeCache(
      new Request('https://box.example/config-full.json?client=1', {
        headers: {
          'If-None-Match': '"etag-1"',
          'If-Modified-Since': 'Wed, 21 Oct 2015 07:28:00 GMT',
          Range: 'bytes=0-12',
        },
      }),
      context,
      compute,
      { cache, now: () => now },
    );
    assert(conditionalStale.status === 304 && await conditionalStale.text() === '',
      'matching conditional stale requests must still return 304 immediately');
    await flush(context);
    assert(calls === 2, 'conditional stale requests must still refresh the edge cache in background');
    const refreshRequest = seenRequests[1];
    assert(refreshRequest.method === 'GET' && refreshRequest.url === 'https://box.example/config-full.json',
      'background refresh must use a clean canonical GET request');
    for (const header of [
      'if-none-match',
      'if-modified-since',
      'if-match',
      'if-unmodified-since',
      'range',
      'if-range',
    ]) {
      assert(refreshRequest.headers.get(header) === null,
        'background refresh must strip ' + header);
    }

    const refreshed = await serveConfigWithEdgeCache(
      new Request('https://box.example/config-full.json'),
      context,
      compute,
      { cache, now: () => now + 100 },
    );
    assert(refreshed.status === 200
      && await refreshed.text() === configJson('cacheable-body-2')
      && refreshed.headers.get('etag') === '"etag-2"',
    'unconditional background refresh must replace an expired cache entry');
    assert(calls === 2, 'refreshed conditional cache entry must become a fresh cache hit');
  }

  {
    const cache = new MemoryEdgeCache();
    const context = createContext();
    let now = 1000;
    let calls = 0;
    const compute = async () => new Response(configJson('day-old-body-' + (++calls)), {
      status: 200,
      headers: { ETag: '"day-' + calls + '"' },
    });

    await serveConfigWithEdgeCache(
      new Request('https://box.example/config-full.json'),
      context,
      compute,
      { cache, now: () => now },
    );
    await flush(context);
    now += 2 * 60 * 1000;

    const stale = await serveConfigWithEdgeCache(
      new Request('https://box.example/config-full.json'),
      context,
      compute,
      { cache, now: () => now },
    );
    assert(stale.status === 200 && await stale.text() === configJson('day-old-body-1'),
      'config edge cache must serve the last good body inside the stale window');
    await flush(context);
    assert(calls === 2, 'long-idle config cache must refresh in the background');

    const fresh = await serveConfigWithEdgeCache(
      new Request('https://box.example/config-full.json'),
      context,
      compute,
      { cache, now: () => now + 100 },
    );
    assert(await fresh.text() === configJson('day-old-body-2'),
      'background refresh after long idle must replace the stale config');
  }

  {
    const cache = new MemoryEdgeCache();
    const context = createContext();
    let now = 1000;
    let calls = 0;
    const compute = async () => {
      calls++;
      return new Response(configJson('expired-body-' + calls), {
        status: 200,
        headers: { ETag: '"expired-' + calls + '"' },
      });
    };

    await serveConfigWithEdgeCache(
      new Request('https://box.example/index.json'),
      context,
      compute,
      { cache, now: () => now, ttlMs: 1000, staleWhileRevalidateMs: 2000 },
    );
    await flush(context);
    now += 3000;
    const expired = await serveConfigWithEdgeCache(
      new Request('https://box.example/index.json'),
      context,
      compute,
      { cache, now: () => now, ttlMs: 1000, staleWhileRevalidateMs: 2000 },
    );
    assert(calls === 2 && await expired.text() === configJson('expired-body-2'),
      'entries past the stale window must block for a synchronous refresh');
  }

  {
    const cache = new MemoryEdgeCache();
    const context = createContext();
    let calls = 0;
    for (const status of [401, 403, 500, 503]) {
      const response = await serveConfigWithEdgeCache(
        new Request('https://box.example/'),
        context,
        async () => {
          calls++;
          return new Response('failure', { status });
        },
        { cache },
      );
      assert(response.status === status, 'error status must pass through unchanged');
    }
    await flush(context);
    assert(calls === 4 && cache.entries.size === 0,
      'non-200 config responses must never be stored in edge cache');

    const nonCacheable = await serveConfigWithEdgeCache(
      new Request('https://box.example/live/abc'),
      context,
      async () => {
        calls++;
        return new Response('live', { status: 200 });
      },
      { cache },
    );
    assert(nonCacheable.status === 200 && calls === 5 && cache.entries.size === 0,
      'single live source routes must bypass edge cache unless CF explicitly enables them');

    for (const body of ['', 'not-json', '{"sites":[]}', '{"sites":null}', '[]']) {
      const invalidCache = new MemoryEdgeCache();
      let invalidCalls = 0;
      const invalid = await serveConfigWithEdgeCache(
        new Request('https://box.example/'),
        context,
        async () => {
          invalidCalls++;
          return new Response(body, { status: 200 });
        },
        { cache: invalidCache },
      );
      await flush(context);
      assert(invalid.status === 200 && invalidCalls === 1 && invalidCache.entries.size === 0,
        'non-deliverable config body must be returned without being cached: ' + JSON.stringify(body));
      await serveConfigWithEdgeCache(
        new Request('https://box.example/'),
        context,
        async () => {
          invalidCalls++;
          return new Response(configJson('recovered'), { status: 200 });
        },
        { cache: invalidCache },
      );
      await flush(context);
      assert(invalidCalls === 2 && invalidCache.entries.size === 1,
        'non-deliverable config body must not poison later requests');
    }
  }

  {
    const cache = new MemoryEdgeCache();
    const context = createContext();
    let now = 1000;
    let calls = 0;
    const readyBody = '央视,#genre#\nCCTV-1,https://live.example/cctv1.m3u8\n';
    const compute = async () => {
      calls++;
      return new Response(readyBody, {
        status: 200,
        headers: {
          'Content-Type': 'text/plain; charset=utf-8',
          'Cache-Control': 'no-store',
          'X-Live-Source-State': 'ready',
          'X-Live-Source-Filtered': '1',
        },
      });
    };

    const first = await serveConfigWithEdgeCache(
      new Request('https://box.example/live?client=1'),
      context,
      compute,
      { cache, now: () => now },
    );
    assert(first.status === 200 && await first.text() === readyBody,
      'first live aggregate request must return the origin body');
    await flush(context);
    assert(calls === 1 && cache.entries.size === 1,
      'ready live aggregate responses must be written to edge cache');

    const hit = await serveConfigWithEdgeCache(
      new Request('https://box.example/live?client=2'),
      context,
      compute,
      { cache, now: () => now + 59000 },
    );
    assert(hit.status === 200 && await hit.text() === readyBody && calls === 1,
      'fresh live aggregate cache hits must not recompute within 60 seconds');
    assert(hit.headers.get('x-live-source-state') === 'ready',
      'cached live responses must preserve X-Live-Source-State');
    assert(hit.headers.get('x-live-source-filtered') === '1',
      'cached live responses must preserve X-Live-Source-Filtered');
    assert(hit.headers.get('cache-control') === 'no-store',
      'cached live responses must preserve the origin no-store client policy');

    const stale = await serveConfigWithEdgeCache(
      new Request('https://box.example/live'),
      context,
      compute,
      { cache, now: () => now + 61000 },
    );
    assert(stale.status === 200 && await stale.text() === readyBody,
      'stale live cache entries must still serve immediately');
    await flush(context);
    assert(calls === 2, 'live cache entries stale after 60 seconds must refresh in background');

    const refreshed = await serveConfigWithEdgeCache(
      new Request('https://box.example/live'),
      context,
      compute,
      { cache, now: () => now + 62000 },
    );
    assert(refreshed.status === 200 && calls === 2,
      'refreshed live cache entries must become fresh hits again');

    await serveConfigWithEdgeCache(
      new Request('https://box.example/auth/code-a/live'),
      context,
      compute,
      { cache, now: () => now + 62000 },
    );
    await flush(context);
    assert(calls === 3 && cache.entries.size === 2,
      'different auth live paths must use isolated cache entries');
  }

  {
    const cases = [
      { name: 'rebuilding', state: 'rebuilding', body: '' },
      { name: 'disabled', state: 'disabled', body: '' },
      { name: 'unavailable', state: 'unavailable', body: '' },
      { name: 'body without genre marker', state: 'ready', body: 'no live sources' },
    ];
    for (const item of cases) {
      const cache = new MemoryEdgeCache();
      const context = createContext();
      let calls = 0;
      const compute = async () => {
        calls++;
        return new Response(item.body, {
          status: 200,
          headers: {
            'Content-Type': 'text/plain; charset=utf-8',
            'Cache-Control': 'no-store',
            'X-Live-Source-State': item.state,
          },
        });
      };
      const first = await serveConfigWithEdgeCache(
        new Request('https://box.example/live'),
        context,
        compute,
        { cache },
      );
      await flush(context);
      assert(first.status === 200 && calls === 1 && cache.entries.size === 0,
        item.name + ' live responses must never be cached');
      const second = await serveConfigWithEdgeCache(
        new Request('https://box.example/live'),
        context,
        compute,
        { cache },
      );
      await flush(context);
      assert(second.status === 200 && calls === 2,
        item.name + ' live responses must be recomputed on each request');
    }
  }

  {
    const cache = new MemoryEdgeCache();
    const context = createContext();
    let now = 1000;
    let calls = 0;
    const readyBody = '央视,#genre#\nCCTV-1,https://live.example/cctv1.m3u8\n';
    const compute = async () => {
      calls++;
      if (calls === 1) {
        return new Response(readyBody, {
          status: 200,
          headers: {
            'Content-Type': 'text/plain; charset=utf-8',
            'Cache-Control': 'no-store',
            'X-Live-Source-State': 'ready',
          },
        });
      }
      return new Response('', {
        status: 200,
        headers: {
          'Content-Type': 'text/plain; charset=utf-8',
          'Cache-Control': 'no-store',
          'X-Live-Source-State': 'rebuilding',
        },
      });
    };

    await serveConfigWithEdgeCache(
      new Request('https://box.example/live'),
      context,
      compute,
      { cache, now: () => now },
    );
    await flush(context);
    const stale = await serveConfigWithEdgeCache(
      new Request('https://box.example/live'),
      context,
      compute,
      { cache, now: () => now + 61000 },
    );
    assert(await stale.text() === readyBody && stale.headers.get('x-live-source-state') === 'ready',
      'stale live cache must keep serving the last valid body while refreshing');
    await flush(context);
    assert(calls === 2, 'stale live cache must trigger a background refresh');

    const stillValid = await serveConfigWithEdgeCache(
      new Request('https://box.example/live'),
      context,
      compute,
      { cache, now: () => now + 62000 },
    );
    assert(await stillValid.text() === readyBody && stillValid.headers.get('x-live-source-state') === 'ready',
      'rebuilding refreshes must not overwrite a valid live cache entry');
    await flush(context);
    assert(calls === 3, 'the preserved stale entry must still refresh on later requests');
  }

  {
    const cache = new MemoryEdgeCache();
    const context = createContext();
    const now = Date.now();
    const legacyUrl = 'https://tvbox.example/config-full.json';
    const legacyBody = configJson('legacy-poison');
    cache.entries.set(legacyUrl, new Response(legacyBody, {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'X-TVBox-Edge-Cached-At': String(now),
        'Cache-Control': 'public, max-age=86430',
      },
    }));
    const originalCaches = global.caches;
    let kvReads = 0;
    try {
      global.caches = { default: cache };
      const env = {
        TVBOX_KV: {
          async get() {
            kvReads++;
            return null;
          },
          async put() {},
          async list() { return { keys: [], list_complete: true }; },
          async delete() {},
        },
      };
      const response = await cfWorker.fetch(
        new Request('https://tvbox.example/config-full.json'),
        env,
        context,
      );
      assert(kvReads > 0 && response.status !== 200
        && !(await response.text()).includes('legacy-poison'),
      'versioned edge cache must ignore an unscoped legacy cache entry');
    } finally {
      if (originalCaches === undefined) delete global.caches;
      else global.caches = originalCaches;
    }
  }

  {
    const cache = new MemoryEdgeCache();
    const context = createContext();
    const now = Date.now();
    cache.entries.set(
      configCacheKey('https://tvbox.example/config-full.json'),
      new Response('{"sites":[]}', {
        status: 200,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'X-TVBox-Edge-Cached-At': String(now),
          'Cache-Control': 'public, max-age=86430',
        },
      }),
    );
    let calls = 0;
    const recovered = await serveConfigWithEdgeCache(
      new Request('https://tvbox.example/config-full.json'),
      context,
      async () => {
        calls++;
        return new Response(configJson('recovered-from-empty'), { status: 200 });
      },
      { cache, now: () => now + 1000 },
    );
    assert(calls === 1 && await recovered.text() === configJson('recovered-from-empty'),
      'a fresh cached empty-sites response must be discarded and recomputed');
    await flush(context);
    assert(cache.entries.has(configCacheKey('https://tvbox.example/config-full.json')),
      'recomputed config must replace a cached empty-sites response');
  }

  {
    const cache = new MemoryEdgeCache();
    const context = createContext();
    let now = 1000;
    let calls = 0;
    const compute = async () => {
      calls++;
      if (calls === 2) return new Response('{"sites":[]}', { status: 200 });
      return new Response(configJson('valid-' + calls), {
        status: 200,
        headers: { ETag: '"valid-' + calls + '"' },
      });
    };
    await serveConfigWithEdgeCache(
      new Request('https://box.example/config-full.json'),
      context,
      compute,
      { cache, now: () => now },
    );
    await flush(context);
    now += 31000;
    const stale = await serveConfigWithEdgeCache(
      new Request('https://box.example/config-full.json'),
      context,
      compute,
      { cache, now: () => now },
    );
    assert(await stale.text() === configJson('valid-1'),
      'stale valid config must be served while background refresh runs');
    await flush(context);
    assert(calls === 2, 'empty background refresh must not overwrite a valid cached config');
    const afterRefresh = await serveConfigWithEdgeCache(
      new Request('https://box.example/config-full.json'),
      context,
      compute,
      { cache, now: () => now + 100 },
    );
    assert(await afterRefresh.text() === configJson('valid-1'),
      'cached valid config must remain available after an empty refresh');
  }

  {
    const cache = {
      async match() {
        return undefined;
      },
      async put() {
        throw new Error('cache storage unavailable');
      },
      async delete() {
        return false;
      },
    };
    const context = createContext();
    const response = await serveConfigWithEdgeCache(
      new Request('https://box.example/'),
      context,
      async () => new Response(configJson('write-failure'), { status: 200 }),
      { cache },
    );
    await flush(context);
    assert(response.status === 200 && await response.text() === configJson('write-failure'),
      'cache write failures must not fail config delivery');
  }

  {
    const cache = new MemoryEdgeCache();
    const context = createContext();
    let now = 1000;
    let calls = 0;
    const bodyText = '{"sites":[{"key":"streamed-source"}]}';
    const bodyBytes = Buffer.from(bodyText, 'utf8');
    const compute = async () => {
      calls++;
      const stream = new ReadableStream({
        start(controller) {
          controller.enqueue(bodyBytes.subarray(0, 11));
          controller.enqueue(bodyBytes.subarray(11));
          controller.close();
        },
      });
      return new Response(stream, {
        status: 200,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          ETag: '"streamed-etag"',
          'Content-Disposition': 'attachment; filename="tvbox-config-full.json"',
          'Access-Control-Allow-Origin': '*',
          'Cache-Control': 'public, max-age=30, stale-while-revalidate=60',
        },
      });
    };

    const first = await serveConfigWithEdgeCache(
      new Request('https://box.example/config-full.json'),
      context,
      compute,
      { cache, now: () => now },
    );
    assert(first.status === 200 && await first.text() === bodyText,
      'buffered streaming config must still return its complete body');
    assert(first.headers.get('content-length') === String(bodyBytes.byteLength),
      'buffered streaming config must expose its exact byte length');
    await flush(context);
    assert(calls === 1 && cache.entries.size === 1,
      'buffered streaming config must be stored as one cache entry');
    const stored = await cache.match(new Request(configCacheKey('https://box.example/config-full.json')));
    assert(stored && await stored.text() === bodyText,
      'stored streaming config must contain the complete body');
    assert(stored.headers.get('content-length') === String(bodyBytes.byteLength),
      'stored streaming config must keep the exact content length');

    const hit = await serveConfigWithEdgeCache(
      new Request('https://box.example/config-full.json'),
      context,
      compute,
      { cache, now: () => now + 1000 },
    );
    assert(hit.status === 200 && await hit.text() === bodyText && calls === 1,
      'buffered streaming config must be served from cache on the next request');
    assert(hit.headers.get('content-length') === String(bodyBytes.byteLength),
      'replayed cache body must expose its exact content length');
    assert(hit.headers.get('etag') === '"streamed-etag"',
      'replayed cache body must preserve ETag');
    assert(hit.headers.get('content-disposition') === 'attachment; filename="tvbox-config-full.json"',
      'replayed cache body must preserve the download header');
    assert(hit.headers.get('access-control-allow-origin') === '*',
      'replayed cache body must preserve CORS');

    const notModified = await serveConfigWithEdgeCache(
      new Request('https://box.example/config-full.json', {
        headers: { 'If-None-Match': '"streamed-etag"' },
      }),
      context,
      compute,
      { cache, now: () => now + 2000 },
    );
    assert(notModified.status === 304 && await notModified.text() === '',
      'buffered cache hits must still support conditional 304 responses');
    assert(notModified.headers.get('content-length') === null,
      'conditional 304 responses must omit the stored body length');
  }

  {
    const cache = new MemoryEdgeCache();
    const context = createContext();
    let calls = 0;
    const oversizedBody = 'x'.repeat(1024);
    const firstResponse = await serveConfigWithEdgeCache(
      new Request('https://box.example/'),
      context,
      () => {
        calls++;
        return new Response(oversizedBody, {
          status: 200,
          headers: { 'Content-Length': String(Buffer.byteLength(oversizedBody, 'utf8')) },
        });
      },
      { cache, maxBodyBytes: 512 },
    );
    assert(await firstResponse.text() === oversizedBody,
      'responses above the buffer limit must pass through completely');
    const oversizedStream = await serveConfigWithEdgeCache(
      new Request('https://box.example/index.json'),
      context,
      () => {
        return new Response(new ReadableStream({
          start(controller) {
            controller.enqueue(Buffer.from('x'.repeat(400), 'utf8'));
            controller.enqueue(Buffer.from('x'.repeat(400), 'utf8'));
            controller.enqueue(Buffer.from('x'.repeat(224), 'utf8'));
            controller.close();
          },
        }), { status: 200 });
      },
      { cache, maxBodyBytes: 512 },
    );
    assert(await oversizedStream.text() === oversizedBody,
      'streaming responses above the buffer limit must pass through completely');
    cache.entries.set(configCacheKey('https://box.example/config-full.json'), new Response(oversizedBody, {
      status: 200,
      headers: {
        'X-TVBox-Edge-Cached-At': '1000',
        'Content-Length': String(Buffer.byteLength(oversizedBody, 'utf8')),
      },
    }));
    const oversizedCached = await serveConfigWithEdgeCache(
      new Request('https://box.example/config-full.json'),
      context,
      () => {
        calls++;
        return new Response(configJson('fresh-fallback'), { status: 200 });
      },
      { cache, maxBodyBytes: 512, now: () => 2000 },
    );
    assert(await oversizedCached.text() === configJson('fresh-fallback'),
      'an oversized stored entry must be discarded and recomputed');
    await flush(context);
    assert(calls === 2 && cache.entries.size === 1
      && cache.entries.has(configCacheKey('https://box.example/config-full.json'))
      && await cache.entries.get(configCacheKey('https://box.example/config-full.json')).text()
        === configJson('fresh-fallback'),
      'discarded oversized entries must be replaced by a valid cacheable response');
  }

  {
    const cache = new MemoryEdgeCache();
    const context = createContext();
    let now = 1000;
    let calls = 0;
    const bodyText = '央视,#genre#\nCCTV-1,https://live.example/cctv1.m3u\n';
    let rootBodyText = '';
    const liveCompute = async (request) => {
      calls++;
      const authPrefix = new URL(request.url).pathname.startsWith('/auth/code-a/')
        ? 'https://tvbox.example/auth/code-a'
        : 'https://tvbox.example';
      const responseBody = bodyText.replaceAll('https://live.example', authPrefix + '/live-proxy');
      if (!authPrefix.endsWith('/code-a')) rootBodyText = responseBody;
      return new Response(responseBody, {
        status: 200,
        headers: {
          'Content-Type': 'text/plain; charset=utf-8',
          'Cache-Control': 'public, max-age=60, stale-while-revalidate=300',
          'Access-Control-Allow-Origin': '*',
          'X-Live-Source-State': 'ready',
          'X-Live-Source-Filtered': '1',
          'X-Live-Source-Cache': 'miss',
        },
      });
    };

    const first = await serveConfigWithEdgeCache(
      new Request('https://tvbox.example/live/abc?client=1'),
      context,
      liveCompute,
      { cache, now: () => now, cacheLiveSourceEntries: true },
    );
    assert(first.status === 200 && calls === 1,
      'CF live source cache must compute the first source request');
    await first.text();
    await flush(context);
    assert(cache.entries.size === 1,
      'ready CF single live source responses must enter the edge cache');

    const hit = await serveConfigWithEdgeCache(
      new Request('https://tvbox.example/live/abc?client=2'),
      context,
      liveCompute,
      { cache, now: () => now + 59000, cacheLiveSourceEntries: true },
    );
    assert(hit.status === 200 && calls === 1,
      'fresh CF live source cache hits must not recompute');
    assert(await hit.text() === rootBodyText,
      'fresh CF live source cache hits must preserve the body');
    assert(hit.headers.get('content-length') === String(Buffer.byteLength(rootBodyText, 'utf8')),
      'fresh CF live source cache hits must expose the exact content length');
    assert(hit.headers.get('cache-control') === 'public, max-age=60, stale-while-revalidate=300',
      'fresh CF live source cache hits must preserve the client cache policy');

    const authHit = await serveConfigWithEdgeCache(
      new Request('https://tvbox.example/auth/code-a/live/abc'),
      context,
      liveCompute,
      { cache, now: () => now + 59000, cacheLiveSourceEntries: true },
    );
    assert(authHit.status === 200 && calls === 2,
      'different auth prefixes must not share a live source edge cache entry');
    const authBody = await authHit.text();
    assert(authBody.includes('https://tvbox.example/auth/code-a/live-proxy'),
      'auth-prefixed live source caches must preserve their rewritten content');
    assert(!authBody.includes('https://tvbox.example/live-proxy'),
      'auth-prefixed live source cache hits must not leak root proxy URLs');
    assert(cache.entries.size === 2,
      'auth and root live source paths must be stored separately');
  }

  {
    const cache = new MemoryEdgeCache();
    const context = createContext();
    const now = Date.now();
    const body = '央视,#genre#\nCCTV-1,https://live.example/cctv1.m3u\n';
    const hitUrl = 'https://tvbox.example/live/abc123';
    cache.entries.set(configCacheKey(hitUrl), new Response(body, {
      status: 200,
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'public, max-age=60, stale-while-revalidate=300',
        ETag: '"live-edge-hit"',
        'Content-Length': String(Buffer.byteLength(body, 'utf8')),
        'X-Live-Source-State': 'ready',
        'X-Live-Source-Filtered': '1',
        'X-Live-Source-Cache': 'miss',
        'X-TVBox-Origin-Cache-Control': 'public, max-age=60, stale-while-revalidate=300',
        'X-TVBox-Edge-Cached-At': String(now),
      },
    }));
    const originalCaches = global.caches;
    try {
      global.caches = { default: cache };
      const env = {
        get TVBOX_KV() {
          throw new Error('KV must not be accessed on a Worker single-live-source cache HIT');
        },
      };
      const response = await cfWorker.fetch(
        new Request(hitUrl),
        env,
        context,
      );
      assert(response.status === 200 && await response.text() === body,
        'CF Worker must serve a ready single live source directly from its edge cache');
      assert(response.headers.get('content-length') === String(Buffer.byteLength(body, 'utf8')),
        'CF Worker single live source cache hits must keep the exact content length');
      assert(response.headers.get('x-live-source-state') === 'ready',
        'CF Worker single live source cache hits must preserve X-Live-Source-State');
      assert(response.headers.get('x-live-source-filtered') === '1',
        'CF Worker single live source cache hits must preserve X-Live-Source-Filtered');
      assert(response.headers.get('cache-control') === 'public, max-age=60, stale-while-revalidate=300',
        'CF Worker single live source cache hits must restore the client cache policy');
      assert(response.headers.get('x-tvbox-edge-cached-at') === null
        && response.headers.get('x-tvbox-origin-cache-control') === null,
      'CF Worker single live source cache hits must strip internal cache metadata');
      await flush(context);
      assert(context.tasks.length === 0,
        'CF Worker fresh single live source cache hits must not schedule KV refresh work');
    } finally {
      if (originalCaches === undefined) delete global.caches;
      else global.caches = originalCaches;
    }
  }

  console.log('regression: config edge cache checks passed');
})().catch((error) => {
  console.error(error && error.stack ? error.stack : error);
  process.exit(1);
});
