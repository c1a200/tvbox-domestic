const path = require('path');
const Module = require('module');
const vm = require('vm');
const ts = require('typescript');
const { buildSync } = require('esbuild');

const root = path.resolve(__dirname, '..');
const build = buildSync({ entryPoints: [path.join(root, 'src/core/admin.ts')],
  bundle: true, platform: 'node', format: 'cjs', write: false });
const filename = path.join(root, '.tmp-regression-build', 'live-block-ui.cjs');
const mod = new Module(filename, module);
mod.filename = filename;
mod.paths = Module._nodeModulePaths(root);
mod._compile(build.outputFiles[0].text, filename);
const script = [...mod.exports.adminHtml.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)]
  .map((match) => match[1]).find((code) => code.includes('async function liveDistToggleBlock'));
const parsed = ts.createSourceFile('admin.js', script, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
const names = new Set(['liveDistToggleBlock', 'saveLiveDistributionPolicy', 'renderLiveDistribution',
  'loadLiveDistribution', 'liveDistCatLabel', 'liveDistCountsText']);
const code = parsed.statements.filter((node) => ts.isFunctionDeclaration(node) && names.has(node.name?.text))
  .map((node) => node.getText(parsed)).join('\n');

function assert(condition, message) { if (!condition) throw new Error(message); }

(async () => {
  const table = { innerHTML: '' };
  const elements = { liveDistTable: table, liveDistStatus: { textContent: '' },
    liveDistCounts: { textContent: '' } };
  const policy = { selectionMode: 'simple', maxSources: -1, maxUrlsPerChannel: 9,
    pinnedKeys: [], categoryPinnedKeys: [], blockedKeys: [], attachToRoot: true, attachToAuth: false };
  const entry = { key: 'live-key', name: 'Test live', url: 'https://live.example/list.txt',
    selected: true, distributable: true, health: 'healthy' };
  const requests = [];
  let complete;
  const context = vm.createContext({
    liveDistData: { entries: [entry] }, liveDistPolicy: policy, liveDistBlockSaving: false,
    $: (id) => elements[id] || null, t: (key) => key, escHtml: (value) => String(value || ''),
    normalizeLiveDistChannelUrlLimit: (value) => value, syncLiveDistChannelUrlControls: () => {},
    setTimeout: () => 0,
    auth: { authFetch: async (_url, options) => {
      requests.push(JSON.parse(options.body));
      return new Promise((resolve) => { complete = resolve; });
    } },
  });
  vm.runInContext(code, context);
  const pending = vm.runInContext("liveDistToggleBlock('live-key')", context);
  assert(table.innerHTML.includes('liveStateBlocked') && table.innerHTML.includes('liveActionUnblock')
    && table.innerHTML.includes(' disabled') && !table.innerHTML.includes('liveStateSelected'),
  'blocking must update the row immediately while saving and hide the stale selected badge');
  await vm.runInContext("liveDistToggleBlock('live-key')", context);
  assert(requests.length === 1, 'repeated clicks must not send overlapping saves or undo a pending block');
  assert(requests[0].blockedKeys.includes('live-key') && requests[0].attachToAuth === false,
    'a block must retain unrelated attachment settings');
  complete({ ok: true, json: async () => ({ distribution: requests[0], counts: { selected: 0 },
    entries: [{ ...entry, selected: false }] }) });
  await pending;
  assert(table.innerHTML.includes('liveStateBlocked') && !table.innerHTML.includes(' disabled'),
    'a saved block must remain visible and re-enable controls');
  context.auth.authFetch = async () => ({ ok: false });
  await vm.runInContext("liveDistToggleBlock('live-key')", context);
  assert(context.liveDistPolicy.blockedKeys.includes('live-key') && table.innerHTML.includes('liveStateBlocked'),
    'a failed unblock must restore the last saved row state');
  assert(elements.liveDistStatus.textContent.includes('saveFailed'),
    'failed saves must show a failure rather than a success state');
  console.log('regression: live block UI checks passed');
})().catch((error) => { console.error(error); process.exitCode = 1; });
