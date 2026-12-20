const crypto = require('crypto');
const fs = require('fs');

const DEFAULT_CONFIG_URLS = [
  'https://box.example/',
  'https://box.example/config-full.json',
  'https://tvbox.example/',
  'https://tvbox.example/config-full.json',
];
const TVBOX_UA = 'okhttp/3.12.0';
const CONCURRENCY = 8;
const REQUEST_TIMEOUT_MS = 6000;
const LIVE_TIMEOUT_MS = 12000;
const JAR_MAX_BYTES = 8 * 1024 * 1024;
const PARSE_ERROR_PAGE_MARKERS = [
  '江湖路远，后会无期',
  '资源搜索 - 云解析',
  '江湖路远 · 后会有期',
  '禁用/关闭站点',
  '网站建设中',
  '域名出售',
  'domain for sale',
  '404 Not Found',
  'Welcome to nginx',
];

function parseBodyInvalidReason(buffer) {
  const text = Buffer.from(buffer).toString('utf8').replace(/^\uFEFF/, '').trim();
  if (!text) return 'empty body';
  const lower = text.toLowerCase();
  if (PARSE_ERROR_PAGE_MARKERS.some((marker) => lower.includes(marker.toLowerCase()))) {
    return 'placeholder/error page';
  }
  return '';
}

function parseSpiderString(raw) {
  let value = String(raw || '').trim();
  const prefix = value.startsWith('img+') ? 'img+' : '';
  if (prefix) value = value.slice(4);
  const marker = value.indexOf(';md5;');
  if (marker < 0) return { prefix, url: value, md5: null };
  return {
    prefix,
    url: value.slice(0, marker),
    md5: value.slice(marker + 5).trim() || null,
  };
}

function canonicalApi(raw) {
  const trimmed = String(raw || '').trim();
  if (!/^https?:\/\//i.test(trimmed)) return trimmed;
  try {
    const url = new URL(trimmed);
    const protocol = url.protocol.toLowerCase();
    const auth = url.username
      ? url.username + (url.password ? ':' + url.password : '') + '@'
      : '';
    const pairs = [];
    for (const [key, value] of url.searchParams.entries()) {
      if (key.toLowerCase() === 'ac' && value.trim().toLowerCase() === 'list') continue;
      pairs.push([key, value]);
    }
    pairs.sort(([ak, av], [bk, bv]) => (
      ak === bk ? (av < bv ? -1 : av > bv ? 1 : 0) : (ak < bk ? -1 : 1)
    ));
    const params = new URLSearchParams();
    for (const [key, value] of pairs) params.append(key, value);
    const search = params.toString();
    const pathname = url.pathname.replace(/\/+$/, '');
    return `${protocol}//${auth}${url.host.toLowerCase()}${pathname}${search ? '?' + search : ''}`;
  } catch {
    return trimmed;
  }
}

function stableJsonStringify(value) {
  if (value === null) return 'null';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : 'null';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'string') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map((item) => stableJsonStringify(item)).join(',') + ']';
  if (value && typeof value === 'object') {
    const keys = Object.keys(value)
      .filter((key) => value[key] !== undefined)
      .sort();
    return '{' + keys.map((key) => JSON.stringify(key) + ':' + stableJsonStringify(value[key])).join(',') + '}';
  }
  return JSON.stringify(String(value));
}

function serializeStableConfigValue(value) {
  if (value === undefined || value === null) return '';
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return '';
    if (trimmed[0] === '{' || trimmed[0] === '[') {
      try {
        return stableJsonStringify(JSON.parse(trimmed));
      } catch {
        return trimmed;
      }
    }
    return trimmed;
  }
  return stableJsonStringify(value);
}

function buildSemanticSiteKey(site) {
  const type = typeof site.type === 'number' && Number.isFinite(site.type) ? site.type : 0;
  const playUrl = site.playUrl ?? site.playurl ?? '';
  return JSON.stringify([
    type,
    canonicalApi(site.api),
    typeof site.jar === 'string' ? site.jar.trim() : '',
    serializeStableConfigValue(site.ext),
    typeof playUrl === 'string' ? playUrl.trim() : String(playUrl),
    site.playerType ?? '',
    site.pan ?? '',
    site.ua ?? '',
    serializeStableConfigValue(site.header),
    site.timeout === undefined || site.timeout === null ? '' : String(site.timeout),
    site.searchable ?? '',
    site.filterable ?? '',
    site.click ?? '',
  ]);
}

function parseHeaderRecord(raw) {
  const headers = {};
  const add = (key, value) => {
    if (typeof key !== 'string' || typeof value !== 'string') return;
    const name = key.trim();
    const content = value.trim();
    if (name && content) headers[name] = content;
  };
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    for (const [key, value] of Object.entries(raw)) {
      if (typeof value === 'string' || typeof value === 'number') add(key, String(value));
    }
    return headers;
  }
  if (typeof raw !== 'string' || !raw.trim()) return headers;
  const text = raw.trim();
  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      for (const [key, value] of Object.entries(parsed)) {
        if (typeof value === 'string' || typeof value === 'number') add(key, String(value));
      }
      if (Object.keys(headers).length > 0) return headers;
    }
  } catch {
    // Header strings also occur as line-delimited key/value pairs.
  }
  for (const line of text.split(/\r?\n/)) {
    const match = line.match(/^\s*([^:=]+?)\s*[:=]\s*(.+?)\s*$/);
    if (match) add(match[1], match[2]);
  }
  if (Object.keys(headers).length > 0) return headers;
  const pairPattern = /(?:^|#)([^#$][^#]*?)\$#([^#]*)/g;
  let match;
  while ((match = pairPattern.exec(text)) !== null) add(match[1], match[2]);
  return headers;
}

function headersForSite(site) {
  const headers = {};
  if (typeof site.ua === 'string' && site.ua.trim()) headers['User-Agent'] = site.ua.trim();
  for (const [key, value] of Object.entries(parseHeaderRecord(site.header))) {
    headers[key] = value;
  }
  return headers;
}

function probeUrl(raw, ac) {
  try {
    const url = new URL(raw);
    url.searchParams.set('ac', ac);
    if (ac === 'videolist') url.searchParams.set('pg', '1');
    return url.toString();
  } catch {
    const join = raw.includes('?') ? '&' : '?';
    return `${raw}${join}ac=${ac}${ac === 'videolist' ? '&pg=1' : ''}`;
  }
}

async function fetchWithTimeout(url, options = {}, timeoutMs = REQUEST_TIMEOUT_MS) {
  const started = Date.now();
  try {
    const response = await fetch(url, {
      method: 'GET',
      redirect: 'follow',
      headers: {
        'User-Agent': TVBOX_UA,
        ...(options.headers || {}),
      },
      signal: AbortSignal.timeout(timeoutMs),
    });
    const buffer = Buffer.from(await response.arrayBuffer());
    return {
      ok: response.ok,
      status: response.status,
      contentType: response.headers.get('content-type') || '',
      buffer,
      elapsedMs: Date.now() - started,
      finalUrl: response.url,
    };
  } catch (error) {
    return {
      ok: false,
      status: 0,
      contentType: '',
      buffer: Buffer.alloc(0),
      elapsedMs: Date.now() - started,
      finalUrl: url,
      error: error && error.name === 'TimeoutError' ? 'timeout' : (error.message || String(error)),
    };
  }
}

async function fetchWithRetry(url, options = {}, timeoutMs = REQUEST_TIMEOUT_MS, attempts = 2) {
  let last;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    last = await fetchWithTimeout(url, options, timeoutMs);
    if (last.ok) return { ...last, attempts: attempt };
    const transient = last.status === 0 || last.status === 408 || last.status === 429 || last.status >= 500;
    if (!transient || attempt === attempts) return { ...last, attempts: attempt };
  }
  return { ...last, attempts };
}

function inspectMediaResponse(response, type) {
  if (!response.ok) {
    return { valid: false, reason: response.error || `HTTP ${response.status}`, items: 0, classes: 0 };
  }
  const text = response.buffer.toString('utf8').replace(/^\uFEFF/, '').trim();
  if (!text) return { valid: false, reason: 'empty body', items: 0, classes: 0 };

  let parsedJson = null;
  try {
    parsedJson = JSON.parse(text);
  } catch {
    // XML and HTML are classified from the body below.
  }
  if (parsedJson && typeof parsedJson === 'object') {
    const items = Array.isArray(parsedJson.list) ? parsedJson.list.length : 0;
    const classes = Array.isArray(parsedJson.class) ? parsedJson.class.length : 0;
    return {
      valid: items > 0 || classes > 0,
      reason: items > 0 || classes > 0 ? '' : 'JSON has no class/list entries',
      items,
      classes,
    };
  }

  const head = text.slice(0, 1024).toLowerCase();
  const xmlLike = head.includes('<rss') || head.includes('<list') || head.includes('<video')
    || head.includes('<class') || head.includes('<?xml');
  if (xmlLike) {
    const itemMatches = text.match(/<(?:item|video)(?:\s|>)/gi) || [];
    const classMatches = text.match(/<class(?:\s|>)/gi) || [];
    return {
      valid: itemMatches.length > 0 || classMatches.length > 0,
      reason: itemMatches.length > 0 || classMatches.length > 0 ? '' : 'XML has no video/class entries',
      items: itemMatches.length,
      classes: classMatches.length,
    };
  }

  const html = /<!doctype html|<html[\s>]/i.test(text.slice(0, 2048));
  return {
    valid: false,
    reason: html ? 'HTML instead of API data' : `not JSON/XML (${type === 0 ? 'type0' : 'type1'})`,
    items: 0,
    classes: 0,
  };
}

function inspectZip(buffer) {
  if (buffer.length < 22) return false;
  const signature = buffer.subarray(0, 4).toString('hex');
  if (signature !== '504b0304' && signature !== '504b0506') return false;
  const min = Math.max(0, buffer.length - 65557);
  for (let index = buffer.length - 22; index >= min; index--) {
    if (buffer.readUInt32LE(index) !== 0x06054b50) continue;
    const entries = buffer.readUInt16LE(index + 10);
    const size = buffer.readUInt32LE(index + 12);
    const offset = buffer.readUInt32LE(index + 16);
    return entries > 0 && offset + size <= buffer.length;
  }
  return false;
}

function collectRemoteExtUrls(ext) {
  const urls = new Set();
  const addValue = (value) => {
    if (typeof value !== 'string') return;
    const trimmed = value.trim();
    if (/^https?:\/\//i.test(trimmed)) urls.add(trimmed);
    const embedded = trimmed.match(/https?:\/\/[^\s"'<>，,}#]+/gi) || [];
    for (const url of embedded) urls.add(url);
  };
  if (typeof ext === 'string') {
    addValue(ext);
  } else if (ext && typeof ext === 'object') {
    const stack = [ext];
    while (stack.length > 0) {
      const value = stack.pop();
      if (typeof value === 'string') {
        addValue(value);
      } else if (value && typeof value === 'object') {
        for (const child of Object.values(value)) stack.push(child);
      }
    }
  }
  return [...urls].filter((url) => (
    !/^\{\{BASE_URL\}\}/.test(url)
    && !url.includes('{')
    && !url.includes('}')
  ));
}

function isLiveTextValid(text) {
  const urls = text.match(/https?:\/\/[^\s"'<>]+/gi) || [];
  return {
    valid: text.includes('#genre#') && urls.length > 0,
    groups: (text.match(/#genre#/g) || []).length,
    urls: urls.length,
  };
}

async function mapLimit(items, limit, mapper) {
  const results = new Array(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor++;
      results[index] = await mapper(items[index], index);
    }
  });
  await Promise.all(workers);
  return results;
}

async function loadConfig(source) {
  if (/^https?:\/\//i.test(source)) {
    let lastError;
    for (let attempt = 1; attempt <= 3; attempt++) {
      const response = await fetchWithTimeout(source, {}, 20000);
      if (response.ok) {
        try {
          return {
            label: source,
            config: JSON.parse(response.buffer.toString('utf8')),
            loadAttempts: attempt,
          };
        } catch (error) {
          lastError = new Error(`${source}: invalid JSON (${error.message || error})`);
        }
      } else {
        lastError = new Error(`${source}: ${response.error || `HTTP ${response.status}`}`);
      }
      if (attempt < 3) await new Promise((resolve) => setTimeout(resolve, 400 * attempt));
    }
    throw lastError;
  }
  return {
    label: source,
    config: JSON.parse(fs.readFileSync(source, 'utf8')),
  };
}

async function auditConfig({ label, config }, sharedCache) {
  const sites = Array.isArray(config.sites) ? config.sites : [];
  const parses = Array.isArray(config.parses) ? config.parses : [];
  const lives = Array.isArray(config.lives) ? config.lives : [];
  const standardSites = sites.filter((site) => site.type === 0 || site.type === 1);
  const pluginSites = sites.filter((site) => site.type === 3);

  const semanticGroups = new Map();
  for (const site of standardSites) {
    if (!site.api) continue;
    const semanticKey = buildSemanticSiteKey(site);
    if (!semanticGroups.has(semanticKey)) {
      semanticGroups.set(semanticKey, {
        api: canonicalApi(site.api),
        rawApi: site.api,
        sites: [],
      });
    }
    semanticGroups.get(semanticKey).sites.push(site);
  }
  const duplicateApis = [...semanticGroups.values()]
    .filter((group) => group.sites.length > 1)
    .map((group) => ({
      api: group.api,
      keys: group.sites.map((site) => site.key),
    }));
  const behaviorGroups = new Map();
  for (const group of semanticGroups.values()) {
    if (!behaviorGroups.has(group.api)) behaviorGroups.set(group.api, []);
    behaviorGroups.get(group.api).push(group);
  }
  const apiVariants = [...behaviorGroups.entries()]
    .filter(([, groups]) => groups.length > 1)
    .map(([api, groups]) => ({
      api,
      groups: groups.map((group) => group.sites.map((site) => site.key)),
    }));

  const structuralIssues = [];
  for (const site of sites) {
    if (!site.key || !site.name) structuralIssues.push(`${site.key || '(no key)'}: missing key/name`);
    if ((site.type === 0 || site.type === 1) && !/^https?:\/\//i.test(site.api || '')) {
      structuralIssues.push(`${site.key}: invalid API URL`);
    }
    if ((site.type === 0 || site.type === 1) && /\?$/.test(site.api || '')) {
      structuralIssues.push(`${site.key}: API ends with bare ?`);
    }
  }

  const uniqueApis = new Map();
  for (const [semanticKey, group] of semanticGroups.entries()) {
    if (!/^https?:\/\//i.test(group.rawApi || '')) continue;
    uniqueApis.set(semanticKey, {
      semanticKey,
      api: group.rawApi,
      sites: group.sites.map((site) => site.key),
      headers: headersForSite(group.sites[0]),
    });
  }

  const apiResults = await mapLimit([...uniqueApis.values()], CONCURRENCY, async (entry) => {
    const cacheKey = `api:${entry.semanticKey}`;
    if (sharedCache.has(cacheKey)) return { ...entry, ...(await sharedCache.get(cacheKey)) };
    const pending = (async () => {
      const listResponse = await fetchWithRetry(probeUrl(entry.api, 'list'), { headers: entry.headers }, REQUEST_TIMEOUT_MS, 2);
      const list = inspectMediaResponse(listResponse, 1);
      let videos = { valid: false, reason: 'not checked', items: 0, classes: 0 };
      let videoResponse;
      if (list.valid) {
        videoResponse = await fetchWithRetry(probeUrl(entry.api, 'videolist'), { headers: entry.headers }, REQUEST_TIMEOUT_MS, 2);
        videos = inspectMediaResponse(videoResponse, 1);
      }
      return {
        status: listResponse.status || videoResponse?.status || 0,
        elapsedMs: listResponse.elapsedMs,
        listAttempts: listResponse.attempts,
        videoAttempts: videoResponse?.attempts || 0,
        list,
        videos,
      };
    })();
    sharedCache.set(cacheKey, pending);
    return { ...entry, ...(await pending) };
  });

  const jarMap = new Map();
  const registerJar = (raw, owner) => {
    const parsed = parseSpiderString(raw);
    if (!/^https?:\/\//i.test(parsed.url) && !/\/jar\/[^/?#;]+/i.test(parsed.url)) return;
    const key = `${parsed.url}|${parsed.md5 || ''}`;
    if (!jarMap.has(key)) jarMap.set(key, { ...parsed, owners: [] });
    jarMap.get(key).owners.push(owner);
  };
  if (config.spider) registerJar(config.spider, 'global spider');
  for (const site of pluginSites) {
    if (site.jar) registerJar(site.jar, site.key);
  }
  const jarResults = await mapLimit([...jarMap.values()], 4, async (entry) => {
    const cacheKey = `jar:${entry.url}|${entry.md5 || ''}`;
    if (sharedCache.has(cacheKey)) return { ...entry, ...(await sharedCache.get(cacheKey)) };
    const pending = (async () => {
      const response = await fetchWithRetry(entry.url, {}, 10000, 2);
      const actualMd5 = response.buffer.length > 0
        ? crypto.createHash('md5').update(response.buffer).digest('hex')
        : null;
      return {
        status: response.status,
        bytes: response.buffer.length,
        elapsedMs: response.elapsedMs,
        attempts: response.attempts,
        contentType: response.contentType,
        zipValid: inspectZip(response.buffer),
        md5Declared: entry.md5,
        md5Actual: actualMd5,
        md5Valid: !entry.md5 || entry.md5.toLowerCase() === actualMd5,
        error: response.error || '',
      };
    })();
    sharedCache.set(cacheKey, pending);
    return { ...entry, ...(await pending) };
  });

  const extMap = new Map();
  for (const site of pluginSites) {
    for (const url of collectRemoteExtUrls(site.ext)) {
      if (!extMap.has(url)) extMap.set(url, []);
      extMap.get(url).push(site.key);
    }
  }
  const extResults = await mapLimit([...extMap.entries()], CONCURRENCY, async ([url, owners]) => {
    const cacheKey = `ext:${url}`;
    if (sharedCache.has(cacheKey)) return { url, owners, ...(await sharedCache.get(cacheKey)) };
    const pending = (async () => {
      const response = await fetchWithRetry(url, {}, 8000, 2);
      const text = response.buffer.toString('utf8').trim();
      let jsonValid = null;
      if (/\.json(?:$|[?#])/i.test(url)) {
        try {
          const parsed = JSON.parse(text);
          jsonValid = !!parsed && typeof parsed === 'object';
        } catch {
          jsonValid = false;
        }
      }
      return {
        status: response.status,
        bytes: response.buffer.length,
        elapsedMs: response.elapsedMs,
        contentType: response.contentType,
        jsonValid,
        attempts: response.attempts,
        error: response.error || '',
      };
    })();
    sharedCache.set(cacheKey, pending);
    return { url, owners, ...(await pending) };
  });

  const parseResults = await mapLimit(parses, CONCURRENCY, async (parse) => {
    const raw = String(parse.url || '');
    const isGenericProxy = isGenericParserUrl(raw);
    const cacheKey = `parse:${raw}`;
    if (sharedCache.has(cacheKey)) return { name: parse.name, url: parse.url, generic: isGenericProxy, ...(await sharedCache.get(cacheKey)) };
    if (isGenericProxy) {
      return {
        name: parse.name,
        url: parse.url,
        generic: true,
        status: 0,
        bytes: 0,
        elapsedMs: 0,
        valid: true,
        skipped: true,
        reason: 'generic ?url= parser is client-dispatched',
        error: '',
      };
    }
    const pending = (async () => {
      const response = await fetchWithRetry(raw, {}, REQUEST_TIMEOUT_MS, 2);
      const bodyReason = response.ok ? parseBodyInvalidReason(response.buffer) : '';
      let reason = response.error || '';
      if (!reason && !response.ok) reason = `HTTP ${response.status}`;
      if (!reason && bodyReason) reason = bodyReason;
      return {
        status: response.status,
        bytes: response.buffer.length,
        elapsedMs: response.elapsedMs,
        attempts: response.attempts,
        valid: response.ok && !bodyReason,
        reason,
        error: reason,
      };
    })();
    sharedCache.set(cacheKey, pending);
    return { name: parse.name, url: parse.url, generic: false, ...(await pending) };
  });

  const liveResults = await mapLimit(lives, 3, async (live) => {
    const cacheKey = `live:${live.url}`;
    if (sharedCache.has(cacheKey)) return { name: live.name, url: live.url, ...(await sharedCache.get(cacheKey)) };
    const pending = (async () => {
      const response = await fetchWithRetry(live.url, {}, LIVE_TIMEOUT_MS, 2);
      const text = response.buffer.toString('utf8');
      const checked = isLiveTextValid(text);
      return {
        status: response.status,
        bytes: response.buffer.length,
        elapsedMs: response.elapsedMs,
        attempts: response.attempts,
        contentType: response.contentType,
        groups: checked.groups,
        streamUrls: checked.urls,
        valid: response.ok && checked.valid,
        error: response.error || '',
      };
    })();
    sharedCache.set(cacheKey, pending);
    return { name: live.name, url: live.url, ...(await pending) };
  });

  return {
    label,
    counts: {
      sites: sites.length,
      type0: sites.filter((site) => site.type === 0).length,
      type1: sites.filter((site) => site.type === 1).length,
      type3: pluginSites.length,
      parses: parses.length,
      lives: lives.length,
    },
    structuralIssues,
    duplicateApis,
    apiVariants,
    apiResults,
    jarResults,
    extResults,
    parseResults,
    liveResults,
  };
}

function isGenericParserUrl(raw) {
  const text = String(raw || '');
  try {
    return new URL(text, 'https://parse.invalid').searchParams.has('url');
  } catch {
    return /[?&]url(?:=|&|#|$)/i.test(text);
  }
}

function printReport(report) {
  console.log(`\n=== ${report.label} ===`);
  console.log(JSON.stringify(report.counts));
  console.log(`Structural issues: ${report.structuralIssues.length}`);
  for (const issue of report.structuralIssues) console.log(`  - ${issue}`);
  console.log(`Duplicate standard APIs (identical behavior): ${report.duplicateApis.length}`);
  for (const duplicate of report.duplicateApis) {
    console.log(`  - ${duplicate.api} => ${duplicate.keys.join(', ')}`);
  }
  console.log(`API behavior variants (informational): ${report.apiVariants.length}`);
  for (const variant of report.apiVariants) {
    console.log(`  - ${variant.api}: ${variant.groups.map((keys) => `[${keys.join(', ')}]`).join(' | ')}`);
  }

  const invalidApis = report.apiResults.filter((result) => !result.list.valid || !result.videos.valid);
  console.log(`Standard APIs: ${report.apiResults.length - invalidApis.length}/${report.apiResults.length} list+video valid`);
  for (const result of invalidApis) {
    console.log(
      `  - [${result.status}] ${result.api} (${result.sites.join(', ')}): `
      + `list=${result.list.valid ? 'ok' : result.list.reason}; `
      + `video=${result.videos.valid ? 'ok' : result.videos.reason}`,
    );
  }

  const badJars = report.jarResults.filter((result) => (
    result.status < 200 || result.status >= 300 || !result.zipValid || !result.md5Valid
    || result.bytes === 0 || result.bytes > JAR_MAX_BYTES
  ));
  console.log(`JARs: ${report.jarResults.length - badJars.length}/${report.jarResults.length} valid`);
  for (const result of badJars) {
    console.log(
      `  - [${result.status}] ${result.url} (${result.owners.length} refs): `
      + `bytes=${result.bytes}, zip=${result.zipValid}, md5=${result.md5Valid}, error=${result.error || '-'}`,
    );
  }

  const badExts = report.extResults.filter((result) => (
    result.status < 200 || result.status >= 300 || result.bytes === 0 || result.jsonValid === false
  ));
  console.log(`Remote ext URLs: ${report.extResults.length - badExts.length}/${report.extResults.length} valid`);
  for (const result of badExts) {
    console.log(
      `  - [${result.status}] ${result.url} (${result.owners.join(', ')}): `
      + `bytes=${result.bytes}, json=${result.jsonValid}, error=${result.error || '-'}`,
    );
  }

  const badParses = report.parseResults.filter((result) => !result.valid);
  const skippedParses = report.parseResults.filter((result) => result.skipped).length;
  const checkedParses = report.parseResults.length - skippedParses;
  console.log(`Parsers: ${checkedParses - badParses.length}/${checkedParses} reachable` + (skippedParses > 0 ? ` (${skippedParses} generic skipped)` : ''));
  for (const result of badParses) {
    console.log(`  - [${result.status}] ${result.name || '(unnamed)'} ${result.url}: ${result.reason || result.error || `bytes=${result.bytes}`}`);
  }

  const badLives = report.liveResults.filter((result) => !result.valid);
  console.log(`Lives: ${report.liveResults.length - badLives.length}/${report.liveResults.length} valid`);
  for (const result of badLives) {
    console.log(
      `  - [${result.status}] ${result.name || '(unnamed)'} ${result.url}: `
      + `${result.error || `bytes=${result.bytes}, groups=${result.groups}, urls=${result.streamUrls}`}`,
    );
  }
}

async function main() {
  const args = process.argv.slice(2).filter((arg) => arg !== '--');
  const sources = args.length > 0 ? args : DEFAULT_CONFIG_URLS;
  const sharedCache = new Map();
  const loaded = await mapLimit(sources, 2, loadConfig);
  const reports = await mapLimit(loaded, 2, (config) => auditConfig(config, sharedCache));
  for (const report of reports) printReport(report);

  const totalFailures = reports.reduce((sum, report) => sum + (
    report.structuralIssues.length
    + report.duplicateApis.length
    + report.apiResults.filter((result) => !result.list.valid || !result.videos.valid).length
    + report.jarResults.filter((result) => (
      result.status < 200 || result.status >= 300 || !result.zipValid || !result.md5Valid
      || result.bytes === 0 || result.bytes > JAR_MAX_BYTES
    )).length
    + report.extResults.filter((result) => (
      result.status < 200 || result.status >= 300 || result.bytes === 0 || result.jsonValid === false
    )).length
    + report.parseResults.filter((result) => !result.valid && !result.skipped).length
    + report.liveResults.filter((result) => !result.valid).length
  ), 0);
  if (totalFailures > 0) process.exitCode = 1;
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error && error.stack ? error.stack : String(error));
    process.exitCode = 1;
  });
}

module.exports = {
  auditConfig,
  canonicalApi,
  buildSemanticSiteKey,
  headersForSite,
  loadConfig,
  inspectMediaResponse,
  collectRemoteExtUrls,
  isGenericParserUrl,
};
