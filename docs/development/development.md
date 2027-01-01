# 开发指南

## 环境

Node.js v22+、npm、Git、uv 与 BMAD v7.2.1+。真实 GitLab 操作还需要 glab CLI，但本地测试不依赖它。

~~~bash
npm ci
npm run check
npm test
npm run test:host-compat
~~~

## 目录结构

- skills/：13 个成员 skill、bmod-bmad-glab 模块记录与全部产品脚本/资产，唯一事实源。
- docs/：架构、能力矩阵、指南、参考与开发文档。
- scripts/：宿主兼容、OpenCode 回归、只读发布检查与环境变量门控的真实 GitLab 在线 smoke。
- tests/：fake glab、临时 Git 与临时 BMAD 工单树契约测试；在线 smoke 的默认门控/脱敏契约也在其中，但默认不访问网络。
- .github/：本仓库 GitHub CI 与 bmad-gh dogfood 管理运行时。
- _bmad-output/initiative-bmad-glab/：GitHub issue-first 规划工作副本。
- _bmad-output/test-artifacts/：TEA test-design、review、trace 与 gate 证据。

## 模块边界

共享 GitLab 控制面位于 skills/bmad-glab-gitlab-ops/scripts/gitlab-core.mjs 与 gitlab-ops.mjs。其他 skill 通过相对路径引用，不复制第五份核心实现。安装器复制整个 skills/ 到 .gitlab/bmad-glab/skills/，保持逐字节一致，避免 CI 运行与规范源漂移。

## 提交与版本

使用 Conventional Commits（feat/fix/docs/test/refactor/chore/ci）。版本五处一致：package.json、package-lock.json、.codex-plugin/plugin.json、.agents/plugins/marketplace.json、skills/bmod-bmad-glab/bmod.toml。初始版本 0.1.0。不得自行创建 tag 或 Release。

## 安全编码

- 所有外部进程使用参数数组而非 shell 拼接。
- 子进程环境按角色白名单构造，错误输出先清洗与脱敏。
- 状态/正文写入前做路径 containment 与 symlink 检查。
- 写远端前重新读取 live 状态；写本地树使用 tickets.py 的原子 mirror 或显式回滚。
- 跨项目 host 不兼容、错误 project、错误 head、CI 非绿或 TEA 失败必须 fail-closed。

## 增加或修改 skill

1. 更新 skills/&lt;id&gt;/SKILL.md 与 bmod.toml。
2. 若改变 bmod 成员列表，同步 skills/bmod-bmad-glab/bmod.toml 与 help/routing.toml。
3. 同步 docs 和测试。
4. 运行 npm run check、npm test、npm run test:host-compat、BMAD validators 与 TEA gate。

