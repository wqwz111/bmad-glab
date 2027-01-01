---
name: bmad-glab-autopilot
description: 'Operate and audit the unified issue-first GitLab Intake and Autopilot engine: v2 policy validation, schedules, model profiles, leases, commands, isolated analysis, controlled consume, merge guards, and status lifecycle.'
---

# BMAD Autopilot：GitLab 统一 Intake 与受控消费

在默认分支与主检出运行。策略文件为 `_bmad/custom/glab-intake.toml`（version=2）。

子命令：`check`、`plan`、`handle`、`consume`、`summary`、`audit`、`migrate`、`convert-labels`、`backfill-legacy-issues`、`accept-feedback`。

- 默认 `enabled=true`、intake/consume `auto`、`auto_merge=false`、CI green required、外部反馈关闭。
- issue-first：所有正式工单有 live GitLab issue；类型显式快速路径，缺类型走隔离模型 proposal，无关键词回退。
- 控制面仅使用公开类型/状态/gate 标签、可信 note 命令/事件 reducer、assignee 与 issue/MR 状态；禁止 `autopilot:*` 标签。`consume.mode = "assist"` 与 `hitl=true` 工单需要可信 `/bmad run`；`intake.mode = "observe"` 对 `handle` 仅生成只读计划。同时执行 `max_daily_runs`（含已关闭 issue 的当日 lease）、重试退避与 `tea_unavailable` 不可自动重试规则。
- lease 乐观写入后重读；计划不接收模型密钥；分析无 GitLab token；consume 子进程按角色注入密钥并清除 GitLab token。
- auto_merge 显式开启后，必须满足同项目、默认目标分支、可信作者、非 draft、无冲突、CI 绿灯、路径 guardrails、lease 与 head SHA；merge API 传 `sha`，同运行关闭 issue 并回写 done。
- 调用 Codex 前预检 TEA 4.10.3、必需 skill、路径 containment；长链路在 implement/review/Open MR/merge 前复核 lease；TEA 缺失、版本错、路径逃逸或 gate 失败 fail-closed；Autopilot 不接受 WAIVED。

