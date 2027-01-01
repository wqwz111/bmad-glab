---
runScope: story
runKey: story-5.1
workflowStatus: completed
totalSteps: 5
stepsCompleted:
  - step-01-detect-mode
  - step-02-load-context
  - step-03-risk-and-testability
  - step-04-coverage-plan
  - step-05-generate-output
lastStep: step-05-generate-output
nextStep: ''
lastSaved: '2027-01-01'
---

# Test Design: Story 5.1 — 真实 GitLab 在线验证与 v0.1.0 遗留项收口

**Date:** 2027-01-01  
**Author:** BMAD TEA 4.10.3 / bmad-glab delivery  
**Status:** Approved

## Executive Summary

本测试设计验证 bmad-glab v0.1.0 在临时真实 GitLab CE 19.7.0（Free plan）上的在线行为，同时保证默认本地测试与 CI 仍完全离线。测试分为离线契约门禁、真实 GitLab 资源/API/CI/Runner/Autopilot 在线 smoke、真实模型与宿主评估、隔离 cold review 和最终交付门禁。

## Risk Summary

| Risk ID | Risk | Score | Priority | Mitigation / Test |
| --- | --- | --- | --- | --- |
| R-5-1 | 在线脚本被默认测试误触发或访问网络 | 9 | P0 | 环境变量门控；默认 `npm test` 缺少门禁时必须跳过/不联网；离线契约测试断言 |
| R-5-2 | 真实 token 或模型密钥泄漏到输出/报告 | 10 | P0 | 凭据仅从 0600 文件/环境读取；所有输出脱敏；在线结果与 TEA secret 扫描 |
| R-5-3 | fake glab 结论冒充真实 GitLab 结果 | 10 | P0 | 在线 smoke 只使用真实 `glab api`/REST；证据记录真实 host、IID、时间和状态；失败如实记录 |
| R-5-4 | 嵌套 namespace、跨项目 issue/code 边界或令牌越权未隔离 | 9 | P0 | 创建嵌套组与分离项目；issue/code/sync 独立最小作用域 token；验证正向与越权 403/404 |
| R-5-5 | MR closing/merged proof 或关闭时间新鲜度误判 | 9 | P0 | 真实跨项目 MR merge；真实 merged proof 通过；手工关闭无 MR 的 issue `needs_decision`；注入过期 `closed_at` 检查守卫 |
| R-5-6 | Pipeline 五态/超时映射错误 | 9 | P0 | 真实 green/failed/manual-pending/no-CI MR 与等待超时；断言 `green/failed/pending/timeout/no-checks` |
| R-5-7 | Runner 变量、受保护变量或推送凭据行为被夸大 | 8 | P0 | 安装 shell Runner；在受保护/非受保护分支验证变量可见性；验证 CI_JOB_TOKEN 或 Project Access Token 的实际推送结果并记录限制 |
| R-5-8 | Auto-merge 守卫漏检路径、可信作者、Pipeline、head 或 merge sha | 10 | P0 | 真实 MR/API 数据调用产品守卫，测试错误 sha 拒绝与正确 sha 合并；受控单步 auto-merge 关闭/回写；负向路径/作者/CI/head |
| R-5-9 | 真实模型调用泄漏密钥或失败处理错误 | 8 | P0 | 真实 DeepSeek 最小请求；隔离环境拒绝 GitLab token；无效 key/超时失败不泄露；schema/hash 校验 |
| R-5-10 | 文档把局部在线 smoke 夸大为全部生产环境已验证 | 8 | P1 | README/capability/testing/result 明确已验证范围、环境版本与剩余未验证项 |

## Test Approach

- **离线契约测试：** 新 `tests/bmad-glab/online-smoke.test.mjs` 验证脚本默认门控、未启用时不联网、输出脱敏、必需阶段名称、文档边界和 TEA/CI 引用。
- **真实资源测试：** 在线脚本用 root 管理凭据创建隔离组/子组/项目/令牌/Runner，之后仅通过最小作用域令牌验证权限边界。
- **真实产品边界：** 调用 `resolveRepositoryContext`、`gitlab-ops`、`openMergeRequest`、`checkMergeRequestCi`、`verifyMergedMrProof`、`syncGitLabStatus`、`syncIssueContent`、`buildAutopilotPlan`、`consumeAutopilot` 等真实入口。
- **真实 CI/Runner：** 在 Colab 安装并启动 shell Runner，创建真实 Pipeline、变量、schedule/trigger/webhook（可行时）。
- **遗留项验证：** 最小 DeepSeek 请求、OpenCode v2 `plugin list`/非交互加载评估、非 `/tmp` 独立 `CODEX_HOME` 只读 cold review。
- **最终门禁：** TEA test-review/trace/gate、全量本地检查、GitHub Actions CI/OpenCode Host Regression 与 GitHub issue/milestone 收口。

## Acceptance Plan

| Requirement | Tests / Evidence | Pass Condition |
| --- | --- | --- |
| REQ-ONLINE-01 | `tests/bmad-glab/online-smoke.test.mjs`、脚本 `--help`/无门禁运行 | 默认离线、显式门控、JSON 脱敏、无凭据输出 |
| REQ-ONLINE-02 | 在线阶段 `resource-setup`、`token-isolation` | 嵌套组与双项目存在；issue/code/sync 越权请求被拒 |
| REQ-ONLINE-03 | `control-plane`、`issue-links`、`status-mapping` | labels/milestone/links/status/ticket mirror 真实通过 |
| REQ-ONLINE-04 | `cross-project-mr`、`merged-proof`、`sync`、`content-sync` | closing ref、head、merge sha、proof、noop/update/conflict 真实通过 |
| REQ-ONLINE-05 | `runner`、`pipeline-states`、`variables`、`triggers` | Runner 执行；四态+timeout；变量/触发结果按实际记录 |
| REQ-ONLINE-06 | `autopilot-guards` | lease、assist/hitl、路径/作者/CI/head/merge sha 守卫与受控合并真实通过或明确限制 |
| REQ-ONLINE-07 | `model-provider` | 真实最小请求结果、耗时、无泄漏；失败/超时路径已验证 |
| REQ-ONLINE-08 | `opencode-v2` | 非交互加载结论或唯一人工步骤记录 |
| REQ-ONLINE-09 | `cold-review` | 独立 CODEX_HOME、只读 sandbox、结果与限制记录 |
| REQ-ONLINE-10 | 文档、TEA、全量检查、Actions run、issue/milestone | 全部门禁通过并留证，GitHub 状态收口 |

Verify: 运行 `npm run check`、`npm test`、`npm run test:host-compat`、`npm run test:host-adapter`、`npm run test:opencode-v2`、`npm run release:check`、BMAD validators 与 `BMAD_ONLINE_GITLAB=1 node scripts/online/gitlab-smoke.mjs`，并记录真实 GitLab 证据与最新 Actions run。
