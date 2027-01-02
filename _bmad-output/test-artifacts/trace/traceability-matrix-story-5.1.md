---
runScope: story
runKey: 'story-5.1'
targetType: story
targetId: '5.1'
targetLabel: 'Story 5.1 — 真实 GitLab 在线验证与 v0.1.0 遗留项收口'
---

# Traceability Matrix & Gate Decision — Story 5.1

**Source SHA:** 5adb5b1da6b609792c9287caed73b7ed43b3d768  
**Run:** story-5.1

## Requirement Coverage

| Requirement | Acceptance Evidence | Tests / Tooling | Status |
| --- | --- | --- | --- |
| E05-REQ-01 — 真实 GitLab 控制面 | 嵌套 namespace、双项目、labels/milestones、relates_to、CE Free blocking fail-closed、mirror 全部在线通过 | run20 `nested-namespace-resolution`、`labels-milestones-status-mapping`、`issue-links-*`、`story-store-mirror` | MET |
| E05-REQ-02 — 跨项目交付与同步 | 跨项目 closing reference、MR 创建/更新/head、merge sha、merged proof、freshness、Sync/Content Sync 在线通过 | run20 `cross-project-mr`、`mr-head-assertion`、`merge-sha-guard`、`autopilot-auto-merge-and-proof`、`story-sync-*`、`content-sync-*` | MET |
| E05-REQ-03 — 权限、Runner 与触发 | issue/code/sync token 隔离与 sync 正向写、shell Runner、Pipeline 五态、protected/public 变量、PAT 推送成功、Job Token 策略拒绝、schedule/trigger/webhook 在线通过 | run20 `token-isolation`、`runner-online`、`pipeline-main-*`、`pipeline-state-*`、`runner-*`、`pipeline-trigger`、`pipeline-schedule`、`webhook-relay` | MET |
| E05-REQ-04 — Autopilot 在线守卫 | lease、assist/hitl 命令、路径/可信作者/CI/head/merge sha 守卫、受控 consume 与 auto-merge/关闭回写在线通过 | run20 `autopilot-lease`、`autopilot-assist-hitl-commands`、`autopilot-hitl-gate`、`autopilot-materialize-and-recovery`、`autopilot-*-guard*` | MET |
| E05-REQ-05 — 遗留项、模型与交付 | 真实 DeepSeek 隔离调用、OpenCode 自动加载、独立 CODEX_HOME 四角度评审与 gap sweep、文档/TEA/GitHub 收口全部留证 | `deepseek-model-evidence.json`、`opencode-v2-*`、review 记录、结果文档与 GitHub Actions | MET |

## P0 / P1 Coverage

- **P0:** 真实 GitLab API/命名空间/Token 边界、MR head/merge SHA/merged proof、Pipeline 五态、fail-closed 守卫、密钥隔离、TEA/BMAD 门禁。
- **P1:** Runner 变量、PAT/Job Token 策略、schedule/trigger/webhook、模型失败处理、OpenCode 自动加载、文档与资源清理审计。
- **P2:** 运行时间、人工视觉体验说明与可选环境限制说明。

## Gate Decision

## Gate Decision: PASS

所有 Story 5.1 验收项均有真实执行或明确的离线契约/环境限制证据；最终 run20 为 `ok=true`、`status=passed_with_limitations`（39 passed + 3 not_verified），release/CI 通过 `ticket-trace-check.mjs` 强制校验 trace clean 与 OKR 覆盖。CE Free `blocked_by`、CI_JOB_TOKEN 推送策略、完整长时 Codex consume 循环与 OpenCode 人工视觉检查继续明确标注为限制或人工残余项，未伪造在线通过。
