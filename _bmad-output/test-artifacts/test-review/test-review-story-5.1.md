# Test Quality Review: Story 5.1

**runKey:** story-5.1  
**targetId:** 5.1  
**source_sha:** 5adb5b1da6b609792c9287caed73b7ed43b3d768

## Executive Summary

Story 5.1 的验证分为默认离线契约套件与显式门控的真实 GitLab 在线 smoke。离线测试覆盖门控、脱敏、Token 隔离、Git 凭据隔离、Runner 重写/HTTP 头、job log 输出解析、webhook IID 与状态码、MR 创建重试、TEA 发布命令、trace coverage 门禁、Sync/Content Sync 冲突和状态迁移；在线 smoke 在临时 GitLab CE 19.7.0（Free plan）上真实创建嵌套 namespace、项目、作用域 token、Runner、Pipeline、MR、trigger、schedule、webhook 与模型调用。最终第 20 轮报告为 `ok=true`、`status=passed_with_limitations`，42 个检查（39 passed + 3 not_verified），密钥扫描为 0 命中。

测试质量的主要改进是把真实在线迭代暴露的问题转为可重复行为断言：受保护变量探针不再回显值且日志解析忽略命令回显、Colab 子进程退出码可传播、webhook 失败与模型密钥泄漏不会降级为通过（模型 provider/schema 失败记录为 `not_verified` 并使整体为 `passed_with_limitations`，不标记 passed）、sync token 有正向写验证、MR head 断言真正触达远端 SHA、Story Sync mirror 有前置复位验证、临时工作区与 relay/tunnel 有明确清理证明。

**Recommendation**: Approve

## Findings Resolved During Review

| Area | Finding | Resolution |
| --- | --- | --- |
| Report aggregation | 详情字段覆盖规范 `status`，未知状态仍可能整体通过（#26） | 规范字段最后写入；汇总只接受 `passed`/`not_verified` 且空检查 fail-closed；补 15 项在线契约测试 |
| Protected variables | CI 探针使用空值或回显变量值；命令回显与真实输出标记碰撞 | 使用 `if [ -n ... ]` 只输出 `yes`/`no`；逐行解析真实输出并跳过 `$` 命令回显；run20 job #134 确认 `=no`/`=yes`，最终报告 `protected_var_present=false` |
| Colab execution | `!bash -lc` 经外层展开且不传播非零退出码 | 改为 Python `subprocess.run` 并透传 stdout/stderr/returncode；单测与真实 Colab 路径均覆盖 |
| Runner/relay helper | 退出 trap 引用函数局部变量；旧进程/端口就绪判定不可靠；Runner PID 分支误删 tunnel PID | 凭据路径改全局 trap 状态；检查子进程存活并分别清理各自 PID；run20 已验证 install/stop 成功 |
| Webhook failures | 超时/401/失败 Pipeline 被降级为限制 | relay/hook 可用后失败即 `failed`；仅 tunnel 构造失败保留限制；run20 202 与匹配 IID 真实通过 |
| Model isolation | 密钥泄漏可能只记录 `key_absent=false` 而继续通过 | 泄漏直接 `failed`；扫描 stdout/stderr/JSON/原始输出文件；原始输出 finally 删除 |
| Token isolation | 仅验证 sync token 越权拒绝，未证明其写能力 | 增加真实分支 push 正向探针并清理；run20 报告 `sync_token_push_ok=true`、`sync_token_probe_cleaned=true` |
| MR/CI guards | MR head 断言只触发本地 mismatch；错误 merge SHA 判定过宽 | 在非 story 分支验证远端 `mr_head_mismatch`；merge SHA 仅接受 409 且 MR 仍 opened |
| Sync/Content Sync | Sync mirror 检查被前置 done 掩盖；内容哈希迁移无版本 | 先重置本地叶状态再执行真实 mirror；内容状态升级 v2 并重基线旧 v1；真实 baseline/update/conflict 通过 |
| Cleanup | 临时工作区、远程 secret、relay/tunnel 未清理 | `finally` 清理临时目录与远程文件，停止 relay/tunnel 并记录 `resources.cleanup`；run20 `removed/stopped` |
| Issue links/webhook | blocked_by 任意 400/403 都被接受；IID 接受负数/分数 | 仅接受 GitLab `link_type does not have a valid value` 精确响应；IID 只允许正安全整数并补非法输入测试 |
| MR creation race | push 成功后 MR API 短暂 `source_branch does not exist` | `open-mr.mjs` 有界重试；新增真实行为测试与 run20 在线回归 |
| Release/CI | `release:check` 与 CI 尚未绑定 Story 5.1 TEA gate；trace coverage 未 machine-gated | 补齐 `story-5.1` TEA 产物；新增 `ticket-trace-check.mjs` 并在 release-check/CI 执行，覆盖缺失或 drift 时退出非零 |
| Final gap sweep | 41/42 计数错误、文档命令缺少 Colab session 前提、结果 metadata 含未改文件 | 更新为 42 (39+3) 检查；README/testing 补充 `BMAD_ONLINE_COLAB_SESSION` 与现有 Runner 说明；移除未改文件 |

## Test Coverage Assessment

- 离线：`tests/bmad-glab/online-smoke.test.mjs`（15）、`ci-runner-push.test.mjs`（3）、`manual-delivery.test.mjs`（12）、`sync.test.mjs`（11）、`webhook-release.test.mjs`（13），全量 `npm test` 18 文件 / 151 测试通过。
- 在线：run20 覆盖 42 项检查（39 passed + 3 not_verified）；CE Free 的 `blocked_by` 与 CI_JOB_TOKEN 推送无法成功构造，保留 `not_verified` 及真实错误/策略证据，不伪造通过。
- 人工：OpenCode v2.6.7 自动 TUI/插件加载已通过；视觉体验检查为唯一可选人工步骤。
- 边界：未在线执行完整长时 Codex `consume` 实现/评审循环，仅完成真实 GitLab 上的受控单步守卫、merge sha、关闭与回写验证。

## Decision

**Recommendation**: Approve
