---
name: bmad-glab-story-setup-autopilot
description: 'Install, inspect, refresh, repair, disable, or re-enable the default GitLab Autopilot CI templates, runtime scripts, and policy while preserving user changes and rejecting unsafe paths.'
---

# Story Setup Autopilot：默认安装器

幂等安装或检查 `.gitlab/bmad-glab/ci/bmad-glab.yml`、Autopilot 脚本副本与 `_bmad/custom/glab-intake.toml`。

选项：`--check`、`--dry-run`、`--force`、`--disabled`、`--enable`。

- 已有策略始终保留；脚本冲突默认报告 `kept`，仅显式 `--force` 覆盖。
- 拒绝 symlink、非普通文件与逃逸项目根的路径。
- 模板默认安全值不得被 dogfood 覆盖。
- 不创建 issue、不推送、不运行 CI；只报告安装结果与权限/变量要求。

