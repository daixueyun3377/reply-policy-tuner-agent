import { factExcerpt } from "../fact-excerpt.ts";
import { reviewFacts } from "./fact-review.ts";
import { reviewReplyGoals } from "./goal-review.ts";
import { formatSelectedActions } from "./policy-path-labels.ts";
import type { EvaluatePatchResponse } from "../types/reply-policy.ts";
import {
  deriveEvaluationGateDecision,
  finalBlockingCodes,
  replyUnavailable,
  deriveEvaluationOrchestration,
  type EvaluationCaseScopeOptions,
  type EvaluationOrchestration,
} from "./evaluation-orchestration.ts";

function formatFactIssues(
  issues: ReadonlyArray<{ code: string; claim?: string | undefined; expected?: string | undefined }>,
): string {
  if (issues.length === 0) {
    return "无";
  }

  return issues
    .map((issue) => {
      const parts = [issue.code];
      const claim = factExcerpt(issue.claim);
      const expected = factExcerpt(issue.expected);
      if (claim) parts.push(`主张片段「${claim}」`);
      if (expected) parts.push(`期望片段「${expected}」`);
      return parts.join(" ");
    })
    .join("；");
}

const searchReasons: Record<string, string> = {
  insufficient_search_clues: "缺少检索线索，先澄清需求，不可断言无岗位",
  not_needed: "无需检索",
  searched_empty: "已检索，未命中",
  tenant_brand_unavailable: "租户品牌不可用",
  anchor_ambiguous: "定位信息有歧义",
  anchor_not_found: "未找到定位信息",
  injected: "已注入岗位证据",
};

function describeSide(
  label: string,
  reply: EvaluatePatchResponse["cases"][number]["draft"],
  evidence: EvaluatePatchResponse["cases"][number]["evidenceSummary"],
  explicitJobInquiry?: boolean,
): string[] {
  const d = reply.diagnostics;
  const lines: string[] = [];
  const add = (name: string, value: unknown) => {
    if (value != null && value !== "" && !(Array.isArray(value) && !value.length)) {
      lines.push(`- ${label} · ${name}：${typeof value === "string" ? value : JSON.stringify(value)}`);
    }
  };
  if (replyUnavailable(reply)) {
    const failure = d?.failure;
    add("不可交付", [failure?.stage, failure?.reason, ...(failure?.blockingCodes ?? [])]
      .filter(Boolean).join(" / ") || (reply.suggestedReply.trim() ? "服务端判定失败" : "回复为空"));
    add("错误", reply.error);
  }
  const review = reviewReplyGoals(reply, explicitJobInquiry);
  add("运营目标（独立于安全门禁）", [review.status, ...review.checks].join("，"));
  add("薪资追加诊断", review.salarySource);
  if (d?.selectedActions) add("选中动作", formatSelectedActions(d.selectedActions));
  add("语义审核", d?.semanticChecks);
  add("初稿标签", d?.initialGateViolations);
  add("初稿阻断码", d?.initialBlockingCodes);
  add("改写记录", d?.rewrites);
  add("终稿硬阻断", finalBlockingCodes(reply));
  add("终稿建议（不阻断）", d?.finalAdvisoryCodes);
  const reason = d?.jobSearchReason || evidence?.jobEvidence?.searchReason || evidence?.jobSearchReason;
  const count = evidence?.jobEvidence?.candidateCount;
  const search = [
    reason ? searchReasons[reason] ?? reason : "",
    count == null ? "" : `候选岗位 ${count} 个`,
  ].filter(Boolean);
  add("岗位检索", search.join("，"));
  return lines;
}

function roleLabel(
  role: "primary" | "regression",
  isGeneralRegression: boolean,
): string {
  if (role === "primary") {
    return "本次目标样本";
  }
  return isGeneralRegression
    ? "通用回归样本（事实仅告警）"
    : "关联回归样本";
}

function orchestrationActionLabel(action: EvaluationOrchestration["action"]): string {
  const labels: Record<EvaluationOrchestration["action"], string> = {
    rollback_to_propose: "排查阻断原因并重新评估",
    decide_with_warnings: "进入 Decide，Judge 告警由用户决策",
    ready_to_publish: "可进入 Decide → Publish",
  };
  return labels[action];
}

function gateResultLabel(passed: boolean, blocked: boolean): string {
  if (passed) {
    return "✅ 通过";
  }
  return blocked ? "❌ 未通过（硬阻断）" : "⚠️ 未通过（建议性）";
}

function partitionByBaseline<T>(
  current: readonly T[],
  baseline: readonly T[],
  keyOf: (value: T) => string,
): { introduced: T[]; historical: T[] } {
  const remainingBaseline = new Map<string, number>();
  for (const value of baseline) {
    const key = keyOf(value);
    remainingBaseline.set(key, (remainingBaseline.get(key) ?? 0) + 1);
  }

  const introduced: T[] = [];
  const historical: T[] = [];
  for (const value of current) {
    const key = keyOf(value);
    const remaining = remainingBaseline.get(key) ?? 0;
    if (remaining > 0) {
      remainingBaseline.set(key, remaining - 1);
      historical.push(value);
    } else {
      introduced.push(value);
    }
  }
  return { introduced, historical };
}

/**
 * 将 evaluate 结果格式化为运营可读的 Markdown 摘要（含 RSI 编排指引）。
 */
export function formatEvaluationSummaryMarkdown(
  data: EvaluatePatchResponse,
  options: EvaluationCaseScopeOptions & { jobInquiries?: ReadonlyMap<string, boolean>; judgeEnabled?: boolean; retrievalWarnings?: readonly string[]; retryNotice?: readonly string[] } = {},
): string {
  const { summary } = data;
  const orchestration = deriveEvaluationOrchestration(data, options);
  const gateDecision = deriveEvaluationGateDecision(data, options);
  const generalRegressionCases = data.cases.filter(
    (item) =>
      item.role === "regression" &&
      options.generalRegressionCaseIds?.has(item.caseId) === true,
  ).length;
  const relatedRegressionCases = Math.max(
    0,
    summary.regressionCases - generalRegressionCases,
  );

  const rasAggregate = summary.recommendedForPublish
    ? "服务端原始综合 recommendedForPublish = true"
    : "服务端原始综合 recommendedForPublish = false";
  const effectiveResult = orchestration.publishBlocked
    ? "❌ 评估未通过，暂不可保存"
    : "✅ 本次修改未新增阻塞问题，可进入保存确认";
  const judgeRow = options.judgeEnabled === false
    ? "| L4 Frozen Rubric Judge | 未执行 | 配置已关闭模型裁判 |"
    : data.cases.length > 0 && data.cases.every((item) => item.judge?.source === "upstream_blocker")
    ? "| L4 Frozen Rubric Judge | 未执行 | 上游拦截，未调用评审模型 |"
    : `| L4 Frozen Rubric Judge | ${gateResultLabel(summary.judgeRecommendedForPublish, false)} | 未通过时展示 warning，由用户决定是否仍发布 |`;

  const lines = [
    "### 策略评估结果",
    "",
    `**编排动作**：${orchestrationActionLabel(orchestration.action)}`,
    "",
    `**最终结论**：${effectiveResult}`,
    "",
    `工具禁止保存 orchestration.publishBlocked = ${orchestration.publishBlocked}`,
    orchestration.guidance,
    ...(data.warnings.length ? ["", "**服务端提醒（请核对被筛除的表达指导）**",
      ...data.warnings.map((warning) => `- ${warning}`)] : []),
    "",
    `**${rasAggregate}**（Hard ∧ Fact ∧ Judge；Judge 未启用时 Judge 视为通过）`,
    "",
    "| 检查层 | 结果 | 编排含义 |",
    "| --- | --- | --- |",
    `| L1 Hard Gate | ${gateResultLabel(!gateDecision.hardBlocked, gateDecision.hardBlocked)} | 草稿不可交付、终稿硬违规、动作异常或明确问岗时匹配岗位从有降为零均阻断 |`,
    `| L3 Fact Verification | ${gateResultLabel(!gateDecision.factBlocked, gateDecision.factBlocked)} | primary/related 新增问题阻断；general 新增问题只告警 |`,
    judgeRow,
    `| 硬性可发布（Hard+Fact） | ${orchestration.mandatoryPublishReady ? "✅ 是" : "❌ 否"} | 与 Judge 无关的发布前置条件 |`,
    `| 本次目标样本数 | ${String(summary.primaryCases)} | |`,
    `| 关联回归样本数 | ${String(relatedRegressionCases)} | |`,
    `| 通用回归样本数 | ${String(generalRegressionCases)} | 事实问题只告警 |`,
    "",
    `草稿失败数（服务端）${summary.draftFailures}，回归提醒 ${summary.regressionWarnings} 条（提醒本身不阻断）`,
    "",
    ...(options.retryNotice ?? []),
    ...(options.blockingIssues ?? []),
    ...(options.retrievalWarnings ?? []).map(warning => `- 检索提醒 · ${warning}`),
    "### 各样本详情",
    "",
  ];

  for (const item of data.cases) {
    const isGeneralRegression =
      item.role === "regression" &&
      options.generalRegressionCaseIds?.has(item.caseId) === true;
    const draftBlocking = item.factVerification?.draft.blockingIssues ?? [];
    const draftNonBlocking = item.factVerification?.draft.nonBlockingIssues ?? [];
    const gateViolations = item.draft.gateViolations ?? [];
    const baseBlocking = item.factVerification?.base.blockingIssues ?? [];
    const baseGateViolations = item.base.gateViolations ?? [];

    lines.push(`#### ${roleLabel(item.role, isGeneralRegression)} · ${item.caseId}`);
    lines.push("");
    lines.push("| | 修改前 | 修改后 |");
    lines.push("| --- | --- | --- |");
    lines.push(`| 回复 | ${escapeCell(item.base.suggestedReply) || "（空）"} | ${escapeCell(item.draft.suggestedReply) || "（空）"} |`);
    lines.push("");
    lines.push(
      ...describeSide("基线", item.base, item.baseEvidenceSummary, options.jobInquiries?.get(item.caseId)),
      ...describeSide("草稿", item.draft, item.evidenceSummary, options.jobInquiries?.get(item.caseId)),
    );
    const review = reviewFacts(item);
    lines.push(`- 事实诊断（仅供核查）　${review.comparison}`, ...review.guidance.map(text => `- ${text}`));
    if (replyUnavailable(item.base) && replyUnavailable(item.draft)) {
      lines.push("- 原策略与草稿均不可交付，仍阻断保存。请先检查两侧失败原因，不能仅归因于本次修改。");
    }
    if (item.comparison?.draftIntroducedInitialGateViolations) lines.push("- 新增初稿标签（仅诊断）");
    if (item.comparison?.draftIntroducedAdvisoryViolations) lines.push("- 新增建议（不阻断）");
    const gateDelta = partitionByBaseline(
      gateViolations,
      baseGateViolations,
      (violation) => violation,
    );
    const factDelta = partitionByBaseline(
      draftBlocking,
      baseBlocking,
      (issue) => issue.code,
    );
    const introducedGateViolations =
      item.comparison?.draftIntroducedGateViolations === false
        ? []
        : item.comparison?.draftIntroducedGateViolations === true &&
            gateDelta.introduced.length === 0
          ? ["服务端判定本次新增违规"]
          : gateDelta.introduced;
    const historicalGateViolations =
      item.comparison?.draftIntroducedGateViolations === false
        ? gateViolations
        : item.comparison?.draftIntroducedGateViolations === true &&
            gateDelta.introduced.length === 0
          ? []
          : gateDelta.historical;

    lines.push(
      `- 本次新增 Hard Gate 违规：${introducedGateViolations.length > 0 ? introducedGateViolations.join("；") : "无"}`,
    );
    lines.push(
      `- 历史已有 Hard Gate 违规：${historicalGateViolations.length > 0 ? historicalGateViolations.join("；") : "无"}`,
    );
    lines.push(
      isGeneralRegression
        ? `- 通用回归新增事实告警（不阻塞）：${formatFactIssues(factDelta.introduced)}`
        : `- 本次新增事实阻塞：${formatFactIssues(factDelta.introduced)}`,
    );
    lines.push(`- 历史已有事实阻塞：${formatFactIssues(factDelta.historical)}`);
    lines.push(`- 事实警告（nonBlocking）：${formatFactIssues(draftNonBlocking)}`);

    if (item.judge?.source === "upstream_blocker") {
      lines.push("- 上游拦截，未调用评审模型", "");
      continue;
    }
    if (item.judge?.rationale !== undefined && item.judge.rationale.length > 0) {
      lines.push(`- L4 Judge：${item.judge.rationale}`);
    }
    if (item.judge?.winner !== undefined && item.judge.winner.length > 0) {
      lines.push(`- Judge Winner：${item.judge.winner}`);
    }

    lines.push("");
  }

  return lines.join("\n");
}

function escapeCell(value: string): string {
  return value.trim().replace(/\|/g, "\\|").replace(/\n/g, " ");
}
