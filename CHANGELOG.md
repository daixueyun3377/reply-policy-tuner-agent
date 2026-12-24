# @roll-agent/reply-policy-tuner-agent

## 0.4.0

- 默认自动评估，单列运营目标，有明确依据时最多修正一次并完整复评。简报展示共享策略范围，仅保存前确认。
- 默认按方案 A 调整推进动作。分开报告初稿、改写后与最终问题，提供脱敏事实片段、同输入复测对照和针对性核查建议。诊断不改变保存门禁。
- 精简新增指导，单列运营目标核对和两侧薪资追加诊断，不改变安全门禁。
- 只调整必要字段，按同一岗位证据答疑。草稿仅因语义审核超时或未完成而失败时原样重试一次。
- 支持按阶段保留和展示有序动作、主题及条件。校验核对规范化结果和差异，保存后回读版本与动作。
- 预览、评估返回两侧终稿、动作选择、语义审核和检索摘要。动作诊断缺失或乱序会阻止保存。候选人明确问岗且匹配岗位数从正数降至 0 时阻断保存。其他检索差异仅告警，展示事实变化重点提醒。
- 升级前未保存的提案需重新校验、预览、评估和确认。服务端部署及审核开关独立。

## 0.3.0

- 适配评估终稿诊断，区分建议、改写和交付失败。保留旧版响应兼容和事实核验。
- 校验突出表达指导筛除提醒，评估新增逐条诊断、检索原因与评审来源。
- 旧保存资格失效，待保存修改需重新评估并确认。

### Patch Changes

- 招聘账号绑定解析新增进程内短 TTL 缓存（`resolveRecruiterUsername`）：一轮迭代内复用同一 `tenantId`+`username` 的解析结果，避免 `preview_policy_effect` / `resolve_recruiter_binding` 重复触发 `POST /resolve-recruiter-binding` 往返与候选串行试探；仅缓存成功结果，失败不缓存。可通过 `REPLY_POLICY_TUNER_BINDING_CACHE_TTL_MS` 配置 TTL（默认 60000，设为 0 禁用）

## 0.1.0

### Minor Changes

- 严格对齐 reply-policy 迭代循环：`validate_patch` → `evaluate_policy_patch` → `preview_policy_effect` → `update_policy`
- 新增 `GET /auth/context` 探测（`diagnostic_status.authContext`）
- 预览迁移至 `POST /reply-policy:preview`（移除 `generate-signed-reply` workaround）
- 新增 `validate_patch`、`evaluate_policy_patch` tools；`preview_policy_effect` 输入改为 `basePolicyVersion` + `patch`
- 策略对比优先使用 API `diff` 真实 before/after
