import { z } from "zod";
import type { EvaluatePatchResponse } from "../types/reply-policy.ts";
import { replyUnavailable } from "./evaluation-orchestration.ts";

type Reply = EvaluatePatchResponse["cases"][number]["draft"];

export const GoalReviewSchema = z.object({
  status: z.enum(["无可交付终稿", "未达成", "重点核对", "待语义核对"]),
  checks: z.array(z.string()),
  salaryFactAppended: z.boolean().nullable(),
  salarySource: z.string(),
});

// 仅提取可直接观察的信号。是否答对、是否真正邀请及先后顺序由编排方对照上下文判断。
export function reviewReplyGoals(reply: Reply, explicitJobInquiry?: boolean): z.infer<typeof GoalReviewSchema> {
  const d = reply.diagnostics;
  const rewrites = z.record(z.unknown()).safeParse(d?.rewrites).data;
  const appended = rewrites?.["salaryFactAppended"];
  const rewritten = reply.factGateRewritten || reply.replyGateRewritten ||
    ["regenerated", "factGateRewritten", "replyGateRewritten"].some(k => rewrites?.[k] === true);
  const salarySource = appended === true ? "服务端记录了薪资追加，仍须核对终稿"
    : appended === false ? (rewritten ? "未记录薪资追加，发生过改写，无法区分初稿与改写来源"
      : "未记录薪资追加，缺少初稿对照，来源待确认")
    : "未返回薪资追加标记，来源待确认";

  const unavailable = replyUnavailable(reply);
  const checks: string[] = [];
  const wechat = d?.selectedActions?.includes("invite_wechat");
  const missing = wechat && !reply.suggestedReply.includes("微信");
  const offAxis = d?.finalAdvisoryCodes?.includes("off_axis_fact_disclosure");
  if (!unavailable) {
    if (explicitJobInquiry) checks.push("逐项核对是否先答疑或作必要澄清");
    if (offAxis) checks.push("终稿可能披露未询问的信息");
    if (wechat) checks.push(missing ? "选中微信邀请，终稿未明确提及微信" : "核对是否明确邀请通过平台交换微信及邀请顺序");
  }
  return {
    status: unavailable ? "无可交付终稿" : missing ? "未达成" : offAxis ? "重点核对" : "待语义核对",
    checks,
    salaryFactAppended: typeof appended === "boolean" ? appended : null,
    salarySource,
  };
}
