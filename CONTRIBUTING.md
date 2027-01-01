# 贡献指南

`bmad-glab` 接受围绕 BMAD v7、GitLab Issues/MR/Pipelines、Codex CLI、OpenCode v2 与 BMAD 模块入口的改进。若本文件与 `AGENTS.md` 不一致，以 `AGENTS.md` 为准。

## 开发前置条件

- Node.js v22+ 与 npm
- Git
- 标准 `glab` CLI（用于真实 GitLab 环境；本地测试不依赖已安装的 `glab`）
- BMAD v7.2.1+、Method 模块与 TEA 4.10.3
- `uv`

本地开发首次验证：

```bash
npm ci
npm run check
npm test
npm run test:host-compat
npm run test:host-adapter
npm run release:check
uv run _bmad/scripts/resolve_config.py --project-root . --check
uv run _bmad/method/scripts/tickets.py --project-root . status
```

## 分支、提交和推送

- 实现分支使用 `story/<epic>.<story>-<slug>` 或 `feat/<slug>`，从最新的 `origin/main` 创建。
- 提交前缀使用 `feat`、`fix`、`test`、`docs`、`chore`、`refactor`。
- 提交只包含当前批次文件；提交前检查 `git diff --check` 与 `git status --short`。
- 本仓库已由用户一次性授权自动提交、推送与更新 GitHub Issue，但仍不得创建 tag 或 GitHub Release。

## 版本一致性

`package.json` 的版本必须与以下文件一致：

- `.codex-plugin/plugin.json`
- `.agents/plugins/marketplace.json`
- `package-lock.json`
- `skills/bmod-bmad-glab/bmod.toml`

初始版本为 `0.1.0`。发布 tag 与 GitHub Release 只由维护者显式执行。

## 文档与产物

- 文档默认简体中文；技术名称、命令、标签、路径和标识符保留原文。
- 长文档放 `docs/`，README 保持入口与导航职责。
- BMAD 产物放在 `_bmad-output/`；本仓库纳入初始化、spec、result、测试证据与 `initiative-bmad-glab/`。
- 任何关于 GitLab 在线状态的陈述必须区分本地 fake/contract 验证与真实 GitLab 验证。

## 测试要求

- 行为测试必须能在真实回归上失败；禁止只靠源码文本匹配代替行为断言。
- GitLab 边界使用 fake `glab` 可执行文件、临时 Git 仓库和本地 HTTP/CLI 契约驱动器。
- 新增或改变命令参数、JSON 输出、标签、状态或安全边界时，同步更新契约测试和文档。
- TEA 产物位于 `_bmad-output/test-artifacts/`，包括 test-design、test-review、trace 与 gate 决策。
- 默认自动化测试只使用 fake `glab`、临时 Git 仓库与契约测试；真实 GitLab、DeepSeek 或 OpenCode 在线验证使用 `BMAD_ONLINE_GITLAB=1` 显式门控并保存脱敏证据。未执行或受环境限制的项目必须在 result 中明确标记未验证，不得写成通过。
