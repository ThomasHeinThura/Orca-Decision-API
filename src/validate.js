/**
 * Input and output contracts for Microsoft Decision 1.1 consultations.
 *
 * The API accepts a `state` (text or JSON) plus named typed questions:
 *   choice — select one option; criteria is { option: description }
 *   noul   — yes/no probability; criteria optionally describes true/false
 *   score  — ordered scale; criteria is a low-to-high array of level descriptions
 *
 * Answers mirror the question names. A choice answer carries the selected
 * option and per-option probabilities. A noul answer carries one probability.
 * A score answer carries the probability-weighted average of level indexes.
 */
import { z } from "zod";

const instructions = z.string().min(1).max(1000);
const optionKey = z.string().min(1).max(120);

export const choiceQuestionSchema = z.object({
  type: z.literal("choice"),
  instructions,
  criteria: z.record(optionKey, z.string().min(1).max(500)),
});

export const noulQuestionSchema = z.object({
  type: z.literal("noul"),
  instructions,
  criteria: z
    .object({
      true: z.string().min(1).max(500),
      false: z.string().min(1).max(500),
    })
    .optional(),
});

export const scoreQuestionSchema = z.object({
  type: z.literal("score"),
  instructions,
  criteria: z.array(z.string().min(1).max(500)).min(2).max(10),
});

export const questionSchema = z.discriminatedUnion("type", [
  choiceQuestionSchema,
  noulQuestionSchema,
  scoreQuestionSchema,
]);

export const consultInputSchema = z.object({
  state: z.string().min(1).max(12000),
  questions: z.record(z.string().min(1).max(80), questionSchema),
});

const probability = z.number().min(0).max(1);

/**
 * Validate question shape plus policy limits that zod cannot express alone.
 * Returns the human-readable problems (empty means valid) alongside the
 * zod-stripped question objects that are safe to forward to Foundry.
 *
 * @param {Record<string, unknown>} questions
 * @param {{ maxQuestions: number, maxChoiceOptions: number }} limits
 * @returns {{ problems: string[], questions: Record<string, object> }}
 */
export function validateQuestions(questions, limits) {
  const empty = { problems: ["questions must be an object of named questions"], questions: {} };
  if (questions === null || typeof questions !== "object" || Array.isArray(questions)) {
    return empty;
  }
  const problems = [];
  const normalized = Object.create(null);
  const entries = Object.entries(questions);
  if (entries.length < 1) problems.push("at least 1 question is required");
  if (entries.length > limits.maxQuestions) {
    problems.push(`at most ${limits.maxQuestions} questions per consultation`);
  }
  for (const [name, raw] of entries) {
    if (name.length < 1 || name.length > 80) {
      problems.push(`question name must be 1-80 characters (got ${name.length})`);
      continue;
    }
    const parsed = questionSchema.safeParse(raw);
    if (!parsed.success) {
      problems.push(`question "${name}": ${parsed.error.issues[0]?.message ?? "invalid question"}`);
      continue;
    }
    // Forward only the zod-stripped question object, so undeclared fields a
    // caller attached never reach the Foundry request body.
    normalized[name] = parsed.data;
    if (parsed.data.type === "choice") {
      const count = Object.keys(parsed.data.criteria).length;
      if (count < 2) problems.push(`question "${name}": choice needs at least 2 options`);
      if (count > limits.maxChoiceOptions) {
        problems.push(`question "${name}": choice allows at most ${limits.maxChoiceOptions} options`);
      }
    }
  }
  return { problems, questions: normalized };
}

export class DecisionResponseError extends Error {
  constructor(message) {
    super(message);
    this.name = "DecisionResponseError";
  }
}

/**
 * Validate and normalize the raw Foundry response against the questions asked.
 * Throws DecisionResponseError when the service returns something off-contract.
 *
 * @param {unknown} data - parsed JSON body from the decision endpoint
 * @param {Record<string, z.infer<typeof questionSchema>>} questions
 * @param {{ confidenceThreshold: number, noulNegativeThreshold: number }} thresholds
 * @returns {Record<string, object>} normalized answers keyed by question name
 */
export function parseAnswers(data, questions, thresholds) {
  if (
    data === null ||
    typeof data !== "object" ||
    Array.isArray(data) ||
    typeof data.answers !== "object" ||
    data.answers === null ||
    Array.isArray(data.answers)
  ) {
    throw new DecisionResponseError("response has no answers object");
  }
  const rawAnswers = data.answers;
  const normalized = Object.create(null);

  for (const [name, question] of Object.entries(questions)) {
    // JSON.parse output still carries Object.prototype, so a missing answer
    // named like "constructor" would resolve through the prototype chain.
    if (!Object.hasOwn(rawAnswers, name)) {
      throw new DecisionResponseError(`missing answer for question "${name}"`);
    }
    const answer = rawAnswers[name];
    if (answer === null || typeof answer !== "object" || Array.isArray(answer)) {
      throw new DecisionResponseError(`missing answer for question "${name}"`);
    }
    if (answer.type !== question.type) {
      throw new DecisionResponseError(`answer "${name}" type mismatch: expected ${question.type}`);
    }

    if (question.type === "choice") {
      const selected = answer.choice;
      if (typeof selected !== "string" || !Object.hasOwn(question.criteria, selected)) {
        throw new DecisionResponseError(`answer "${name}" selected an unknown option`);
      }
      const probabilities = answer.probabilities;
      if (probabilities === null || typeof probabilities !== "object" || Array.isArray(probabilities)) {
        throw new DecisionResponseError(`answer "${name}" has no probabilities object`);
      }
      const top = probability.safeParse(
        Object.hasOwn(probabilities, selected) ? probabilities[selected] : undefined,
      );
      if (!top.success) {
        throw new DecisionResponseError(`answer "${name}" has no valid probability for the selected option`);
      }
      normalized[name] = {
        type: "choice",
        choice: selected,
        probability: top.data,
        needsReview: top.data < thresholds.confidenceThreshold,
      };
    } else if (question.type === "noul") {
      const p = probability.safeParse(answer.noul);
      if (!p.success) {
        throw new DecisionResponseError(`answer "${name}" has no valid noul probability`);
      }
      const confidentYes = p.data >= thresholds.confidenceThreshold;
      const confidentNo = p.data <= thresholds.noulNegativeThreshold;
      normalized[name] = {
        type: "noul",
        probability: p.data,
        assessment: confidentYes ? "yes" : confidentNo ? "no" : "uncertain",
        needsReview: !confidentYes && !confidentNo,
      };
    } else {
      const maxIndex = question.criteria.length - 1;
      const value = z.number().min(0).max(maxIndex).safeParse(answer.score);
      if (!value.success) {
        throw new DecisionResponseError(`answer "${name}" score outside 0..${maxIndex}`);
      }
      normalized[name] = {
        type: "score",
        score: value.data,
        scale: question.criteria,
        nearestLevel: question.criteria[Math.round(value.data)],
      };
    }
  }
  return normalized;
}
