const fs = require('fs');
const path = require('path');
const { buildSync } = require('esbuild');

const root = path.resolve(__dirname, '..');
const outDir = path.join(root, '.tmp-regression-build');
fs.mkdirSync(outDir, { recursive: true });

const jarProxyOutfile = path.join(outDir, 'jar-proxy.cjs');
const hybridOutfile = path.join(outDir, 'hybrid-storage.cjs');

buildSync({
  entryPoints: [path.join(root, 'src/core/jar-proxy.ts')],
  bundle: true,
  platform: 'node',
  target: 'node18',
  format: 'cjs',
  outfile: jarProxyOutfile,
});

buildSync({
  entryPoints: [path.join(root, 'src/storage/hybrid.ts')],
  bundle: true,
  platform: 'node',
  target: 'node18',
  format: 'cjs',
  outfile: hybridOutfile,
});

const {
  KV_JAR_URL_INDEX,
  lookupJarUrl,
  normalizeJarRequestKey,
  prefetchJarBinaries,
  rewriteJarUrls,
} = require(jarProxyOutfile);
const { shouldSyncToRemote } = require(hybridOutfile);

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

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

(async () => {
  const firstKey = 'a30db0a4b2c6ae49';
  const secondKey = 'ede7084c9e781452';
  const firstUrl = 'https://origin.example/first.jar';
  const secondUrl = 'https://origin.example/second.jar';
  const store = new MemoryStorage({
    [KV_JAR_URL_INDEX]: JSON.stringify({
      version: 'jar-url-index-v1',
      updatedAt: '2026-12-16T00:00:00.000Z',
      mappings: { [firstKey]: firstUrl },
    }),
  });
  store.localWriteBackfill = true;

  const rewritten = await rewriteJarUrls({
    spider: secondUrl + ';md5;' + secondKey,
    sites: [
      { key: 'jar-a', name: 'A', type: 3, api: 'csp_A', jar: firstUrl + ';md5;' + firstKey },
      { key: 'jar-b', name: 'B', type: 3, api: 'csp_B', jar: secondUrl + ';md5;' + secondKey },
    ],
  }, 'https://box.example', store);

  assert(
    rewritten.spider === secondUrl + ';md5;' + secondKey,
    'rewriteJarUrls must not proxy a global spider when every type=3 site has its own JAR',
  );
  assert(
    rewritten.sites[1].jar === `https://box.example/jar/${secondKey}.jar;md5;${secondKey}`,
    'rewriteJarUrls must emit .jar proxy paths and preserve per-site md5 metadata',
  );

  const indexAfterRewrite = JSON.parse(await store.get(KV_JAR_URL_INDEX));
  assert(indexAfterRewrite.mappings[firstKey] === firstUrl,
    'existing JAR index mapping must not be overwritten');
  assert(indexAfterRewrite.mappings[secondKey] === secondUrl,
    'rewriteJarUrls must add new mappings to the durable JAR URL index');
  assert(await store.get('jar:' + secondKey) === secondUrl,
    'rewriteJarUrls must still write each direct local JAR mapping');

  const inheritedStorage = new MemoryStorage();
  const inherited = await rewriteJarUrls({
    spider: secondUrl + ';md5;' + secondKey,
    sites: [{ key: 'jar-inherited', name: 'Inherited', type: 3, api: 'csp_Inherited' }],
  }, 'https://box.example', inheritedStorage);
  assert(
    inherited.spider === `https://box.example/jar/${secondKey}.jar;md5;${secondKey}`,
    'rewriteJarUrls must proxy the global spider when a type=3 site inherits it',
  );

  await store.put('jar:' + secondKey, '');
  store.data.delete('jar:' + secondKey);
  const restored = await lookupJarUrl(secondKey, store);
  assert(restored === secondUrl,
    'lookupJarUrl must recover a missing direct mapping from jar_url_index');
  assert(await store.get('jar:' + secondKey) === secondUrl,
    'lookupJarUrl must backfill the recovered local mapping');

  const remoteLike = new MemoryStorage({
    [KV_JAR_URL_INDEX]: JSON.stringify({
      version: 'jar-url-index-v1',
      updatedAt: '2026-12-16T00:00:00.000Z',
      mappings: { [secondKey]: secondUrl },
    }),
  });
  assert(await lookupJarUrl(secondKey, remoteLike) === secondUrl,
    'lookupJarUrl must still resolve from the durable index without local backfill');
  assert(await remoteLike.get('jar:' + secondKey) === null,
    'remote KV storage must not backfill per-JAR mappings and clear response caches');

  assert(shouldSyncToRemote(KV_JAR_URL_INDEX) === true,
    'jar_url_index must sync to the durable remote KV');
  assert(shouldSyncToRemote('jar:' + secondKey) === false,
    'individual jar:<key> mappings must remain local-only');
  assert(shouldSyncToRemote('jar_bin:' + secondKey) === false,
    'JAR binary cache entries must remain local-only');

  assert(normalizeJarRequestKey('abc.jar') === 'abc',
    'normalizeJarRequestKey must strip a .jar suffix');
  assert(normalizeJarRequestKey('ABC.JAR;md5;1234') === 'ABC',
    'normalizeJarRequestKey must strip an uppercase .jar suffix and md5 metadata');
  assert(normalizeJarRequestKey('abc;pk;1') === 'abc',
    'normalizeJarRequestKey must strip pk metadata');
  assert(normalizeJarRequestKey('  abc.jar;MD5;ff  ') === 'abc',
    'normalizeJarRequestKey must tolerate whitespace and uppercase metadata markers');

  const prefetchStore = new MemoryStorage({
    jar_ready_index: JSON.stringify({
      version: 'ready-v1',
      updatedAt: '2026-12-17T00:00:00.000Z',
      keys: ['ready-key'],
    }),
  });
  const fetchedUrls = [];
  const emptyZip = new Uint8Array(22);
  emptyZip.set([0x50, 0x4b, 0x05, 0x06]);
  const originalFetch = global.fetch;
  global.fetch = async (url) => {
    fetchedUrls.push(String(url));
    return new Response(emptyZip, { status: 200 });
  };
  try {
    await prefetchJarBinaries(prefetchStore, [
      { key: 'ready-key', url: 'https://origin.example/ready.jar' },
      { key: 'pending-1', url: 'https://origin.example/one.jar' },
      { key: 'pending-2', url: 'https://origin.example/two.jar' },
      { key: 'pending-3', url: 'https://origin.example/three.jar' },
    ], {
      maxEntries: 2,
      concurrency: 1,
    });
  } finally {
    global.fetch = originalFetch;
  }
  assert(fetchedUrls.join(',') === 'https://origin.example/one.jar,https://origin.example/two.jar',
    'prefetchJarBinaries must skip ready entries and limit only unresolved entries; got ' + fetchedUrls.join(','));
  assert(await prefetchStore.get('jar_bin:pending-1') !== null
    && await prefetchStore.get('jar_bin:pending-2') !== null,
    'prefetchJarBinaries must persist the bounded pending JAR binaries');
  assert(await prefetchStore.get('jar_bin:pending-3') === null,
    'prefetchJarBinaries must not fetch unresolved entries beyond maxEntries');

  const rejectedStore = new MemoryStorage();
  global.fetch = async (url) => {
    if (String(url).includes('not-a-zip')) {
      return new Response(new Uint8Array([1, 2, 3]), { status: 200 });
    }
    return new Response(emptyZip, { status: 200 });
  };
  try {
    await prefetchJarBinaries(rejectedStore, [
      { key: 'bad-zip', url: 'https://origin.example/not-a-zip.jar' },
      { key: 'ffffffffffffffffffffffffffffffff', url: 'https://origin.example/mismatch.jar' },
    ], { concurrency: 1 });
  } finally {
    global.fetch = originalFetch;
  }
  assert(await rejectedStore.get('jar_bin:bad-zip') === null,
    'prefetchJarBinaries must reject non-ZIP payloads');
  assert(await rejectedStore.get('jar_bin:ffffffffffffffffffffffffffffffff') === null,
    'prefetchJarBinaries must reject JARs whose MD5 key does not match the bytes');
  const rejectedReady = JSON.parse(await rejectedStore.get('jar_ready_index') || '{"keys":[]}');
  assert(!rejectedReady.keys.includes('bad-zip')
    && !rejectedReady.keys.includes('ffffffffffffffffffffffffffffffff'),
    'rejected JAR payloads must never enter the ready index');

  console.log('regression: JAR proxy recovery checks passed');
})().catch((error) => {
  console.error(error && error.stack ? error.stack : error);
  process.exit(1);
});
