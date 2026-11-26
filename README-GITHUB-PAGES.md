# GitHub Pages 静态发布

本仓库的 `docs/` 是国内独立实例生成的静态快照，供 TVBox 应用端直接读取。

## 应用端配置

```text
https://c1a200.github.io/tvbox-domestic/config.json
```

不要填写仓库地址或 `index.html` 页面。

## 更新静态快照

本地服务运行时，在项目根目录执行：

```powershell
npm run publish:pages
```

脚本会从 `http://127.0.0.1:19010/` 读取当前聚合配置，并完成以下处理：

- 固化全部直播入口为 `docs/live/*.txt`
- 固化配置引用的本地 JAR 为 `docs/jars/*.jar`
- 将配置内的本地服务地址改写为 GitHub Pages 地址
- 剔除依赖失效 JAR 的站点
- 生成 `docs/config.json`、`docs/status.json` 和 `docs/index.html`

随后提交并推送 `docs/`，GitHub Pages 会自动更新。

## 说明

GitHub Pages 只负责静态发布，不执行聚合、测速、鉴权或动态图片/媒体代理。源筛选和质量优选仍由国内独立实例完成。
