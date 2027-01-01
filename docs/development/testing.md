# 测试与验证

## 全量命令

~~~bash
npm ci
npm run check
npm test
npm run test:host-compat
uv run _bmad/scripts/resolve_config.py --project-root . --check
uv run _bmad/method/scripts/tickets.py --project-root . status _bmad-output/initiative-bmad-glab
uv run _bmad/method/scripts/tickets.py --project-root . trace _bmad-output/initiative-bmad-glab
node skills/bmad-glab-autopilot/scripts/autopilot.mjs --check --strict --policy skills/bmad-glab-autopilot/assets/glab-intake.toml
node scripts/release-check.mjs
~~~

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

## TEA 4.10.3 门禁

验证器：skills/bmad-glab-story-context/scripts/validate-tea-gate.mjs。它检查版本、必需 TEA skills、modules.tea.test_artifacts 真实路径 containment、trace/gate-decision 的 collection_status、gate_status、source SHA、target id、runKey、criteria 与 blockers。Autopilot 路径拒绝 WAIVED。

产物保存于 _bmad-output/test-artifacts/test-design/、test-review/ 与 trace/。

## 未在线验证的边界

本机没有真实 GitLab 项目、glab 或凭据，也没有真实 OpenCode v2。以下项目在最终结果中必须标为 NOT VERIFIED 或需维护者补做：

- 真实 GitLab.com/Self-Managed API 权限、组织成员接口、CI Runner 变量隔离与 auto-merge 行为；
- 真实 OpenCode v2 进程加载与 UI 发现；
- 真实 GitHub Actions dogfood 工作流运行；
- 真实模型 provider 的网络响应格式与峰谷计费。

本地契约测试通过不代表上述在线环境已经验证。

