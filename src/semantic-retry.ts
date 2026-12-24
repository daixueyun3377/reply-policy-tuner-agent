import { replyUnavailable } from "./presentation/evaluation-orchestration.ts";
import type { EvaluatePatchResponse } from "./types/reply-policy.ts";

const transientCodes = new Set(["semantic_timeout", "semantic_incomplete"]);
const auditFailure = "semantic_review_unavailable";

// 仅当全部草稿失败均能归因于审核暂不可用时，才允许整批重评。
export function retryableAuditFailures(data: EvaluatePatchResponse): string[] {
  const failures: string[] = [];
  for (const { caseId, draft, comparison, factVerification } of data.cases) {
    const unavailable = replyUnavailable(draft);
    const failure = draft.diagnostics?.failure;
    const codes = failure?.blockingCodes ?? [];
    if (unavailable) {
      if (failure?.stage !== "semantic_audit" || !codes.length ||
          !codes.every(code => transientCodes.has(code))) return [];
      failures.push(`${caseId}（${codes.includes("semantic_timeout") ? "审核超时" : "审核未完成"}）`);
    }
    const blockers = [
      ...(draft.gateViolations ?? []),
      ...(draft.diagnostics?.finalBlockingGateCodes ?? []),
      ...(factVerification?.draft.blockingIssues.map(issue => issue.code) ?? []),
    ];
    if (blockers.some(code => !unavailable || (code !== auditFailure && !transientCodes.has(code))) ||
        (comparison?.draftIntroducedGateViolations && !blockers.length)) return [];
  }
  return data.summary.draftFailures > failures.length ? [] : failures;
}
