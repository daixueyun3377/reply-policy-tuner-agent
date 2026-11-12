import assert from "node:assert/strict";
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
          cases: body.cases.map(({ caseId, role }) => ({ caseId, role, base: reply, draft: reply })),
          warnings: [],
        });
      });

      const output = await submitEvaluatePolicyPatchTool.execute(input, {
        llm: { generateText: async () => "" },
        logger: { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} },
      });

      assert.deepEqual(requests, judgeEnabled
        ? [{ enabled: true, caseCount: 3 }]
        : [{ enabled: false, caseCount: 3 }, { enabled: false, caseCount: 2 }]);
      if (!judgeEnabled) {
        assert.match(output.evaluationSummaryMarkdown, /Judge \| 未执行/);
      }
      assert.equal(output.orchestration.publishBlocked, false);
      await assertEvaluatePublishGateAllowsUpdate(input);
    });
  }
});
