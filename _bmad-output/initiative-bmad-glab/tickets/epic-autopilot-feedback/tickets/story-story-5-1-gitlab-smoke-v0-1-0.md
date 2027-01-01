---
id: 5
type: story
title: "[Story 5.1] 真实 GitLab 在线验证、可复用 smoke 与 v0.1.0 遗留项收口"
parent: epic-autopilot-feedback
after: ["19"]
hitl: false
tracker_id: "22"
remote: "https://github.com/wqwz111/bmad-glab/issues/22"
assignee: "wqwz111"
tracker_status: in-progress
origin: "planned_issue"
admitted_at: "2027-01-01T22:25:50.000Z"
admitted_from_hash: "sha256:a57c59dcfc7464c0d8f2316f8107b6c92f509d89ffdae5c29f544a977598e748"
issue_repo: "wqwz111/bmad-glab"
---

# [Story 5.1] 真实 GitLab 在线验证、可复用 smoke 与 v0.1.0 遗留项收口

## Description

# 真实 GitLab 在线验证、可复用 smoke 与 v0.1.0 遗留项收口

## Description

建立默认不运行、由环境变量门控的在线 smoke 工具，在真实 GitLab CE 19.7.0（Free plan）上验证 bmad-glab 核心与安全边界，补齐真实模型、OpenCode v2、隔离 cold review、文档和最终 GitHub 交付证据。

## Requirements

- **E05-REQ-01 — 真实 GitLab 控制面：** 使用标准 glab API v4 验证嵌套 namespace、issue-first store、labels/milestones、父子 relates_to 与 blocked_by links；记录真实项目路径、IID、URL 与时间，不记录 token。
- **E05-REQ-02 — 跨项目交付链路：** 在 issueProject/codeProject 分离环境下验证跨项目 closing reference、MR 创建/更新/head 断言、merged 证明与关闭时间新鲜度、Sync/Content Sync 及 Pipeline 五态。
- **E05-REQ-03 — Runner、触发与权限：** 在 Colab 安装 shell GitLab Runner，真实运行 Pipeline；验证 Runner/受保护变量与 CI_JOB_TOKEN/Project Access Token 推送边界，验证 schedule/trigger 与可行 webhook relay；创建最小权限 scoped token 并验证越权拒绝。
- **E05-REQ-04 — Autopilot 在线安全守卫：** 对真实 GitLab issue/MR/pipeline 做受控 smoke，验证 lease、assist/hitl 命令、consume/auto_merge 的路径、可信作者、Pipeline、head SHA 与 merge sha 守卫；记录完整循环与环境限制的覆盖边界。
- **E05-REQ-05 — 遗留项与交付：** 用最小真实 DeepSeek 请求验证隔离模型路径、失败与无密钥泄漏；评估 OpenCode v2 能否自动化验证并给出唯一人工残余步骤；在非 /tmp 独立 CODEX_HOME 下完成只读 cold review；更新文档与证据；通过 TEA、全量本地检查、GitHub Actions 与 milestone/issue 收口。

## Acceptance Criteria

- [ ] 新增 `tests/online` 或 `scripts/online` 可复用工具，默认 `npm test`/CI 不依赖真实 GitLab、不访问网络；显式环境变量门控后才运行。
- [ ] 真实 GitLab 证据覆盖仓库/嵌套 namespace、issue-first store、labels/milestones、links、跨项目 MR/closing/merged 证明、Sync/Content Sync、Pipeline 五态、Runner、变量、token 隔离与越权拒绝、schedule/trigger/webhook 可行范围、Autopilot 守卫。
- [ ] 证据文档包含版本、项目路径、issue/MR/pipeline IID、真实命令、关键输出与时间，且不包含任何 token。
- [ ] 真实模型调用、OpenCode v2 评估与隔离 cold review 有真实结果；无法自动化或受 Free plan 限制的项目明确列为残余项。
- [ ] 发现的产品缺陷另建 bug issue，按 RED→GREEN 修复；TEA 4.10.3 test-design/automate/test-review/trace 与 review=high 全部留证。
- [ ] 更新 README、docs/capability-matrix.md、docs/development/testing.md 的已在线验证与未验证边界。
- [ ] 提交并分阶段推送 origin main；最终 CI、OpenCode v2 Host Regression 成功并记录 run ID/URL。
- [ ] 所有 issue 与 milestone 准确关闭；保持 Colab GitLab/cloudflared 运行；记录未清理临时资源与残余风险。

## References

- Epic E5: parent issue
- 现有能力矩阵: `docs/capability-matrix.md`
- 验证边界: `docs/development/testing.md`
- 临时 GitLab: `https://orlando-explaining-vitamins-hollywood.trycloudflare.com`


## Requirements

Verify: 

## References

- parent — _bmad-output/initiative-bmad-glab/tickets/epic-autopilot-feedback/epic-autopilot-feedback.md

## Notes

- GitHub issue: https://github.com/wqwz111/bmad-glab/issues/22
