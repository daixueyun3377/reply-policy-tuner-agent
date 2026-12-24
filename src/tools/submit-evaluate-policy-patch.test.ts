import assert from "node:assert/strict";
import { updatePolicyTool } from "./update-policy.ts";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
  assertEvaluatePublishGateAllowsUpdate,
  setEvaluateGateStoreDirForTests,
} from "../evaluate-publish-gate.ts";
import { loadTunerPolicyFromEnv, resetTunerPolicyForTests, setTunerPolicy } from "../policy.ts";
import {
  SubmitEvaluatePolicyPatchInputSchema,
  submitEvaluatePolicyPatchTool,
} from "./submit-evaluate-policy-patch.ts";

function builtCase(
  caseId: string,
  role: "primary" | "regression",
  regressionScope?: "related" | "general",
) {
  return {
    caseId,
    explicitJobInquiry: false,
    role,
    ...(regressionScope !== undefined ? { regressionScope } : {}),
    input: {
      candidateMessage: "候选人消息",
      target: {
        platform: "zhipin" as const,
        tenantId: "tenant-a",
        recruiterBinding: {
          platform: "zhipin" as const,
          username: "招聘账号",
        },
        conversationId: `conversation-${caseId}`,
        candidateId: `candidate-${caseId}`,
      },
    },
  };
}

describe("SubmitEvaluatePolicyPatchInputSchema", () => {
  const baseInput = {
    tenantId: "tenant-a",
    basePolicyVersion: "v1",
    patch: { persona: { tone: "自然" } },
  };

  it("rejects direct submissions without a regression case", () => {
    const result = SubmitEvaluatePolicyPatchInputSchema.safeParse({
      ...baseInput,
      cases: [builtCase("primary-001", "primary")],
    });

    assert.equal(result.success, false);
  });

  it("accepts one primary and one regression case", () => {
    const result = SubmitEvaluatePolicyPatchInputSchema.safeParse({
      ...baseInput,
      cases: [
        builtCase("primary-001", "primary"),
        builtCase("regression-001", "regression", "related"),
      ],
    });

    assert.equal(result.success, true);
  });

  it("rejects submissions with only a general regression case", () => {
    const result = SubmitEvaluatePolicyPatchInputSchema.safeParse({
      ...baseInput,
      cases: [
        builtCase("primary-001", "primary"),
        builtCase("regression-001", "regression", "general"),
      ],
    });

    assert.equal(result.success, false);
  });
});

describe("submit_evaluate_policy_patch Judge configuration", () => {
  for (const judgeEnabled of [true, false]) {
    it(judgeEnabled ? "enables Judge by default" : "keeps Judge disabled on retry", async (t) => {
      const gateDir = await mkdtemp(join(tmpdir(), "reply-policy-tuner-gate-"));
      setEvaluateGateStoreDirForTests(gateDir);
      t.after(async () => {
        resetTunerPolicyForTests();
        setEvaluateGateStoreDirForTests(undefined);
        await rm(gateDir, { recursive: true, force: true });
      });

      for (const [key, value] of Object.entries({
        REPLY_AUTHORITY_URL: "https://ras.test",
        REPLY_AUTHORITY_BEARER_TOKEN: "test-token",
      })) {
        const previous = process.env[key];
        process.env[key] = value;
        t.after(() => {
          if (previous === undefined) {
            delete process.env[key];
          } else {
            process.env[key] = previous;
          }
        });
      }

      setTunerPolicy(loadTunerPolicyFromEnv(judgeEnabled ? {} : {
        REPLY_POLICY_TUNER_POLICY_JSON: '{"judgeEnabled": false}',
      }));
      const input = {
        tenantId: "tenant-a",
        basePolicyVersion: "v1",
        patch: { persona: { tone: "自然" } },
        cases: [
          builtCase("primary-001", "primary"),
          builtCase("related-001", "regression", "related"),
          builtCase("general-001", "regression", "general"),
        ],
      };

      let failGeneral = false;
      const requests: Array<{ enabled: boolean; caseCount: number }> = [];
      t.mock.method(globalThis, "fetch", async (_url: URL, init: RequestInit) => {
        assert.equal(typeof init.body, "string");
        const body = JSON.parse(init.body as string) as {
          judge: { enabled: boolean };
          cases: Array<{ caseId: string; role: string }>;
        };
        requests.push({ enabled: body.judge.enabled, caseCount: body.cases.length });
        if (!judgeEnabled && requests.length === 1) {
          throw new DOMException("Test timeout", "AbortError");
        }

        const reply = { stage: "initial", suggestedReply: "你好" };
        return Response.json({
          tenantId: input.tenantId,
          basePolicyVersion: input.basePolicyVersion,
          draftPolicyVersion: "v2",
          summary: {
            totalCases: body.cases.length,
            primaryCases: 1,
            regressionCases: body.cases.length - 1,
            draftFailures: 0,
            regressionWarnings: 0,
            hardRecommendedForPublish: true,
            factRecommendedForPublish: true,
            judgeRecommendedForPublish: true,
            recommendedForPublish: true,
          },
          cases: body.cases.map(({ caseId, role }) => ({
            caseId, role, base: reply,
            ...(judgeEnabled ? {
              baseEvidenceSummary: { jobEvidence: { searchReason: "injected", candidateCount: 7,
                candidates: [{ storeName: "不应返回" }] } },
              evidenceSummary: { jobEvidence: { candidateCount: 0 }, candidateEvidence: "不应返回" },
            } : {}),
            draft: failGeneral && caseId === "general-001"
              ? { ...reply, suggestedReply: " ", diagnostics: {
                deliverable: false, failure: { stage: "generation", reason: "empty_generation" },
              } }
              : judgeEnabled ? { ...reply, diagnostics: { jobSearchReason: "searched_empty" } } : reply,
          })),
          warnings: [],
        });
      });

      const ctx = {
        llm: { generateText: async () => "" },
        logger: { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} },
      };
      const output = await submitEvaluatePolicyPatchTool.execute(input, ctx);

      assert.deepEqual(requests, judgeEnabled
        ? [{ enabled: true, caseCount: 3 }]
        : [{ enabled: false, caseCount: 3 }, { enabled: false, caseCount: 2 }]);
      if (!judgeEnabled) {
        assert.match(output.evaluationSummaryMarkdown, /Judge \| 未执行/);
        assert.doesNotMatch(output.evaluationSummaryMarkdown, /候选岗位/);
      } else {
        const first = output.caseDiagnostics[0]!;
        assert.equal(first.draft.diagnostics?.jobSearchReason, "searched_empty");
        assert.equal(first.baseEvidenceSummary?.jobEvidence?.candidateCount, 7);
        assert.equal(first.evidenceSummary?.jobEvidence?.candidateCount, 0);
        assert.doesNotMatch(JSON.stringify(output), /不应返回/);
        assert.match(output.evaluationSummaryMarkdown, /基线 · 岗位检索：已注入岗位证据，候选岗位 7 个/);
        assert.match(output.evaluationSummaryMarkdown, /草稿 · 岗位检索：已检索，未命中，候选岗位 0 个/);
      }
      assert.equal(output.orchestration.publishBlocked, false);
      await assertEvaluatePublishGateAllowsUpdate(input);
      if (judgeEnabled) {
        failGeneral = true;
        const failed = await submitEvaluatePolicyPatchTool.execute(input, ctx);
        assert.equal(failed.orchestration.publishBlocked, true);
        assert.equal(failed.caseDiagnostics[2]?.draft.replyEmpty, true);
        assert.equal(failed.caseDiagnostics[2]?.draft.diagnostics?.failure?.reason, "empty_generation");
        assert.match(failed.evaluationSummaryMarkdown, /草稿未能交付/);
        await assert.rejects(assertEvaluatePublishGateAllowsUpdate(input), /暂时不能写入/);
        await assert.rejects(updatePolicyTool.execute({ ...input, reason: "测试" }, ctx), /暂时不能写入/);
        assert.equal(requests.length, 2);
      }
    });
  }
});

describe("语义审核重试", () => {
  for (const scenario of ["恢复", "连续失败", "版本变化", "事实拒绝", "问岗归零", "网络超时后审核失败"]) {
    it(scenario, async t => {
      const dir = await mkdtemp(join(tmpdir(), "audit-gate-"));
      setEvaluateGateStoreDirForTests(dir);
      t.after(async () => {
        setEvaluateGateStoreDirForTests(undefined);
        await rm(dir, { recursive: true, force: true });
      });
      for (const [key, value] of Object.entries({
        REPLY_AUTHORITY_URL: "https://ras.test", REPLY_AUTHORITY_BEARER_TOKEN: "test",
      })) {
        const old = process.env[key];
        process.env[key] = value;
        t.after(() => { if (old === undefined) delete process.env[key]; else process.env[key] = old; });
      }
      const input = {
        tenantId: "tenant-a", basePolicyVersion: "v1", patch: { persona: { tone: "自然" } },
        cases: [
          { ...builtCase("p", "primary"), explicitJobInquiry: true },
          builtCase("r", "regression", "related"), builtCase("g", "regression", "general"),
        ],
      };
      const requests: string[] = [];
      const transportTimeout = scenario === "网络超时后审核失败";
      t.mock.method(globalThis, "fetch", async (_url: URL, init: RequestInit) => {
        const body = String(init.body);
        requests.push(body);
        if (transportTimeout && requests.length === 1) throw new DOMException("timeout", "AbortError");
        const { cases } = JSON.parse(body) as { cases: typeof input.cases };
        const failed = scenario !== "恢复" || requests.length === 1;
        const ok = { stage: "job_consultation", suggestedReply: "你好" };
        const rejected = scenario === "事实拒绝";
        const code = rejected ? "semantic_cross_job" :
          scenario === "连续失败" ? "semantic_incomplete" : "semantic_timeout";
        const unavailable = { ...ok, suggestedReply: "", diagnostics: {
          deliverable: false, failure: { stage: rejected ? "fact_gate_regeneration" : "semantic_audit",
            reason: rejected ? "rejected_after_regeneration" : "semantic_unavailable", blockingCodes: [code] },
        } };
        return Response.json({
          tenantId: input.tenantId, basePolicyVersion: "v1",
          draftPolicyVersion: scenario === "版本变化" && requests.length > 1 ? "v3" : "v2",
          warnings: [],
          summary: { totalCases: cases.length, primaryCases: 1, regressionCases: cases.length - 1,
            draftFailures: Number(failed), regressionWarnings: 0, hardRecommendedForPublish: !failed,
            factRecommendedForPublish: !failed, judgeRecommendedForPublish: !failed, recommendedForPublish: !failed },
          cases: cases.map(({ caseId, role }) => ({
            caseId, role, base: failed && caseId === "r" ? unavailable : ok,
            draft: failed && caseId === "r" ? unavailable : ok,
            ...(scenario === "问岗归零" && caseId === "p" ? {
              baseEvidenceSummary: { jobEvidence: { candidateCount: 8 } },
              evidenceSummary: { jobEvidence: { candidateCount: 0 } },
            } : {}),
          })),
        });
      });
      const run = submitEvaluatePolicyPatchTool.execute(input, {
        llm: { generateText: async () => "" },
        logger: { debug() {}, info() {}, warn() {}, error() {} },
      });
      if (scenario === "版本变化") await assert.rejects(run, /版本/);
      else {
        const result = await run;
        assert.equal(result.orchestration.publishBlocked, scenario !== "恢复");
        if (scenario === "恢复") {
          assert.match(result.evaluationSummaryMarkdown, /审核超时.*重试一次/);
          assert.match(result.evaluationSummaryMarkdown, /交付结果变化/);
          assert.deepEqual(result.firstAttempt.find(c => c.caseId === "r")?.factReview.draft.final, ["semantic_timeout"]);
        }
        if (scenario === "事实拒绝") {
          assert.deepEqual(result.firstAttempt, []);
          assert.match(result.caseDiagnostics.find(c => c.caseId === "r")!.factReview.comparison, /两侧均有问题/);
        }
        if (scenario === "连续失败") assert.match(result.evaluationSummaryMarkdown, /审核未完成.*重试一次/);
        if (scenario !== "恢复") assert.match(result.evaluationSummaryMarkdown, /原策略与草稿均不可交付/);
      }
      if (scenario === "恢复") await assertEvaluatePublishGateAllowsUpdate(input);
      else await assert.rejects(assertEvaluatePublishGateAllowsUpdate(input));
      assert.equal(requests.length, scenario === "问岗归零" || scenario === "事实拒绝" ? 1 : 2);
      if (requests.length === 2 && !transportTimeout) assert.equal(requests[0], requests[1]);
    });
  }
});
