---
name: bmad-glab-story-context
description: 'Resolve the BMAD v7 project root, ticket tree, worktree root, TEA artifacts, current story branch, GitLab issue and code projects, and repository boundary.'
---

# Story Context：BMAD 与 GitLab 边界解析

内部解析 skill，由其他 skill 调用。运行 `scripts/resolve-repo.mjs`，提供 project root、output folder、worktree root、TEA artifacts、当前 branch、工单映射、`issueProject`、`codeProject`、`sameProject`、`sameHost` 与 closing reference。

同时提供 `scripts/validate-tea-gate.mjs` 检查 TEA 4.10.3 安装、artifact 真实路径 containment、source SHA、gate-decision、trace summary、criteria 与 blockers。Autopilot 禁止 waiver。

