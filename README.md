# TVBox Source Aggregator

将多个 TVBox 配置源合并成一个稳定的聚合地址。自动测速筛选、站点级去重、Spider JAR 智能分配。

支持三种部署方式：**Cloudflare Worker**（免费）、**Docker**（一行命令）、**本地运行**（一键脚本）。

## 功能

- **多源聚合** — 添加多个 TVBox 配置 JSON 地址，自动合并为一个
- **站点去重** — 不同源中的相同站点只保留一份
- **Spider JAR 智能分配** — 自动处理 type:3 站点的 JAR 依赖冲突
- **测速筛选**（可选） — 自动过滤不可达或高延迟的源
- **管理后台** — 网页端添加/删除源，触发刷新
- **定时更新** — 每天自动重新聚合，客户端无感知
- **容错设计** — 聚合失败时保留上次有效缓存

---

## 部署方式一：Docker（推荐）

最简单的部署方式，适合有服务器/NAS 的用户。

### 1. 克隆仓库

```bash
git clone https://gitee.com/tengxiaobao/tvbox-source-aggregator.git
cd tvbox-source-aggregator
```

### 2. 配置环境变量

```bash
cp .env.example .env
```

编辑 `.env`，至少修改 `ADMIN_TOKEN`：

```
ADMIN_TOKEN=你的管理密码
PORT=5678
```

### 3. 启动

```bash
docker compose up -d
```

完成！访问 `http://你的IP:5678/admin` 管理源。

### 常用命令

```bash
docker compose logs -f      # 查看日志
docker compose restart      # 重启
docker compose down         # 停止
docker compose up -d --build  # 重新构建并启动
```

---

## 部署方式二：一键脚本

适合没有 Docker 但有 Node.js 环境的用户（需要 Node.js 18+）。

### 1. 克隆仓库

```bash
git clone https://gitee.com/tengxiaobao/tvbox-source-aggregator.git
cd tvbox-source-aggregator
```

### 2. 一键启动

**Mac 用户**：双击项目目录中的 `start.command` 文件

**Windows 用户**：双击项目目录中的 `start.bat` 文件

**命令行用户**：
```bash
node scripts/start.js
```

首次启动会自动完成：
- 检查 Node.js 版本
- 安装依赖
- 创建数据目录
- 引导配置 `.env`（提示设置管理密码）
- 检查端口是否可用
- 编译并启动服务

### 后台运行

```bash
# 使用 pm2
npm install -g pm2
pm2 start scripts/start.js --name tvbox

# 或使用 nohup
nohup node scripts/start.js > tvbox.log 2>&1 &
```

---

## 部署方式三：Cloudflare Worker

免费，不需要自己的服务器。适合有 Cloudflare 账号的用户。

### 1. 准备环境

- [Cloudflare 账号](https://dash.cloudflare.com/sign-up)（免费）
- Node.js 18+

### 2. 克隆仓库

```bash
git clone https://gitee.com/tengxiaobao/tvbox-source-aggregator.git
cd tvbox-source-aggregator
npm install
```

### 3. 登录 Cloudflare

```bash
npx wrangler login
```

### 4. 创建 KV 存储

```bash
npx wrangler kv namespace create KV
npx wrangler kv namespace create KV --preview
```

将输出的 `id` 和 `preview_id` 填入 `wrangler.toml`。

### 5. 设置密码

```bash
echo "your-admin-password" | npx wrangler secret put ADMIN_TOKEN
```

### 6. 部署

```bash
npm run deploy
```

### 7. 自定义域名（推荐）

Workers 默认的 `*.workers.dev` 域名在部分网络环境下不可直接访问。如果你有托管在 Cloudflare 的域名：

1. 在 Cloudflare DNS 添加记录：`AAAA tvbox 100::` （已代理）
2. 取消 `wrangler.toml` 中 `routes` 的注释，填入你的域名和 Zone ID

---

## 使用

### 添加源

打开管理后台 `http://你的地址/admin`，输入密码登录：

- **添加源**：输入 TVBox 配置 JSON URL，点击 Add
- **删除源**：点击源旁边的 Remove
- **刷新**：点击 Refresh 触发一次聚合

### TVBox 配置

将你的聚合地址填入 TVBox 的接口地址：

```
http://你的地址:5678/
```

### 端点说明

| 端点 | 方法 | 说明 |
|------|------|------|
| `/` | GET | TVBox 配置 JSON（客户端填这个地址） |
| `/status` | GET | 监控仪表盘页面 |
| `/status-data` | GET | 状态数据 JSON |
| `/admin` | GET | 管理后台（密码保护） |
| `/admin/sources` | GET/POST/DELETE | 源管理 API（密码保护） |
| `/refresh` | POST | 手动触发聚合刷新 |

---

## 可选：测速功能

注册 [zbape.com](https://www.zbape.com) 获取免费 API Key。

**Docker / 本地**：在 `.env` 中设置：
```
ZBAPE_API_KEY=your-api-key
```

**Cloudflare Worker**：
```bash
echo "your-api-key" | npx wrangler secret put ZBAPE_API_KEY
```

开启后，每次聚合会自动测速并过滤高延迟源。

---

## 项目结构

```
├── src/
│   ├── core/              # 业务逻辑
│   │   ├── fetcher.ts     # 批量 fetch 配置 JSON
│   │   ├── parser.ts      # 配置规范化
│   │   ├── merger.ts      # 站点级合并引擎
│   │   ├── dedup.ts       # 去重逻辑
│   │   ├── speedtest.ts   # zbape.com 测速 API
│   │   ├── admin.ts       # 管理后台页面
│   │   ├── dashboard.ts   # 监控仪表盘页面
│   │   ├── types.ts       # TypeScript 类型
│   │   └── config.ts      # 配置常量
│   ├── storage/           # 存储抽象层
│   │   ├── interface.ts   # Storage 接口
│   │   ├── kv.ts          # Cloudflare KV 适配
│   │   ├── sqlite.ts      # SQLite 实现
│   │   └── json-file.ts   # JSON 文件降级
│   ├── routes.ts          # HTTP 路由（Hono）
│   ├── aggregator.ts      # 聚合流程编排
│   ├── cf-entry.ts        # Cloudflare Worker 入口
│   └── node-entry.ts      # Node.js 入口
├── scripts/
│   ├── start.js           # 一键启动脚本
│   └── build.js           # Node.js 构建脚本
├── Dockerfile
├── docker-compose.yml
├── .env.example           # 环境变量模板
├── wrangler.toml          # CF Worker 配置
└── package.json
```

## 环境变量

### Render / Node 持久化（可选）

Render 免费实例的文件系统会重置。如果希望保留数据，可以配置独立的 Cloudflare KV：

```env
CF_ACCOUNT_ID=你的 Cloudflare Account ID
CF_KV_NAMESPACE_ID=Render 专用 KV namespace ID
CF_API_TOKEN=你的 API Token
CF_KV_TIMEOUT_MS=2500
```

> **重要**：Render 的 `CF_KV_NAMESPACE_ID` 必须与 Cloudflare Worker
> `wrangler.toml` 中的 namespace ID 不同。两边使用不同 namespace 即可完全独立，
> 不需要在代码中增加 key 前缀。

Render 运行时以本地 SQLite/JSON 为主存储，Cloudflare KV 仅做尽力同步；
KV 超时或不可用不会阻塞 Render 服务。

| 变量 | 说明 | 默认值 |
|------|------|--------|
| `ADMIN_TOKEN` | 管理后台密码（必填） | - |
| `PORT` | 服务端口（Docker/本地） | `5678` |
| `CRON_SCHEDULE` | 定时聚合回退 Cron（服务器本地时区，Docker/Render 为 Asia/Shanghai） | `0 5 * * *` |
| 聚合执行时刻 | 管理页“每天一次”可设置 HH:MM；Render/Node 精确到分钟，Cloudflare 每 2 分钟检查是否到期 | 05:00 |
| `ZBAPE_API_KEY` | zbape.com 测速 API 密钥 | - |
| `REFRESH_TOKEN` | 刷新接口独立 Token | - |
| `SPEED_TIMEOUT_MS` | 源延迟阈值 | `5000` |
| `FETCH_TIMEOUT_MS` | fetch 配置超时 | `5000` |
| `SPEED_TEST_CONCURRENCY` | 站点测速并发数 | `18` |
| `QUALITY_TIMEZONE` | 搜索源质量分级调度时区（IANA 名称） | `Asia/Shanghai` |
| `SPEED_TEST_BUDGET_MS` | 单批站点测速预算 | `140000` |
| `AGGREGATION_TIMEOUT_MS` | 聚合等待上限；超时后后台继续且不重复启动 | `420000` |
| `STARTUP_AGGREGATION_ENABLED` | Render/Node 启动时是否自动聚合 | `true` |
| `STARTUP_AGGREGATION_DELAY_MS` | 无缓存时的启动聚合延迟 | `5000` |
| `STARTUP_AGGREGATION_WARM_DELAY_MS` | 有缓存时的启动聚合延迟 | `600000` |
| `STARTUP_AGGREGATION_MAX_AGE_MS` | 缓存超过该时间才立即聚合 | `86400000` |
| `CF_KV_TIMEOUT_MS` | Render 访问 Cloudflare KV 的超时 | `2500` |
| `CF_KV_DERIVED_SYNC_INTERVAL_HOURS` | Render 派生输出自动同步周期，可显式设为 6 小时 | `24` |
| `LIVE_MAINTENANCE_INTERVAL_HOURS` | CF 常规直播维护周期，可显式设为 6 小时 | `24` |
| `UPSTREAM_SYNC_ENABLED` | 每次聚合前是否从另一个管理后台镜像源清单；源清单以本实例后台为准，默认关闭 | `false` |
| `UPSTREAM_ADMIN_URL` | 可选的上游管理后台地址，仅在开启镜像同步时填写 | - |
| `UPSTREAM_ADMIN_TOKEN` | 可选的上游管理后台令牌，仅在开启镜像同步时填写 | - |
| `UPSTREAM_SYNC_TIMEOUT_MS` | 可选的上游管理请求超时 | `15000` |
| `DATA_DIR` | 数据存储目录（Docker/本地） | `./data` |

Render 的用户设置（包括直播屏蔽）即时尝试同步远程 KV；派生输出先写本地，
同一键默认最多每 24 小时同步一次，每个保留本地数据的实例每天最多同步 120 次。
未同步的最新值保存在本地 outbox，后续自动补传。CF 的常规直播维护默认每 24 小时执行一次。
手动刷新立即执行，不受常规维护周期限制；屏蔽等用户设置仍即时尝试持久化。
管理页聚合周期可直接输入小时数；同步和直播维护变量同样接受 1 到 8760 的任意整数小时，默认 24。
这些限制不等于账号总额度上限，其他部署实例、用户保存和 CF 聚合仍会占用写入额度。
开启上游镜像时，若三个远端列表同时为空且本实例已有源，会保留本地快照，避免误清空。

## License

MIT
