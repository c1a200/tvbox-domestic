const fs = require('fs');
const path = require('path');
const { buildSync } = require('esbuild');

const root = path.resolve(__dirname, '..');
const outDir = path.join(root, '.tmp-regression-build');
fs.mkdirSync(outDir, { recursive: true });
const outfile = path.join(outDir, 'config-edge-cache.cjs');

buildSync({
  entryPoints: [path.join(root, 'src/core/config-edge-cache.ts')],
  bundle: true,
  platform: 'node',
  target: 'node18',
  format: 'cjs',
  outfile,
});

const {
  configEdgeCacheUrl,
  isConfigEdgeCacheableRequest,
  serveConfigWithEdgeCache,
} = require(outfile);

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
      new Request('https://box.example/live/abc'),
      new Request('https://box.example/admin'),
      new Request('https://box.example/auth/code-a/live/abc'),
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
      return new Response('body-' + calls, {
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
    assert(stale.status === 200 && await stale.text() === 'body-1',
      'stale edge cache entries must return immediately during revalidation');
    assert(stale.headers.get('cache-control') === 'public, max-age=30, stale-while-revalidate=300',
      'stale responses must preserve the client cache-control policy');
    const duplicate = await serveConfigWithEdgeCache(
      new Request('https://box.example/index.json?duplicate=1'),
      staleContext,
      compute,
      { cache, now: () => now + 100 },
    );
    assert(await duplicate.text() === 'body-1' && staleContext.tasks.length === 1,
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
    assert(await fresh.text() === 'body-2' && fresh.headers.get('etag') === '"etag-2"',
      'the refreshed response must become the next cache hit');

    now += 40000;
    const staleAgain = await serveConfigWithEdgeCache(
      new Request('https://box.example/index.json'),
      staleContext,
      compute,
      { cache, now: () => now },
    );
    assert(await staleAgain.text() === 'body-2',
      'a second expired entry must also serve stale before revalidation');
    await flush(staleContext);
    const refreshAgain = await serveConfigWithEdgeCache(
      new Request('https://box.example/index.json'),
      context,
      compute,
      { cache, now: () => now + 1 },
    );
    assert(await refreshAgain.text() === 'body-3',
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
      return new Response('cacheable-body-' + calls, {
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
      && await refreshed.text() === 'cacheable-body-2'
      && refreshed.headers.get('etag') === '"etag-2"',
    'unconditional background refresh must replace an expired cache entry');
    assert(calls === 2, 'refreshed conditional cache entry must become a fresh cache hit');
  }

  {
    const cache = new MemoryEdgeCache();
    const context = createContext();
    let now = 1000;
    let calls = 0;
    const compute = async () => new Response('day-old-body-' + (++calls), {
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
    now += 12 * 60 * 60 * 1000;

    const stale = await serveConfigWithEdgeCache(
      new Request('https://box.example/config-full.json'),
      context,
      compute,
      { cache, now: () => now },
    );
    assert(stale.status === 200 && await stale.text() === 'day-old-body-1',
      'config edge cache must still serve the last good body after long idle');
    await flush(context);
    assert(calls === 2, 'long-idle config cache must refresh in the background');

    const fresh = await serveConfigWithEdgeCache(
      new Request('https://box.example/config-full.json'),
      context,
      compute,
      { cache, now: () => now + 100 },
    );
    assert(await fresh.text() === 'day-old-body-2',
      'background refresh after long idle must replace the stale config');
  }

  {
    const cache = new MemoryEdgeCache();
    const context = createContext();
    let now = 1000;
    let calls = 0;
    const compute = async () => {
      calls++;
      return new Response('expired-body-' + calls, {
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
    assert(calls === 2 && await expired.text() === 'expired-body-2',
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
      'non-config routes must bypass edge cache');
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
      async () => new Response('{"sites":[]}', { status: 200 }),
      { cache },
    );
    await flush(context);
    assert(response.status === 200 && await response.text() === '{"sites":[]}',
      'cache write failures must not fail config delivery');
  }

  console.log('regression: config edge cache checks passed');
})().catch((error) => {
  console.error(error && error.stack ? error.stack : error);
  process.exit(1);
});
