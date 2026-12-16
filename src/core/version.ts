declare const __APP_VERSION__: string;
declare const __APP_COMMIT__: string;

function resolveCommit(...candidates: Array<string | undefined>): string {
  for (const candidate of candidates) {
    const normalized = (candidate || '').trim();
    if (normalized && normalized.toLowerCase() !== 'unknown') {
      return normalized.slice(0, 7);
    }
  }
  return 'unknown';
}

const buildCommit = typeof __APP_COMMIT__ !== 'undefined' ? __APP_COMMIT__ : '';
const runtimeEnv = (globalThis as {
  process?: { env?: Record<string, string | undefined> };
}).process?.env;

export const APP_VERSION: string = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : 'dev';
export const APP_COMMIT: string = resolveCommit(
  buildCommit,
  runtimeEnv?.RENDER_GIT_COMMIT,
  runtimeEnv?.GIT_COMMIT,
);
