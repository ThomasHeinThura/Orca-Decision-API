import { test } from "node:test";
import assert from "node:assert/strict";
import { EVENT_KINDS, EVENT_ACTIONS, classifyEventDeterministic } from "../src/event-rules.js";

test("EVENT_KINDS lists exactly the supported kinds", () => {
  assert.deepEqual([...EVENT_KINDS], [
    "worker-alive",
    "worker-progress",
    "tests-running",
    "tests-passed",
    "worker-completed",
    "worker-blocked",
    "ci-failed",
    "repeated-failure",
    "security-prompt",
    "all-complete",
  ]);
});

test("EVENT_ACTIONS lists exactly the supported actions", () => {
  assert.deepEqual([...EVENT_ACTIONS], [
    "ignore",
    "update-state",
    "continue-workflow",
    "verify-acceptance",
    "inspect-failure",
    "consult-needed",
    "human-approval",
    "final-report",
  ]);
});

const EXPECTED = {
  "worker-alive": { action: "ignore", needsJudgment: false },
  "worker-progress": { action: "update-state", needsJudgment: false },
  "tests-running": { action: "update-state", needsJudgment: false },
  "tests-passed": { action: "continue-workflow", needsJudgment: false },
  "worker-completed": { action: "verify-acceptance", needsJudgment: false },
  "worker-blocked": { action: "consult-needed", needsJudgment: true },
  "repeated-failure": { action: "consult-needed", needsJudgment: true },
  "security-prompt": { action: "human-approval", needsJudgment: false },
  "all-complete": { action: "final-report", needsJudgment: false },
};

for (const [kind, expected] of Object.entries(EXPECTED)) {
  test(`kind ${kind} maps to ${expected.action} with needsJudgment ${expected.needsJudgment}`, () => {
    const result = classifyEventDeterministic({ kind, text: "some event text" });
    assert.ok(result !== null);
    assert.equal(result.action, expected.action);
    assert.equal(result.needsJudgment, expected.needsJudgment);
    assert.equal(typeof result.reason, "string");
    assert.ok(result.reason.length > 0);
  });
}

test("every deterministic action is a declared EVENT_ACTIONS member", () => {
  for (const kind of EVENT_KINDS) {
    const result = classifyEventDeterministic({ kind, text: "neutral text" });
    assert.ok(result !== null, `kind ${kind} should classify`);
    assert.ok(EVENT_ACTIONS.includes(result.action), `${result.action} is not in EVENT_ACTIONS`);
  }
});

test("unknown kind returns null", () => {
  assert.equal(classifyEventDeterministic({ kind: "worker-update", text: "x" }), null);
  assert.equal(classifyEventDeterministic({ kind: "", text: "x" }), null);
  assert.equal(classifyEventDeterministic({ kind: "WORKER-ALIVE", text: "x" }), null);
});

test("missing or non-string kind returns null", () => {
  assert.equal(classifyEventDeterministic({ text: "x" }), null);
  assert.equal(classifyEventDeterministic({ kind: 42, text: "x" }), null);
  assert.equal(classifyEventDeterministic({}), null);
  assert.equal(classifyEventDeterministic(), null);
});

test("ci-failed first occurrence needs no judgment", () => {
  const result = classifyEventDeterministic({ kind: "ci-failed", text: "1 test failed: login.spec.ts" });
  assert.equal(result.action, "inspect-failure");
  assert.equal(result.needsJudgment, false);
});

test("ci-failed heuristic: 'again' triggers judgment", () => {
  const result = classifyEventDeterministic({ kind: "ci-failed", text: "the build failed again on main" });
  assert.equal(result.needsJudgment, true);
});

test("ci-failed heuristic: 'repeated' triggers judgment", () => {
  const result = classifyEventDeterministic({ kind: "ci-failed", text: "repeated failures in the deploy step" });
  assert.equal(result.needsJudgment, true);
  const repeatedly = classifyEventDeterministic({ kind: "ci-failed", text: "this step fails repeatedly" });
  assert.equal(repeatedly.needsJudgment, true);
});

test("ci-failed heuristic: 'still failing' triggers judgment", () => {
  const result = classifyEventDeterministic({ kind: "ci-failed", text: "pipeline is still failing after the fix" });
  assert.equal(result.needsJudgment, true);
});

test("ci-failed heuristic is case-insensitive", () => {
  const upper = classifyEventDeterministic({ kind: "ci-failed", text: "STILL FAILING on main" });
  assert.equal(upper.needsJudgment, true);
  const mixed = classifyEventDeterministic({ kind: "ci-failed", text: "Failed AGAIN in stage two" });
  assert.equal(mixed.needsJudgment, true);
});

test("ci-failed heuristic: same failure line repeated triggers judgment", () => {
  const text = [
    "running pipeline stage two",
    "error: integration test suite timed out",
    "error: integration test suite timed out",
  ].join("\n");
  const result = classifyEventDeterministic({ kind: "ci-failed", text });
  assert.equal(result.needsJudgment, true);
});

test("ci-failed heuristic: distinct failure lines do not trigger judgment", () => {
  const text = [
    "error: integration test suite timed out",
    "error: lint step exited with code 2",
  ].join("\n");
  const result = classifyEventDeterministic({ kind: "ci-failed", text });
  assert.equal(result.needsJudgment, false);
});

test("ci-failed heuristic: repeated short noise lines are ignored", () => {
  const text = ["ok", "ok", "ok", "error: single distinct failure line here"].join("\n");
  const result = classifyEventDeterministic({ kind: "ci-failed", text });
  assert.equal(result.needsJudgment, false);
});

test("ci-failed heuristic: repeated line matching is case-insensitive and trim-insensitive", () => {
  const text = ["Error: deploy step failed", "  error: deploy step failed  "].join("\n");
  const result = classifyEventDeterministic({ kind: "ci-failed", text });
  assert.equal(result.needsJudgment, true);
});

test("ci-failed action is always inspect-failure regardless of judgment", () => {
  const plain = classifyEventDeterministic({ kind: "ci-failed", text: "one failure" });
  const repeated = classifyEventDeterministic({ kind: "ci-failed", text: "failed again" });
  assert.equal(plain.action, "inspect-failure");
  assert.equal(repeated.action, "inspect-failure");
});

test("non-string text does not crash and is treated as empty", () => {
  const result = classifyEventDeterministic({ kind: "ci-failed", text: undefined });
  assert.equal(result.action, "inspect-failure");
  assert.equal(result.needsJudgment, false);
  const numeric = classifyEventDeterministic({ kind: "worker-progress", text: 42 });
  assert.equal(numeric.action, "update-state");
});

test("security-prompt always requires a human and never judgment", () => {
  for (const text of ["rm -rf requested", "allow once?", ""]) {
    const result = classifyEventDeterministic({ kind: "security-prompt", text });
    assert.equal(result.action, "human-approval");
    assert.equal(result.needsJudgment, false);
  }
});
