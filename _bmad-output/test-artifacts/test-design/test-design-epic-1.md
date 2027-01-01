---
title: "Epic 1 测试设计：GitLab 控制面与工程基线"
workflowType: testarch-test-design
epic: 1
status: approved
---

# Epic 1 测试设计

## 风险与测试层级

| 风险 | 层级 | 测试 / 证据 |
| --- | --- | --- |
| 三宿主入口不一致或版本漂移 | manifest / packaging | 五处版本一致；Codex/OpenCode/BMAD 均发现 13 个成员 skill；坏 skill 隔离 |
| 嵌套 GitLab namespace 或 host 解析错误导致写错项目 | unit / contract | HTTPS、SSH、CI 变量、host/group/subgroup/project、URL 编码与 host 不匹配负向测试 |
| issue 操作误写 codeProject，或代码操作误写 issueProject | fake glab contract | 所有 issue/MR/merge 调用带目标 project；跨 host closing 拒绝 |
| GitLab 状态/依赖语义失真 | state + API contract | open 单状态标签；closed+dropped；relates_to 父级；is_blocked_by 依赖 |
| Pipeline/Job 五态误判 | unit / contract | green、pending、failed、timeout、no-checks；manual/skipped 保守处理 |
| TEA 版本不符、artifact symlink 逃逸或 gate 篡改 | filesystem / CLI | 4.10.3、真实路径 containment、source SHA 与 gate_status 校验 |
| Story Init 从本地树静默补建 issue | fake glab / temp tree | 缺 live issue 时零写入退出；重复 tracker_id 和 remote 错配阻断 |

## 验收矩阵

- P0：项目边界、状态映射、Issue Links、MR head、CI 五态、TEA fail-closed、三宿主发现。
- P1：安装包内容、版本一致、release check、GitLab store 模板与本地 tickets.py 校验。
- P2：文档链接和诊断输出可读性。

Verify: 运行 `npm test -- tests/packaging.test.mjs tests/bmad-glab` 与 `npm run check`。

