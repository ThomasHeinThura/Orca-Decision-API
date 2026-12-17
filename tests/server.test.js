import test from "node:test";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { DecisionInputError, DecisionUnavailableError } from "../src/decision-client.js";
import { buildServer, createConsultHandler } from "../src/server.js";

const unavailablePayload = {
  status: "unavailable",
  instruction: "Continue using native reasoning. Do not bypass security or approval checks.",
};

function validInput() {
  return {
    state: "Choose the safest implementation route for a bounded bug fix",
    questions: {
      route: {
        type: "choice",
        instructions: "Choose the implementation route",
        criteria: {
          focused: "A small, tightly scoped change",
          broad: "A wider architectural change",
        },
      },
    },
  };
}

function recordingLogger() {
  const calls = { error: [], warn: [], info: [], debug: [] };
  return {
    calls,
    logger: {
      error: (fields) => calls.error.push(fields),
      warn: (fields) => calls.warn.push(fields),
      info: (fields) => calls.info.push(fields),
      debug: (fields) => calls.debug.push(fields),
    },
  };
}

function textResult(payload, isError) {
  return {
    content: [{ type: "text", text: JSON.stringify(payload) }],
    isError,
  };
}

function assertFailureLog(fields, event) {
  assert.equal(fields.event, event);
  assert.equal(typeof fields.latencyMs, "number");
  assert.ok(fields.latencyMs >= 0);
  assert.deepStrictEqual(Object.keys(fields).sort(), ["event", "latencyMs"]);
}

test("createConsultHandler returns the exact success shape and logs only metadata", async () => {
  const { calls, logger } = recordingLogger();
  const answers = {
    route: { type: "choice", choice: "focused", probability: 0.9, needsReview: false },
  };
  const clientCalls = [];
  const client = {
    consult: async (state, questions) => {
      clientCalls.push({ state, questions });
      return { answers, usage: { input_tokens: 42, output_tokens: 9 }, latencyMs: 17 };
    },
  };
  const handler = createConsultHandler(client, logger);
  const input = validInput();

  const result = await handler(input);

  assert.deepStrictEqual(
    result,
    textResult({ status: "success", answers, latencyMs: 17 }, false),
  );
  assert.deepStrictEqual(clientCalls, [input]);
  assert.deepStrictEqual(calls.info, [
    { event: "decision_success", latencyMs: 17, questionCount: 1, inputTokens: 42 },
  ]);
  assert.equal(calls.warn.length, 0);
  const serializedLogs = JSON.stringify(calls);
  assert.equal(serializedLogs.includes(input.state), false);
  assert.equal(serializedLogs.includes("focused"), false);
});

test("createConsultHandler logs null inputTokens when usage is absent", async () => {
  const { calls, logger } = recordingLogger();
  const client = {
    consult: async () => ({ answers: {}, latencyMs: 3 }),
  };

  await createConsultHandler(client, logger)(validInput());

  assert.deepStrictEqual(calls.info, [
    { event: "decision_success", latencyMs: 3, questionCount: 1, inputTokens: null },
  ]);
});

test("createConsultHandler returns the exact invalid-input shape for DecisionInputError", async () => {
  const { calls, logger } = recordingLogger();
  const client = {
    consult: async () => {
      throw new DecisionInputError('question "route": choice needs at least 2 options');
    },
  };

  const result = await createConsultHandler(client, logger)(validInput());

  assert.deepStrictEqual(
    result,
    textResult(
      { status: "invalid_input", error: 'question "route": choice needs at least 2 options' },
      true,
    ),
  );
  assert.equal(calls.info.length, 0);
  assert.equal(calls.warn.length, 1);
  assertFailureLog(calls.warn[0], "decision_invalid_input");
});

test("createConsultHandler returns the exact unavailable shape for DecisionUnavailableError", async () => {
  const { calls, logger } = recordingLogger();
  const client = {
    consult: async () => {
      throw new DecisionUnavailableError("decision endpoint returned HTTP 503");
    },
  };

  const result = await createConsultHandler(client, logger)(validInput());

  assert.deepStrictEqual(result, textResult(unavailablePayload, true));
  assert.equal(calls.info.length, 0);
  assert.equal(calls.warn.length, 1);
  assertFailureLog(calls.warn[0], "decision_unavailable");
});

test("createConsultHandler maps generic client errors to the unavailable shape", async () => {
  const { calls, logger } = recordingLogger();
  const client = {
    consult: async () => {
      throw new Error("unexpected implementation failure");
    },
  };

  const result = await createConsultHandler(client, logger)(validInput());

  assert.deepStrictEqual(result, textResult(unavailablePayload, true));
  assert.equal(calls.warn.length, 1);
  assertFailureLog(calls.warn[0], "decision_unavailable");
});

test("createConsultHandler never rethrows client failures, including non-Error values", async () => {
  for (const failure of [new Error("boom"), "plain failure", null, undefined]) {
    const { logger } = recordingLogger();
    const client = {
      consult: async () => {
        throw failure;
      },
    };

    const result = await createConsultHandler(client, logger)(validInput());

    assert.deepStrictEqual(result, textResult(unavailablePayload, true));
  }
});

test("createConsultHandler tolerates missing or null direct-invocation arguments", async () => {
  const { logger } = recordingLogger();
  const client = {
    consult: async (state) => {
      if (typeof state !== "string") throw new DecisionInputError("state must be a non-empty string");
      return { answers: {}, latencyMs: 1 };
    },
  };
  const handler = createConsultHandler(client, logger);

  for (const args of [undefined, null, {}]) {
    const result = await handler(args);
    assert.deepStrictEqual(
      result,
      textResult({ status: "invalid_input", error: "state must be a non-empty string" }, true),
    );
  }
});

test("createConsultHandler does not throw when logging fails", async () => {
  const throwingLogger = {
    error: () => {
      throw new Error("stderr unavailable");
    },
    warn: () => {
      throw new Error("stderr unavailable");
    },
    info: () => {
      throw new Error("stderr unavailable");
    },
    debug: () => {
      throw new Error("stderr unavailable");
    },
  };
  const client = {
    consult: async () => {
      throw new DecisionUnavailableError("offline");
    },
  };

  const result = await createConsultHandler(client, throwingLogger)(validInput());

  assert.deepStrictEqual(result, textResult(unavailablePayload, true));
});

test("buildServer exposes exactly one consult tool over the MCP protocol", async () => {
  const { logger } = recordingLogger();
  const answers = {
    route: { type: "choice", choice: "focused", probability: 0.9, needsReview: false },
  };
  const decisionClient = { consult: async () => ({ answers, usage: { input_tokens: 5 }, latencyMs: 1 }) };
  const server = buildServer(decisionClient, logger);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  const mcpClient = new Client({ name: "server-test-client", version: "0.1.0" });
  await mcpClient.connect(clientTransport);

  try {
    const { tools } = await mcpClient.listTools();
    assert.equal(tools.length, 1);
    const [tool] = tools;
    assert.equal(tool.name, "consult");
    for (const requiredGuidance of [
      "evaluate bounded decisions about task routing, complexity, risk, review or escalation",
      "minimal authorized context",
      "never send credentials, secrets or customer-restricted data",
      "do not use for content generation",
    ]) {
      assert.ok(tool.description.includes(requiredGuidance));
    }
    assert.equal(tool.inputSchema.properties.state.minLength, 1);
    assert.equal(tool.inputSchema.properties.state.maxLength, 12000);
    assert.equal(tool.inputSchema.properties.questions.propertyNames.minLength, 1);
    assert.equal(tool.inputSchema.properties.questions.propertyNames.maxLength, 80);

    const result = await mcpClient.callTool({ name: "consult", arguments: validInput() });
    assert.deepStrictEqual(result, textResult({ status: "success", answers, latencyMs: 1 }, false));

    const invalid = await mcpClient.callTool({
      name: "consult",
      arguments: { ...validInput(), state: "" },
    });
    assert.equal(invalid.isError, true);
  } finally {
    await mcpClient.close();
    await server.close();
  }
});
