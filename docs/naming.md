# 命名规范

> 本文件解决什么问题：约定 SkySpan 的仓库名、文件与目录、版本与部署入口的命名口径，保证 README、GitHub About 与本文件三处一致。

## 1. 项目名称

| 项 | 值 | 说明 |
|---|---|---|
| 英文名 | `SkySpan` | 仓库 `ntars/skyspan`，包名 `skyspan`，全小写 |
| 中文名 | 无独立中文名 | 中文文档中直接写 SkySpan |
| 部署站点 | `https://ntars.github.io/skyspan/` | GitHub Pages 项目站 |
| 包名 | `skyspan` | `package.json` 的 `name` 字段 |

## 2. 文件与目录

- 目录名全小写：`src/`、`public/`、`docs/`、`dist/`。
- `src/` 按层分目录，不与具体天体绑定：`core/`（控制、天体力学、星历、地形）、`data/`（常量与数值数据）、`render/`、`shaders/`、`ui/`。
- 源文件用 camelCase 与阶段名一致的英文名（`App.js`、`EarthDetail.js`、`astro.js`、`noise.glsl.js`）；GLSL 着色器以 `.glsl.js` 结尾。
- 文档文件名全小写：`docs/architecture.md`、`docs/naming.md`、`docs/release.md`。
- 不使用外部图片、贴图、字体或模型文件作为资源（硬约束）；唯一静态图标为 `public/icons/icon.svg`。

## 3. 版本与分支命名

- 项目不发布版本号，`package.json` 的 `version` 仅为工具链占位，不作为发布口径。
- 只有 `main` 一个长期分支；功能分支 `feat/<简述>`，修复分支 `fix/<简述>`，从 `main` 切出。
- git tag 与 Release 一律不加，变更以 `git log` 追溯。

## 4. 元数据三处一致

- 仓库描述（英文在前、中文在后，每语 ≤120 字符）：
  `Code-only solar-system visualization testing AI coding: 130 AU overview to Earth surface, zero assets, offline-ready. | 以真实天体数据检验 AI 代码能力的太阳系可视化工程——零素材、全代码，从 130 AU 全景连续缩放到地球球面地表，可离线运行。`
- Topics（20 个，英文小写）：见 README 首屏话题标签行与 GitHub About。

## 相关文件

- 架构说明：[`architecture.md`](./architecture.md)
- 发布与部署：[`release.md`](./release.md)
- 项目入口：[`../README.zh-CN.md`](../README.zh-CN.md) · [`../README.md`](../README.md)
