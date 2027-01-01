# 测试与验证

## 全量命令

~~~bash
npm ci
npm run check
npm test
npm run test:host-compat
npm run test:host-adapter
uv run _bmad/scripts/resolve_config.py --project-root . --check
uv run _bmad/method/scripts/tickets.py --project-root . status _bmad-output/initiative-bmad-glab
uv run _bmad/method/scripts/tickets.py --project-root . trace _bmad-output/initiative-bmad-glab
node skills/bmad-glab-autopilot/scripts/autopilot.mjs --check --strict --policy skills/bmad-glab-autopilot/assets/glab-intake.toml
node scripts/release-check.mjs
~~~

## GitHub Actions CI 门禁

GitHub Actions 在干净的 `ubuntu-latest` checkout 上运行。CI 保留完整 Git 历史以满足 TEA source SHA 校验，并先安装 Node.js 22 与 `uv`，再执行全量测试与 BMAD 脚本；门禁覆盖 `npm run check`、`npm test`、`npm run test:host-compat`、`npm run test:host-adapter`、BMAD 配置与工单树校验、只读 `npm run release:check`，使用 pinned TEA v4.10.3（移动到 `$RUNNER_TEMP` 并通过 `BMAD_TEA_ROOT` 提供，避免 Vitest 扫描其测试夹具），并使用 pinned BMAD v7.2.1 执行 module manifest 与全部 skill 的 strict 校验。CI 不得依赖本机预装工具或未提交文件。

## 真实边界策略

- GitLab CLI/API：使用 tests/fixtures/fake-glab.mjs。fake glab 记录 method、endpoint、host、token 是否存在与 token 哈希摘要、env key 列表，不记录 token 明文。
- Git：每个测试创建临时仓库、裸远端与 URL insteadOf 映射，真实验证 branch、commit、push、worktree 与 diff。
- BMAD：临时 _bmad 与工单树调用真实 tickets.py；测试不伪造 tickets.py 输出格式。
- 模型：隔离分析使用 mock response 文件，测试拒绝环境中出现 GitLab/其他模型密钥；consume 使用 fake Codex 可执行文件，真实校验子进程环境白名单与提交/TEA artifacts。
- Webhook：使用真实 Node HTTP server 与本地 fetch 验证验签、allowlist 与 202 响应。

## 覆盖矩阵

| 领域 | 测试文件 |
| --- | --- |
| 包、版本、三宿主 | tests/packaging.test.mjs、tests/bmad-glab/host-adapter.test.mjs、webhook-release.test.mjs |
| GitLab 解析/状态/Pipeline/路径 | gitlab-core.test.mjs |
| 跨项目、token 隔离与原子 Ops | repo-ops.test.mjs |
| Story Init、TEA gate | init-tea.test.mjs |
| 手动交付、MR、review guard、handoff | manual-delivery.test.mjs |
| Sync 与 Content Sync | sync.test.mjs |
| Autopilot policy/plan/triage/audit | autopilot-core.test.mjs |
| Feedback 收集/分析/接纳 | feedback-acceptance.test.mjs |
| Consume、review 阶段、auto-merge | autopilot-consume.test.mjs |
| 安装器与 webhook relay | installer.test.mjs、webhook-release.test.mjs |
| GitHub Actions 质量门禁 | ci-workflow.test.mjs |
| 安全硬化、TEA/CI/token 边界与跨模块回归 | hardening.test.mjs |

## TEA 4.10.3 门禁

验证器：skills/bmad-glab-story-context/scripts/validate-tea-gate.mjs。它检查版本、bmod-tea 与必需 TEA skills、modules.tea.test_artifacts 真实路径 containment、trace summary（schema 0.3.0）与 gate-decision（schema 0.1.0）的 collection_status、gate_status、gate_basis、source SHA、target type/id、runKey、criteria、gate_policy 与 blockers。traceability matrix 必须具备匹配的 frontmatter 与 Gate Decision: PASS；test-design 必须是最终产物并排除 progress checkpoint；test-review 的 Decision 前后 Recommendation 必须一致且为 Approve/Approve with Comments；stage/trace 文件拒绝 symlink 与越界。Autopilot 路径拒绝 WAIVED。

产物保存于 _bmad-output/test-artifacts/test-design/、test-review/ 与 trace/。

测试默认超时为 30 秒（vitest.config.mjs），用于容纳真实临时仓库、多个 uv/glab 子进程与 fake Codex 全链路测试；超时不会放宽任何断言。

## 未在线验证的边界

本机测试不能替代远端验证。以下项目在没有真实执行结果时，最终结果必须标为 NOT VERIFIED：

- 真实 GitLab.com/Self-Managed API 权限、组织成员接口、CI Runner 变量隔离与 auto-merge 行为；
- 真实 OpenCode v2 进程加载与 UI 发现；
- 真实 GitHub Actions dogfood 工作流（须以 `origin/main` 上实际 run 结论为准，本地测试不得冒充远端通过）；
- 真实模型 provider 的网络响应格式与峰谷计费。

本地契约测试通过不代表上述在线环境已经验证。

