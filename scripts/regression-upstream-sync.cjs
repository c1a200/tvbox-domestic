// 上游管理后台全空响应不得清空本实例已配置的源清单。
// 运行：node scripts/regression-upstream-sync.cjs
const fs = require('fs');
const path = require('path');
const { buildSync } = require('esbuild');

const root = path.resolve(__dirname, '..');
const outDir = path.join(root, '.tmp-regression-build');
fs.mkdirSync(outDir, { recursive: true });
const outfile = path.join(outDir, 'upstream-sync.cjs');
buildSync({
  entryPoints: [path.join(root, 'src/core/upstream-sync.ts')],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  outfile,
});
const { syncUpstreamSources } = require(outfile);

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

class MemoryStorage {
  constructor(seed = {}) {
    this.values = new Map(Object.entries(seed));
    this.puts = [];
  }
  async get(key) {
    return this.values.has(key) ? this.values.get(key) : null;
  }
  async put(key, value) {
    this.puts.push(key);
    this.values.set(key, String(value));
  }
}

const KEYS = { manual: 'manual_sources', maccms: 'maccms_sources', live: 'live_sources' };
const BASE = 'http://upstream.test/';

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function mockFetch(routes) {
  const calls = [];
  const impl = async (url, init) => {
    calls.push({ url: String(url), auth: init?.headers?.Authorization });
    const pathname = new URL(url).pathname;
    const route = routes[pathname];
    if (!route) return jsonResponse({ error: 'not found' }, 404);
    return typeof route === 'function' ? route() : route;
  };
  impl.calls = calls;
  return impl;
}

const MANUAL = [{ name: 'a', url: 'http://a.test/tv/', disabled: false }];
const MACCMS = [{ key: 'm', name: 'm', api: 'http://m.test/api.php/provide/vod/', disabled: true }];
const LIVE = [{ key: 'l', name: 'l', url: 'http://l.test/live.txt' }];
const SEED = {
  [KEYS.manual]: JSON.stringify([...MANUAL, { name: 'b', url: 'http://b.test/tv/', disabled: false }]),
  [KEYS.maccms]: JSON.stringify(MACCMS),
  [KEYS.live]: JSON.stringify(LIVE),
};

async function run(name, routes, seed, options = {}) {
  const original = globalThis.fetch;
  const impl = mockFetch(routes);
  globalThis.fetch = impl;
  const storage = new MemoryStorage(seed);
  let result;
  let thrown = null;
  try {
    result = await syncUpstreamSources(storage, {
      baseUrl: options.baseUrl ?? BASE,
      adminToken: options.adminToken ?? 'test-token',
      timeoutMs: 2000,
    });
  } catch (error) {
    thrown = error;
  } finally {
    globalThis.fetch = original;
  }
  return { name, result, thrown, storage, puts: storage.puts, calls: impl.calls };
}

(async () => {
  const failures = [];
  const check = (condition, message) => {
    if (!condition) failures.push(message);
  };

  // 1. 正常的非空远端会覆盖本地并去除尾斜杠。
  {
    const r = await run('normal sync', {
      '/admin/sources': jsonResponse(MANUAL),
      '/admin/maccms': jsonResponse(MACCMS),
      '/admin/lives': jsonResponse(LIVE),
    }, SEED);
    check(r.thrown === null, 'normal sync must not throw');
    check(r.result?.synced === true, 'normal sync must report synced');
    check(r.result?.manualSources === 1 && r.result?.maccmsSources === 1 && r.result?.liveSources === 1,
      'normal sync must report all three counts');
    check(r.result?.retainedLocalSnapshot === undefined, 'normal sync must not claim to retain local data');
    check(r.storage.values.get(KEYS.manual) === JSON.stringify(MANUAL), 'manual list must be replaced by upstream');
    check(r.storage.values.get(KEYS.maccms) === JSON.stringify(MACCMS), 'maccms list must be replaced by upstream');
    check(r.storage.values.get(KEYS.live) === JSON.stringify(LIVE), 'live list must be replaced by upstream');
    check(r.puts.length === 3, 'normal sync writes exactly three keys');
    check(r.calls.length === 3 && r.calls.every((c) => c.url.startsWith('http://upstream.test/admin/')),
      'base URL trailing slash must be normalized');
    check(r.calls.every((c) => c.auth === 'Bearer test-token'), 'admin token must be sent as bearer auth');
  }

  // 2. 三个远端接口全空而本地有数据：保留快照，零写入。
  {
    const r = await run('all-empty upstream with local data', {
      '/admin/sources': jsonResponse([]),
      '/admin/maccms': jsonResponse([]),
      '/admin/lives': jsonResponse([]),
    }, SEED);
    check(r.thrown === null, 'empty upstream must not throw');
    check(r.result?.synced === false, 'empty upstream must not report synced');
    check(r.result?.retainedLocalSnapshot === true, 'empty upstream must report retained local snapshot');
    check(r.result?.manualSources === 2 && r.result?.maccmsSources === 1 && r.result?.liveSources === 1,
      'retained counts must reflect the local snapshot');
    check(r.puts.length === 0, 'empty upstream with local data must perform zero writes');
    for (const key of Object.values(KEYS)) {
      check(r.storage.values.get(key) === SEED[key], `${key} must remain untouched`);
    }
  }

  // 3. 同一场景下重复执行也必须保持稳定，不能第一次保护后第二次清空。
  {
    const original = globalThis.fetch;
    globalThis.fetch = mockFetch({
      '/admin/sources': jsonResponse([]),
      '/admin/maccms': jsonResponse([]),
      '/admin/lives': jsonResponse([]),
    });
    const storage = new MemoryStorage(SEED);
    try {
      await syncUpstreamSources(storage, { baseUrl: BASE, adminToken: 't', timeoutMs: 2000 });
      await syncUpstreamSources(storage, { baseUrl: BASE, adminToken: 't', timeoutMs: 2000 });
    } finally {
      globalThis.fetch = original;
    }
    check(storage.puts.length === 0, 'repeated empty upstream must stay write-free');
    for (const key of Object.values(KEYS)) {
      check(storage.values.get(key) === SEED[key], `${key} must survive repeated empty upstream`);
    }
  }

  // 4. 本地本来就没有源时，允许远端空列表（显式清空 / 新实例保持为空）。
  {
    const r = await run('all-empty upstream with empty local', {
      '/admin/sources': jsonResponse([]),
      '/admin/maccms': jsonResponse([]),
      '/admin/lives': jsonResponse([]),
    }, {});
    check(r.result?.synced === true, 'empty upstream with empty local storage should still sync');
    check(r.result?.retainedLocalSnapshot === undefined, 'empty local must not be reported as retained');
    check(r.puts.length === 3, 'empty upstream with empty local writes all three keys');
  }

  // 5. 本地只有一类源（例如仅 MacCMS）时同样受保护。
  {
    const r = await run('all-empty upstream with only maccms local', {
      '/admin/sources': jsonResponse([]),
      '/admin/maccms': jsonResponse([]),
      '/admin/lives': jsonResponse([]),
    }, { [KEYS.maccms]: JSON.stringify(MACCMS) });
    check(r.result?.retainedLocalSnapshot === true, 'partial local snapshot must still be protected');
    check(r.puts.length === 0, 'partial local snapshot must not be overwritten');
    check(r.storage.values.get(KEYS.maccms) === JSON.stringify(MACCMS), 'maccms list must remain');
  }

  // 6. 本地值是损坏 JSON 时视为空；全空远端不应让损坏值阻止写入。
  {
    const r = await run('all-empty upstream with corrupt local value', {
      '/admin/sources': jsonResponse([]),
      '/admin/maccms': jsonResponse([]),
      '/admin/lives': jsonResponse([]),
    }, { [KEYS.manual]: '{oops' });
    check(r.result?.synced === true, 'corrupt local value is not a snapshot to retain');
    check(r.storage.values.get(KEYS.manual) === '[]', 'corrupt local value may be repaired to an empty list');
  }

  // 7. 只有部分远端接口为空：这是显式删除某一类源，必须正常同步。
  {
    const r = await run('one empty remote list', {
      '/admin/sources': jsonResponse(MANUAL),
      '/admin/maccms': jsonResponse([]),
      '/admin/lives': jsonResponse(LIVE),
    }, SEED);
    check(r.result?.synced === true, 'a single intentionally empty remote list must still sync');
    check(r.storage.values.get(KEYS.maccms) === '[]', 'explicitly emptied remote list must be mirrored');
    check(r.storage.values.get(KEYS.manual) === JSON.stringify(MANUAL), 'non-empty remote lists still sync');
    check(r.puts.length === 3, 'partial-empty sync writes all three keys');
  }

  // 8. 任一接口失败：零写入并保留错误。
  for (const [name, routes] of [
    ['http 500', {
      '/admin/sources': jsonResponse({ error: 'boom' }, 500),
      '/admin/maccms': jsonResponse([]),
      '/admin/lives': jsonResponse([]),
    }],
    ['non-array payload', {
      '/admin/sources': jsonResponse([]),
      '/admin/maccms': jsonResponse({ items: [] }),
      '/admin/lives': jsonResponse([]),
    }],
    ['network failure', {
      '/admin/sources': () => { throw new Error('socket hang up'); },
      '/admin/maccms': jsonResponse([]),
      '/admin/lives': jsonResponse([]),
    }],
  ]) {
    const r = await run(name, routes, SEED);
    check(r.thrown === null, `${name} must be reported, not thrown`);
    check(r.result?.synced === false, `${name} must not report synced`);
    check(r.result?.retainedLocalSnapshot === undefined, `${name} is a failure, not an empty-retain result`);
    check(typeof r.result?.error === 'string' && r.result.error.length > 0, `${name} must include an error`);
    check(r.puts.length === 0, `${name} must perform zero writes`);
    for (const key of Object.values(KEYS)) {
      check(r.storage.values.get(key) === SEED[key], `${name} must not modify ${key}`);
    }
  }

  // 9. 未配置地址或令牌：不发起请求。
  {
    const r = await run('missing token', {
      '/admin/sources': jsonResponse([]),
    }, SEED, { adminToken: '' });
    check(r.result?.attempted === true && r.result?.synced === false, 'missing token must not sync');
    check(r.calls.length === 0 && r.puts.length === 0, 'missing token must not call fetch or write');
  }
  {
    const r = await run('missing url', {
      '/admin/sources': jsonResponse([]),
    }, SEED, { baseUrl: '  ' });
    check(r.result?.attempted === false && r.result?.synced === false, 'missing url must not attempt');
    check(r.calls.length === 0 && r.puts.length === 0, 'missing url must not call fetch or write');
  }

  if (failures.length > 0) {
    console.error('upstream-sync regression FAILED:');
    for (const failure of failures) console.error(' - ' + failure);
    process.exit(1);
  }
  console.log('upstream-sync regression passed: 9 scenarios, empty upstream never wipes local sources');
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
