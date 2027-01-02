---
title: "bmad-glab v0.1.0 真实 GitLab 在线验证与遗留项收口结果"
ticket: "5.1"
source: "GitHub issue #22 / Epic E5 #21"
status: built
review: high
baseline_revision: "831ba2313b768c041c6c4199c4ae4f0bbdb64d46"
code_revision: "5adb5b1da6b609792c9287caed73b7ed43b3d768"
verified_revision: "5adb5b1da6b609792c9287caed73b7ed43b3d768"
---

# bmad-glab v0.1.0 真实 GitLab 在线验证与遗留项收口结果

## 交付结论

在临时真实 GitLab CE 19.7.0（Free plan，Colab runtime + cloudflared）上，使用标准 `glab 1.141.0`、GitLab REST API v4、真实 shell Runner、真实 GitLab Pipeline 与真实 DeepSeek provider，完成了 v0.1.0 的在线验证与遗留项收口。最终第 20 轮 smoke 为 `ok=true`、`status=passed_with_limitations`（2027-01-02T01:26:58.358Z 至 01:38:06.859Z），42 个检查（39 passed + 3 not_verified），没有 fake glab 冒充在线结果，也没有 token/模型密钥写入仓库、日志或报告。

默认 `npm test`、`npm run check`、`npm run test:host-compat` 与 CI 中的测试执行不访问真实 GitLab 或模型端点，也不需要对应凭据；GitHub Actions 运行器自身仍从 GitHub/npm 拉取 actions 与依赖。真实在线验证通过 `BMAD_ONLINE_GITLAB=1` 显式门控，默认关闭。

本轮未创建 tag、GitHub Release 或 GitLab Release，未修改 `/root/bmad-gh`；Colab GitLab、主 `cloudflared` 与 session 保持运行，仅停止在线 smoke 自己启动的 webhook relay/tunnel 并清理仓库外临时工作区。

## 真实执行环境与资源

| 项目 | 实际值 |
| --- | --- |
| GitLab | CE 19.7.0，revision `cbde02dd50b`，Free plan，host `orlando-explaining-vitamins-hollywood.trycloudflare.com` |
| 标准 CLI | `glab 1.141.0 (891223a45)`，REST API v4 |
| final group | id `173`，`bmad-glab-online-mydqreie`，URL `https://orlando-explaining-vitamins-hollywood.trycloudflare.com/groups/bmad-glab-online-mydqreie` |
| subgroups | planning id `174`；delivery id `175` |
| issueProject | id `39`，`bmad-glab-online-mydqreie/planning/issues` |
| codeProject | id `40`，`bmad-glab-online-mydqreie/delivery/code`，默认分支 `main` |
| developer user | id `81`，`bmad-online-dev-mydqreie`，项目 Developer/Reporter 角色 |
| scoped tokens（仅元数据） | issue token id `80`（project 39，`api`，Maintainer）；code token id `81`（project 40，`api`+`write_repository`，Maintainer）；sync token id `82`（group 173，`write_repository`）；developer PAT（user 81，`api`+`write_repository`） |
| Runner | id `18`，`bmad-glab-online-mydqreie-runner`，shell executor，最终 `online` |
| CI variables | `SMOKE_PROTECTED_VAR`（protected+masked）、`SMOKE_PUBLIC_VAR`（unprotected）、`SMOKE_PUSH_TOKEN`（unprotected+masked） |
| Milestone | id `20`，IID `1`，`Online Smoke M1` |
| 主 MR | IID `1`，`story/1.1` → `main`，head `510f1548791f85eca39a292adc45a8fb7061251f`，merge commit `198a6e6e16ab66213e6b7f937a8134b1292633ac`，merged `2027-01-02T01:32:17.241Z`，head Pipeline `190` success |
| 主 issue | IID `4`，关闭时间 `2027-01-02T01:32:19.142Z`；关闭引用 `Closes bmad-glab-online-mydqreie/planning/issues#4` |
| 其他 MR | IID `2`（developer author guard）、`3`（failed CI #194）、`4`（manual pending #196）、`5`（no-checks） |
| 关键 Pipeline | `187` main green；`188` 非保护分支变量；`190` 主 MR green；`194` failed；`196` manual/pending；`198` PAT push；`199` CI_JOB_TOKEN probe；`201` trigger；`202` schedule；`203` webhook trigger |
| Schedule / Hook | schedule id `9`；hook id `8`；webhook tunnel `https://donna-sections-hunting-pursuant.trycloudflare.com`，hook response `202`，Pipeline `203` |

issue IID 资源：`#1` epic、`#2` blocker、`#3` parent/link target、`#4` primary、`#5` closed-no-MR、`#6` content sync、`#7` materialize、`#8` developer guard、`#9` failed pipeline guard、`#10` lease、`#11` HITL、`#12` triage、`#13` webhook。

临时资源保留说明：本轮没有删除 GitLab 组、子组、项目、issue、MR、Runner、schedule、hook 或 scoped token（它们是临时 GitLab 的审计资源）；Colab session 的主 `cloudflared` 与 GitLab 服务保持运行（最终 HTTP 探针返回 200）。审计查询显示前缀 `bmad-glab-online` 下共保留 60 条组/子组记录和 18 个匹配 Runner 记录。在线 smoke 启动的第二个 webhook relay/tunnel 已停止，仓库外本地临时工作区已删除；最终报告的 `resources.cleanup` 为 `local_temp_workspace=removed`、`gitlab_resources=retained_temporary`、`main_cloudflared=retained`、`webhook_relay=stopped`、`webhook_tunnel=stopped`。

## 真实在线覆盖矩阵

| 在线能力 | 结果 | 真实证据 |
| --- | --- | --- |
| 嵌套 namespace、双项目解析 | 已验证 | `nested-namespace-resolution`；issueProject 39 与 codeProject 40 分离；closing reference 正确 |
| issue/code/sync token 隔离与越权拒绝 | 已验证 | `token-isolation`：issue/code 跨项目 404；sync API 403；sync token 真实 push `status=0` 且临时分支已清理 |
| issue-first store、labels、milestones、状态映射 | 已验证 | `labels-milestones-status-mapping`、`closed-dropped-mapping`、`story-store-mirror` |
| Issue Links 父子 | 已验证 | `issue-links-parent` 创建并读取 `relates_to` |
| Issue Links `blocked_by` | 受环境限制 | CE Free 返回精确 `HTTP 400 / link_type does not have a valid value`；产品 fail-closed，未降级为 `relates_to` |
| 跨项目 MR、closing、head 断言、merge sha | 已验证 | `cross-project-mr`、`mr-head-assertion`（`mr_head_mismatch`）、`merge-sha-guard`（409 且 MR 仍 opened） |
| merged proof 与关闭时间新鲜度 | 已验证 | `autopilot-auto-merge-and-proof`；注入 10 分钟过期关闭时间得到 `no_merged_closing_mr`；无 MR 关闭进入 `needs_decision` |
| Story Sync / Content Sync | 已验证 | `story-sync-mirror` 先复位 `in-progress` 后真实 mirror 写入 `done`；`content-sync-baseline=noop`、update、`remote_edited` conflict |
| Pipeline 五态与 timeout | 已验证 | main green #187；failed #194；pending #196 且 wait timeout；no-checks `no_jobs`；timeout 映射通过 |
| shell Runner、protected/public variables | 已验证 | Runner 18 online；main job #133 输出 protected/public 可见；unprotected job #134 输出 `UNPROTECTED_BRANCH_PROTECTED_VAR_PRESENT=no`、`UNPROTECTED_BRANCH_PUBLIC_VAR_PRESENT=yes`，最终报告 `protected_var_present=false` |
| Runner PAT 推送 | 已验证 | Pipeline #198 job #139：`PAT_SELF=200`、`SMOKE_PUSH_TOKEN_LEN=53`、推送分支存在，Pipeline success |
| CI_JOB_TOKEN 推送 | 受环境限制 | Pipeline #199 job #140：`CI_JOB_TOKEN_PUSH=rejected`；GitLab 策略拒绝，未伪造通过 |
| schedule / trigger / webhook relay | 已验证 | schedule #9 → Pipeline #202；trigger → #201；issue hook #8 → response 202 → trigger Pipeline #203，事件 IID 匹配 |
| Autopilot lease、assist/hitl、路径/作者/CI/head/merge sha | 已验证 | `autopilot-lease`、`autopilot-assist-hitl-commands`、`autopilot-hitl-gate`、`autopilot-path-guard`、`autopilot-trusted-author-guard`、`autopilot-guard-matrix`、`autopilot-auto-merge-and-proof` |
| 受控 consume 与 materialize 恢复 | 已验证（单步 smoke） | no-op Codex stub 触发 lease/失败标记/lease-ended 与材质化恢复；真实完整长时 Codex 循环未在线跑完 |
| 真实 DeepSeek 隔离调用 | 已验证（含失败处理） | run20 `deepseek-flash` proposal `bug`，耗时 3791ms，writeback 成功，`key_absent=true`；run12/13 畸形 JSON 记录 `model_failed` 且无泄漏；隔离失败检查 exit 2 |
| OpenCode v2 自动加载 | 已验证（自动） | `opencode v2.6.7`，隔离 XDG 下 TUI 启动、加载 `.opencode/plugins/bmad-glab.js` 并完成 14 项插件协调 |
| 完整长时 Codex consume 实现/评审循环 | 未在线验证 | 仅完成真实 GitLab 上的受控单步守卫与 merge 闭环；长时循环需在目标环境另跑 |

## 发现并修复的缺陷

1. **#23 — Content Sync 尾随换行规范化**：GitLab description 会去除尾随空白/换行；真实 smoke 复现后新增行为测试并修复哈希/比较，在线 baseline/update/conflict 均通过。额外验证真实 GitLab issue #16 将描述 `body  \n\n` 读回为 `body`，确认规范化方向。
2. **#24 — issue webhook IID 形状**：GitLab issue hook 将 IID 放在 `object_attributes.iid`；relay 兼容该形状与 note `issue.iid`，真实 hook 返回 202 并触发 Pipeline #203。
3. **#25 — Runner insteadOf/extraHeader 覆盖 PAT**：真实 shell Runner 的 `.gitlab-runner.ext.conf` 曾将 PAT 推送覆盖为 CI_JOB_TOKEN；修复 `open-mr`/`commit-sync` 使用 `oauth2@` URL 并清理 `http.extraheader`/credential helper，真实 PAT Pipeline #198 成功，CI_JOB_TOKEN probe 明确记录 rejected。
4. **#26 — 在线报告状态覆盖**：`recordCheck`/`recordLimitation` 规范字段不可被详情覆盖；汇总对空/未知状态 fail-closed，补测试并用最终 run20 重建报告。
5. **#27 — 在线 smoke 安全守卫与清理收口**：修复 `colabExec` 的 shell 展开/退出码传播、Python subprocess 执行、受保护变量探针只输出 `yes/no` 且日志解析忽略命令回显、webhook 失败与模型密钥泄漏 fail-closed、sync token 正向写、MR 远端 head 断言、Story Sync mirror 复位、临时工作区/远程 secret/relay 清理、blocked-by 精确分类、进程组超时和合法 IID 校验。
6. **MR 创建竞态**：run16 真实暴露 push 后 MR API 短暂 `source_branch does not exist`；`open-mr` 增加有界重试，新增 RED→GREEN 测试并通过 run20 在线回归。
7. **helper 退出 trap 与 PID 清理**：run15 真实暴露 `install-runner` EXIT trap 引用局部变量导致 `token_file: unbound variable`，最终 gap sweep 又发现 Runner PID 分支误删 tunnel PID；已修复并验证 run20 Runner online、relay/tunnel stopped。
8. **tunnel DNS 与 CI 门禁**：run18 真实暴露 quick tunnel 新域名在 20 秒内未解析；readiness 扩展为最多 120 秒并带 curl 单次超时。最终 gap sweep 新增 `ticket-trace-check.mjs`，将 BMAD trace coverage/OKR 映射纳入 release-check 与 CI 的 fail-closed 门禁。

## Verification & AC Proof

以下命令在最终代码 revision `5adb5b1da6b609792c9287caed73b7ed43b3d768` 上真实执行：

| 命令 / 校验 | 实际结果 |
| --- | --- |
| `BMAD_ONLINE_GITLAB=1 GITLAB_HOST=... BMAD_ONLINE_GITLAB_TOKEN_FILE=... BMAD_ONLINE_COLAB_SESSION=bmad-glab-gitlab node scripts/online/gitlab-smoke.mjs --output ...` | run20：`ok=true`、`status=passed_with_limitations`、42 项检查（39 passed + 3 not_verified）、2027-01-02T01:26:58.358Z 至 01:38:06.859Z |
| `npm run check` | 通过：Biome 54 files，0 error |
| `npm test` | 通过：18 test files / 151 tests（44.59s） |
| `npm run test:host-compat` | 通过：Codex、OpenCode v2 registered 14、BMAD member 13 |
| `npm run test:host-adapter` | 通过：14 skill dirs，0 skipped，0 problems |
| `npm run test:opencode-v2` | 通过：OpenCode v2.6.7 |
| `uv run _bmad/scripts/resolve_config.py --project-root . --check` | 通过：0 errors / 0 warnings |
| `uv run _bmad/method/scripts/tickets.py --project-root . status ...` | 解析成功；最终交付前 22 tickets（16 done + 6 in-progress），交付后关闭并镜像 done |
| `uv run _bmad/method/scripts/tickets.py --project-root . trace ...` | clean：E05-REQ-01..05 覆盖，OKR-6 映射到 Epic 5 与 6 个子项 |
| `node scripts/ticket-trace-check.mjs` | 通过：trace clean、无 uncovered/dangling/covers_drift/unmapped_okrs，5 个 epic 均 clean |
| `node skills/bmad-glab-autopilot/scripts/autopilot.mjs --check --strict --policy skills/bmad-glab-autopilot/assets/glab-intake.toml` | 通过：policy v2，0 errors |
| `node skills/bmad-glab-story-context/scripts/validate-tea-gate.mjs --project-root . --story 5.1 --run-key story-5.1` | 通过：TEA 4.10.3 PASS，source_sha `5adb5b1…` |
| `npm run release:check` | 通过：`ok=true`、`status=passed`、`worktree.clean=true`、版本 0.1.0、tag v0.1.0 不存在，9 个 required commands（含 `ticket-trace-check.mjs` 与 TEA 5.1 gate）全部通过 |
| `npm pack --dry-run` | 通过：`bmad-glab@0.1.0`，74 files |

真实 job 关键输出：

- job #133：`SMOKE_SUCCESS`、`PROTECTED_VAR_PRESENT=yes`、`PUBLIC_VAR_PRESENT=yes`。
- job #134：`UNPROTECTED_BRANCH_PROTECTED_VAR_PRESENT=no`、`UNPROTECTED_BRANCH_PUBLIC_VAR_PRESENT=yes`（不输出变量值）。
- job #139：`PAT_SELF=200 bmad-glab-online-mydqreie-code`、`SMOKE_PUSH_TOKEN_LEN=53`。
- job #140：`CI_JOB_TOKEN_PUSH=rejected`。

最终报告：`_bmad-output/test-artifacts/online/gitlab-smoke-report.json`；模型证据：`_bmad-output/test-artifacts/online/deepseek-model-evidence.json`。历史失败/中间证据保留在 `gitlab-smoke-report-run13.json`、`run14.json`、`run15.json`、`run16.json`、`run18.json`，用于证明缺陷发现过程，不作为最终通过结论。

## 模型、OpenCode 与独立评审

### 真实模型 provider

- provider：DeepSeek；最终模型：`deepseek-flash`；issue #12 真实 triage 与 writeback。
- 最终 run20 返回 proposal kind `bug`，proposal hash 存在，writeback 成功，耗时 `3791ms`，`key_absent=true`。
- 历史 run12/run13 返回畸形 JSON 时记录 `failure_kind=model_failed`，未误报成功；run11/run14/run18 也有成功写回证据。
- 隔离失败检查（含 `GITLAB_TOKEN` 环境）exit 2，未访问 provider；已记录在库的可审计请求为 7 次 product triage + 1 次 direct provider probe，未保存或打印密钥。

### OpenCode v2

- 本机 `opencode v2.6.7`；`opencode plugin list` 成功。
- 隔离 XDG 配置下启动 TUI 12 秒，日志确认加载 `.opencode/plugins/bmad-glab.js` 并完成 `plugin reconciliation completed ... plugins=14`。
- 唯一人工残余项（可选视觉检查）：`cd /root/bmad-glab && opencode --standalone /root/bmad-glab`。

### 独立 CODEX_HOME 评审

按 `review=high` 执行控制流、跨文件、测试缺口、契约标准四个角度；因当前会话子代理 harness 在 `fork_turns: none` 下只返回初始化消息，未作为评审结果使用。改用四个独立 `CODEX_HOME`（仅复制 `config.toml`/`models.json`，无 sessions、memories、plugins 或作者上下文）与 `codex exec --sandbox read-only --ephemeral --no-read-memories --no-subagents`，四角度目标为 `831ba23..83666c1`；随后在候选工作树（代码 HEAD `6b53de7` + 最终 TEA/result/evidence 草稿）上执行唯一一次 fresh gap sweep，发现项全部在 `5adb5b1` 修复并由 run20 重新验证。每个 reviewer 的完整原始日志位于 `/root/.cache/bmad-glab-review-20270102-*/review.log`，未复制 token。

| Reviewer / 目标 | Checked 覆盖 | 分类与处置 |
| --- | --- | --- |
| Control flow cold（独立 CODEX_HOME `bmad-glab-review-20270102-control`，Codex CLI 0.180.0，只读、无会话/记忆、无子代理，模型为配置默认） | 在线脚本错误/超时/清理/状态路径、`colabExec`、relay/helper、模型与 token 路径 | CONFIRMED：`colabExec` 外层 shell 展开与不传播退出码（修复为 Python subprocess）；webhook 失败与模型密钥泄漏被降级（修复 fail-closed；模型 API/schema 失败明确为 `not_verified`/整体 `passed_with_limitations`，不标记 passed）；sync token 只测拒绝（增加正向写）；relay/tunnel 与远程 secret 清理（修复）；进程组超时（修复）；内容状态迁移（v2 重基线修复）。REFUTED：`-c http.extraheader=` 无法清除 Runner job-token header；真实本地 HTTP capture 与 run20 PAT job 证明已清除。 |
| Cross-file / caller cold（独立 CODEX_HOME `...-cross`） | 跨脚本调用、CI 模板、Runner 写入、MR/Sync/Content Sync、release gate、README/docs/tickets | CONFIRMED：受保护变量探针空值/回显（修复）；developer setup 限制与后续必需冲突（fail-closed）；MR head 只测本地（改真远端断言）；Sync mirror 前置 done（复位再 mirror）；Story 5.1 TEA 缺失（补齐）；父 initiative/Epic 5 边界与覆盖元数据冲突（更新）；结果文档缺失（本文档）。PLAUSIBLE/REFUTED：trimEnd 可能过度清理——真实 GitLab probe issue #16 证明 GitLab 会去除尾随空格/换行。 |
| Test gaps informed（独立 CODEX_HOME `...-tests`） | 在线契约、CI Runner 推送、Manual Delivery、Sync/Content Sync、Webhook/Release 测试与 spec | CONFIRMED：空 checks 被聚合通过（修复）；blocked-by 任意 400/403 被接受（精确分类）；webhook 失败降级（修复）；外层临时目录未清理（修复）；API 测试未真实传 HTTP header（补本地 HTTP 捕获测试）；release 命令未覆盖（补测试）；IID 非法值（修复）；env gate 只测全缺（补行为断言）。REFUTED：`.trimEnd()` 与真实 GitLab 19.7 行为不符（真实 probe 支持 trimEnd）。 |
| Contract / standards informed（独立 CODEX_HOME `...-contract`） | 文档边界、release-check、BMAD 工单树、TEA、规格与仓库标准 | CONFIRMED：Story 5.1 TEA 缺失（补齐）；tracked report 非规范状态（run20 重建）；结果文档与命令/时间引用缺失（补本文档与证据）；父 initiative 与 Epic 5 冲突（更新）；Epic 5 OKR/invariant 元数据缺失（补齐）；临时工作区清理状态缺失（补 report cleanup）；README “CI 无网络”过度承诺（改为 CI 测试不访问真实 GitLab/模型端点、不需要对应凭据）。 |
| Fresh gap sweep（候选工作树，独立只读 CODEX_HOME `bmad-glab-review-20270102-gap`，唯一一次） | `git diff 831ba23..HEAD`、`git status`、TEA/result/online evidence/工单树 | CONFIRMED：job log 命令回显与输出标记碰撞（逐行解析修复，run20 确认）；helper Runner PID 分支误删 tunnel PID（修复）；release/CI 未门禁 trace coverage（新增 `ticket-trace-check.mjs`）；TEA/result 误报 41 项（更正为 42）；result changed_files 含未改 `gitlab-core.mjs`（移除）。PLAUSIBLE：文档命令缺少 Colab session 运行前提（README/testing 已补）。模型 provider/schema 失败语义在文档中澄清为 `not_verified` 限制而非密钥泄漏式 fail-closed。 |

### 判定、拒绝项与残余 gap

- **CONFIRMED 已修复：** 上述控制流、跨文件、测试缺口、契约标准与 gap sweep 项均已以行为测试/真实在线证据修复并回归；最终 run20 全部 42 项检查为规范状态（39 passed + 3 not_verified）。
- **REFUTED：** 真实 GitLab 19.7 对 description 的尾随空白/换行会做 trim，`.trimEnd()` 成为正确规范化；真实 GitLab HTTP/PAT 测试证明 `-c http.extraheader=` 可清除 Runner job-token 头。
- **残余/未验证：** CE Free blocking links、CI_JOB_TOKEN push 策略、完整长时 Codex consume 循环、OpenCode 人工视觉体验，以及真实 GitLab.com/付费计划/其他版本行为；均未伪造在线通过。

## Rulings

- 采用临时真实 GitLab 的隔离组/双项目与最小作用域 token 验证所有 API 边界；不把 fake glab 结果当作在线结论。
- 对 CE Free 不支持的能力保留 `not_verified` + 精确 HTTP 证据，同时确保产品 fail-closed；不降低产品守卫。
- webhook relay/tunnel 在验证结束后停止并删除远程 secret 文件；主 Colab GitLab 与主 cloudflared 保持运行，GitLab 临时资源保留供审计。
- 生成 TEA 4.10.3 test-design/automate/test-review/trace/gate 证据并以最终代码 revision 绑定；后续仅允许 `_bmad-output/` 交付文档提交。
- 不创建 tag/Release、不推送 tag、不修改 `/root/bmad-gh`；GitHub issues/milestones 按正式交付流程关闭并镜像。

## Delivery Notes

- 最终代码 revision：`5adb5b1da6b609792c9287caed73b7ed43b3d768`（在线 smoke、helper、open-mr、trace coverage 门禁与相关测试的最终修复）。
- 真实在线报告：`_bmad-output/test-artifacts/online/gitlab-smoke-report.json`；模型证据：`_bmad-output/test-artifacts/online/deepseek-model-evidence.json`。
- GitHub 交付：Epic E5 [#21](https://github.com/wqwz111/bmad-glab/issues/21)、Story [#22](https://github.com/wqwz111/bmad-glab/issues/22)、缺陷 [#23](https://github.com/wqwz111/bmad-glab/issues/23)、[#24](https://github.com/wqwz111/bmad-glab/issues/24)、[#25](https://github.com/wqwz111/bmad-glab/issues/25)、[#26](https://github.com/wqwz111/bmad-glab/issues/26)、[#27](https://github.com/wqwz111/bmad-glab/issues/27) 已全部关闭并完成 `/bmad accept` 审计；milestones [#11](https://github.com/wqwz111/bmad-glab/milestone/11) 与 [#6](https://github.com/wqwz111/bmad-glab/milestone/6) 已关闭（0 open）。
- 本地工单树：BMAD Story Sync/Intake 已将 Epic 5 及其 5 个 bug 与 1 个 story leaf 的 `tracker_status` 镜像为 `done`，最终 22/22 tickets 为 done。
- Actions：证据与门禁提交 `0c05401` 的真实 `CI`（[53230891842](https://github.com/wqwz111/bmad-glab/actions/runs/53230891842)）与 `OpenCode v2 Host Regression`（[53230891743](https://github.com/wqwz111/bmad-glab/actions/runs/53230891743)）均为 success；最终 docs-only 状态提交的 Actions run 在最终交付报告中列出。

## Result JSON

```json
{
  "result": "bmad-glab v0.1.0 真实 GitLab 在线验证、遗留项收口与 GitHub 交付完成",
  "status": "built",
  "changed_files": [
    "scripts/online/gitlab-smoke.mjs",
    "scripts/online/colab-gitlab-helper.sh",
    "skills/bmad-glab-story-open-mr/scripts/open-mr.mjs",
    "skills/bmad-glab-story-setup-ci/assets/webhook-relay.mjs",
    "skills/bmad-glab-story-sync-content/scripts/sync-issue-content.mjs",
    "skills/bmad-glab-story-sync/assets/commit-sync.sh",
    "tests/bmad-glab/online-smoke.test.mjs",
    "tests/bmad-glab/ci-runner-push.test.mjs",
    "tests/bmad-glab/manual-delivery.test.mjs",
    "tests/bmad-glab/sync.test.mjs",
    "tests/bmad-glab/webhook-release.test.mjs",
    "tests/bmad-glab/ci-workflow.test.mjs",
    "scripts/release-check.mjs",
    "scripts/ticket-trace-check.mjs",
    ".github/workflows/ci.yml",
    "README.md",
    "docs/capability-matrix.md",
    "docs/development/testing.md",
    "_bmad-output/spec-gitlab-online-verification.md",
    "_bmad-output/initiative-bmad-glab/",
    "_bmad-output/test-artifacts/",
    "_bmad-output/gitlab-online-verification-result.md"
  ],
  "blocked_reason": null,
  "unverified_risks": [
    "CE Free blocking issue links 返回 HTTP 400；产品 fail-closed，付费/受支持计划需在目标实例重跑",
    "该 CE Free 实例拒绝 CI_JOB_TOKEN push；Project Access Token push 已在线通过",
    "完整长时真实 Codex consume 实现/评审循环未在线跑完整周期；已完成真实 GitLab 受控单步守卫与自动合并闭环",
    "OpenCode v2.6.7 自动 TUI/插件加载已通过；人工视觉体验检查仍是可选人工步骤",
    "临时 Colab GitLab、主 cloudflared、迭代保留的组/项目/Runner 与 scoped token 仍保留在临时环境；到期/回收后需重跑在线 smoke"
  ]
}
```
