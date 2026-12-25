const fs = require('fs');
const os = require('os');
const path = require('path');
const { buildSync } = require('esbuild');
const crypto = require('crypto');

const root = path.resolve(__dirname, '..');
const outDir = path.join(root, '.tmp-regression-build');
fs.mkdirSync(outDir, { recursive: true });

buildSync({
  entryPoints: [path.join(root, 'src/routes.ts')],
  bundle: true,
  platform: 'node',
  target: 'node18',
  format: 'cjs',
  outfile: path.join(outDir, 'routes.cjs'),
  define: { __TEST_EXPOSE__: 'true' },
});

const { createApp, MemoryCachedStorage } = require(path.join(outDir, 'routes.cjs'));

buildSync({
  entryPoints: [path.join(root, 'src/core/search-quota.ts')],
  bundle: true,
  platform: 'node',
  target: 'node18',
  format: 'cjs',
  outfile: path.join(outDir, 'search-quota.cjs'),
});
const { deduplicateSemanticSites, selectSiteDistribution } = require(path.join(outDir, 'search-quota.cjs'));

class MemoryStorage {
  constructor(seed = {}) {
    this.data = new Map(Object.entries(seed));
  }
  async get(key) {
    return this.data.has(key) ? this.data.get(key) : null;
  }
  async put(key, value) {
    this.data.set(key, String(value));
  }
}

class TrackingBatchStorage extends MemoryStorage {
  constructor(seed = {}) {
    super(seed);
    this.pending = 0;
    this.batches = 0;
    this.maxPending = 0;
    this.readKeys = [];
    this.getDelayMs = 5;
  }
  async get(key) {
    if (this.pending === 0) this.batches++;
    this.pending++;
    this.maxPending = Math.max(this.maxPending, this.pending);
    this.readKeys.push(key);
    await new Promise((resolve) => setTimeout(resolve, this.getDelayMs));
    this.pending--;
    return super.get(key);
  }
}

class InstrumentedCachedStorage extends MemoryCachedStorage {
  constructor(seed = {}, responseOptions = {}) {
    super(new TrackingBatchStorage(seed), 15000, new Map(), responseOptions);
    this.accessedKeys = [];
    this.lastRefreshPromise = null;
    this.refreshPromises = [];
    InstrumentedCachedStorage.last = this;
  }
  async get(key) {
    this.accessedKeys.push(key);
    return super.get(key);
  }
  revalidateCachedResponse(key, loader, onError) {
    const promise = super.revalidateCachedResponse(key, loader, onError);
    this.lastRefreshPromise = promise;
    this.refreshPromises.push(promise);
    return promise;
  }
}

class FaultyCachedStorage extends InstrumentedCachedStorage {
  constructor(seed = {}, responseOptions = {}) {
    super(seed, responseOptions);
    this.failuresRemaining = 0;
  }
  async get(key) {
    if (key === 'merged_config' && this.failuresRemaining > 0) {
      this.failuresRemaining--;
      throw new Error('injected transient storage error');
    }
    return super.get(key);
  }
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

const CURRENT_PROBE_VERSION = 7;

function countTxtChannelUrls(txt, channelName) {
  let total = 0;
  for (const rawLine of txt.split(/\r?\n/)) {
    const line = rawLine.trim();
    const comma = line.indexOf(',');
    if (comma <= 0 || line.slice(comma + 1).trim() === '#genre#') continue;
    if (line.slice(0, comma).trim() !== channelName) continue;
    total += line.slice(comma + 1).split('#').filter(Boolean).length;
  }
  return total;
}

function siteFingerprint(site) {
  const ext = typeof site.ext === 'string' ? site.ext : JSON.stringify(site.ext || '');
  const raw = `${site.api}|${ext}|${site.jar || ''}`;
  return crypto.createHash('sha256').update(raw).digest('hex').slice(0, 16);
}

const mergedConfig = {
  sites: [
    {
      key: 'source-excellent',
      name: '优秀源',
      type: 0,
      api: 'https://source.example/api',
      searchable: 1,
      ext: '{"token":"upstream-token"}',
    },
    {
      key: 'source-good',
      name: '良好源',
      type: 1,
      api: 'csp_Source',
      searchable: 1,
      jar: 'https://source.example/source.jar',
    },
    {
      key: 'source-plugin',
      name: '插件源',
      type: 3,
      api: 'csp_Plugin',
      searchable: 0,
      jar: 'local-plugin.jar',
      ext: '{"site":"https://source.example/site"}',
    },
    {
      key: 'source-client-fallback',
      name: '客户端后备源',
      type: 3,
      api: 'csp_ClientFallback',
      searchable: 1,
    },
    {
      key: 'source-quick-only',
      name: '仅快速搜索标记',
      type: 1,
      api: 'https://source.example/quick',
      searchable: 0,
      quickSearch: 1,
    },
    {
      key: 'source-custom-type',
      name: '自定义类型源',
      type: 9,
      api: 'https://source.example/custom-type',
      searchable: 1,
    },
    {
      key: 'source-xml-good',
      name: '次优 XML 源',
      type: 0,
      api: 'https://source.example/xml-good',
      searchable: 1,
    },
    {
      key: 'source-timeout',
      name: '超时源',
      type: 1,
      api: 'https://source.example/timeout',
      searchable: 1,
    },
  ],
  spider: 'https://source.example/spider.jar',
  lives: [
    {
      name: '测试直播',
      url: 'https://source.example/live.m3u',
    },
  ],
};

const qualityPool = {
  updatedAt: new Date().toISOString(),
  entries: [
    { key: 'source-excellent', name: '优秀源', grade: 'excellent', speedMs: 100, result: 'ok', consecutiveFailures: 0 },
    { key: 'source-good', name: '良好源', grade: 'good', speedMs: 2000, result: 'ok', consecutiveFailures: 0 },
    { key: 'source-plugin', name: '插件源', grade: 'untestable', speedMs: null, result: 'not_probed', consecutiveFailures: 0 },
    { key: 'source-client-fallback', name: '客户端后备源', grade: 'untestable', speedMs: null, result: 'not_probed', consecutiveFailures: 0 },
    { key: 'source-custom-type', name: '自定义类型源', grade: 'good', speedMs: 1500, result: 'ok', consecutiveFailures: 0 },
    { key: 'source-xml-good', name: '次优 XML 源', grade: 'good', speedMs: 2500, result: 'ok', consecutiveFailures: 0 },
    { key: 'source-timeout', name: '超时源', grade: 'timeout', speedMs: null, result: 'timeout', consecutiveFailures: 1 },
  ],
};

const distribution = {
  requireAuth: false,
  authCodes: [
    {
      id: 'auth-a',
      label: '仅优秀',
      code: 'code-a',
      enabled: true,
      sourceMode: 'all',
      maxSites: -1,
      includeGrades: ['excellent'],
      siteTypes: [],
      pinnedKeys: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    },
    {
      id: 'auth-b',
      label: '仅插件',
      code: 'code-b',
      enabled: true,
      sourceMode: 'all',
      maxSites: -1,
      includeGrades: [],
      siteTypes: ['jar'],
      pinnedKeys: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    },
  ],
};

function makeApp(overrides = {}) {
  const StorageClass = overrides.storageClass || MemoryStorage;
  const storage = new StorageClass({
    merged_config: JSON.stringify(overrides.mergedConfig || mergedConfig),
    merged_config_full: JSON.stringify(overrides.mergedConfigFull || overrides.mergedConfig || mergedConfig),
    search_quality_pool: JSON.stringify(overrides.qualityPool === undefined ? qualityPool : overrides.qualityPool),
    client_auth_distribution: JSON.stringify(overrides.distribution || distribution),
    ...(overrides.quota ? { search_quota: JSON.stringify(overrides.quota) } : {}),
    ...(overrides.blacklist ? { blacklist: JSON.stringify(overrides.blacklist) } : {}),
    ...(overrides.qualityCandidates ? { search_quality_candidates: JSON.stringify({ updatedAt: new Date().toISOString(), sites: overrides.qualityCandidates }) } : {}),
    ...(overrides.liveMergeMode ? { live_merge_mode: overrides.liveMergeMode } : {}),
    ...(overrides.liveDistribution ? { live_distribution: JSON.stringify(overrides.liveDistribution) } : {}),
    ...(overrides.liveProxyManifest ? { live_proxy_manifest: JSON.stringify(overrides.liveProxyManifest) } : {}),
    ...(overrides.channelCandidateUrls ? { channel_candidate_urls: typeof overrides.channelCandidateUrls === 'string' ? overrides.channelCandidateUrls : JSON.stringify(overrides.channelCandidateUrls) } : {}),
    ...(overrides.channelSpeedMap !== undefined ? { channel_speed_map: typeof overrides.channelSpeedMap === 'string' ? overrides.channelSpeedMap : JSON.stringify(overrides.channelSpeedMap) } : {}),
    ...(overrides.liveTextByKey
      ? Object.fromEntries(
          Object.entries(overrides.liveTextByKey).map(([key, text]) => [`live_txt:${key}`, text])
        )
      : {}),
    ...(overrides.storageSeed || {}),
  }, overrides.storageOptions);
  const config = {
    adminToken: 'test-token',
    platform: 'cf',
    baseUrlMode: 'request',
    localBaseUrl: '',
    ...overrides.config,
  };
  const app = createApp({
    storage,
    config,
    triggerRefresh: async () => ({ started: true, running: false, completed: true, status: 'completed' }),
    ...(overrides.deps || {}),
  });
  return { app, storage };
}

async function readConfig(response) {
  assert(response.status === 200, 'expected 200, got ' + response.status);
  const body = await response.json();
  assert(Array.isArray(body.sites), 'response should contain sites');
  assert(!JSON.stringify(body).includes('__upstreamNames'), 'internal upstream marker must not leak');
  return body;
}

async function readSites(response) {
  return (await readConfig(response)).sites;
}

(async () => {
  {
    const { app, storage } = makeApp();
    for (const hours of [6, 18, 24, 37, 72]) {
      const response = await app.request('https://box.example/admin/cron-interval', {
        method: 'PUT', headers: { Authorization: 'Bearer test-token', 'Content-Type': 'application/json' },
        body: JSON.stringify({ interval: hours * 60, time: '05:00' }),
      });
      assert(response.status === 200 && await storage.get('cron_interval') === String(hours * 60),
        'custom update intervals must persist without being restricted to presets');
    }
  }
  {
    const { app } = makeApp();
    const sites = await readSites(await app.request('https://box.example/'));
    assert(sites.length >= 2, 'root link should receive enabled startup sites when requireAuth is false');
    const keys = sites.map((site) => site.key);
    assert(keys.includes('source-client-fallback'),
      'root link must send every usable source, including client-verified type3 sources');
    assert(keys.includes('source-plugin'), 'root link must keep non-searchable local plugins');
    assert(keys.includes('source-timeout'),
      'root link must not hide pool sources: timeout entries stay in the quality-ranked delivery');
    assert(keys.indexOf('source-excellent') < keys.indexOf('source-good'), 'root link must preserve the quality-pool order');
    const fullKeys = (await readSites(await app.request('https://box.example/config-full.json'))).map((site) => site.key);
    assert(fullKeys.includes('source-timeout'), '/config-full.json must retain timeout sources as fallback candidates');
    const pinnedSites = await readSites(await makeApp({
      quota: { startupMode: 'lean', leanStartup: true, pinnedKeys: ['source-timeout'], quotaSchemaVersion: 10 },
    }).app.request('https://box.example/'));
    assert(pinnedSites.some((site) => site.key === 'source-timeout'), 'explicitly pinned timeout sources must remain in the root config');
  }

  {
    const sparseMerged = {
      sites: Array.from({ length: 3 }, (_, index) => ({
        key: 'sparse-timeout-' + index,
        name: '超时备用 ' + index,
        type: 1,
        api: 'https://source.example/sparse-timeout-' + index,
        searchable: 1,
      })).concat({
        key: 'sparse-healthy',
        name: '唯一健康源',
        type: 1,
        api: 'https://source.example/sparse-healthy',
        searchable: 1,
      }),
      lives: [],
    };
    const sparsePool = {
      updatedAt: new Date().toISOString(),
      entries: sparseMerged.sites.map((site) => ({
        key: site.key,
        name: site.name,
        grade: site.key === 'sparse-healthy' ? 'good' : 'timeout',
        speedMs: site.key === 'sparse-healthy' ? 1200 : null,
        result: site.key === 'sparse-healthy' ? 'ok' : 'timeout',
        consecutiveFailures: site.key === 'sparse-healthy' ? 0 : 1,
      })),
    };
    const { app: sparseApp } = makeApp({
      mergedConfig: sparseMerged,
      qualityPool: sparsePool,
      quota: { startupMode: 'lean', leanStartup: true, maxStartupQuickSearch: 20, quotaSchemaVersion: 10 },
    });
    const sparseRoot = await readSites(await sparseApp.request('https://box.example/'));
    assert(sparseRoot.map((site) => site.key).sort().join(',')
      === 'sparse-healthy,sparse-timeout-0,sparse-timeout-1,sparse-timeout-2',
      'All must deliver every usable pool source, with timeout entries ranked last; got '
        + sparseRoot.map((site) => site.key).join(','));
    const sparseFull = await readSites(await sparseApp.request('https://box.example/config-full.json'));
    assert(sparseFull.filter((site) => site.key.startsWith('sparse-timeout-')).length === 3,
      '/config-full.json must preserve all timeout fallbacks when the healthy pool is sparse');
  }

  {
    const fallbackSites = Array.from({ length: 6 }, (_, index) => ({
      key: 'temporary-' + index,
      name: 'Temporary ' + index,
      type: 1,
      api: 'https://source.example/temporary-' + index,
      searchable: 1,
      quickSearch: 0,
    }));
    fallbackSites.push({ key: 'deterministic-dead', name: 'Dead', type: 1,
      api: 'https://source.example/dead', searchable: 1, quickSearch: 1 });
    const pool = { updatedAt: new Date().toISOString(), entries: fallbackSites.map((site, index) => ({
      key: site.key, name: site.name, grade: index < 6 ? 'transient' : 'unusable',
      speedMs: null, result: 'error', consecutiveFailures: 3,
      failureKind: index < 6 ? 'transient' : 'invalid',
      ...(index === 6 ? { httpStatus: 404 } : {}),
    })) };
    const { app } = makeApp({
      mergedConfig: { sites: fallbackSites, lives: [] },
      qualityPool: pool,
    });
    const root = await readSites(await app.request('https://box.example/'));
    assert(root.length === 3 && root.every((site) => site.key.startsWith('temporary-') && site.quickSearch === 0),
      'platform-wide temporary failures must retain a bounded manual fallback without sending unusable sources: '
        + JSON.stringify(root.map((site) => ({ key: site.key, searchable: site.searchable, quickSearch: site.quickSearch }))));
    const full = await readSites(await app.request('https://box.example/config-full.json'));
    assert(full.filter((site) => site.key.startsWith('temporary-')).length === 6,
      'empty-root recovery must not truncate the full fallback config');
    const recovered = makeApp({
      mergedConfig: { sites: fallbackSites, lives: [] },
      qualityPool: { ...pool, entries: pool.entries.map((entry, index) => index === 0
        ? { ...entry, grade: 'excellent', result: 'ok', speedMs: 100, consecutiveFailures: 0, failureKind: undefined }
        : entry) },
    });
    const recoveredRoot = await readSites(await recovered.app.request('https://box.example/'));
    assert(recoveredRoot.length === 6 && recoveredRoot[0].key === 'temporary-0' && recoveredRoot[0].quickSearch === 0,
      'verified manual sources must lead the quality order without overriding an explicit quick-search opt-out: '
        + JSON.stringify(recoveredRoot.map((site) => site.key)));

    const blocked = makeApp({
      mergedConfig: { sites: fallbackSites.slice(1), lives: [] },
      mergedConfigFull: { sites: fallbackSites, lives: [] }, qualityPool: pool,
      blacklist: { sites: [siteFingerprint(fallbackSites[0])], parses: [], lives: [] },
    });
    const blockedRoot = await readSites(await blocked.app.request('https://box.example/'));
    assert(!blockedRoot.some((site) => site.key === 'temporary-0') && blockedRoot.length === 3,
      'empty-root recovery must honor the blacklist before choosing fallback sources');
  }

  {
    const tracked = makeApp({ storageClass: TrackingBatchStorage });
    const response = await tracked.app.request('https://box.example/');
    assert(response.status === 200, 'tracked root config should return 200');
    assert(tracked.storage.batches <= 2,
      'root config cold path must finish in at most two KV batches; got ' + tracked.storage.batches);
    assert(tracked.storage.maxPending >= 8,
      'root config cold path must prefetch independent KV reads concurrently; maxPending=' + tracked.storage.maxPending);
    assert(!tracked.storage.readKeys.includes('smart_base_url_enabled'),
      'CF request mode must not read smart base URL KV');

    const renderTracked = makeApp({
      storageClass: TrackingBatchStorage,
      config: { platform: 'node', baseUrlMode: 'request' },
    });
    const renderResponse = await renderTracked.app.request('https://render.example/');
    assert(renderResponse.status === 200, 'tracked Render-like root config should return 200');
    assert(renderTracked.storage.batches <= 2,
      'Render-like root config must finish in at most two KV batches; got ' + renderTracked.storage.batches);
    assert(!renderTracked.storage.readKeys.includes('smart_base_url_enabled'),
      'Render request mode must not read smart base URL KV');

    const localTracked = makeApp({
      storageClass: TrackingBatchStorage,
      config: { platform: 'node', baseUrlMode: 'local', localBaseUrl: 'https://local.example' },
    });
    const localResponse = await localTracked.app.request('https://local.example/');
    assert(localResponse.status === 200, 'tracked local root config should return 200');
    assert(localTracked.storage.readKeys.includes('smart_base_url_enabled'),
      'local mode must still prefetch the smart base URL switch');
  }

  {
    const placeholderConfig = {
      ...mergedConfig,
      sites: mergedConfig.sites.map((site, index) => index === 0
        ? {
            ...site,
            api: '{{BASE_URL}}/api/prefixed',
            ext: '{"image":"%7B%7BBASE_URL%7D%7D/img/demo.png"}',
          }
        : site),
    };
    const config = makeApp({
      mergedConfig: placeholderConfig,
      mergedConfigFull: placeholderConfig,
    });
    const rootA = await config.app.request('https://edge-a.example/');
    const rootB = await config.app.request('https://edge-b.example/');
    const bodyA = JSON.stringify(await rootA.json());
    const bodyB = JSON.stringify(await rootB.json());
    assert(bodyA.includes('https://edge-a.example/'), 'CF must generate links for the request host');
    assert(!bodyA.includes('https://edge-b.example'), 'CF response must not reuse another host');
    assert(bodyB.includes('https://edge-b.example/'), 'CF must adapt links for a second bound host');
    assert(bodyA.includes('https://edge-a.example/api/prefixed'),
      'CF response must expand raw BASE_URL placeholders');
    assert(bodyA.includes('https://edge-a.example/img/demo.png'),
      'CF response must expand URL-encoded BASE_URL placeholders');
    assert(bodyB.includes('https://edge-b.example/api/prefixed'),
      'second bound host must receive its own expanded raw placeholder');
    assert(bodyB.includes('https://edge-b.example/img/demo.png'),
      'second bound host must receive its own expanded encoded placeholder');
    assert(!bodyA.includes('{{BASE_URL}}') && !bodyA.includes('%7B%7BBASE_URL%7D%7D')
      && !/%7b%7bbase_url%7d%7d/i.test(bodyA),
    'CF response must resolve raw and encoded base URL placeholders');

    const spoofed = await config.app.request('https://edge-a.example/', {
      headers: { 'X-Forwarded-Host': 'attacker.example', 'X-Forwarded-Proto': 'http' },
    });
    const spoofedBody = JSON.stringify(await spoofed.json());
    assert(spoofedBody.includes('https://edge-a.example/'), 'CF must ignore spoofed forwarding headers');
    assert(!spoofedBody.includes('attacker.example'), 'CF must never reflect X-Forwarded-Host');

    const render = makeApp({
      storageClass: InstrumentedCachedStorage,
      config: { platform: 'node', baseUrlMode: 'request' },
      mergedConfig: placeholderConfig,
      mergedConfigFull: placeholderConfig,
    });
    for (const path of ['/', '/index.json', '/config-full.json', '/live.json']) {
      const clean = await render.app.request('https://public-one.example' + path);
      assert(clean.status === 200, 'Render public route must return 200: ' + path);
      const cleanBody = await clean.text();
      for (const badHost of ['attacker.example', 'one.example, two.example', 'bad.example/path', 'https://bad.example']) {
        const spoofed = await render.app.request('https://public-one.example' + path, {
          headers: { 'X-Forwarded-Host': badHost, 'X-Forwarded-Proto': 'http' },
        });
        assert(spoofed.status === 200 && await spoofed.text() === cleanBody,
          'Render forwarding spoof must not change the body, including cached responses: ' + path);
        assert(spoofed.headers.get('etag') === clean.headers.get('etag'),
          'Render forwarding spoof must not change the response validator');
      }
    }
    const secondBody = JSON.stringify(await readConfig(await render.app.request('https://public-two.example/')));
    assert(secondBody.includes('https://public-two.example/api/prefixed')
      && secondBody.includes('https://public-two.example/img/demo.png')
      && !secondBody.includes('public-one.example'),
    'Render must adapt placeholders and caches to each actual request host');

    const tlsTerminated = await render.app.request('http://public-one.example/', {
      headers: { 'X-Forwarded-Host': 'attacker.example', 'X-Forwarded-Proto': 'https' },
    });
    const tlsBody = JSON.stringify(await readConfig(tlsTerminated));
    assert(tlsBody.includes('https://public-one.example/api/prefixed') && !tlsBody.includes('attacker.example'),
      'Render must restore HTTPS after platform TLS termination without trusting forwarded host');
    for (const badProto of ['javascript', 'https, http']) {
      const badProtoBody = JSON.stringify(await readConfig(await render.app.request('https://public-one.example/', {
        headers: { 'X-Forwarded-Host': 'attacker.example', 'X-Forwarded-Proto': badProto },
      })));
      assert(badProtoBody.includes('https://public-one.example/api/prefixed') && !badProtoBody.includes('attacker.example'),
        'Render must retain the request origin for invalid forwarding headers');
    }
  }

  {
    const tracked = makeApp({ storageClass: InstrumentedCachedStorage });
    const first = await tracked.app.request('https://box.example/');
    assert(first.status === 200, 'first root config request should return 200');
    const firstContentLength = Number(first.headers.get('content-length'));
    const firstBody = await first.text();
    assert(Number.isInteger(firstContentLength)
      && firstContentLength === Buffer.byteLength(firstBody, 'utf8'),
    'root config 200 response must expose its exact UTF-8 byte length; got '
      + first.headers.get('content-length'));
    assert(firstContentLength > firstBody.length,
      'root config content length must count UTF-8 bytes rather than JavaScript characters');
    assert(first.headers.get('cache-control') === 'public, max-age=30, stale-while-revalidate=60',
      'root config must expose the shared client cache policy');
    const firstEtag = first.headers.get('etag');
    assert(typeof firstEtag === 'string' && /^"[0-9a-f]{32}"$/.test(firstEtag),
      'root config must expose a stable SHA-256 ETag; got ' + firstEtag);
    const cached = InstrumentedCachedStorage.last;
    cached.accessedKeys = [];
    const second = await tracked.app.request('https://box.example/');
    assert(second.status === 200 && await second.text() === firstBody,
      'second root config request must return the same cached response');
    assert(second.headers.get('etag') === firstEtag,
      'cached root response must keep the same ETag');
    const skippedKeys = ['merged_config', 'merged_config_full', 'search_quota', 'blacklist', 'search_quality_pool'];
    assert(!skippedKeys.some((key) => cached.accessedKeys.includes(key)),
      'response cache hit must skip root config state reads; accessed=' + cached.accessedKeys.join(','));

    cached.accessedKeys = [];
    const notModified = await tracked.app.request('https://box.example/', {
      headers: { 'If-None-Match': firstEtag },
    });
    assert(notModified.status === 304, 'conditional root config request must return 304');
    assert(await notModified.text() === '', '304 root config response must have an empty body');
    assert(notModified.headers.get('content-length') === null,
      '304 root config response must not carry a body content length');
    assert(notModified.headers.get('etag') === firstEtag,
      '304 root response must keep its ETag');
    assert(notModified.headers.get('cache-control') === 'public, max-age=30, stale-while-revalidate=60',
      '304 root response must keep its shared client cache policy');
    assert(!skippedKeys.some((key) => cached.accessedKeys.includes(key)),
      '304 response cache hit must skip root config state reads; accessed=' + cached.accessedKeys.join(','));

    const index = await tracked.app.request('https://box.example/index.json');
    assert(index.status === 200 && await index.text() === firstBody,
      '/index.json must share the same startup body as /');
    assert(Number(index.headers.get('content-length')) === Buffer.byteLength(firstBody, 'utf8'),
      '/index.json must expose the exact UTF-8 byte length of the startup body');
    assert(index.headers.get('etag') === firstEtag,
      '/index.json must use the same ETag as the root startup body');
    assert(index.headers.get('cache-control') === 'public, max-age=30, stale-while-revalidate=60',
      '/index.json must expose the same shared client cache policy');
    assert(index.headers.get('content-disposition') === 'attachment; filename="tvbox-config.json"',
      '/index.json must keep its download header on cached responses');
    const indexNotModified = await tracked.app.request('https://box.example/index.json', {
      headers: { 'If-None-Match': 'W/' + firstEtag },
    });
    assert(indexNotModified.status === 304,
      '/index.json must support weak ETag revalidation with 304');
    assert(await indexNotModified.text() === '',
      '304 /index.json response must have an empty body');
    assert(indexNotModified.headers.get('content-length') === null,
      '304 /index.json response must not carry a body content length');
    assert(indexNotModified.headers.get('content-disposition') === 'attachment; filename="tvbox-config.json"',
      '304 /index.json response must keep its download header');

    const full = await tracked.app.request('https://box.example/config-full.json');
    assert(full.status === 200, 'full config request should return 200');
    assert(full.headers.get('cache-control') === 'public, max-age=30, stale-while-revalidate=60',
      'full config must expose the shared client cache policy');
    const fullEtag = full.headers.get('etag');
    assert(typeof fullEtag === 'string' && /^"[0-9a-f]{32}"$/.test(fullEtag),
      'full config must expose a stable SHA-256 ETag; got ' + fullEtag);
    assert(full.headers.get('content-disposition') === 'attachment; filename="tvbox-config-full.json"',
      'full config must keep its download header');
    const fullBody = await full.text();
    const fullContentLength = Number(full.headers.get('content-length'));
    assert(Number.isInteger(fullContentLength)
      && fullContentLength === Buffer.byteLength(fullBody, 'utf8')
      && fullContentLength > fullBody.length,
    '/config-full.json must expose its exact UTF-8 byte length; got '
      + full.headers.get('content-length'));
    assert(fullBody !== firstBody, 'full config must not collide with the startup response cache');
    cached.accessedKeys = [];
    const fullSecond = await tracked.app.request('https://box.example/config-full.json');
    assert(fullSecond.status === 200 && await fullSecond.text() === fullBody,
      'second full config request must return the cached full response');
    assert(!skippedKeys.some((key) => cached.accessedKeys.includes(key)),
      'full response cache hit must skip config state reads; accessed=' + cached.accessedKeys.join(','));
    cached.accessedKeys = [];
    const fullNotModified = await tracked.app.request('https://box.example/config-full.json', {
      headers: { 'If-None-Match': fullEtag },
    });
    assert(fullNotModified.status === 304, 'conditional full config request must return 304');
    assert(await fullNotModified.text() === '', '304 full config response must have an empty body');
    assert(fullNotModified.headers.get('content-length') === null,
      '304 full config response must not carry a body content length');
    assert(fullNotModified.headers.get('etag') === fullEtag,
      '304 full config response must keep its ETag');
    assert(fullNotModified.headers.get('content-disposition') === 'attachment; filename="tvbox-config-full.json"',
      '304 full config response must keep its download header');
    assert(!skippedKeys.some((key) => cached.accessedKeys.includes(key)),
      '304 full response cache hit must skip config state reads; accessed=' + cached.accessedKeys.join(','));

    assert(first.headers.get('content-disposition') === null,
      'root response must not inherit the attachment header from /index.json');
  }

  {
    let now = 1000000;
    const tracked = makeApp({
      storageClass: InstrumentedCachedStorage,
      storageOptions: {
        responseTtlMs: 1000,
        responseStaleMs: 5000,
        now: () => now,
      },
    });
    const cached = InstrumentedCachedStorage.last;
    const first = await tracked.app.request('https://box.example/');
    assert(first.status === 200, 'stale cache setup root request must return 200');
    const firstBody = await first.text();
    const firstEtag = first.headers.get('etag');
    assert(JSON.parse(firstBody).sites.some((site) => site.key === 'source-good'),
      'stale cache setup body must include source-good');

    // 模拟另一个实例直接更新底层 KV；不要走 MemoryCachedStorage.put()，否则
    // 响应缓存会按设计立即失效，无法验证 stale-while-revalidate 路径。
    await cached.delegate.put('search_quota', JSON.stringify({ blockedKeys: ['source-good'] }));
    cached.cache.delete('search_quota');
    now += 1500;
    cached.delegate.getDelayMs = 100;

    const [staleA, staleB] = await Promise.all([
      tracked.app.request('https://box.example/'),
      tracked.app.request('https://box.example/'),
    ]);
    assert(staleA.status === 200 && staleB.status === 200,
      'expired config responses within the stale window must still return 200');
    assert(await staleA.text() === firstBody && await staleB.text() === firstBody,
      'stale config responses must return the previous body immediately');
    assert(cached.refreshPromises.length === 2,
      'each stale request must check whether a background refresh is active');
    assert(cached.refreshPromises[0] === cached.refreshPromises[1],
      'concurrent stale requests must share one background refresh promise');

    const staleNotModified = await tracked.app.request('https://box.example/', {
      headers: { 'If-None-Match': firstEtag },
    });
    assert(staleNotModified.status === 304 && await staleNotModified.text() === '',
      'conditional stale response must still return 304 with an empty body');
    assert(cached.refreshPromises.length === 3
      && cached.refreshPromises[2] === cached.refreshPromises[0],
    'a conditional stale request must reuse the in-flight refresh');

    assert(await cached.refreshPromises[0] === true,
      'background refresh must report success');
    cached.delegate.getDelayMs = 5;
    const refreshed = await tracked.app.request('https://box.example/');
    const refreshedBody = await refreshed.text();
    const refreshedEtag = refreshed.headers.get('etag');
    assert(refreshed.status === 200 && !JSON.parse(refreshedBody).sites.some((site) => site.key === 'source-good'),
      'post-refresh response must use the newly built config body');
    assert(refreshedEtag && refreshedEtag !== firstEtag,
      'post-refresh response must expose the new config ETag');
    assert(cached.refreshPromises.length === 3,
      'a fresh cached response must not schedule another refresh');
  }

  {
    const tracked = makeApp({ storageClass: InstrumentedCachedStorage });
    const cached = InstrumentedCachedStorage.last;
    const first = await tracked.app.request('https://box.example/');
    assert(first.status === 200, 'revision cache setup must return 200');
    const firstBody = await first.text();
    const firstEtag = first.headers.get('etag');
    assert(JSON.parse(firstBody).sites.some((site) => site.key === 'source-good'),
      'revision cache setup must include source-good');

    // 模拟另一实例完成聚合后更新修订号并重写配置依赖；本实例没有收到主动失效。
    await cached.delegate.put('last_update', '2026-12-15T02:03:04.000Z');
    await cached.delegate.put('search_quota', JSON.stringify({ blockedKeys: ['source-good'] }));
    cached.cache.delete('last_update');
    cached.cache.delete('search_quota');

    const afterRevision = await tracked.app.request('https://box.example/');
    assert(afterRevision.status === 200, 'root config after external revision must return 200');
    const afterRevisionBody = await afterRevision.text();
    const afterRevisionEtag = afterRevision.headers.get('etag');
    assert(!JSON.parse(afterRevisionBody).sites.some((site) => site.key === 'source-good'),
      'a changed last_update revision must bypass the previous response cache entry');
    assert(afterRevisionBody !== firstBody && afterRevisionEtag && afterRevisionEtag !== firstEtag,
      'a changed last_update revision must expose a fresh config body and ETag');
    assert(cached.accessedKeys.includes('merged_config'),
      'a changed last_update revision must rebuild instead of returning the old cached body');

    const cachedHit = await tracked.app.request('https://box.example/');
    assert(cachedHit.status === 200 && await cachedHit.text() === afterRevisionBody
      && cachedHit.headers.get('etag') === afterRevisionEtag,
      'the new last_update revision must serve its own cached response');
  }

  {
    let now = 2000000;
    const faulty = makeApp({
      storageClass: FaultyCachedStorage,
      storageOptions: {
        responseTtlMs: 1000,
        responseStaleMs: 5000,
        now: () => now,
      },
    });
    const cached = FaultyCachedStorage.last;
    const first = await faulty.app.request('https://box.example/');
    assert(first.status === 200, 'failed-refresh setup root request must return 200');
    const firstBody = await first.text();

    await cached.delegate.put('search_quota', JSON.stringify({ blockedKeys: ['source-good'] }));
    cached.cache.delete('search_quota');
    cached.cache.delete('merged_config');
    now += 1500;
    // 预取阶段会吞掉一次瞬态读错误，正式加载时再失败才会终止后台刷新。
    cached.failuresRemaining = 2;

    const failedStale = await faulty.app.request('https://box.example/');
    assert(failedStale.status === 200 && await failedStale.text() === firstBody,
      'a failed background refresh must still return the previous body');
    const failedRefresh = cached.lastRefreshPromise;
    assert(await failedRefresh === false,
      'a transient background refresh failure must resolve as unsuccessful');
    assert(cached.refreshPromises.length === 1,
      'failed refresh must still enter the singleflight path');

    const retryingStale = await faulty.app.request('https://box.example/');
    assert(retryingStale.status === 200 && await retryingStale.text() === firstBody,
      'a failed refresh must retain the stale entry for subsequent requests');
    assert(cached.lastRefreshPromise !== failedRefresh,
      'a later stale request must retry after the previous refresh failed');
    assert(await cached.lastRefreshPromise === true,
      'the retried background refresh must succeed');

    const afterRetry = await faulty.app.request('https://box.example/');
    const afterRetryBody = await afterRetry.json();
    assert(afterRetry.status === 200
      && !afterRetryBody.sites.some((site) => site.key === 'source-good'),
    'a successful retry must replace the retained stale config');
  }

  {
    let now = 3000000;
    const expired = makeApp({
      storageClass: InstrumentedCachedStorage,
      storageOptions: {
        responseTtlMs: 1000,
        responseStaleMs: 5000,
        now: () => now,
      },
    });
    const cached = InstrumentedCachedStorage.last;
    const first = await expired.app.request('https://box.example/');
    assert(first.status === 200, 'expired-cache setup root request must return 200');
    const firstEtag = first.headers.get('etag');
    await cached.delegate.put('search_quota', JSON.stringify({ blockedKeys: ['source-good'] }));
    cached.cache.delete('search_quota');
    now += 6001;

    const afterExpiry = await expired.app.request('https://box.example/', {
      headers: { 'If-None-Match': firstEtag },
    });
    const afterExpiryBody = await afterExpiry.json();
    assert(afterExpiry.status === 200
      && !afterExpiryBody.sites.some((site) => site.key === 'source-good'),
    'responses past the stale window must synchronously rebuild instead of returning old data');
    assert(afterExpiry.headers.get('etag') !== firstEtag,
      'synchronous rebuild after stale expiry must expose a new ETag');
    assert(cached.refreshPromises.length === 0,
      'expired response cache entries must not use background revalidation');
  }

  {
    let now = 4000000;
    const invalidated = makeApp({
      storageClass: InstrumentedCachedStorage,
      storageOptions: {
        responseTtlMs: 1000,
        responseStaleMs: 5000,
        now: () => now,
      },
    });
    const cached = InstrumentedCachedStorage.last;
    const first = await invalidated.app.request('https://box.example/');
    assert(first.status === 200, 'write-invalidation setup root request must return 200');
    now += 1500;

    await cached.put('search_quota', JSON.stringify({ blockedKeys: ['source-good'] }));
    const afterWrite = await invalidated.app.request('https://box.example/');
    const afterWriteBody = await afterWrite.json();
    assert(afterWrite.status === 200
      && !afterWriteBody.sites.some((site) => site.key === 'source-good'),
    'a config dependency write during the stale window must invalidate old responses immediately');
    assert(cached.refreshPromises.length === 0,
      'a dependency write must not leave a stale background-refresh race');
  }

  {
    const tracked = makeApp({ storageClass: InstrumentedCachedStorage });
    const root = await tracked.app.request('https://box.example/');
    const authA = await tracked.app.request('https://box.example/auth/code-a/');
    const authB = await tracked.app.request('https://box.example/auth/code-b/');
    assert(root.status === 200 && authA.status === 200 && authB.status === 200,
      'root and auth config paths should all return 200');
    const rootBody = await root.text();
    const authABody = await authA.text();
    const authBBody = await authB.text();
    assert(authABody !== rootBody && authBBody !== rootBody && authABody !== authBBody,
      'response cache must isolate root, auth-a and auth-b configurations');

    const invalidation = await tracked.app.request('https://box.example/admin/search-quota', {
      method: 'PUT',
      headers: { Authorization: 'Bearer test-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ blockedKeys: ['source-good'] }),
    });
    assert(invalidation.status === 200, 'admin search quota update should return 200');
    const cached = InstrumentedCachedStorage.last;
    cached.accessedKeys = [];
    const afterUpdate = await tracked.app.request('https://box.example/');
    assert(afterUpdate.status === 200, 'root config after admin update should return 200');
    const afterBody = await afterUpdate.json();
    assert(!afterBody.sites.some((site) => site.key === 'source-good'),
      'admin writes must invalidate cached config responses');
    assert(cached.accessedKeys.includes('merged_config'),
      'cache invalidation must force a fresh config state load');
  }

  {
    const tracked = makeApp({ storageClass: InstrumentedCachedStorage });
    const cached = InstrumentedCachedStorage.last;
    const first = await tracked.app.request('https://box.example/');
    assert(first.status === 200, 'initial root response should be cached');
    const firstEtag = first.headers.get('etag');
    const firstBody = await first.text();

    // 非配置键写入（日志、JAR 映射、后台状态）不得清空最终配置响应缓存。
    await cached.put('agg_logs', '[]');
    await cached.put('jar:response-cache-key', 'https://origin.example/plugin.jar');
    await cached.put('aggregation_status', JSON.stringify({ state: 'running' }));
    cached.accessedKeys = [];
    const afterIndependent = await tracked.app.request('https://box.example/');
    assert(afterIndependent.status === 200 && await afterIndependent.text() === firstBody,
      'non-config put() writes must preserve cached root response');
    assert(afterIndependent.headers.get('etag') === firstEtag,
      'non-config put() writes must preserve cached root ETag');
    assert(!cached.accessedKeys.includes('merged_config'),
      'non-config put() writes must not force config state reload; accessed=' + cached.accessedKeys.join(','));

    // putForced 也遵循同一依赖分类。
    await cached.putForced('jar_bin:response-cache-key', 'AAAA');
    cached.accessedKeys = [];
    const afterForcedIndependent = await tracked.app.request('https://box.example/');
    assert(afterForcedIndependent.status === 200 && await afterForcedIndependent.text() === firstBody,
      'non-config putForced() write must preserve cached root response');
    assert(!cached.accessedKeys.includes('merged_config'),
      'non-config putForced() write must not force config state reload; accessed=' + cached.accessedKeys.join(','));

    // 配置依赖键必须立即失效缓存并读取新正文。
    await cached.put('search_quota', JSON.stringify({ blockedKeys: ['source-good'] }));
    cached.accessedKeys = [];
    const afterDependency = await tracked.app.request('https://box.example/');
    assert(afterDependency.status === 200, 'root config after dependency put() should return 200');
    const afterDependencyBody = await afterDependency.json();
    assert(!afterDependencyBody.sites.some((site) => site.key === 'source-good'),
      'dependency put() must invalidate cached config and apply new quota');
    assert(cached.accessedKeys.includes('merged_config'),
      'dependency put() must force a fresh config state load');

    // 再次命中缓存后，依赖键的 putForced 同样必须失效。
    cached.accessedKeys = [];
    const refreshed = await tracked.app.request('https://box.example/');
    assert(refreshed.status === 200, 'root config should be cached again after dependency refresh');
    await cached.putForced('search_quota', JSON.stringify({ blockedKeys: [] }));
    cached.accessedKeys = [];
    const afterForcedDependency = await tracked.app.request('https://box.example/');
    assert(afterForcedDependency.status === 200, 'root config after dependency putForced() should return 200');
    const afterForcedDependencyText = await afterForcedDependency.text();
    const afterForcedDependencyBody = JSON.parse(afterForcedDependencyText);
    const afterForcedDependencyEtag = afterForcedDependency.headers.get('etag');
    assert(afterForcedDependencyBody.sites.some((site) => site.key === 'source-good'),
      'dependency putForced() must invalidate cached config and restore blocked source');
    assert(cached.accessedKeys.includes('merged_config'),
      'dependency putForced() must force a fresh config state load');

    // 派生直播正文前缀（live_txt:）只触发 stale-while-revalidate，
    // 下一次请求立即返回旧正文，同时后台刷新。
    await cached.put('live_txt:response-cache-key', '央视,#genre#\nCCTV-1,http://live.example/1');
    const refreshCountBeforeLiveText = cached.refreshPromises.length;
    const afterLiveText = await tracked.app.request('https://box.example/');
    assert(afterLiveText.status === 200, 'root config after live_txt write should return 200');
    assert(await afterLiveText.text() === afterForcedDependencyText
      && afterLiveText.headers.get('etag') === afterForcedDependencyEtag,
    'live_txt write must still serve the previous body and ETag immediately');
    assert(cached.refreshPromises.length === refreshCountBeforeLiveText + 1,
      'live_txt write must schedule a background refresh');
    assert(await cached.lastRefreshPromise === true,
      'live_txt background refresh must succeed');
  }

  {
    const tracked = makeApp({ storageClass: InstrumentedCachedStorage });
    const cached = InstrumentedCachedStorage.last;
    const first = await tracked.app.request('https://box.example/config-full.json');
    assert(first.status === 200, 'runtime-write cache setup should return 200');
    const firstBody = await first.text();
    const firstEtag = first.headers.get('etag');

    const runtimeWrites = [
      ['channel_quality_snapshot', '{}'],
      ['channel_speed_map', '{}'],
      ['channel_merged_tree', '[]'],
      ['channel_runtime_tree', '[]'],
      ['channel_candidate_urls', '[]'],
      ['live_output_fingerprint', 'fingerprint'],
      ['live_merged_txt', ''],
      ['live_runtime_txt', ''],
      ['live_merged_txt_version', ''],
      ['live_runtime_txt_version', ''],
      ['live_runtime_empty_at', ''],
      ['live_proxy_manifest', JSON.stringify({ version: 5, signature: '[]', entries: [] })],
      ['search_quality_pool', JSON.stringify(qualityPool)],
      ['search_quality_candidates', JSON.stringify({ updatedAt: new Date().toISOString(), sites: [] })],
    ];
    for (const [key, value] of runtimeWrites) await cached.put(key, value);
    await cached.putForced('live_txt:runtime-cache-key', '央视,#genre#\nCCTV-1,http://live.example/1');
    assert(cached.refreshPromises.length === 0,
      'runtime writes must not synchronously clear or refresh cached responses');

    const stale = await tracked.app.request('https://box.example/config-full.json');
    assert(stale.status === 200, 'runtime writes must keep the config endpoint available');
    assert(await stale.text() === firstBody && stale.headers.get('etag') === firstEtag,
      'runtime writes must immediately serve the previous full config body and ETag');
    assert(cached.refreshPromises.length === 1,
      'repeated runtime writes must produce one background refresh, not synchronous rebuilds');
    assert(await cached.lastRefreshPromise === true,
      'full config background refresh after runtime writes must succeed');

    const refreshed = await tracked.app.request('https://box.example/config-full.json');
    assert(refreshed.status === 200, 'refreshed full config should return 200');
    assert(cached.refreshPromises.length === 1,
      'the fresh full config response must not trigger another refresh');
  }

  {
    const tracked = makeApp({ storageClass: InstrumentedCachedStorage });
    const cached = InstrumentedCachedStorage.last;
    cached.putCachedResponse('race-key', 'old-body', '"old-etag"');
    await cached.put('channel_speed_map', '{}');

    let releaseLoader;
    let markLoaderStarted;
    const loaderStarted = new Promise((resolve) => { markLoaderStarted = resolve; });
    const loaderGate = new Promise((resolve) => { releaseLoader = resolve; });
    const racingRefresh = cached.revalidateCachedResponse('race-key', async () => {
      markLoaderStarted();
      await loaderGate;
      return { body: 'raced-body', etag: '"raced-etag"' };
    });
    await loaderStarted;

    await cached.put('channel_quality_snapshot', '{}');
    releaseLoader();
    assert(await racingRefresh === false,
      'a soft invalidation during refresh must discard the outdated background result');
    const retained = cached.getCachedResponse('race-key');
    assert(retained && retained.body === 'old-body' && retained.etag === '"old-etag"' && retained.stale,
      'a discarded refresh must leave the old response available as stale');

    const retry = cached.revalidateCachedResponse('race-key', async () => ({
      body: 'fresh-body',
      etag: '"fresh-etag"',
    }));
    assert(await retry === true, 'a refresh started after the latest runtime write must succeed');
    const fresh = cached.getCachedResponse('race-key');
    assert(fresh && fresh.body === 'fresh-body' && fresh.etag === '"fresh-etag"' && !fresh.stale,
      'the latest background result must be installed as fresh only when no write raced it');

    for (const key of ['merged_config', 'merged_config_full', 'blacklist', 'search_quota', 'live_distribution']) {
      cached.putCachedResponse('hard-invalidated', 'old', '"old"');
      await cached.put(key, key === 'merged_config' || key === 'merged_config_full'
        ? JSON.stringify(mergedConfig)
        : '{}');
      assert(cached.getCachedResponse('hard-invalidated') === null,
        `management key ${key} must retain immediate hard invalidation`);
    }
    cached.putCachedResponse('hard-invalidated', 'old', '"old"');
    await cached.putForced('search_quota', '{}');
    assert(cached.getCachedResponse('hard-invalidated') === null,
      'putForced must keep immediate hard invalidation for management keys');
  }

  {
    const faulty = makeApp({ storageClass: FaultyCachedStorage });
    const cached = FaultyCachedStorage.last;
    cached.failuresRemaining = 2;
    const failed = await faulty.app.request('https://box.example/config-full.json');
    assert(failed.status === 500, 'transient full config failure should return 500');
    const recovered = await faulty.app.request('https://box.example/config-full.json');
    assert(recovered.status === 200, '500 responses must not be cached');
    const denied = makeApp({
      storageClass: InstrumentedCachedStorage,
      distribution: { ...distribution, requireAuth: true },
    });
    const forbidden = await denied.app.request('https://box.example/auth/not-found/config-full.json');
    assert(forbidden.status === 403, 'invalid auth code full config should return 403');
    const forbiddenAgain = await denied.app.request('https://box.example/auth/not-found/config-full.json');
    assert(forbiddenAgain.status === 403, '403 responses must not be cached as successful configs');
  }

  {
    const tracked = makeApp({ storageClass: TrackingBatchStorage });
    const response = await tracked.app.request('https://box.example/config-full.json');
    assert(response.status === 200, 'tracked full config should return 200');
    assert(tracked.storage.batches <= 2,
      'full config cold path must finish in at most two KV batches; got ' + tracked.storage.batches);
    assert(tracked.storage.maxPending >= 8,
      'full config cold path must prefetch independent KV reads concurrently; maxPending=' + tracked.storage.maxPending);
    assert(!tracked.storage.readKeys.includes('search_quality_candidates'),
      'full config must not read the internal quality-candidate snapshot');

    const unauthorized = makeApp({
      storageClass: TrackingBatchStorage,
      distribution: { ...distribution, requireAuth: true },
    });
    const denied = await unauthorized.app.request('https://box.example/config-full.json');
    assert(denied.status === 401, 'full config must require auth before reading config bodies');
    assert(unauthorized.storage.batches === 1,
      'denied full config should only read client auth context; got ' + unauthorized.storage.batches + ' batches');
    assert(!unauthorized.storage.readKeys.includes('merged_config')
      && !unauthorized.storage.readKeys.includes('merged_config_full'),
    'denied full config must not read merged config bodies');
  }

  {
    const tracked = makeApp({ storageClass: TrackingBatchStorage });
    tracked.storage.data.set('last_update', '2026-12-15T01:02:03.000Z');
    tracked.storage.data.set('last_update_error', 'temporary upstream failure');
    tracked.storage.data.set('manual_sources', JSON.stringify([{ key: 'manual-a' }, { key: 'manual-b' }]));
    tracked.storage.data.set('maccms_sources', JSON.stringify([{ key: 'mac-a' }]));
    tracked.storage.data.set('live_sources', JSON.stringify([]));
    tracked.storage.data.set('dirty_marker', '1');

    const response = await tracked.app.request('https://box.example/status-data');
    assert(response.status === 200, 'status-data should return 200');
    assert(tracked.storage.batches === 1,
      'status-data cold path must finish in one KV batch; got ' + tracked.storage.batches);
    assert(tracked.storage.maxPending >= 7,
      'status-data must read all independent status keys concurrently; maxPending=' + tracked.storage.maxPending);
    const body = await response.json();
    assert(body.lastUpdate === '2026-12-15T01:02:03.000Z', 'status-data must preserve lastUpdate');
    assert(body.lastUpdateError === 'temporary upstream failure', 'status-data must preserve lastUpdateError');
    assert(body.sourceCount === 2 && body.macCMSCount === 1 && body.liveSourceCount === 0,
      'status-data must preserve source counts');
    assert(body.sites === mergedConfig.sites.length && body.lives === mergedConfig.lives.length,
      'status-data must preserve merged config counts');
    assert(body.dirty === true, 'status-data must preserve dirty marker state');
  }

  {
    const bulkSites = Array.from({ length: 120 }, (_, index) => ({
      key: 'bulk-source-' + String(index).padStart(3, '0'),
      name: '批量源 ' + index,
      type: index < 5 ? 3 : 1,
      api: index < 5 ? 'csp_Bulk' + index : 'https://bulk.example/api/' + index,
      jar: index < 5 ? 'https://bulk.example/' + index + '.jar' : undefined,
      searchable: 1,
    }));
    const entries = bulkSites.map((site, index) => ({
      key: site.key,
      name: site.name,
      grade: index === 118 ? 'timeout' : index === 119 ? 'unusable' : index < 5 ? 'untestable' : 'excellent',
      speedMs: index < 5 || index >= 118 ? null : 100 + index,
      result: index === 118 ? 'timeout' : index === 119 ? 'error' : index < 5 ? 'not_probed' : 'ok',
      httpStatus: index === 119 ? 404 : undefined,
      failureKind: index === 119 ? 'invalid' : index >= 118 ? 'transient' : undefined,
      consecutiveFailures: index >= 118 ? 1 : 0,
    }));
    const allDistribution = {
      requireAuth: false,
      authCodes: [{
        id: 'auth-bulk-all', label: '全部源', code: 'bulk-all', enabled: true,
        sourceMode: 'all', selectionMode: 'simple', maxSites: -1,
        selectedKeys: [], pinnedKeys: [],
        createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
      }],
    };
    const { app } = makeApp({
      mergedConfig: { sites: bulkSites, lives: [] },
      qualityPool: { updatedAt: new Date().toISOString(), entries },
      distribution: allDistribution,
      quota: { startupMode: 'full', leanStartup: false, selectionMode: 'simple', maxSites: -1 },
    });
    const rootSites = await readSites(await app.request('https://box.example/'));
    const authSites = await readSites(await app.request('https://box.example/auth/bulk-all/'));
    const rootKeys = rootSites.map((site) => site.key).sort();
    const authKeys = authSites.map((site) => site.key).sort();
    assert(rootSites.length === 119, 'root full selection must distribute every recoverable source while excluding confirmed 404 sources; got ' + rootSites.length);
    assert(authSites.length === rootSites.length, 'auth full selection must match root full selection count');
    assert(authKeys.join(',') === rootKeys.join(','), 'auth and root full selection must distribute the same deduplicated eligible source set');
    assert(authSites.filter((site) => site.type === 3).length === 5, 'auth full selection must retain every eligible searchable JAR source');
    assert(authKeys.includes('bulk-source-118') && !authKeys.includes('bulk-source-119'), 'auth full selection must retain timeout fallback while excluding confirmed invalid sources');

    const limitedDistribution = {
      ...allDistribution,
      authCodes: [{ ...allDistribution.authCodes[0], id: 'auth-bulk-limited', code: 'bulk-limited', maxSites: 17 }],
    };
    const limitedApp = makeApp({
      mergedConfig: { sites: bulkSites, lives: [] },
      qualityPool: { updatedAt: new Date().toISOString(), entries },
      distribution: limitedDistribution,
      quota: { startupMode: 'full', leanStartup: false, selectionMode: 'simple', maxSites: 17 },
    }).app;
    const limitedRoot = await readSites(await limitedApp.request('https://box.example/'));
    const limitedAuth = await readSites(await limitedApp.request('https://box.example/auth/bulk-limited/'));
    assert(limitedRoot.filter((site) => site.searchable === 1).length === 17, 'root explicit simple count must still cap searchable sources');
    assert(limitedAuth.filter((site) => site.searchable === 1).length === 17, 'auth explicit simple count must apply the same Top-N rule');
    assert(limitedAuth.map((site) => site.key).join(',') === limitedRoot.map((site) => site.key).join(','), 'matching root and auth limits must preserve identical quality ordering');

    const categorySites = [...bulkSites, {
      key: 'bulk-functional-plugin', name: '非搜索插件', type: 3,
      api: 'csp_Functional', searchable: 0,
    }];
    // Non-searchable functional plugins are not quality-pool entries. They are
    // appended after the ranked searchable pool and may only use leftover type
    // capacity; they must never displace a searchable JAR from the Top-N.
    const categoryEntries = [...entries];
    const categoryLimits = { quality: { excellent: 8, untestable: -1 }, type: { jar: 0 } };
    const categoryDistribution = {
      ...allDistribution,
      authCodes: [{ ...allDistribution.authCodes[0], id: 'auth-bulk-category', code: 'bulk-category', selectionMode: 'category', bucketLimits: categoryLimits }],
    };
    const categoryApp = makeApp({
      mergedConfig: { sites: categorySites, lives: [] },
      qualityPool: { updatedAt: new Date().toISOString(), entries: categoryEntries },
      distribution: categoryDistribution,
      quota: { startupMode: 'full', leanStartup: false, selectionMode: 'category', bucketLimits: categoryLimits },
    }).app;
    const categoryRootConfig = await readConfig(await categoryApp.request('https://box.example/'));
    const categoryAuthConfig = await readConfig(await categoryApp.request('https://box.example/auth/bulk-category/'));
    assert(categoryRootConfig.sites.map((site) => site.key).join(',') === categoryAuthConfig.sites.map((site) => site.key).join(','), 'matching category policies must select the same source set and order for root and auth');
    assert(!categoryAuthConfig.sites.some((site) => site.type === 3), 'JAR=0 must remove every type=3 site, including non-searchable plugins');
    assert(!('spider' in categoryAuthConfig), 'JAR=0 must remove the global spider when no type=3 site remains');
    const jarOneLimits = { type: { jar: 1 } };
    const jarOneDistribution = {
      ...allDistribution,
      authCodes: [{ ...allDistribution.authCodes[0], id: 'auth-bulk-jar-one', code: 'bulk-jar-one', selectionMode: 'category', bucketLimits: jarOneLimits }],
    };
    const jarOneApp = makeApp({
      mergedConfig: { sites: categorySites, lives: [], spider: 'https://source.example/spider.jar' },
      qualityPool: { updatedAt: new Date().toISOString(), entries: categoryEntries },
      distribution: jarOneDistribution,
      quota: { startupMode: 'full', leanStartup: false, selectionMode: 'category', bucketLimits: jarOneLimits },
    }).app;
    const jarOneConfig = await readConfig(await jarOneApp.request('https://box.example/auth/bulk-jar-one/'));
    const keptType3 = jarOneConfig.sites.filter((site) => site.type === 3);
    assert(keptType3.length === 1, 'JAR=1 must retain exactly one type=3 site');
    assert(keptType3[0].key === 'bulk-source-000', 'JAR=1 must retain the highest-ranked type=3 site');
    assert(!('spider' in jarOneConfig), 'a remaining type=3 site with its own JAR must not inherit the unused global spider');

    const finalizedApp = makeApp({
      mergedConfig: {
        spider: 'https://source.example/unused-spider.jar',
        sites: [
          { key: 'bare-question', name: 'Bare', type: 1, api: 'https://vod.example/api.php/provide/vod?', searchable: 0 },
          { key: 'normal-query', name: 'Query', type: 1, api: 'https://vod.example/api?ac=list', searchable: 0 },
          { key: 'template-url', name: 'Template', type: 0, api: '{{HOST}}/api?', searchable: 0 },
          { key: 'own-bare-question', name: 'Own JAR', type: 3, api: 'csp_X', jar: 'https://source.example/own.jar', searchable: 0 },
        ],
        lives: [],
      },
      quota: { startupMode: 'full', leanStartup: false, selectionMode: 'simple', maxSites: -1 },
    }).app;
    const finalizedConfig = await readConfig(await finalizedApp.request('https://box.example/'));
    const finalizedByKey = new Map(finalizedConfig.sites.map((site) => [site.key, site]));
    assert(finalizedByKey.get('bare-question').api === 'https://vod.example/api.php/provide/vod',
      'delivered config must strip a bare trailing question mark from type 0/1 APIs');
    assert(finalizedByKey.get('normal-query').api === 'https://vod.example/api?ac=list',
      'delivered config must preserve normal query strings');
    assert(finalizedByKey.get('template-url').api === '{{HOST}}/api?',
      'delivered config must preserve template URLs');
    assert(!('spider' in finalizedConfig),
      'delivered config must remove the global spider when every type=3 site owns its JAR');
  }

  {
    // Production CF shape: the final merged config was truncated by an old
    // quota, while the full snapshot and quality pool still hold every source.
    const verifiedSites = Array.from({ length: 27 }, (_, index) => ({
      key: 'cf-verified-' + String(index).padStart(3, '0'),
      name: 'CF verified ' + index,
      type: 1,
      api: 'https://cf.example/verified/' + index,
      searchable: 1,
    }));
    const clientSites = Array.from({ length: 273 }, (_, index) => ({
      key: 'cf-client-' + String(index).padStart(3, '0'),
      name: 'CF client ' + index,
      type: 3,
      api: 'csp_CFClient' + index,
      searchable: 1,
    }));
    const allCfSites = [...verifiedSites, ...clientSites];
    const cfEntries = [
      ...verifiedSites.map((site, index) => ({
        key: site.key, name: site.name, grade: 'excellent', speedMs: 100 + index,
        result: 'ok', consecutiveFailures: 0,
      })),
      ...clientSites.map((site) => ({
        key: site.key, name: site.name, grade: 'untestable', speedMs: null,
        result: 'not_probed', consecutiveFailures: 0,
      })),
    ];
    const cfDistribution = {
      requireAuth: false,
      authCodes: [{
        id: 'auth-cf-full', label: 'CF full', code: 'cf-full', enabled: true,
        sourceMode: 'all', selectionMode: 'simple', maxSites: -1,
        selectedKeys: [], pinnedKeys: [],
        createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
      }, {
        id: 'auth-cf-category', label: 'CF category', code: 'cf-category', enabled: true,
        sourceMode: 'all', selectionMode: 'category',
        maxSites: -1, bucketLimits: { quality: { untestable: 12 } },
        selectedKeys: [], pinnedKeys: [],
        createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
      }],
    };
    const { app } = makeApp({
      mergedConfig: { sites: verifiedSites, lives: [] },
      mergedConfigFull: { sites: allCfSites, lives: [] },
      qualityPool: { updatedAt: new Date().toISOString(), entries: cfEntries },
      distribution: cfDistribution,
      quota: {
        startupMode: 'full', leanStartup: false, selectionMode: 'simple', maxSites: -1,
        quotaSchemaVersion: 9, bucketLimits: { quality: { untestable: -1 } },
      },
    });
    const rootSites = await readSites(await app.request('https://box.example/'));
    assert(rootSites.length === 300, 'CF root must restore all 300 quality-pool sources; got ' + rootSites.length);
    assert(rootSites.filter((site) => site.key.startsWith('cf-client-')).length === 273,
      'CF root must restore all 273 client-verifiable JAR sources');

    const categorySites = await readSites(await app.request('https://box.example/auth/cf-category/'));
    assert(categorySites.filter((site) => site.key.startsWith('cf-client-')).length === 12,
      'CF category mode must apply the explicit untestable Top-N');

    const report = await (await app.request('https://box.example/admin/quality-report', {
      headers: { Authorization: 'Bearer test-token' },
    })).json();
    assert(report.actual.qualityPoolCount === 300, 'quality report must count client-verifiable sources in the pool');
    assert(report.actual.serverVerifiedPool === 27, 'quality report must separate server-verified sources');
    assert(report.actual.clientFallbackPool === 273, 'quality report must expose client-verifiable sources');

    const data = await (await app.request('https://box.example/admin/config-data', {
      headers: { Authorization: 'Bearer test-token' },
    })).json();
    const clientRows = data.sites.filter((site) => site.key.startsWith('cf-client-'));
    assert(clientRows.length === 273, 'config-data must list all 273 client-verifiable sources');
    assert(clientRows.every((site) => site.inFinal === true && site.inQualityPool === true),
      'client-verifiable sources must be marked selectable in config-data');
    assert(data.searchQuality.qualityPoolCount === 300, 'config-data quality pool count must include client-verifiable sources');
  }
  {
    // A blacklist entry must not be silently restored into root/auth output by
    // the full-candidate snapshot, and pool membership vs distributable count
    // must be reported separately.
    const verifiedSites2 = Array.from({ length: 5 }, (_, index) => ({
      key: 'bk-verified-' + index,
      name: 'BK verified ' + index,
      type: 1,
      api: 'https://bk.example/v/' + index,
      searchable: 1,
    }));
    const blockedSite = { key: 'bk-blocked', name: 'BK blocked', type: 1, api: 'https://bk.example/blocked', searchable: 1 };
    const allBkSites = [...verifiedSites2, blockedSite];
    const bkEntries = [
      ...verifiedSites2.map((site, index) => ({
        key: site.key, name: site.name, grade: 'excellent', speedMs: 100 + index,
        result: 'ok', consecutiveFailures: 0,
      })),
      { key: blockedSite.key, name: blockedSite.name, grade: 'excellent', speedMs: 500, result: 'ok', consecutiveFailures: 0 },
    ];
    const bkDistribution = {
      requireAuth: false,
      authCodes: [{
        id: 'bk-all', label: 'BK all', code: 'bk-all', enabled: true,
        sourceMode: 'all', selectionMode: 'simple', maxSites: -1,
        selectedKeys: [], pinnedKeys: [],
        createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
      }],
    };
    const { app } = makeApp({
      mergedConfig: { sites: verifiedSites2, lives: [] },
      mergedConfigFull: { sites: allBkSites, lives: [] },
      qualityPool: { updatedAt: new Date().toISOString(), entries: bkEntries },
      qualityCandidates: allBkSites,
      distribution: bkDistribution,
      blacklist: { sites: [siteFingerprint(blockedSite)], parses: [], lives: [], regexRules: [], regexBlockOverrides: [] },
      quota: {
        startupMode: 'full', leanStartup: false, selectionMode: 'simple', maxSites: -1,
        quotaSchemaVersion: 9, bucketLimits: { quality: { untestable: -1 } },
      },
    });
    const rootSites = await readSites(await app.request('https://box.example/'));
    assert(!rootSites.some((site) => site.key === 'bk-blocked'), 'root must not restore a blacklisted source from the full snapshot');
    assert(rootSites.some((site) => site.key === 'bk-verified-0'), 'root must still serve non-blocked restored sources');

    const authSites = await readSites(await app.request('https://box.example/auth/bk-all/'));
    assert(!authSites.some((site) => site.key === 'bk-blocked'), 'auth link must not restore a blacklisted source');

    const report = await (await app.request('https://box.example/admin/quality-report', {
      headers: { Authorization: 'Bearer test-token' },
    })).json();
    assert(report.actual.qualityPoolCount === 6, 'quality pool count must include the blocked member; got ' + report.actual.qualityPoolCount);
    assert(report.actual.distributablePoolCount === 5, 'distributable count must exclude the blocked member; got ' + report.actual.distributablePoolCount);
    assert(report.actual.blockedPoolCount === 1, 'blocked pool count must equal 1; got ' + report.actual.blockedPoolCount);
    assert(report.actual.searchable === 5, 'actual searchable must equal the distributable count; got ' + report.actual.searchable);

    const quotaReport = await (await app.request('https://box.example/admin/search-quota/report', {
      headers: { Authorization: 'Bearer test-token' },
    })).json();
    assert(quotaReport.qualityPoolCount === 6, 'search-quota report must report full pool membership; got ' + quotaReport.qualityPoolCount);
    assert(quotaReport.distributablePoolCount === 5, 'search-quota report must report the distributable subset; got ' + quotaReport.distributablePoolCount);
    assert(quotaReport.blockedPoolCount === 1, 'search-quota report must report the blocked count; got ' + quotaReport.blockedPoolCount);
  }
  {
    // Config editor must expose manual and regex blocks separately, and
    // restoring a regex-blocked item must write an override so it stays
    // restored on the next config-data / output refresh.
    const regexSite = { key: 'bk-regex-site', name: 'Regex Site Alpha', type: 1, api: 'https://regex.example/site', searchable: 1, quickSearch: 1 };
    const regexLive = { name: 'Regex Live Alpha', url: 'https://regex.example/live.m3u' };
    const regexEntries = [
      { key: regexSite.key, name: regexSite.name, grade: 'excellent', speedMs: 100, result: 'ok', consecutiveFailures: 0 },
    ];
    const { app, storage } = makeApp({
      mergedConfig: { sites: [regexSite], lives: [regexLive] },
      mergedConfigFull: { sites: [regexSite], lives: [regexLive] },
      qualityPool: { updatedAt: new Date().toISOString(), entries: regexEntries },
      qualityCandidates: [regexSite],
      blacklist: {
        sites: [], parses: [], lives: [], regexRules: [
          { id: 'r-site', pattern: 'Regex Site', field: 'name', enabled: true, createdAt: new Date().toISOString() },
          { id: 'r-live', pattern: 'Regex Live', field: 'name', enabled: true, createdAt: new Date().toISOString() },
        ], regexBlockOverrides: [], regexLiveBlockOverrides: [],
      },
      quota: {
        startupMode: 'full', leanStartup: false, selectionMode: 'simple', maxSites: -1,
        quotaSchemaVersion: 9, bucketLimits: { quality: { untestable: -1 } },
      },
    });

    let data = await (await app.request('https://box.example/admin/config-data', {
      headers: { Authorization: 'Bearer test-token' },
    })).json();
    const siteRow = data.sites.find((site) => site.key === regexSite.key);
    const liveRow = data.lives.find((live) => live.url === regexLive.url);
    assert(siteRow, 'config-data must include the regex test site; rows=' + JSON.stringify(data.sites.map(s => ({ key: s.key, blocked: s.blocked, regexBlocked: s.regexBlocked, manualBlocked: s.manualBlocked }))));
    assert(siteRow.blocked === true && siteRow.regexBlocked === true && siteRow.manualBlocked !== true,
      'config-data must mark regex-blocked sites with separate status; row=' + JSON.stringify(siteRow));
    assert(liveRow, 'config-data must include the regex test live; rows=' + JSON.stringify(data.lives.map(l => ({ url: l.url, blocked: l.blocked, regexBlocked: l.regexBlocked, manualBlocked: l.manualBlocked }))));
    assert(liveRow.blocked === true && liveRow.regexBlocked === true && liveRow.manualBlocked === false,
      'config-data must mark regex-blocked lives with separate status; row=' + JSON.stringify(liveRow));

    let response = await app.request('https://box.example/admin/blacklist', {
      method: 'DELETE',
      headers: { Authorization: 'Bearer test-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'sites', id: siteRow.fingerprint, regexName: regexSite.name }),
    });
    assert(response.status === 200, 'single regex site restore should succeed');

    response = await app.request('https://box.example/admin/blacklist/batch-delete', {
      method: 'POST',
      headers: { Authorization: 'Bearer test-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'lives', ids: [regexLive.url], regexLiveUrls: [regexLive.url] }),
    });
    assert(response.status === 200, 'batch regex live restore should succeed');

    const stored = JSON.parse(await storage.get('blacklist'));
    assert(stored.regexBlockOverrides.includes(regexSite.name), 'site regex restore must persist name override');
    assert(stored.regexLiveBlockOverrides.includes(regexLive.url), 'live regex restore must persist URL override');

    data = await (await app.request('https://box.example/admin/config-data', {
      headers: { Authorization: 'Bearer test-token' },
    })).json();
    const restoredSite = data.sites.find((site) => site.key === regexSite.key);
    const restoredLive = data.lives.find((live) => live.url === regexLive.url);
    assert(restoredSite && restoredSite.blocked === false, 'restored regex site must become available');
    assert(restoredLive && restoredLive.blocked === false, 'restored regex live must become available');
  }  {
    // Schema 8 used untestable:0 as an implicit cap. It must migrate to
    // unlimited so old KV values do not hide all client-verifiable sources.
    const legacyQuota = {
      maxQuickSearch: 20,
      maxStartupQuickSearch: 20,
      maxParses: 3,
      bucketLimits: { quality: { untestable: 0 } },
      pinnedKeys: [],
      sortBySpeed: true,
      leanStartup: false,
      startupMode: 'full',
      quotaSchemaVersion: 8,
    };
    const { app } = makeApp({ quota: legacyQuota });
    const sites = await readSites(await app.request('https://box.example/'));
    assert(sites.some((site) => site.key === 'source-client-fallback'),
      'schema 8 untestable:0 must migrate to unlimited client fallback');
  }

  {
    // Schema 9 is explicit: untestable:0 means the operator chose no client
    // fallback, and must remain an exclusion rather than being migrated.
    const explicitQuota = {
      maxQuickSearch: 20,
      maxStartupQuickSearch: 20,
      maxParses: 3,
      bucketLimits: { quality: { untestable: 0 } },
      pinnedKeys: [],
      sortBySpeed: true,
      leanStartup: false,
      startupMode: 'full',
      quotaSchemaVersion: 9,
    };
    const { app } = makeApp({ quota: explicitQuota });
    const sites = await readSites(await app.request('https://box.example/'));
    assert(!sites.some((site) => site.key === 'source-client-fallback'),
      'schema 9 untestable:0 must explicitly exclude client fallback');
  }

  {
    const quota = {
      maxQuickSearch: 20,
      maxStartupQuickSearch: 20,
      maxParses: 3,
      bucketLimits: { type: { xml: 1 }, quality: { untestable: 1 } },
      pinnedKeys: ['source-xml-good', 'source-client-fallback'],
      sortBySpeed: true,
      leanStartup: false,
      startupMode: 'full',
      quotaSchemaVersion: 8,
    };
    const { app } = makeApp({ quota });
    const sites = await readSites(await app.request('https://box.example/'));
    const keys = sites.map((site) => site.key);
    assert(keys.includes('source-client-fallback'), 'explicit untestable quota should allow a bounded client fallback');
    assert(keys.includes('source-xml-good'), 'pinned source must occupy the XML Top-1 slot');
    assert(!keys.includes('source-excellent'), 'pinned XML source must displace the normally selected best XML source');
    assert(keys.indexOf('source-xml-good') < keys.indexOf('source-client-fallback'), 'global pins must retain their saved order across buckets');
  }

  {
    const mergedWithUnranked = {
      ...mergedConfig,
      sites: [...mergedConfig.sites, {
        key: 'source-outside-pool',
        name: '质量池外源',
        type: 1,
        api: 'https://source.example/outside-pool',
        searchable: 1,
      }],
    };
    const { app } = makeApp({ mergedConfig: mergedWithUnranked });
    const sites = await readSites(await app.request('https://box.example/config-full.json'));
    const keys = sites.map((site) => site.key);
    assert(!keys.includes('source-outside-pool'), 'full config must not restore searchable sources outside the quality pool');
    assert(keys.includes('source-timeout'), 'full config must retain timeout sources as fallback candidates');
    assert(keys.includes('source-client-fallback'), 'full config should keep the default client-runtime fallback');
    assert(keys.includes('source-plugin'), 'full config may keep non-searchable functional extensions');
  }

  {
    const quickType3Sites = Array.from({ length: 34 }, (_, index) => ({
      key: 'lean-type3-' + String(index).padStart(2, '0'),
      name: '轻量插件源 ' + index,
      type: 3,
      api: 'csp_Lean' + index,
      searchable: 1,
      quickSearch: 1,
      jar: 'https://source.example/lean-' + index + '.jar',
    }));
    const verifiedQuickSites = Array.from({ length: 22 }, (_, index) => ({
      key: 'lean-json-quick-' + String(index).padStart(2, '0'),
      name: '已验证普通源 ' + index,
      type: 1,
      api: 'https://source.example/lean-json/' + index,
      searchable: 1,
      quickSearch: 1,
    }));
    const jarProbeOkIndexes = new Set([5, 20, 21, 22]);
    const leanConfig = {
      sites: [
        ...verifiedQuickSites,
        ...quickType3Sites,
        {
          key: 'lean-pinned-type3',
          name: '置顶插件源',
          type: 3,
          api: 'csp_Pinned',
          searchable: 1,
          quickSearch: 0,
          jar: 'https://source.example/pinned.jar',
        },
        {
          key: 'lean-nonquick-type3',
          name: '非快速插件源',
          type: 3,
          api: 'csp_NonQuick',
          searchable: 1,
          quickSearch: 0,
          jar: 'https://source.example/nonquick.jar',
        },
        {
          key: 'lean-local-plugin',
          name: '本地功能插件',
          type: 3,
          api: 'csp_Local',
          searchable: 0,
          jar: 'local-plugin.jar',
          ext: '{"local":true}',
        },
        {
          key: 'lean-remote-plugin',
          name: '远程功能插件',
          type: 3,
          api: 'csp_Remote',
          searchable: 0,
          jar: 'https://source.example/remote-plugin.jar',
        },
      ],
      spider: 'https://source.example/spider.jar',
    };
    const leanQualityPool = {
      updatedAt: new Date().toISOString(),
      entries: [
        ...verifiedQuickSites.map((site, index) => ({
          key: site.key,
          name: site.name,
          grade: 'excellent',
          speedMs: 10 + index,
          result: 'ok',
          consecutiveFailures: 0,
        })),
        ...quickType3Sites.map((site, index) => ({
          key: site.key,
          name: site.name,
          grade: 'excellent',
          speedMs: 100 + index,
          result: 'ok',
          consecutiveFailures: 0,
          ...(jarProbeOkIndexes.has(index) ? { jarProbeResult: 'ok' } : {}),
        })),
        { key: 'lean-pinned-type3', name: '置顶插件源', grade: 'excellent', speedMs: 500, result: 'ok', consecutiveFailures: 0 },
        { key: 'lean-nonquick-type3', name: '非快速插件源', grade: 'excellent', speedMs: 600, result: 'ok', consecutiveFailures: 0 },
      ],
    };
    const leanQuota = {
      startupMode: 'lean',
      leanStartup: true,
      maxParses: 3,
      pinnedKeys: ['lean-pinned-type3'],
      quotaSchemaVersion: 10,
    };
    const lean = makeApp({
      mergedConfig: leanConfig,
      qualityPool: leanQualityPool,
      quota: leanQuota,
    });
    const leanSites = await readSites(await lean.app.request('https://box.example/'));
    const leanKeys = new Set(leanSites.map((site) => site.key));
    const keptRemoteType3 = leanSites
      .filter((site) => site.key.startsWith('lean-type3-'))
      .map((site) => site.key);
    assert(keptRemoteType3.length === quickType3Sites.length,
      'All must deliver every searchable remote type3 source without a hidden plugin cap; got ' + keptRemoteType3.length);
    assert(leanKeys.has('lean-pinned-type3'), 'All must keep pinned sources');
    assert(leanKeys.has('lean-nonquick-type3'), 'All must not drop sources just because quickSearch is off');
    assert(leanKeys.has('lean-local-plugin'), 'All must keep local functional plugins');
    const keptLeanQuick = leanSites
      .filter((site) => site.key.startsWith('lean-json-quick-'))
      .map((site) => site.key);
    assert(keptLeanQuick.length === verifiedQuickSites.length,
      'All must deliver every quick source without a hidden 20-source cap; got ' + keptLeanQuick.length);
    assert(keptLeanQuick.join(',') === verifiedQuickSites.map((site) => site.key).join(','),
      'delivered quick sources must keep the quality-pool order');
    assert(leanSites.some((site) => site.type === 3), 'All must retain type3 sites');
    const leanFullSites = await readSites(await lean.app.request('https://box.example/config-full.json'));
    assert(leanFullSites.some((site) => site.key === 'lean-json-quick-20')
      && leanFullSites.some((site) => site.key === 'lean-json-quick-21'),
      '/config-full.json must keep the full quick-source set');
    const leanAuthSites = await readSites(await lean.app.request('https://box.example/auth/code-a/'));
    assert(leanAuthSites.some((site) => site.key === 'lean-type3-22'),
      'auth codes must deliver every source their own policy allows, without a hidden type3 cap');

    const snapshotRecovery = makeApp({
      mergedConfig: { sites: [quickType3Sites[0]], spider: leanConfig.spider },
      mergedConfigFull: leanConfig,
      qualityPool: leanQualityPool,
      quota: leanQuota,
    });
    const recoveredSites = await readSites(await snapshotRecovery.app.request('https://box.example/'));
    assert(recoveredSites.some((site) => site.key === 'lean-type3-33'),
      'root config must rebuild the full set from the stored full snapshot without extra trimming');
    const fullSites = await readSites(await snapshotRecovery.app.request('https://box.example/config-full.json'));
    assert(fullSites.some((site) => site.key === 'lean-type3-33'),
      '/config-full.json must preserve every searchable type3 source');

    // 显式设置的下发数量是硬契约：根启动配置必须正好下发同样数量，并按质量
    // 顺序取源，不能被轻量启动的 20 条上限或远程 type3 剔除二次裁剪。
    const explicitCount = makeApp({
      mergedConfig: leanConfig,
      mergedConfigFull: leanConfig,
      qualityPool: leanQualityPool,
      quota: { ...leanQuota, maxSites: 40, maxStartupQuickSearch: 20 },
    });
    const explicitSites = await readSites(await explicitCount.app.request('https://box.example/'));
    assert(explicitSites.length === 40,
      'explicit root source count must deliver exactly that many sites; got ' + explicitSites.length);
    assert(explicitSites.filter((site) => site.key.startsWith('lean-type3-')).length > 0,
      'explicit root source count must keep remote type3 sources inside the configured budget');
    const explicitQuickKeys = explicitSites
      .filter((site) => site.key.startsWith('lean-json-quick-'))
      .map((site) => site.key);
    assert(explicitQuickKeys.join(',') === verifiedQuickSites.map((site) => site.key).join(','),
      'explicit root source count must keep quick sources in quality order; got ' + explicitQuickKeys.join(','));
    assert(explicitSites.some((site) => site.key === 'lean-pinned-type3'),
      'explicit root source count must keep pinned sources');

    const explicitSmall = makeApp({
      mergedConfig: leanConfig,
      mergedConfigFull: leanConfig,
      qualityPool: leanQualityPool,
      quota: { ...leanQuota, maxSites: 5, maxStartupQuickSearch: 20 },
    });
    const explicitSmallSites = await readSites(await explicitSmall.app.request('https://box.example/'));
    assert(explicitSmallSites.length === 5,
      'explicit root source count must not be reduced below the configured count; got ' + explicitSmallSites.length);

    const fullStartup = makeApp({
      mergedConfig: leanConfig,
      qualityPool: leanQualityPool,
      quota: { ...leanQuota, startupMode: 'full', leanStartup: false },
    });
    const fullStartupSites = await readSites(await fullStartup.app.request('https://box.example/'));
    assert(fullStartupSites.some((site) => site.key === 'lean-type3-33'),
      'full startup mode must retain type3 sources beyond the quick-search budget');

    const noType3Config = {
      ...leanConfig,
      sites: leanConfig.sites.filter((site) => site.type !== 3),
    };
    const noType3 = makeApp({
      mergedConfig: noType3Config,
      mergedConfigFull: noType3Config,
      qualityPool: leanQualityPool,
      quota: leanQuota,
    });
    const noType3Body = await (await noType3.app.request('https://box.example/')).json();
    assert(!Object.prototype.hasOwnProperty.call(noType3Body, 'spider'),
      'config without any remaining type3 source must omit the unused global spider');
  }

  {
    // CF publishes type=3 sites without an own JAR that inherit the global
    // remote spider. They must share the small remote-plugin startup budget
    // and must not be mistaken for local inline plugins.
    const sharedSpider = 'https://source.example/shared-spider.jar';
    const startupQuickLimit = 20;
    const sharedQuickSites = Array.from({ length: 5 }, (_, index) => ({
      key: 'shared-quick-' + index,
      name: '共享插件源 ' + index,
      type: 3,
      api: 'csp_SharedQuick' + index,
      searchable: 1,
      quickSearch: 1,
      ...(index === 0 ? { ext: '欢视' } : {}),
    }));
    const ordinaryQuickSites = Array.from({ length: startupQuickLimit + 2 }, (_, index) => ({
      key: 'shared-json-quick-' + index,
      name: '普通快速源 ' + index,
      type: 1,
      api: 'https://normal.example/json/' + index,
      searchable: 1,
      quickSearch: 1,
    }));
    const sharedConfig = {
      sites: [
        ...sharedQuickSites,
        ...ordinaryQuickSites,
        {
          key: 'shared-nonquick',
          name: '共享非快速插件',
          type: 3,
          api: 'csp_SharedNonQuick',
          searchable: 1,
          quickSearch: 0,
        },
        {
          key: 'shared-plugin',
          name: '共享功能插件',
          type: 3,
          api: 'csp_SharedPlugin',
          searchable: 0,
        },
        {
          key: 'shared-pinned',
          name: '共享置顶插件',
          type: 3,
          api: 'csp_SharedPinned',
          searchable: 1,
          quickSearch: 0,
        },
      ],
      spider: sharedSpider,
    };
    const sharedQualityPool = {
      updatedAt: new Date().toISOString(),
      entries: [
        ...sharedQuickSites.map((site, index) => ({
          key: site.key,
          name: site.name,
          grade: 'excellent',
          speedMs: 100 + index * 100,
          result: 'ok',
          consecutiveFailures: 0,
          ...(index < 2 ? { jarProbeResult: 'ok' } : {}),
        })),
        ...ordinaryQuickSites.map((site, index) => ({
          key: site.key,
          name: site.name,
          grade: 'excellent',
          speedMs: 1000 + index * 100,
          result: 'ok',
          consecutiveFailures: 0,
        })),
        { key: 'shared-nonquick', name: '共享非快速插件', grade: 'excellent', speedMs: 300, result: 'ok', consecutiveFailures: 0 },
        { key: 'shared-pinned', name: '共享置顶插件', grade: 'excellent', speedMs: 300, result: 'ok', consecutiveFailures: 0 },
      ],
    };
    const sharedQuota = {
      startupMode: 'lean',
      leanStartup: true,
      maxParses: 3,
      pinnedKeys: ['shared-pinned'],
      quotaSchemaVersion: 10,
    };
    const sharedApp = makeApp({
      mergedConfig: sharedConfig,
      qualityPool: sharedQualityPool,
      quota: sharedQuota,
    });
    const sharedRoot = await readConfig(await sharedApp.app.request('https://box.example/'));
    const sharedSites = sharedRoot.sites;
    const sharedKeys = new Set(sharedSites.map((site) => site.key));
    const keptSharedQuick = sharedSites
      .filter((site) => site.key.startsWith('shared-quick-'))
      .map((site) => site.key);
    assert(keptSharedQuick.length === sharedQuickSites.length,
      'All must deliver every site, including those inheriting a remote global spider; got ' + keptSharedQuick.join(','));
    assert(sharedKeys.has('shared-nonquick'), 'All must keep quickSearch-off sites that inherit a remote global spider');
    assert(sharedKeys.has('shared-pinned'), 'pinned sites inheriting a remote global spider must be kept');
    const sharedOrdinary = sharedSites.filter((site) => site.key.startsWith('shared-json-quick-'));
    assert(sharedOrdinary.length === ordinaryQuickSites.length,
      'All must deliver every ordinary quick source without a hidden cap; got '
        + sharedOrdinary.map((site) => site.key).join(','));
    assert(sharedOrdinary.every((site) => site.quickSearch === 1),
      'All must keep the quick-search marker for every ordinary quick source');
    assert(sharedRoot.spider === sharedSpider,
      'a config with retained inherited-spider type3 sources must keep the global spider');
    const sharedFull = await readConfig(await sharedApp.app.request('https://box.example/config-full.json'));
    assert(sharedFull.sites.some((site) => site.key === 'shared-nonquick')
      && sharedFull.sites.some((site) => site.key === 'shared-plugin'),
      '/config-full.json must still expose the complete inherited-spider source set');
    assert(sharedFull.sites.length === sharedConfig.sites.length,
      '/config-full.json must expose the complete source set');
  }

  {
    const expiredPool = {
      ...qualityPool,
      updatedAt: new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString(),
    };
    const expiredDistribution = {
      requireAuth: false,
      authCodes: [{
        id: 'auth-expired',
        label: '过期池',
        code: 'expired-pool',
        enabled: true,
        sourceMode: 'selected',
        maxSites: -1,
        includeGrades: [],
        siteTypes: [],
        selectedKeys: [],
        pinnedKeys: [],
      }],
    };
    const { app } = makeApp({ qualityPool: expiredPool, distribution: expiredDistribution });
    const sites = await readSites(await app.request('https://box.example/auth/expired-pool/'));
    const searchable = sites.filter((site) => site.searchable === 1);
    assert(searchable.length >= 3, 'expired quality pool must keep the complete deduplicated searchable fallback');
    assert(searchable.some((site) => site.key === 'source-client-fallback'),
      'expired pool recovery must not drop client-executed JAR sources from the root config');
    const fullSites = await readSites(await app.request('https://box.example/auth/expired-pool/config-full.json'));
    assert(fullSites.some((site) => site.key === 'source-client-fallback'),
      'expired quality pool fallback must retain client-executed JAR sources in the full config');
  }

  {
    const manifest = {
      version: 4,
      signature: 'routes-mode-manifest',
      entries: [
        {
          key: 'abc12345',
          name: '测试直播A',
          url: 'https://live.example/a.m3u',
          health: 'healthy',
          consecutiveFailures: 0,
          checkedAt: new Date().toISOString(),
          successfulAt: new Date().toISOString(),
          everSucceeded: true,
          textReady: true,
          format: 'm3u',
          category: 'cctv',
        },
        {
          key: 'def67890',
          name: '测试直播B',
          url: 'https://live.example/b.m3u',
          health: 'healthy',
          consecutiveFailures: 0,
          checkedAt: new Date().toISOString(),
          successfulAt: new Date().toISOString(),
          everSucceeded: true,
          textReady: true,
          format: 'm3u',
          category: 'satellite',
        },
      ],
    };
    const modeCandidatePool = {
      version: 1,
      groups: [
        { group: '央视', channels: [{ name: 'CCTV1', urls: ['https://live.example/cctv.m3u$测试直播A#abc12345'] }] },
        { group: '卫视', channels: [{ name: '湖南卫视', urls: ['https://live.example/hunan.m3u$测试直播B#def67890'] }] },
      ],
    };
    const modeConfig = {
      sites: mergedConfig.sites,
      lives: [
        { name: '旧合并入口', type: 0, url: 'https://box.example/live' },
        { name: '旧分离入口', type: 0, url: 'https://box.example/live/abc12345' },
      ],
    };
    const modeChannelSpeedMap = {
      'https://live.example/cctv.m3u': { speedMs: 120, probedAt: '2026-11-03T00:00:00.000Z', kind: 'm3u8', verification: 'media', probeVersion: CURRENT_PROBE_VERSION },
      'https://live.example/hunan.m3u': { speedMs: 180, probedAt: '2026-11-03T00:00:00.000Z', kind: 'm3u8', verification: 'media', probeVersion: CURRENT_PROBE_VERSION },
    };
    const separated = makeApp({ mergedConfig: modeConfig, liveMergeMode: 'separated', liveProxyManifest: manifest });
    const separatedRoot = await (await separated.app.request('https://box.example/')).json();
    const separatedAuth = await (await separated.app.request('https://box.example/auth/code-a/')).json();
    assert(separatedRoot.lives.length === 2, 'separated root mode must deliver every selected /live/<key> entry, got ' + separatedRoot.lives.length);
    assert(separatedRoot.lives.every((live) => /\/live\/[^/]+$/.test(live.url)), 'separated root mode must not deliver the aggregate /live entry');
    assert(!separatedRoot.lives.some((live) => /\/live\/?$/.test(live.url)), 'separated root mode must not mix in merged /live');
    assert(separatedAuth.lives.length === separatedRoot.lives.length, 'separated auth mode must follow the same exclusive output rule');
    const separatedJson = await (await separated.app.request('https://box.example/live.json')).json();
    assert(separatedJson.lives.length === 2, 'separated /live.json must expose selected /live/<key> entries');
    assert(separatedJson.lives.every((live) => /\/live\/[^/]+$/.test(live.url)), 'separated /live.json must not expose aggregate /live');

    const merged = makeApp({
      mergedConfig: modeConfig,
      liveMergeMode: 'merged',
      liveProxyManifest: manifest,
      channelCandidateUrls: modeCandidatePool,
      channelSpeedMap: modeChannelSpeedMap,
    });
    const mergedRebuild = await merged.app.request('https://box.example/admin/live-distribution', {
      method: 'PUT',
      headers: { Authorization: 'Bearer test-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ attachToRoot: true, attachToAuth: true }),
    });
    assert(mergedRebuild.status === 200, 'merged output must be rebuildable before config delivery');
    const mergedRoot = await (await merged.app.request('https://box.example/')).json();
    const mergedAuth = await (await merged.app.request('https://box.example/auth/code-a/')).json();
    assert(mergedRoot.lives.length === 1, 'merged root mode must deliver exactly one aggregate entry, got ' + mergedRoot.lives.length);
    assert(/\/live\/?$/.test(mergedRoot.lives[0].url), 'merged root mode must deliver the aggregate /live entry');
    assert(!mergedRoot.lives.some((live) => /\/live\/[^/]+$/.test(live.url)), 'merged root mode must not leak /live/<key> entries');
    assert(mergedAuth.lives.length === 1 && !/\/live\/[^/]+$/.test(mergedAuth.lives[0].url), 'merged auth mode must not leak separated entries');
    const mergedJson = await (await merged.app.request('https://box.example/live.json')).json();
    assert(mergedJson.lives.length === 1 && /\/live\/?$/.test(mergedJson.lives[0].url), 'merged /live.json must expose exactly one aggregate /live');

    const renderSeparated = makeApp({
      mergedConfig: modeConfig,
      liveMergeMode: 'separated',
      liveProxyManifest: manifest,
      liveTextByKey: {
        abc12345: '央视频道,#genre#\nCCTV1,https://live.example/cctv.m3u#https://live.example/cctv-unknown.m3u#https://live.example/cctv-tcp.m3u#https://live.example/cctv-backup.m3u',
        def67890: '卫视频道,#genre#\n湖南卫视,https://live.example/hunan.m3u',
      },
      channelSpeedMap: {
        ...modeChannelSpeedMap,
        'https://live.example/cctv-unknown.m3u': { speedMs: 10, probedAt: '2026-11-03T00:00:00.000Z', kind: 'unknown', probeVersion: CURRENT_PROBE_VERSION },
        'https://live.example/cctv-tcp.m3u': { speedMs: 20, probedAt: '2026-11-03T00:00:00.000Z', kind: 'tcp', probeVersion: CURRENT_PROBE_VERSION },
        'https://live.example/cctv-backup.m3u': { speedMs: 60, probedAt: '2026-11-03T00:00:00.000Z', kind: 'm3u8', verification: 'manifest', probeVersion: CURRENT_PROBE_VERSION },
      },
      config: { platform: 'node', baseUrlMode: 'request' },
    });
    const renderSeparatedRoot = await (await renderSeparated.app.request('https://render.example/')).json();
    assert(renderSeparatedRoot.lives.length === 2, 'render separated root must deliver every /live/<key> entry');
    assert(renderSeparatedRoot.lives.every((live) => live.url.startsWith('https://render.example/live/')), 'render separated root must use the deployed root URL');
    assert(!renderSeparatedRoot.lives.some((live) => /\/live\/?$/.test(live.url)), 'render separated root must not deliver aggregate /live');
    const renderSeparatedJson = await (await renderSeparated.app.request('https://render.example/live.json')).json();
    assert(renderSeparatedJson.lives.length === 2, 'render separated /live.json must deliver every /live/<key> entry');
    assert(!JSON.stringify(renderSeparatedRoot).includes('{{BASE_URL}}'), 'render separated root must resolve BASE_URL placeholder');
    const renderLive = await renderSeparated.app.request('https://render.example/live/abc12345');
    const renderLiveText = await renderLive.text();
    assert(renderLive.status === 200, 'render separated /live/<key> must be available, got ' + renderLive.status);
    assert((renderLive.headers.get('content-type') || '').includes('text/plain'), 'render separated /live/<key> must return text');
    assert(renderLiveText.includes('#genre#'), 'render separated /live/<key> must return live text');
    assert(renderLiveText.includes('https://live.example/cctv.m3u'), 'render separated /live/<key> must keep playback-verified lines');
    assert(!renderLiveText.includes('https://live.example/cctv-backup.m3u'),
      'render separated /live/<key> must not mix manifest fallbacks into a media-verified channel');
    assert(!renderLiveText.includes('https://live.example/cctv-tcp.m3u')
      && !renderLiveText.includes('https://live.example/cctv-unknown.m3u'),
      'render separated /live/<key> must not leak connectivity-only or unknown fallbacks');
    const renderCctvLine = renderLiveText.split(/\r?\n/).find((line) => line.startsWith('CCTV1,')) || '';
    assert(renderCctvLine === 'CCTV1,https://live.example/cctv.m3u',
      'render separated /live/<key> must emit only the highest playback-evidence tier, got ' + renderCctvLine);
    const directRenderLive = await renderSeparated.app.request('https://render.example/live/abc12345');
    assert((await directRenderLive.text()) === renderLiveText,
      'render direct and configured live links must use identical runtime text and ordering');
    const authRenderLive = await renderSeparated.app.request('https://render.example/auth/code-a/live/abc12345');
    assert(authRenderLive.status === 200, 'auth separated /live/<key> must remain available');
    assert((await authRenderLive.text()) === renderLiveText,
      'root and auth separated links must use identical runtime text and source ordering');

    for (const platform of ['cf', 'node']) {
      const blockedLive = makeApp({
        mergedConfig: modeConfig, liveMergeMode: 'separated', liveProxyManifest: manifest,
        channelCandidateUrls: modeCandidatePool, channelSpeedMap: modeChannelSpeedMap,
        liveTextByKey: {
          abc12345: 'News,#genre#\nCCTV1,https://live.example/cctv.m3u',
          def67890: 'News,#genre#\n湖南卫视,https://live.example/hunan.m3u',
        },
        config: { platform, baseUrlMode: 'request' },
      });
      const initial = await blockedLive.app.request('https://box.example/live/abc12345');
      assert((await initial.text()).includes('cctv.m3u'), 'live block fixture must start with a playable source');
      const saved = await blockedLive.app.request('https://box.example/admin/live-distribution', {
        method: 'PUT', headers: { Authorization: 'Bearer test-token', 'Content-Type': 'application/json' },
        body: JSON.stringify({ blockedKeys: ['abc12345'] }),
      });
      const savedBody = await saved.json();
      assert(saved.status === 200 && savedBody.distribution.blockedKeys.includes('abc12345')
        && savedBody.entries.find((entry) => entry.key === 'abc12345').selected === false,
      'live source block must be saved and reflected in the admin selection');
      const originalCaches = globalThis.caches;
      let cacheReads = 0;
      globalThis.caches = { default: {
        match: async () => { cacheReads++; return new Response('News,#genre#\nOld advert,https://old.example/ad'); },
        put: async () => {}, delete: async () => true,
      } };
      try {
        for (const path of ['/live/abc12345', '/lives/abc12345', '/auth/code-a/live/abc12345', '/auth/code-a/lives/abc12345']) {
          const response = await blockedLive.app.request('https://box.example' + path);
          assert(response.status === 200 && await response.text() === ''
            && response.headers.get('x-live-source-state') === 'blocked'
            && response.headers.get('cache-control') === 'no-store',
          'all old direct/auth live links must reject a blocked source before returning cached content: ' + path);
        }
        assert(cacheReads === 0, 'blocked source requests must never read the old edge cache');
      } finally {
        if (originalCaches === undefined) delete globalThis.caches;
        else globalThis.caches = originalCaches;
      }
      const root = await readConfig(await blockedLive.app.request('https://box.example/'));
      assert(root.lives.length === 1 && !JSON.stringify(root.lives).includes('abc12345'),
        'blocked sources must disappear from new client configurations');
      const aggregate = await (await blockedLive.app.request('https://box.example/live')).text();
      assert(!aggregate.includes('cctv.m3u') && aggregate.includes('hunan.m3u'),
        'the rebuilt aggregate must remove the blocked source while retaining other sources');

      await blockedLive.app.request('https://box.example/admin/live-distribution', {
        method: 'PUT', headers: { Authorization: 'Bearer test-token', 'Content-Type': 'application/json' },
        body: JSON.stringify({ blockedKeys: [] }),
      });
      const restored = await blockedLive.app.request('https://box.example/live/abc12345');
      assert((await restored.text()).includes('cctv.m3u'), 'unblocking must restore existing prebuilt source text');
      const editorBlock = await blockedLive.app.request('https://box.example/admin/blacklist', {
        method: 'POST', headers: { Authorization: 'Bearer test-token', 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'lives', id: 'https://live.example/a.m3u' }),
      });
      assert(editorBlock.status === 200 && (await blockedLive.storage.get('live_distribution')).includes('abc12345'),
        'config-editor source URL blocks must be synchronized with live source-key blocks');
      assert(await (await blockedLive.app.request('https://box.example/live/abc12345')).text() === '',
        'config-editor blocks must also revoke previously distributed direct source links');
      await blockedLive.app.request('https://box.example/admin/blacklist', {
        method: 'DELETE', headers: { Authorization: 'Bearer test-token', 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'lives', id: 'https://live.example/a.m3u' }),
      });
      assert((await (await blockedLive.app.request('https://box.example/live/abc12345')).text()).includes('cctv.m3u'),
        'config-editor restore must undo its source-key block');
    }

    const sharedStream = 'https://live.example/shared.m3u';
    const sharedLiveBlock = makeApp({
      mergedConfig: modeConfig, liveMergeMode: 'merged', liveProxyManifest: manifest,
      liveDistribution: { blockedKeys: ['abc12345'] },
      channelCandidateUrls: { version: 1, groups: [{ group: 'News', channels: [
        { name: 'Advert channel', urls: [sharedStream + '$测试直播A#abc12345'] },
        { name: 'News channel', urls: [sharedStream + '$测试直播B#def67890'] },
      ] }] },
      liveTextByKey: { def67890: 'News,#genre#\nNews channel,' + sharedStream },
      channelSpeedMap: { [sharedStream]: { speedMs: 100, kind: 'm3u8', verification: 'media', probeVersion: CURRENT_PROBE_VERSION } },
      config: { platform: 'node', baseUrlMode: 'request' },
    });
    const sharedText = await (await sharedLiveBlock.app.request('https://box.example/live')).text();
    assert(!sharedText.includes('Advert channel') && sharedText.includes('News channel'),
      'a shared bare URL must not bring back a channel explicitly labeled with a blocked source');

    const renderMerged = makeApp({
      mergedConfig: modeConfig,
      liveMergeMode: 'merged',
      liveProxyManifest: manifest,
      channelCandidateUrls: modeCandidatePool,
      channelSpeedMap: modeChannelSpeedMap,
      config: { platform: 'node', baseUrlMode: 'request' },
    });
    const renderMergedRebuild = await renderMerged.app.request('https://render.example/admin/live-distribution', {
      method: 'PUT',
      headers: { Authorization: 'Bearer test-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ attachToRoot: true, attachToAuth: true }),
    });
    assert(renderMergedRebuild.status === 200, 'render merged output must be rebuildable before config delivery');
    const renderMergedRoot = await (await renderMerged.app.request('https://render.example/')).json();
    assert(renderMergedRoot.lives.length === 1 && /\/live\/?$/.test(renderMergedRoot.lives[0].url), 'render merged root must deliver exactly one aggregate /live');
    assert(!renderMergedRoot.lives.some((live) => /\/live\/[^/]+$/.test(live.url)), 'render merged root must not leak /live/<key> entries');
    const renderMergedJson = await (await renderMerged.app.request('https://render.example/live.json')).json();
    assert(renderMergedJson.lives.length === 1 && /\/live\/?$/.test(renderMergedJson.lives[0].url), 'render merged /live.json must deliver exactly one aggregate /live');
    assert(!JSON.stringify(renderMergedJson).includes('/live/'), 'render merged /live.json must not leak separated entries');
    const detached = makeApp({
      mergedConfig: modeConfig,
      liveMergeMode: 'separated',
      liveProxyManifest: manifest,
      liveDistribution: { attachToRoot: false, attachToAuth: false },
    });
    const detachedRoot = await (await detached.app.request('https://box.example/')).json();
    const detachedAuth = await (await detached.app.request('https://box.example/auth/code-a/')).json();
    assert(detachedRoot.lives.length === 0, 'detached root config must not carry live entries');
    assert(detachedAuth.lives.length === 0, 'detached auth config must not carry live entries');

    const full = await (await merged.app.request('https://box.example/config-full.json')).json();
    assert(full.lives.length === 1 && /\/live\/?$/.test(full.lives[0].url), 'full config must obey the selected exclusive mode');
  }
  {
    const coldStartCandidatePool = {
      version: 1,
      groups: [
        { group: '央视', channels: [{ name: 'CCTV1', urls: ['https://live.example/cctv.m3u$测试直播A#abc12345'] }] },
        { group: '卫视', channels: [{ name: '湖南卫视', urls: ['https://live.example/hunan.m3u$测试直播B#def67890'] }] },
      ],
    };
    const coldStartManifest = {
      version: 4,
      signature: 'cold-start-recovery',
      entries: [
        {
          key: 'abc12345',
          name: '测试直播A',
          url: 'https://live.example/cctv.m3u',
          health: 'unhealthy',
          consecutiveFailures: 1,
          checkedAt: new Date().toISOString(),
          everSucceeded: true,
          lastFailure: 'transient',
          textReady: true,
          format: 'm3u',
          category: 'cctv',
        },
        {
          key: 'def67890',
          name: '测试直播B',
          url: 'https://live.example/hunan.m3u',
          health: 'unhealthy',
          consecutiveFailures: 1,
          checkedAt: new Date().toISOString(),
          everSucceeded: true,
          lastFailure: 'transient',
          textReady: true,
          format: 'm3u',
          category: 'satellite',
        },
      ],
    };
    const coldStartSpeedMap = {
      'https://live.example/cctv.m3u': { speedMs: 120, probedAt: '2026-11-03T00:00:00.000Z', kind: 'm3u8', verification: 'media', probeVersion: CURRENT_PROBE_VERSION },
      'https://live.example/hunan.m3u': { speedMs: 180, probedAt: '2026-11-03T00:00:00.000Z', kind: 'm3u8', verification: 'media', probeVersion: CURRENT_PROBE_VERSION },
    };
    const coldStart = makeApp({
      mergedConfig: { sites: mergedConfig.sites, lives: [] },
      liveMergeMode: 'merged',
      liveProxyManifest: coldStartManifest,
      channelCandidateUrls: coldStartCandidatePool,
      channelSpeedMap: coldStartSpeedMap,
      config: { platform: 'node', baseUrlMode: 'request' },
    });
    const coldResponse = await coldStart.app.request('https://render.example/live');
    const coldText = await coldResponse.text();
    assert(coldResponse.status === 200, 'cold-start render /live must return 200, got ' + coldResponse.status);
    assert((coldResponse.headers.get('content-type') || '').includes('text/plain'), 'cold-start render /live must return text/plain');
    assert(coldText.trim().length > 0, 'cold-start render /live must not be empty');
    assert(coldText.includes('#genre#'), 'cold-start render /live must contain channel groups');
    assert(!coldText.trim().startsWith('{'), 'cold-start render /live must not return an error JSON body');
    assert(coldText.includes('测试直播A') && coldText.includes('测试直播B'), 'cold-start render /live must recover both structured candidate entries');

    const duplicateUrls = Array.from({ length: 24 }, (_, index) => 'https://merge-limit.example/cctv1/' + index + '.m3u');
    const duplicateChannelPool = {
      version: 1,
      groups: [
        { group: '央视', channels: [{ name: 'CCTV-1', urls: duplicateUrls.slice(0, 12) }] },
        { group: 'CCTV', channels: [{ name: 'CCTV1', urls: duplicateUrls.slice(12) }] },
      ],
    };
    const duplicateChannelManifest = {
      version: 4,
      signature: 'duplicate-channel-limit',
      entries: [{
        key: 'merge-limit-source',
        name: '同名频道聚合源',
        url: 'https://merge-limit.example/source.txt',
        health: 'healthy',
        consecutiveFailures: 0,
        checkedAt: new Date().toISOString(),
        successfulAt: new Date().toISOString(),
        everSucceeded: true,
        textReady: true,
        format: 'm3u',
        category: 'cctv',
      }],
    };
    const duplicateChannelSpeedMap = Object.fromEntries(
      duplicateUrls.map((url, index) => [url, { speedMs: 100 + index, probedAt: '2026-11-03T00:00:00.000Z', kind: 'm3u8', verification: 'media', probeVersion: CURRENT_PROBE_VERSION }]),
    );
    const duplicateChannelLive = makeApp({
      mergedConfig: { sites: mergedConfig.sites, lives: [] },
      liveMergeMode: 'merged',
      liveProxyManifest: duplicateChannelManifest,
      channelCandidateUrls: duplicateChannelPool,
      channelSpeedMap: duplicateChannelSpeedMap,
      liveTextByKey: {
        'merge-limit-source': '央视,#genre#\nCCTV-1,' + duplicateUrls.join('#'),
      },
      liveDistribution: {
        selectionMode: 'simple',
        maxSources: -1,
        maxUrlsPerChannel: 9,
        bucketLimits: {},
        pinnedKeys: [],
        categoryPinnedKeys: [],
        blockedKeys: [],
        attachToRoot: true,
        attachToAuth: true,
      },
      config: { platform: 'node', baseUrlMode: 'request' },
    });
    const staleTxt = '央视,#genre#\nCCTV-1,' + duplicateUrls.join('#');
    await duplicateChannelLive.storage.put('live_merged_txt', staleTxt);
    await duplicateChannelLive.storage.put('live_runtime_txt', staleTxt);
    await duplicateChannelLive.storage.put('live_merged_txt_version', 'merged:stale');
    await duplicateChannelLive.storage.put('live_runtime_txt_version', 'merged:stale');
    await duplicateChannelLive.storage.put('live_output_fingerprint', 'stale-fingerprint');

    const limitedResponse = await duplicateChannelLive.app.request('https://render.example/live');
    const limitedText = await limitedResponse.text();
    assert(limitedResponse.status === 200, 'merged /live recovery must return 200');
    assert(limitedResponse.headers.get('x-live-source-state') === 'rebuilt', 'stale merged cache must trigger a full rebuild');
    assert(countTxtChannelUrls(limitedText, 'CCTV-1') === 9, 'merged /live must enforce the per-channel limit after same-name groups merge');
    const persistedLimitedTxt = await duplicateChannelLive.storage.get('live_merged_txt');
    assert(countTxtChannelUrls(persistedLimitedTxt, 'CCTV-1') === 9, 'full fallback rebuild must persist the corrected merged TXT');
    assert((await duplicateChannelLive.storage.get('live_output_fingerprint')) !== 'stale-fingerprint', 'full fallback rebuild must refresh the output fingerprint');

    const readyResponse = await duplicateChannelLive.app.request('https://render.example/live');
    const readyText = await readyResponse.text();
    assert(readyResponse.headers.get('x-live-source-state') === 'ready', 'corrected merged TXT must be reusable on the next request');
    assert(countTxtChannelUrls(readyText, 'CCTV-1') === 9, 'next request must not return the stale over-limit cache');

    const noTextManifest = {
      version: 4,
      signature: 'no-text-ready',
      entries: [{
        key: 'noprebuilt01',
        name: '无预构建文本',
        url: 'https://live.example/no-text.m3u',
        health: 'healthy',
        consecutiveFailures: 0,
        checkedAt: new Date().toISOString(),
        successfulAt: new Date().toISOString(),
        everSucceeded: true,
        format: 'm3u',
        category: 'cctv',
      }],
    };
    const noText = makeApp({
      mergedConfig: { sites: mergedConfig.sites, lives: [] },
      liveMergeMode: 'separated',
      liveProxyManifest: noTextManifest,
      config: { platform: 'node', baseUrlMode: 'request' },
    });
    const noTextRoot = await (await noText.app.request('https://render.example/')).json();
    assert(noTextRoot.lives.length === 0, 'manifest entry without prebuilt text must not be delivered');
    const noTextLive = await noText.app.request('https://render.example/live/noprebuilt01');
    assert(noTextLive.status === 200, 'manifest entry without text must return 200 empty text, got ' + noTextLive.status);
    assert((await noTextLive.text()) === '', 'manifest entry without text must return empty body');
    assert(noTextLive.headers.get('x-live-source-state') === 'unavailable', 'manifest entry without text must report unavailable');
    const missingLive = await noText.app.request('https://render.example/live/unknown-key');
    assert(missingLive.status === 200, 'unknown live key must return 200 empty text, got ' + missingLive.status);
    assert((await missingLive.text()) === '', 'unknown live key must not return an error body');
    assert(missingLive.headers.get('x-live-source-state') === 'missing', 'unknown live key must report missing state');

    const coldRestricted = makeApp({
      mergedConfig: { sites: mergedConfig.sites, lives: [] },
      liveMergeMode: 'merged',
      liveProxyManifest: coldStartManifest,
      channelCandidateUrls: coldStartCandidatePool,
      channelSpeedMap: coldStartSpeedMap,
      liveDistribution: {
        selectionMode: 'category',
        maxSources: -1,
        bucketLimits: { cctv: 1, satellite: 0, local: 0, variety: 0, special: 0, ipv6: 0, other: 0 },
      },
      config: { platform: 'node', baseUrlMode: 'request' },
    });
    const restrictedResponse = await coldRestricted.app.request('https://render.example/auth/code-a/live');
    const restrictedText = await restrictedResponse.text();
    assert(restrictedResponse.status === 200, 'cold-start restricted auth /live must return 200');
    assert(restrictedText.includes('测试直播A'), 'cold-start restricted auth /live must keep the allowed category');
    assert(!restrictedText.includes('测试直播B'), 'cold-start restricted auth /live must not leak categories whose limit is zero');

    const cfRebuildReasons = [];
    const cfColdLive = makeApp({
      mergedConfig: { sites: mergedConfig.sites, lives: [] },
      liveMergeMode: 'merged',
      deps: {
        triggerLiveRebuild: async (reason) => {
          cfRebuildReasons.push(reason);
          return { ok: true };
        },
      },
    });
    const cfColdResponse = await cfColdLive.app.request('https://box.example/live');
    const cfColdText = await cfColdResponse.text();
    assert(cfColdResponse.status === 200, 'CF cold /live must return 200 without blocking on rebuild');
    assert(cfColdText === '', 'CF cold /live must return empty text while rebuilding');
    assert(cfColdResponse.headers.get('x-live-source-state') === 'rebuilding',
      'CF cold /live must report rebuilding while work runs in the background');
    await new Promise((resolve) => setImmediate(resolve));
    assert(cfRebuildReasons.length === 1 && cfRebuildReasons[0] === 'live-request-recovery',
      'CF cold /live must schedule one deduplicated background rebuild');

    const renderRebuildReasons = [];
    const renderColdLive = makeApp({
      mergedConfig: { sites: mergedConfig.sites, lives: [] },
      liveMergeMode: 'merged',
      config: { platform: 'node', baseUrlMode: 'request' },
      deps: {
        triggerLiveRebuild: async (reason) => {
          renderRebuildReasons.push(reason);
          return { ok: true };
        },
      },
    });
    const renderColdResponse = await renderColdLive.app.request('https://render.example/live');
    assert(renderColdResponse.status === 200 && await renderColdResponse.text() === '',
      'Render cold /live must return immediately with an empty body while rebuilding');
    assert(renderColdResponse.headers.get('x-live-source-state') === 'rebuilding',
      'Render cold /live must report rebuilding while background work runs');
    await new Promise((resolve) => setImmediate(resolve));
    assert(renderRebuildReasons.length === 1 && renderRebuildReasons[0] === 'live-request-recovery',
      'Render cold /live must schedule its background rebuild');
  }

  {
    const { app } = makeApp();
    const response = await app.request('https://box.example/missing.jpg');
    assert(response.status === 404, 'unknown non-config route should remain unrelated to auth');
  }

  {
    const { app } = makeApp();
    for (const requestPath of ['/credential/anything', '/admin/cloud-login', '/admin/cloud-credentials', '/token.json', '/tvfan/config']) {
      const response = await app.request('https://box.example' + requestPath);
      assert(response.status === 404, 'removed credential route should be 404: ' + requestPath);
    }
  }

  {
    const { app } = makeApp({
      config: { platform: 'node', baseUrlMode: 'local', localBaseUrl: 'https://local.example' },
    });
    const rootResponse = await app.request('https://local.example/');
    assert(rootResponse.status === 200, 'local base URL should serve root when worker base URL is empty');
    const body = await rootResponse.json();
    assert(Array.isArray(body.sites) && body.sites.some((site) => site.key === 'source-custom-type'), 'local base URL should serve sources');
  }

  {
    const { app } = makeApp({
      distribution: { ...distribution, requireAuth: true },
    });
    for (const requestPath of ['/', '/index.json', '/live', '/live.json', '/jar/source-key', '/api/source-key']) {
      const response = await app.request('https://box.example' + requestPath);
      assert(response.status === 401, 'root/proxy route should be 401 when requireAuth=true: ' + requestPath);
    }
  }

  {
    const originalFetch = global.fetch;
    const seenHeaders = [];
    global.fetch = async (_url, init = {}) => {
      seenHeaders.push(new Headers(init.headers || {}));
      return new Response('reader-ok', { status: 200, headers: { 'Content-Type': 'text/plain' } });
    };
    try {
      const publicApp = makeApp().app;
      const publicResponse = await publicApp.request('https://box.example/reader-proxy?url=https%3A%2F%2Fsource.example%2Fpage&cookie=server-secret');
      assert(publicResponse.status === 200, 'reader proxy should remain usable when auth is not required');
      assert(seenHeaders.length === 1, 'reader proxy should perform one upstream fetch');
      assert(!seenHeaders[0].has('cookie'), 'reader proxy must not forward cookie query parameter');

      const authApp = makeApp({ distribution: { ...distribution, requireAuth: true } }).app;
      const blocked = await authApp.request('https://box.example/reader-proxy?url=https%3A%2F%2Fsource.example%2Fpage');
      assert(blocked.status === 401, 'reader proxy should require an auth link when requireAuth=true');

      const authResponse = await authApp.request('https://box.example/auth/code-a/reader-proxy?url=https%3A%2F%2Fsource.example%2Fpage');
      assert(authResponse.status === 200, 'auth reader proxy should reach proxy handling');
      assert(seenHeaders.length === 2, 'auth reader proxy should perform one upstream fetch');
    } finally {
      global.fetch = originalFetch;
    }
  }

  {
    // MacCMS 代理搜索：逐字模糊的上游结果必须按关键词收敛，XML 出口改走 JSON，
    // 不支持搜索的上游返回空结果而不是目录列表。
    const originalFetch = global.fetch;
    const requested = [];
    const fuzzyList = [
      { vod_id: 1, vod_name: '庆余年第二季' },
      { vod_id: 2, vod_name: '庆余年第一季' },
      { vod_id: 3, vod_name: '宝庆码头第一季' },
      { vod_id: 4, vod_name: '武松斗杀西门庆' },
      { vod_id: 5, vod_name: '大秦赋' },
    ];
    global.fetch = async (url) => {
      requested.push(String(url));
      return new Response(
        JSON.stringify({ code: 1, page: 1, pagecount: 5, limit: 20, total: fuzzyList.length, list: fuzzyList }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    };
    try {
      const seeded = makeApp();
      seeded.storage.data.set('maccms_sources', JSON.stringify([
        { key: 'liangzi', name: '量子资源', api: 'https://up.example/api.php/provide/vod/from/x/at/xml/' },
      ]));
      const res = await seeded.app.request('https://box.example/api/liangzi?ac=detail&wd=' + encodeURIComponent('庆余年'));
      assert(res.status === 200, 'maccms proxy search should return 200');
      assert(requested.length === 1 && /at\/json/.test(requested[0]) && !/at\/xml/.test(requested[0]),
        'maccms proxy should request the JSON outlet for XML sources: ' + requested[0]);
      const body = await res.json();
      const names = body.list.map((item) => item.vod_name);
      assert(names.length === 2 && names.every((name) => name.includes('庆余年')),
        'maccms proxy search must drop titles unrelated to the keyword: ' + JSON.stringify(names));
      assert(body.total === 2, 'maccms proxy search must recompute total after filtering');
    } finally {
      global.fetch = originalFetch;
    }

    {
      // 下发时把标准 MacCMS 直连源改成无状态代理；代理 key 不写 KV，
      // 搜索仍由客户端提供 wd，服务端只负责去掉无关标题。
      const originalFetch3 = global.fetch;
      const requested = [];
      const fuzzyList = [
        { vod_id: 1, vod_name: '庆余年第二季' },
        { vod_id: 2, vod_name: '庆余年，第一季' },
        { vod_id: 3, vod_name: '宝庆码头第一季' },
        { vod_id: 4, vod_name: '武松斗杀西门庆' },
      ];
      global.fetch = async (url) => {
        requested.push(String(url));
        return new Response(
          JSON.stringify({ code: 1, page: 1, pagecount: 4, limit: 20, total: fuzzyList.length, list: fuzzyList }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      };
      try {
        const { app } = makeApp({
          mergedConfig: {
            sites: [
              { key: 'direct-json', name: '直连 JSON', type: 1, api: 'https://up.example/api.php/provide/vod/?ac=list', searchable: 1 },
              { key: 'direct-xml', name: '直连 XML', type: 0, api: 'https://up.example/api.php/provide/vod/at/xml/', searchable: 1 },
              { key: 'direct-plugin', name: '插件', type: 3, api: 'csp_Plugin', searchable: 1 },
              { key: 'already-proxied', name: '已代理', type: 1, api: '{{BASE_URL}}/api/custom', searchable: 1 },
            ],
          },
          qualityPool: null,
        });
        const sites = await readSites(await app.request('https://box.example/config-full.json'));
        const jsonSite = sites.find((site) => site.key === 'direct-json');
        const xmlSite = sites.find((site) => site.key === 'direct-xml');
        const pluginSite = sites.find((site) => site.key === 'direct-plugin');
        const proxiedSite = sites.find((site) => site.key === 'already-proxied');
        assert(jsonSite && jsonSite.api.startsWith('https://box.example/api/__maccms_'),
          'standard JSON MacCMS source must be delivered through the local proxy: ' + JSON.stringify(jsonSite));
        assert(xmlSite && xmlSite.type === 1 && xmlSite.api.startsWith('https://box.example/api/__maccms_'),
          'standard XML MacCMS source must be delivered as a JSON proxy: ' + JSON.stringify(xmlSite));
        assert(pluginSite && pluginSite.api === 'csp_Plugin', 'type 3 plugins must not be proxied');
        assert(proxiedSite && proxiedSite.api === 'https://box.example/api/custom',
          'already proxied MacCMS sources must not be wrapped twice');

        const jsonPath = new URL(jsonSite.api).pathname;
        const searchResponse = await app.request('https://box.example' + jsonPath
          + '?ac=detail&wd=' + encodeURIComponent('庆余年 第一季'));
        assert(searchResponse.status === 200, 'stateless MacCMS proxy search should return 200');
        const searchBody = await searchResponse.json();
        assert(searchBody.list.length === 1 && searchBody.list[0].vod_name === '庆余年，第一季',
          'stateless proxy search must drop unrelated titles: ' + JSON.stringify(searchBody.list));
        assert(requested.length === 1 && requested[0].includes('/api.php/provide/vod/')
          && requested[0].includes('wd=%E5%BA%86%E4%BD%99%E5%B9%B4+%E7%AC%AC%E4%B8%80%E5%AD%A3'),
          'stateless proxy must forward the client search keyword: ' + requested[0]);

        requested.length = 0;
        const catalogResponse = await app.request('https://box.example' + jsonPath + '?ac=list');
        const catalogBody = await catalogResponse.json();
        assert(catalogBody.list.length === fuzzyList.length,
          'catalog requests without wd must not be filtered: ' + JSON.stringify(catalogBody));

        const xmlPath = new URL(xmlSite.api).pathname;
        requested.length = 0;
        const xmlSearchResponse = await app.request('https://box.example' + xmlPath
          + '?ac=detail&wd=' + encodeURIComponent('庆余年 第一季'));
        assert(xmlSearchResponse.status === 200, 'XML MacCMS proxy search should return 200');
        assert(requested.length === 1 && requested[0].includes('at/json') && !requested[0].includes('at/xml'),
          'XML MacCMS proxy must request the JSON outlet: ' + requested[0]);
      } finally {
        global.fetch = originalFetch3;
      }
    }

    {
      // 上游常把副标题写成营销话术（如“如懿传”标“甄嬛传续集”），
      // 副标题命中只有在标题本身与关键词共享连续片段时才认可。
      const originalFetch4 = global.fetch;
      const marketingList = [
        { vod_id: 1, vod_name: '后宫·甄嬛传', vod_sub: '甄嬛传' },
        { vod_id: 2, vod_name: '甄嬛爱不停', vod_sub: '甄嬛爱不停——甄嬛传小主节晚会' },
        { vod_id: 3, vod_name: '如懿传', vod_sub: '后宫·如懿传 / 甄嬛传续集' },
        { vod_id: 4, vod_name: '焕新环游传', vod_sub: '《甄嬛传》团综' },
      ];
      global.fetch = async () => new Response(
        JSON.stringify({ code: 1, page: 1, pagecount: 1, limit: 20, total: marketingList.length, list: marketingList }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
      try {
        const seeded = makeApp();
        seeded.storage.data.set('maccms_sources', JSON.stringify([
          { key: 'zhenxuan', name: '甄嬛源', api: 'https://up.example/api.php/provide/vod/at/json/' },
        ]));
        const res = await seeded.app.request('https://box.example/api/zhenxuan?ac=detail&wd=' + encodeURIComponent('甄嬛传'));
        const body = await res.json();
        const names = body.list.map((item) => item.vod_name);
        assert(names.length === 2
          && names.includes('后宫·甄嬛传')
          && names.includes('甄嬛爱不停'),
          'search must ignore marketing subtitles that only borrow the keyword: ' + JSON.stringify(names));
      } finally {
        global.fetch = originalFetch4;
      }
    }

    const originalFetch2 = global.fetch;
    global.fetch = async () => new Response('暂不支持搜索', { status: 200, headers: { 'Content-Type': 'text/plain' } });
    try {
      const seeded = makeApp();
      seeded.storage.data.set('maccms_sources', JSON.stringify([
        { key: 'wujin', name: '无尽资源站', api: 'https://up.example/api.php/at/json/' },
      ]));
      const res = await seeded.app.request('https://box.example/api/wujin?ac=detail&wd=' + encodeURIComponent('庆余年'));
      assert(res.status === 200, 'unsupported maccms search should still return 200');
      const body = await res.json();
      assert(Array.isArray(body.list) && body.list.length === 0 && body.total === 0,
        'unsupported maccms search must return an empty list, not a catalog');
    } finally {
      global.fetch = originalFetch2;
    }
  }

  {
    const { app } = makeApp({
      distribution: { ...distribution, requireAuth: true },
    });
    const invalid = await app.request('https://box.example/auth/not-found/');
    assert(invalid.status === 403, 'invalid auth code should be forbidden');
  }

  {
    const { app } = makeApp();
    const a = await readSites(await app.request('https://box.example/auth/code-a/'));
    assert(a.some((site) => site.key === 'source-excellent') && !a.some((site) => site.key === 'source-good'), 'code-a should receive only excellent searchable sites');
    assert(a.some((site) => site.key === 'source-plugin'), 'quality-only auth policies must retain non-searchable functional plugins');

    const b = await readSites(await app.request('https://box.example/auth/code-b/'));
    assert(b.some((site) => site.key === 'source-plugin'), 'code-b should retain non-searchable type 3 plugins');
    assert(b.some((site) => site.key === 'source-client-fallback'),
      'code-b must deliver every source its own policy selects, without a hidden type3 filter');
    const bFull = await readSites(await app.request('https://box.example/auth/code-b/config-full.json'));
    assert(bFull.some((site) => site.key === 'source-client-fallback'),
      'code-b full config should retain searchable client-runtime sources');
  }

  {
    const controlledFallback = {
      requireAuth: false,
      authCodes: [{
        id: 'auth-controlled-fallback',
        label: '受控客户端后备',
        code: 'controlled-fallback',
        enabled: true,
        sourceMode: 'search',
        maxSites: -1,
        bucketLimits: { quality: { excellent: -1, good: -1, usable: -1, untestable: 1 } },
        selectedKeys: [],
        pinnedKeys: ['source-client-fallback'],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      }],
    };
    const { app } = makeApp({ distribution: controlledFallback });
    const sites = await readSites(await app.request('https://box.example/auth/controlled-fallback/'));
    const fallbackCount = sites.filter((site) => site.key === 'source-client-fallback').length;
    assert(fallbackCount === 1, 'explicit untestable policy should include at most the configured count: ' + sites.map((site) => site.key).join(','));
    assert(sites.some((site) => site.key === 'source-timeout'), 'timeout sources must remain eligible as low-priority fallback under fallback policy');
  }

  {
    const fallbackSites = Array.from({ length: 6 }, (_, index) => ({
      key: 'source-extra-fallback-' + (index + 1),
      name: 'Client fallback ' + (index + 1),
      type: 3,
      api: 'csp_ClientFallback' + (index + 1),
      searchable: 1,
    }));
    const fallbackEntries = fallbackSites.map((site) => ({
      key: site.key,
      name: site.name,
      grade: 'untestable',
      speedMs: null,
      result: 'not_probed',
      consecutiveFailures: 0,
    }));
    const expandedMergedConfig = {
      ...mergedConfig,
      sites: [...mergedConfig.sites, ...fallbackSites],
    };
    const expandedQualityPool = {
      ...qualityPool,
      entries: [...qualityPool.entries, ...fallbackEntries],
    };

    const { app: defaultApp } = makeApp({
      mergedConfig: expandedMergedConfig,
      qualityPool: expandedQualityPool,
    });
    const defaultSites = await readSites(await defaultApp.request('https://box.example/'));
    const defaultFallbacks = defaultSites.filter((site) => site.key.startsWith('source-extra-fallback-'));
    const allDefaultFallbacks = defaultSites.filter((site) => site.key === 'source-client-fallback' || site.key.startsWith('source-extra-fallback-'));
    const fullConfigSites = await readSites(await defaultApp.request('https://box.example/config-full.json'));
    const fullConfigFallbacks = fullConfigSites.filter((site) => site.key === 'source-client-fallback' || site.key.startsWith('source-extra-fallback-'));
    assert(allDefaultFallbacks.length === 7,
      'default root must deliver every client-verified type3 source without an implicit cap: '
        + allDefaultFallbacks.map((site) => site.key).join(','));
    assert(fullConfigFallbacks.length === 7,
      '/config-full.json must retain every untestable searchable JAR without an implicit cap: ' + fullConfigFallbacks.map((site) => site.key).join(','));
    assert(defaultSites.some((site) => site.key === 'source-excellent'),
      'default root must still serve server-verified search sources');

    const explicitZero = {
      requireAuth: false,
      authCodes: [{
        id: 'auth-no-fallback',
        label: 'No fallback',
        code: 'no-fallback',
        enabled: true,
        sourceMode: 'search',
        maxSites: -1,
        bucketLimits: { quality: { untestable: 0 } },
        selectedKeys: [],
        pinnedKeys: [],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      }],
    };
    const { app: zeroApp } = makeApp({
      mergedConfig: expandedMergedConfig,
      qualityPool: expandedQualityPool,
      distribution: explicitZero,
    });
    const zeroSites = await readSites(await zeroApp.request('https://box.example/auth/no-fallback/'));
    assert(!zeroSites.some((site) => site.key.startsWith('source-extra-fallback-')),
      'explicit untestable=0 must exclude every client-runtime fallback');

    const explicitAll = {
      ...explicitZero,
      authCodes: [{
        ...explicitZero.authCodes[0],
        id: 'auth-all-fallback',
        code: 'all-fallback',
        label: 'All fallback',
        bucketLimits: { quality: { untestable: -1 } },
      }],
    };
    const { app: allApp } = makeApp({
      mergedConfig: expandedMergedConfig,
      qualityPool: expandedQualityPool,
      distribution: explicitAll,
      quota: { startupMode: 'full', leanStartup: false },
    });
    const allSites = await readSites(await allApp.request('https://box.example/auth/all-fallback/'));
    assert(allSites.filter((site) => site.key.startsWith('source-extra-fallback-')).length === 6,
      'explicit untestable=-1 must include every client-runtime fallback');
  }

  {
    const searchModeDistribution = {
      requireAuth: false,
      authCodes: [{
        id: 'auth-search',
        label: '仅可搜索源',
        code: 'search-only',
        enabled: true,
        sourceMode: 'search',
        maxSites: -1,
        includeGrades: [],
        siteTypes: [],
        pinnedKeys: [],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      }],
    };
    const { app } = makeApp({ distribution: searchModeDistribution });
    const searchable = await readSites(await app.request('https://box.example/auth/search-only/'));
    const keys = searchable.map((site) => site.key).sort().join(',');
    assert(keys === 'source-client-fallback,source-custom-type,source-excellent,source-good,source-timeout,source-xml-good', 'search mode must include every eligible searchable site, including client-verified and timeout fallbacks, with no hidden type3 filter; got ' + keys);
    const searchableFull = await readSites(await app.request('https://box.example/auth/search-only/config-full.json'));
    assert(searchableFull.some((site) => site.key === 'source-client-fallback'),
      'full search mode must retain searchable client-runtime sources');
  }

  {
    const limitedDistribution = {
      requireAuth: false,
      authCodes: [{
        id: 'auth-limit',
        label: '限制可搜索源',
        code: 'limit-search',
        enabled: true,
        sourceMode: 'all',
        maxSites: 1,
        includeGrades: [],
        siteTypes: [],
        pinnedKeys: [],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      }],
    };
    const { app } = makeApp({ distribution: limitedDistribution });
    const limited = await readSites(await app.request('https://box.example/auth/limit-search/'));
    assert(limited.length === 1, 'maxSites=1 must cap the total distributed site count including JAR/plugins');
    assert(limited[0].searchable === 1, 'simple Top-1 must take the highest-ranked source available after filtering');
    assert(!limited.some((site) => site.key === 'source-plugin'), 'simple maxSites must not silently append a non-searchable plugin beyond N');
  }

  {
    const baseQuota = {
      maxQuickSearch: 20,
      maxStartupQuickSearch: 20,
      maxParses: 3,
      selectionMode: 'simple',
      maxSites: 1,
      pinnedKeys: [],
      categoryPinnedKeys: [],
      blockedKeys: [],
      sortBySpeed: true,
      leanStartup: false,
      startupMode: 'full',
      quotaSchemaVersion: 9,
    };

    const globalPinApp = makeApp({ quota: { ...baseQuota, pinnedKeys: ['source-good'] } });
    const globalPinSites = await readSites(await globalPinApp.app.request('https://box.example/'));
    assert(globalPinSites.length === 1 && globalPinSites[0].key === 'source-good',
      'simple mode global pin must occupy a Top-N slot, got ' + globalPinSites.map((site) => site.key).join(','));

    const categorySimpleApp = makeApp({ quota: { ...baseQuota, categoryPinnedKeys: ['source-good'] } });
    const categorySimpleSites = await readSites(await categorySimpleApp.app.request('https://box.example/'));
    assert(categorySimpleSites.length === 1 && categorySimpleSites[0].key === 'source-excellent',
      'simple mode category pins must not cross category priority, got ' + categorySimpleSites.map((site) => site.key).join(','));

    const timedCategoryPinsApp = makeApp({
      quota: {
        ...baseQuota,
        maxSites: 2,
        categoryPinnedKeys: ['source-excellent', 'source-xml-good'],
        pinSelectedAt: {
          'source-excellent': '2026-01-02T00:00:00.000Z',
          'source-xml-good': '2026-01-01T00:00:00.000Z',
        },
      },
    });
    const timedCategoryPinSites = await readSites(await timedCategoryPinsApp.app.request('https://box.example/'));
    const timedCategoryPinKeys = timedCategoryPinSites.filter((site) => site.searchable === 1).map((site) => site.key);
    assert(timedCategoryPinKeys.slice(0, 2).join(',') === 'source-xml-good,source-excellent',
      'category pins in one category must follow selection time rather than array order, got ' + timedCategoryPinKeys.join(','));

    const jsonCategorySlotApp = makeApp({
      quota: {
        ...baseQuota,
        selectionMode: 'category',
        maxSites: -1,
        categoryPinnedKeys: ['source-good'],
        bucketLimits: { type: { json: 1 } },
      },
    });
    const jsonCategorySlotSites = await readSites(await jsonCategorySlotApp.app.request('https://box.example/'));
    const jsonCategorySlotKeys = jsonCategorySlotSites.filter((site) => site.searchable === 1).map((site) => site.key);
    assert(jsonCategorySlotKeys.includes('source-good'),
      'a category pin must occupy its category slot when that category is enabled, got ' + jsonCategorySlotKeys.join(','));

    const jsonCategoryClosedApp = makeApp({
      quota: {
        ...baseQuota,
        selectionMode: 'category',
        maxSites: -1,
        categoryPinnedKeys: ['source-good'],
        bucketLimits: { type: { json: 0 } },
      },
    });
    const jsonCategoryClosedSites = await readSites(await jsonCategoryClosedApp.app.request('https://box.example/'));
    assert(!jsonCategoryClosedSites.some((site) => site.key === 'source-good'),
      'a category pin must not restore a category whose delivery limit is zero');

    const inheritedPinDistribution = {
      requireAuth: false,
      authCodes: [{
        id: 'auth-inherited-pin',
        label: '继承根置顶',
        code: 'inherited-pin',
        enabled: true,
        sourceMode: 'all',
        selectionMode: 'simple',
        maxSites: 1,
        selectedKeys: [],
        pinnedKeys: [],
        categoryPinnedKeys: [],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      }],
    };
    const inheritedPinApp = makeApp({
      quota: { ...baseQuota, maxSites: -1, pinnedKeys: ['source-good'] },
      distribution: inheritedPinDistribution,
    });
    const inheritedPinSites = await readSites(await inheritedPinApp.app.request('https://box.example/auth/inherited-pin/'));
    assert(inheritedPinSites.length === 1 && inheritedPinSites[0].key === 'source-good',
      'auth links must inherit and obey root global pin ordering, got ' + inheritedPinSites.map((site) => site.key).join(','));

    const mergedPinDistribution = {
      ...inheritedPinDistribution,
      authCodes: [{
        ...inheritedPinDistribution.authCodes[0],
        id: 'auth-merged-pin',
        code: 'merged-pin',
        maxSites: 2,
        pinnedKeys: ['source-client-fallback'],
      }],
    };
    const mergedPinApp = makeApp({
      quota: { ...baseQuota, maxSites: -1, pinnedKeys: ['source-good'] },
      distribution: mergedPinDistribution,
    });
    const mergedPinSites = await readSites(await mergedPinApp.app.request('https://box.example/auth/merged-pin/'));
    assert(mergedPinSites.map((site) => site.key).join(',') === 'source-good,source-client-fallback',
      'auth global pins must append to root global pin order in simple selection, got ' + mergedPinSites.map((site) => site.key).join(','));

    const categorySelectionPinDistribution = {
      ...inheritedPinDistribution,
      authCodes: [{
        ...inheritedPinDistribution.authCodes[0],
        id: 'auth-category-selection-pin',
        code: 'category-selection-pin',
        selectionMode: 'category',
        maxSites: -1,
        categoryPinnedKeys: ['source-client-fallback', 'source-good'],
        bucketLimits: { type: { xml: -1, json: -1, jar: -1, other: -1 } },
      }],
    };
    const categorySelectionPinApp = makeApp({
      quota: {
        ...baseQuota,
        maxSites: -1,
        pinnedKeys: ['source-good'],
        categoryPinnedKeys: ['source-xml-good', 'source-good'],
      },
      distribution: categorySelectionPinDistribution,
    });
    const categorySelectionPinSites = await readSites(await categorySelectionPinApp.app.request('https://box.example/auth/category-selection-pin/'));
    const categorySelectionPinKeys = categorySelectionPinSites
      .filter((site) => site.searchable === 1)
      .map((site) => site.key);
    assert(categorySelectionPinKeys.slice(0, 6).join(',') === 'source-good,source-xml-good,source-excellent,source-timeout,source-client-fallback,source-custom-type',
      'auth category selection must keep global pins first and category pins inside their category priority, got ' + categorySelectionPinKeys.join(','));
    const mergedCategoryPinDistribution = {
      ...inheritedPinDistribution,
      authCodes: [{
        ...inheritedPinDistribution.authCodes[0],
        id: 'auth-merged-category-pin',
        code: 'merged-category-pin',
        maxSites: 2,
        categoryPinnedKeys: ['source-xml-good'],
        pinSelectedAt: { 'source-xml-good': '2026-01-01T00:00:00.000Z' },
      }],
    };
    const mergedCategoryPinApp = makeApp({
      quota: {
        ...baseQuota,
        maxSites: -1,
        categoryPinnedKeys: ['source-excellent'],
        pinSelectedAt: { 'source-excellent': '2026-01-02T00:00:00.000Z' },
      },
      distribution: mergedCategoryPinDistribution,
    });
    const mergedCategoryPinSites = await readSites(await mergedCategoryPinApp.app.request('https://box.example/auth/merged-category-pin/'));
    assert(mergedCategoryPinSites.map((site) => site.key).join(',') === 'source-xml-good,source-excellent',
      'root and auth category pins in the same category must merge in selection-time order, got ' + mergedCategoryPinSites.map((site) => site.key).join(','));

    const selectionTimeDistribution = {
      requireAuth: false,
      authCodes: [{
        ...inheritedPinDistribution.authCodes[0],
        id: 'auth-selection-time',
        code: 'selection-time',
        maxSites: 2,
        pinnedKeys: ['source-client-fallback'],
        pinSelectedAt: { 'source-client-fallback': '2026-01-01T00:00:00.000Z' },
      }],
    };
    const selectionTimeApp = makeApp({
      quota: {
        ...baseQuota,
        maxSites: -1,
        pinnedKeys: ['source-good'],
        pinSelectedAt: { 'source-good': '2026-01-02T00:00:00.000Z' },
      },
      distribution: selectionTimeDistribution,
    });
    const selectionTimeSites = await readSites(await selectionTimeApp.app.request('https://box.example/auth/selection-time/'));
    assert(selectionTimeSites.map((site) => site.key).join(',') === 'source-client-fallback,source-good',
      'root and auth global pins must merge by actual selection time, got ' + selectionTimeSites.map((site) => site.key).join(','));

    const globalScopeWinsDistribution = {
      requireAuth: false,
      authCodes: [{
        ...inheritedPinDistribution.authCodes[0],
        id: 'auth-global-scope-wins',
        code: 'global-scope-wins',
        maxSites: 1,
        pinnedKeys: ['source-good'],
        pinSelectedAt: { 'source-good': '2026-01-02T00:00:00.000Z' },
      }],
    };
    const globalScopeWinsApp = makeApp({
      quota: {
        ...baseQuota,
        maxSites: -1,
        categoryPinnedKeys: ['source-good'],
        pinSelectedAt: { 'source-good': '2026-01-01T00:00:00.000Z' },
      },
      distribution: globalScopeWinsDistribution,
    });
    const globalScopeWinsSites = await readSites(await globalScopeWinsApp.app.request('https://box.example/auth/global-scope-wins/'));
    assert(globalScopeWinsSites.length === 1 && globalScopeWinsSites[0].key === 'source-good',
      'the global pin scope must win when root and auth links pin the same key differently, got ' + globalScopeWinsSites.map((site) => site.key).join(','));

    const categoryPinApp = makeApp({
      quota: {
        ...baseQuota,
        selectionMode: 'category',
        maxSites: -1,
        bucketLimits: { type: { xml: 1 } },
        categoryPinnedKeys: ['source-xml-good'],
      },
    });
    const categoryPinSites = await readSites(await categoryPinApp.app.request('https://box.example/'));
    const categoryPinKeys = categoryPinSites.filter((site) => site.searchable === 1).map((site) => site.key);
    assert(categoryPinKeys.includes('source-xml-good') && !categoryPinKeys.includes('source-excellent'),
      'category pin must occupy its own source-type slot, got ' + categoryPinKeys.join(','));

    const blockedPinApp = makeApp({
      quota: { ...baseQuota, pinnedKeys: ['source-good'], blockedKeys: ['source-good'] },
    });
    const blockedPinSites = await readSites(await blockedPinApp.app.request('https://box.example/'));
    assert(blockedPinSites.length === 1 && blockedPinSites[0].key === 'source-excellent',
      'blocked source must not be restored by a pin, got ' + blockedPinSites.map((site) => site.key).join(','));

    const pinApiApp = makeApp({
      quota: {
        ...baseQuota,
        maxSites: -1,
        pinnedKeys: ['source-good', 'source-client-fallback'],
        categoryPinnedKeys: ['source-xml-good'],
      },
    });
    const adminHeaders = {
      Authorization: 'Bearer test-token',
      'Content-Type': 'application/json',
    };
    const deletePinResponse = await pinApiApp.app.request('https://box.example/admin/search-quota/pinned', {
      method: 'DELETE',
      headers: adminHeaders,
      body: JSON.stringify({ keys: ['source-good', 'source-xml-good'] }),
    });
    assert(deletePinResponse.status === 200, 'DELETE pinned should succeed, got ' + deletePinResponse.status);
    const deletePinResult = await deletePinResponse.json();
    assert(JSON.stringify(deletePinResult.pinnedKeys) === JSON.stringify(['source-client-fallback'])
      && Array.isArray(deletePinResult.categoryPinnedKeys) && deletePinResult.categoryPinnedKeys.length === 0,
    'row-level unpin must remove the key from both global and category pin scopes');

    const scopeApp = makeApp({
      quota: {
        ...baseQuota,
        maxSites: -1,
        pinnedKeys: ['source-client-fallback'],
        categoryPinnedKeys: ['source-xml-good'],
      },
    });
    const moveToCategoryResponse = await scopeApp.app.request('https://box.example/admin/search-quota/pinned', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ keys: ['source-client-fallback'], scope: 'category' }),
    });
    assert(moveToCategoryResponse.status === 200, 'scope move should succeed, got ' + moveToCategoryResponse.status);
    const movedToCategory = await moveToCategoryResponse.json();
    assert(movedToCategory.pinnedKeys.length === 0
      && ['source-client-fallback', 'source-xml-good'].every((key) => movedToCategory.categoryPinnedKeys.includes(key)),
    'moving a pin to category scope must remove it from the global scope');

    const moveToGlobalResponse = await scopeApp.app.request('https://box.example/admin/search-quota/pinned', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ keys: ['source-client-fallback'], scope: 'global' }),
    });
    assert(moveToGlobalResponse.status === 200, 'scope move back should succeed, got ' + moveToGlobalResponse.status);
    const movedToGlobal = await moveToGlobalResponse.json();
    assert(JSON.stringify(movedToGlobal.pinnedKeys) === JSON.stringify(['source-client-fallback'])
      && JSON.stringify(movedToGlobal.categoryPinnedKeys) === JSON.stringify(['source-xml-good']),
    'moving a pin to global scope must remove it from the category scope');
  }

  {
    const zeroAuthDistribution = {
      requireAuth: false,
      authCodes: [{
        id: 'auth-zero-total',
        label: '不下发任何源',
        code: 'zero-total',
        enabled: true,
        sourceMode: 'all',
        selectionMode: 'simple',
        maxSites: 0,
        includeGrades: [],
        siteTypes: [],
        pinnedKeys: [],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      }],
    };
    const zeroQuota = { startupMode: 'full', leanStartup: false, selectionMode: 'simple', maxSites: 0 };
    const { app } = makeApp({ distribution: zeroAuthDistribution, quota: zeroQuota });
    const authSites = await readSites(await app.request('https://box.example/auth/zero-total/'));
    const rootSites = await readSites(await app.request('https://box.example/'));
    assert(authSites.length === 0, 'maxSites=0 must distribute no sources at all through auth links');
    assert(rootSites.length === 0, 'maxSites=0 must distribute no sources at all through the root link');
  }
  {
    const customDistribution = {
      requireAuth: false,
      authCodes: [{
        id: 'auth-custom',
        label: '指定源',
        code: 'custom-a',
        enabled: true,
        sourceMode: 'custom',
        maxSites: -1,
        includeGrades: [],
        siteTypes: [],
        selectedKeys: ['source-good'],
        pinnedKeys: ['source-plugin'],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      }],
    };
    const { app } = makeApp({ distribution: customDistribution });
    const custom = await readSites(await app.request('https://box.example/auth/custom-a/'));
    const keys = custom.map((site) => site.key).sort().join(',');
    assert(keys === 'source-good', 'custom mode must not let pinned keys bypass selectedKeys, got ' + keys);
  }

  {
    const { app } = makeApp();
    const response = await app.request('https://box.example/admin/client-distribution', {
      method: 'PUT',
      headers: {
        Authorization: 'Bearer test-token',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        requireAuth: false,
        authCodes: [{
          id: 'auth-custom',
          label: '空白名单',
          code: 'custom-empty',
          enabled: true,
          sourceMode: 'custom',
          selectedKeys: [],
          pinnedKeys: [],
        }],
      }),
    });
    assert(response.status === 400, 'custom mode with empty selectedKeys should be rejected');
  }

  {
    const headers = {
      Authorization: 'Bearer test-token',
      'Content-Type': 'application/json',
    };
    const { app } = makeApp();
    const unauthorized = await app.request('https://box.example/admin/client-distribution/auth-codes/auth-a', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: 'unauthorized' }),
    });
    assert(unauthorized.status === 401, 'single auth-code save must require admin authentication');

    const initialResponse = await app.request('https://box.example/admin/client-distribution', { headers });
    assert(initialResponse.status === 200, 'initial client distribution should load');
    const initial = await initialResponse.json();
    const originalA = initial.authCodes.find((entry) => entry.id === 'auth-a');
    const originalB = initial.authCodes.find((entry) => entry.id === 'auth-b');
    assert(originalA && originalB, 'test distribution should contain auth-a and auth-b');

    const updateResponse = await app.request('https://box.example/admin/client-distribution/auth-codes/auth-a', {
      method: 'PUT',
      headers,
      body: JSON.stringify({ ...originalA, label: '单项保存', code: 'code-a-updated' }),
    });
    assert(updateResponse.status === 200, 'single auth-code save should succeed, got ' + updateResponse.status);
    const updated = await updateResponse.json();
    const updatedA = updated.authCodes.find((entry) => entry.id === 'auth-a');
    const unchangedB = updated.authCodes.find((entry) => entry.id === 'auth-b');
    assert(updatedA && updatedA.label === '单项保存' && updatedA.code === 'code-a-updated',
      'single auth-code save must update the requested auth code');
    assert(unchangedB && unchangedB.label === originalB.label && unchangedB.code === originalB.code,
      'single auth-code save must preserve other persisted auth codes');

    const invalidCodeResponse = await app.request('https://box.example/admin/client-distribution/auth-codes/auth-a', {
      method: 'PUT',
      headers,
      body: JSON.stringify({ ...updatedA, code: 'invalid code' }),
    });
    assert(invalidCodeResponse.status === 400, 'single auth-code save must reject an invalid auth code');

    const duplicateCodeResponse = await app.request('https://box.example/admin/client-distribution/auth-codes/auth-a', {
      method: 'PUT',
      headers,
      body: JSON.stringify({ ...updatedA, code: originalB.code }),
    });
    assert(duplicateCodeResponse.status === 400, 'single auth-code save must reject a duplicate auth code');

    const customEmptyResponse = await app.request('https://box.example/admin/client-distribution/auth-codes/auth-a', {
      method: 'PUT',
      headers,
      body: JSON.stringify({ ...updatedA, sourceMode: 'custom', selectedKeys: [] }),
    });
    assert(customEmptyResponse.status === 400, 'single auth-code save must reject empty custom selections');

    const persistedResponse = await app.request('https://box.example/admin/client-distribution', { headers });
    const persisted = await persistedResponse.json();
    const persistedA = persisted.authCodes.find((entry) => entry.id === 'auth-a');
    assert(persistedA && persistedA.code === 'code-a-updated',
      'failed single auth-code saves must not overwrite the last valid value');
  }

  {
    const pinnedPolicyDistribution = {
      requireAuth: false,
      authCodes: [{
        id: 'auth-pinned-policy',
        label: '置顶边界',
        code: 'pinned-policy',
        enabled: true,
        sourceMode: 'all',
        maxSites: -1,
        includeGrades: ['excellent'],
        siteTypes: ['xml'],
        bucketLimits: { type: { xml: 0 } },
        selectedKeys: [],
        pinnedKeys: ['source-good', 'source-excellent'],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      }],
    };
    const { app } = makeApp({ distribution: pinnedPolicyDistribution });
    const sites = await readSites(await app.request('https://box.example/auth/pinned-policy/'));
    assert(sites.map((site) => site.key).sort().join(',') === 'source-plugin,source-quick-only,source-timeout', 'pinned keys must not bypass searchable-source exclusions, while recoverable fallback and functional non-searchable plugins remain available; got ' + sites.map((site) => site.key).join(','));

    const pinnedLimitDistribution = {
      requireAuth: false,
      authCodes: [{
        id: 'auth-pinned-limit',
        label: '置顶上限',
        code: 'pinned-limit',
        enabled: true,
        sourceMode: 'all',
        maxSites: 1,
        includeGrades: [],
        siteTypes: [],
        selectedKeys: [],
        pinnedKeys: ['source-good', 'source-excellent'],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      }],
    };
    const limited = makeApp({ distribution: pinnedLimitDistribution });
    const limitedSites = await readSites(await limited.app.request('https://box.example/auth/pinned-limit/'));
    assert(limitedSites.filter((site) => site.searchable === 1).length === 1 && limitedSites.find((site) => site.searchable === 1).key === 'source-good', 'pinned keys must occupy maxSites slots in selection-time order without exceeding the cap, got ' + limitedSites.map((site) => site.key).join(','));
  }

  {
    const dynamicTypeDistribution = {
      requireAuth: false,
      authCodes: [{
        id: 'auth-dynamic-type',
        label: '动态类型桶',
        code: 'dynamic-type',
        enabled: true,
        sourceMode: 'all',
        maxSites: -1,
        bucketLimits: { type: { other: 0, xml: -1 } },
        includeGrades: [],
        siteTypes: [],
        pinnedKeys: [],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      }],
    };
    const { app } = makeApp({ distribution: dynamicTypeDistribution });
    const sites = await readSites(await app.request('https://box.example/auth/dynamic-type/'));
    assert(!sites.some((site) => site.key === 'source-custom-type'), 'other type bucket 0 must exclude unclassified sources');
    assert(sites.some((site) => site.key === 'source-excellent'), 'unknown neighboring type bucket must not block type 0');
  }

  {
    const { app } = makeApp();
    const root = await readSites(await app.request('https://box.example/'));
    assert(root.some((site) => site.key === 'source-custom-type'), 'root link must not be filtered by auth-code policy');
    const auth = await readSites(await app.request('https://box.example/auth/code-a/'));
    assert(auth.length < root.length, 'auth link must be independently filtered');
  }

  {
    const { app } = makeApp();
    const response = await app.request('https://box.example/auth/code-a/live');
    assert(response.status === 200, 'auth live route should work');
    const text = await response.text();
    assert(!text.includes('/live/'), 'empty live body should not be rewritten unexpectedly');
  }

  {
    const { app } = makeApp();
    const response = await app.request('https://box.example/admin/config-data', {
      headers: { Authorization: 'Bearer test-token' },
    });
    assert(response.status === 200, 'admin config-data should return 200, got ' + response.status);
    const body = await response.json();
    assert(body.searchQuality && body.searchQuality.searchableCategoryCounts, 'config-data should expose searchable source category counts');
    assert(Array.isArray(body.searchQuality.qualityPoolKeys), 'config-data should expose quality pool keys');
    assert(body.searchQuality.qualityPoolCategoryCounts, 'config-data should expose quality pool category counts');
    assert(body.searchQuality.distributablePoolCategoryCounts, 'config-data should expose distributable pool category counts');
    assert(Array.isArray(body.searchQuality.distributablePoolKeys), 'config-data should expose distributable pool keys');
    assert(typeof body.searchQuality.assessedSourceCount === 'number', 'config-data should expose assessed source count');
    assert(typeof body.searchQuality.qualityPoolCount === 'number', 'config-data should expose quality pool count');
    assert(typeof body.searchQuality.distributablePoolCount === 'number', 'config-data should expose distributable pool count');
    const categories = ['xml', 'json', 'jar', 'js', 'remote', 'other'];
    const sumCounts = (counts) => categories.reduce((sum, key) => sum + (Number(counts[key]) || 0), 0);
    assert(sumCounts(body.searchQuality.searchableCategoryCounts) === body.searchQuality.searchableCount, 'searchable category counts must equal searchable count');
    assert(sumCounts(body.searchQuality.qualityPoolCategoryCounts) === body.searchQuality.qualityPoolCount, 'quality pool category counts must equal quality pool count');
    assert(sumCounts(body.searchQuality.distributablePoolCategoryCounts) === body.searchQuality.distributablePoolCount, 'distributable pool category counts must equal distributable pool count');
    assert(body.searchQuality.assessedSourceCount === qualityPool.entries.length, 'assessed source count must equal quality snapshot total');
    assert(!('candidateKeys' in body.searchQuality), 'config-data must not expose duplicate candidate keys');
    assert(!('candidateCount' in body.searchQuality), 'config-data must not expose duplicate candidate count');
    assert(!('candidateCategoryCounts' in body.searchQuality), 'config-data must not expose duplicate candidate category counts');
    assert(!('categoryCounts' in body.searchQuality), 'config-data must use searchableCategoryCounts');
    assert(!('qualityPoolTotal' in body.searchQuality), 'config-data must not expose duplicate quality pool total');
    assert(!('qualitySnapshotTotal' in body.searchQuality), 'config-data must not expose duplicate quality snapshot total');
    assert(body.searchQuality.qualityPoolKeys.includes('source-client-fallback'), 'untestable source must remain in the quality pool');
    const byKey = new Map(body.sites.map((site) => [site.key, site]));
    assert(byKey.get('source-excellent').sourceCategory === 'xml', 'type 0 site should classify as xml');
    assert(byKey.get('source-good').sourceCategory === 'json', 'type 1 site should classify as json');
    assert(byKey.get('source-custom-type').sourceCategory === 'other', 'unknown site type should classify as other');
    for (const category of categories) {
      const searchableSites = body.sites.filter((site) => site.inFinal && !site.blocked && site.searchable === 1 && site.sourceCategory === category);
      const qualityPoolSites = searchableSites.filter((site) => site.inQualityPool === true);
      assert(searchableSites.length === body.searchQuality.searchableCategoryCounts[category], 'searchable category count mismatch for ' + category + ': list=' + searchableSites.length + ', server=' + body.searchQuality.searchableCategoryCounts[category]);
      assert(qualityPoolSites.length === body.searchQuality.qualityPoolCategoryCounts[category], 'quality pool category count mismatch for ' + category + ': list=' + qualityPoolSites.length + ', server=' + body.searchQuality.qualityPoolCategoryCounts[category]);
    }
    const sampleSite = byKey.get('source-excellent');
    assert(sampleSite && !('candidate' in sampleSite) && !('qualityPoolMember' in sampleSite), 'source response must not expose duplicate pool flags');
  }

  {
    // ── 点播语义去重：API 等价写法合并，行为差异保留，展示字段不参与身份 ──
    const apiVariants = [
      { key: 'api-a', type: 1, api: 'https://vod.example/api.php/provide/vod/?ac=list', searchable: 1 },
      { key: 'api-b', type: 1, api: 'https://vod.example/api.php/provide/vod', searchable: 1 },
      { key: 'api-c', type: 1, api: 'https://vod.example/api.php/provide/vod/?pg=2&wd=test', searchable: 1 },
      { key: 'api-d', type: 1, api: 'https://vod.example/api.php/provide/vod?wd=test&pg=2&ac=list', searchable: 1 },
      { key: 'api-slash-q', type: 0, api: 'https://vod.example/xml?', searchable: 1 },
      { key: 'api-slash', type: 0, api: 'https://vod.example/xml/', searchable: 1 },
    ];
    const apiDeduped = deduplicateSemanticSites(apiVariants);
    assert(apiDeduped.map((site) => site.key).join(',') === 'api-a,api-c,api-slash-q',
      'equivalent API forms must keep the first ranked entry: ' + apiDeduped.map((site) => site.key).join(','));

    const typeDiff = deduplicateSemanticSites([
      { key: 'type-xml', type: 0, api: 'https://vod.example/same', searchable: 1 },
      { key: 'type-json', type: 1, api: 'https://vod.example/same', searchable: 1 },
    ]);
    assert(typeDiff.length === 2, 'different site types must never merge even with the same API');

    const schemeDiff = deduplicateSemanticSites([
      { key: 'scheme-http', type: 1, api: 'http://vod.example/api', searchable: 1 },
      { key: 'scheme-https', type: 1, api: 'https://vod.example/api', searchable: 1 },
    ]);
    assert(schemeDiff.length === 2, 'http and https APIs must stay distinct');

    const queryDiff = deduplicateSemanticSites([
      { key: 'query-1', type: 1, api: 'https://vod.example/api?pg=1', searchable: 1 },
      { key: 'query-2', type: 1, api: 'https://vod.example/api?pg=2', searchable: 1 },
    ]);
    assert(queryDiff.length === 2, 'non-equivalent query parameters must stay distinct');

    const presentationVariants = [
      {
        key: 'present-a', name: '展示 A', type: 1, api: 'https://vod.example/present',
        searchable: 1, filterable: 1, quickSearch: 1, changeable: 1, categories: ['电影'], style: 'list',
      },
      {
        key: 'present-b', name: '展示 B', type: 1, api: 'https://vod.example/present/',
        searchable: 1, filterable: 1, quickSearch: 0, changeable: 0, categories: ['剧集'], style: 'grid',
      },
    ];
    const presentationDeduped = deduplicateSemanticSites(presentationVariants);
    assert(presentationDeduped.length === 1 && presentationDeduped[0].key === 'present-a',
      'name/key/categories/style/quickSearch/changeable must not prevent semantic dedupe');

    const playUrlVariants = deduplicateSemanticSites([
      { key: 'play-base', type: 1, api: 'https://vod.example/play', searchable: 1 },
      { key: 'play-upper', type: 1, api: 'https://vod.example/play', searchable: 1, playUrl: '1' },
      { key: 'play-lower', type: 1, api: 'https://vod.example/play', searchable: 1, playurl: '1' },
    ]);
    assert(playUrlVariants.length === 2 && playUrlVariants[1].key === 'play-upper',
      'playUrl/playurl aliases must merge while differing play behavior stays distinct');

    const playerTypeDiff = deduplicateSemanticSites([
      { key: 'player-0', type: 1, api: 'https://vod.example/player', searchable: 1, playerType: 0 },
      { key: 'player-2', type: 1, api: 'https://vod.example/player', searchable: 1, playerType: 2 },
    ]);
    assert(playerTypeDiff.length === 2, 'different playerType values must stay distinct');

    const extVariants = deduplicateSemanticSites([
      { key: 'ext-a', type: 1, api: 'https://vod.example/ext', searchable: 1, ext: { a: 1, b: 2 } },
      { key: 'ext-b', type: 1, api: 'https://vod.example/ext', searchable: 1, ext: '{"b":2,"a":1}' },
      { key: 'ext-c', type: 1, api: 'https://vod.example/ext', searchable: 1, ext: { a: 1, b: 3 } },
    ]);
    assert(extVariants.length === 2 && extVariants[0].key === 'ext-a' && extVariants[1].key === 'ext-c',
      'ext objects and JSON strings must be stable-serialized before dedupe');

    const jarDiff = deduplicateSemanticSites([
      { key: 'jar-a', type: 3, api: 'csp_Same', searchable: 1, jar: 'https://vod.example/a.jar' },
      { key: 'jar-b', type: 3, api: 'csp_Same', searchable: 1, jar: 'https://vod.example/b.jar' },
    ]);
    assert(jarDiff.length === 2, 'different per-site jars must stay distinct');

    const headerVariants = deduplicateSemanticSites([
      { key: 'header-a', type: 1, api: 'https://vod.example/header', searchable: 1, header: { Referer: 'https://a', UA: 'x' } },
      { key: 'header-b', type: 1, api: 'https://vod.example/header', searchable: 1, header: '{"UA":"x","Referer":"https://a"}' },
      { key: 'header-c', type: 1, api: 'https://vod.example/header', searchable: 1, header: { Referer: 'https://b', UA: 'x' } },
    ]);
    assert(headerVariants.length === 2 && headerVariants[1].key === 'header-c',
      'header maps and JSON strings must be stable-serialized and preserve differing headers');

    const timeoutVariants = deduplicateSemanticSites([
      { key: 'timeout-num', type: 1, api: 'https://vod.example/timeout', searchable: 1, timeout: 10 },
      { key: 'timeout-str', type: 1, api: 'https://vod.example/timeout', searchable: 1, timeout: '10' },
      { key: 'timeout-other', type: 1, api: 'https://vod.example/timeout', searchable: 1, timeout: 20 },
    ]);
    assert(timeoutVariants.length === 2 && timeoutVariants[1].key === 'timeout-other',
      'timeout differences must stay distinct while number/string equivalents merge');

    const uaPanDiff = deduplicateSemanticSites([
      { key: 'ua-a', type: 1, api: 'https://vod.example/ua', searchable: 1, ua: 'A' },
      { key: 'ua-b', type: 1, api: 'https://vod.example/ua', searchable: 1, ua: 'B' },
      { key: 'pan-a', type: 1, api: 'https://vod.example/pan', searchable: 1, pan: 'quark' },
      { key: 'pan-b', type: 1, api: 'https://vod.example/pan', searchable: 1, pan: 'aliyun' },
    ]);
    assert(uaPanDiff.length === 4, 'different ua or pan values must stay distinct');

    const flagDiff = deduplicateSemanticSites([
      { key: 'search-1', type: 1, api: 'https://vod.example/searchable', searchable: 1, filterable: 1 },
      { key: 'search-0', type: 1, api: 'https://vod.example/searchable', searchable: 0, filterable: 1 },
      { key: 'filter-0', type: 1, api: 'https://vod.example/searchable', searchable: 1, filterable: 0 },
    ]);
    assert(flagDiff.length === 3, 'different searchable/filterable flags must stay distinct');

    // 排序与截断：保留质量/置顶更靠前的条目，且先语义去重再按 maxSites 截断。
    const rankedDuplicates = [
      { key: 'rank-high', type: 1, api: 'https://rank.example/api', searchable: 1 },
      { key: 'rank-low', type: 1, api: 'https://rank.example/api/?ac=list', searchable: 1 },
      { key: 'rank-other', type: 1, api: 'https://rank.example/other', searchable: 1 },
    ];
    const gradeAll = () => 'excellent';
    const pinKept = selectSiteDistribution(rankedDuplicates, {
      selectionMode: 'simple',
      maxSites: -1,
      pinnedKeys: ['rank-low'],
    }, gradeAll);
    assert(pinKept.length === 2 && pinKept[0].key === 'rank-low',
      'a pinned duplicate must be the retained copy after semantic dedupe');

    const capped = selectSiteDistribution(rankedDuplicates, {
      selectionMode: 'simple',
      maxSites: 2,
    }, gradeAll);
    assert(capped.map((site) => site.key).join(',') === 'rank-high,rank-other',
      'maxSites must truncate after semantic dedupe so duplicates cannot consume slots: ' + capped.map((site) => site.key).join(','));

    const bucketSites = [
      { key: 'bucket-dup-a', type: 0, api: 'https://bucket.example/xml', searchable: 1 },
      { key: 'bucket-dup-b', type: 0, api: 'https://bucket.example/xml/', searchable: 1 },
      { key: 'bucket-xml-next', type: 0, api: 'https://bucket.example/xml-next', searchable: 1 },
    ];
    const bucketed = selectSiteDistribution(bucketSites, {
      selectionMode: 'category',
      bucketLimits: { type: { xml: 2 } },
    }, gradeAll);
    assert(bucketed.map((site) => site.key).join(',') === 'bucket-dup-a,bucket-xml-next',
      'semantic dedupe must run before bucket caps so a duplicate cannot displace the next unique source');
  }

  {
    // ── /refresh 状态映射：skipped→409, running→202, completed→200, 缺失/错误→500 ──
    async function postRefresh(triggerRefresh) {
      const { app } = makeApp({ deps: { triggerRefresh } });
      return app.request('https://box.example/refresh', {
        method: 'POST',
        headers: { Authorization: 'Bearer test-token' },
      });
    }
    const skipped = await postRefresh(async () => ({
      started: false, running: true, completed: false, status: 'skipped', skipped: true, message: 'already running',
    }));
    assert(skipped.status === 409, '/refresh must return 409 when aggregation is already running');
    const running = await postRefresh(async () => ({
      started: true, running: true, completed: false, status: 'running',
    }));
    assert(running.status === 202, '/refresh must return 202 when aggregation has started');
    const completed = await postRefresh(async () => ({
      started: true, running: false, completed: true, status: 'completed',
    }));
    assert(completed.status === 200, '/refresh must return 200 when aggregation completed inline');
    const missing = await postRefresh(async () => undefined);
    assert(missing.status === 500, '/refresh must return 500 when triggerRefresh returns no result');
    const missingBody = await missing.json();
    assert(missingBody.completed !== true && missingBody.success === false,
      '/refresh must not fabricate a completed result when no trigger result exists');
    const failed = await postRefresh(async () => ({
      started: false, running: false, completed: false, status: 'error', message: 'boom',
    }));
    assert(failed.status === 500, '/refresh must return 500 for an explicit error result');
    const thrown = await postRefresh(async () => {
      throw new Error('trigger failed');
    });
    assert(thrown.status === 500, '/refresh must return 500 when the trigger throws');
  }

  {
    // ── JAR 代理：坏缓存拦截、校验头、失败退避与缓存命中 ──
    const originalFetch = global.fetch;
    const originalCaches = globalThis.caches;
    const emptyZip = new Uint8Array(22);
    emptyZip.set([0x50, 0x4b, 0x05, 0x06]);
    const unique = () => crypto.randomBytes(8).toString('hex');

    const cacheStore = new Map();
    const mockCache = {
      async match(request) {
        const hit = cacheStore.get(request.url);
        return hit ? hit.clone() : undefined;
      },
      async put(request, response) {
        cacheStore.set(request.url, response.clone());
      },
      async delete(request) {
        return cacheStore.delete(request.url);
      },
    };
    globalThis.caches = { default: mockCache };
    async function waitFor(check, message, attempts = 80) {
      for (let i = 0; i < attempts; i++) {
        if (await check()) return;
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
      throw new Error(message);
    }
    class OrderTrackingStorage extends MemoryStorage {
      constructor(seed = {}) {
        super(seed);
        this.putKeys = [];
      }
      async put(key, value) {
        this.putKeys.push(key);
        return super.put(key, value);
      }
    }

    const cfBadKey = 'cfbad' + unique();
    const cfGoodKey = 'cfgood' + unique();
    const cfBadUrl = 'https://origin.example/' + cfBadKey + '.jar';
    const cfGoodUrl = 'https://origin.example/' + cfGoodKey + '.jar';
    let cfFetches = 0;
    global.fetch = async (url) => {
      cfFetches++;
      if (String(url) !== cfBadUrl) return new Response(emptyZip, { status: 200 });
      return new Response('not-a-zip', { status: 200 });
    };
    try {
      const cf = makeApp({
        storageSeed: {
          ['jar:' + cfBadKey]: cfBadUrl,
          ['jar:' + cfGoodKey]: cfGoodUrl,
        },
      });
      cacheStore.set(
        'https://box.example/jar/' + cfBadKey,
        new Response('legacy-bad', { status: 200 }),
      );
      const firstBad = await cf.app.request('https://box.example/jar/' + cfBadKey);
      assert(firstBad.status === 502, 'CF bad legacy cache should return 502, got ' + firstBad.status);
      assert(!cacheStore.has('https://box.example/jar/' + cfBadKey), 'CF bad legacy cache should be deleted');
      const firstRetryAfter = Number(firstBad.headers.get('retry-after'));
      assert(firstRetryAfter > 0 && firstRetryAfter <= 60, 'CF JAR failure should expose Retry-After');
      assert(cfFetches === 1, 'CF bad legacy cache should fall through to origin once');

      const secondBad = await cf.app.request('https://box.example/jar/' + cfBadKey);
      assert(secondBad.status === 502, 'CF repeated failed JAR should stay 502');
      assert(cfFetches === 1, 'CF failure backoff must not refetch origin');
      assert(Number(secondBad.headers.get('retry-after')) > 0, 'CF backoff response should keep Retry-After');

      const goodFirst = await cf.app.request('https://box.example/jar/' + cfGoodKey);
      assert(goodFirst.status === 200, 'CF valid JAR should return 200');
      assert(goodFirst.headers.get('x-tvbox-jar-validated') === '1', 'CF valid JAR should carry validation header');
      await waitFor(
        async () => (await cf.storage.get('jar_bin:' + cfGoodKey)) !== null,
        'CF origin JAR should persist its binary into KV',
      );
      const cfReadyAfterOrigin = JSON.parse(await cf.storage.get('jar_ready_index') || '{"keys":[]}');
      assert(cfReadyAfterOrigin.keys.includes(cfGoodKey),
        'CF origin JAR should be marked ready only after binary persistence');
      const goodSecond = await cf.app.request('https://box.example/jar/' + cfGoodKey);
      assert(goodSecond.status === 200 && goodSecond.headers.get('x-tvbox-jar-validated') === '1',
        'CF validated cache hit should keep validation header');
      assert(cfFetches === 2, 'CF validated cache hit must not refetch origin');

      // validated cache hit 也必须补齐 jar_bin 与 ready，而不是只返回缓存。
      const cfCacheFillKey = 'cfcache' + unique();
      cacheStore.set(
        'https://box.example/jar/' + cfCacheFillKey,
        new Response(emptyZip, {
          status: 200,
          headers: {
            'Content-Type': 'application/octet-stream',
            'X-TVBox-Jar-Validated': '1',
          },
        }),
      );
      const cfCacheFill = makeApp({
        storageSeed: { ['jar:' + cfCacheFillKey]: 'https://origin.example/' + cfCacheFillKey + '.jar' },
      });
      const cacheFillResponse = await cfCacheFill.app.request('https://box.example/jar/' + cfCacheFillKey);
      assert(cacheFillResponse.status === 200, 'CF validated cache hit should return 200');
      await waitFor(
        async () => (await cfCacheFill.storage.get('jar_bin:' + cfCacheFillKey)) !== null,
        'CF validated cache hit should backfill jar_bin into KV',
      );
      const cacheFillReady = JSON.parse(await cfCacheFill.storage.get('jar_ready_index') || '{"keys":[]}');
      assert(cacheFillReady.keys.includes(cfCacheFillKey),
        'CF validated cache hit should mark ready after backfilling jar_bin');
      assert(cfFetches === 2, 'CF validated cache hit backfill must not fetch origin');

      // 持久化顺序：jar_bin 必须先于 ready 索引写入。
      const cfOrderKey = 'cforder' + unique();
      const cfOrder = makeApp({
        storageClass: OrderTrackingStorage,
        storageSeed: { ['jar:' + cfOrderKey]: 'https://origin.example/' + cfOrderKey + '.jar' },
      });
      const orderResponse = await cfOrder.app.request('https://box.example/jar/' + cfOrderKey);
      assert(orderResponse.status === 200, 'CF origin JAR for order check should return 200');
      await waitFor(
        async () => {
          const raw = await cfOrder.storage.get('jar_ready_index');
          return raw ? JSON.parse(raw).keys.includes(cfOrderKey) : false;
        },
        'CF origin JAR should eventually be marked ready',
      );
      const binPosition = cfOrder.storage.putKeys.indexOf('jar_bin:' + cfOrderKey);
      const readyPosition = cfOrder.storage.putKeys.indexOf('jar_ready_index');
      assert(binPosition >= 0 && readyPosition >= 0 && binPosition < readyPosition,
        'CF JAR must persist jar_bin before marking ready; puts=' + cfOrder.storage.putKeys.join(','));
    } finally {
      global.fetch = originalFetch;
      if (originalCaches === undefined) delete globalThis.caches;
      else globalThis.caches = originalCaches;
    }

    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tvbox-jar-test-'));
    const originalDataDir = process.env.DATA_DIR;
    process.env.DATA_DIR = dataDir;
    const nodeBadKey = 'nodebad' + unique();
    const nodeGoodKey = 'nodegood' + unique();
    const nodeGoodUrl = 'https://origin.example/' + nodeGoodKey + '.jar';
    let nodeFetches = 0;
    global.fetch = async (url) => {
      nodeFetches++;
      if (String(url) === nodeGoodUrl) return new Response(emptyZip, { status: 200 });
      return new Response('not-a-zip', { status: 200 });
    };
    try {
      const node = makeApp({
        config: { platform: 'node', baseUrlMode: 'request' },
        storageSeed: {
          ['jar:' + nodeBadKey]: 'https://origin.example/' + nodeBadKey + '.jar',
          ['jar:' + nodeGoodKey]: nodeGoodUrl,
        },
      });
      const badFirst = await node.app.request('https://render.example/jar/' + nodeBadKey);
      assert(badFirst.status === 502, 'Node invalid origin JAR should return 502, got ' + badFirst.status);
      assert(!fs.existsSync(path.join(dataDir, 'jars', nodeBadKey + '.jar')),
        'Node invalid origin JAR must not be written to cache');
      assert(nodeFetches === 1, 'Node invalid JAR should fetch origin once');

      const badSecond = await node.app.request('https://render.example/jar/' + nodeBadKey);
      assert(badSecond.status === 502 && Number(badSecond.headers.get('retry-after')) > 0,
        'Node repeated JAR failure should return backoff response');
      assert(nodeFetches === 1, 'Node failure backoff must not refetch origin');

      const goodFirst = await node.app.request('https://render.example/jar/' + nodeGoodKey);
      assert(goodFirst.status === 200 && goodFirst.headers.get('x-tvbox-jar-validated') === '1',
        'Node valid JAR should return 200 with validation header');
      assert(fs.existsSync(path.join(dataDir, 'jars', nodeGoodKey + '.jar')),
        'Node valid JAR should be written to cache');
      const goodSecond = await node.app.request('https://render.example/jar/' + nodeGoodKey);
      assert(goodSecond.status === 200 && nodeFetches === 2, 'Node valid JAR cache hit must not refetch origin');
    } finally {
      global.fetch = originalFetch;
      if (originalDataDir === undefined) delete process.env.DATA_DIR;
      else process.env.DATA_DIR = originalDataDir;
      fs.rmSync(dataDir, { recursive: true, force: true });
    }

    // Node 写盘失败时仍返回已验证字节，但不能标记 ready 污染后续预取。
    const blockedDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tvbox-jar-blocked-'));
    const originalBlockedDataDir = process.env.DATA_DIR;
    process.env.DATA_DIR = blockedDir;
    fs.writeFileSync(path.join(blockedDir, 'jars'), 'not a directory');
    const nodeOrderKey = 'nodewritefail' + unique();
    global.fetch = async () => new Response(emptyZip, { status: 200 });
    try {
      const blocked = makeApp({
        config: { platform: 'node', baseUrlMode: 'request' },
        storageSeed: {
          ['jar:' + nodeOrderKey]: 'https://origin.example/' + nodeOrderKey + '.jar',
        },
      });
      const response = await blocked.app.request('https://render.example/jar/' + nodeOrderKey);
      assert(response.status === 200 && response.headers.get('x-tvbox-jar-validated') === '1',
        'Node should still serve validated bytes when disk cache write fails');
      await new Promise((resolve) => setTimeout(resolve, 20));
      const rawReady = await blocked.storage.get('jar_ready_index');
      const blockedReadyKeys = rawReady ? JSON.parse(rawReady).keys : [];
      assert(!blockedReadyKeys.includes(nodeOrderKey),
        'Node must not mark JAR ready when the disk write failed');
    } finally {
      global.fetch = originalFetch;
      if (originalBlockedDataDir === undefined) delete process.env.DATA_DIR;
      else process.env.DATA_DIR = originalBlockedDataDir;
      fs.rmSync(blockedDir, { recursive: true, force: true });
    }
  }

  console.log('regression: route auth and source distribution checks passed');
})().catch((error) => {
  console.error(error && error.stack ? error.stack : error);
  process.exit(1);
});
