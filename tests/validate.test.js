import test from "node:test";
import assert from "node:assert/strict";
import { DecisionResponseError, parseAnswers, validateQuestions } from "../src/validate.js";

const limits = { maxQuestions: 3, maxChoiceOptions: 10 };
const thresholds = { confidenceThreshold: 0.85, noulNegativeThreshold: 0.15 };

function validQuestions() {
  return {
    route: {
      type: "choice",
      instructions: "Choose the implementation route",
      criteria: {
        focused: "A small, tightly scoped change",
        broad: "A wider architectural change",
      },
    },
    needs_review: {
      type: "noul",
      instructions: "Is human review required before applying the change?",
      criteria: {
        true: "The change is risky or ambiguous",
        false: "The change is routine and reversible",
      },
    },
    complexity: {
      type: "score",
      instructions: "Rate implementation complexity",
      criteria: ["simple", "moderate", "complex"],
    },
  };
}

function parseOne(question, answer, probabilityThresholds = thresholds) {
  return parseAnswers({ answers: { q: answer } }, { q: question }, probabilityThresholds).q;
}

test("validateQuestions accepts a valid batch of all three question types", () => {
  assert.deepStrictEqual(validateQuestions(validQuestions(), limits).problems, []);
});

test("validateQuestions rejects too many questions", () => {
  assert.deepStrictEqual(validateQuestions(validQuestions(), { ...limits, maxQuestions: 2 }).problems, [
    "at most 2 questions per consultation",
  ]);
});

test("validateQuestions rejects an empty question batch", () => {
  assert.deepStrictEqual(validateQuestions({}, limits).problems, ["at least 1 question is required"]);
});

test("validateQuestions rejects a choice question with only one option", () => {
  const questions = {
    route: {
      type: "choice",
      instructions: "Choose the implementation route",
      criteria: { focused: "A small, tightly scoped change" },
    },
  };
  assert.deepStrictEqual(validateQuestions(questions, limits).problems, [
    'question "route": choice needs at least 2 options',
  ]);
});

test("validateQuestions rejects a choice question with eleven options", () => {
  const criteria = Object.fromEntries(
    Array.from({ length: 11 }, (_, index) => [`option_${index}`, `Option ${index}`]),
  );
  const questions = {
    route: { type: "choice", instructions: "Choose the implementation route", criteria },
  };
  assert.deepStrictEqual(validateQuestions(questions, limits).problems, [
    'question "route": choice allows at most 10 options',
  ]);
});

test("validateQuestions rejects a score question with only one criterion", () => {
  const questions = {
    complexity: { type: "score", instructions: "Rate implementation complexity", criteria: ["simple"] },
  };
  const problems = validateQuestions(questions, limits).problems;
  assert.equal(problems.length, 1);
  assert.match(problems[0], /^question "complexity": /);
});

test("parseAnswers normalizes valid choice, noul, and score answers", () => {
  const questions = validQuestions();
  const answers = parseAnswers(
    {
      answers: {
        route: {
          type: "choice",
          choice: "focused",
          probabilities: { focused: 0.9, broad: 0.1 },
        },
        needs_review: { type: "noul", noul: 0.9 },
        complexity: { type: "score", score: 1.4 },
      },
    },
    questions,
    thresholds,
  );

  assert.deepStrictEqual(answers.route, {
    type: "choice",
    choice: "focused",
    probability: 0.9,
    needsReview: false,
  });
  assert.deepStrictEqual(answers.needs_review, {
    type: "noul",
    probability: 0.9,
    assessment: "yes",
    needsReview: false,
  });
  assert.deepStrictEqual(answers.complexity, {
    type: "score",
    score: 1.4,
    scale: ["simple", "moderate", "complex"],
    nearestLevel: "moderate",
  });
});

test("choice needsReview is false at exactly 0.85 and true below it", () => {
  const question = validQuestions().route;
  const answerAtThreshold = {
    type: "choice",
    choice: "focused",
    probabilities: { focused: 0.85, broad: 0.15 },
  };
  const answerBelowThreshold = {
    type: "choice",
    choice: "focused",
    probabilities: { focused: 0.84, broad: 0.16 },
  };

  assert.equal(parseOne(question, answerAtThreshold).needsReview, false);
  assert.equal(parseOne(question, answerBelowThreshold).needsReview, true);
});

test("noul assessment is yes at 0.85, no at 0.15, and uncertain between", () => {
  const question = validQuestions().needs_review;
  const cases = [
    [0.85, "yes", false],
    [0.15, "no", false],
    [0.5, "uncertain", true],
  ];

  for (const [probability, assessment, needsReview] of cases) {
    assert.deepStrictEqual(parseOne(question, { type: "noul", noul: probability }), {
      type: "noul",
      probability,
      assessment,
      needsReview,
    });
  }
});

test("parseAnswers throws when the response has no answers object", () => {
  for (const data of [null, {}, { answers: null }]) {
    assert.throws(
      () => parseAnswers(data, { route: validQuestions().route }, thresholds),
      DecisionResponseError,
    );
  }
});

test("parseAnswers throws when an answer is missing", () => {
  assert.throws(
    () => parseAnswers({ answers: {} }, { route: validQuestions().route }, thresholds),
    (error) => {
      assert.ok(error instanceof DecisionResponseError);
      assert.match(error.message, /missing answer for question "route"/);
      return true;
    },
  );
});

test("parseAnswers throws when the answer type does not match the question type", () => {
  assert.throws(
    () =>
      parseAnswers(
        { answers: { route: { type: "noul", noul: 0.9 } } },
        { route: validQuestions().route },
        thresholds,
      ),
    (error) => {
      assert.ok(error instanceof DecisionResponseError);
      assert.match(error.message, /type mismatch: expected choice/);
      return true;
    },
  );
});

test("parseAnswers throws when the selected choice has no valid probability", () => {
  for (const probabilities of [{ broad: 0.4 }, { focused: 1.2, broad: 0.4 }, { focused: Number.NaN }]) {
    assert.throws(
      () =>
        parseAnswers(
          { answers: { route: { type: "choice", choice: "focused", probabilities } } },
          { route: validQuestions().route },
          thresholds,
        ),
      DecisionResponseError,
    );
  }
});

test("parseAnswers throws when a noul probability is invalid", () => {
  for (const noul of [-0.1, 1.1, "high"]) {
    assert.throws(
      () =>
        parseAnswers(
          { answers: { needs_review: { type: "noul", noul } } },
          { needs_review: validQuestions().needs_review },
          thresholds,
        ),
      DecisionResponseError,
    );
  }
});

test("parseAnswers throws when a choice answer selects an unknown option", () => {
  assert.throws(
    () =>
      parseAnswers(
        {
          answers: {
            route: {
              type: "choice",
              choice: "unknown",
              probabilities: { unknown: 0.9 },
            },
          },
        },
        { route: validQuestions().route },
        thresholds,
      ),
    (error) => {
      assert.ok(error instanceof DecisionResponseError);
      assert.match(error.message, /selected an unknown option/);
      return true;
    },
  );
});

test("parseAnswers throws when a score is outside the question scale", () => {
  for (const score of [3, -0.1, "high"]) {
    assert.throws(
      () =>
        parseAnswers(
          { answers: { complexity: { type: "score", score } } },
          { complexity: validQuestions().complexity },
          thresholds,
        ),
      (error) => {
        assert.ok(error instanceof DecisionResponseError);
        assert.match(error.message, /score outside 0\.\.2/);
        return true;
      },
    );
  }
});

test("parseAnswers rejects arrays for the answers object", () => {
  const questions = validQuestions();
  assert.throws(
    () => parseAnswers({ answers: [] }, questions, { confidenceThreshold: 0.85, noulNegativeThreshold: 0.15 }),
    DecisionResponseError,
  );
});

test("parseAnswers never resolves missing answers through the prototype chain", () => {
  const questions = { constructor: { type: "noul", instructions: "Is this done?" } };
  assert.throws(
    () => parseAnswers({ answers: {} }, questions, { confidenceThreshold: 0.85, noulNegativeThreshold: 0.15 }),
    (error) => {
      assert.ok(error instanceof DecisionResponseError);
      assert.match(error.message, /missing answer/);
      return true;
    },
  );
});

test("parseAnswers rejects an array in place of choice probabilities", () => {
  const questions = validQuestions();
  assert.throws(
    () =>
      parseAnswers(
        { answers: { route: { type: "choice", choice: "focused", probabilities: [0.9, 0.1] } } },
        questions,
        { confidenceThreshold: 0.85, noulNegativeThreshold: 0.15 },
      ),
    (error) => {
      assert.ok(error instanceof DecisionResponseError);
      assert.match(error.message, /probabilities object/);
      return true;
    },
  );
});

test("validateQuestions rejects question names outside 1-80 characters", () => {
  const tooLong = "n".repeat(81);
  const questions = { [tooLong]: { type: "noul", instructions: "x" } };
  const { problems } = validateQuestions(questions, limits);
  assert.equal(problems.length, 1);
  assert.match(problems[0], /1-80 characters/);
});

test("validateQuestions returns stripped question objects", () => {
  const questions = validQuestions();
  questions.route.extraField = "must be stripped";
  const { problems, questions: stripped } = validateQuestions(questions, limits);
  assert.deepStrictEqual(problems, []);
  assert.equal(stripped.route.extraField, undefined);
  assert.deepStrictEqual(Object.keys(stripped.route).sort(), ["criteria", "instructions", "type"]);
});
