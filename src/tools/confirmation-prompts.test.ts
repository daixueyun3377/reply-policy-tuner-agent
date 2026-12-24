import { reviewOutcome } from "../presentation/operator-review.ts";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { formatPolicyPreviewTool } from "./format-policy-preview.ts";
import { UPDATE_POLICY_CONFIRMATION_MESSAGE } from "./update-policy.ts";

const review = {
  orchestration: { action: "ready_to_publish", mandatoryPublishReady: true, publishBlocked: false,
    requiresExplicitPublishConfirmation: true, judgeAdvisoryOnly: false, guidance: "" },
  finalAccepted: true, goal: "达成", findings: "先答疑再邀请", readOnly: false, revision: 0,
} as const;

it("未达目标建议调整，安全或终稿阻断禁止保存，只读永远不请求保存", () => {
  assert.equal(reviewOutcome({ ...review, goal: "未达成" }).verdict, "建议调整");
  assert.equal(reviewOutcome({ ...review, goal: "待核实" }).next, "请求保存确认");
  assert.equal(reviewOutcome({ ...review, readOnly: true }).next, "停止");
  assert.equal(reviewOutcome({ ...review, finalAccepted: false }).verdict, "禁止保存");
  assert.equal(reviewOutcome({ ...review, orchestration: { ...review.orchestration, publishBlocked: true } }).next, "停止");
  assert.equal(reviewOutcome({ ...review, orchestration: { ...review.orchestration, action: "decide_with_warnings" } }).verdict, "建议调整");
});

it("有依据才修正，修正后不得循环或绕过阻断", () => {
  const failed = { ...review, finalAccepted: false };
  assert.equal(reviewOutcome(failed).next, "停止");
  const fix = { ...failed, correction: "终稿主动介绍薪资，收敛到当前问题" };
  assert.equal(reviewOutcome(fix).next, "修正一次");
  assert.equal(reviewOutcome({ ...fix, revision: 1 }).next, "停止");
  assert.equal(reviewOutcome({ ...review, correction: fix.correction, goal: "未达成", revision: 1 }).verdict, "建议调整");
});

describe("text confirmation prompts", () => {
  it("预览不请求评估或写入确认，验收后默认展示简报", async () => {
    const input = { patch: { persona: { tone: "简洁" } }, sampleMessage: "你好", currentReply: "您好", previewReply: "你好" };
    const ctx = { llm: { generateText: async () => "" }, logger: { debug() {}, info() {}, warn() {}, error() {} } };
    const preview = await formatPolicyPreviewTool.execute(input, ctx);
    assert.doesNotMatch(preview.combinedMarkdown, /确认评估|确认保存/);
    const result = await formatPolicyPreviewTool.execute({ ...input, review, evaluationSummaryMarkdown: "技术细节" }, ctx);
    assert.match(result.combinedMarkdown, /推荐保存.*运营目标达成/);
    assert.match(result.combinedMarkdown, /共享策略/);
    assert.doesNotMatch(result.combinedMarkdown, /技术细节/);
    assert.equal(result.next, "请求保存确认");
  });

  it("asks for an explicit save reply without button language", () => {
    assert.match(UPDATE_POLICY_CONFIRMATION_MESSAGE, /共享策略.*确认保存/);
    assert.match(UPDATE_POLICY_CONFIRMATION_MESSAGE, /取消/);
    assert.doesNotMatch(UPDATE_POLICY_CONFIRMATION_MESSAGE, /点击|按钮|审批/);
  });
});
