import { factExcerpt } from "../fact-excerpt.ts";
import { z } from "zod";
import { finalBlockingCodes, replyUnavailable } from "./evaluation-orchestration.ts";
import type { EvaluatePatchResponse } from "../types/reply-policy.ts";

type Sample = EvaluatePatchResponse["cases"][number];
type Side = "base" | "draft";

const SideReview = z.object({
  initial: z.array(z.string()),
  afterRewrite: z.array(z.string()),
  final: z.array(z.string()),
  issues: z.array(z.object({ code: z.string(), blocking: z.boolean(), claim: z.string(), expected: z.string() })),
  claimCount: z.number().optional(),
  excerpts: z.array(z.string()),
  replyExcerpt: z.string(),
});
export const FactReviewSchema = z.object({
  base: SideReview, draft: SideReview, comparison: z.string(), guidance: z.array(z.string()),
});

function inspectSide(item: Sample, side: Side) {
  const reply = item[side];
  const d = reply.diagnostics;
  const facts = item.factVerification?.[side];
  const checks = z.array(z.object({ phase: z.string(), codes: z.array(z.string()) }).catch({ phase: "", codes: [] }))
    .safeParse(d?.semanticChecks);
  const codes = (phase: string) => checks.data?.filter(c => c.phase === phase).flatMap(c => c.codes) ?? [];
  const issues = [true, false].flatMap(blocking =>
    (blocking ? facts?.blockingIssues : facts?.nonBlockingIssues)?.map(issue => ({
      code: issue.code, blocking, claim: factExcerpt(issue.claim), expected: factExcerpt(issue.expected),
    })) ?? []);
  const excerpts = (facts?.claims ?? []).map(c => {
    if (!c || typeof c !== "object") return factExcerpt(c);
    const fields = c as Record<string, unknown>;
    return [fields.claim, fields.text, fields.value].map(factExcerpt).find(Boolean);
  }).filter((text): text is string => !!text).slice(0, 8);
  return {
    initial: [...new Set([...(d?.initialGateViolations ?? []), ...(d?.initialBlockingCodes ?? []), ...codes("initial")])],
    afterRewrite: [...new Set(codes("post_rewrite"))],
    final: [...new Set([...(d?.failure?.blockingCodes ?? []), ...finalBlockingCodes(reply),
      ...(reply.diagnostics ? [] : reply.gateViolations ?? []),
      ...issues.filter(i => i.blocking).map(i => i.code)])],
    issues, claimCount: facts?.claims?.length, excerpts,
    // 终稿片段独立展示，不冒充审核主张，也不还原被拦截的原句。
    replyExcerpt: replyUnavailable(reply) ? "" : factExcerpt(reply.suggestedReply),
  };
}

export function reviewFacts(item: Sample) {
  const base = inspectSide(item, "base");
  const draft = inspectSide(item, "draft");
  const before = replyUnavailable(item.base) || base.final.length > 0;
  const after = replyUnavailable(item.draft) || draft.final.length > 0;
  const comparison = after
    ? before ? "两侧均有问题，先排查共同原因" : "仅草稿有问题，核查策略变更及证据差异"
    : before ? "仅原策略有问题，单次改善待复核" : "两侧未见交付或事实阻断信号";
  const guidance: string[] = [];
  if (after) {
    guidance.push("核对被拦原句与同一岗位证据，缺任一项则无法判定生成错误或审核误判");
    if (draft.final.includes("semantic_cross_job")) guidance.push("分别说明各岗位条件，适用对象不明先澄清");
    if (draft.final.includes("unsupported_salary")) guidance.push("未问薪资不展开，问薪资时核对同一岗位各档金额与条件");
    if (draft.final.includes("unsupported_availability")) guidance.push("核查指定门店当前招聘状态，证据不足先核实");
  }
  if (item.draft.diagnostics?.finalAdvisoryCodes?.includes("off_axis_fact_disclosure"))
    guidance.push("仅补充理解当前答案必需的信息");
  return { base, draft, comparison, guidance };
}

// 仅比较调用方已核对为同一输入的回放。摘要相同也不能证明全部证据相同。
export function compareReplay(first: Sample, next: Sample) {
  const changes: string[] = [];
  const a = first.draft, b = next.draft;
  const left = a.diagnostics?.retrieval, right = b.diagnostics?.retrieval;
  const known = left?.candidateOrderHash && left.displayedFactsHash &&
    right?.candidateOrderHash && right.displayedFactsHash;
  if (!known) changes.push("检索摘要不完整");
  else if (left.candidateOrderHash !== right.candidateOrderHash ||
    left.displayedFactsHash !== right.displayedFactsHash) changes.push("岗位顺序或展示事实变化");
  if (replyUnavailable(a) !== replyUnavailable(b)) changes.push("交付结果变化");
  if (a.stage !== b.stage || a.suggestedReply !== b.suggestedReply) changes.push("阶段或回复变化");
  const signature = (item: Sample) => inspectSide(item, "draft").final.sort().join(",");
  if (signature(first) !== signature(next)) changes.push("最终问题变化");
  return changes.length ? changes.join("，") : "本次交付、终稿和最终问题一致";
}
