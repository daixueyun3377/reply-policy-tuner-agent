import type { EvaluationOrchestrationAction } from "./presentation/evaluation-orchestration.ts";

export type EvaluatePublishGateBlockReason =
  | "missing_evaluate"
  | "corrupt_record"
  | "expired"
  | "mismatch"
  | "hard_block"
  | "not_recommended";

export function buildEvaluatePublishGateUserMessage(input: {
  reason: EvaluatePublishGateBlockReason;
  orchestrationAction?: EvaluationOrchestrationAction;
}): string {
  switch (input.reason) {
    case "missing_evaluate":
      return "这次修改还没有完成评估，暂时不能保存。请先完成策略评估，通过后再请求保存确认。";
    case "corrupt_record":
      return "评估记录异常，请重新做一次完整评估后再保存。";
    case "expired":
      return "之前的评估结果已过期，请重新评估一次；通过后再请求保存确认。";
    case "mismatch":
      return "当前要保存的内容和刚才评估时不一致。请用同一套修改重新评估，通过后再保存。";
    case "hard_block":
      return "这次改动还没通过安全评估，暂时不能写入。请先排查明确问岗时匹配岗位降为零、动作异常、草稿交付失败、终稿硬违规或事实不符的原因，再重新评估。";
    case "not_recommended":
      return "这次改动还没通过硬性安全校验或事实核对，暂时不能写入。请先根据评估结果调整修改方案，重新评估通过后再保存。";
  }
}
