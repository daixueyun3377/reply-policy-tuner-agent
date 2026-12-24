import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { ActionsSchema, STAGE_KEYS, type BuiltCase, type EvaluatePatchResponse, type PolicyDiffEntry, type ReplyPolicyConfig } from "./types/reply-policy.ts";

const stages = z.record(z.object({
  actions: ActionsSchema.optional(),
  ctaStrategy: z.string().optional(),
})).refine(goals => Object.entries(goals).every(([key, stage]) =>
  !stage.actions || STAGE_KEYS.some(k => k === key)), "未知动作阶段").optional();

export function actionPatch(patch: Record<string, unknown>) {
  return stages.parse(patch["stageGoals"]) ?? {};
}

export function checkActions(
  current: ReplyPolicyConfig,
  patch: Record<string, unknown>,
  normalized: ReplyPolicyConfig,
  diff?: PolicyDiffEntry[],
  full = false,
): string[] {
  const parsed = stages.safeParse(patch["stageGoals"]);
  if (!parsed.success) return ["阶段动作格式错误，请核对阶段、动作类型、条件、数量和排班主题。"];
  const goals = parsed.data ?? {};
  const errors: string[] = [];
  for (const key of STAGE_KEYS) {
    const before = current.stageGoals[key];
    const change = goals[key];
    const expected = change?.actions ?? before?.actions;
    const actual = normalized.stageGoals[key]?.actions;
    if (before?.actions?.length && !change?.actions &&
        (full || (change?.ctaStrategy !== undefined && change.ctaStrategy !== before.ctaStrategy))) {
      errors.push(`${key} 已有动作，须提交完整动作或明确清空。`);
    }
    if (!isDeepStrictEqual(expected, actual)) {
      errors.push(`${key} 动作、条件或顺序与预期不符，请检查服务版本。`);
    }
    if (!diff || isDeepStrictEqual(before?.actions, expected)) continue;
    const path = `stageGoals.${key}.actions`;
    const entries = diff.flatMap(d => {
      if (d.path === path || d.path.startsWith(path + "[") || d.path.startsWith(path + ".")) return [d];
      if (d.path === `stageGoals.${key}` && d.after && typeof d.after === "object" && "actions" in d.after) {
        return [{ path, after: d.after.actions }];
      }
      return [];
    });
    if (!entries.length || entries.some(d => d.path === path && !isDeepStrictEqual(d.after, expected))) {
      errors.push(`${key} 动作差异缺失或与规范化策略不符。`);
    }
  }
  return errors;
}

export function selectionIssue(types: string[] | undefined, selected: string[] | undefined) {
  if (!types?.length) return;
  if (!selected) return "缺少选中动作，请核对服务版本及阶段配置";
  let start = 0;
  for (const type of selected) {
    start = types.indexOf(type, start) + 1;
    if (!start) return "选中动作与配置类型或顺序不符";
  }
  return undefined;
}

export function checkEvaluationActions(
  patch: Record<string, unknown>,
  types: Record<string, string[]> | undefined,
  cases: EvaluatePatchResponse["cases"],
  samples: BuiltCase[],
) {
  const targets = Object.entries(actionPatch(patch)).filter(([, goal]) => goal.actions);
  const blockingIssues: string[] = [];
  const retrievalWarnings: string[] = [];
  if (targets.length && !targets.some(([key]) => cases.some(c => c.draft.stage === key))) {
    blockingIssues.push("样本未进入修改动作的阶段，请更换样本后重新预览和评估");
  }
  const inquiries = new Map(samples.map(c => [c.caseId, c.explicitJobInquiry]));
  if (inquiries.size !== samples.length || cases.length !== samples.length ||
      new Set(cases.map(c => c.caseId)).size !== cases.length) {
    throw new Error("评估样本编号重复或数量不匹配，请重新评估。");
  }
  for (const { caseId, base, draft, baseEvidenceSummary, evidenceSummary } of cases) {
    const explicit = inquiries.get(caseId);
    if (explicit === undefined) throw new Error(`无法匹配评估样本的问岗标记：${caseId}`);
    const before = baseEvidenceSummary?.jobEvidence?.candidateCount;
    const after = evidenceSummary?.jobEvidence?.candidateCount;
    const left = base.diagnostics?.retrieval;
    const right = draft.diagnostics?.retrieval;
    if (explicit && before != null && before > 0 && after === 0) {
      blockingIssues.push(`${caseId}：候选人明确问岗，匹配岗位从 ${before} 个降为 0 个，阻断保存。`);
    } else {
      const changes: string[] = [];
      if (before !== after) changes.push(`候选岗位数 ${before ?? "未知"} → ${after ?? "未知"}`);
      if (!isDeepStrictEqual(left?.contextNeeds, right?.contextNeeds)) changes.push("检索上下文");
      if (left?.candidateOrderHash !== right?.candidateOrderHash) changes.push("候选岗位顺序");
      if (left?.displayedFactsHash !== right?.displayedFactsHash) changes.push("展示事实（重点核对）");
      if (changes.length) retrievalWarnings.push(`${caseId}：${changes.join("、")}有变化，仅告警，不阻断保存。`);
    }
    const issue = selectionIssue(types?.[draft.stage], draft.diagnostics?.selectedActions);
    if (issue) blockingIssues.push(`${caseId}：${issue}`);
  }
  return { blockingIssues, retrievalWarnings };
}
