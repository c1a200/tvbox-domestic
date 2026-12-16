const fs = require('fs');
const path = require('path');
const { buildSync } = require('esbuild');

const root = path.resolve(__dirname, '..');
const outDir = path.join(root, '.tmp-regression-build');
fs.mkdirSync(outDir, { recursive: true });
const outfile = path.join(outDir, 'render-edge-proxy.cjs');

buildSync({
  entryPoints: [path.join(root, 'src/core/render-edge-proxy.ts')],
  bundle: true,
  platform: 'node',
  target: 'node18',
  format: 'cjs',
  outfile,
});

const {
  DEFAULT_RENDER_EDGE_HOST,
  DEFAULT_RENDER_UPSTREAM_ORIGIN,
  handleRenderEdgeRequest,
  isRenderEdgeHostname,
  isRenderEdgeRequest,
  warmRenderUpstream,
  warmTvgateUpstream,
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
  assert(DEFAULT_RENDER_EDGE_HOST === 'box.176111.xyz', 'default Render edge host must stay stable');
  assert(
    DEFAULT_RENDER_UPSTREAM_ORIGIN === 'https://box666.onrender.com',
    'default Render upstream must stay stable',
  );
  for (const host of ['box.176111.xyz', 'BOX.176111.XYZ', 'box.176111.xyz.']) {
    assert(isRenderEdgeHostname(host), host + ' must match the Render edge host');
  }
  for (const host of ['box666.onrender.com', 'tvbox.176111.xyz', 'evil.box.176111.xyz', 'box.176111.xyz.evil']) {
    assert(!isRenderEdgeHostname(host), host + ' must not match the Render edge host');
  }
  assert(
    isRenderEdgeRequest(new Request('https://box.176111.xyz/config-full.json')),
    'Render edge requests must be detected by URL host',
  );
  assert(
    !isRenderEdgeRequest(new Request('https://tvbox.176111.xyz/config-full.json')),
    'TVBox Worker requests must not be treated as Render edge requests',
  );

  {
    const seen = [];
    const ok = await warmRenderUpstream({
      fetchImpl: async (url, init) => {
        seen.push({ url, init });
        return new Response('{"version":"test"}', { status: 200 });
      },
    });
    assert(ok === true, 'Render warmup must report success for HTTP 200');
    assert(seen.length === 1, 'Render warmup must issue one request');
    assert(seen[0].url === 'https://box666.onrender.com/version',
      'Render warmup must target the Render origin version endpoint');
    assert(seen[0].init.method === 'GET', 'Render warmup must use GET');
    assert(seen[0].init.headers['cache-control'] === 'no-cache',
      'Render warmup must bypass cache');
    assert(seen[0].init.signal instanceof AbortSignal,
      'Render warmup must bound the request with an abort signal');

    const failed = await warmRenderUpstream({
      fetchImpl: async () => new Response('unavailable', { status: 503 }),
    });
    assert(failed === false, 'Render warmup must report failure for non-200 responses');

    const errored = await warmRenderUpstream({
      fetchImpl: async () => {
        throw new Error('network down');
      },
    });
    assert(errored === false, 'Render warmup must swallow network errors');

    const gatewaySeen = [];
    const gatewayOk = await warmTvgateUpstream({
      fetchImpl: async (url, init) => {
        gatewaySeen.push({ url, init });
        return new Response('{"ok":true}', { status: 200 });
      },
    });
    assert(gatewayOk === true, 'Render gateway warmup must report success for HTTP 200');
    assert(gatewaySeen.length === 1, 'Render gateway warmup must issue one request');
    assert(gatewaySeen[0].url === 'https://tvgate.onrender.com/healthz',
      'Render gateway warmup must target the gateway health endpoint');
    assert(gatewaySeen[0].init.method === 'GET', 'Render gateway warmup must use GET');
    assert(gatewaySeen[0].init.headers['cache-control'] === 'no-cache',
      'Render gateway warmup must bypass cache');

    const [renderIsolated, gatewayIsolated] = await Promise.all([
      warmRenderUpstream({
        fetchImpl: async () => {
          throw new Error('render down');
        },
      }),
      warmTvgateUpstream({
        fetchImpl: async () => new Response('{"ok":true}', { status: 200 }),
      }),
    ]);
    assert(renderIsolated === false && gatewayIsolated === true,
      'one failed warmup must not block the other Render service');

    const [renderUp, gatewayDown] = await Promise.all([
      warmRenderUpstream({
        fetchImpl: async () => new Response('{"version":"test"}', { status: 200 }),
      }),
      warmTvgateUpstream({
        fetchImpl: async () => new Response('unavailable', { status: 503 }),
      }),
    ]);
    assert(renderUp === true && gatewayDown === false,
      'gateway warmup failure must not change Render warmup success');
  }

  {
    const cache = new MemoryEdgeCache();
    const context = createContext();
    const seen = [];
    let now = 1000;
    let calls = 0;
    let completed = 0;
    let releaseRefresh;
    const refreshGate = new Promise((resolve) => {
      releaseRefresh = resolve;
    });
    const fetchImpl = async (request) => {
      calls++;
      seen.push(request);
      const callNumber = calls;
      if (callNumber === 2) await refreshGate;
      completed++;
      return new Response('{"seq":' + callNumber + '}', {
        status: 200,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Disposition': 'attachment; filename="tvbox-config-full.json"',
          'Cache-Control': 'public, max-age=30, stale-while-revalidate=60',
          'Access-Control-Allow-Origin': '*',
          ETag: 'W/"render-etag-' + callNumber + '"',
          'Content-Length': String(Buffer.byteLength('{"seq":' + callNumber + '}', 'utf8')),
          'cf-cache-status': 'DYNAMIC',
          'cf-ray': 'fake-ray-LAX',
          'rndr-id': 'fake-render-id',
          Age: '12',
          Vary: 'Accept-Encoding',
          'x-render-origin-server': 'Render',
        },
      });
    };

    const first = await handleRenderEdgeRequest(
      new Request('https://box.176111.xyz/config-full.json?from=tvbox', {
        headers: {
          Authorization: 'Bearer client-admin',
          'If-None-Match': '"client-etag"',
          'If-Modified-Since': 'Wed, 21 Oct 2015 07:28:00 GMT',
          Range: 'bytes=0-12',
          'Cache-Control': 'no-cache',
          Pragma: 'no-cache',
          'CF-Connecting-IP': '203.0.113.10',
          'CF-Ray': 'fake-client-ray-LAX',
          'X-Forwarded-For': '203.0.113.10',
          'X-Real-IP': '203.0.113.10',
        },
      }),
      context,
      { cache, fetchImpl, now: () => now },
    );
    assert(first.status === 200, 'first Render config request must return 200');
    assert(await first.text() === '{"seq":1}', 'first Render config response body must be preserved');
    assert(first.headers.get('etag') === 'W/"render-etag-1"', 'Render ETag must be preserved');
    assert(first.headers.get('content-length') === '9',
      'Render config content length must be preserved');
    assert(
      first.headers.get('cache-control') === 'public, max-age=30, stale-while-revalidate=60',
      'Render cache-control must be preserved',
    );
    assert(
      first.headers.get('content-disposition') === 'attachment; filename="tvbox-config-full.json"',
      'Render download header must be preserved',
    );
    assert(
      first.headers.get('access-control-allow-origin') === '*',
      'Render CORS header must be preserved',
    );
    for (const name of ['cf-cache-status', 'cf-ray', 'rndr-id', 'x-render-origin-server', 'age', 'vary']) {
      assert(first.headers.get(name) === null, 'Render upstream header ' + name + ' must be stripped');
    }

    assert(calls === 1 && seen.length === 1, 'first Render config request must fetch upstream once');
    const upstream = seen[0];
    assert(upstream instanceof Request, 'upstream fetch must receive a Request');
    assert(
      upstream.url === 'https://box666.onrender.com/config-full.json?from=tvbox',
      'Render config fetch must target box666.onrender.com, got ' + upstream.url,
    );
    assert(upstream.method === 'GET', 'Render config fetch must keep GET');
    assert(upstream.headers.get('accept-encoding') === 'identity',
      'Render config fetch must request identity encoding for cache storage');
    assert(upstream.headers.get('authorization') === 'Bearer client-admin',
      'Render config fetch must preserve Authorization');
    assert(upstream.headers.get('x-forwarded-host') === 'box.176111.xyz',
      'Render config fetch must expose the public host');
    assert(upstream.headers.get('x-forwarded-proto') === 'https',
      'Render config fetch must expose the public scheme');
    for (const name of [
      'if-none-match',
      'if-modified-since',
      'range',
      'cache-control',
      'pragma',
      'cf-connecting-ip',
      'cf-ray',
      'x-forwarded-for',
      'x-real-ip',
      'host',
    ]) {
      assert(upstream.headers.get(name) === null,
        'Render config upstream request must strip ' + name);
    }

    await flush(context);
    assert(cache.entries.size === 1, 'successful Render config response must be written to edge cache');

    const second = await handleRenderEdgeRequest(
      new Request('https://box.176111.xyz/config-full.json?another=1'),
      context,
      { cache, fetchImpl, now: () => now + 5000 },
    );
    assert(second.status === 200 && await second.text() === '{"seq":1}',
      'query variants must hit the same Render edge cache entry');
    assert(second.headers.get('etag') === 'W/"render-etag-1"',
      'cached Render config must keep its ETag');
    assert(second.headers.get('content-length') === '9',
      'cached Render config must keep its content length');
    assert(second.headers.get('cf-cache-status') === null,
      'cached Render config must not leak stale upstream CF headers');
    assert(calls === 1, 'fresh Render config cache hits must not fetch upstream');

    const notModified = await handleRenderEdgeRequest(
      new Request('https://box.176111.xyz/config-full.json', {
        headers: { 'If-None-Match': 'W/"render-etag-1"' },
      }),
      context,
      { cache, fetchImpl, now: () => now + 6000 },
    );
    assert(notModified.status === 304, 'matching If-None-Match must return 304 from Render edge cache');
    assert(await notModified.text() === '', '304 Render config response must have an empty body');
    assert(notModified.headers.get('etag') === 'W/"render-etag-1"',
      '304 Render config response must preserve its ETag');
    assert(notModified.headers.get('content-length') === null,
      '304 Render config response must not carry the cached 200 content length');
    assert(calls === 1, 'conditional Render config cache hits must not fetch upstream');

    now += 30000;
    const stale = await handleRenderEdgeRequest(
      new Request('https://box.176111.xyz/config-full.json?stale=1', {
        headers: { 'If-None-Match': 'W/"render-etag-1"' },
      }),
      context,
      { cache, fetchImpl, now: () => now },
    );
    assert(stale.status === 304, 'stale conditional Render config must return 304 immediately');
    assert(calls === 2 && completed === 1,
      'stale Render config must respond before background refresh completes');
    releaseRefresh();
    await flush(context);
    assert(calls === 2 && completed === 2,
      'stale Render config must trigger exactly one background refresh');
    const refreshRequest = seen[1];
    assert(refreshRequest.url === 'https://box666.onrender.com/config-full.json',
      'background Render refresh must use a clean canonical upstream URL');
    assert(refreshRequest.headers.get('accept-encoding') === 'identity',
      'background Render refresh must keep identity encoding');
    for (const name of ['if-none-match', 'cache-control', 'pragma', 'range']) {
      assert(refreshRequest.headers.get(name) === null,
        'background Render refresh must strip ' + name);
    }

    const refreshed = await handleRenderEdgeRequest(
      new Request('https://box.176111.xyz/config-full.json'),
      context,
      { cache, fetchImpl, now: () => now + 100 },
    );
    assert(refreshed.status === 200 && await refreshed.text() === '{"seq":2}',
      'refreshed Render config must become the next cache hit');
    assert(refreshed.headers.get('etag') === 'W/"render-etag-2"',
      'refreshed Render config must update its ETag');
    assert(calls === 2, 'refreshed Render config hits must not fetch upstream again');
  }

  {
    const cache = new MemoryEdgeCache();
    const context = createContext();
    const seen = [];
    const fetchImpl = async (request) => {
      seen.push(request);
      if (request.url === 'https://box666.onrender.com/admin/settings?x=1') {
        return new Response('{"ok":true}', {
          status: 302,
          headers: {
            Location: 'https://box666.onrender.com/admin/sign-in?next=%2Fadmin',
            'Set-Cookie': 'session=abc; Path=/; HttpOnly',
            'Content-Type': 'application/json; charset=utf-8',
            'cf-cache-status': 'DYNAMIC',
            'cf-ray': 'fake-admin-ray',
            'rndr-id': 'fake-admin-render-id',
          },
        });
      }
      return new Response('#EXTM3U\n#EXT-X-VERSION:3\n', {
        status: 200,
        headers: {
          'Content-Type': 'application/vnd.apple.mpegurl',
          'Cache-Control': 'no-store',
          'cf-cache-status': 'DYNAMIC',
        },
      });
    };

    const admin = await handleRenderEdgeRequest(
      new Request('https://box.176111.xyz/admin/settings?x=1', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer client-admin',
          'CF-Connecting-IP': '203.0.113.20',
          'X-Forwarded-For': '203.0.113.20',
        },
        body: '{"enabled":true}',
      }),
      context,
      { cache, fetchImpl },
    );
    assert(admin.status === 302, 'non-config Render responses must preserve status codes');
    assert(
      admin.headers.get('location') === 'https://box.176111.xyz/admin/sign-in?next=%2Fadmin',
      'upstream Render Location headers must be rewritten to the public origin',
    );
    assert(admin.headers.get('set-cookie') === 'session=abc; Path=/; HttpOnly',
      'non-config Render responses must preserve Set-Cookie');
    assert(admin.headers.get('cf-cache-status') === null && admin.headers.get('cf-ray') === null,
      'non-config Render responses must strip stale upstream CF headers');

    assert(seen.length === 1, 'non-config Render requests must proxy once');
    const upstreamAdmin = seen[0];
    assert(upstreamAdmin.url === 'https://box666.onrender.com/admin/settings?x=1',
      'non-config Render requests must preserve the upstream path and query');
    assert(upstreamAdmin.method === 'POST', 'non-config Render requests must preserve the method');
    assert(await upstreamAdmin.text() === '{"enabled":true}',
      'non-config Render requests must preserve the request body');
    assert(upstreamAdmin.headers.get('content-type') === 'application/json',
      'non-config Render requests must preserve content-type');
    assert(upstreamAdmin.headers.get('authorization') === 'Bearer client-admin',
      'non-config Render requests must preserve Authorization');
    assert(upstreamAdmin.headers.get('x-forwarded-host') === 'box.176111.xyz',
      'non-config Render requests must expose the public host');
    assert(upstreamAdmin.headers.get('x-forwarded-proto') === 'https',
      'non-config Render requests must expose the public scheme');
    assert(upstreamAdmin.headers.get('cf-connecting-ip') === null
      && upstreamAdmin.headers.get('x-forwarded-for') === null,
    'non-config Render requests must strip client forwarding headers before proxying');

    const live = await handleRenderEdgeRequest(
      new Request('https://box.176111.xyz/live/abc?token=1'),
      context,
      { cache, fetchImpl },
    );
    assert(live.status === 200 && (await live.text()).startsWith('#EXTM3U'),
      'non-config live paths must stream through the Render proxy');
    assert(seen[1].url === 'https://box666.onrender.com/live/abc?token=1',
      'live proxy paths must preserve the path and query');
    assert(cache.entries.size === 0, 'non-config Render responses must never enter the config cache');
  }

  {
    const cache = new MemoryEdgeCache();
    const context = createContext();
    let calls = 0;
    const fetchImpl = async () => {
      calls++;
      if (calls === 1) {
        return new Response('maintenance', {
          status: 503,
          headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        });
      }
      throw new Error('simulated upstream outage');
    };

    const unavailable = await handleRenderEdgeRequest(
      new Request('https://box.176111.xyz/'),
      context,
      { cache, fetchImpl },
    );
    assert(unavailable.status === 503 && await unavailable.text() === 'maintenance',
      'non-200 Render config responses must pass through unchanged');
    assert(cache.entries.size === 0,
      'non-200 Render config responses must never be cached');

    const failed = await handleRenderEdgeRequest(
      new Request('https://box.176111.xyz/'),
      context,
      { cache, fetchImpl },
    );
    assert(failed.status === 502 && failed.headers.get('cache-control') === 'no-store',
      'Render upstream failures must return an uncached 502');
  }

  {
    for (const pathname of [
      '/',
      '/index.json',
      '/config-full.json',
      '/auth/code-a',
      '/auth/code-a/',
      '/auth/code-a/index.json',
      '/auth/code-a/config-full.json',
    ]) {
      const cache = new MemoryEdgeCache();
      const context = createContext();
      let calls = 0;
      const response = await handleRenderEdgeRequest(
        new Request('https://box.176111.xyz' + pathname),
        context,
        {
          cache,
          fetchImpl: async (request) => {
            calls++;
            assert(
              request.url === 'https://box666.onrender.com' + pathname,
              'Render config path must proxy to the same upstream path: ' + pathname,
            );
            return new Response('{"ok":true}', {
              status: 200,
              headers: { 'Content-Type': 'application/json; charset=utf-8' },
            });
          },
        },
      );
      await flush(context);
      assert(response.status === 200 && calls === 1 && cache.entries.size === 1,
        'Render config path must be cached: ' + pathname);
    }

    for (const pathname of ['/auth/code-a/live/abc', '/auth/code-a/other.json']) {
      const cache = new MemoryEdgeCache();
      const context = createContext();
      let calls = 0;
      const response = await handleRenderEdgeRequest(
        new Request('https://box.176111.xyz' + pathname),
        context,
        {
          cache,
          fetchImpl: async () => {
            calls++;
            return new Response('proxied', { status: 200 });
          },
        },
      );
      await flush(context);
      assert(response.status === 200 && calls === 1 && cache.entries.size === 0,
        'non-config Render auth path must bypass the config cache: ' + pathname);
    }
  }

  {
    const cache = new MemoryEdgeCache();
    const context = createContext();
    let calls = 0;
    const readyBody = '央视,#genre#\nCCTV-1,https://live.example/cctv1.m3u8\n';
    const fetchImpl = async () => {
      calls++;
      return new Response(readyBody, {
        status: 200,
        headers: {
          'Content-Type': 'text/plain; charset=utf-8',
          'Cache-Control': 'no-store',
          'X-Live-Source-State': 'ready',
          'x-render-origin-server': 'Render',
          'rndr-id': 'fake-live-id',
        },
      });
    };

    const first = await handleRenderEdgeRequest(
      new Request('https://box.176111.xyz/live?client=1'),
      context,
      { cache, fetchImpl, now: () => 1000 },
    );
    assert(first.status === 200 && await first.text() === readyBody,
      'Render live aggregate proxy must return the upstream body');
    assert(first.headers.get('x-live-source-state') === 'ready'
      && first.headers.get('x-render-origin-server') === null
      && first.headers.get('rndr-id') === null,
    'Render live aggregate responses must strip upstream-only headers');
    await flush(context);
    assert(calls === 1 && cache.entries.size === 1,
      'ready Render live aggregate responses must be cached');

    const hit = await handleRenderEdgeRequest(
      new Request('https://box.176111.xyz/live?client=2'),
      context,
      { cache, fetchImpl, now: () => 40000 },
    );
    assert(hit.status === 200 && await hit.text() === readyBody && calls === 1,
      'fresh Render live aggregate cache hits must not call upstream');
    assert(hit.headers.get('x-live-source-state') === 'ready',
      'cached Render live aggregate responses must preserve X-Live-Source-State');

    const rebuildingCache = new MemoryEdgeCache();
    const rebuildingContext = createContext();
    let rebuildingCalls = 0;
    const rebuildingFetch = async () => {
      rebuildingCalls++;
      return new Response('', {
        status: 200,
        headers: {
          'Content-Type': 'text/plain; charset=utf-8',
          'Cache-Control': 'no-store',
          'X-Live-Source-State': 'rebuilding',
        },
      });
    };
    for (let attempt = 0; attempt < 2; attempt++) {
      const response = await handleRenderEdgeRequest(
        new Request('https://box.176111.xyz/live'),
        rebuildingContext,
        { cache: rebuildingCache, fetchImpl: rebuildingFetch },
      );
      await flush(rebuildingContext);
      assert(response.status === 200 && response.headers.get('x-live-source-state') === 'rebuilding',
        'rebuilding Render live responses must pass through');
    }
    assert(rebuildingCalls === 2 && rebuildingCache.entries.size === 0,
      'rebuilding Render live responses must never be cached');
  }

  console.log('regression: Render edge proxy checks passed');
})().catch((error) => {
  console.error(error && error.stack ? error.stack : error);
  process.exit(1);
});
