---
id: 1
type: story
title: "真实 GitLab 在线验证、可复用 smoke 与 v0.1.0 遗留项收口"
parent: epic-online-verification
covers: [E05-REQ-01, E05-REQ-02, E05-REQ-03, E05-REQ-04, E05-REQ-05]
after: ["4.3"]
refined: true
hitl: false
risk: high
tracker_id: "22"
remote: "https://github.com/wqwz111/bmad-glab/issues/22"
origin: "planned_issue"
admitted_at: "2027-01-01T22:25:50.730Z"
admitted_from_hash: "sha256:a57c59dcfc7464c0d8f2316f8107b6c92f509d89ffdae5c29f544a977598e748"
issue_repo: "wqwz111/bmad-glab"
assignee: "wqwz111"
tracker_status: in-progress
---

# 真实 GitLab 在线验证、可复用 smoke 与 v0.1.0 遗留项收口

## Description

建立默认不运行、由环境变量门控的在线 smoke 工具，在真实 GitLab CE 19.7.0（Free plan）上验证 bmad-glab 核心与安全边界，补齐真实模型、OpenCode v2、隔离 cold review、文档和最终 GitHub 交付证据。

## Requirements

Verify: 运行可复用在线 smoke（显式启用环境变量）、全量 npm run check、npm test、host/release/BMMD 校验与真实 GitHub Actions CI，并记录真实资源、IID、命令、时间与剩余未验证项。

## References

- parent — _bmad-output/initiative-bmad-glab/tickets/epic-online-verification/epic-online-verification.md
- docs/architecture.md
- docs/capability-matrix.md
- docs/development/testing.md
