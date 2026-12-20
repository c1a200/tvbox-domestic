// 独立 Cloudflare Worker：把任意已绑定域名的请求转发到 Render 上游。
// 公开域名完全由 Worker 的 Custom Domain / Route 绑定决定，不在代码或配置中登记。

import {
  handleRenderEdgeRequest,
  warmRenderUpstream,
  warmTvgateUpstream,
} from './core/render-edge-proxy';

interface RenderProxyEnv {
  RENDER_UPSTREAM_ORIGIN?: string;
  TVGATE_UPSTREAM_ORIGIN?: string;
}

export default {
  async fetch(request: Request, env: RenderProxyEnv, ctx: ExecutionContext): Promise<Response> {
    return handleRenderEdgeRequest(request, ctx, {
      upstreamOrigin: env.RENDER_UPSTREAM_ORIGIN,
    });
  },

  async scheduled(_event: ScheduledEvent, env: RenderProxyEnv, ctx: ExecutionContext): Promise<void> {
    const tasks: Promise<unknown>[] = [warmRenderUpstream({ upstreamOrigin: env.RENDER_UPSTREAM_ORIGIN })];
    if (env.TVGATE_UPSTREAM_ORIGIN) {
      tasks.push(warmTvgateUpstream({ upstreamOrigin: env.TVGATE_UPSTREAM_ORIGIN }));
    }

    for (const [index, task] of tasks.entries()) {
      ctx.waitUntil(task.then((ready) => {
        if (!ready) {
          const label = index === 0 ? 'Render origin' : 'TVGate origin';
          console.warn(`[scheduled] ${label} warmup failed`);
        }
      }));
    }
  },
};
