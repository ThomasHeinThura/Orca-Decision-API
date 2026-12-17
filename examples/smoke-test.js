#!/usr/bin/env node

const baseUrl = (process.env.SMOKE_BASE_URL || "http://127.0.0.1:8642").replace(/\/+$/, "");
const token = process.env.DECISION_HTTP_TOKEN || "";

function pass(message) {
  console.log(`✓ ${message}`);
}

function fail(message) {
  console.error(`✗ ${message}`);
}

function tryParseJson(text) {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

async function request(path, init = {}) {
  const headers = {
    Accept: "application/json",
    ...(init.headers || {}),
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  let response;
  try {
    response = await fetch(`${baseUrl}${path}`, { ...init, headers });
  } catch (error) {
    const wrapped = new Error(`server unreachable at ${baseUrl}${path}: ${error.message}`);
    wrapped.network = true;
    throw wrapped;
  }

  const text = await response.text();
  const body = tryParseJson(text);
  return { response, text, body };
}

function expectJson(result, label) {
  if (result.body === undefined) {
    throw new Error(`${label} returned malformed JSON`);
  }
}

async function main() {
  const health = await request("/health");
  expectJson(health, "GET /health");
  if (health.response.status !== 200 || health.body?.status !== "ok") {
    throw new Error(`GET /health expected 200 with status ok, got HTTP ${health.response.status}`);
  }
  pass(`health endpoint is ok at ${baseUrl}`);

  const status = await request("/v1/status");
  expectJson(status, "GET /v1/status");
  if (status.response.status !== 200 || status.body?.status !== "ok") {
    throw new Error(`GET /v1/status expected HTTP 200 with status ok, got HTTP ${status.response.status}`);
  }
  const configured = status.body?.configured === true;
  pass(`status endpoint reachable; configured=${configured} deployment=${status.body?.deployment ?? "unknown"}`);

  const consultPayload = {
    state: "Decide how to handle a one-word typo fix in a single documentation file.",
    questions: {
      execution_strategy: {
        type: "choice",
        instructions: "Choose the lowest-overhead execution strategy for this task.",
        criteria: {
          direct: "The current agent should make the correction directly",
          delegate: "A separate worker should be created for the correction",
        },
      },
    },
  };

  const consult = await request("/v1/consult", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(consultPayload),
  });

  // The JSON contract is verified before the graceful-degradation branch, so
  // an HTML 503 page from a proxy or an off-contract response cannot pass.
  expectJson(consult, "POST /v1/consult");

  if (consult.response.status === 503) {
    if (consult.body?.status !== "unavailable" || typeof consult.body?.instruction !== "string" || consult.body.instruction.length === 0) {
      throw new Error("POST /v1/consult returned 503 without the unavailable contract body");
    }
    pass("decision service unavailable — credentials missing or endpoint down");
    pass("smoke test passed: service degrades gracefully by design");
    return;
  }

  if (consult.response.status !== 200 || consult.body?.status !== "success") {
    throw new Error(`POST /v1/consult expected success or graceful unavailable, got HTTP ${consult.response.status}`);
  }

  const latency = typeof consult.body.latencyMs === "number" ? `${consult.body.latencyMs}ms` : "unknown latency";
  pass(`consult succeeded with ${latency}`);
  pass("smoke test passed");
}

main().catch((error) => {
  fail(error.message);
  process.exitCode = 1;
});
