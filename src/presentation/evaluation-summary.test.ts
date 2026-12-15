import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { formatEvaluationSummaryMarkdown } from "./evaluation-summary.ts";
import { EvaluatePatchResponseSchema, type EvaluatePatchResponse } from "../types/reply-policy.ts";

describe("formatEvaluationSummaryMarkdown", () => {
  it("formats publish recommendation and case details", () => {
    const data: EvaluatePatchResponse = {
      tenantId: "tenant-a",
      basePolicyVersion: "tenant-a:global-file:abc",
      draftPolicyVersion: "tenant-a:draft:def",
      summary: {
        totalCases: 1,
        primaryCases: 1,
        regressionCases: 0,
        draftFailures: 0,
        regressionWarnings: 0,
        hardRecommendedForPublish: true,
        factRecommendedForPublish: true,
        judgeRecommendedForPublish: true,
        recommendedForPublish: true,
      },
      cases: [
        {
          caseId: "main-001",
          role: "primary",
          base: { suggestedReply: "回复 A", stage: "trust_building" },
          draft: { suggestedReply: "回复 B", stage: "trust_building" },
          factVerification: {
            base: { blockingIssues: [], nonBlockingIssues: [] },
            draft: { blockingIssues: [], nonBlockingIssues: [] },
          },
        },
      ],
      warnings: [],
    };

    const markdown = formatEvaluationSummaryMarkdown(data);
    assert.match(markdown, /ready_to_publish|可进入 Decide/);
    assert.match(markdown, /本次目标样本/);
    assert.match(markdown, /回复 A/);
    assert.match(markdown, /回复 B/);
  });

  it("labels unchanged target-case failures as historical warnings", () => {
    const historicalIssue = { code: "missing_location", claim: "附近门店" };
    const data: EvaluatePatchResponse = {
      tenantId: "tenant-a",
      basePolicyVersion: "v1",
      draftPolicyVersion: "v2",
      summary: {
        totalCases: 1,
        primaryCases: 1,
        regressionCases: 0,
        draftFailures: 0,
        regressionWarnings: 1,
        hardRecommendedForPublish: false,
        factRecommendedForPublish: false,
        judgeRecommendedForPublish: true,
        recommendedForPublish: false,
      },
      cases: [
        {
          caseId: "requested-tone",
          role: "primary",
          base: {
            suggestedReply: "旧回复",
            stage: "trust_building",
            gateViolations: ["历史违规"],
          },
          draft: {
            suggestedReply: "新回复",
            stage: "trust_building",
            gateViolations: ["历史违规"],
          },
          comparison: { draftIntroducedGateViolations: false },
          factVerification: {
            base: { blockingIssues: [historicalIssue], nonBlockingIssues: [] },
            draft: {
              blockingIssues: [{ code: "missing_location", claim: "附近有哪些门店" }],
              nonBlockingIssues: [],
            },
          },
        },
      ],
      warnings: [],
    };

    const markdown = formatEvaluationSummaryMarkdown(data);
    assert.match(markdown, /本次修改未新增阻塞问题/);
    assert.match(markdown, /本次目标样本/);
    assert.match(markdown, /本次新增 Hard Gate 违规：无/);
    assert.match(markdown, /历史已有 Hard Gate 违规：历史违规/);
    assert.match(markdown, /历史已有事实阻塞：missing_location/);
  });

  it("labels new general regression fact issues as non-blocking warnings", () => {
    const data: EvaluatePatchResponse = {
      tenantId: "tenant-a",
      basePolicyVersion: "v1",
      draftPolicyVersion: "v2",
      summary: {
        totalCases: 2,
        primaryCases: 1,
        regressionCases: 1,
        draftFailures: 0,
        regressionWarnings: 1,
        hardRecommendedForPublish: true,
        factRecommendedForPublish: false,
        judgeRecommendedForPublish: true,
        recommendedForPublish: false,
      },
      cases: [
        {
          caseId: "requested-tone",
          role: "primary",
          base: { suggestedReply: "旧语气", stage: "trust_building" },
          draft: { suggestedReply: "新语气", stage: "trust_building" },
          factVerification: {
            base: { blockingIssues: [], nonBlockingIssues: [] },
            draft: { blockingIssues: [], nonBlockingIssues: [] },
          },
        },
        {
          caseId: "regression-location",
          role: "regression",
          base: { suggestedReply: "你想了解哪个区域？", stage: "job_consultation" },
          draft: { suggestedReply: "目前咱们门店分布挺广的", stage: "job_consultation" },
          factVerification: {
            base: { blockingIssues: [], nonBlockingIssues: [] },
            draft: {
              blockingIssues: [
                { code: "unsupported_location", claim: "门店分布挺广" },
              ],
              nonBlockingIssues: [],
            },
          },
        },
      ],
      warnings: [],
    };

    const markdown = formatEvaluationSummaryMarkdown(data, {
      generalRegressionCaseIds: new Set(["regression-location"]),
    });
    assert.match(markdown, /本次修改未新增阻塞问题/);
    assert.match(markdown, /通用回归样本（事实仅告警）/);
    assert.match(markdown, /通用回归新增事实告警（不阻塞）：unsupported_location/);
  });
});

it("新协议区分初稿、改写、终稿建议、检索原因和上游拦截", () => {
  const data = EvaluatePatchResponseSchema.parse({
    tenantId: "tenant", basePolicyVersion: "v1", draftPolicyVersion: "v2",
    summary: {
      totalCases: 1, primaryCases: 1, regressionCases: 0, draftFailures: 0, regressionWarnings: 1,
      hardRecommendedForPublish: true, factRecommendedForPublish: true,
      judgeRecommendedForPublish: true, recommendedForPublish: true,
    },
    warnings: ["表达指导已筛除"],
    cases: [{
      caseId: "main", role: "primary",
      base: { stage: "trust", suggestedReply: "", error: "generation_error" },
      draft: {
        stage: "trust", suggestedReply: "有证据的薪资", gateViolations: [],
        diagnostics: {
          deliverable: true, initialGateViolations: ["too_many_questions"],
          initialBlockingCodes: ["missing_salary"], finalBlockingGateCodes: [],
          finalAdvisoryCodes: ["audit_tone"], rewrites: { salary: true },
        },
      },
      baseEvidenceSummary: { jobSearchReason: "insufficient_search_clues" },
      evidenceSummary: { jobSearchReason: "injected", jobs: ["不应保留"] },
      comparison: { draftIntroducedInitialGateViolations: true, draftIntroducedAdvisoryViolations: true },
    }],
  });
  const markdown = formatEvaluationSummaryMarkdown(data);
  for (const text of ["可进入保存确认", "too_many_questions", "missing_salary", "audit_tone",
    "新增初稿标签", "新增建议", "改写记录", "generation_error", "缺少检索线索", "已注入岗位证据", "表达指导已筛除"]) {
    assert.ok(markdown.includes(text), text);
  }
  assert.ok(!JSON.stringify(data).includes("不应保留"));
  const item = data.cases[0]!;
  item.draft.diagnostics = {
    deliverable: false,
    failure: { stage: "rewrite", reason: "rejected_after_regeneration", blockingCodes: ["blocked"] },
  };
  item.judge = { source: "upstream_blocker", winner: "base" };
  const blocked = formatEvaluationSummaryMarkdown(data);
  assert.match(blocked, /暂不可保存/);
  assert.match(blocked, /rewrite .*rejected_after_regeneration .*blocked/);
  assert.match(blocked, /上游拦截，未调用评审模型/);
  assert.doesNotMatch(blocked, /Judge Winner/);
});
