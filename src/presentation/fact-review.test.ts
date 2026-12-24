import assert from "node:assert/strict";
import { it } from "node:test";
import { EvaluateCaseResultSchema } from "../types/reply-policy.ts";
import { compareReplay, reviewFacts } from "./fact-review.ts";

const ok = { stage: "job_consultation", suggestedReply: "需要核实" };
const sample = { caseId: "a", role: "primary" as const, base: ok, draft: ok };
const blocked = { ...ok, suggestedReply: "", diagnostics: {
  initialBlockingCodes: ["citation_marker_residue"],
  semanticChecks: [{ phase: "initial", codes: ["unsupported_salary"] },
    { phase: "post_rewrite", codes: ["unsupported_availability"] }],
  failure: { blockingCodes: ["unsupported_availability"] },
} };

it("分开初稿、改写与最终问题，不将初稿残留当作终稿问题", () => {
  const r = reviewFacts({ ...sample, draft: blocked });
  assert.deepEqual(r.draft.initial, ["citation_marker_residue", "unsupported_salary"]);
  assert.deepEqual(r.draft.afterRewrite, ["unsupported_availability"]);
  assert.deepEqual(r.draft.final, ["unsupported_availability"]);
  assert.match(r.comparison, /仅草稿/);
  assert.match(r.guidance.join(""), /无法判定.*招聘状态/);
  assert.doesNotMatch(r.guidance.join(""), /薪资/);
  assert.match(reviewFacts({ ...sample, base: blocked }).comparison, /仅原策略/);
});

it("只返回脱敏主张和分档摘要，兼容缺字段的岗位", () => {
  const privateText = "王某 13812345678 幸福路28号";
  const facts = { claims: [{ claim: privateText + "17元/时" }], nonBlockingIssues: [],
    blockingIssues: [{ code: "unsupported_salary", claim: privateText + "22元", expected: "21.5元" }] };
  const item = EvaluateCaseResultSchema.parse({ ...sample, factVerification: { base: facts, draft: facts },
    evidenceSummary: { jobEvidence: { candidates: [null, { storeName: privateText,
      facts: { salary: privateText + "满100累计工作小时后21.5元/时" } }] } } });
  const review = reviewFacts(item);
  assert.equal(review.draft.issues[0]?.expected, "21.5元");
  assert.deepEqual(review.draft.excerpts, ["17元/时"]);
  assert.deepEqual(item.evidenceSummary?.jobEvidence?.salaryEvidence,
    [{ position: 2, excerpt: "满100累计工作小时、21.5元/时" }]);
  assert.doesNotMatch(JSON.stringify([review, item.evidenceSummary]), /王某|13812345678|幸福路/);
});

it("同输入复测保留波动提示，证据不足不判误审", () => {
  assert.match(compareReplay(sample, { ...sample, draft: blocked }), /摘要不完整.*交付结果变化.*最终问题变化/);
  const run = (hash: string) => ({ ...sample, draft: { ...ok, diagnostics: {
    retrieval: { candidateOrderHash: hash, displayedFactsHash: "1" } } } });
  assert.match(compareReplay(run("a"), run("b")), /展示事实变化/);
  assert.match(compareReplay(run("a"), run("a")), /一致/);
});

it("兼容不同主张格式，将终稿片段与审核主张严格分列", () => {
  const side = { claims: [{ text: "兼职" }, { value: "周结" }, { unknown: "22元" }],
    blockingIssues: [], nonBlockingIssues: [] };
  const review = reviewFacts({ ...sample, base: blocked, draft: { ...ok, suggestedReply: "基础时薪17元" },
    factVerification: { base: side, draft: side } });
  assert.equal(review.draft.claimCount, 3);
  assert.deepEqual(review.draft.excerpts, ["兼职", "周结"]);
  assert.equal(review.draft.replyExcerpt, "17元");
  assert.equal(review.base.replyExcerpt, "");
});
