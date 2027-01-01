---
title: "bmad-glab 0.1.0 GitLab 完整对标交付"
ticket: ""
source: "用户端到端委托与 /root/bmad-gh 参考实现"
status: ready-for-dev
review: high
baseline_revision: "9f3feaea449cf0c160bcc6df464a3941270ea39f"
---

# bmad-glab 0.1.0 GitLab 完整对标交付

## Intent

在 `/root/bmad-glab` 交付可安装、可测试、文档清晰的 BMAD v7 GitLab 插件，使 `bmad-gh` 的 13 个 skill 能力、默认 Autopilot、issue-first Intake、模型驱动外部反馈提案与显式接纳、Story/MR/Pipeline 交付闭环、跨项目 issue 源、安装模板、三宿主入口和验证体系均有 GitLab 对应实现。

## Invariants

- **INV-1 — 单一事实源：** Codex CLI、OpenCode v2 与 BMAD v7 模块入口 shall 共用 `skills/` 作为唯一 skill 事实源。
- **INV-2 — GitLab 语义：** 实现 shall 使用标准 `glab` CLI 与 GitLab REST API/CI 契约；不得机械照搬 GitHub sub-issues、Pull Request、Actions 或 `author_association`。
- **INV-3 — Issue/代码边界：** issue、label、milestone、note、link 只写 `issueProject`；branch、worktree、MR、pipeline、merge 只写 `codeProject`；跨项目/跨主机错配须 fail-closed。
- **INV-4 — Issue-first：** 正式 epic/story/spike/bug 工单 shall 先有 live GitLab issue，接纳后本地 BMAD 工单树作为规划工作副本；不得从本地工单静默补建重复 issue。
- **INV-5 — 状态一致：** 已打开的 issue shall 至多保留一个状态标签；`done` 为移除状态标签并关闭，`dropped` 为写入 `dropped` 标签并关闭。
- **INV-6 — 合并证明：** 仅当 `codeProject` 默认分支上的同项目已合并 MR 通过精确 closing reference 关闭 `issueProject` issue 时，自动同步 shall 将工单记为 `done`；人工关闭须显式批准。
- **INV-7 — 密钥隔离：** token 与模型密钥 shall 仅注入所需子进程；STDIO、日志、artifact、issue 正文与提交不得包含密钥；隔离模型分析环境不得获得 GitLab token 或仓库写能力。
- **INV-8 — 默认安全：** 安装模板 shall 保持 `enabled = true`、autopilot `auto`、`auto_merge = false`、require CI green、外部反馈关闭；仓库自身 dogfood 也不启用自动合并。
- **INV-9 — 固定 TEA 门禁：** 支持边界为 BMAD v7.2.1+ 与 TEA 4.10.3；TEA 缺失、版本不符、artifact 越界或 gate 失败须 fail-closed；Autopilot 不得接受手工 waiver。
- **INV-10 — 无在线夸大：** 本机无 `glab` 与 GitLab 凭据；所有 GitLab 边界验证 shall 使用 fake `glab`、临时 Git 仓库和契约测试，并在文档明确未做真实 GitLab 在线验证。
- **INV-11 — 发布边界：** 初始版本 shall 为 `0.1.0`；本次不得创建 tag 或 GitHub/GitLab Release。
- **INV-12 — 中文产物：** BMAD 产物、README、docs 与 issue 进展说明 shall 默认使用简体中文；代码、命令、标识符、路径、分支名、标签与提交类型前缀保持英文。

## Requirements

- **REQ-01 — 工程基线：** 仓库 shall 提供 Node.js 22+ ESM 包、Biome、Vitest、MIT License、版本一致性与只读 release check。
- **REQ-02 — 13 个 skill：** 仓库 shall 提供 `bmad-glab-story-init`、`bmad-glab-story-build`、`bmad-glab-story-open-mr`、`bmad-glab-story-review`、`bmad-glab-story-mr-check`、`bmad-glab-story-sync-content`、`bmad-glab-story-sync`、`bmad-glab-gitlab-ops`、`bmad-glab-story-setup-ci`、`bmad-glab-story-context`、`bmad-glab-feedback-intake`、`bmad-glab-autopilot`、`bmad-glab-story-setup-autopilot`，以及 `bmod-bmad-glab` 模块记录。
- **REQ-03 — GitLab 映射：** Initiative shall 映射为 milestone，Epic 为带 `epic` 标签的 issue，Story/Spike/Bug 为子 issue；父级使用 epic link，依赖使用 `is_blocked_by` link；跨项目使用完整 namespace 路径。
- **REQ-04 — 共享控制面：** `gitlab-core.mjs` 与 `gitlab-ops.mjs` shall 提供仓库解析、API 调用、标签/状态映射、MR head 校验、五态 CI 评估、失败摘要与 JSON 原子动作。
- **REQ-05 — 手动交付闭环：** Story Build/Open MR/Review/MR Check/Sync/Content Sync shall 支持 worktree、branch 命名、TEA gate、MR closing reference、合并证明、冲突检测与 worktree 清理。
- **REQ-06 — CI 触发：** 安装器 shall 提供 GitLab CI 模板，覆盖 MR pipeline、schedule、manual/pipeline trigger 与可选 webhook relay；不得覆盖用户自定义配置。
- **REQ-07 — 默认 Autopilot：** 策略 v2 shall 校验模式、时间窗、模型 profile、租约、路径 guardrails、公开 gate、并发/重试与默认 `auto_merge = false`，并支持 check/plan/audit/consume/handle/summary。
- **REQ-08 — 统一 Intake：** 实现 shall 支持显式类型快速路径、模型 proposal、事件 reducer、评论命令、lease、迁移/convert-labels/backfill 与 strict audit，且不回退关键词分类。
- **REQ-09 — 外部反馈：** 实现 shall 提供四种 GitLab issue 模板、项目/组角色判定、未接纳隔离、模型 proposal、哈希校验、人工显式接纳与接纳后来源隔离。
- **REQ-10 — 自动合并：** 当显式启用时，Autopilot shall 校验可信所有权、默认目标分支、CI 绿灯、非 draft、无冲突、路径 guardrails 和 head SHA，以 `sha` 调用 merge，并在同一次运行关闭 issue、回写 `done`。
- **REQ-11 — 安装器与宿主：** 默认 Autopilot/CI 安装器 shall 幂等、保留既有文件、支持 `--check/--force/--disabled/--enable` 与 symlink 逃逸保护；Codex、OpenCode v2 与 BMAD 模块清单须可安装并加载全部 skill。
- **REQ-12 — 文档与治理：** 仓库 shall 提供精简 README、完整中文 docs、AGENTS.md、CONTRIBUTING.md、能力矩阵与 GitLab 语义说明，并以 GitHub milestones/issues 跟踪 4 个 epic 与 15 个 story。
- **REQ-13 — 验证：** `npm test`、`npm run check`、BMAD 配置与工单校验、TEA gate、宿主契约和 release check shall 真实执行；测试应覆盖 fake `glab`、临时 Git 仓库与失败路径。

## Verification

| ID | Verification | Method |
| --- | --- | --- |
| REQ-01, REQ-11 | 包结构、版本与三宿主加载 | `npm test`、`npm run check`、host contract smoke、`npm run release:check` |
| REQ-02, REQ-12 | skill/文档完整性与中文要求 | skills/packaging/docs tests、文件清单检查 |
| REQ-03, REQ-04 | GitLab 项目解析、链接、状态与 CI 五态 | fake `glab` 契约测试与纯函数边界测试 |
| REQ-05, REQ-06 | 手动交付、同步、CI 安装 | 临时 Git 仓库 E2E、sync/content/installer 测试 |
| REQ-07, REQ-08, REQ-10 | 策略、Intake、租约、命令与自动合并 | autopilot policy/engine 测试与隔离 env 测试 |
| REQ-09 | 外部反馈提案与显式接纳 | feedback pipeline/acceptance 测试、模板结构检查 |
| REQ-13, INV-9 | 全量质量与 TEA 门禁 | `npm test`、`npm run check`、BMAD validators、TEA trace/gate |
| INV-10 | 无在线夸大 | 文档审计与最终报告明确未做真实 GitLab 在线验证 |
