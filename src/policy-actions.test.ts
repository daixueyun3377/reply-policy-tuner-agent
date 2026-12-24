import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { StructuredToolError } from "@roll-agent/sdk";
import { assertEvaluatePublishGateAllowsUpdate, setEvaluateGateStoreDirForTests } from "./evaluate-publish-gate.ts";
import { setApprovalStoreDirForTests } from "./tool-action-approval.ts";
import { ActionsSchema, EvaluateCaseResultSchema, ReplyPolicyConfigSchema, STAGE_KEYS } from "./types/reply-policy.ts";
import { checkActions, checkEvaluationActions, selectionIssue } from "./policy-actions.ts";
import { summarizePolicyForOperator } from "./presentation/policy-summary.ts";
import { validatePatchTool } from "./tools/validate-patch.ts";
import { previewPolicyEffectTool } from "./tools/preview-policy-effect.ts";
import { submitEvaluatePolicyPatchTool } from "./tools/submit-evaluate-policy-patch.ts";
import { updatePolicyTool } from "./tools/update-policy.ts";

const actions = ActionsSchema.parse([
  { type: "ask_schedule", topic: " 春节 ", when: { firstTurn: true } },
  { type: "invite_location", when: { locationMissing: true } },
  { type: "invite_wechat", when: { jobSearchReason: "injected", ageGateStatus: "pass" } },
]);
const stage = { primaryGoal: "沟通", successCriteria: [], ctaStrategy: "旧文案" };
const current = ReplyPolicyConfigSchema.parse({
  stageGoals: Object.fromEntries(STAGE_KEYS.filter(k => k !== "private_channel").map(k => [k, stage])),
  persona: { tone: "", warmth: "", humor: "", length: "short", questionStyle: "",
    empathyStrategy: "", addressStyle: "", professionalIdentity: "", companyBackground: "" },
  industryVoices: {}, defaultIndustryVoiceId: "",
  hardConstraints: { rules: [{ id: "1", rule: "核实", severity: "high" }] },
  factGate: { mode: "strict", verifiableClaimTypes: [], fallbackBehavior: "handoff", forbiddenWhenMissingFacts: [] },
});
const patch = { stageGoals: { trust_building: { actions } } };
const policy = { ...current, stageGoals: { ...current.stageGoals, trust_building: { ...stage, actions } } };
const diff = [{ path: "stageGoals.trust_building.actions", after: actions }];

it("保留动作及全部条件，拒绝不合法的动作与主题", () => {
  assert.deepEqual(actions[0], { type: "ask_schedule", topic: "春节", when: { firstTurn: true } });
  for (const invalid of [null, Array(9).fill(actions[0]), [{ type: "other" }],
    [{ type: "ask_schedule" }], [{ type: "ask_schedule", topic: " " }],
    [{ type: "ask_schedule", topic: "字".repeat(65) }], [{ type: "invite_wechat", topic: "多余" }],
    [{ type: "invite_location", when: { firstTurn: "true" } }]]) {
    assert.equal(ActionsSchema.safeParse(invalid).success, false);
  }
  assert.equal(current.stageGoals.private_channel, undefined);
  assert.match(summarizePolicyForOperator(policy), /首轮.*春节.*位置未知.*检索原因.*年龄资格.*交换微信/);
  assert.match(summarizePolicyForOperator(current), /旧文案/);
});

it("检测动作丢失、重排、差异缺失和单改旧文案，允许无关修改或明确清空", () => {
  assert.deepEqual(checkActions(current, patch, policy, diff), []);
  assert.ok(checkActions(current, patch, current, diff).length);
  assert.ok(checkActions(current, patch, policy, []).length);
  assert.ok(checkActions(current, patch, policy, [{ ...diff[0]!, after: actions.toReversed() }]).length);
  assert.ok(checkActions(policy, { stageGoals: { trust_building: { ctaStrategy: "新文案" } } }, policy).length);
  assert.ok(checkActions(policy, current, policy, undefined, true).length);
  assert.ok(checkActions(policy, { stageGoals: { trust_building: { actions: null } } }, current).length);
  assert.ok(checkActions(policy, {}, current).length);
  assert.deepEqual(checkActions(policy, {}, policy), []);
  const cleared = { stageGoals: { trust_building: { ...stage, actions: [] } } };
  assert.deepEqual(checkActions(policy, cleared, { ...current, stageGoals: { ...current.stageGoals, ...cleared.stageGoals } }), []);
  const types = actions.map(a => a.type);
  assert.equal(selectionIssue(types, []), undefined);
  assert.equal(selectionIssue(types, types.slice(1)), undefined);
  assert.ok(selectionIssue(types, undefined));
  assert.ok(selectionIssue(types, types.toReversed()));
});

it("同一提案依次校验、预览、评估、文字确认和回读，异常诊断阻断保存", async t => {
  const dir = await mkdtemp(join(tmpdir(), "actions-"));
  setEvaluateGateStoreDirForTests(dir);
  setApprovalStoreDirForTests(join(dir, "approval"));
  t.after(async () => {
    setEvaluateGateStoreDirForTests(undefined);
    setApprovalStoreDirForTests(undefined);
    await rm(dir, { recursive: true, force: true });
  });
  for (const [key, value] of Object.entries({ REPLY_AUTHORITY_URL: "https://test.invalid",
    REPLY_AUTHORITY_BEARER_TOKEN: "test" })) {
    const old = process.env[key];
    process.env[key] = value;
    t.after(() => { if (old === undefined) delete process.env[key]; else process.env[key] = old; });
  }
  const ctx = { llm: { generateText: async () => "" },
    logger: { debug() {}, info() {}, warn() {}, error() {} } };
  const tenantId = "tenant";
  const input = { tenantId, basePolicyVersion: "v1", patch };
  const recruiterBinding = { platform: "zhipin", username: "测试" } as const;
  const sampleMessage = "您好，还招人吗？";
  const target = { tenantId, recruiterBinding, platform: "zhipin", conversationId: "1", candidateId: "2" } as const;
  const sample = { candidateMessage: sampleMessage, target };
  const cases = [
    { caseId: "a", role: "primary", explicitJobInquiry: true, input: sample },
    { caseId: "b", role: "regression", regressionScope: "related", explicitJobInquiry: false, input: { ...sample, candidateMessage: "我住浦东" } },
  ] as const;
  const evaluation = { ...input, cases: [...cases] };
  let oldServer = true;
  let missing = false;
  let changed = false;
  let lostJobs = false;
  let stageName = "trust_building";
  let writes = 0;
  let verified = false;
  t.mock.method(globalThis, "fetch", async (url: URL, init: RequestInit) => {
    const common = { tenantId, source: "tenant-file", warnings: [] };
    const draft = { ...common, ...input, draftPolicyVersion: "v2", diff };
    if (String(url).endsWith("resolve-recruiter-binding")) return Response.json({ tenantId, recruiterBinding });
    if (init.method === "GET") {
      verified = writes === 1;
      return Response.json({ ...common, policyVersion: verified ? "v2" : "v1", policy: verified ? policy : current });
    }
    assert.deepEqual(JSON.parse(String(init.body)).patch, patch);
    if (init.method === "PATCH") {
      writes++;
      return Response.json({ ...common, policyVersion: "v2", policy });
    }
    if (String(url).endsWith(":validate-patch")) return Response.json({ ...draft, policy: oldServer ? current : policy });
    const retrieval = { contextNeeds: ["jobs"], candidateOrderHash: "a", candidates: ["隐私"] };
    const base = { stage: stageName, suggestedReply: "你好", diagnostics: { retrieval } };
    const result = { ...base, suggestedReply: "我帮您核实。", diagnostics: {
      ...(!missing ? { selectedActions: [] } : {}), semanticChecks: [{ stage: "final" }],
      retrieval: { ...retrieval, candidateOrderHash: changed ? "b" : "a" },
    } };
    if (String(url).endsWith(":preview")) return Response.json({ ...draft, base, draft: result });
    return Response.json({ ...draft, summary: { totalCases: 2, primaryCases: 1, regressionCases: 1,
      draftFailures: 0, regressionWarnings: 0, recommendedForPublish: true, hardRecommendedForPublish: true,
      factRecommendedForPublish: true, judgeRecommendedForPublish: true },
      cases: cases.toReversed().map(({ caseId, role }) => ({ caseId, role, base, draft: result,
        baseEvidenceSummary: { jobEvidence: { candidateCount: 8 } },
        evidenceSummary: { jobEvidence: { candidateCount: lostJobs || caseId === "b" ? 0 : 8 } },
      })) });
  });
  const preview = { ...input, recruiterUsername: recruiterBinding.username, sampleMessage };
  assert.equal((await validatePatchTool.execute(input, ctx)).valid, false);
  await assert.rejects(previewPolicyEffectTool.execute(preview, ctx), /校验记录/);
  oldServer = false;
  const valid = await validatePatchTool.execute(input, ctx);
  assert.equal(valid.valid, true, JSON.stringify(valid.errors));
  assert.match(valid.policyComparisonMarkdown, /春节.*邀请提供位置/);
  await assert.rejects(submitEvaluatePolicyPatchTool.execute(evaluation, ctx), /有效预览/);
  const shown = await previewPolicyEffectTool.execute(preview, ctx);
  assert.deepEqual(shown.draftDiagnostics?.selectedActions, []);
  assert.deepEqual(shown.draftDiagnostics?.semanticChecks, [{ stage: "final" }]);
  assert.doesNotMatch(JSON.stringify(shown), /隐私/);
  stageName = "private_channel";
  assert.equal((await submitEvaluatePolicyPatchTool.execute(evaluation, ctx)).orchestration.publishBlocked, true);
  stageName = "trust_building";
  missing = true;
  assert.equal((await submitEvaluatePolicyPatchTool.execute(evaluation, ctx)).orchestration.publishBlocked, true);
  changed = true;
  const mixed = await submitEvaluatePolicyPatchTool.execute(evaluation, ctx);
  assert.equal(mixed.orchestration.publishBlocked, true);
  assert.match(mixed.orchestration.guidance, /缺少选中动作/);
  assert.ok(mixed.warnings.some(w => w.includes("候选岗位顺序")));
  missing = false;
  lostJobs = true;
  const blocked = await submitEvaluatePolicyPatchTool.execute(evaluation, ctx);
  assert.equal(blocked.orchestration.publishBlocked, true);
  assert.match(blocked.orchestration.guidance, /a：候选人明确问岗.*8 个降为 0 个/);
  assert.match(blocked.evaluationSummaryMarkdown, /b：候选岗位数 8 → 0.*仅告警/);
  await assert.rejects(assertEvaluatePublishGateAllowsUpdate(input), /暂时不能写入/);
  lostJobs = false;
  const evaluated = await submitEvaluatePolicyPatchTool.execute(evaluation, ctx);
  assert.equal(evaluated.orchestration.publishBlocked, false);
  assert.match(evaluated.evaluationSummaryMarkdown, /全部跳过/);
  assert.match(evaluated.evaluationSummaryMarkdown, /检索提醒.*仅告警，不阻断保存/);
  assert.equal(evaluated.warnings.filter(w => w.includes("候选岗位顺序")).length, 2);
  assert.equal(evaluated.orchestration.requiresExplicitPublishConfirmation, true);
  assert.equal(evaluated.caseDiagnostics[0]?.draft.goalReview.salaryFactAppended, null);
  assert.match(evaluated.evaluationSummaryMarkdown, /运营目标（独立于安全门禁）/);
  const save = { ...input, reason: "测试" };
  let id = "";
  await assert.rejects(updatePolicyTool.execute(save, ctx), (error: unknown) => {
    assert.ok(error instanceof StructuredToolError);
    id = (error.payload.details?.["approvalRequest"] as { id: string }).id;
    return true;
  });
  assert.equal(writes, 0);
  const saved = await updatePolicyTool.execute({ ...save, toolActionApproval: { id } }, ctx);
  assert.deepEqual(saved.policy, policy);
  assert.equal(verified, true);
});

it("所有补丁和阶段都按问岗意图与两侧实际岗位数判断，缺失不当作零", () => {
  const sample = {
    caseId: "general", role: "regression", regressionScope: "general", explicitJobInquiry: true,
    input: { candidateMessage: "附近有岗位吗？", target: { platform: "zhipin", tenantId: "test",
      recruiterBinding: { platform: "zhipin", username: "测试" }, conversationId: "c", candidateId: "a" } },
  } as const;
  function check(before: number | null, after: number | null, explicitJobInquiry = true) {
    const result = EvaluateCaseResultSchema.parse({
      caseId: sample.caseId, role: sample.role,
      base: { stage: "trust_building", suggestedReply: "您好" },
      draft: { stage: "job_consultation", suggestedReply: "我帮您查一下" },
      baseEvidenceSummary: { jobEvidence: { candidateCount: before } },
      evidenceSummary: { jobEvidence: { candidateCount: after } },
    });
    return checkEvaluationActions({ persona: { tone: "自然" } }, undefined, [result], [{ ...sample, explicitJobInquiry }]);
  }
  assert.equal(check(1, 0).blockingIssues.length, 1);
  assert.equal(check(1, 0, false).blockingIssues.length, 0);
  assert.equal(check(1, 0, false).retrievalWarnings.length, 1);
  assert.equal(check(0, 0).blockingIssues.length, 0);
  assert.equal(check(0, 0).retrievalWarnings.length, 0);
  for (const result of [check(null, 0), check(8, null), check(8, 1), check(0, 8)]) {
    assert.equal(result.blockingIssues.length, 0);
    assert.equal(result.retrievalWarnings.length, 1);
  }
});
