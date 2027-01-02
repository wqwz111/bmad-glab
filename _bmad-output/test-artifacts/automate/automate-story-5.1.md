# Test Automation Evidence: Story 5.1

**Run key:** story-5.1  
**Source commit:** 5adb5b1da6b609792c9287caed73b7ed43b3d768  
**Status:** Completed

## Automated Execution

| Check | Result |
| --- | --- |
| `npx vitest run tests/bmad-glab/online-smoke.test.mjs` | 15/15 通过：门控、脱敏、Git 凭据隔离、默认分支、状态聚合、Colab 子进程代码、变量探针、job log 输出解析、blocked-by 分类、工作区清理与进程组超时 |
| `npx vitest run tests/bmad-glab/ci-runner-push.test.mjs` | 3/3 通过：Runner `insteadOf/extraHeader` 重写对照、真实本地 HTTP 认证请求无 `Job-Token`/credential helper 泄漏 |
| `npx vitest run tests/bmad-glab/manual-delivery.test.mjs` | 12/12 通过：包括 MR 创建遇 `source_branch does not exist` 的有界重试 |
| `npx vitest run tests/bmad-glab/sync.test.mjs` | 11/11 通过：包括 GitLab 尾随换行规范化与 version-1 内容状态重基线 |
| `npx vitest run tests/bmad-glab/webhook-release.test.mjs` | 13/13 通过：包括真实 issue/note hook 形状、非法 IID 拒绝、Story 5.1 release 命令与 trace coverage fail-closed |
| `npm run check` | 通过：Biome 检查 54 个文件，0 error |
| `npm test` | 通过：18 个测试文件、151 个测试全部通过（44.59s） |
| `npm run test:host-compat` | 通过：Codex、OpenCode v2（14 个注册项）、BMAD 模块（13 个成员 skill） |
| `npm run test:host-adapter` | 通过：14 个 skill 目录，0 skipped，0 problems |
| `npm run test:opencode-v2` | 通过：本机 OpenCode v2.6.7 |
| BMAD config check | `resolve_config.py --check`：0 errors / 0 warnings |
| Ticket tree | `tickets.py status` 与 `node scripts/ticket-trace-check.mjs`：trace clean，OKR-6 映射到 Epic 5 与全部子项 |
| Autopilot policy | `autopilot.mjs --check --strict --policy skills/bmad-glab-autopilot/assets/glab-intake.toml`：policy v2，0 errors |
| Packaging dry-run | `npm pack --dry-run`：`bmad-glab@0.1.0`，74 个文件 |
| 真实 GitLab 在线 smoke | 第 20 轮：`ok=true`、`status=passed_with_limitations`，2027-01-02T01:26:58.358Z 至 01:38:06.859Z，42 个检查（39 passed + 3 not_verified） |

## Online Verification Proof

- GitLab CE 19.7.0（revision `cbde02dd50b`，Free plan），标准 `glab 1.141.0 (891223a45)` 与 REST API v4。
- 最终资源根组：`bmad-glab-online-mydqreie`（id 173）；issueProject id 39 `bmad-glab-online-mydqreie/planning/issues`；codeProject id 40 `bmad-glab-online-mydqreie/delivery/code`。
- 最终 Runner id 18（`bmad-glab-online-mydqreie-runner`，online）；主 MR #1 合并提交 `198a6e6e16ab66213e6b7f937a8134b1292633ac`；主 issue #4 于 `2027-01-02T01:32:19.142Z` 关闭。
- 关键 Pipeline：187（main green）、188（非保护分支变量探针）、190（主 MR green）、194（intentional failed）、196（manual pending/timeout）、198（PAT push success）、199（CI_JOB_TOKEN 策略拒绝）、201（trigger）、202（schedule）、203（webhook trigger）。
- 真实 job 日志：`UNPROTECTED_BRANCH_PROTECTED_VAR_PRESENT=no`、`UNPROTECTED_BRANCH_PUBLIC_VAR_PRESENT=yes`、`PAT_SELF=200`、`SMOKE_PUSH_TOKEN_LEN=53`、`CI_JOB_TOKEN_PUSH=rejected`；无 token 明文。
- 模型：`deepseek-flash` 在 run20 返回 `bug` proposal 并成功写回，耗时 3791ms，`key_absent=true`；历史畸形响应分别记录为 `model_failed`，无密钥泄漏。
- OpenCode：`2.6.7`，自动 TUI 启动、加载 `.opencode/plugins/bmad-glab.js` 并完成 14 项插件协调；人工视觉检查为唯一可选手工项。
- 清理：`local_temp_workspace=removed`、`webhook_relay=stopped`、`webhook_tunnel=stopped`；GitLab 临时资源与主 cloudflared 按约定保留。

## RED Baseline and Defects

真实在线迭代与四路独立评审在基线/中间提交上观察到以下 RED 证据，随后均以失败测试或真实在线失败报告固定并修复：

1. run13：检查详情覆盖规范 `status`（issue #26）。
2. run14：受保护变量探针输出空值而非 `no`，导致真实 Pipeline 检查失败。
3. run15：Helper `EXIT` trap 引用函数局部变量，新执行器下报 `token_file: unbound variable`。
4. run16：Git push 后 MR API 短暂报 `source_branch does not exist`。
5. run18：quick tunnel DNS 在 20 秒内未就绪；扩展为 120 秒等待后后续运行通过。
6. 最终 gap sweep 发现 job log 命令回显与真实输出标记碰撞、helper Runner PID 清理错误、release/CI 未门禁 trace coverage 与证据计数偏差；均在 `5adb5b1` 修复并由 run20 重新验证。

## Test Boundary

默认 `npm test` 与 CI 测试执行不访问真实 GitLab 或模型端点，也不需要对应凭据。真实在线结论只来自 run20 的 `glab`/REST v4、shell Runner、真实 Pipeline 与真实 DeepSeek 调用；CE Free 不支持的 blocking issue link、CI_JOB_TOKEN 推送策略与未执行完整长时 Codex consume 循环均在结果文档中保留限制标记。
