import { factExcerpt } from "../fact-excerpt.ts";
import { z } from "zod";

// ========== StageGoalPolicy ==========

const when = z.object({
  firstTurn: z.boolean().optional(),
  locationMissing: z.boolean().optional(),
  jobSearchReason: z.string().min(1).optional(),
  ageGateStatus: z.string().min(1).optional(),
}).strict().optional();

export const PolicyActionSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("ask_schedule"), topic: z.string().trim().min(1).max(64), when }).strict(),
  z.object({ type: z.literal("invite_location"), when }).strict(),
  z.object({ type: z.literal("invite_wechat"), when }).strict(),
]);
export const ActionsSchema = z.array(PolicyActionSchema).max(8);
export type PolicyAction = z.infer<typeof PolicyActionSchema>;

export const StageGoalPolicySchema = z.object({
  description: z.string().optional(),
  primaryGoal: z.string(),
  successCriteria: z.array(z.string()),
  ctaStrategy: z.string(),
  actions: ActionsSchema.optional(),
  disallowedActions: z.array(z.string()).optional(),
});

export type StageGoalPolicy = z.infer<typeof StageGoalPolicySchema>;

// ========== StageGoals ==========

export const STAGE_KEYS = [
  "trust_building",
  "private_channel",
  "qualify_candidate",
  "job_consultation",
  "interview_scheduling",
  "onboard_followup",
] as const;

export type StageKey = (typeof STAGE_KEYS)[number];

export const StageGoalsSchema = z.object({
  trust_building: StageGoalPolicySchema,
  private_channel: StageGoalPolicySchema.optional(),
  qualify_candidate: StageGoalPolicySchema,
  job_consultation: StageGoalPolicySchema,
  interview_scheduling: StageGoalPolicySchema,
  onboard_followup: StageGoalPolicySchema,
});

export type StageGoals = z.infer<typeof StageGoalsSchema>;

// ========== Persona ==========

export const PERSONA_LENGTH_VALUES = ["short", "medium", "long"] as const;

export const PersonaSchema = z.object({
  tone: z.string(),
  warmth: z.string(),
  humor: z.string(),
  length: z.enum(PERSONA_LENGTH_VALUES),
  questionStyle: z.string(),
  empathyStrategy: z.string(),
  addressStyle: z.string(),
  professionalIdentity: z.string(),
  companyBackground: z.string(),
});

export type Persona = z.infer<typeof PersonaSchema>;

// ========== IndustryVoice ==========

export const IndustryVoiceSchema = z.object({
  name: z.string(),
  industryBackground: z.string(),
  jargon: z.array(z.string()),
  styleKeywords: z.array(z.string()),
  tabooPhrases: z.array(z.string()),
  guidance: z.array(z.string()),
});

export type IndustryVoice = z.infer<typeof IndustryVoiceSchema>;

export const IndustryVoicesSchema = z.record(z.string(), IndustryVoiceSchema);

// ========== HardConstraints ==========

export const SEVERITY_VALUES = ["high", "medium", "low"] as const;

export const HardConstraintRuleSchema = z.object({
  id: z.string(),
  rule: z.string(),
  severity: z.enum(SEVERITY_VALUES),
});

export const HardConstraintsSchema = z.object({
  rules: z.array(HardConstraintRuleSchema).min(1),
});

export type HardConstraints = z.infer<typeof HardConstraintsSchema>;

// ========== FactGate ==========

export const FACT_GATE_MODE_VALUES = ["strict", "balanced", "open"] as const;
export const FALLBACK_BEHAVIOR_VALUES = ["generic_answer", "ask_followup", "handoff"] as const;

export const FactGateSchema = z.object({
  mode: z.enum(FACT_GATE_MODE_VALUES),
  verifiableClaimTypes: z.array(z.string()),
  fallbackBehavior: z.enum(FALLBACK_BEHAVIOR_VALUES),
  forbiddenWhenMissingFacts: z.array(z.string()),
});

export type FactGate = z.infer<typeof FactGateSchema>;

// ========== QualificationPolicy ==========

export const REDIRECT_PRIORITY_VALUES = ["low", "medium", "high"] as const;

export const QualificationPolicySchema = z
  .object({
    age: z
      .object({
        enabled: z.boolean().optional(),
        revealRange: z.boolean().optional(),
        failStrategy: z.string().optional(),
        unknownStrategy: z.string().optional(),
        passStrategy: z.string().optional(),
        allowRedirect: z.boolean().optional(),
        redirectPriority: z.enum(REDIRECT_PRIORITY_VALUES).optional(),
      })
      .optional(),
  })
  .optional();

export type QualificationPolicy = z.infer<typeof QualificationPolicySchema>;

// ========== OutputGuards ==========

export const OutputGuardsSchema = z
  .object({
    maxQuestionsByMode: z.object({
      minimal: z.number().int().min(0),
      focused: z.number().int().min(0),
    }),
    blockedAuditPhrases: z.array(z.string()),
    blockFirstTurnSpecificFacts: z.boolean(),
  })
  .optional();

export type OutputGuards = z.infer<typeof OutputGuardsSchema>;

// ========== ReplyPolicyConfig (full) ==========

export const ReplyPolicyConfigSchema = z.object({
  stageGoals: StageGoalsSchema,
  persona: PersonaSchema,
  industryVoices: IndustryVoicesSchema,
  defaultIndustryVoiceId: z.string(),
  hardConstraints: HardConstraintsSchema,
  factGate: FactGateSchema,
  qualificationPolicy: QualificationPolicySchema,
  outputGuards: OutputGuardsSchema,
});

export type ReplyPolicyConfig = z.infer<typeof ReplyPolicyConfigSchema>;

// ========== Policy Source ==========

export const POLICY_SOURCE_VALUES = ["tenant-file", "global-file", "default"] as const;

export const PolicySourceSchema = z.enum(POLICY_SOURCE_VALUES);

export type PolicySource = z.infer<typeof PolicySourceSchema>;

// ========== Policy Diff ==========

export const PolicyDiffEntrySchema = z.object({
  path: z.string(),
  before: z.unknown(),
  after: z.unknown(),
});

export type PolicyDiffEntry = z.infer<typeof PolicyDiffEntrySchema>;

// ========== GetPolicy Response ==========

export const GetPolicyResponseSchema = z.object({
  tenantId: z.string(),
  source: PolicySourceSchema,
  policyVersion: z.string(),
  policy: ReplyPolicyConfigSchema,
  warnings: z.array(z.string()),
});

export type GetPolicyResponse = z.infer<typeof GetPolicyResponseSchema>;

// ========== Auth Context ==========

export const AuthContextResponseSchema = z.object({
  role: z.enum(["client", "admin"]),
  clientId: z.string(),
  tenantIds: z.array(z.string()).nullable(),
  scopes: z.array(z.string()),
});

export type AuthContextResponse = z.infer<typeof AuthContextResponseSchema>;

// ========== Validate Patch Response ==========

export const ValidatePatchResponseSchema = z.object({
  tenantId: z.string(),
  basePolicyVersion: z.string(),
  draftPolicyVersion: z.string(),
  source: PolicySourceSchema,
  policy: ReplyPolicyConfigSchema,
  patch: z.record(z.unknown()),
  warnings: z.array(z.string()),
  diff: z.array(PolicyDiffEntrySchema),
});

export type ValidatePatchResponse = z.infer<typeof ValidatePatchResponseSchema>;

// ========== Preview Reply ==========

const EvaluationDiagnosticsSchema = z.object({
  jobSearchReason: z.string().nullish(),
  selectedActions: z.array(z.string()).optional(),
  semanticChecks: z.unknown().optional(),
  retrieval: z.object({
    contextNeeds: z.unknown().optional(),
    candidateOrderHash: z.string().nullish(),
    displayedFactsHash: z.string().nullish(),
  }).nullish(),
  deliverable: z.boolean().optional(),
  initialGateViolations: z.array(z.string()).optional(),
  initialBlockingCodes: z.array(z.string()).optional(),
  finalBlockingGateCodes: z.array(z.string()).optional(),
  finalAdvisoryCodes: z.array(z.string()).optional(),
  rewrites: z.unknown().optional(),
  failure: z.object({
    stage: z.string().optional(),
    reason: z.string().optional(),
    blockingCodes: z.array(z.string()).optional(),
  }).nullish(),
});

export const PreviewReplySchema = z.object({
  suggestedReply: z.string(),
  confidence: z.number().optional(),
  stage: z.string(),
  diagnostics: EvaluationDiagnosticsSchema.optional(),
});

export type PreviewReply = z.infer<typeof PreviewReplySchema>;

export const PreviewPatchResponseSchema = z.object({
  tenantId: z.string(),
  basePolicyVersion: z.string(),
  draftPolicyVersion: z.string(),
  warnings: z.array(z.string()),
  diff: z.array(PolicyDiffEntrySchema),
  base: PreviewReplySchema,
  draft: PreviewReplySchema,
});

export type PreviewPatchResponse = z.infer<typeof PreviewPatchResponseSchema>;

// ========== Evaluate Patch Response ==========

export const EvaluateFactIssueSchema = z.object({
  code: z.string(),
  claim: z.string().optional(),
  status: z.string().optional(),
  expected: z.string().optional(),
});

// 只保留岗位序号与脱敏薪资片段，不返回原始候选列表。检索命中不能证明在招。
const JobSummary = z.object({
  searchReason: z.string().nullish(),
  candidateCount: z.number().int().nonnegative().nullish(),
  salaryEvidence: z.array(z.object({ position: z.number(), excerpt: z.string().transform(factExcerpt) })).optional(),
});
const CandidateSalary = z.object({ facts: z.object({ salary: z.string() }) });
export const SearchDiagnosticSchema = z.object({
  jobSearchReason: z.string().nullish(),
  jobEvidence: JobSummary.nullish(),
});
const SearchSummarySchema = SearchDiagnosticSchema.extend({
  jobEvidence: z.preprocess(value => {
    if (!value || typeof value !== "object" || !("candidates" in value) || !Array.isArray(value.candidates)) return value;
    const salaryEvidence = value.candidates.slice(0, 8).flatMap((row, index) => {
      const parsed = CandidateSalary.safeParse(row);
      const excerpt = factExcerpt(parsed.data?.facts.salary.split("综合薪资")[0]);
      return excerpt ? [{ position: index + 1, excerpt }] : [];
    });
    return { ...value, salaryEvidence };
  }, JobSummary).nullish(),
}).nullish();

export const EvaluateReplyResultSchema = z.object({
  error: z.unknown().optional(),
  diagnostics: EvaluationDiagnosticsSchema.optional(),
  suggestedReply: z.string(),
  stage: z.string(),
  confidence: z.number().optional(),
  replyGateRewritten: z.boolean().optional(),
  factGateRewritten: z.boolean().optional(),
  gateViolations: z.array(z.string()).optional(),
});

export const EvaluateFactVerificationSideSchema = z.object({
  claims: z.array(z.unknown()).optional(),
  blockingIssues: z.array(EvaluateFactIssueSchema),
  nonBlockingIssues: z.array(EvaluateFactIssueSchema),
});

export const EvaluateCaseResultSchema = z.object({
  caseId: z.string(),
  role: z.enum(["primary", "regression"]),
  baseEvidenceSummary: SearchSummarySchema,
  evidenceSummary: SearchSummarySchema,
  base: EvaluateReplyResultSchema,
  draft: EvaluateReplyResultSchema,
  comparison: z
    .object({
      stageChanged: z.boolean().optional(),
      confidenceDelta: z.number().optional(),
      draftIntroducedAdvisoryViolations: z.boolean().optional(),
      draftIntroducedInitialGateViolations: z.boolean().optional(),
      draftIntroducedGateViolations: z.boolean().optional(),
      draftIntroducedFactRewrite: z.boolean().optional(),
      draftIntroducedReplyRewrite: z.boolean().optional(),
    })
    .optional(),
  factVerification: z
    .object({
      base: EvaluateFactVerificationSideSchema,
      draft: EvaluateFactVerificationSideSchema,
    })
    .optional(),
  judge: z
    .object({
      source: z.string().optional(),
      rubricVersion: z.string().optional(),
      winner: z.string().optional(),
      recommendedForPublish: z.boolean().optional(),
      rationale: z.string().optional(),
    })
    .optional(),
});

export const EvaluateSummarySchema = z.object({
  totalCases: z.number().int(),
  primaryCases: z.number().int(),
  regressionCases: z.number().int(),
  draftFailures: z.number().int(),
  regressionWarnings: z.number().int(),
  hardRecommendedForPublish: z.boolean(),
  factRecommendedForPublish: z.boolean(),
  judgeRecommendedForPublish: z.boolean(),
  recommendedForPublish: z.boolean(),
});

export const EvaluatePatchResponseSchema = z.object({
  tenantId: z.string(),
  basePolicyVersion: z.string(),
  draftPolicyVersion: z.string(),
  summary: EvaluateSummarySchema,
  cases: z.array(EvaluateCaseResultSchema),
  warnings: z.array(z.string()),
});

export type EvaluatePatchResponse = z.infer<typeof EvaluatePatchResponseSchema>;

// ========== Evaluate Case Shared Schemas ==========

export const EvaluateTargetSchema = z.object({
  platform: z.literal("zhipin"),
  tenantId: z.string(),
  recruiterBinding: z.object({
    platform: z.literal("zhipin"),
    username: z.string(),
  }),
  conversationId: z.string(),
  candidateId: z.string(),
});

export type EvaluateTarget = z.infer<typeof EvaluateTargetSchema>;

export const BuiltCaseSchema = z.object({
  explicitJobInquiry: z.boolean().describe("按候选人当轮原话和上下文判断是否明确询问在招、岗位或岗位详情。仅打招呼、报位置或告知出勤意愿填 false。"),
  caseId: z.string(),
  role: z.enum(["primary", "regression"]),
  regressionScope: z.enum(["related", "general"]).optional(),
  tags: z.array(z.string()).optional(),
  input: z.object({
    candidateMessage: z.string(),
    conversationHistory: z.array(z.string()).optional(),
    target: EvaluateTargetSchema,
  }),
});

export type BuiltCase = z.infer<typeof BuiltCaseSchema>;

// ========== Preview Policy Effect (tool output shape) ==========

export const PreviewPolicyEffectResponseSchema = z.object({
  basePolicyVersion: z.string(),
  draftPolicyVersion: z.string(),
  recruiterUsername: z.string(),
  baseStage: z.string(),
  baseDiagnostics: EvaluationDiagnosticsSchema.optional(),
  draftDiagnostics: EvaluationDiagnosticsSchema.optional(),
  currentReply: z.string(),
  previewReply: z.string(),
  stage: z.string(),
  baseConfidence: z.number().optional(),
  draftConfidence: z.number().optional(),
  diff: z.array(PolicyDiffEntrySchema),
});

export type PreviewPolicyEffectResponse = z.infer<typeof PreviewPolicyEffectResponseSchema>;

// ========== Admin Tenants ==========

export const AdminTenantSchema = z.object({
  manifest: z.object({
    tenantId: z.string(),
    displayName: z.string(),
    status: z.string().optional(),
    bindings: z.record(z.unknown()).optional(),
    syncParams: z.record(z.unknown()).optional(),
  }),
  status: z.string(),
  ready: z.boolean(),
  syncedAt: z.string().nullable().optional(),
  hasLocalReplyPolicy: z.boolean(),
});

export type AdminTenant = z.infer<typeof AdminTenantSchema>;

export const AdminTenantsResponseSchema = z.object({
  tenants: z.array(AdminTenantSchema),
});

export type AdminTenantsResponse = z.infer<typeof AdminTenantsResponseSchema>;
