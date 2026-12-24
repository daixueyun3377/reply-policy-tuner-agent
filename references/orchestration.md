# 编排层指南

> 入口摘要见同包 `SKILL.md` → **「上层编排 Agent（必读）」**；本文是完整步骤、batch 与 `needs_confirmation` 说明。

上层 Agent（Cursor / OpenClaw / 自定义脚本）在调用 `reply-policy-tuner-agent` 时，除 tool 本身外还需承担三类编排职责：

1. **招聘账号识别** — 通过 `browser-use-agent` 从 BOSS 页面 DOM 读取 `recruiterUsername`，供 preview / evaluate 使用
2. **RSI 评估分支** — 根据 `submit_evaluate_policy_patch` 返回的 `orchestration` 调度回 Propose / Decide+warning / Publish
3. **文字确认与工具授权** — 处理 `reset_policy` / `update_policy` 返回的 `needs_confirmation`

---

## 终稿验收（进入保存分支前执行）

**默认方案 A（仅调整推进动作）。** 先读完整策略。若现有策略已满足目标，不生成补丁。调整推进方式时，默认只提交目标阶段的 `stageGoals.<阶段>.actions`（完整有序动作数组）。保留无关动作的相对顺序、条件和主题，不重复添加，只有明确要求清空时才提交空数组。沿用原有阶段目标、推进文案、人设、事实和安全约束。

答疑原则用于验收，不自动追加到 `primaryGoal`（阶段目标）。仅当动作无法表达用户明确要求，或核实存在具体冲突、缺口时，说明原因并最小化修改相关字段，不跨字段重复。评估未通过时先定位原因，不自动扩写文案或放宽安全规则。

**失败归因与复核。** 逐侧核对 `factReview`（事实诊断）的初稿、改写后、最终问题和脱敏主张，结合岗位序号、薪资片段、适用范围及原始问题分析。片段不代表完整语义，候选数、岗位顺序均不能证明在招。原句或对应证据缺失时标记无法归因。仅当同一对象、时段的明确证据支持被拦原句时标记疑似误判，矛盾时指出生成或改写问题。两侧均失败先查共同原因，仅草稿失败再核查变更。

**稳定性与针对性修正。** 复测须对齐账号、版本、补丁、原话和历史，保留各轮结果（含 `firstAttempt`，即重试前诊断），对比检索摘要、终稿和审核变化。结果波动不直接归因于审核，不挑选成功结果。沿用既有重试限制，事实拒绝不自动重试。只在核实具体缺口后提出最小修正，跨岗混用则限定事实适用对象，主动展开则收敛回答范围，状态不明则先核实。建议不自动写入方案 A，修改后须重新校验、预览、评估。诊断不改变安全阻断或只读边界。

**回答范围。** 事实依据决定哪些内容可以说，候选人当前的问题决定需要说哪些内容。只补充正确理解答案所需的条件。不同对象的答案有差异时，先明确适用对象或分别说明差异，不把局部事实泛化。将这些原则用于检查，不默认整段写入补丁。

**按问题选择证据。** 只回答所问，保留必要条件。核对品牌、城市、门店、岗位和适用时段，逐项确认事实属于同一岗位。多个岗位分别说明，不得拼接不同门店的薪资、福利和排班。不能凭同名地点或候选数量断言附近在招。待遇有差异且岗位不明确时先澄清；缺乏证据时说明待核实。答疑后再按阶段规则推进。

预览和评估时，逐项对照候选人的明确问题、可用证据和实际终稿。核对回复是否先回答问题、保留必要条件，再执行推进动作。信息不足时应说明待核实之处或追问，不能用邀请加微信代替答复，也不能把未查到说成确定没有。发现漏答或误导时，按一次修正限制处理。

1. 只读联调先用测试租户读取版本。示例补丁如下，校验时逐项比对返回的规范化策略与差异，不能只看补丁回显。动作缺失、条件或顺序变化立即停止。

   ```json
   {"stageGoals":{"trust_building":{"actions":[{"type":"ask_schedule","topic":"春节","when":{"firstTurn":true}},{"type":"invite_location","when":{"locationMissing":true}}]}}}
   ```

2. 预览检查 `baseDiagnostics`、`draftDiagnostics`（两侧诊断）与两侧实际终稿。有 `actionWarning`（动作异常）先排查。评估检查 `caseDiagnostics`（逐样本诊断）两侧的 `stage`（阶段）、`suggestedReply`（终稿）、`diagnostics.selectedActions`（选中动作）。用首轮“您好，还招人吗？”验证先问春节出勤、再邀发小区名，不能承诺在招。关联回归覆盖已知位置或出勤、条件全跳过、年龄不合格。未触达目标阶段时更换样本重做预览。选择正确仍需核对实际文本。
3. 只改动作时固定规划、位置、品牌和岗位快照。核对 `diagnostics.retrieval` 的 `contextNeeds`（上下文需求）、`candidateOrderHash`（岗位顺序摘要）、`displayedFactsHash`（展示事实摘要，无展示时可缺）。候选人明确问岗且匹配岗位数从正数降至 0 时阻断保存。其他检索差异仅告警，展示事实变化重点提醒。询问每天四小时意愿不能泛问空闲时间或声称硬性要求。公域邀请须明确通过平台交换微信。不得编造名额、预留、住宿餐补或到店条件，不得混用工资与各项补贴、拼接不同班次。逐项核对被拦截的具体主张，区分初稿误拦、改写和终稿问题。
4. 独立语义审核由服务端控制，默认关闭，与质量裁判开关独立。检查两侧 `deliverable`（能否交付）、`failure`（失败原因）和 `semanticChecks`（审核记录，关闭时可省略）。主稿审核超时、无法判断、改写后未复审或证据不符时停止，备选失败只丢弃备选。预览和评估不签名，禁止发送。下游仅在收到 `final`（终稿）、`safeToSend === true`（可发送）及匹配签名信封后才可发送，异常或断流禁止发送草稿。
5. 只有终稿核对通过且工具允许，才进入下方保存流程。保持同一租户、版本、补丁和理由，获得明确保存授权后写入。工具自动回读新版本与完整动作，核验失败不要重复写入。版本冲突时重读并重做提案。

### 运营目标和薪资来源

按样本编号对照原问题、上下文、终稿和 `goalReview`（运营核对提示）。单列是否先答疑、是否只说必要信息、期望动作是否按顺序完成。未进入目标阶段、全部跳过、选中但未执行分别说明。终稿偏题提示要核对具体句子；无标签也要检查多说和漏答。无终稿单列，不能从分母删去。安全结论独立展示。

比较两侧 `rewrites.salaryFactAppended`（服务端薪资追加标记）。为真仅能证明发生追加，不能推断全部薪资来源；为假或缺失不能断定初稿主动写入。只有能对照初稿、改写稿与终稿时才归因具体环节。原策略已存在的问题与草稿新增问题分列，证据不足标记待确认。

## RSI Evaluate 编排分支（必读）

`submit_evaluate_policy_patch` 在服务端完成 L1 Hard Gate、L3 Fact Verification、可选 L4 Frozen Rubric Judge 后，tuner **本地推导** `orchestration` 供上层调度（tool 不会自动跳阶段）。

草稿仅因语义审核超时或未完成而失败且无其他阻断时，工具保持版本、补丁、绑定和整批样本不变，自动重评一次。与网络超时共用一次重试。内容拒绝、跨岗位混用或无依据承诺须先排查，禁止反复重评。原策略和草稿均不可交付时分别说明原因，仍阻断保存，不能仅归因于本次修改。

### 字段说明

| 字段 | 含义 |
|------|------|
| `orchestration.action` | `rollback_to_propose` \| `decide_with_warnings` \| `ready_to_publish` |
| `orchestration.publishBlocked` | 明确问岗且候选岗位数从正数降到零、动作诊断异常、任一草稿不可交付、终稿出现硬违规，或 primary/related 样本出现新增 Fact 时为 true |
| `orchestration.mandatoryPublishReady` | 本次修改未新增上述阻塞（与 Judge 无关） |
| `orchestration.judgeAdvisoryOnly` | 仅 Judge/回归告警，Hard+Fact 已通过 |
| `orchestration.guidance` | 一句话编排指引 |
| `summary.recommendedForPublish` | 服务端 Hard∧Fact∧Judge 综合；**发布决策以 orchestration 为准** |

### 自动评估与唯一保存确认

- 先识别账号、权限与目标，需求有歧义才澄清。只查看时只读策略，只要方案或预览时止于指定步骤。明确修改需求默认自动校验、预览、构建样本并评估，不要求中途确认。只读联调可以评估，始终禁止调用写入工具、请求保存或发送消息。
- 评估后按原话逐条验收。调用 `format_policy_preview`（运营报告），传入 `review`（验收结果）。原样带入本轮 `orchestration`（安全结论）和绑定解析的 `scope`（影响范围）。`finalAccepted`（终稿验收）须核对阶段、选中动作与实际顺序、问题数量及事实。缺失、动作不符或应验证的目标阶段未覆盖时不通过。独立填写 `goal`（达成、未达成或待核实）、`findings`（交付数量、目标证据和重要风险）、`readOnly`（只读）和 `revision`（初次 0，修正后 1）。
- 同一需求最多自动修正一次。仅当真实回复或策略明确暴露可解决的缺口时填写 `correction`（依据和最小改法）。共同失败、证据不足、审核波动、超时本身均不足以触发修正。禁止为通过而删减样本、变更事实来源或放宽保护。收到“修正一次”后先将次数置 1，保留原结果，按原需求只改必要字段，换新补丁并复用账号、问题、历史和样本，完整重做校验、预览、评估及验收。仍有问题即报告，不重置次数。工具已有的超时重试另计，不得原样重跑事实拒绝。
- 默认简报先给结论，再展示改了什么、候选人原话及真实新旧回复、安全与目标、失败原因和影响范围。提醒共享策略可能影响其他绑定账号，列出已核实的账号，明细不可得时不承诺仅影响当前账号。技术明细按需展开，不隐藏重要告警、无终稿或修正前失败。
- 安全阻断或终稿验收失败为“禁止保存”。安全与终稿通过但目标未达成、待核实或有质量提醒为“建议调整”，说明差距后允许用户决定。通过且目标达成为“推荐保存”。只读或报告下一步为“停止”时结束。仅非只读且下一步为“请求保存确认”时，展示报告后调用 `update_policy` 获取唯一文字确认。用户明确回复「确认保存」才可原样带回授权写入并回读核验，取消即停止。更改需求须重新评估。

### 三层安全与发布关系

| 层 | 失败时 | 能否请求保存确认 |
|----|--------|------------------------|
| 草稿不可交付或终稿硬违规 | `rollback_to_propose` | **否** |
| L3 Fact Verification（primary/related 中本次新增） | `rollback_to_propose` | **否** |
| L3 Fact Verification（general 中本次新增） | warning | **是**（Hard 通过时） |
| L3 nonBlockingIssues | 展示 warning，可继续迭代 patch | 视 Hard+Fact 而定 |
| L4 Judge（enabled） | `decide_with_warnings` | **是**（本次无新增 Hard/Fact 阻塞） |

草稿失败和终稿硬违规优先阻断。基线失败、初稿问题、改写成功、终稿建议与回归提醒不单独阻断。旧版历史标签及历史事实仅提醒。新增 Fact blocking issue 仅在 primary 或 related regression 中阻断，在 general regression 中只告警。

首次评估固定为 1 条本次目标 primary（复用 preview/用户问题）+ 1～2 条 regression，至少 1 条 `related（修改相关）`；默认生成 1 条 related + 1 条 `general（通用观察）`。general 可覆盖地点、薪资等场景，其新增事实问题只告警。相关性由 Agent 根据用户意图和完整 patch 语义判断，不写关键词正则。

所有样本均须由编排方按候选人当轮原话和上下文填写 `explicitJobInquiry`（是否明确问岗），包括通用回归。询问在招、可选岗位或具体岗位详情为是，仅问候、提供位置或说明出勤意愿为否。按样本编号比较两侧岗位证据中的 `candidateCount`（候选岗位数），缺失不视为零。此检查覆盖所有补丁和阶段。

调用 `build_evaluate_cases` 时必须把 `preview_policy_effect.sampleMessage` 原样传入 `previewSampleMessage`；Tool 会拒绝 primary 使用其他候选人问题。

Judge（模型裁判）默认启用，启用时令牌须具备 `reply-policy:judge` 权限。在 `roll.config.yaml` 注入的 `REPLY_POLICY_TUNER_POLICY_JSON` 中设置 `"judgeEnabled": false` 可关闭。关闭后摘要标为「未执行」，硬规则和事实校验继续参与发布判断。

### validate / preview / evaluate / update 分工（必读）

```text
get_policy（不传 section，读取完整策略）
  → 内部生成候选 patch
  → 对完整策略 + patch 做语义一致性检查
  → 可解决冲突：内部修正后再展示
  → 不可调整的安全冲突：直接说明限制并给替代方案
  → 禁止先推荐再自我否定

validate_patch (valid: true)
  → 仅表示结构/服务端规则合法，不替代方案语义一致性检查
  → 不向用户要确认，自动继续 preview

preview_policy_effect → 核对预览 → 默认自动构建样本并评估
submit_evaluate_policy_patch → 核对安全和运营目标 → format_policy_preview
  → 依据报告修正一次、停止或展示报告后请求唯一保存确认
```

### 编排反模式（禁止）

| 反模式 | 正确做法 |
|--------|----------|
| 仅凭预览或安全通过就请求保存 | 先验收终稿、运营目标和影响范围。只读禁止请求保存 |
| evaluate 超时/失败，仅 preview 成功，仍问「继续写入吗」或 `update_policy` | 说明评估未完成；tool 已自动降级重试，仍失败时不得写入 |
| evaluate 超时后向用户提议「跳过评估直接写入」或问「要不要先保存等会再试」 | evaluate 是 RSI 安全防线，不可跳过。tool 首次要求 1 条目标 primary + 1～2 条 regression；超时优先保留目标 primary + 1 条 related regression 重试。**零容忍跳过** |
| `ready_to_publish` / 评估全过，未展示评估摘要与对比就调用 `update_policy` 或说「已生效」 | 先展示验收简报、影响范围和话术对比，再请求文字保存确认 |
| 用户第二轮改需求（如「其他不要变」），跳过 evaluate 直接写入 | 新 patch → validate → preview → evaluate → 展示 → 文字保存确认 |
| `publishBlocked === true` 仍 `update_policy`，或问「是否确认写入」 | 有明确依据且尚未修正时最多修正一次，否则停止 |
| 用户说「先保存 / 门店后配」当作发布确认 | 硬阻断下仍零写入；口语说明 Fact/证据原因 |
| evaluate 失败后换 patch 直接 `update_policy`（如删 `factGate.forbiddenWhenMissingFacts`） | 对新 patch 完整 validate → preview → evaluate；Tool 按 patch 摘要校验 `mismatch` |
| 用删禁止项、放宽 `factGate.mode` 规避 `contradicted_location` | 扩 Reply Authority 门店证据，或改话术 patch/评估样本后重评 |
| 只读 `evaluationSummaryMarkdown` 分支 | 以 `orchestration.action`、`publishBlocked`、`orchestration.guidance` 为准 |

`submit_evaluate_policy_patch` 在 `publishBlocked === true` 时会在 `orchestration.guidance` 中附带上述约束的摘要，上层须遵守。

---

## 招聘账号识别（recruiterUsername）

### 原则

- `reply-policy-tuner-agent` **不读 DOM**，也**不依赖** browser-use 的代码级绑定
- preview / evaluate 需要 `recruiterUsername`，编排层负责提供；推荐来源是 `browser-use-agent.zhipin_get_username()`
- **不要**依赖 `REPLY_POLICY_TUNER_PREVIEW_RECRUITER_USERNAME` 环境变量或内置 fallback 作为生产路径；未显式传入 `recruiterUsername` 时可能误用错误账号

### 目标定位规则

由 Agent 按用户意图区分两条路径，不写关键词正则：

| 用户意图 | tenantId 来源 | 是否让用户选择 |
|----------|---------------|----------------|
| 查看/修改自己的策略 | 当前 BOSS 账号 → `resolve_recruiter_binding` 自动反查 | 否 |
| 明确查看/修改别人的策略 | 当前 Token 的可管理租户列表 | 是，只展示有权限的租户 |

默认流程：

```text
当前 browserInstance
→ open_platform(zhipin)
→ zhipin_get_username
→ resolve_recruiter_binding(recruiterUsername=<当前账号>)，不传 tenantId
→ 返回唯一 tenantId 并校验 Token 权限
→ 本轮 preview/evaluate 固定使用该 tenantId + recruiterUsername
```

禁止默认调用 `diagnostic_status` 后展示租户列表，也禁止遍历多个 BOSS 账号让用户选择。识别结果只作告知；当前账号错误时，让用户切换 BOSS 登录账号后重试。

修改他人策略时：

```text
diagnostic_status
→ 读取 authContext.tenantIds / adminTenantsProbe.tenants
→ 仅展示当前 Token 有权管理的 tenantId（可附 displayName）
→ 用户选择目标租户
→ 获取目标 BOSS 登录账号
→ resolve_recruiter_binding(tenantId=<目标租户>, recruiterUsername=<目标账号>)
→ 校验通过后进入策略修改
```

若目标租户没有可用的 BOSS 登录账号，提示用户登录目标账号后重试；不得改用未绑定的当前账号。

`validate_patch` / `get_policy` / `update_policy` **不需要** `recruiterUsername`。

### 注意事项

1. **默认只读取当前实例** — 不遍历多实例让用户选择；修改他人策略时才按目标租户寻找对应登录账号。
2. **`browser_status` 不会启动 Chrome** — 首次读 username 前对目标实例调用 `open_platform`。
3. **同一轮迭代固定 username** — preview 与 evaluate 必须使用同一个 `recruiterUsername`。
4. **browser-use 仅在识别账号时需要在线** — 纯读策略 / validate 不依赖 browser-use；preview / evaluate 前确保 `browser-use-agent` 服务可用。

### 解析后的 tuner 调用示例

```bash
RECRUITER="张三"
TENANT="demo-tenant-a"
VER=$(roll run reply-policy-tuner-agent get_policy --tenant-id=$TENANT --json | jq -r '.policyVersion')

roll run reply-policy-tuner-agent preview_policy_effect \
  --tenant-id=$TENANT --base-policy-version="$VER" \
  --patch='{"persona":{"questionStyle":"单轮只问一个最关键的问题"}}' \
  --recruiter-username="$RECRUITER" \
  --sample-message="你好，想了解一下这个岗位" --json

CASES=$(roll run reply-policy-tuner-agent build_evaluate_cases \
  --tenant-id=$TENANT --base-policy-version="$VER" \
  --patch='{"persona":{"questionStyle":"单轮只问一个最关键的问题"}}' \
  --recruiter-username="$RECRUITER" --preview-sample-message="你好，想了解一下这个岗位" \
  --cases='[{"caseId":"main-001","role":"primary","candidateMessage":"你好，想了解一下这个岗位","explicitJobInquiry":true},{"caseId":"related-001","role":"regression","regressionScope":"related","candidateMessage":"我住在浦东","explicitJobInquiry":false}]' \
  --json | jq -c '.cases')
roll run reply-policy-tuner-agent submit_evaluate_policy_patch \
  --tenant-id=$TENANT --base-policy-version="$VER" \
  --patch='{"persona":{"questionStyle":"单轮只问一个最关键的问题"}}' \
  --cases="$CASES" --json
```

---

## needs_confirmation 处理（Phase 2）

`reset_policy` 在 Tool policy=`confirm` 时需要确认；`update_policy` 强制至少为 `confirm`（显式 `deny` 仍优先）。首次 `roll run --json` 会返回结构化 `needs_confirmation`，上层须将其转为文字回复确认，不依赖按钮。

### 识别

```json
{
  "ok": false,
  "result": {
    "code": "needs_confirmation",
    "message": "Tool execution requires confirmation by reply-policy-tuner tool policy.",
    "details": {
      "reason": "tool_policy_confirm",
      "tool": "reset_policy",
      "target": "demo-tenant-a",
      "summary": "重置策略：清除全部自定义，回退系统默认",
      "approvalRequest": {
        "id": "<uuid>",
        "expiresAt": "<iso8601>",
        "retryInput": {
          "toolActionApproval": { "id": "<uuid>" }
        }
      }
    }
  }
}
```

### 规则

1. `code === "needs_confirmation"` 时 **不得**自动重试
2. 对话展示 `details.summary` + 已列出的影响清单，并提示回复「确认保存」或「取消」
3. 用户文字明确确认后，将 `approvalRequest.retryInput` **原样合并**进 tool 输入再次 `roll run`；回复取消则停止
4. approval **一次性**、默认 300s TTL；过期返回 `action_denied` + `approval_invalid_or_expired`
5. 回复含糊时只追问，不得写入；语义判断由 Agent 完成，不写关键词正则

### 与 roll ask 的区别

| 来源 | 含义 |
|------|------|
| `ask` 路由 `needs_confirmation` | LLM 路由置信度不足 |
| tool policy `needs_confirmation` | 副作用 tool 的人机批准 |

### roll chat 现状

`roll chat` 仍为 experimental 骨架。上层 Agent（Cursor / OpenClaw）应实现确认 UI；参见 monorepo `openclaw-roll-core-skill-template/references/errors.md`。
