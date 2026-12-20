const { execSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { parse, stringify } = require('smol-toml');
const { checkAdminInlineScripts } = require('./check-admin-inline-scripts');

const repoRoot = path.join(__dirname, '..');
const pkgPath = path.join(repoRoot, 'package.json');
const defaultConfigPath = path.join(repoRoot, 'wrangler.toml');
const RENDER_PROXY_ENTRY = 'src/cf-render-proxy-entry.ts';

const pkg = require(pkgPath);
const version = pkg.version;

function parseOriginEnv(env, name, required = false) {
  const raw = String(env[name] || '').trim().replace(/\/+$/, '');
  if (!raw) {
    if (required) throw new Error(`${name} is required for Render proxy deployment`);
    return '';
  }
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error(`${name} must be a complete http(s) origin`);
  }
  if (
    !['http:', 'https:'].includes(parsed.protocol)
    || parsed.username
    || parsed.password
    || parsed.pathname !== '/'
    || parsed.search
    || parsed.hash
  ) {
    throw new Error(`${name} must be a complete http(s) origin`);
  }
  return parsed.origin;
}

function isRenderProxyConfig(config, configPath) {
  const main = String(config.main || '').replace(/\\/g, '/');
  return path.basename(configPath).toLowerCase() === 'wrangler.render-proxy.toml'
    || main === RENDER_PROXY_ENTRY;
}

function createDeployConfig(original, env = process.env, appVersion = version, commit = 'unknown', options = {}) {
  const config = parse(original);
  const configPath = options.configPath || defaultConfigPath;
  const renderProxy = isRenderProxyConfig(config, configPath);
  config.vars = config.vars || {};

  // Public origins are derived from each request. Never serialize deployment
  // domains or interpolate upstream origins into the repository template.
  // Existing route bindings managed in Cloudflare remain untouched.
  for (const name of Object.keys(config.vars)) {
    if (/^(?:WORKER_BASE_URL|RENDER_EDGE_PUBLIC_ORIGIN|CF_CUSTOM_DOMAINS|CF_ZONE_NAME)$/.test(name)) {
      delete config.vars[name];
    }
  }

  if (renderProxy) {
    config.vars.RENDER_UPSTREAM_ORIGIN = parseOriginEnv(env, 'RENDER_UPSTREAM_ORIGIN', true);
    const gatewayOrigin = parseOriginEnv(env, 'TVGATE_UPSTREAM_ORIGIN');
    if (gatewayOrigin) config.vars.TVGATE_UPSTREAM_ORIGIN = gatewayOrigin;
    else delete config.vars.TVGATE_UPSTREAM_ORIGIN;
  } else {
    delete config.vars.RENDER_UPSTREAM_ORIGIN;
    delete config.vars.TVGATE_UPSTREAM_ORIGIN;
  }

  config.define = {
    ...(config.define || {}),
    __APP_VERSION__: JSON.stringify(appVersion),
    __APP_COMMIT__: JSON.stringify(commit),
  };
  return config;
}

function validateRenderProxyVars(env, config, configPath = defaultConfigPath) {
  if (!isRenderProxyConfig(config, configPath)) return;
  parseOriginEnv(env, 'RENDER_UPSTREAM_ORIGIN', true);
  parseOriginEnv(env, 'TVGATE_UPSTREAM_ORIGIN');
}

function resolveConfigPath(argvValue) {
  const value = String(argvValue || '').trim();
  if (!value) return defaultConfigPath;
  return path.isAbsolute(value) ? value : path.resolve(process.cwd(), value);
}

let commit = 'unknown';
const injectedCommit = [
  process.env.GIT_COMMIT,
  process.env.GITHUB_SHA,
  process.env.RENDER_GIT_COMMIT,
  process.env.CF_PAGES_COMMIT_SHA,
  process.env.VERCEL_GIT_COMMIT_SHA,
]
  .map((value) => (value || '').trim())
  .filter((value) => value && value.toLowerCase() !== 'unknown')
  .find(Boolean)
  ?.slice(0, 7) || '';
if (injectedCommit) {
  commit = injectedCommit;
} else {
  try {
    commit = execSync('git rev-parse --short HEAD', { encoding: 'utf-8' }).trim();
  } catch {}
}

function runDeploy() {
  const configPath = resolveConfigPath(process.argv[2]);
  const originalConfig = fs.readFileSync(configPath, 'utf-8');
  let temporaryConfigDir = '';

  try {
    checkAdminInlineScripts();

    const config = createDeployConfig(originalConfig, process.env, version, commit, { configPath });
    validateRenderProxyVars(process.env, config, configPath);
    const relativeMain = String(config.main || '').replace(/\\/g, '/');
    if (!relativeMain || path.isAbsolute(relativeMain)) {
      throw new Error('wrangler config main must be a relative entry point');
    }

    const absoluteMain = path.resolve(path.dirname(configPath), relativeMain);
    temporaryConfigDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tvbox-wrangler-'));
    config.main = absoluteMain.replace(/\\/g, '/');
    const temporaryConfig = path.join(temporaryConfigDir, 'wrangler.generated.toml');
    fs.writeFileSync(temporaryConfig, stringify(config), 'utf-8');
    console.log(`[deploy] Using deployment config ${path.basename(configPath)} (version=${version}, commit=${commit})`);
    execSync(`npx wrangler deploy --config "${temporaryConfig}"`, { stdio: 'inherit' });
  } finally {
    if (temporaryConfigDir) fs.rmSync(temporaryConfigDir, { recursive: true, force: true });
  }
}

if (require.main === module) {
  runDeploy();
}

module.exports = {
  createDeployConfig,
  isRenderProxyConfig,
  parseOriginEnv,
  validateRenderProxyVars,
};
