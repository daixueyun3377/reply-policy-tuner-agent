import { defineTool } from "@roll-agent/sdk";
import { z } from "zod";
import {
  buildPolicyComparisonRowsFromDiff,
  formatPolicyComparisonTable,
  formatReplyComparisonTable,
} from "../presentation/comparison.ts";
import { previewPolicyEffect } from "../services/reply-authority-client.ts";
import { translateRasHttpError } from "../ras-errors.ts";
import { hashPolicyPatch, invalidateProposal, saveActionCheck } from "../evaluate-publish-gate.ts";
import { selectionIssue } from "../policy-actions.ts";
import { PreviewPolicyEffectResponseSchema } from "../types/reply-policy.ts";

const PreviewPolicyEffectInputSchema = z.object({
  tenantId: z.string().min(1).describe("目标运营人员 ID（tenantId）"),
  basePolicyVersion: z.string().min(1).describe("当前策略版本（从 get_policy 获取）"),
  patch: z.record(z.unknown()).describe("待预览的策略补丁"),
  sampleMessage: z
    .string()
    .optional()
    .describe("用于预览的示例候选人消息（默认用通用示例）"),
  conversationHistory: z.array(z.string()).optional().describe("对话历史（可选）"),
  recruiterUsername: z.string().optional().describe("BOSS 招聘账号名（可选；未提供时自动解析）"),
});

const PreviewPolicyEffectOutputSchema = PreviewPolicyEffectResponseSchema.extend({
  sampleMessage: z.string(),
  actionWarning: z.string().optional(),
  replyComparisonMarkdown: z.string(),
  policyComparisonMarkdown: z.string(),
});

const DEFAULT_SAMPLE_MESSAGE = "你好，想了解一下这个岗位";

export const previewPolicyEffectTool = defineTool({
  name: "preview_policy_effect",
  description:
    "生成修改前/后话术对比。先核对两侧诊断与实际终稿，有 actionWarning 时停止，排查后重新预览。预览有效后默认自动构建样本并执行安全评估。只看方案或预览时停止。只读不调用写入工具。",
  input: PreviewPolicyEffectInputSchema,
  output: PreviewPolicyEffectOutputSchema,
  execute: async (input, ctx) => {
    ctx.logger.info(`Previewing policy effect for tenant: ${input.tenantId}`);

    const check = await invalidateProposal(input, "preview");
    const candidateMessage = input.sampleMessage ?? DEFAULT_SAMPLE_MESSAGE;

    const result = await previewPolicyEffect(input.tenantId, {
      basePolicyVersion: input.basePolicyVersion,
      patch: input.patch,
      candidateMessage,
      ...(input.conversationHistory !== undefined
        ? { conversationHistory: input.conversationHistory }
        : {}),
      ...(input.recruiterUsername !== undefined
        ? { recruiterUsername: input.recruiterUsername }
        : {}),
    });

    if (!result.ok) {
      throw new Error(translateRasHttpError(result.status, "preview", result.errorMessage));
    }

    const data = result.data;
    if (data === undefined) {
      throw new Error("预览策略效果成功但响应数据为空");
    }

    if (check && check.draftPolicyVersion !== data.draftPolicyVersion) {
      throw new Error("预览草稿版本与校验不符，请重新校验。");
    }
    const actionWarning = !data.previewReply.trim() || data.draftDiagnostics?.deliverable === false ||
      data.draftDiagnostics?.failure
      ? "预览终稿不可交付，请检查失败原因与审核记录"
      : selectionIssue(check?.types[data.stage], data.draftDiagnostics?.selectedActions);
    if (check && !actionWarning) {
      await saveActionCheck(input, { ...check, previewDigest: hashPolicyPatch({
        username: data.recruiterUsername, candidateMessage, history: input.conversationHistory ?? [],
      }) });
    }
    const policyRows = buildPolicyComparisonRowsFromDiff(data.diff);

    return {
      ...data,
      ...(actionWarning ? { actionWarning } : {}),
      sampleMessage: candidateMessage,
      replyComparisonMarkdown: formatReplyComparisonTable({
        sampleMessage: candidateMessage,
        currentReply: data.currentReply,
        previewReply: data.previewReply,
        stage: data.stage,
      }),
      policyComparisonMarkdown: formatPolicyComparisonTable(policyRows),
    };
  },
});
