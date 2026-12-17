/**
 * Deterministic classification of orchestration events.
 *
 * Worker heartbeats, progress updates, and defined workflow transitions are
 * answered by rules alone; the decision API is consulted only when a real
 * judgment is needed (`needsJudgment: true`). Security prompts never reach
 * the decision service: they remain human-decided through existing controls.
 */

/** @type {readonly string[]} supported orchestration event kinds */
export const EVENT_KINDS = Object.freeze([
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

/** @type {readonly string[]} actions the classifier can emit */
export const EVENT_ACTIONS = Object.freeze([
  "ignore",
  "update-state",
  "continue-workflow",
  "verify-acceptance",
  "inspect-failure",
  "consult-needed",
  "human-approval",
  "final-report",
]);

/** keywords marking a failure as repeating, case-insensitive */
const REPETITION_KEYWORD = /\b(again|repeated(?:ly)?|still\s+failing)\b/i;

/** minimum length for a line to count as meaningful failure repetition */
const REPEATED_LINE_MIN_LENGTH = 10;

/**
 * Heuristic for ci-failed events: judgment is warranted only when the
 * failure repeats. Repetition means the text says so ("again", "repeated",
 * "still failing") or the same meaningful line appears more than once.
 *
 * @param {string} text
 * @returns {boolean}
 */
function mentionsRepeatedFailure(text) {
  if (REPETITION_KEYWORD.test(text)) return true;
  const seen = new Set();
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim().toLowerCase();
    if (line.length < REPEATED_LINE_MIN_LENGTH) continue;
    if (seen.has(line)) return true;
    seen.add(line);
  }
  return false;
}

/**
 * Classify one orchestration event without consulting the decision API.
 *
 * @param {{ kind?: unknown, text?: unknown }} event
 * @returns {{ action: string, reason: string, needsJudgment: boolean } | null}
 *   null when the kind is unknown
 */
export function classifyEventDeterministic({ kind, text } = {}) {
  if (typeof kind !== "string") return null;
  const safeText = typeof text === "string" ? text : "";

  switch (kind) {
    case "worker-alive":
      return { action: "ignore", reason: "heartbeat needs no reasoning", needsJudgment: false };
    case "worker-progress":
      return { action: "update-state", reason: "progress update folds into state", needsJudgment: false };
    case "tests-running":
      return { action: "update-state", reason: "test run in progress; state update only", needsJudgment: false };
    case "tests-passed":
      return { action: "continue-workflow", reason: "passing tests unblock the workflow", needsJudgment: false };
    case "worker-completed":
      // Acceptance is verified by running the acceptance checks, never by
      // judging the worker's self-report: a probability cannot authorize
      // completion, so this transition stays deterministic.
      return {
        action: "verify-acceptance",
        reason: "completion claims are checked against acceptance criteria",
        needsJudgment: false,
      };
    case "worker-blocked":
      return {
        action: "consult-needed",
        reason: "blocker classification is ambiguous",
        needsJudgment: true,
      };
    case "ci-failed": {
      const repeated = mentionsRepeatedFailure(safeText);
      return {
        action: "inspect-failure",
        reason: repeated ? "failure repeats; judgment needed" : "first failure; inspect before escalating",
        needsJudgment: repeated,
      };
    }
    case "repeated-failure":
      return {
        action: "consult-needed",
        reason: "repeated failure needs a strategy change or escalation",
        needsJudgment: true,
      };
    case "security-prompt":
      return {
        action: "human-approval",
        reason: "security decisions always require a human",
        needsJudgment: false,
      };
    case "all-complete":
      return { action: "final-report", reason: "all workers done; produce the final report", needsJudgment: false };
    default:
      return null;
  }
}
