import { compareReplay, FactReviewSchema, reviewFacts } from "../presentation/fact-review.ts";
import { GoalReviewSchema, reviewReplyGoals } from "../presentation/goal-review.ts";
import { defineTool } from "@roll-agent/sdk";
import { z } from "zod";
import {
  capCasesForFirstAttempt,
  degradeCasesForRetry,
  formatCapCasesWarning,
  formatDegradeCasesWarning,
} from "../evaluate-case-selection.ts";
import {
  deriveEvaluationGateDecision,
  deriveEvaluationOrchestration,
} from "../presentation/evaluation-orchestration.ts";
import { formatEvaluationSummaryMarkdown } from "../presentation/evaluation-summary.ts";
import { getTunerPolicy } from "../policy.ts";
import { evaluatePolicyPatch, isReplyAuthorityTimeout } from "../services/reply-authority-client.ts";
import { retryableAuditFailures } from "../semantic-retry.ts";
import { checkEvaluationActions } from "../policy-actions.ts";
import { invalidateProposal, readActionCheck, hashPolicyPatch, recordEvaluatePublishGate } from "../evaluate-publish-gate.ts";
import { translateRasHttpError } from "../ras-errors.ts";
import { EvaluationOrchestrationSchema } from "../presentation/evaluation-orchestration.ts";
import { SearchDiagnosticSchema, BuiltCaseSchema, EvaluateSummarySchema, EvaluateCaseResultSchema, EvaluateReplyResultSchema } from "../types/reply-policy.ts";

export const SubmitEvaluatePolicyPatchInputSchema = z.object({
  tenantId: z.string().min(1).describe("目标运营人员 ID（tenantId）"),
  basePolicyVersion: z.string().min(1).describe("当前策略版本"),
  patch: z.record(z.unknown()).describe("待评估的策略补丁"),
  cases: z
    .array(BuiltCaseSchema)
    .min(2)
    .max(5)
    .refine((cases) => cases.some((item) => item.role === "primary"), {
      message: "聚焦评估至少需要 1 条本次目标 primary",
    })
    .refine((cases) => cases.some((item) => item.role === "regression"), {
      message: "聚焦评估至少需要 1 条 regression，禁止零回归评估",
    })
    .refine(
      (cases) =>
        cases
          .filter((item) => item.role === "regression")
          .every((item) => item.regressionScope !== undefined),
      {
        message: "每条 regression 都必须声明 regressionScope=related 或 general",
      },
    )
    .refine(
      (cases) =>
        cases.some(
          (item) =>
            item.role === "regression" &&
            item.regressionScope === "related",
        ),
      {
        message: "聚焦评估至少需要 1 条 regressionScope=related 的回归样本",
      },
    )
    .refine(
      (cases) =>
        cases.every(
          (item) => item.role !== "primary" || item.regressionScope === undefined,
        ),
      {
        message: "primary 不得设置 regressionScope",
      },
    )
    .describe(
      "从 build_evaluate_cases 获取的聚焦评估用例：1 条本次目标 primary + 1～2 条 regression，至少 1 条 related；默认 1 条 related + 1 条 general。多余用例会被裁掉，零回归会被拒绝",
    ),
});

const DiagnosticSideSchema = EvaluateReplyResultSchema
  .extend({ replyEmpty: z.boolean(), goalReview: GoalReviewSchema });
const CaseDiagnosticSchema = EvaluateCaseResultSchema.omit({ factVerification: true }).extend({
  evidenceSummary: SearchDiagnosticSchema.nullish(),
  baseEvidenceSummary: SearchDiagnosticSchema.nullish(),
  factReview: FactReviewSchema,
  base: DiagnosticSideSchema,
  draft: DiagnosticSideSchema,
  judge: z.object({ source: z.string().optional() }).optional(),
});

const SubmitEvaluatePolicyPatchOutputSchema = z.object({
  tenantId: z.string(),
  basePolicyVersion: z.string(),
  draftPolicyVersion: z.string(),
  summary: EvaluateSummarySchema,
  /** 服务端综合结论（Hard ∧ Fact ∧ Judge） */
  recommendedForPublish: z.boolean(),
  /** RSI 编排动作：上层 Agent 据此决定回 Propose / Decide+warning / 可发布 */
  orchestration: EvaluationOrchestrationSchema,
  caseDiagnostics: z.array(CaseDiagnosticSchema),
  firstAttempt: z.array(z.object({ caseId: z.string(), factReview: FactReviewSchema })),
  evaluationSummaryMarkdown: z.string(),
  warnings: z.array(z.string()),
});

type BuiltCase = z.infer<typeof BuiltCaseSchema>;

type EvaluateAttemptLabel = "first" | "retry";

function evaluateTimerLabel(attempt: EvaluateAttemptLabel): string {
  return `submit_evaluate_policy_patch:evaluate:${attempt}`;
}

export const submitEvaluatePolicyPatchTool = defineTool({
  name: "submit_evaluate_policy_patch",
  description:
    "默认自动提交聚焦安全评估，结束后用 format_policy_preview 验收并展示简报。只读禁止调用写入工具。首次评估必须包含 1 条本次目标 primary 和 1～2 条 regression，至少 1 条 related；默认 1 条 related + 1 条 general。任一草稿不可交付、终稿有硬违规或明确问岗时匹配岗位从有降为零均阻断。初稿问题与建议单独展示。新增事实问题在目标与关联样本阻断，在通用回归只告警。仅语义审核超时或未完成时原样重试一次，网络超时优先保留关联回归，两者共用一次重试。按 factReview（事实诊断）核查两侧和改写过程，缺证据不得断言误判。逐侧查看 goalReview（运营目标与薪资追加诊断），按原问题核对终稿答疑、范围、推进顺序和事实，安全通过不代表运营目标达成。保存前须完成核对，并满足 orchestration.publishBlocked=false",
  input: SubmitEvaluatePolicyPatchInputSchema,
  output: SubmitEvaluatePolicyPatchOutputSchema,
  execute: async (input, ctx) => {
    ctx.logger.info(`Submitting evaluate policy patch for tenant: ${input.tenantId}`);
    const { judgeEnabled } = getTunerPolicy();

    const { cases: firstAttemptCases, capped: cappedBeforeFirstAttempt } = capCasesForFirstAttempt(
      input.cases,
    );

    await invalidateProposal(input, "evaluate");
    const check = await readActionCheck(input);
    if (check) {
      const primary = firstAttemptCases.find(c => c.role === "primary")!.input;
      const username = primary.target.recruiterBinding.username;
      if (check.previewDigest !== hashPolicyPatch({
        username, candidateMessage: primary.candidateMessage, history: primary.conversationHistory ?? [],
      }) || firstAttemptCases.some(c => c.input.target.tenantId !== input.tenantId ||
        c.input.target.recruiterBinding.username !== username)) {
        throw new Error("请先完成同一补丁的有效预览，并保持招聘账号、主样本消息和历史一致。");
      }
    }

    const callEvaluate = async (cases: BuiltCase[], attempt: EvaluateAttemptLabel) => {
      console.time(evaluateTimerLabel(attempt));
      try {
        return await evaluatePolicyPatch(input.tenantId, {
          basePolicyVersion: input.basePolicyVersion,
          patch: input.patch,
          cases: cases.map((c) => ({
            caseId: c.caseId,
            role: c.role,
            ...(c.tags !== undefined ? { tags: c.tags } : {}),
            input: {
              candidateMessage: c.input.candidateMessage,
              ...(c.input.conversationHistory !== undefined
                ? { conversationHistory: c.input.conversationHistory }
                : {}),
              target: c.input.target,
            },
          })),
          judge: { enabled: judgeEnabled },
        });
      } finally {
        console.timeEnd(evaluateTimerLabel(attempt));
      }
    };

    let result;
    let usedCases = firstAttemptCases;
    const preAttemptWarnings: string[] = cappedBeforeFirstAttempt
      ? [formatCapCasesWarning(input.cases.length, firstAttemptCases.length)]
      : [];

    try {
      result = await callEvaluate(firstAttemptCases, "first");
    } catch (error) {
      if (!isReplyAuthorityTimeout(error)) {
        throw error;
      }

      const degraded = degradeCasesForRetry(firstAttemptCases);
      if (degraded === undefined) {
        throw new Error(
          `评估超时：本次 ${firstAttemptCases.length} 条用例已无法继续精简，仍未在限定时间内完成。请稍后重试，或检查 Reply Authority Service 是否繁忙。`,
        );
      }

      ctx.logger.info(
        `Evaluate timed out with ${firstAttemptCases.length} cases; retrying with degraded ${degraded.length} cases`,
      );

      try {
        result = await callEvaluate(degraded, "retry");
        usedCases = degraded;
      } catch (retryError) {
        if (isReplyAuthorityTimeout(retryError)) {
          throw new Error(
            `评估两次超时：先后用 ${firstAttemptCases.length} 条、${degraded.length} 条用例都未在限定时间内完成。请稍后重试，或减少要评估的场景。`,
          );
        }
        throw retryError;
      }
    }

    function inspect(response: Awaited<ReturnType<typeof callEvaluate>>, expectedVersion?: string) {
      if (!response.ok) {
        throw new Error(translateRasHttpError(response.status, "evaluate", response.errorMessage));
      }
      const data = response.data;
      if (!data) throw new Error("评估补丁成功但响应数据为空");
      if (data.tenantId !== input.tenantId || data.basePolicyVersion !== input.basePolicyVersion ||
          (expectedVersion !== undefined && expectedVersion !== data.draftPolicyVersion)) {
        throw new Error("评估租户或版本与预览或首轮评估不符，请重新读取策略并生成提案。");
      }
      if (data.cases.some(item => !usedCases.some(c => c.caseId === item.caseId && c.role === item.role))) {
        throw new Error("评估样本编号或角色不匹配，请重新评估。");
      }
      return { data, ...checkEvaluationActions(input.patch, check?.types, data.cases, usedCases) };
    }

    let evaluated = inspect(result, check?.draftPolicyVersion);
    const retryable = usedCases === firstAttemptCases && !evaluated.blockingIssues.length
      ? retryableAuditFailures(evaluated.data) : [];
    const retryNotice = retryable.length
      ? [`首轮${retryable.join("、")}，已用相同版本、补丁及全部样本重试一次，以下为重试结果。`] : [];
    const firstReview = retryable.length ? evaluated.data.cases : [];
    if (retryable.length) {
      ctx.logger.info(retryNotice[0]!);
      const retry = await callEvaluate(usedCases, "retry");
      evaluated = inspect(retry, evaluated.data.draftPolicyVersion);
      for (const first of firstReview) {
        const next = evaluated.data.cases.find(c => c.caseId === first.caseId);
        if (next) retryNotice.push(`${first.caseId} 同输入复测，${compareReplay(first, next)}`);
      }
    }
    const { data, blockingIssues, retrievalWarnings } = evaluated;
    const generalRegressionCaseIds = new Set(
      usedCases
        .filter(
          (item) =>
            item.role === "regression" &&
            item.regressionScope === "general",
        )
        .map((item) => item.caseId),
    );
    const scopeOptions = { generalRegressionCaseIds, blockingIssues };
    const orchestration = deriveEvaluationOrchestration(data, scopeOptions);
    const gateDecision = deriveEvaluationGateDecision(data, scopeOptions);

    await recordEvaluatePublishGate({
      tenantId: data.tenantId,
      basePolicyVersion: data.basePolicyVersion,
      patchDigest: hashPolicyPatch(input.patch),
      recommendedForPublish: data.summary.recommendedForPublish,
      hardRecommendedForPublish: !gateDecision.hardBlocked,
      factRecommendedForPublish: !gateDecision.factBlocked,
      publishBlocked: orchestration.publishBlocked,
      orchestrationAction: orchestration.action,
      evaluatedAtMs: Date.now(),
      draftPolicyVersion: data.draftPolicyVersion,
    });

    const degradedNotice =
      usedCases.length < firstAttemptCases.length
        ? [formatDegradeCasesWarning(firstAttemptCases.length, usedCases.length)]
        : [];
    const advisoryFactNotice =
      gateDecision.advisoryFactIssues > 0
        ? [
            `通用回归发现 ${String(gateDecision.advisoryFactIssues)} 个本次新增事实问题，仅告警、不阻断本次保存。`,
          ]
        : [];

    const jobInquiries = new Map(usedCases.map(c => [c.caseId, c.explicitJobInquiry]));
    return {
      tenantId: data.tenantId,
      basePolicyVersion: data.basePolicyVersion,
      draftPolicyVersion: data.draftPolicyVersion,
      summary: data.summary,
      recommendedForPublish: data.summary.recommendedForPublish,
      orchestration,
      firstAttempt: firstReview.map(item => ({ caseId: item.caseId, factReview: reviewFacts(item) })),
      caseDiagnostics: data.cases.map((item) => CaseDiagnosticSchema.parse({
        ...item,
        factReview: reviewFacts(item),
        base: { ...item.base, replyEmpty: !item.base.suggestedReply.trim(),
          goalReview: reviewReplyGoals(item.base, jobInquiries.get(item.caseId)) },
        draft: { ...item.draft, replyEmpty: !item.draft.suggestedReply.trim(),
          goalReview: reviewReplyGoals(item.draft, jobInquiries.get(item.caseId)) },
      })),
      evaluationSummaryMarkdown: formatEvaluationSummaryMarkdown(data, {
        ...scopeOptions,
        retrievalWarnings,
        retryNotice,
        jobInquiries,
        judgeEnabled,
      }),
      warnings: [
        ...blockingIssues,
        ...retrievalWarnings,
        ...retryNotice,
        ...preAttemptWarnings,
        ...degradedNotice,
        ...advisoryFactNotice,
        ...data.warnings,
      ],
    };
  },
});
