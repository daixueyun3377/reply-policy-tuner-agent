import { z } from "zod";
import { EvaluationOrchestrationSchema } from "./evaluation-orchestration.ts";

export const scopeNotice = "保存将修改当前运营人员的共享策略，可能影响其他绑定账号。";

export const OperatorReviewSchema = z.object({
  orchestration: EvaluationOrchestrationSchema.describe("原样使用本轮评估的安全结论"),
  finalAccepted: z.boolean().describe("已完成阶段、动作、顺序及事实验收，不能用安全检查替代"),
  goal: z.enum(["达成", "未达成", "待核实"]).describe("结合原问题与各条真实终稿判定"),
  findings: z.string().trim().min(1).describe("简述交付情况、目标证据、阻断原因和重要告警"),
  scope: z.string().optional().describe("绑定解析返回的影响范围"),
  readOnly: z.boolean(),
  revision: z.union([z.literal(0), z.literal(1)]).describe("同一需求初稿为 0，唯一一次自动修正后为 1"),
  correction: z.string().trim().min(1).optional().describe("仅填有直接证据且策略可修正的具体缺口和改法，禁止猜测"),
});

// 仅供上层编排，绝不发放保存资格。有效性与文字授权仍由写入工具独立校验。
export function reviewOutcome(review: z.infer<typeof OperatorReviewSchema>) {
  const { orchestration: gate, goal } = review;
  const blocked = gate.publishBlocked || !gate.mandatoryPublishReady ||
    gate.action === "rollback_to_propose" || !review.finalAccepted;
  const revise = review.revision === 0 && !!review.correction && (blocked || goal === "未达成");
  const verdict = blocked ? "禁止保存" : goal !== "达成" || gate.action === "decide_with_warnings"
    ? "建议调整" : "推荐保存";
  const next = revise ? "修正一次" : blocked || review.readOnly ? "停止" : "请求保存确认";
  const lines = [
    `**${verdict}**　运营目标${goal}`,
    review.findings,
    `影响范围　${review.scope?.trim() || scopeNotice}`,
  ];
  if (revise) lines.push(`拟修正　${review.correction}\n\n修正后重新校验、预览和评估。`);
  if (review.readOnly) lines.push("本轮只读，未保存策略，未发送消息。");
  return { verdict, next, summary: lines.join("\n\n") } as const;
}
