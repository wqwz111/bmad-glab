---
id: 7
type: bug
title: "[Bug] 修复 GitLab issue webhook 事件缺少 issue.iid 时 relay 误拒"
parent: epic-autopilot-feedback
after: []
refined: false
hitl: false
tracker_id: "24"
remote: "https://github.com/wqwz111/bmad-glab/issues/24"
assignee: "wqwz111"
tracker_status: in-progress
origin: "planned_issue"
admitted_at: "2027-01-01T23:14:42.000Z"
admitted_from_hash: "sha256:e8f689fb394b65d2ffac0ab866d25e610bb871c2263a00c93d65d56fa12c11d1"
issue_repo: "wqwz111/bmad-glab"
---

# [Bug] 修复 GitLab issue webhook 事件缺少 issue.iid 时 relay 误拒

## Description

# 修复 GitLab issue webhook 事件缺少 issue.iid 时 relay 误拒

## 背景

真实 GitLab CE 19.7.0（Free plan）在线验证发现：

- GitLab issue hook payload 中，issue IID 位于 `payload.object_attributes.iid`，顶层没有 `payload.issue` 对象（该对象出现在 note hook 中）。
- `skills/bmad-glab-story-setup-ci/assets/webhook-relay.mjs` 的 `validateWebhook` 只读取 `payload.issue?.iid`，因此对真实 issue 事件返回 HTTP 400 `missing_issue_iid`，不会调用 trigger pipeline API。
- GitHub/GitLab 事件记录显示投递到 relay 后返回 `400 missing_issue_iid`；该问题由真实 GitLab 在线 smoke 复现，fake HTTP 测试未覆盖 GitLab 19.7 issue hook 形状。

## Requirements

- `validateWebhook` 对 issue 事件从 `payload.object_attributes.iid` 读取 IID；对 note 事件优先从 `payload.issue.iid` 读取并兼容 `object_attributes.iid`。
- 保持 secret 验签、object_kind allowlist、allowedProjects、payload 大小限制与 202 响应契约不变；缺少 IID 仍返回 400。
- 新增真实行为回归测试，先在当前实现上 RED，修复后 GREEN。
- 真实 GitLab webhook relay 再验证：issue 更新成功触发目标项目 trigger pipeline，且事件变量/issue IID 与真实 payload 一致；记录 relay/隧道初始 DNS 就绪的等待处理。
- 现有 webhook/release/installer 测试与全量测试全部通过。

## Acceptance Criteria

- [ ] 新测试在旧 relay 上失败、修复后通过。
- [ ] 真实 GitLab issue hook 到达 relay 返回 202 并成功创建 trigger pipeline。
- [ ] 不削弱验签、项目 allowlist 与错误状态测试。
- [ ] 在线证据与结果文档更新，提交并推送 origin main。

## References

- Parent Story 5.1: #22
- Epic E5: #21
- relay 源文件: `skills/bmad-glab-story-setup-ci/assets/webhook-relay.mjs`


## Requirements

Verify: 

## References

- parent — _bmad-output/initiative-bmad-glab/tickets/epic-autopilot-feedback/epic-autopilot-feedback.md

## Notes

- GitHub issue: https://github.com/wqwz111/bmad-glab/issues/24
