---
title: "bmad-glab 0.1.0 全量验证、独立评审与 Dogfood 交付结果"
ticket: "19"
source: "GitHub issue #19 / 用户端到端委托"
status: built
review: high
baseline_revision: "9f3feaea449cf0c160bcc6df464a3941270ea39f"
verified_code_revision: "453bac2c6039990d36863299ef4be56e9adb64de"
tea_evidence_revision: "cb1ead8"
ticket_sync_revision: "2a725c0"
---

# bmad-glab 0.1.0 全量验证、独立评审与 Dogfood 交付结果

## 交付结论

bmad-glab 0.1.0 的 GitLab 对标实现、三宿主打包、安装器、GitLab CI 模板、Autopilot、统一 Intake、外部反馈显式接纳、Story 交付闭环、文档与测试已在本地契约边界完成。仓库自身使用 BMAD v7 + bmad-gh 管理：初始交付时 GitHub 上 4 个 epic、15 个 story 全部有 live issue、父子关系、标签、assignee 和 milestone，19 个 issue 与 10 个 milestone 均已关闭；后续 CI/跟踪收尾见 `_bmad-output/ci-github-delivery-result.md`，最终为 20 个 issue、5 个保留 milestone（均已关闭）与 16 个 done 工单。

本次未创建 tag、GitHub Release 或 GitLab Release。真实 GitLab 在线验证不在本机可用环境内，已明确列为 NOT VERIFIED，不用 fake glab 的结果替代在线结论。

## Verification & AC Proof

以下命令在最终干净工作树（以 TEA 证据提交 cb1ead8 为基线）真实执行：

| 命令 / 校验 | 实际结果 |
| --- | --- |
| `npm test` | 15 个测试文件，121 个测试全部通过（46.24s） |
| `npm run check` | Biome 检查 49 个文件通过，0 error |
| `npm run test:host-compat` | passed；Codex、OpenCode v2 注册 14 个目录、BMAD 模块 13 个成员 skill |
| `npm run test:host-adapter` | passed；发现 14 个 skill 目录，0 skipped |
| `npm run test:opencode-v2` | passed；本机 OpenCode v2.6.7 |
| `find skills scripts tests -name '*.mjs' -print0 | xargs -0 -n1 node --check` | 全部 MJS 语法通过 |
| `bash -n skills/bmad-glab-story-sync/assets/commit-sync.sh` | 通过 |
| `uv run _bmad/scripts/resolve_config.py --project-root . --check` | ok=true，0 errors / 0 warnings |
| `uv run _bmad/method/scripts/tickets.py --project-root . status _bmad-output/initiative-bmad-glab` | 15 个 story 均为 done，ready_entries 为空 |
| `uv run _bmad/method/scripts/tickets.py --project-root . trace _bmad-output/initiative-bmad-glab` | 通过 |
| `node skills/bmad-glab-autopilot/scripts/autopilot.mjs --check --strict --policy skills/bmad-glab-autopilot/assets/glab-intake.toml` | ok=true，strict v2，digest c670fcf0…，0 errors |
| `npm pack --dry-run` | bmad-glab@0.1.0，74 个文件，包含全部 skills、host manifests 与 commit-sync.sh |
| `node skills/bmad-glab-story-context/scripts/validate-tea-gate.mjs --project-root . --story 4.3 --run-key story-4.3` | TEA 4.10.3 PASS，source_sha=453bac2c…，trace/stage 全部通过 |
| `npm run release:check` | ok=true，status=passed，worktree.clean=true，版本声明全部 0.1.0，tag v0.1.0 不存在 |

### AC / OKR 对照

| 目标 | 证据与结论 |
| --- | --- |
| OKR-1：13 个 skill GitLab 对标 | 13 个成员 skill + `bmod-bmad-glab` 均在 `skills/`；三宿主发现、BMAD routing schema 与 npm 打包通过 |
| OKR-2：issue-first 与跨项目安全 | `repo-ops.test.mjs`、`sync.test.mjs`、`hardening.test.mjs` 覆盖双向项目边界、专用 token、跨项目 closing reference、closed_by/fallback 合并证明与旧 MR 过期拒绝 |
| OKR-3：手工交付闭环 | `manual-delivery.test.mjs`、`init-tea.test.mjs` 覆盖 Build guards、Open MR、MR Check、Sync/Content Sync、TEA gate、真实临时 Git 仓库 |
| OKR-4：默认 Autopilot / Intake | `autopilot-core.test.mjs`、`autopilot-consume.test.mjs` 覆盖 v2 策略、assist/hitl 授权、lease 复核、TEA preflight、auto-merge、日上限、隔离模型、CI 工单持久化 |
| OKR-5：外部反馈显式接纳 | `feedback-acceptance.test.mjs` 与 hardening 用例覆盖四模板、项目/组角色、隔离模型、哈希、锁内重验、epic/backlog 接纳与来源隔离 |
| OKR-6：文档、验证、发布边界 | README/docs/docs.capability-matrix、host gates、TEA 4.10.3 证据、release:check 与 GitHub dogfood 全部收口 |

## Review

### 评审执行方式

按 review=high 尝试了四个独立角度：控制流/移除行为、跨文件/跨区域契约、测试缺口、风险与安全，并追加一次 fresh gap sweep。首先启动了未继承作者上下文的只读 reviewer（fork_turns=none）；该子代理在初始化时仅返回仓库规则问候，未接收实际评审任务，因此其结果未被计入。

在前述 harness 限制下，回退到角色限定的只读 Codex subagent（fork_turns=all，继承当前会话上下文，但仍为独立 agent 执行），并保留每个 reviewer 的完整输出：

| Reviewer / 角色 | 目标 / fallback | 检查范围（Checked） | 结果 |
| --- | --- | --- | --- |
| review_all_test | Codex subagent，继承当前模型（fallback 自 cold control） | 控制流、验证门禁、TEA/安装器/同步/消费回归 | CONFIRMED 项：格式化/测试断言已修复；`consume --issue` 截断、关闭 issue 日上限、TEA matrix/未跟踪源码、legacy backfill 元数据、Ops dry-run、comment 脱敏、commit ci.skip 全部修复 |
| review_cross_all | 同上 | 三宿主、BMAD routing、CI 模板、token/环境隔离、反馈 epic leaf、profile 优先级、类型别名、adopt-v2、Git argv | 10 个 CONFIRMED + 1 个 PLAUSIBLE；全部修复并补回归测试 |
| review_risk_all | 同上 | 权限、租约/并发、auto-merge、反馈接纳、TEA、密钥隔离、CI 持久化、合并证明 | CONFIRMED/PLAUSIBLE 全部处理；CI 持久化、TEA preflight、custom API key、lease recheck、跨项目/旧 MR proof、artifact symlink、observe 只读、marker 前缀锚定均修复 |
| gap_sweep_final | fresh gap sweep（fallback 为继承上下文） | 修复后最终工作树与验证缺口 | 4 个代码缺陷（过期 lease 释放、未授权 preflight、官方 epic test-design/progress、完整 CI 模板漂移）与交付前置项全部修复 |

### 缺陷判定与处置

- **CONFIRMED / PLAUSIBLE：** 上述各轮发现均已落实为代码修复、测试或交付动作；最终无未处理的 CONFIRMED 缺陷。
- **REFUTED / 已失效：** review_all_test 早期的“当前未格式化”“安装器 policy 断言不一致”属于修复过程中的瞬时状态；最终 `npm run check` 与 121 测试通过，不再成立。
- **PLAUSIBLE 安全项（Git argv token）：** 已改为 0600 临时 `GIT_ASKPASS` 或环境变量，token 不再出现在远程 URL/命令行；错误输出仍有脱敏。

### 残余风险与 NOT VERIFIED

- 真实 GitLab.com/Self-Managed 的 API 权限、项目/组继承成员接口、Pipeline/JOB 行为、MR merge API 与 closing reference 未在线验证（本机无 glab / GitLab 项目 / 凭据）。
- 真实 GitLab Runner 的受保护变量、CI_JOB_TOKEN/Project Access Token 推送、schedule/webhook/trigger 端到端行为未在线验证。
- 真实模型 provider 网络响应、速率限制与峰谷计费未在线验证；测试仅使用 mock response 与 fake Codex。
- OpenCode v2.6.7 二进制版本回归通过，但未覆盖真实交互式 UI 中的手工加载体验。
- cold reviewer 在 fork_turns=none 模式下未收到任务，因此未达到完全隔离的 cold context；已由四个角色限定只读 reviewer 与 fresh gap sweep 回退覆盖，并在此明确记录。

## Capability Matrix Summary

| 能力域 | bmad-glab 实现 | 核心验收 |
| --- | --- | --- |
| 13 个 skill / 三宿主 | `skills/` 唯一事实源；Codex/OpenCode v2/BMAD module | 14 目录发现、13 成员、host-compat/host-adapter/opencode-v2 通过 |
| Issue-first / 双项目边界 | GitLab store、issueProject/codeProject、links、milestones、状态映射 | repo-ops、sync、hardening 跨项目/错配测试 |
| 手工交付闭环 | Build guards、Open MR、Review、MR Check、Sync/Content Sync、TEA | manual-delivery、init-tea、sync、hardening |
| CI 与触发 | MR/schedule/API/trigger、240m 超时、webhook relay、commit-sync、ci.skip | installer/hardening/webhook-release |
| Autopilot / Intake | v2 policy、reducer、lease、triage、explicit feedback、consume/auto-merge | autopilot-core/consume/feedback/hardening |
| 文档 / 打包 / 治理 | 中文 docs、能力矩阵、AGENTS、release-check、GitHub dogfood | docs/packaging/release-check/GitHub closed state |

## Delivery Notes

- 本地工单树：`_bmad-output/initiative-bmad-glab/` 由 BMAD v7 Method 管理；15 个 story 的 `tracker_status` 已镜像为 done。
- TEA 证据：`_bmad-output/test-artifacts/{test-design,automate,test-review,trace}`，绑定 source SHA 453bac2c…；后续仅有 `_bmad-output/` 状态/证据提交。
- 代码提交：c6d487f（硬化和功能修复）、453bac2（最终 TEA 门禁）、cb1ead8（TEA 证据绑定）、2a725c0（工单 done 镜像）。
- GitHub 跟踪（初始交付）：19 个 issues 全部关闭，10 个 milestones 全部关闭；后续收尾删除 M1–M5 空 milestone、新增并关闭 #20，最终保留 #6–#10 五个有真实 issue 关联的 milestones，详见 `_bmad-output/ci-github-delivery-result.md`。
- 发布边界：未执行 tag、GitHub Release 或 GitLab Release；版本保持 0.1.0。

## Result JSON

```json
{
  "result": "bmad-glab 0.1.0 完整 GitLab 对标实现、验证、评审与 GitHub dogfood 交付完成",
  "status": "built",
  "changed_files": [
    "docs/",
    "scripts/",
    "skills/",
    "tests/",
    "vitest.config.mjs",
    "_bmad-output/initiative-bmad-glab/",
    "_bmad-output/test-artifacts/",
    "_bmad-output/full-validation-review-delivery-result.md"
  ],
  "blocked_reason": null,
  "unverified_risks": [
    "真实 GitLab.com/Self-Managed 在线 API、Runner、Pipeline、webhook 与权限未在线验证；本机无 glab/GitLab 凭据",
    "真实模型 provider 网络响应与计费行为未在线验证；测试使用 mock/fake Codex",
    "OpenCode v2.6.7 版本回归通过，但未验证真实交互式 UI 加载体验",
    "cold reviewer 的 fork_turns=none 初始化未接收任务，已用角色限定只读 reviewer 与 fresh gap sweep 回退"
  ]
}
```
