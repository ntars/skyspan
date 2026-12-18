# 发布与部署流程

> 本文件解决什么问题：说明 SkySpan 的上线方式（GitHub Pages 自动部署）、发布前检查与回退方式。本项目不发布版本号，因此没有 tag 与 Release 流程。

## 1. 发布模型

- 本项目只有 `main` 一个版本，不发布语义化版本、不打 tag、不维护 CHANGELOG；每个合入 `main` 的提交即上线版本。
- 上线渠道：`.github/workflows/deploy.yml` 在推送到 `main` 后自动执行 `npm ci && npm run build`，将 `dist/` 发布到 GitHub Pages。
- 线上地址：<https://ntars.github.io/skyspan/>。

## 2. 发布前检查

1. `npm install` 与 `npm run build` 通过，无告警级错误。
2. 不新增任何外部图片、贴图、字体或模型素材（硬约束）。
3. 新增数值数据须在 `THIRD-PARTY.md` 登记来源与许可。
4. 缩放连续性、离线可用性（Service Worker 缓存）与历表算例比对未被破坏。
5. 提交信息符合 Conventional Commits，单一主题。

## 3. 部署步骤

1. 向 `main` 推送或合并 PR。
2. 在 Actions 页确认 `Deploy to GitHub Pages` 工作流成功。
3. 访问线上地址核对首页加载、离线缓存与主要交互。

## 4. 回退

- 线上异常：`git revert` 对应提交并推送 `main`，等待工作流重新发布。
- 需要立即下线：在仓库 Settings → Pages 关闭站点，并在 Issue 中记录原因与恢复计划。

## 相关文件

- 命名规范：[`naming.md`](./naming.md)
- 架构说明：[`architecture.md`](./architecture.md)
- 参与贡献：[`../CONTRIBUTING.md`](../CONTRIBUTING.md)
- 第三方声明：[`../THIRD-PARTY.md`](../THIRD-PARTY.md)
