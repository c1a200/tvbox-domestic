const fs = require('fs');
const path = require('path');
const { buildSync } = require('esbuild');
const root = path.resolve(__dirname, '..');
const outDir = path.join(root, '.tmp-regression-build');
fs.mkdirSync(outDir, { recursive: true });
function bundle(entry, name) {
  const outfile = path.join(outDir, name + '.cjs');
  buildSync({ entryPoints: [path.join(root, entry)], bundle: true,
    platform: 'node', format: 'cjs', outfile });
  return require(outfile);
}
const { HybridStorage } = bundle('src/storage/hybrid.ts', 'live-block-hybrid');
const { saveLiveDistribution, loadLiveDistribution } = bundle('src/core/live-distribution-store.ts', 'live-block-store');
function assert(condition, message) { if (!condition) throw new Error(message); }
class MemoryStorage {
  constructor() { this.values = new Map(); this.fail = false; }
  async get(key) { return this.values.get(key) ?? null; }
  async put(key, value) {
    if (this.fail) throw new Error('remote temporarily unavailable');
    this.values.set(key, value);
  }
}
(async () => {
  const local = new MemoryStorage();
  const remote = new MemoryStorage();
  const storage = new HybridStorage(local, remote);
  assert((await storage.getDiagnostics()).derivedSyncIntervalMs === 24 * 60 * 60 * 1000,
    'derived synchronization must default to 24 hours');
  assert((await new HybridStorage(new MemoryStorage(), new MemoryStorage(),
    { derivedSyncIntervalHours: 6 }).getDiagnostics()).derivedSyncIntervalMs === 6 * 60 * 60 * 1000,
  'an explicitly configured six-hour interval must remain available');
  assert((await new HybridStorage(new MemoryStorage(), new MemoryStorage(),
    { derivedSyncIntervalHours: 37 }).getDiagnostics()).derivedSyncIntervalMs === 37 * 60 * 60 * 1000,
  'custom intervals longer than a day must not revert to the default');
  await saveLiveDistribution(storage, { blockedKeys: ['blocked-source'], pinnedKeys: ['other-source'],
    maxSources: 5, attachToAuth: false });
  assert(JSON.parse(await remote.get('live_distribution')).blockedKeys.includes('blocked-source'),
    'live blocks must reach remote storage before a successful save completes');
  const restarted = new HybridStorage(new MemoryStorage(), remote);
  const recovered = await loadLiveDistribution(restarted);
  assert(recovered.blockedKeys.includes('blocked-source') && recovered.pinnedKeys.includes('other-source')
    && recovered.maxSources === 5 && recovered.attachToAuth === false,
  'a fresh Render local store must recover saved live policies from remote storage');

  const outageLocal = new MemoryStorage();
  const outageRemote = new MemoryStorage();
  outageRemote.fail = true;
  const outage = new HybridStorage(outageLocal, outageRemote);
  await saveLiveDistribution(outage, { blockedKeys: ['blocked-source'] });
  assert(JSON.parse(await outageLocal.get('__hybrid_outbox_index')).includes('live_distribution'),
    'an unavailable remote must retain the live policy in the persistent outbox');
  outageRemote.fail = false;
  const retry = new HybridStorage(outageLocal, outageRemote);
  await retry.put('channel_probe_status', '{}');
  for (let attempt = 0; attempt < 20 && !await outageRemote.get('live_distribution'); attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert(JSON.parse(await outageRemote.get('live_distribution')).blockedKeys.includes('blocked-source'),
    'a restarted instance must flush the pending live policy once remote storage recovers');

  const derivedLocal = new MemoryStorage();
  const derivedRemote = new MemoryStorage();
  const derived = new HybridStorage(derivedLocal, derivedRemote);
  await derived.put('merged_config', 'first');
  for (let attempt = 0; attempt < 20 && await derivedRemote.get('merged_config') !== 'first'; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  await derived.put('merged_config', 'second');
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert(await derivedRemote.get('merged_config') === 'first'
    && await derivedLocal.get('merged_config') === 'second',
  'frequent derived updates must stay local and coalesce instead of rewriting remote KV');
  const derivedRestart = new HybridStorage(derivedLocal, derivedRemote);
  await derivedRestart.put('channel_probe_status', '{}');
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert(await derivedRemote.get('merged_config') === 'first',
    'a process restart must retain the derived synchronization interval');
  await saveLiveDistribution(derivedRestart, { blockedKeys: ['still-critical'] });
  assert(JSON.parse(await derivedRemote.get('live_distribution')).blockedKeys.includes('still-critical'),
    'deferred derived output must not block critical user settings');

  const cappedLocal = new MemoryStorage();
  const cappedRemote = new MemoryStorage();
  await cappedLocal.put('__hybrid_derived_sync_state', JSON.stringify({
    day: new Date().toISOString().slice(0, 10), writes: 120, lastByKey: {},
  }));
  const capped = new HybridStorage(cappedLocal, cappedRemote);
  await capped.put('merged_config', 'latest');
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert(await cappedRemote.get('merged_config') === null
    && await cappedLocal.get('merged_config') === 'latest',
  'derived output must stop synchronizing once the persistent daily budget is exhausted');
  await saveLiveDistribution(capped, { blockedKeys: ['saved-after-budget'] });
  assert(JSON.parse(await cappedRemote.get('live_distribution')).blockedKeys.includes('saved-after-budget'),
    'critical user saves must remain available after the derived budget is exhausted');

  const quotaLocal = new MemoryStorage();
  const quotaRemote = new MemoryStorage();
  let quotaAttempts = 0;
  quotaRemote.put = async () => {
    quotaAttempts++;
    throw Object.assign(new Error('write rejected while daily limit is exhausted'), { status: 429 });
  };
  const quotaStorage = new HybridStorage(quotaLocal, quotaRemote);
  await saveLiveDistribution(quotaStorage, { blockedKeys: ['quota-first'] });
  const quotaDiagnostics = await quotaStorage.getDiagnostics();
  assert(quotaAttempts === 1 && quotaDiagnostics.remoteCoolingDown === true,
    'a structured 429 must enter the shared quota cooldown after one failed write');
  const quotaBlockedUntil = Date.parse(quotaDiagnostics.remoteQuotaBlockedUntil);
  assert(Number.isFinite(quotaBlockedUntil) && quotaBlockedUntil - Date.now() > 5 * 60 * 60 * 1000,
    'quota cooldown must last about six hours');
  await saveLiveDistribution(quotaStorage, { blockedKeys: ['quota-latest'] });
  assert(quotaAttempts === 1,
    'a critical save during quota cooldown must not attempt another remote put');
  const quotaOutbox = JSON.parse(await quotaLocal.get('__hybrid_outbox_index'));
  assert(quotaOutbox.includes('live_distribution')
    && await quotaLocal.get('__hybrid_outbox_value:live_distribution') !== null,
  'the latest quota-blocked live policy must stay in the persistent outbox');
  assert(JSON.parse(await quotaLocal.get('__hybrid_outbox_value:live_distribution')).blockedKeys.includes('quota-latest'),
    'the outbox must retain the newest policy value while cooling down');
  console.log('regression: live block persistence checks passed');
})().catch((error) => { console.error(error); process.exitCode = 1; });
