const fs = require('fs');
const path = require('path');
const { buildSync } = require('esbuild');

const root = path.resolve(__dirname, '..');
const outDir = path.join(root, '.tmp-regression-build');
fs.mkdirSync(outDir, { recursive: true });
const outfile = path.join(outDir, 'cf-quality.cjs');
buildSync({ entryPoints: [path.join(root, 'src/cf-entry.ts')], bundle: true,
  platform: 'node', target: 'node18', format: 'cjs', outfile });

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

class MemoryKV {
  constructor(seed) { this.data = new Map(Object.entries(seed)); this.putCalls = 0; }
  async get(key) { return this.data.get(key) ?? null; }
  async put(key, value) { this.putCalls++; this.data.set(key, value); }
}

function fixture(legacyCursor = 0) {
  const plugins = Array.from({ length: 14 }, (_, index) => ({ key: 'plugin-' + index,
    name: 'Plugin ' + index, type: 3, api: 'csp_Test', searchable: 1,
    jar: 'https://jar.example/' + index + '.jar' }));
  const apis = Array.from({ length: 6 }, (_, index) => ({ key: 'api-' + index,
    name: 'API ' + index, type: 1, api: 'https://api.example/' + index, searchable: 1 }));
  const sites = [...plugins, ...apis];
  const entries = sites.map((site) => ({ key: site.key, name: site.name,
    grade: site.type === 3 ? 'untestable' : 'transient', result: 'not_probed',
    speedMs: null, consecutiveFailures: 0,
    ...(site.key === 'plugin-13' ? { jarProbeResult: 'ok', jarProbedAt: new Date().toISOString(),
      jarSpeedMs: 123, jarHttpStatus: 200, jarZipValid: true } : {}) }));
  const kv = new MemoryKV({
    search_quality_candidates: JSON.stringify({ sites }),
    search_quality_pool: JSON.stringify({ updatedAt: new Date().toISOString(), entries }),
    search_quality_status: JSON.stringify({ state: 'running', mode: 'full', cursor: legacyCursor, batchSize: 40,
      processed: 0, total: sites.length, startedAt: new Date().toISOString() }),
    merged_config: JSON.stringify({ sites, lives: [] }),
    last_update: new Date().toISOString(), cron_interval: '1440', cron_time: '00:00',
    live_prepare_inputs: JSON.stringify({ updatedAt: new Date().toISOString(), signature: 'pending',
      sourceCount: 1, sources: [{ name: 'Pending live', url: 'https://live.example/list.txt' }] }),
  });
  delete require.cache[require.resolve(outfile)];
  const worker = require(outfile).default;
  const tasks = [];
  const ctx = { waitUntil(promise) { tasks.push(promise); } };
  return { worker, kv, ctx, tasks, env: { TVBOX_KV: kv, ADMIN_TOKEN: 'test-token' } };
}

(async () => {
  const originalFetch = global.fetch;
  try {
    const calls = [];
    const emptyZip = new Uint8Array(22);
    emptyZip.set([0x50, 0x4b, 0x05, 0x06]);
    global.fetch = async (input) => {
      const url = new URL(typeof input === 'string' ? input : input.url);
      calls.push(url);
      if (url.hostname === 'api.example') return new Response('{"list":[{"vod_id":1}]}');
      if (url.hostname === 'jar.example') return new Response(emptyZip);
      throw new Error('unexpected network request to ' + url.hostname);
    };

    const scheduled = fixture(8);
    await scheduled.worker.scheduled({}, scheduled.env, scheduled.ctx);
    await Promise.all(scheduled.tasks);
    const status = JSON.parse(await scheduled.kv.get('search_quality_status'));
    const pool = JSON.parse(await scheduled.kv.get('search_quality_pool'));
    assert(status.cursor === 8 && status.processed === 8,
      'CF tick must restart a legacy cursor before advancing the new ordered chunk');
    assert(scheduled.kv.putCalls <= 4, 'the first quality chunk must keep KV writes bounded');
    assert(pool.entries.filter((entry) => entry.grade === 'excellent').length === 6,
      'CF must probe ordinary APIs before client plugins and recover successful grades');
    assert(calls.filter((url) => url.hostname === 'jar.example').length === 2,
      'a quality chunk must not download JARs belonging to the rest of the pool');
    assert(calls.every((url) => url.hostname !== 'live.example'),
      'pending live preparation must not consume the quality invocation budget');
    const untouched = pool.entries.find((entry) => entry.key === 'plugin-13');
    assert(untouched.jarProbeResult === 'ok' && untouched.jarSpeedMs === 123,
      'partial grading must preserve JAR evidence outside the current chunk');

    calls.length = 0;
    const manual = fixture();
    const request = () => new Request('https://worker.example/admin/quality/run?mode=full', {
      method: 'POST', headers: { Authorization: 'Bearer test-token' },
    });
    const responses = await Promise.all([
      manual.worker.fetch(request(), manual.env, manual.ctx),
      manual.worker.fetch(request(), manual.env, manual.ctx),
    ]);
    const bodies = await Promise.all(responses.map((response) => response.json()));
    assert(bodies.every((body) => body.success && body.resumed && !body.alreadyRunning),
      'manual CF requests must resume a pending run rather than refuse to advance it');
    await Promise.all(manual.tasks);
    assert(JSON.parse(await manual.kv.get('search_quality_status')).cursor === 8 && calls.length === 8,
      'concurrent manual requests must share one active quality chunk');

    const limited = fixture();
    const priorPool = JSON.parse(await limited.kv.get('search_quality_pool'));
    priorPool.entries = priorPool.entries.map((entry) => entry.key.startsWith('api-')
      ? { ...entry, grade: 'good', result: 'ok', speedMs: 1500 } : entry);
    await limited.kv.put('search_quality_pool', JSON.stringify(priorPool));
    global.fetch = async () => { throw new Error('Too many subrequests.'); };
    await limited.worker.scheduled({}, limited.env, limited.ctx);
    await Promise.all(limited.tasks);
    const retained = JSON.parse(await limited.kv.get('search_quality_pool'));
    assert(retained.entries.filter((entry) => entry.key.startsWith('api-'))
      .every((entry) => entry.grade === 'good' && entry.consecutiveFailures === 0),
    'Worker request limits must not turn healthy sources into source failures');

    const invalidBody = fixture();
    global.fetch = async (input) => {
      const url = new URL(typeof input === 'string' ? input : input.url);
      if (url.hostname === 'jar.example') return new Response(emptyZip);
      if (url.pathname === '/0') return new Response('Forbidden', { status: 200 });
      return new Response('{"list":[{"vod_id":1}]}');
    };
    await invalidBody.worker.scheduled({}, invalidBody.env, invalidBody.ctx);
    await Promise.all(invalidBody.tasks);
    const validated = JSON.parse(await invalidBody.kv.get('search_quality_pool'));
    assert(validated.entries.filter((entry) => entry.grade === 'excellent').length === 5
      && validated.entries.find((entry) => entry.key === 'api-0').grade === 'transient',
    'HTTP 200 error text must not be graded as an excellent film API');

    const idle = fixture();
    await idle.kv.put('search_quality_status', JSON.stringify({ state: 'done', cursor: 20, total: 20 }));
    await idle.kv.put('search_quality_schedule', JSON.stringify({ enabled: false, timezone: 'Asia/Shanghai' }));
    const priorWrites = idle.kv.putCalls;
    global.fetch = async () => { throw new Error('idle tick must not fetch'); };
    const minuteTwo = Math.floor(Date.now() / 3600000) * 3600000 + 120000;
    await idle.worker.scheduled({ scheduledTime: minuteTwo }, idle.env, idle.ctx);
    await Promise.all(idle.tasks);
    assert(idle.tasks.length === 0 && idle.kv.putCalls === priorWrites,
      'idle two-minute ticks must not launch live probes or consume KV writes');

    const shared = fixture();
    const commonSites = Array.from({ length: 400 }, (_, index) => ({
      key: 'shared-' + index, name: 'Shared ' + index, type: 3, api: 'csp_Test', searchable: 1,
      jar: 'https://jar.example/shared.jar',
    }));
    commonSites.push({ key: 'ordinary', name: 'Ordinary', type: 1,
      api: 'https://api.example/ordinary', searchable: 1 });
    await shared.kv.put('search_quality_candidates', JSON.stringify({ sites: commonSites }));
    await shared.kv.put('search_quality_pool', JSON.stringify({ updatedAt: new Date().toISOString(),
      entries: commonSites.map((site) => ({ key: site.key, name: site.name,
        grade: site.type === 3 ? 'untestable' : 'transient', result: 'not_probed',
        speedMs: null, consecutiveFailures: 0 })) }));
    const initialWrites = shared.kv.putCalls;
    let sharedFetches = 0;
    global.fetch = async (input) => {
      const url = new URL(typeof input === 'string' ? input : input.url);
      sharedFetches++;
      return new Response(url.hostname === 'jar.example' ? emptyZip : '{"list":[{"vod_id":1}]}');
    };
    await shared.worker.scheduled({}, shared.env, shared.ctx);
    await Promise.all(shared.tasks);
    const sharedStatus = JSON.parse(await shared.kv.get('search_quality_status'));
    const sharedPool = JSON.parse(await shared.kv.get('search_quality_pool'));
    assert(sharedStatus.state === 'done' && sharedStatus.total === 2 && sharedStatus.cursor === 2,
      'hundreds of shared-JAR sources must complete in one resource batch');
    assert(sharedFetches === 2 && sharedPool.entries.filter((entry) => entry.jarProbeResult === 'ok').length === 400,
      'one shared JAR download must update every dependent source');
    assert(shared.kv.putCalls - initialWrites <= 4,
      'a shared-JAR full round must use at most four KV writes and keep the unchanged candidate snapshot');
  } finally {
    global.fetch = originalFetch;
  }
  console.log('regression: CF quality chunk recovery checks passed');
})().catch((error) => { console.error(error); process.exitCode = 1; });
