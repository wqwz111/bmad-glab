# Autopilot 自主执行与人工闸门

- 默认安装模板：enabled=true、intake/consume=auto、auto_merge=false、require_ci_green=true、external_feedback disabled。
- 人工闸门：needs-human 标签、外部反馈人工接纳、低角色证据、类型冲突、路径 guardrails 失败、TEA 失败、CI 非绿、lease 冲突、MR draft/冲突/head 变化。
- 可信评论角色默认 owner/maintainer；外部反馈接纳默认 owner/maintainer。
- 模型只输出 proposal；不得写控制字段或直接接纳。
- auto_merge 资格必须同时满足同项目、默认分支、可信 MR 作者、非 draft、无冲突、CI green、路径安全、lease 有效与 head SHA 未变；merge API 必须传 sha。
- 失败保存结构化 failure marker 并结束 lease；tea_unavailable 不可自动重试；waiver 只允许维护者显式人工流程。

