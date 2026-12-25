// 校验 KV 写入台账：配额守卫必须看到“账号级”用量，而不是当前 isolate 的局部计数。
// 这是此前面板已用九成、项目内仍显示个位数的根因。
const fs = require('fs');
const path = require('path');
const { buildSync } = require('esbuild');

const root = path.resolve(__dirname, '..');
const outDir = path.join(root, '.tmp-regression-build');
fs.mkdirSync(outDir, { recursive: true });
const outfile = path.join(outDir, 'kv-write-budget.cjs');

buildSync({
  entryPoints: [path.join(root, 'src/storage/kv.ts')],
  bundle: true,
  platform: 'node',
  target: 'node18',
  format: 'cjs',
  outfile,
});

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

/** 每次 require 都拿到一份独立的模块实例，用来模拟不同 isolate。 */
function loadIsolate() {
  delete require.cache[outfile];
  return require(outfile);
}

class CountingKV {
  constructor() {
    this.store = new Map();
    this.puts = [];
    this.gets = [];
  }

  async get(key) {
    this.gets.push(key);
    return this.store.has(key) ? this.store.get(key) : null;
  }

  async put(key, value) {
    const text = String(value);
    this.puts.push([key, text]);
    this.store.set(key, text);
  }
}

async function fill(storage, prefix, count, startAt = 0) {
  for (let i = 0; i < count; i++) {
    await storage.put(prefix + (startAt + i), 'v' + (startAt + i));
  }
}

(async () => {
  {
    // 1) 单个 isolate 写入 100 次时把账号级计数落盘一次，明细按 key 合并。
    const kv = new CountingKV();
    const isolateA = loadIsolate();
    await fill(new isolateA.KVStorage(kv), 'k', 100);
    const statsPuts = kv.puts.filter(([key]) => key === 'kv_write_stats');
    assert(statsPuts.length === 1, 'crossing 100 writes must flush the account counter exactly once, got ' + statsPuts.length);
    const stored = JSON.parse(statsPuts[0][1]);
    assert(stored.count === 100, 'flushed count must equal the writes issued, got ' + stored.count);
    assert(stored.byKey && stored.byKey.k0 === 1, 'flushed stats must carry per-key detail');
    assert(stored.top.length === 10, 'flushed stats must expose the top write hotspots');
  }

  {
    // 2) 冷启动的 isolate 必须读到账号级用量，而不是从 0 重新开始。
    const kv = new CountingKV();
    const isolateA = loadIsolate();
    await fill(new isolateA.KVStorage(kv), 'k', 100);
    const isolateB = loadIsolate();
    const status = await isolateB.kvWriteBudgetStatus(kv);
    assert(status.used === 100, 'a cold isolate must inherit the persisted account usage, got ' + status.used);
    assert(status.remaining === status.budget - 100, 'remaining budget must be derived from account usage');
  }

  {
    // 3) 配额逼近上限时只推迟可丢弃的键，关键写入照常落盘。
    const kv = new CountingKV();
    const isolateA = loadIsolate();
    await fill(new isolateA.KVStorage(kv), 'k', 100);

    process.env.KV_WRITE_DAILY_BUDGET = '110';
    try {
      const isolateB = loadIsolate();
      const storage = new isolateB.KVStorage(kv);
      await fill(storage, 'm', 20);
      const before = kv.puts.length;
      await storage.put('search_quota_report', 'diagnostic');
      assert(kv.puts.length === before, 'deferrable diagnostic keys must be dropped once the budget is spent');
      assert(storage.getDiagnostics().kvPutDeferredByBudget >= 1, 'deferred writes must be reported in diagnostics');
      await storage.put('live_sources', 'critical');
      assert(kv.store.get('live_sources') === 'critical', 'critical keys must still be written while over budget');
      await storage.putForced('search_quota_report', 'forced');
      assert(kv.store.get('search_quota_report') === 'forced', 'putForced must bypass the budget guard');
    } finally {
      delete process.env.KV_WRITE_DAILY_BUDGET;
    }
  }

  {
    // 4) 越过硬上限后，非关键键也必须让路，关键产物照常落盘。
    const kv = new CountingKV();
    const isolateA = loadIsolate();
    await fill(new isolateA.KVStorage(kv), 'k', 100);

    process.env.KV_WRITE_DAILY_BUDGET = '110';
    try {
      const isolateB = loadIsolate();
      const storage = new isolateB.KVStorage(kv);
      await fill(storage, 'm', 20);
      await storage.put('live_proxy_manifest', 'manifest');
      assert(kv.store.has('live_proxy_manifest') === false, 'non-critical keys must stop at the hard limit');
      await storage.put('merged_config', 'config');
      assert(kv.store.get('merged_config') === 'config', 'critical outputs must survive a spent budget');
    } finally {
      delete process.env.KV_WRITE_DAILY_BUDGET;
    }
  }

  {
    // 5) 同一天内计数只增不减：重复落盘不能把账号用量算回去。
    const kv = new CountingKV();
    const isolateA = loadIsolate();
    const storage = new isolateA.KVStorage(kv);
    await fill(storage, 'k', 100);
    // 第二轮改写同一批键（值不同），验证明细是在累加而不是被覆盖。
    for (let i = 0; i < 100; i++) await storage.put('k' + i, 'u' + i);
    const counts = kv.puts
      .filter(([key]) => key === 'kv_write_stats')
      .map(([, value]) => JSON.parse(value).count);
    assert(counts.length === 2, 'two 100-write boundaries must produce two flushes, got ' + counts.length);
    assert(counts[0] === 100 && counts[1] === 200, 'flushed counts must increase monotonically, got ' + counts.join(','));
    const merged = JSON.parse(kv.store.get('kv_write_stats'));
    assert(merged.byKey.k0 === 2, 'per-key detail must accumulate across flushes, got ' + merged.byKey.k0);
  }

  console.log('kv write budget regression passed');
})().catch((error) => {
  console.error(error && error.stack ? error.stack : error);
  process.exit(1);
});
