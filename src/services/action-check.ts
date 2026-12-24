import { getPolicy } from "./reply-authority-client.ts";
import { translateRasHttpError } from "../ras-errors.ts";
import { hashPolicyPatch } from "../evaluate-publish-gate.ts";
import { STAGE_KEYS, type ReplyPolicyConfig } from "../types/reply-policy.ts";

export async function currentPolicy(tenantId: string, version?: string) {
  const result = await getPolicy(tenantId);
  if (!result.ok || !result.data) throw new Error(translateRasHttpError(result.status, "read", result.errorMessage));
  if (result.data.tenantId !== tenantId || (version !== undefined && result.data.policyVersion !== version)) {
    throw new Error("策略版本或租户不符，请重新读取策略并生成提案。");
  }
  return result.data.policy;
}

export function actionDigest(policy: ReplyPolicyConfig) {
  return hashPolicyPatch(Object.fromEntries(STAGE_KEYS.map(key => [key, policy.stageGoals[key]?.actions])));
}
