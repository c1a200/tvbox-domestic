const fs = require('fs');
const path = require('path');
const { parse, stringify } = require('smol-toml');

const root = path.resolve(__dirname, '..');
const {
  createDeployConfig,
  isRenderProxyConfig,
  validateRenderProxyVars,
} = require('./deploy');

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function expectError(fn, expected, message) {
  let caught = null;
  try {
    fn();
  } catch (error) {
    caught = error;
  }
  assert(caught instanceof Error, message + ' must throw');
  assert(caught.message.includes(expected), message + ' must explain the invalid input');
  return caught;
}

// The domestic deployment does not ship Cloudflare templates. Exercise the
// shared deploy-config helper with minimal fixtures shaped like those templates.
const mainSource = `
name = "tvbox-source-aggregator"
main = "src/cf-entry.ts"

[vars]
SPEED_TIMEOUT_MS = "5000"
`;
const proxySource = `
name = "tvbox-render-proxy"
main = "src/cf-render-proxy-entry.ts"
`;

(async () => {
  const mainConfig = createDeployConfig(mainSource, {
    WORKER_BASE_URL: 'https://must-not-be-read.example',
    RENDER_UPSTREAM_ORIGIN: 'https://must-not-be-injected.example',
    TVGATE_UPSTREAM_ORIGIN: 'https://must-not-be-injected.example',
  }, '1.2.3', 'abc1234', { configPath: path.join(root, 'wrangler.toml') });

  assert(mainConfig.routes === undefined, 'main Worker template must not overwrite Cloudflare route bindings');
  assert(!('WORKER_BASE_URL' in mainConfig.vars), 'main Worker must ignore old public URL variables');
  assert(!('RENDER_UPSTREAM_ORIGIN' in mainConfig.vars), 'main Worker must not receive Render upstream vars');
  assert(!('TVGATE_UPSTREAM_ORIGIN' in mainConfig.vars), 'main Worker must not receive gateway vars');
  assert(mainConfig.vars.SPEED_TIMEOUT_MS === '5000', 'main Worker must keep unrelated template vars');
  assert(mainConfig.define.__APP_VERSION__ === '"1.2.3"', 'main Worker must inject app version');
  assert(mainConfig.define.__APP_COMMIT__ === '"abc1234"', 'main Worker must inject app commit');

  const customRoutes = `
name = "custom"
main = "src/cf-entry.ts"
routes = [{ pattern = "one.example", zone_name = "example", custom_domain = true }]
`;
  const routed = createDeployConfig(customRoutes, {}, '1.2.3', 'abc1234', {
    configPath: path.join(root, 'wrangler.toml'),
  });
  assert(routed.routes?.length === 1 && routed.routes[0].pattern === 'one.example',
    'deployment must preserve existing template route bindings when present');

  for (const name of ['WORKER_BASE_URL', 'CF_CUSTOM_DOMAINS', 'CF_ZONE_NAME', 'RENDER_EDGE_PUBLIC_ORIGIN']) {
    const env = { [name]: 'https://example.invalid' };
    const config = createDeployConfig(mainSource, env, '1.2.3', 'abc1234', {
      configPath: path.join(root, 'wrangler.toml'),
    });
    assert(config.routes === undefined && !(name in config.vars),
      'obsolete deployment variable must be ignored: ' + name);
  }

  const proxyConfigPath = path.join(root, 'wrangler.render-proxy.toml');
  assert(isRenderProxyConfig(parse(proxySource), proxyConfigPath),
    'dedicated Render proxy config must be recognized');
  assert(!isRenderProxyConfig(parse(mainSource), path.join(root, 'wrangler.toml')),
    'main Worker config must not be recognized as Render proxy');

  const proxyConfig = createDeployConfig(proxySource, {
    RENDER_UPSTREAM_ORIGIN: 'https://origin.example/',
    TVGATE_UPSTREAM_ORIGIN: 'https://gateway-origin.example/',
    WORKER_BASE_URL: 'https://must-not-be-read.example',
    RENDER_EDGE_PUBLIC_ORIGIN: 'https://must-not-be-read.example',
  }, '1.2.3', 'abc1234', { configPath: proxyConfigPath });
  assert(proxyConfig.routes === undefined, 'Render proxy must not pin a public domain');
  assert(proxyConfig.vars.RENDER_UPSTREAM_ORIGIN === 'https://origin.example',
    'Render proxy must normalize and inject the Render upstream');
  assert(proxyConfig.vars.TVGATE_UPSTREAM_ORIGIN === 'https://gateway-origin.example',
    'Render proxy must normalize and inject the optional gateway upstream');
  assert(!('WORKER_BASE_URL' in proxyConfig.vars) && !('RENDER_EDGE_PUBLIC_ORIGIN' in proxyConfig.vars),
    'Render proxy must not register a public URL');

  const noGateway = createDeployConfig(proxySource, {
    RENDER_UPSTREAM_ORIGIN: 'https://origin.example',
  }, '1.2.3', 'abc1234', { configPath: proxyConfigPath });
  assert(!('TVGATE_UPSTREAM_ORIGIN' in noGateway.vars),
    'gateway upstream must be omitted when its secret is not configured');

  let missingError;
  try {
    createDeployConfig(proxySource, {}, '1.2.3', 'abc1234', { configPath: proxyConfigPath });
  } catch (error) {
    missingError = error;
  }
  assert(missingError instanceof Error && missingError.message.includes('RENDER_UPSTREAM_ORIGIN'),
    'Render proxy deployment must require its upstream secret');
  assert(!String(missingError.message).includes('https://'), 'missing-secret errors must not include upstream values');

  for (const invalid of [
    '',
    'not-a-url',
    'ftp://origin.example',
    'https://origin.example/path',
    'https://origin.example?query=1',
    'https://user:secret@origin.example',
  ]) {
    const error = expectError(
      () => createDeployConfig(proxySource, { RENDER_UPSTREAM_ORIGIN: invalid }, '1.2.3', 'abc1234', {
        configPath: proxyConfigPath,
      }),
      'RENDER_UPSTREAM_ORIGIN',
      'invalid Render upstream',
    );
    if (invalid.includes('secret')) {
      assert(!error.message.includes('secret'), 'validation errors must not echo credentials');
    }
  }

  const validProxy = parse(proxySource);
  validateRenderProxyVars({ RENDER_UPSTREAM_ORIGIN: 'https://origin.example' }, validProxy, proxyConfigPath);
  validateRenderProxyVars({}, parse(mainSource), path.join(root, 'wrangler.toml'));

  // Externally generated TOML must be parseable with the absolute entry path.
  const generated = createDeployConfig(proxySource, { RENDER_UPSTREAM_ORIGIN: 'https://origin.example' },
    '1.2.3', 'abc1234', { configPath: proxyConfigPath });
  generated.main = path.resolve(root, 'src/cf-render-proxy-entry.ts').replace(/\\/g, '/');
  assert(parse(stringify(generated)).vars.RENDER_UPSTREAM_ORIGIN === 'https://origin.example',
    'temporary deployment config must round-trip upstream variables');

  console.log('regression: deploy config checks passed');
})().catch((error) => {
  console.error(error && error.stack ? error.stack : error);
  process.exit(1);
});
