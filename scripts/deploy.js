const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const { checkAdminInlineScripts } = require('./check-admin-inline-scripts');

const pkgPath = path.join(__dirname, '..', 'package.json');
const wranglerPath = path.join(__dirname, '..', 'wrangler.toml');

const pkg = require(pkgPath);
const version = pkg.version;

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

const originalWrangler = fs.readFileSync(wranglerPath, 'utf-8');

try {
  checkAdminInlineScripts();

  // Remove existing [define] block if present to prevent duplicates
  let newWrangler = originalWrangler.replace(/\[define\][\s\S]*?(?=\n\s*\[|\n\s*\[\[|$)/g, '').trim();
  
  newWrangler += `\n\n[define]\n__APP_VERSION__ = '"${version}"'\n__APP_COMMIT__ = '"${commit}"'\n`;
  
  fs.writeFileSync(wranglerPath, newWrangler, 'utf-8');
  console.log(`[deploy] Injected version=${version} commit=${commit} into wrangler.toml`);
  
  // Run wrangler deploy, forward all stdio
  execSync('npx wrangler deploy', { stdio: 'inherit' });
} finally {
  // Restore original wrangler.toml
  fs.writeFileSync(wranglerPath, originalWrangler, 'utf-8');
  console.log('[deploy] Restored wrangler.toml');
}
