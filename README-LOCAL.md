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

```powershell
# 启动、停止、重启、状态
powershell -ExecutionPolicy Bypass -File .\scripts\local-service.ps1 start
powershell -ExecutionPolicy Bypass -File .\scripts\local-service.ps1 stop
powershell -ExecutionPolicy Bypass -File .\scripts\local-service.ps1 restart
powershell -ExecutionPolicy Bypass -File .\scripts\local-service.ps1 status

# 安装或移除开机自启与局域网防火墙规则（需要管理员权限）
powershell -ExecutionPolicy Bypass -File .\scripts\install-local-autostart.ps1 install
powershell -ExecutionPolicy Bypass -File .\scripts\install-local-autostart.ps1 status
powershell -ExecutionPolicy Bypass -File .\scripts\install-local-autostart.ps1 uninstall
```

也可以直接运行 `start-local.cmd` 和 `stop-local.cmd`。

开机自启任务以 `SYSTEM` 账户运行。安装脚本会把当前 Node.js 的绝对路径保存到
`data\node-path.txt`，避免系统账户找不到用户级 Node.js 安装。

## 自动任务

- 每天 `05:00` 执行源聚合（`Asia/Shanghai`）。
- 每天 `05:00` 检查全量频道评估；如与聚合重叠，会等待聚合并排队执行。
- 搜索源质量分级跟随聚合执行，并按自身周期补做全量分级。

全量频道评估会逐条验证直播线路及其 HLS 子播放列表，耗时取决于线路超时数量。
评估期间管理页面和普通下发仍可访问，完成后才会发布新的频道优选结果。
