import assert from "node:assert/strict";
import { it } from "node:test";
import { reviewReplyGoals } from "./goal-review.ts";

const reply = { stage: "job_consultation", suggestedReply: "需要核实。方便在平台交换微信吗？" };
const selectedActions = ["invite_wechat"];

it("不把选中动作或提到微信自动判为达成", () => {
  const review = reviewReplyGoals({ ...reply, diagnostics: { selectedActions } }, true);
  assert.equal(review.status, "待语义核对");
  assert.match(review.checks.join(""), /先答疑.*邀请顺序/);
  assert.equal(reviewReplyGoals({ ...reply, suggestedReply: "交换联系方式吧", diagnostics: { selectedActions } }).status, "未达成");
  assert.equal(reviewReplyGoals({ ...reply, suggestedReply: "", diagnostics: { selectedActions } }).status, "无可交付终稿");
  assert.equal(reviewReplyGoals({ ...reply, diagnostics: { selectedActions: [] } }).checks.length, 0);
});

it("只对终稿偏题重点提示，区分初稿与终稿", () => {
  const codes = ["off_axis_fact_disclosure"];
  assert.equal(reviewReplyGoals({ ...reply, diagnostics: { finalAdvisoryCodes: codes } }).status, "重点核对");
  assert.equal(reviewReplyGoals({ ...reply, diagnostics: { initialGateViolations: codes } }).status, "待语义核对");
});

it("薪资追加区分真、假和未知，改写不证明薪资来源", () => {
  const inspect = (rewrites: unknown) => reviewReplyGoals({ ...reply, diagnostics: { rewrites } });
  assert.equal(inspect({ salaryFactAppended: true }).salaryFactAppended, true);
  assert.match(inspect({ salaryFactAppended: true }).salarySource, /记录了薪资追加/);
  assert.equal(inspect({ salaryFactAppended: false }).salaryFactAppended, false);
  assert.match(inspect({ salaryFactAppended: false, regenerated: true }).salarySource, /无法区分/);
  for (const value of [null, undefined, [], { salaryFactAppended: "false" }]) {
    assert.equal(inspect(value).salaryFactAppended, null);
  }
});
