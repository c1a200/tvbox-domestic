#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const { ProxyAgent, fetch } = require('undici');
const Database = require('better-sqlite3');

const ROOT = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT, 'data');
const DOCS_DIR = path.join(ROOT, 'docs');

const localBase = (process.env.PUBLISH_LOCAL_BASE || 'http://127.0.0.1:19010').replace(/\/+$/, '');
const pagesBase = (process.env.PUBLISH_PAGES_BASE || 'https://c1a200.github.io/tvbox-domestic').replace(/\/+$/, '');
const proxyUrl = process.env.PUBLISH_PROXY || '';
const proxyDispatcher = proxyUrl ? new ProxyAgent(proxyUrl) : undefined;
const STAGING_DIR = path.join(ROOT, `.docs-staging-${process.pid}`);
const BACKUP_DIR = path.join(ROOT, `.docs-backup-${process.pid}`);
const JARS_DIR = path.join(STAGING_DIR, 'jars');
const LIVE_DIR = path.join(STAGING_DIR, 'live');

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const localBaseUrl = new URL(localBase);
const localPort = localBaseUrl.port || (localBaseUrl.protocol === 'https:' ? '443' : '80');
const localHosts = [
  escapeRegex(localBaseUrl.hostname),
  'localhost',
  '127\\.0\\.0\\.1',
  '192\\.168\\.110\\.33',
  '10\\.(?:\\d{1,3}\\.){2}\\d{1,3}',
  '192\\.168\\.(?:\\d{1,3}\\.)\\d{1,3}',
  '172\\.(?:1[6-9]|2\\d|3[01])\\.(?:\\d{1,3}\\.)\\d{1,3}',
].filter((host, index, list) => host && list.indexOf(host) === index).join('|');
const localJarPattern = new RegExp(`(?:https?:\\/\\/)?(?:${localHosts}):${escapeRegex(localPort)}\\/jar\\/([^;?#\\s"'<>]+)(?:;md5;[^?#\\s"'<>]+)?`, 'gi');
const localServerPattern = new RegExp(`(?:https?:\\/\\/)?(?:${localHosts}):${escapeRegex(localPort)}\\/`, 'i');

function assertSafeOutputDir(dir) {
  const resolved = path.resolve(dir);
  if (resolved !== DOCS_DIR || !resolved.startsWith(`${ROOT}${path.sep}`)) {
    throw new Error(`Refusing to replace unexpected output directory: ${resolved}`);
  }
}

function assertSafeGeneratedDir(dir, prefix) {
  const resolved = path.resolve(dir);
  if (path.dirname(resolved) !== ROOT || !path.basename(resolved).startsWith(prefix)) {
    throw new Error(`Refusing to modify unexpected generated directory: ${resolved}`);
  }
}

async function request(url, options = {}) {
  const response = await fetch(url, {
    redirect: 'follow',
    signal: AbortSignal.timeout(options.timeoutMs || 120000),
    headers: {
      'user-agent': 'tvbox-domestic-static-publisher/1.0',
      ...(options.headers || {}),
    },
    ...(options.dispatcher === undefined ? (proxyDispatcher ? { dispatcher: proxyDispatcher } : {}) : { dispatcher: options.dispatcher }),
  });
  return response;
}

async function fetchJson(url, timeoutMs = 120000) {
  const response = await request(url, { timeoutMs });
  if (!response.ok) {
    throw new Error(`GET ${url} failed: HTTP ${response.status}`);
  }
  return response.json();
}

function collectLocalJarKeys(config) {
  const keys = new Set();
  for (const site of config.sites || []) {
    for (const match of String(site.jar || '').matchAll(localJarPattern)) {
      keys.add(match[1]);
    }
  }
  for (const match of String(config.spider || '').matchAll(localJarPattern)) {
    keys.add(match[1]);
  }
  return keys;
}

function isJarBinary(buffer) {
  return buffer.length >= 4 && buffer[0] === 0x50 && buffer[1] === 0x4b;
}

async function fetchJarFromGiteeApi(originalUrl) {
  const match = originalUrl.match(/^https:\/\/gitee\.com\/([^/]+)\/([^/]+)\/raw\/([^/]+)\/(.+)$/);
  if (!match) return null;

  const [, owner, repo, branch, filePath] = match;
  const apiUrl = `https://gitee.com/api/v5/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${encodeURI(filePath)}?ref=${encodeURIComponent(branch)}`;
  const response = await request(apiUrl, { timeoutMs: 120000 });
  if (!response.ok) {
    throw new Error(`Gitee API returned HTTP ${response.status}`);
  }
  const data = await response.json();
  if (data.encoding !== 'base64' || typeof data.content !== 'string') {
    throw new Error('Gitee API response did not contain base64 file content');
  }
  return Buffer.from(data.content.replace(/\s+/g, ''), 'base64');
}

async function fetchJar(key, originalUrl) {
  const attempts = [];

  attempts.push({
    name: 'local service',
    read: async () => {
      const response = await request(`${localBase}/jar/${encodeURIComponent(key)}`, { timeoutMs: 120000 });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return Buffer.from(await response.arrayBuffer());
    },
  });

  attempts.push({
    name: 'cached file',
    read: async () => fs.promises.readFile(path.join(DATA_DIR, 'jars', `${key}.jar`)),
  });

  if (originalUrl) {
    if (/^https:\/\/gitee\.com\//i.test(originalUrl)) {
      attempts.push({
        name: 'Gitee API',
        read: async () => fetchJarFromGiteeApi(originalUrl),
      });
    }

    attempts.push({
      name: 'upstream',
      read: async () => {
        const response = await request(originalUrl, { timeoutMs: 120000 });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return Buffer.from(await response.arrayBuffer());
      },
    });
  }

  const failures = [];
  for (const attempt of attempts) {
    try {
      const buffer = await attempt.read();
      if (!isJarBinary(buffer)) {
        throw new Error(`not a JAR/ZIP file (${buffer.length} bytes)`);
      }
      console.log(`[jar] ${key}: ${attempt.name}, ${buffer.length} bytes`);
      return buffer;
    } catch (error) {
      failures.push(`${attempt.name}: ${error.message}`);
    }
  }
  throw new Error(failures.join('; '));
}

function readOriginalJarUrls() {
  const databasePath = path.join(DATA_DIR, 'tvbox.db');
  if (!fs.existsSync(databasePath)) return new Map();

  const db = new Database(databasePath, { readonly: true });
  try {
    const rows = db.prepare("SELECT key, value FROM kv WHERE key LIKE 'jar:%'").all();
    return new Map(rows.map((row) => [row.key.slice(4), row.value]));
  } finally {
    db.close();
  }
}

function rewriteLocalJarReferences(value, jarUrlByKey) {
  return String(value).replace(localJarPattern, (_match, key) => {
    const url = jarUrlByKey.get(key);
    return url || _match;
  });
}

function localServiceUrl(value) {
  try {
    const parsed = new URL(String(value || ''));
    const hostPattern = new RegExp(`^(?:${localHosts})$`, 'i');
    if ((parsed.port || (parsed.protocol === 'https:' ? '443' : '80')) !== localPort || !hostPattern.test(parsed.hostname)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

// GitHub Pages cannot serve the dynamic relevance proxy. Restore the encoded
// public MacCMS outlet while keeping the local service's filtered search route.
function restoreStaticMacCMSApi(site) {
  const local = localServiceUrl(site.api);
  const match = local?.pathname.match(/^\/api\/__maccms_([A-Za-z0-9_-]+)$/);
  if (!match) return site;
  const upstream = new URL(Buffer.from(match[1], 'base64url').toString('utf8'));
  if (!['http:', 'https:'].includes(upstream.protocol)
    || !/\/provide\/vod(?:\/|$)/i.test(upstream.pathname)) {
    throw new Error('Invalid stateless MacCMS upstream for ' + site.key);
  }
  upstream.pathname = upstream.pathname.replace(/at\/xml(?=[/]|$)/i, 'at/json');
  return { ...site, type: 1, api: upstream.href };
}

function extractLocalLiveKey(url) {
  const parsed = localServiceUrl(url);
  if (!parsed) return null;
  const pathname = parsed.pathname.replace(/\/+$/, '') || '/';
  if (['/live', '/lives', '/live-config'].includes(pathname)) return 'aggregate';
  const match = pathname.match(/^\/(?:live|lives)\/([^/]+)$/i);
  return match ? decodeURIComponent(match[1]) : null;
}

async function fetchLiveText(key) {
  const endpoint = key === 'aggregate'
    ? `${localBase}/live`
    : `${localBase}/live/${encodeURIComponent(key)}`;
  const response = await request(endpoint, { timeoutMs: 180000 });
  if (!response.ok) {
    throw new Error(`GET ${new URL(endpoint).pathname} failed: HTTP ${response.status}`);
  }
  return response.text();
}

function countChannels(text) {
  const groups = new Set();
  let urls = 0;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || line.startsWith('//')) continue;
    const comma = line.indexOf(',');
    if (comma > 0) groups.add(line.slice(0, comma).trim());
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(line.slice(comma + 1).trim())) urls += 1;
  }
  return { channels: groups.size, urls };
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderIndex(status) {
  const configUrl = `${pagesBase}/config.json`;
  const liveRows = status.lives
    .map((live) => `<tr><td>${escapeHtml(live.name)}</td><td><a href="${escapeHtml(live.url)}">${escapeHtml(live.key)}.txt</a></td><td>${live.channels}</td><td>${live.urls}</td></tr>`)
    .join('');

  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>TVBox 国内优选静态源</title>
  <style>
    :root { color-scheme: dark; --bg:#0b1020; --card:#141c31; --line:#293651; --text:#edf3ff; --muted:#9fb0cf; --accent:#57c7ff; --ok:#58d68d; }
    * { box-sizing: border-box; }
    body { margin:0; min-height:100vh; font:15px/1.6 "Segoe UI","Microsoft YaHei",sans-serif; color:var(--text); background:radial-gradient(circle at 20% 0%,#18325c 0,transparent 38%),var(--bg); }
    main { width:min(1120px,calc(100% - 32px)); margin:40px auto 72px; }
    h1 { margin:0 0 8px; font-size:clamp(28px,5vw,48px); letter-spacing:-.03em; }
    .sub { color:var(--muted); margin:0 0 28px; }
    .grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(170px,1fr)); gap:12px; margin:24px 0; }
    .stat,.card { background:rgba(20,28,49,.88); border:1px solid var(--line); border-radius:16px; box-shadow:0 12px 40px rgba(0,0,0,.2); }
    .stat { padding:16px; }
    .stat b { display:block; font-size:26px; }
    .stat span { color:var(--muted); }
    .card { padding:20px; margin:14px 0; }
    .config { display:flex; gap:10px; align-items:center; flex-wrap:wrap; }
    .config input { flex:1 1 520px; min-width:0; padding:13px 14px; color:var(--text); background:#08101f; border:1px solid var(--line); border-radius:10px; }
    button { cursor:pointer; border:0; border-radius:10px; padding:13px 18px; color:#04111f; background:var(--accent); font-weight:700; }
    a { color:var(--accent); text-decoration:none; }
    table { width:100%; border-collapse:collapse; overflow-wrap:anywhere; }
    th,td { padding:9px 8px; border-bottom:1px solid var(--line); text-align:left; }
    th { color:var(--muted); font-weight:600; }
    .ok { color:var(--ok); }
    code { color:#b9d8ff; }
  </style>
</head>
<body>
<main>
  <h1>TVBox 国内优选静态源</h1>
  <p class="sub">由国内独立实例完成聚合、测速与质量优选，结果静态发布到 GitHub Pages。</p>
  <div class="grid">
    <div class="stat"><b>${status.sites.published}</b><span>已发布点播站点</span></div>
    <div class="stat"><b>${status.lives.length}</b><span>直播入口</span></div>
    <div class="stat"><b>${status.jars.published}</b><span>静态 JAR</span></div>
    <div class="stat"><b class="ok">${escapeHtml(status.generatedAtLocal)}</b><span>生成时间（上海）</span></div>
  </div>
  <section class="card">
    <h2>应用端配置地址</h2>
    <p>TVBox 的配置地址请填写下面这个 JSON 链接，不要填写本页面。</p>
    <div class="config">
      <input id="config-url" readonly value="${escapeHtml(configUrl)}">
      <button type="button" onclick="navigator.clipboard.writeText(document.getElementById('config-url').value)">复制链接</button>
      <a href="${escapeHtml(configUrl)}">打开配置</a>
    </div>
  </section>
  <section class="card">
    <h2>直播入口</h2>
    <table>
      <thead><tr><th>名称</th><th>静态地址</th><th>频道</th><th>线路</th></tr></thead>
      <tbody>${liveRows}</tbody>
    </table>
  </section>
  <section class="card">
    <h2>发布说明</h2>
    <p>原配置共 ${status.sites.original} 个站点，发布 ${status.sites.published} 个；剔除 ${status.sites.removed} 个依赖失效 JAR 或不可移植本地地址的站点。</p>
    <p>此版本为静态快照。源聚合、测速和质量优选仍由国内实例更新；更新后重新发布静态文件即可。</p>
  </section>
</main>
</body>
</html>
`;
}

function validateStaticOutput(config, status) {
  if (!Array.isArray(config.lives) || config.lives.length === 0) {
    throw new Error('Refusing to publish a configuration without live entries');
  }
  if (!Array.isArray(status.lives) || status.lives.length === 0) {
    throw new Error('Refusing to publish because no local live entry was exported');
  }
  const serialized = JSON.stringify(config);
  if (localServerPattern.test(serialized)) {
    throw new Error('Refusing to publish because the static config still contains a local service URL');
  }
  for (const live of status.lives) {
    if (!live.channels || !live.urls) {
      throw new Error(`Refusing to publish empty live output: ${live.key}`);
    }
    const filePath = path.join(LIVE_DIR, `${live.key}.txt`);
    if (!fs.existsSync(filePath) || fs.statSync(filePath).size === 0) {
      throw new Error(`Refusing to publish missing live file: ${live.key}.txt`);
    }
  }
}

function replacePublishedDirectory() {
  assertSafeOutputDir(DOCS_DIR);
  assertSafeGeneratedDir(STAGING_DIR, '.docs-staging-');
  assertSafeGeneratedDir(BACKUP_DIR, '.docs-backup-');
  const hadDocs = fs.existsSync(DOCS_DIR);
  if (hadDocs) fs.renameSync(DOCS_DIR, BACKUP_DIR);
  try {
    fs.renameSync(STAGING_DIR, DOCS_DIR);
  } catch (error) {
    if (hadDocs && fs.existsSync(BACKUP_DIR) && !fs.existsSync(DOCS_DIR)) {
      fs.renameSync(BACKUP_DIR, DOCS_DIR);
    }
    throw error;
  }
  if (hadDocs) fs.rmSync(BACKUP_DIR, { recursive: true, force: true });
}

async function main() {
  assertSafeOutputDir(DOCS_DIR);
  assertSafeGeneratedDir(STAGING_DIR, '.docs-staging-');
  assertSafeGeneratedDir(BACKUP_DIR, '.docs-backup-');

  console.log(`[config] ${localBase}/`);
  const [config, serverStatus] = await Promise.all([
    fetchJson(`${localBase}/`),
    fetchJson(`${localBase}/status-data`, 30000),
  ]);
  if (serverStatus.dirty !== false) {
    throw new Error('Refusing to publish while the local aggregation has pending changes (dirty=true)');
  }

  const localLives = (config.lives || [])
    .map((live) => ({ live, key: extractLocalLiveKey(live.url) }))
    .filter((item) => !!item.key);
  if (localLives.length === 0) {
    throw new Error('Refusing to publish because the root config has no local live entry');
  }

  fs.rmSync(STAGING_DIR, { recursive: true, force: true });
  fs.mkdirSync(JARS_DIR, { recursive: true });
  fs.mkdirSync(LIVE_DIR, { recursive: true });

  const originalSiteCount = Array.isArray(config.sites) ? config.sites.length : 0;
  const originalJarUrls = readOriginalJarUrls();
  const localJarKeys = collectLocalJarKeys(config);
  const jarUrlByKey = new Map();
  const unavailableJars = [];

  for (const key of [...localJarKeys].sort()) {
    try {
      const buffer = await fetchJar(key, originalJarUrls.get(key));
      await fs.promises.writeFile(path.join(JARS_DIR, `${key}.jar`), buffer);
      jarUrlByKey.set(key, `${pagesBase}/jars/${encodeURIComponent(key)}.jar`);
    } catch (error) {
      unavailableJars.push({ key, reason: error.message });
      console.warn(`[jar] ${key}: unavailable (${error.message})`);
    }
  }

  const unavailableKeys = new Set(unavailableJars.map((item) => item.key));
  const publishedSites = [];
  let removedForJar = 0;
  let removedForLocalUrl = 0;
  for (const site of config.sites || []) {
    const originalJar = String(site.jar || '');
    const localReference = originalJar.match(localJarPattern);
    const keys = localReference ? [...originalJar.matchAll(localJarPattern)].map((match) => match[1]) : [];
    if (keys.some((key) => unavailableKeys.has(key))) {
      removedForJar += 1;
      continue;
    }

    const next = restoreStaticMacCMSApi({ ...site });
    if (next.jar) next.jar = rewriteLocalJarReferences(next.jar, jarUrlByKey);
    if (localServerPattern.test(JSON.stringify(next))) {
      removedForLocalUrl += 1;
      continue;
    }
    publishedSites.push(next);
  }

  const lives = [];
  for (const live of config.lives || []) {
    const key = extractLocalLiveKey(live.url);
    if (!key) {
      if (localServerPattern.test(JSON.stringify(live))) {
        console.warn(`[live] skipped non-static local entry: ${live.name || key}`);
      } else {
        lives.push({ ...live });
      }
      continue;
    }

    const text = await fetchLiveText(key);
    const fileName = `${key}.txt`;
    await fs.promises.writeFile(path.join(LIVE_DIR, fileName), text, 'utf8');
    const counts = countChannels(text);
    const url = `${pagesBase}/live/${fileName}`;
    lives.push({ ...live, url });
    console.log(`[live] ${key}: ${counts.channels} channels, ${counts.urls} lines`);
  }

  const staticConfig = { ...config, sites: publishedSites, lives };
  if (staticConfig.spider) {
    staticConfig.spider = rewriteLocalJarReferences(staticConfig.spider, jarUrlByKey);
  }
  if (staticConfig.pic && localServerPattern.test(String(staticConfig.pic))) {
    delete staticConfig.pic;
  }

  const serializedConfig = JSON.stringify(staticConfig);
  if (localServerPattern.test(serializedConfig)) {
    const match = serializedConfig.match(new RegExp(localServerPattern.source, 'i'));
    throw new Error(`Static config still contains a local service URL near: ${serializedConfig.slice(Math.max(0, match.index - 120), match.index + 200)}`);
  }

  const now = new Date();
  const status = {
    generatedAt: now.toISOString(),
    generatedAtLocal: now.toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false }),
    pagesBase,
    configUrl: `${pagesBase}/config.json`,
    sourceDirty: serverStatus.dirty,
    sites: {
      original: originalSiteCount,
      published: publishedSites.length,
      removed: originalSiteCount - publishedSites.length,
      removedForJar,
      removedForLocalUrl,
    },
    parses: Array.isArray(staticConfig.parses) ? staticConfig.parses.length : 0,
    lives: lives.map((live) => {
      const key = extractLocalLiveKey(live.url) || path.basename(new URL(live.url).pathname, '.txt');
      const filePath = path.join(LIVE_DIR, `${key}.txt`);
      const text = fs.existsSync(filePath) ? fs.readFileSync(filePath, 'utf8') : '';
      return {
        name: live.name || '直播',
        key,
        url: live.url,
        ...countChannels(text),
      };
    }),
    jars: {
      discovered: localJarKeys.size,
      published: jarUrlByKey.size,
      unavailable: unavailableJars,
    },
  };

  validateStaticOutput(staticConfig, status);
  await fs.promises.writeFile(path.join(STAGING_DIR, 'config.json'), `${serializedConfig}\n`, 'utf8');
  await fs.promises.writeFile(path.join(STAGING_DIR, 'status.json'), `${JSON.stringify(status, null, 2)}\n`, 'utf8');
  await fs.promises.writeFile(path.join(STAGING_DIR, 'index.html'), renderIndex(status), 'utf8');
  await fs.promises.writeFile(path.join(STAGING_DIR, '.nojekyll'), '', 'utf8');

  replacePublishedDirectory();

  console.log(`[done] ${publishedSites.length}/${originalSiteCount} sites, ${lives.length} live entries, ${jarUrlByKey.size}/${localJarKeys.size} local JARs`);
  console.log(`[url] ${status.configUrl}`);
  if (unavailableJars.length) {
    console.log(`[warning] ${unavailableJars.length} unavailable JARs removed their dependent sites`);
  }
}

main().catch((error) => {
  try {
    assertSafeGeneratedDir(STAGING_DIR, '.docs-staging-');
    fs.rmSync(STAGING_DIR, { recursive: true, force: true });
  } catch {
    // Preserve the original publishing error.
  }
  console.error(error.stack || error.message);
  process.exitCode = 1;
});
