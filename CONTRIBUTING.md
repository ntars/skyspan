# 参与贡献

## 开发环境搭建

1. Node.js >= 20
2. `git clone https://github.com/ntars/skyspan.git`
3. `cd skyspan && npm install`
4. `npm run dev` → http://localhost:5173

## 分支模型

- `main` 为稳定分支
- 功能开发从 `main` 切 `feat/<简述>` 分支
- 修复从 `main` 切 `fix/<简述>` 分支

## 提交规范

Conventional Commits：

```
feat: 新增冥王星卫星轨迹显示
fix: 修正土星环倾角计算
docs: 补充 DE440 加载说明
perf: 优化小行星带渲染批次
```

## PR 要求

- 变更单一，主题明确
- `npm run build` 通过
- 不引入外部图片/贴图/字体/模型素材（项目硬约束）
- 新增数值数据须在 `THIRD-PARTY.md` 登记来源与许可
- 中文注释与文档

## 行为准则

见 [CODE_OF_CONDUCT.md](./CODE_OF_CONDUCT.md)。

## Issue 模板

建议包含：环境（浏览器/系统/显卡）、复现步骤、预期与实际表现、截图（如需）。
