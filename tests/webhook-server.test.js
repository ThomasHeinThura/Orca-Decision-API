import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { createWebhookServer } from "../src/webhook-server.js";
import { DecisionInputError, DecisionUnavailableError } from "../src/decision-client.js";

const TEST_TOKEN = "test-webhook-token-0123456789";

const nullLogger = {
  error() {},
  warn() {},
  info() {},
  debug() {},
};

function makeConfig(overrides = {}) {
  return {
    endpoint: "https://foundry.example.invalid",
    apiKey: "test-api-key-never-logged",
    entraToken: undefined,
    deploymentName: "Decision-1.1",
    timeoutMs: 5000,
    maxQuestions: 8,
    maxChoiceOptions: 10,
    maxStateBytes: 32000,
    confidenceThreshold: 0.85,
    noulNegativeThreshold: 0.15,
    httpPort: 0,
    httpHost: "127.0.0.1",
    httpToken: TEST_TOKEN,
    logLevel: "error",
    ...overrides,
  };
}

/** confident choice answer echoing the first option of whatever was asked */
function confidentConsult(state, questions) {
  const answers = {};
  for (const [name, question] of Object.entries(questions)) {
    if (question.type === "choice") {
      const first = Object.keys(question.criteria)[0];
      answers[name] = { type: "choice", choice: first, probability: 0.95, needsReview: false };
    }
  }
  return { answers, usage: { total_tokens: 42 }, latencyMs: 3 };
}

function uncertainConsult(state, questions) {
  const answers = {};
  for (const [name, question] of Object.entries(questions)) {
    if (question.type === "choice") {
      const first = Object.keys(question.criteria)[0];
      answers[name] = { type: "choice", choice: first, probability: 0.5, needsReview: true };
    }
  }
  return { answers, usage: undefined, latencyMs: 3 };
}

let server;
let port;
let consultCalls;
let consultImpl;

async function startServer(configOverrides = {}) {
  const config = makeConfig(configOverrides);
  const client = {
    async consult(state, questions) {
      consultCalls.push({ state, questions });
      return consultImpl(state, questions);
    },
  };
  const instance = createWebhookServer({ config, client, logger: nullLogger });
  await new Promise((resolvePromise, rejectPromise) => {
    instance.once("error", rejectPromise);
    instance.listen(0, "127.0.0.1", resolvePromise);
  });
  return instance;
}

async function stopServer(instance) {
  if (!instance || !instance.listening) return;
  await new Promise((resolvePromise) => {
    instance.close(() => resolvePromise());
    instance.closeAllConnections();
  });
}

beforeEach(async () => {
  consultCalls = [];
  consultImpl = confidentConsult;
  server = await startServer();
  port = server.address().port;
});

afterEach(async () => {
  await stopServer(server);
  server = undefined;
});

/**
 * fetch helper. Sends the valid bearer token by default; pass
 * `token: null` to omit the header or any other string to override it.
 */
async function api(path, { method = "GET", body, rawBody, token = TEST_TOKEN, headers = {} } = {}) {
  const finalHeaders = { ...headers };
  if (token !== null && token !== undefined) {
    finalHeaders.authorization = `Bearer ${token}`;
  }
  let payload = rawBody;
  if (payload === undefined && body !== undefined) {
    payload = JSON.stringify(body);
    finalHeaders["content-type"] = "application/json";
  }
  const response = await fetch(`http://127.0.0.1:${port}${path}`, {
    method,
    headers: finalHeaders,
    body: payload,
  });
  const text = await response.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* not JSON */
  }
  return { status: response.status, json, text, contentType: response.headers.get("content-type") };
}

// ---------- /health ----------

test("GET /health is open without a token even when auth is configured", async () => {
  const res = await api("/health", { token: null });
  assert.equal(res.status, 200);
  assert.equal(res.json.status, "ok");
  assert.equal(typeof res.json.uptime, "number");
  assert.ok(res.json.uptime >= 0);
  assert.match(res.contentType, /application\/json/);
});

// ---------- auth ----------

test("/v1/* requests without a bearer token get 401 when httpToken is set", async () => {
  const res = await api("/v1/status", { token: null });
  assert.equal(res.status, 401);
  assert.deepEqual(res.json, { status: "unauthorized" });
});

test("/v1/* requests with a wrong token get 401", async () => {
  const wrongSameLength = await api("/v1/status", { token: "x".repeat(TEST_TOKEN.length) });
  assert.equal(wrongSameLength.status, 401);
  const wrongShort = await api("/v1/status", { token: "short" });
  assert.equal(wrongShort.status, 401);
});

test("/v1/* requests with the correct token get through", async () => {
  const res = await api("/v1/status");
  assert.equal(res.status, 200);
});

test("a token of different length is rejected without crashing (timingSafeEqual length guard)", async () => {
  const res = await api("/v1/status", { token: TEST_TOKEN + TEST_TOKEN });
  assert.equal(res.status, 401);
});

// ---------- /v1/status ----------

test("GET /v1/status returns the documented shape", async () => {
  const res = await api("/v1/status");
  assert.equal(res.status, 200);
  assert.equal(res.json.status, "ok");
  assert.equal(res.json.configured, true);
  assert.equal(res.json.deployment, "Decision-1.1");
  assert.equal(res.json.version, "0.1.0");
});

test("GET /v1/status never exposes credentials", async () => {
  const res = await api("/v1/status");
  assert.equal(res.status, 200);
  assert.ok(!res.text.includes("test-api-key-never-logged"), "api key leaked into status");
  assert.ok(!res.text.includes(TEST_TOKEN), "http token leaked into status");
  assert.ok(!("apiKey" in res.json) && !("entraToken" in res.json) && !("httpToken" in res.json));
});

test("GET /v1/status reports configured false without credentials", async () => {
  const unconfigured = await startServer({ endpoint: undefined, apiKey: undefined, httpToken: undefined });
  try {
    const unconfiguredPort = unconfigured.address().port;
    const response = await fetch(`http://127.0.0.1:${unconfiguredPort}/v1/status`);
    const json = await response.json();
    assert.equal(response.status, 200);
    assert.equal(json.configured, false);
  } finally {
    await stopServer(unconfigured);
  }
});

// ---------- /v1/consult ----------

const validConsultBody = {
  state: "worker is implementing the login feature",
  questions: {
    complexity: {
      type: "choice",
      instructions: "How complex is this task?",
      criteria: { simple: "trivial change", complex: "multi-file change" },
    },
  },
};

test("POST /v1/consult success returns answers and latency", async () => {
  const res = await api("/v1/consult", { method: "POST", body: validConsultBody });
  assert.equal(res.status, 200);
  assert.equal(res.json.status, "success");
  assert.equal(typeof res.json.latencyMs, "number");
  assert.equal(res.json.answers.complexity.type, "choice");
  assert.equal(res.json.answers.complexity.choice, "simple");
  assert.equal(consultCalls.length, 1);
  assert.equal(consultCalls[0].state, validConsultBody.state);
});

test("POST /v1/consult with malformed input shape gets 400 invalid_input", async () => {
  const res = await api("/v1/consult", { method: "POST", body: { questions: validConsultBody.questions } });
  assert.equal(res.status, 400);
  assert.equal(res.json.status, "invalid_input");
  assert.equal(typeof res.json.error, "string");
  assert.equal(consultCalls.length, 0, "client must not be consulted for invalid input");
});

test("POST /v1/consult maps DecisionInputError to 400 invalid_input", async () => {
  consultImpl = () => {
    throw new DecisionInputError("at least 1 question is required");
  };
  const res = await api("/v1/consult", { method: "POST", body: validConsultBody });
  assert.equal(res.status, 400);
  assert.equal(res.json.status, "invalid_input");
  assert.equal(res.json.error, "at least 1 question is required");
});

test("POST /v1/consult maps DecisionUnavailableError to 503 with instruction", async () => {
  consultImpl = () => {
    throw new DecisionUnavailableError("decision endpoint returned HTTP 500");
  };
  const res = await api("/v1/consult", { method: "POST", body: validConsultBody });
  assert.equal(res.status, 503);
  assert.deepEqual(res.json, {
    status: "unavailable",
    instruction: "Continue using native reasoning. Do not bypass security or approval checks.",
  });
});

test("POST /v1/consult maps unexpected errors to 503", async () => {
  consultImpl = () => {
    throw new TypeError("something broke inside the client");
  };
  const res = await api("/v1/consult", { method: "POST", body: validConsultBody });
  assert.equal(res.status, 503);
  assert.equal(res.json.status, "unavailable");
  assert.equal(typeof res.json.instruction, "string");
  assert.ok(!res.text.includes("something broke"), "internal error detail must not leak");
});

// ---------- /v1/classify-event: deterministic paths ----------

test("classify-event worker-alive is pure rule and never consults", async () => {
  const res = await api("/v1/classify-event", { method: "POST", body: { kind: "worker-alive", text: "ping" } });
  assert.equal(res.status, 200);
  assert.equal(res.json.status, "success");
  assert.equal(res.json.action, "ignore");
  assert.equal(res.json.source, "rule");
  assert.equal(res.json.needsJudgment, false);
  assert.equal(typeof res.json.reason, "string");
  assert.equal(consultCalls.length, 0);
});

test("classify-event tests-passed continues the workflow without consult", async () => {
  const res = await api("/v1/classify-event", { method: "POST", body: { kind: "tests-passed", text: "42/42" } });
  assert.equal(res.json.action, "continue-workflow");
  assert.equal(res.json.source, "rule");
  assert.equal(consultCalls.length, 0);
});

test("classify-event ci-failed first occurrence stays deterministic", async () => {
  const res = await api("/v1/classify-event", {
    method: "POST",
    body: { kind: "ci-failed", text: "1 test failed: login.spec.ts" },
  });
  assert.equal(res.json.action, "inspect-failure");
  assert.equal(res.json.source, "rule");
  assert.equal(res.json.needsJudgment, false);
  assert.equal(consultCalls.length, 0);
});

// ---------- /v1/classify-event: consult paths ----------

test("classify-event worker-blocked consults and adopts the confident choice", async () => {
  const res = await api("/v1/classify-event", {
    method: "POST",
    body: { kind: "worker-blocked", text: "cannot install the dependency" },
  });
  assert.equal(res.status, 200);
  assert.equal(res.json.source, "decision-api");
  assert.equal(res.json.action, "retry", "first template option of worker-blocked is retry");
  assert.equal(res.json.needsJudgment, true);
  assert.equal(consultCalls.length, 1);

  const { state, questions } = consultCalls[0];
  assert.ok(state.includes("worker-blocked"), "state should carry the event kind");
  assert.ok(state.includes("cannot install the dependency"), "state should carry the event text");
  const names = Object.keys(questions);
  assert.equal(names.length, 1, "exactly one bounded question per classify consult");
  const question = questions[names[0]];
  assert.equal(question.type, "choice");
  assert.deepEqual(Object.keys(question.criteria), ["retry", "change-strategy", "escalate-human", "wait"]);
});

test("classify-event truncates very long event text to roughly 2000 chars", async () => {
  const longText = "x".repeat(5000);
  const res = await api("/v1/classify-event", { method: "POST", body: { kind: "worker-blocked", text: longText } });
  assert.equal(res.status, 200);
  assert.equal(consultCalls.length, 1);
  assert.ok(consultCalls[0].state.length < 2600, `state length ${consultCalls[0].state.length} not bounded`);
});

test("classify-event falls back to the rule when the consult throws", async () => {
  consultImpl = () => {
    throw new DecisionUnavailableError("timeout");
  };
  const res = await api("/v1/classify-event", {
    method: "POST",
    body: { kind: "worker-blocked", text: "blocked on registry" },
  });
  assert.equal(res.status, 200);
  assert.equal(res.json.source, "rule-fallback");
  assert.equal(res.json.action, "consult-needed");
  assert.equal(res.json.needsJudgment, true);
  assert.equal(consultCalls.length, 1, "the consult was attempted");
});

test("classify-event falls back to the rule when the answer needs review", async () => {
  consultImpl = uncertainConsult;
  const res = await api("/v1/classify-event", {
    method: "POST",
    body: { kind: "repeated-failure", text: "third identical failure" },
  });
  assert.equal(res.status, 200);
  assert.equal(res.json.source, "rule-fallback");
  assert.equal(res.json.action, "consult-needed");
  assert.equal(consultCalls.length, 1);
});

test("classify-event ci-failed with repetition keywords consults", async () => {
  const res = await api("/v1/classify-event", {
    method: "POST",
    body: { kind: "ci-failed", text: "pipeline still failing after two fixes" },
  });
  assert.equal(res.json.source, "decision-api");
  assert.equal(res.json.needsJudgment, true);
  assert.equal(consultCalls.length, 1);
});

test("classify-event worker-completed never consults and stays verify-acceptance", async () => {
  // Completion acceptance is deterministic by design: a probability must
  // never authorize accepting a worker's self-reported completion claim.
  consultImpl = (state, questions) => {
    const answers = {};
    for (const [name] of Object.entries(questions)) {
      answers[name] = { type: "choice", choice: "accept-completion", probability: 0.99, needsReview: false };
    }
    return { answers, usage: undefined, latencyMs: 2 };
  };
  const res = await api("/v1/classify-event", {
    method: "POST",
    body: { kind: "worker-completed", text: "feature done, all acceptance criteria evidence attached" },
  });
  assert.equal(res.json.action, "verify-acceptance");
  assert.equal(res.json.source, "rule");
  assert.equal(res.json.needsJudgment, false);
  assert.equal(consultCalls.length, 0);
});

test("classify-event needsJudgment without credentials stays a pure rule decision", async () => {
  const uncredentialed = await startServer({ endpoint: undefined, apiKey: undefined });
  try {
    const uncredentialedPort = uncredentialed.address().port;
    const response = await fetch(`http://127.0.0.1:${uncredentialedPort}/v1/classify-event`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${TEST_TOKEN}` },
      body: JSON.stringify({ kind: "worker-blocked", text: "blocked" }),
    });
    const json = await response.json();
    assert.equal(response.status, 200);
    assert.equal(json.source, "rule");
    assert.equal(json.action, "consult-needed");
    assert.equal(json.needsJudgment, true);
    assert.equal(consultCalls.length, 0, "no credentials means no consult attempt");
  } finally {
    await stopServer(uncredentialed);
  }
});

test("classify-event security-prompt never consults the decision API", async () => {
  const res = await api("/v1/classify-event", {
    method: "POST",
    body: { kind: "security-prompt", text: "agent requests sudo access" },
  });
  assert.equal(res.status, 200);
  assert.equal(res.json.action, "human-approval");
  assert.equal(res.json.source, "rule");
  assert.equal(res.json.needsJudgment, false);
  assert.equal(consultCalls.length, 0, "security prompts must never reach the decision client");
});

// ---------- /v1/classify-event: input validation ----------

test("classify-event unknown kind gets 400 listing valid kinds", async () => {
  const res = await api("/v1/classify-event", { method: "POST", body: { kind: "worker-update", text: "x" } });
  assert.equal(res.status, 400);
  assert.equal(res.json.status, "invalid_input");
  assert.ok(res.json.error.includes("worker-alive"), "error should list valid kinds");
  assert.ok(res.json.error.includes("worker-update"), "error should echo the offending kind");
  assert.equal(consultCalls.length, 0);
});

test("classify-event missing or invalid kind gets 400", async () => {
  for (const body of [{ text: "x" }, { kind: "", text: "x" }, { kind: 7, text: "x" }]) {
    const res = await api("/v1/classify-event", { method: "POST", body });
    assert.equal(res.status, 400, `body ${JSON.stringify(body)} should be invalid`);
    assert.equal(res.json.status, "invalid_input");
  }
});

test("classify-event non-string or missing text gets 400", async () => {
  for (const body of [{ kind: "worker-alive" }, { kind: "worker-alive", text: 5 }, { kind: "worker-alive", text: null }]) {
    const res = await api("/v1/classify-event", { method: "POST", body });
    assert.equal(res.status, 400, `body ${JSON.stringify(body)} should be invalid`);
    assert.equal(res.json.status, "invalid_input");
  }
});

// ---------- cross-cutting ----------

test("malformed JSON gets 400 invalid_json", async () => {
  const res = await api("/v1/consult", { method: "POST", rawBody: "{not json", headers: { "content-type": "application/json" } });
  assert.equal(res.status, 400);
  assert.deepEqual(res.json, { status: "invalid_json" });

  const classify = await api("/v1/classify-event", { method: "POST", rawBody: ";;;", headers: { "content-type": "application/json" } });
  assert.equal(classify.status, 400);
  assert.deepEqual(classify.json, { status: "invalid_json" });
});

test("POST without application/json content-type gets 415", async () => {
  const form = await api("/v1/consult", { method: "POST", rawBody: "state=x", headers: { "content-type": "application/x-www-form-urlencoded" } });
  assert.equal(form.status, 415);
  assert.deepEqual(form.json, { status: "unsupported_media_type" });

  const noHeader = await api("/v1/consult", { method: "POST", rawBody: "{\"state\":\"x\",\"questions\":{}}" });
  assert.equal(noHeader.status, 415);

  const textPlain = await api("/v1/classify-event", { method: "POST", rawBody: "kind=x", headers: { "content-type": "text/plain" } });
  assert.equal(textPlain.status, 415);
});

test("empty body on a JSON endpoint gets 400 invalid_json", async () => {
  const res = await api("/v1/consult", { method: "POST", rawBody: "", headers: { "content-type": "application/json" } });
  assert.equal(res.status, 400);
  assert.equal(res.json.status, "invalid_json");
});

test("body over 64 KiB gets 413 payload_too_large", async () => {
  const big = JSON.stringify({ kind: "worker-alive", text: "x".repeat(70 * 1024) });
  assert.ok(Buffer.byteLength(big) > 64 * 1024);
  const res = await api("/v1/classify-event", { method: "POST", rawBody: big, headers: { "content-type": "application/json" } });
  assert.equal(res.status, 413);
  assert.deepEqual(res.json, { status: "payload_too_large" });
  assert.equal(consultCalls.length, 0);
});

test("unknown route gets 404 not_found", async () => {
  const res = await api("/v1/nope");
  assert.equal(res.status, 404);
  assert.deepEqual(res.json, { status: "not_found" });
  const root = await api("/does-not-exist", { token: null });
  assert.equal(root.status, 404);
});

test("GET on a POST-only endpoint is not routed", async () => {
  const res = await api("/v1/consult", { method: "GET" });
  assert.equal(res.status, 404);
});

test("unsupported methods get 405", async () => {
  const res = await api("/health", { method: "DELETE", token: null });
  assert.equal(res.status, 405);
  assert.match(res.contentType, /application\/json/);
});

test("every response carries application/json content type", async () => {
  const responses = [
    await api("/health", { token: null }),
    await api("/v1/status"),
    await api("/v1/nope"),
    await api("/v1/status", { token: null }),
    await api("/v1/consult", { method: "POST", body: validConsultBody }),
    await api("/v1/classify-event", { method: "POST", body: { kind: "worker-alive", text: "x" } }),
  ];
  for (const res of responses) {
    assert.match(res.contentType, /application\/json/, `status ${res.status} missing json content type`);
  }
});

// ---------- log privacy ----------

test("webhook logs carry metadata only, never content or credentials", async () => {
  const lines = [];
  const recordingLogger = {
    error: (fields) => lines.push({ level: "error", fields }),
    warn: (fields) => lines.push({ level: "warn", fields }),
    info: (fields) => lines.push({ level: "info", fields }),
    debug: (fields) => lines.push({ level: "debug", fields }),
  };
  const SECRETS = {
    state: "confidential customer migration context xyzzy",
    instructions: "secret scoring rubric plugh",
    apiKey: "test-api-key-never-logged",
    token: TEST_TOKEN,
  };
  const config = makeConfig();
  const client = {
    async consult() {
      return {
        answers: { route: { type: "choice", choice: "focused", probability: 0.95, needsReview: false } },
        usage: { input_tokens: 5 },
        latencyMs: 2,
      };
    },
  };
  const instance = createWebhookServer({ config, client, logger: recordingLogger });
  await new Promise((resolvePromise, rejectPromise) => {
    instance.once("error", rejectPromise);
    instance.listen(0, "127.0.0.1", resolvePromise);
  });
  const privacyPort = instance.address().port;
  try {
    // a successful consult, a failed consult, and a classify-event all log
    const post = (path, body) =>
      fetch(`http://127.0.0.1:${privacyPort}${path}`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${TEST_TOKEN}` },
        body: JSON.stringify(body),
      });
    const questions = {
      route: {
        type: "choice",
        instructions: SECRETS.instructions,
        criteria: { focused: "small change", broad: "big change" },
      },
    };
    await post("/v1/consult", { state: SECRETS.state, questions });
    client.consult = async () => {
      throw new DecisionUnavailableError("offline");
    };
    await post("/v1/consult", { state: SECRETS.state, questions });
    await post("/v1/classify-event", { kind: "worker-blocked", text: `blocked on ${SECRETS.state}` });
  } finally {
    await stopServer(instance);
  }
  assert.ok(lines.length >= 3, `expected log lines, got ${lines.length}`);
  const serialized = JSON.stringify(lines);
  assert.ok(!serialized.includes(SECRETS.state), "state text leaked into logs");
  assert.ok(!serialized.includes(SECRETS.instructions), "instructions leaked into logs");
  assert.ok(!serialized.includes(SECRETS.apiKey), "api key leaked into logs");
  assert.ok(!serialized.includes(SECRETS.token), "bearer token leaked into logs");
  assert.ok(!serialized.includes("focused"), "answer content leaked into logs");
  // allowed metadata keys only
  const allowedKeys = new Set(["event", "outcome", "latencyMs", "questionCount", "errorName", "kind", "action", "source"]);
  for (const { fields } of lines) {
    for (const key of Object.keys(fields)) {
      assert.ok(allowedKeys.has(key), `unexpected log field: ${key}`);
    }
  }
});

// ---------- end-to-end wiring through the real decision client ----------

test("webhook consult wired to the real decision client round-trips through fetch", async () => {
  const { createDecisionClient } = await import("../src/decision-client.js");
  const fetchCalls = [];
  const fetchImpl = async (url, init) => {
    fetchCalls.push({ url, init });
    return {
      ok: true,
      json: async () => ({
        answers: { route: { type: "choice", choice: "focused", probabilities: { focused: 0.9, broad: 0.1 } } },
        usage: { input_tokens: 7 },
      }),
    };
  };
  const config = makeConfig();
  const realClient = createDecisionClient(config, { fetchImpl });
  const instance = createWebhookServer({ config, client: realClient, logger: nullLogger });
  await new Promise((resolvePromise, rejectPromise) => {
    instance.once("error", rejectPromise);
    instance.listen(0, "127.0.0.1", resolvePromise);
  });
  const wiredPort = instance.address().port;
  try {
    const res = await fetch(`http://127.0.0.1:${wiredPort}/v1/consult`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${TEST_TOKEN}` },
      body: JSON.stringify({
        state: "wired end to end",
        questions: {
          route: {
            type: "choice",
            instructions: "Choose the implementation route",
            criteria: { focused: "small change", broad: "big change" },
          },
        },
      }),
    });
    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(json.status, "success");
    assert.equal(json.answers.route.choice, "focused");
    assert.equal(json.answers.route.probability, 0.9);
    assert.equal(json.answers.route.needsReview, false);
    assert.equal(fetchCalls.length, 1);
    assert.equal(fetchCalls[0].url, "https://foundry.example.invalid/providers/microsoft/v1/systemone");
    const sent = JSON.parse(fetchCalls[0].init.body);
    assert.equal(sent.model, "Decision-1.1");
    assert.equal(sent.state, "wired end to end");
  } finally {
    await stopServer(instance);
  }
});
