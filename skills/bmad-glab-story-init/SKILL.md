---
name: bmad-glab-story-init
description: 'Validate and connect a BMAD v7 issue-first ticket tree to Sofia''s GitLab Issues store: initialize the complete GitLab store, validate live issue mappings without creating duplicates, and install the default Autopilot integration.'
---

# Story Init：GitLab Issue-first 校验与 Store 初始化

本 skill 在仓库主检出的默认分支运行，校验 BMAD v7 工单树与 GitLab Issues store。它初始化完整 GitLab ticketing store 配置，确认每个正式 epic/story/spike/bug 已有属于 issueProject 的 live issue，并默认安装 Autopilot。它绝不从本地工单补建 issue。

## 执行

1. 确认主检出、默认分支和 `glab auth status`；GitLab 自管实例检查 `GITLAB_HOST`。
2. 运行 Story Context，解析 `issueProject`、`codeProject`、`sameProject` 与 `sameHost`。
3. 若 store 不是 `gitlab`，写入完整 `_bmad/custom/ticketing-store-config.toml`（不得只写 store 名称）。
4. 调用默认 Autopilot 安装器；保留既有策略，冲突以 `kept` 报告。
5. 运行 `audit --strict --project-root .`，校验 live issue、tracker_id、remote、project 边界和重复映射。任何 local-only 或错配均零写入中止。
6. 输出 JSON 摘要与下一步。

参考：`docs/guides/ticket-tree.md`、`docs/reference/configuration.md`。

