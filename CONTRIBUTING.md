# Contributing to OpenDict

感谢你对 OpenDict 的关注与贡献！本项目定位为轻巧、本地优先、Mobile-First 的开源雅思词汇学习工具，欢迎提交 Bug 修复、词库解析增强、体验优化与文档改进。

## 开发环境准备

- Node.js 20+（推荐 Node 22）
- `pnpm`（建议使用与 `pnpm-lock.yaml` 一致的版本）

```bash
pnpm install
pnpm dev
```

如需运行端到端测试，首次需安装 Playwright Chromium：

```bash
pnpm exec playwright install chromium
```

## 本地验证流程

提交代码前，请至少运行快速验证；提交 PR 前请确保完整四重门禁全部通过：

```bash
# 快速验证（TypeScript 类型检查 + Vitest 单元测试 + 生产构建）
./scripts/verify.sh --fast

# 完整验证（包含 Playwright Mobile 390x844 & Desktop 1280x800 双视口 E2E）
./scripts/verify.sh
```

## 改动与提交规范

1. **保持本地优先原则**：核心学习、词库管理、导入导出与复习进度不依赖后端账号体系；任何外发请求（如 BYOK AI 或在线词典音频）均须有离线兜底或显式用户配置。
2. **保护用户隐私**：切勿提交 API Key、个人本地路径、`.env` 或测试临时产物；JSON 导出默认不得泄露用户密钥。
3. **兼顾移动端与桌面端**：UI 修改请同时检查 `390×844` 移动端触控布局（含底部安全区）与 `1280×800` 桌面宽屏布局。
4. **Commit 信息**：推荐使用 Conventional Commits 格式（如 `feat:`、`fix:`、`docs:`、`test:`、`chore:`）。
5. **补齐测试**：修改 `src/core/` 核心算法或导入导出逻辑时，请在 `tests/unit/` 添加对应单元测试；涉及关键用户路径变更时请更新 `tests/e2e/app.spec.ts`。

## 提交 Pull Request

- 说明改动背景、复现步骤或解决的问题。
- 附上 `./scripts/verify.sh` 的通过结果。
- 涉及界面调整时，建议附上移动端与桌面端截图。
