---
name: bmad-glab-story-mr-check
description: 'Read the current GitLab merge request pipeline and jobs without writing, return green, pending, failed, timeout, or no-checks, and include a bounded sanitized failure summary.'
---

# Story MR Check：GitLab Pipeline 五态

只读检查当前 story MR 的 Pipeline 与 Jobs。

运行 `node skills/bmad-glab-story-mr-check/scripts/mr-check.mjs`。支持 `--wait-seconds 0..60`。输出状态为 `green|pending|failed|timeout|no-checks`，失败项最多 20 条并清洗名称、摘要与 URL。

`manual`、`pending`、`running` 与 `no-checks` 不得视为绿灯；只查询 codeProject。

