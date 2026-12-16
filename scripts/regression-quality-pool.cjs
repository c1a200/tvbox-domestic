const path = require('path');
const { buildSync } = require('esbuild');

const root = path.resolve(__dirname, '..');
const outDir = path.join(root, '.tmp-regression-build');
const outfile = path.join(outDir, 'quality.cjs');

buildSync({
  entryPoints: [path.join(root, 'src/core/quality.ts')],
  bundle: true,
  platform: 'node',
  target: 'node18',
  format: 'cjs',
  outfile,
});

const {
  getQualityPoolHealth,
  QUALITY_POOL_FRESH_TTL_MS,
  QUALITY_POOL_STALE_TTL_MS,
  qualityPoolKeysFromPool,
  distributableKeysFromPool,
  isHardJarProbeFailure,
  gradeForProbe,
  runQualityGrading,
  loadQualityPool,
  qualityScoreForEntry,
} = require(outfile);

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

const now = Date.parse('2026-10-11T00:00:00.000Z');
const pool = (updatedAt) => ({
  updatedAt,
  entries: [{ key: 'source-a', grade: 'good', result: 'ok', speedMs: 500 }],
});

assert(
  getQualityPoolHealth(pool(new Date(now - QUALITY_POOL_FRESH_TTL_MS).toISOString()), now).state === 'fresh',
  'fresh TTL boundary must remain fresh',
);
assert(
  getQualityPoolHealth(pool(new Date(now - QUALITY_POOL_FRESH_TTL_MS - 1).toISOString()), now).state === 'stale',
  'pool just beyond fresh TTL must become stale',
);
assert(
  getQualityPoolHealth(pool(new Date(now - QUALITY_POOL_STALE_TTL_MS).toISOString()), now).state === 'stale',
  'stale TTL boundary must remain stale',
);
assert(
  getQualityPoolHealth(pool(new Date(now - QUALITY_POOL_STALE_TTL_MS - 1).toISOString()), now).state === 'expired',
  'pool just beyond stale TTL must become expired',
);
assert(
  getQualityPoolHealth(null, now).state === 'unavailable',
  'missing pool must be unavailable',
);
assert(
  getQualityPoolHealth({ updatedAt: 'not-a-date', entries: [{ key: 'source-a' }] }, now).state === 'unavailable',
  'invalid timestamp must be unavailable',
);
assert(
  getQualityPoolHealth({ updatedAt: new Date(now).toISOString(), entries: [] }, now).state === 'unavailable',
  'empty pool must be unavailable',
);

const mixedPool = {
  updatedAt: new Date(now).toISOString(),
  entries: [
    { key: 'excellent', grade: 'excellent', qualityScore: 900 },
    { key: 'untestable', grade: 'untestable', qualityScore: 420 },
    { key: 'transient', grade: 'transient', qualityScore: 120 },
    { key: 'timeout', grade: 'timeout', qualityScore: 80 },
    { key: 'unusable', grade: 'unusable', qualityScore: 0 },
  ],
};
const qualityPoolKeys = [...qualityPoolKeysFromPool(mixedPool)];
assert(qualityPoolKeys.join(',') === 'excellent,untestable,transient,timeout', 'quality pool must include every recoverable fallback grade and exclude unusable');

const distributed = [...distributableKeysFromPool({ entries: [
  { key: 'verified', grade: 'good', qualityScore: 760 },
  { key: 'transient', grade: 'transient', qualityScore: 120 },
  { key: 'timeout', grade: 'timeout', qualityScore: 80 },
  { key: 'client-a', grade: 'untestable', qualityScore: 420 },
  { key: 'client-b', grade: 'untestable', qualityScore: 420 },
  { key: 'dead', grade: 'unusable', qualityScore: 0 },
] }, { includeUntestable: true })];
assert(distributed.join(',') === 'verified,transient,timeout,client-a,client-b', 'default distribution must keep recoverable failures while excluding unusable sources');
assert(gradeForProbe({ key: 'status-404', result: 'error', speedMs: null, httpStatus: 404, failureKind: 'transient', consecutiveFailures: 1 }) === 'unusable', 'HTTP 404 must win over a stale transient failure kind');
assert(gradeForProbe({ key: 'status-410', result: 'error', speedMs: null, httpStatus: 410, consecutiveFailures: 1 }) === 'unusable', 'HTTP 410 is a definitive invalid source');
assert(gradeForProbe({ key: 'status-401', result: 'error', speedMs: null, httpStatus: 401, consecutiveFailures: 1 }) === 'transient', 'HTTP 401 must remain a recoverable failure');
assert(gradeForProbe({ key: 'status-403', result: 'error', speedMs: null, httpStatus: 403, consecutiveFailures: 1 }) === 'transient', 'HTTP 403 must remain a recoverable failure');
assert(gradeForProbe({ key: 'status-500', result: 'error', speedMs: null, httpStatus: 500, failureKind: 'transient', consecutiveFailures: 1 }) === 'transient', 'HTTP 5xx must remain a recoverable failure');
assert(gradeForProbe({ key: 'network-error', result: 'error', speedMs: null, failureKind: 'transient', consecutiveFailures: 1 }) === 'transient', 'network errors must remain recoverable');
assert(gradeForProbe({ key: 'empty-response', result: 'empty', speedMs: null, httpStatus: 200, failureKind: 'transient', consecutiveFailures: 1 }) === 'transient', 'empty responses must remain recoverable');
assert(isHardJarProbeFailure({ key: 'x', siteKey: 'x', result: 'error', speedMs: null, httpStatus: 404 }) === true, 'missing remote JAR must remain unusable');
assert(isHardJarProbeFailure({ key: 'x', siteKey: 'x', result: 'error', speedMs: null, httpStatus: 410 }) === true, 'gone remote JAR must remain unusable');
assert(isHardJarProbeFailure({ key: 'x', siteKey: 'x', result: 'error', speedMs: null, httpStatus: 401 }) === false, 'JAR authentication failures must remain client-verifiable');
assert(isHardJarProbeFailure({ key: 'x', siteKey: 'x', result: 'error', speedMs: null, httpStatus: 403 }) === false, 'JAR forbidden responses must remain client-verifiable');
assert(isHardJarProbeFailure({ key: 'x', siteKey: 'x', result: 'error', speedMs: null, httpStatus: 500 }) === false, 'JAR upstream failures must remain client-verifiable');
assert(isHardJarProbeFailure({ key: 'x', siteKey: 'x', result: 'error', speedMs: null, httpStatus: 200, zipValid: false, md5Verified: false }) === false, 'metadata/placeholder JAR failures must remain untestable');

(async () => {
  const oldUpdatedAt = '2026-10-01T00:00:00.000Z';
  const kv = new Map();
  const store = {
    async get(key) { return kv.has(key) ? kv.get(key) : null; },
    async put(key, value) { kv.set(key, String(value)); },
  };
  const site = { key: 'source-a', name: 'A', type: 0, api: 'https://a.example/api', searchable: 1 };
  kv.set('search_quality_pool', JSON.stringify({
    updatedAt: oldUpdatedAt,
    total: 1,
    entries: [{
      key: 'source-a',
      name: 'A',
      grade: 'good',
      result: 'ok',
      speedMs: 1500,
      consecutiveFailures: 0,
      probedAt: oldUpdatedAt,
      qualityScore: 99999,
    }],
  }));

  // Aggregation calls runQualityGrading with markRun=false on every round.
  // Without a fresh probe it must not extend the pool freshness TTL.
  await runQualityGrading(store, [site], { mode: 'full', probeMap: new Map(), markRun: false });
  const staleKept = JSON.parse(kv.get('search_quality_pool'));
  assert(staleKept.updatedAt === oldUpdatedAt, 'no-evidence aggregation must preserve the previous pool updatedAt');
  assert(staleKept.entries[0].qualityScore === 825, 'stale persisted qualityScore must be recomputed from current signals');

  const beforeProbe = Date.now();
  await runQualityGrading(store, [site], {
    mode: 'full',
    markRun: false,
    probeMap: new Map([['source-a', { key: 'source-a', result: 'ok', speedMs: 400, httpStatus: 200 }]]),
  });
  const refreshed = JSON.parse(kv.get('search_quality_pool'));
  assert(Date.parse(refreshed.updatedAt) >= beforeProbe, 'fresh probe evidence must refresh the pool updatedAt');

  assert(qualityScoreForEntry({ grade: 'unusable', speedMs: 100, consecutiveFailures: 0, qualityScore: 900 }) === 0, 'unusable entries must never keep a positive persisted score');
  assert(qualityScoreForEntry({ grade: 'good', speedMs: 1500, consecutiveFailures: 0, qualityScore: 999 }) === 825, 'ranking must ignore persisted score overrides');

  const legacyKv = new Map([['search_quality_pool', JSON.stringify({
    total: 2,
    entries: [
      { key: 'legacy-bad', name: 'Bad', grade: 'unusable', result: 'error', httpStatus: 410, consecutiveFailures: 1, qualityScore: 950 },
      { key: 'legacy-good', name: 'Good', grade: 'good', result: 'ok', speedMs: 500, consecutiveFailures: 0, qualityScore: 1 },
    ],
  })]]);
  const legacyStore = {
    async get(key) { return legacyKv.has(key) ? legacyKv.get(key) : null; },
    async put() {},
  };
  const legacyPool = await loadQualityPool(legacyStore);
  assert(legacyPool.updatedAt === '', 'missing persisted updatedAt must not be fabricated on read');
  assert(getQualityPoolHealth(legacyPool, Date.now()).state === 'unavailable', 'a pool without a persisted timestamp must be unavailable');
  assert(legacyPool.entries[0].key === 'legacy-good', 'normalized pool must rank fresh evidence above a migrated unusable entry');
  assert(legacyPool.entries.find((entry) => entry.key === 'legacy-bad').qualityScore === 0, 'migrated unusable entries must receive a zero score');

  // Sites without an own JAR inherit the global spider. A non-URL ext must
  // not block that fallback, and the shared JAR must be fetched once per
  // probe round even when several sites depend on it.
  const emptyZip = new Uint8Array(22);
  emptyZip.set([0x50, 0x4b, 0x05, 0x06]);
  const originalFetch = global.fetch;
  try {
    let sharedCalls = [];
    global.fetch = async (url) => {
      sharedCalls.push(String(url));
      return new Response(emptyZip, { status: 200 });
    };
    const sharedStore = {
      async get(key) { return kv.has(key) ? kv.get(key) : null; },
      async put(key, value) { kv.set(key, String(value)); },
    };
    const sharedSites = [
      { key: 'shared-a', name: '共享A', type: 3, api: 'csp_SharedA', ext: '欢视', searchable: 1 },
      { key: 'shared-b', name: '共享B', type: 3, api: 'csp_SharedB', searchable: 1 },
    ];
    await runQualityGrading(sharedStore, sharedSites, {
      mode: 'full',
      probeMap: new Map(),
      markRun: false,
      globalSpider: 'https://jar.example/shared.jar',
    });
    assert(sharedCalls.length === 1 && sharedCalls[0] === 'https://jar.example/shared.jar',
      'sites inheriting one global spider must share a single JAR download per round; got ' + sharedCalls.join(','));
    const sharedPool = JSON.parse(kv.get('search_quality_pool'));
    for (const key of ['shared-a', 'shared-b']) {
      const entry = sharedPool.entries.find((item) => item.key === key);
      assert(entry && entry.jarProbeResult === 'ok' && entry.jarProbedAt,
        'shared global spider probe must attach to ' + key);
    }

    // CF chunk grading reads the already rewritten merged config, where the
    // global spider is a {{BASE_URL}}/jar/<key> proxy path. Resolve it back to
    // the original URL before probing.
    sharedCalls = [];
    kv.set('jar:shared-key', 'https://jar.example/origin.jar');
    await runQualityGrading(sharedStore, [
      { key: 'proxy-a', name: '代理A', type: 3, api: 'csp_ProxyA', searchable: 1 },
      { key: 'proxy-b', name: '代理B', type: 3, api: 'csp_ProxyB', ext: '热播_en0u', searchable: 1 },
    ], {
      mode: 'full',
      probeMap: new Map(),
      markRun: false,
      globalSpider: '{{BASE_URL}}/jar/shared-key',
    });
    assert(sharedCalls.length === 1 && sharedCalls[0] === 'https://jar.example/origin.jar',
      'rewritten global spider proxy must resolve to the original JAR and download once; got ' + sharedCalls.join(','));
    const proxyPool = JSON.parse(kv.get('search_quality_pool'));
    for (const key of ['proxy-a', 'proxy-b']) {
      const entry = proxyPool.entries.find((item) => item.key === key);
      assert(entry && entry.jarProbeResult === 'ok' && entry.jarProbedAt,
        'resolved proxy global spider probe must attach to ' + key);
    }

    // A site-owned JAR can be rewritten to the same proxy path. It must take
    // precedence over the global spider, resolve back to its original URL,
    // and still be fetched only once when shared by multiple sites.
    sharedCalls = [];
    kv.set('jar:own-key', 'https://jar.example/own.jar');
    await runQualityGrading(sharedStore, [
      { key: 'own-a', name: '自有JAR A', type: 3, api: 'csp_OwnA', jar: '{{BASE_URL}}/jar/own-key', searchable: 1 },
      { key: 'own-b', name: '自有JAR B', type: 3, api: 'csp_OwnB', jar: '{{BASE_URL}}/jar/own-key', searchable: 1 },
    ], {
      mode: 'full',
      probeMap: new Map(),
      markRun: false,
      globalSpider: 'https://jar.example/global-must-not-be-used.jar',
    });
    assert(sharedCalls.length === 1 && sharedCalls[0] === 'https://jar.example/own.jar',
      'rewritten site-owned JAR must resolve to its original URL and download once; got ' + sharedCalls.join(','));
    const ownPool = JSON.parse(kv.get('search_quality_pool'));
    for (const key of ['own-a', 'own-b']) {
      const entry = ownPool.entries.find((item) => item.key === key);
      assert(entry && entry.jarProbeResult === 'ok' && entry.jarProbedAt,
        'resolved site-owned JAR probe must attach to ' + key);
    }
  } finally {
    global.fetch = originalFetch;
  }

  console.log('regression: quality pool freshness checks passed');
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
