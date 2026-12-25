const fs = require('fs');
const path = require('path');
const { buildSync } = require('esbuild');

// 写入计数是线上诊断功能；关闭后回归里的 KV 写入预算才只统计真实数据写入。
process.env.KV_WRITE_STATS = 'off';

const root = path.resolve(__dirname, '..');
const outDir = path.join(root, '.tmp-regression-build');
fs.mkdirSync(outDir, { recursive: true });
const outfile = path.join(outDir, 'cf-quality.cjs');
buildSync({ entryPoints: [path.join(root, 'src/cf-entry.ts')], bundle: true,
  platform: 'node', target: 'node18', format: 'cjs', outfile });

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

// 与 src/cf-entry.ts 的 QUALITY_MAX_JAR_BATCHES 保持一致：JAR 分组每个都要
// 下载远程包，单次调用取满 16 个会被平台掐断，因此一片只取固定数量。
const QUALITY_MAX_JAR_BATCHES = 6;
// fixture 里有 6 个普通 API 分组和 14 个 JAR 分组，按“可探测优先”排序后
// 一片实际处理 6 个 API 分组 + 封顶的 JAR 分组。
const FIXTURE_API_GROUPS = 6;
const CHUNK_GROUPS = FIXTURE_API_GROUPS + QUALITY_MAX_JAR_BATCHES;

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
    assert(status.cursor === CHUNK_GROUPS && status.processed === CHUNK_GROUPS,
      'CF tick must restart a legacy cursor before advancing the new ordered chunk');
    assert(scheduled.kv.putCalls <= 4, 'the first quality chunk must keep KV writes bounded');
    assert(pool.entries.filter((entry) => entry.grade === 'excellent').length === 6,
      'CF must probe ordinary APIs before client plugins and recover successful grades');
    assert(calls.filter((url) => url.hostname === 'jar.example').length === QUALITY_MAX_JAR_BATCHES,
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
    assert(JSON.parse(await manual.kv.get('search_quality_status')).cursor === CHUNK_GROUPS
      && calls.length === CHUNK_GROUPS,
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
    await idle.kv.put('live_prepare_inputs', JSON.stringify({
      updatedAt: new Date().toISOString(),
      signature: '',
      sourceCount: 0,
      sources: [],
    }));
    const priorWrites = idle.kv.putCalls;
    global.fetch = async () => { throw new Error('idle tick must not fetch'); };
    const minuteTwo = Math.floor(Date.now() / 3600000) * 3600000 + 120000;
    await idle.worker.scheduled({ scheduledTime: minuteTwo }, idle.env, idle.ctx);
    await Promise.all(idle.tasks);
    assert(idle.tasks.length === 0 && idle.kv.putCalls === priorWrites,
      'idle two-minute ticks must not launch live probes or consume KV writes');

    const noCandidates = fixture();
    const noCandidateSchedule = new Date(Date.now() + 60_000).toISOString();
    await noCandidates.kv.put('search_quality_candidates', JSON.stringify({ updatedAt: new Date().toISOString(), sites: [] }));
    await noCandidates.kv.put('search_quality_status', JSON.stringify({ state: 'done', cursor: 0, total: 0 }));
    await noCandidates.kv.put('search_quality_schedule', JSON.stringify({
      enabled: true,
      timezone: 'Asia/Shanghai',
      times: ['00:00'],
      nextRunAt: noCandidateSchedule,
      nextFullRunAt: noCandidateSchedule,
      repeatDays: 1,
      fullRepeatDays: 7,
      lastRunAt: undefined,
      lastFullRunAt: undefined,
    }));
    await noCandidates.kv.put('live_prepare_inputs', JSON.stringify({
      updatedAt: new Date().toISOString(),
      signature: '',
      sourceCount: 0,
      sources: [],
    }));
    const noCandidateWrites = noCandidates.kv.putCalls;
    global.fetch = async () => { throw new Error('empty quality candidates must not fetch'); };
    const dueEvent = { scheduledTime: Date.now() + 120_000 };
    await noCandidates.worker.scheduled(dueEvent, noCandidates.env, noCandidates.ctx);
    await Promise.all(noCandidates.tasks);
    assert(noCandidates.kv.putCalls === noCandidateWrites,
      'a due quality task with no candidate sites must not consume KV writes');

    const activePrepare = fixture();
    const prepareSources = Array.from({ length: 26 }, (_, index) => ({
      name: 'Prepare ' + index,
      url: 'https://live.example/prepare-' + index + '.txt',
    }));
    const prepareSignature = prepareSources.map((source) => source.url).sort().join('\n');
    const prepareUpdatedAt = new Date().toISOString();
    await activePrepare.kv.put('live_prepare_inputs', JSON.stringify({
      updatedAt: prepareUpdatedAt,
      signature: prepareSignature,
      sourceCount: prepareSources.length,
      sources: prepareSources,
    }));
    await activePrepare.kv.put('live_prepare_state', JSON.stringify({
      cursor: 0,
      sourceSignature: prepareSignature,
      inputUpdatedAt: prepareUpdatedAt,
      updatedAt: '2020-01-01T00:00:01.000Z',
      processed: 0,
      total: prepareSources.length,
      ready: 0,
      failed: 0,
      complete: false,
    }));
    await activePrepare.kv.put('search_quality_status', JSON.stringify({ state: 'done', cursor: 20, total: 20 }));
    await activePrepare.kv.put('search_quality_schedule', JSON.stringify({ enabled: false, timezone: 'Asia/Shanghai' }));
    for (const key of [
      'channel_merged_tree',
      'channel_candidate_urls',
      'channel_runtime_tree',
      'channel_quality_snapshot',
      'channel_speed_map',
      'live_merged_txt',
      'live_runtime_txt',
      'live_output_fingerprint',
      'live_merge_report',
    ]) {
      await activePrepare.kv.put(key, 'old');
    }
    const prepareFetchCalls = [];
    global.fetch = async (input) => {
      const url = new URL(typeof input === 'string' ? input : input.url);
      prepareFetchCalls.push(url);
      if (!url.hostname.endsWith('.example') || !url.pathname.startsWith('/prepare-')) {
        throw new Error('unexpected active prepare request to ' + url.hostname);
      }
      const lines = ['央视频道,#genre#'];
      for (let index = 1; index <= 5; index++) {
        lines.push('CCTV-' + index + ',http://stream-' + index + '.example/live.m3u8');
      }
      return new Response(lines.join('\n'), { status: 200 });
    };
    const northStar = Math.floor(Date.now() / 3600000) * 3600000 + 23 * 3600000 + 17 * 60000;
    await activePrepare.worker.scheduled({ scheduledTime: northStar }, activePrepare.env, activePrepare.ctx);
    await Promise.all(activePrepare.tasks);
    const stateAfterFirst = JSON.parse(await activePrepare.kv.get('live_prepare_state'));
    assert(stateAfterFirst.cursor === 8 && stateAfterFirst.complete === false,
      'the first non-maintenance tick must advance active live preparation');
    const firstPrepareFetches = prepareFetchCalls.length;
    await activePrepare.worker.scheduled({ scheduledTime: northStar + 120_000 }, activePrepare.env, activePrepare.ctx);
    await Promise.all(activePrepare.tasks);
    const stateAfterSecond = JSON.parse(await activePrepare.kv.get('live_prepare_state'));
    assert(stateAfterSecond.cursor === 16 && stateAfterSecond.complete === false,
      'the second non-maintenance tick must advance active live preparation again');
    assert(prepareFetchCalls.length === firstPrepareFetches + 8,
      'each active prepare tick must process the next eight-source batch');
    assert(await activePrepare.kv.get('live_merge_report') === 'old'
      && await activePrepare.kv.get('channel_quality_snapshot') === 'old',
    'active prepare ticks must preserve merge report and quality snapshot bytes');

    // 账号级写入已越过预算线：可选工作（质量分级、直播准备）必须整轮让路，
    // 否则免费 KV 每天 1000 次的额度会被后台循环写穿，put 全部变成 429。
    const exhausted = fixture();
    const exhaustedDay = new Date().toISOString().slice(0, 10);
    await exhausted.kv.put('kv_write_stats', JSON.stringify({ day: exhaustedDay, count: 700, byKey: {} }));
    await exhausted.kv.put('search_quality_schedule', JSON.stringify({
      enabled: true,
      timezone: 'Asia/Shanghai',
      times: ['00:00'],
      nextRunAt: new Date(Date.now() - 60_000).toISOString(),
      nextFullRunAt: new Date(Date.now() - 60_000).toISOString(),
      repeatDays: 1,
      fullRepeatDays: 7,
    }));
    await exhausted.kv.put('live_prepare_state', JSON.stringify({
      cursor: 0,
      sourceSignature: 'stale-signature',
      inputUpdatedAt: new Date().toISOString(),
      updatedAt: '2020-01-01T00:00:01.000Z',
      processed: 0,
      total: 26,
      ready: 0,
      failed: 0,
      complete: false,
    }));
    const exhaustedWrites = exhausted.kv.putCalls;
    let exhaustedFetches = 0;
    global.fetch = async () => {
      exhaustedFetches++;
      throw new Error('a tick over the KV write budget must not run optional work');
    };
    await exhausted.worker.scheduled({ scheduledTime: Date.now() }, exhausted.env, exhausted.ctx);
    await Promise.all(exhausted.tasks);
    assert(exhausted.kv.putCalls === exhaustedWrites && exhaustedFetches === 0,
      'once the account KV write budget is spent, quality and live preparation must both stand down');

    const exhaustedPrepare = fixture();
    await exhaustedPrepare.kv.put('kv_write_stats', JSON.stringify({ day: exhaustedDay, count: 700, byKey: {} }));
    await exhaustedPrepare.kv.put('search_quality_schedule', JSON.stringify({ enabled: false, timezone: 'Asia/Shanghai' }));
    await exhaustedPrepare.kv.put('search_quality_status', JSON.stringify({ state: 'done', cursor: 20, total: 20 }));
    await exhaustedPrepare.kv.put('live_prepare_state', JSON.stringify({
      cursor: 0,
      sourceSignature: 'stale-signature',
      inputUpdatedAt: new Date().toISOString(),
      updatedAt: '2020-01-01T00:00:01.000Z',
      processed: 0,
      total: 26,
      ready: 0,
      failed: 0,
      complete: false,
    }));
    const exhaustedPrepareWrites = exhaustedPrepare.kv.putCalls;
    let exhaustedPrepareFetches = 0;
    global.fetch = async () => {
      exhaustedPrepareFetches++;
      throw new Error('live preparation must not run over the KV write budget');
    };
    await exhaustedPrepare.worker.scheduled({ scheduledTime: Date.now() }, exhaustedPrepare.env, exhaustedPrepare.ctx);
    await Promise.all(exhaustedPrepare.tasks);
    assert(exhaustedPrepare.kv.putCalls === exhaustedPrepareWrites && exhaustedPrepareFetches === 0,
      'live preparation must not download or write while the KV write budget is spent');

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
