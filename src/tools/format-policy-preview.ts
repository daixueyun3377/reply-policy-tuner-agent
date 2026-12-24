import { OperatorReviewSchema, reviewOutcome } from "../presentation/operator-review.ts";
import { defineTool } from "@roll-agent/sdk";
import { z } from "zod";
import {
  buildPolicyComparisonRowsFromDiff,
  buildPolicyComparisonRowsFromPatch,
  formatPolicyComparisonTable,
  formatReplyComparisonTable,
} from "../presentation/comparison.ts";
import { summarizePolicyForOperator } from "../presentation/policy-summary.ts";
import { PolicyDiffEntrySchema } from "../types/reply-policy.ts";

const FormatPolicyPreviewInputSchema = z.object({
  review: OperatorReviewSchema.optional().describe("评估后必填，预览阶段省略"),
  patch: z.record(z.unknown()).describe("待确认的 patch"),
  sampleMessage: z.string().min(1).describe("话术对比使用的示例候选人消息"),
  currentReply: z.string().describe("修改前回复（来自 preview_policy_effect）"),
  previewReply: z.string().describe("修改后回复（来自 preview_policy_effect）"),
  stage: z.string().optional().describe("招聘阶段（可选）"),
  policySummary: z
    .record(z.unknown())
    .optional()
    .describe("当前完整策略（可选，用于生成策略概览）"),
  diff: z
    .array(PolicyDiffEntrySchema)
    .optional()
    .describe("策略 diff（来自 validate_patch 或 preview_policy_effect；优先于 patch 推断）"),
  comparisonRows: z
    .array(
      z.object({
        label: z.string(),
        before: z.string(),
        after: z.string(),
      }),
    )
    .optional()
    .describe("策略对比行（可选；未提供时根据 diff 或 patch 自动生成）"),
  evaluationSummaryMarkdown: z
    .string()
    .optional()
    .describe("评估摘要 Markdown（来自 evaluate_policy_patch，可选）"),
});

const FormatPolicyPreviewOutputSchema = z.object({
  policyComparisonMarkdown: z.string(),
  replyComparisonMarkdown: z.string(),
  combinedMarkdown: z.string(),
  next: z.enum(["修正一次", "停止", "请求保存确认"]).optional(),
  policySummary: z.string().optional(),
});

export const formatPolicyPreviewTool = defineTool({
  name: "format_policy_preview",
  description:
    "按运营视角展示改动、真实话术和影响范围。预览后默认自动评估，用户只看方案时停止。评估后传入 review 获取结论及下一步，详细技术报告按需展开。修正仅限一次，必须重新校验、预览、评估。只读禁止调用写入工具。",
  input: FormatPolicyPreviewInputSchema,
  output: FormatPolicyPreviewOutputSchema,
  execute: async (input) => {
    const rows =
      input.comparisonRows !== undefined && input.comparisonRows.length > 0
        ? input.comparisonRows
        : input.diff !== undefined && input.diff.length > 0
          ? buildPolicyComparisonRowsFromDiff(input.diff)
          : buildPolicyComparisonRowsFromPatch(input.patch);

    const policyComparisonMarkdown = formatPolicyComparisonTable(rows);
    const replyComparisonMarkdown = formatReplyComparisonTable({
      sampleMessage: input.sampleMessage,
      currentReply: input.currentReply.trim() || "无可交付终稿",
      previewReply: input.previewReply.trim() || "无可交付终稿",
      ...(input.stage !== undefined ? { stage: input.stage } : {}),
    });

    const policySummary =
      input.policySummary !== undefined
        ? summarizePolicyForOperator(input.policySummary)
        : undefined;

    const sections = [
      "### 策略对比",
      policyComparisonMarkdown,
      "",
      "### 话术对比",
      replyComparisonMarkdown,
    ];

    const outcome = input.review && reviewOutcome(input.review);
    if (outcome) sections.unshift(outcome.summary, "");
    else if (input.evaluationSummaryMarkdown) sections.push("", input.evaluationSummaryMarkdown);

    return {
      ...(outcome ? { next: outcome.next } : {}),
      policyComparisonMarkdown,
      replyComparisonMarkdown,
      combinedMarkdown: sections.join("\n"),
      ...(policySummary !== undefined ? { policySummary } : {}),
    };
  },
});
