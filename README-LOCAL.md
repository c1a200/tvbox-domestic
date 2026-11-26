# TVBox 国内独立优选实例

该实例与 Render/CF 部署完全独立，使用本地 SQLite、本地测速和本地输出。

## 运行信息

- 管理后台：`http://127.0.0.1:19010/admin`
- 局域网配置地址：`http://192.168.110.33:19010/`
- 数据目录：`E:\pyprojects\tvbox-domestic\data`
- 日志目录：`E:\pyprojects\tvbox-domestic\logs`

管理密码和上游同步配置保存在 `.env`，该文件不会提交到 Git。

## 上游同步

每次聚合前会只读同步以下配置，任一项同步失败时保留上一次本地快照：

- `https://box.176111.xyz/admin/sources`
- `https://box.176111.xyz/admin/maccms`
- `https://box.176111.xyz/admin/lives`

## 本地托管

本实例不安装开机自启动项。需要使用时由用户手动启动，不使用时可手动停止。

```powershell
# 启动、停止、重启、状态
powershell -ExecutionPolicy Bypass -File .\scripts\local-service.ps1 start
powershell -ExecutionPolicy Bypass -File .\scripts\local-service.ps1 stop
powershell -ExecutionPolicy Bypass -File .\scripts\local-service.ps1 restart
powershell -ExecutionPolicy Bypass -File .\scripts\local-service.ps1 status
```

也可以直接运行 `start-local.cmd` 和 `stop-local.cmd`。

服务的 Node.js 路径可通过 `TVBOX_NODE_EXE` 指定；未指定时会使用 `PATH` 中的
`node`，或回退到常见的 Node.js 安装目录。

## 自动任务

- 每天 `05:00` 执行源聚合（`Asia/Shanghai`）。
- 每天 `05:00` 检查全量频道评估；如与聚合重叠，会等待聚合并排队执行。
- 搜索源质量分级跟随聚合执行，并按自身周期补做全量分级。

全量频道评估会逐条验证直播线路及其 HLS 子播放列表，耗时取决于线路超时数量。
评估期间管理页面和普通下发仍可访问，完成后才会发布新的频道优选结果。
