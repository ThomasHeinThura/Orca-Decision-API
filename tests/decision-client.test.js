import test from "node:test";
import assert from "node:assert/strict";
import {
  createDecisionClient,
  DecisionInputError,
  DecisionUnavailableError,
} from "../src/decision-client.js";

function baseConfig(overrides = {}) {
  return {
    endpoint: "https://foundry.example.test",
    apiKey: "test-api-key",
    entraToken: "test-entra-token",
    deploymentName: "Decision-test",
    timeoutMs: 1000,
    maxQuestions: 8,
    maxChoiceOptions: 10,
    maxStateBytes: 32000,
    confidenceThreshold: 0.85,
    noulNegativeThreshold: 0.15,
    ...overrides,
  };
}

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
  };
}

function successfulPayload() {
  return {
    answers: {
      route: {
        type: "choice",
        choice: "focused",
        probabilities: { focused: 0.9, broad: 0.1 },
      },
    },
    usage: { input_tokens: 123, output_tokens: 45 },
  };
}

function recordingFetch(handler) {
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url, options });
    return handler(url, options);
  };
  return { calls, fetchImpl };
}

function jsonFetch(payload, { ok = true, status = 200 } = {}) {
  return recordingFetch(async () => ({
    ok,
    status,
    json: async () => payload,
  }));
}

async function assertRejectsInstance(promise, ErrorClass, messagePattern) {
  await assert.rejects(promise, (error) => {
    assert.ok(error instanceof ErrorClass, `expected ${ErrorClass.name}, got ${error?.constructor?.name}`);
    if (messagePattern) assert.match(error.message, messagePattern);
    return true;
  });
}

test("missing endpoint is unavailable before any fetch", async () => {
  const transport = jsonFetch(successfulPayload());
  const client = createDecisionClient(baseConfig({ endpoint: undefined }), {
    fetchImpl: transport.fetchImpl,
  });

  await assertRejectsInstance(
    client.consult("A bounded implementation decision", validQuestions()),
    DecisionUnavailableError,
    /missing configuration/,
  );
  assert.equal(transport.calls.length, 0);
});

test("missing API key and Entra token is unavailable before any fetch", async () => {
  const transport = jsonFetch(successfulPayload());
  const client = createDecisionClient(baseConfig({ apiKey: undefined, entraToken: undefined }), {
    fetchImpl: transport.fetchImpl,
  });

  await assertRejectsInstance(
    client.consult("A bounded implementation decision", validQuestions()),
    DecisionUnavailableError,
    /missing configuration/,
  );
  assert.equal(transport.calls.length, 0);
});

test("invalid questions raise DecisionInputError before any fetch", async () => {
  const transport = jsonFetch(successfulPayload());
  const client = createDecisionClient(baseConfig(), { fetchImpl: transport.fetchImpl });
  const invalidQuestions = {
    route: {
      type: "choice",
      instructions: "Choose the implementation route",
      criteria: { only: "Only one option" },
    },
  };

  await assertRejectsInstance(
    client.consult("A bounded implementation decision", invalidQuestions),
    DecisionInputError,
    /choice needs at least 2 options/,
  );
  assert.equal(transport.calls.length, 0);
});

test("an oversized serialized body raises DecisionInputError before any fetch", async () => {
  const transport = jsonFetch(successfulPayload());
  const client = createDecisionClient(baseConfig({ maxStateBytes: 32 }), {
    fetchImpl: transport.fetchImpl,
  });

  await assertRejectsInstance(
    client.consult("A bounded implementation decision", validQuestions()),
    DecisionInputError,
    /decision request too large/,
  );
  assert.equal(transport.calls.length, 0);
});

test("successful consult posts the deployment contract and returns normalized answers and usage", async () => {
  const payload = successfulPayload();
  const transport = jsonFetch(payload);
  const client = createDecisionClient(baseConfig(), { fetchImpl: transport.fetchImpl });
  const state = "Choose the smallest safe implementation route for a bounded bug fix";
  const questions = validQuestions();

  const result = await client.consult(state, questions);

  assert.equal(transport.calls.length, 1);
  const [{ url, options }] = transport.calls;
  assert.equal(url, "https://foundry.example.test/providers/microsoft/v1/systemone");
  assert.equal(options.method, "POST");
  assert.equal(options.headers["Content-Type"], "application/json");
  assert.equal(options.headers["api-key"], "test-api-key");
  assert.equal(options.headers.Authorization, undefined);

  const body = JSON.parse(options.body);
  assert.equal(body.model, "Decision-test");
  assert.equal(body.state, state);
  assert.deepStrictEqual(body.questions, questions);

  assert.deepStrictEqual(result.answers.route, {
    type: "choice",
    choice: "focused",
    probability: 0.9,
    needsReview: false,
  });
  assert.deepStrictEqual(result.usage, payload.usage);
  assert.equal(typeof result.latencyMs, "number");
  assert.ok(result.latencyMs >= 0);
});

test("Entra-only configuration sends a bearer token and no api-key header", async () => {
  const transport = jsonFetch(successfulPayload());
  const client = createDecisionClient(baseConfig({ apiKey: undefined }), {
    fetchImpl: transport.fetchImpl,
  });

  await client.consult("A bounded implementation decision", validQuestions());

  assert.equal(transport.calls.length, 1);
  const { headers } = transport.calls[0].options;
  assert.equal(headers.Authorization, "Bearer test-entra-token");
  assert.equal(headers["api-key"], undefined);
});

test("a non-2xx response raises DecisionUnavailableError", async () => {
  const transport = jsonFetch(successfulPayload(), { ok: false, status: 503 });
  const client = createDecisionClient(baseConfig(), { fetchImpl: transport.fetchImpl });

  await assertRejectsInstance(
    client.consult("A bounded implementation decision", validQuestions()),
    DecisionUnavailableError,
    /HTTP 503/,
  );
});

test("a fetch network failure raises DecisionUnavailableError", async () => {
  const transport = recordingFetch(async () => {
    throw new TypeError("socket closed");
  });
  const client = createDecisionClient(baseConfig(), { fetchImpl: transport.fetchImpl });

  await assertRejectsInstance(
    client.consult("A bounded implementation decision", validQuestions()),
    DecisionUnavailableError,
    /decision request failed: socket closed/,
  );
});

test("malformed JSON raises DecisionUnavailableError", async () => {
  const transport = recordingFetch(async () => ({
    ok: true,
    status: 200,
    json: async () => {
      throw new SyntaxError("unexpected token");
    },
  }));
  const client = createDecisionClient(baseConfig(), { fetchImpl: transport.fetchImpl });

  await assertRejectsInstance(
    client.consult("A bounded implementation decision", validQuestions()),
    DecisionUnavailableError,
    /not valid JSON/,
  );
});

test("an off-contract response raises DecisionUnavailableError", async () => {
  const transport = jsonFetch({ answers: {}, usage: { input_tokens: 1 } });
  const client = createDecisionClient(baseConfig(), { fetchImpl: transport.fetchImpl });

  await assertRejectsInstance(
    client.consult("A bounded implementation decision", validQuestions()),
    DecisionUnavailableError,
    /off contract: missing answer for question "route"/,
  );
});

test("usage is passed through without transformation", async () => {
  const payload = successfulPayload();
  payload.usage = { input_tokens: 11, output_tokens: 7, total_tokens: 18, nested: { cached: 2 } };
  const transport = jsonFetch(payload);
  const client = createDecisionClient(baseConfig(), { fetchImpl: transport.fetchImpl });

  const result = await client.consult("A bounded implementation decision", validQuestions());

  assert.deepStrictEqual(result.usage, payload.usage);
});
