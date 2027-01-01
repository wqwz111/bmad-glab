---
title: "bmad-glab v0.1.0 真实 GitLab 在线验证与遗留项收口"
ticket: "5.1"
source: "GitHub issue #22 / Epic E5 #21"
status: ready-for-dev
review: high
baseline_revision: "831ba2313b768c041c6c4199c4ae4f0bbdb64d46"
---

# bmad-glab v0.1.0 真实 GitLab 在线验证与遗留项收口

## Intent

为 bmad-glab v0.1.0 补齐可重复执行的真实 GitLab 在线验证，使用标准 `glab` CLI 与 GitLab REST API v4 对临时 GitLab CE 19.7.0（Free plan）执行核心控制面、跨项目 MR/同步、Runner/Pipeline、作用域隔离、触发与 Autopilot 安全守卫验证；随后完成真实模型 provider、OpenCode v2、隔离 cold review、文档边界和 GitHub 交付收口。

在线验证不能替代也不得由 fake `glab` 结果冒充。所有真实执行必须留下项目路径、issue/MR/pipeline IID、命令、关键输出与时间；不记录任何 token、PAT、runner token 或模型密钥。

## Invariants

- **INV-ONLINE-1 — 真实证据：** 在线结论只来自真实 GitLab API/CI 执行；离线 fake 测试只证明本地契约，不标为在线通过。
- **INV-ONLINE-2 — 密钥隔离：** 凭据仅在 shell/进程内按只读文件或环境变量读取，绝不打印、写入仓库、报告、artifact 或子进程白名单之外的日志。
- **INV-ONLINE-3 — 默认离线：** `npm test`、`npm run check` 与 GitHub Actions CI 不访问真实 GitLab、不要求网络凭据；在线 smoke 必须显式环境变量门控。
- **INV-ONLINE-4 — 安全 fail-closed：** 错项目、错 host、错 head、不绿 Pipeline、不可信作者、受禁路径、失效 lease 与失败 merge sha 必须拒绝且不能产生越界写入。
- **INV-ONLINE-5 — 资源可审计：** 记录创建的组/子组/项目、token 名称与作用域（不含 token 值）、issue/MR/pipeline/runner/schedule/webhook IID 与清理状态。
- **INV-ONLINE-6 — 交付边界：** 不修改 `/root/bmad-gh`，不创建 tag 或 GitHub/GitLab Release；保持 Colab GitLab 与主 `cloudflared` 隧道运行。

## Requirements

- **REQ-ONLINE-01 — 在线 smoke 工具：** 新增 `scripts/online/gitlab-smoke.mjs`（及必要辅助模块），默认不联网；只有显式设置 `BMAD_ONLINE_GITLAB=1`、GitLab host 与凭据文件/环境变量时才执行；输出机器可读 JSON 摘要并对所有敏感字段脱敏。
- **REQ-ONLINE-02 — 真实资源与最小权限：** 用 root PAT 初始化隔离的组、嵌套子组、issueProject、codeProject、Runner 与最小权限 issue/code/sync 令牌；验证 issue/code/sync 隔离与越权拒绝。
- **REQ-ONLINE-03 — 控制面与 issue-first store：** 用标准 `glab api` / 产品脚本验证仓库与嵌套 namespace 解析、issue create/read、labels/milestones、`relates_to` 父子与 `blocks`/`is_blocked_by` links、状态映射、materialize、mirror 与 `tickets.py` 映射。
- **REQ-ONLINE-04 — 跨项目 MR 与同步：** 验证 `Closes <issueProject>#<iid>`、MR create/update/head 断言、merge API `sha`、merged proof、关闭时间新鲜度守卫、Sync 与 Content Sync 的 noop/update/conflict 路径。
- **REQ-ONLINE-05 — Runner/Pipeline 五态与触发：** 在 Colab 安装 shell Runner 并注册，产生至少 green/failed/pending/no-checks 的真实 Pipeline，验证 timeout 等待逻辑；验证 masked/protected variables、CI_JOB_TOKEN 或 Project Access Token 推送行为、pipeline schedule/trigger 与可行的 webhook relay。
- **REQ-ONLINE-06 — Autopilot 在线守卫：** 在真实 GitLab issue/MR/Pipeline 上 smoke lease、assist/hitl 命令、受控 consume 以及 auto_merge 的路径、可信作者、Pipeline、head SHA、merge sha 与同运行关闭/回写守卫；明确真实循环与本单步 smoke 的覆盖边界。
- **REQ-ONLINE-07 — 真实模型 provider：** 用最小真实 DeepSeek 请求验证隔离模型调用、JSON/schema 校验、超时/失败处理与无密钥泄漏；记录 provider/model、耗时、结果与调用量。
- **REQ-ONLINE-08 — OpenCode v2 评估：** 评估 OpenCode v2 TUI/非交互式插件加载可行性并执行可行的自动检查；若必须人工操作，给出唯一精确步骤并明确残余人手项。
- **REQ-ONLINE-09 — 隔离 cold review：** 在非 `/tmp` 的独立 `CODEX_HOME` 与只读 sandbox 中执行一次 fresh cold review，检查在线 smoke 代码与文档，记录 review 结果与限制。
- **REQ-ONLINE-10 — 文档与交付：** 更新 `README.md`、`docs/capability-matrix.md`、`docs/development/testing.md` 及验证证据文档；运行 TEA 4.10.3、全量本地检查、GitHub Actions CI 与 OpenCode Host Regression；提交并推送 `origin/main`，准确关闭 GitHub issue/milestone。

## Design

- `scripts/online/gitlab-smoke.mjs`：单一可重复入口，按阶段执行并汇总 JSON；真实资源隔离在独立根组（如 `bmad-glab-online-<timestamp>`）下，不删除 Colab 实例或主隧道。
- 产品行为优先通过 `skills/**` 的真实导出函数与 CLI 子进程验证；仅在构造真实资源时使用 root 管理 API。
- 临时 Git 工作区与凭据文件建在仓库外、权限 0600，并在 `finally` 清理；结果输出不包含 token 明文或可逆凭据。
- 在线 smoke 失败时保留失败阶段、HTTP/CLI 状态与已创建资源摘要，便于人工复现；任何产品或环境限制如实写入证据文档。
- 新增离线契约测试覆盖：脚本存在、环境变量门控、默认不联网、输出脱敏、文档边界与 TEA/CI 门禁更新。

## Verification Plan

1. 先在基线 `831ba23` 运行新增离线契约测试，记录真实 RED。
2. 实现在线 smoke、必要产品修复（如有，另建 bug issue 并以失败测试先行）与文档更新。
3. 在临时真实 GitLab CE 19.7.0 上执行 `BMAD_ONLINE_GITLAB=1 node scripts/online/gitlab-smoke.mjs`，保存脱敏 JSON、关键 IID 与时间。
4. 执行最小真实 DeepSeek 调用、OpenCode v2 评估与独立 `CODEX_HOME` cold review，保存真实结果。
5. 运行 TEA 4.10.3 test-review/trace/gate、`npm run check`、`npm test`、`npm run test:host-compat`、`npm run test:host-adapter`、`npm run test:opencode-v2`、`npm run release:check`、BMAD config/tickets/autopilot 校验与 `npm pack --dry-run`。
6. 分阶段提交并推送 `origin/main`，等待最新 `CI` 与 `OpenCode v2 Host Regression` 成功并记录 run ID/URL。

## Boundaries and Residual Risk

- Colab GitLab 是临时环境；验证完成后保持 session、GitLab 与主 `cloudflared` 运行，记录保留的临时组/项目与本地 Runner 配置。
- Free plan 不支持的付费特性（如部分高级审批/安全功能）不伪造；webhook relay 若第二隧道无法建立则标记未在线验证并说明原因。
- 在线 smoke 使用受控单步动作验证安全守卫；不等价于在真实 GitLab 上跑完整的一个多月级 Codex 自动实现循环。
- 真实模型调用保持最小量；记录 provider 返回结果与失败边界的实际观察，不承诺额度或长期可用性。
