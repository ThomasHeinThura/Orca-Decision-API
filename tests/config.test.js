import test from "node:test";
import assert from "node:assert/strict";
import { loadConfig, hasCredentials, createLogger } from "../src/config.js";

const VALID_ENV = {
  AZURE_ENDPOINT: "https://example.services.ai.azure.com",
  AZURE_API_KEY: "test-key",
};

test("loadConfig applies documented defaults on an empty environment", () => {
  const config = loadConfig({});
  assert.equal(config.endpoint, undefined);
  assert.equal(config.apiKey, undefined);
  assert.equal(config.entraToken, undefined);
  assert.equal(config.deploymentName, "Decision-1.1");
  assert.equal(config.timeoutMs, 5000);
  assert.equal(config.maxQuestions, 8);
  assert.equal(config.maxChoiceOptions, 10);
  assert.equal(config.maxStateBytes, 32000);
  assert.equal(config.confidenceThreshold, 0.85);
  assert.equal(config.noulNegativeThreshold, 0.15);
  assert.equal(config.httpPort, 8642);
  assert.equal(config.httpHost, "127.0.0.1");
  assert.equal(config.httpToken, undefined);
  assert.equal(config.logLevel, "info");
});

test("loadConfig strips trailing slashes from the endpoint", () => {
  const config = loadConfig({ ...VALID_ENV, AZURE_ENDPOINT: "https://example.services.ai.azure.com///" });
  assert.equal(config.endpoint, "https://example.services.ai.azure.com");
});

test("loadConfig rejects trailing-garbage numerics instead of misparsing them", () => {
  const config = loadConfig({
    DECISION_CONFIDENCE_THRESHOLD: "85%",
    DECISION_TIMEOUT_MS: "5000ms",
    DECISION_MAX_QUESTIONS: "8 questions",
  });
  assert.equal(config.confidenceThreshold, 0.85);
  assert.equal(config.timeoutMs, 5000);
  assert.equal(config.maxQuestions, 8);
});

test("loadConfig rejects Infinity and NaN tokens for numeric settings", () => {
  const config = loadConfig({
    DECISION_TIMEOUT_MS: "Infinity",
    DECISION_CONFIDENCE_THRESHOLD: "NaN",
    DECISION_HTTP_PORT: "-Infinity",
  });
  assert.equal(config.timeoutMs, 5000);
  assert.equal(config.confidenceThreshold, 0.85);
  assert.equal(config.httpPort, 8642);
});

test("loadConfig rejects non-integer input for integer settings", () => {
  const config = loadConfig({ DECISION_MAX_QUESTIONS: "4.5", DECISION_TIMEOUT_MS: "2500.7" });
  assert.equal(config.maxQuestions, 8);
  assert.equal(config.timeoutMs, 5000);
});

test("an inverted threshold pair reverts both sides to defaults", () => {
  const config = loadConfig({
    DECISION_CONFIDENCE_THRESHOLD: "0.1",
    DECISION_NOUL_NEGATIVE_THRESHOLD: "0.5",
  });
  assert.equal(config.confidenceThreshold, 0.85);
  assert.equal(config.noulNegativeThreshold, 0.15);
});

test("a single-sided override that inverts the pair also reverts both", () => {
  // confidence 0.1 is individually inside [0,1] but below the default
  // noul-negative 0.15, so the pair cannot stand.
  const config = loadConfig({ DECISION_CONFIDENCE_THRESHOLD: "0.1" });
  assert.equal(config.confidenceThreshold, 0.85);
  assert.equal(config.noulNegativeThreshold, 0.15);
});

test("a coherent custom threshold pair is respected", () => {
  const config = loadConfig({
    DECISION_CONFIDENCE_THRESHOLD: "0.9",
    DECISION_NOUL_NEGATIVE_THRESHOLD: "0.2",
  });
  assert.equal(config.confidenceThreshold, 0.9);
  assert.equal(config.noulNegativeThreshold, 0.2);
});

test("out-of-range integer settings fall back to defaults", () => {
  const config = loadConfig({
    DECISION_TIMEOUT_MS: "0",
    DECISION_MAX_QUESTIONS: "0",
    DECISION_MAX_CHOICE_OPTIONS: "15",
    DECISION_MAX_STATE_BYTES: "0",
    DECISION_HTTP_PORT: "70000",
  });
  assert.equal(config.timeoutMs, 5000);
  assert.equal(config.maxQuestions, 8);
  assert.equal(config.maxChoiceOptions, 10);
  assert.equal(config.maxStateBytes, 32000);
  assert.equal(config.httpPort, 8642);
});

test("maxChoiceOptions below the two-option minimum falls back", () => {
  assert.equal(loadConfig({ DECISION_MAX_CHOICE_OPTIONS: "1" }).maxChoiceOptions, 10);
});

test("in-range custom integer settings are respected", () => {
  const config = loadConfig({
    DECISION_TIMEOUT_MS: "3000",
    DECISION_MAX_QUESTIONS: "4",
    DECISION_MAX_CHOICE_OPTIONS: "5",
    DECISION_HTTP_PORT: "9000",
  });
  assert.equal(config.timeoutMs, 3000);
  assert.equal(config.maxQuestions, 4);
  assert.equal(config.maxChoiceOptions, 5);
  assert.equal(config.httpPort, 9000);
});

test("whitespace-only credentials are treated as absent", () => {
  const config = loadConfig({ AZURE_API_KEY: "   ", AZURE_ENTRA_TOKEN: "\t\n", DECISION_HTTP_TOKEN: "  " });
  assert.equal(config.apiKey, undefined);
  assert.equal(config.entraToken, undefined);
  assert.equal(config.httpToken, undefined);
});

test("credentials are trimmed of surrounding whitespace", () => {
  const config = loadConfig({ AZURE_API_KEY: "  key-material  " });
  assert.equal(config.apiKey, "key-material");
});

test("hasCredentials requires endpoint plus one credential", () => {
  assert.equal(hasCredentials(loadConfig({})), false);
  assert.equal(hasCredentials(loadConfig({ AZURE_ENDPOINT: "https://x.example.com" })), false);
  assert.equal(hasCredentials(loadConfig({ AZURE_API_KEY: "k" })), false);
  assert.equal(hasCredentials(loadConfig(VALID_ENV)), true);
  assert.equal(
    hasCredentials(loadConfig({ AZURE_ENDPOINT: "https://x.example.com", AZURE_ENTRA_TOKEN: "t" })),
    true,
  );
});

test("createLogger writes JSON lines to stderr with the declared level", () => {
  const original = process.stderr.write;
  const lines = [];
  process.stderr.write = (chunk) => {
    lines.push(chunk);
    return true;
  };
  try {
    const logger = createLogger("warn");
    logger.debug({ event: "hidden-debug" });
    logger.info({ event: "hidden-info" });
    logger.warn({ event: "visible-warn" });
    logger.error({ event: "visible-error" });
  } finally {
    process.stderr.write = original;
  }
  assert.equal(lines.length, 2);
  const warn = JSON.parse(lines[0]);
  assert.equal(warn.level, "warn");
  assert.equal(warn.event, "visible-warn");
  assert.equal(typeof warn.time, "string");
  const error = JSON.parse(lines[1]);
  assert.equal(error.level, "error");
});

test("createLogger with an unknown level behaves as info", () => {
  const original = process.stderr.write;
  const lines = [];
  process.stderr.write = (chunk) => {
    lines.push(chunk);
    return true;
  };
  try {
    const logger = createLogger("chatty");
    logger.info({ event: "info-visible" });
    logger.debug({ event: "debug-hidden" });
  } finally {
    process.stderr.write = original;
  }
  assert.equal(lines.length, 1);
  assert.equal(JSON.parse(lines[0]).event, "info-visible");
});

test("loadEnvFile never overrides variables already present in the environment", async () => {
  // The project .env may or may not exist on a contributor machine, so the
  // assertion pins only the non-override rule: a sentinel already in the
  // environment must survive the load untouched either way.
  process.env.DECISION_TEST_SENTINEL = "injected-wins";
  try {
    const { loadEnvFile } = await import("../src/config.js");
    loadEnvFile();
    assert.equal(process.env.DECISION_TEST_SENTINEL, "injected-wins");
  } finally {
    delete process.env.DECISION_TEST_SENTINEL;
  }
});

test("loadEnvFile tolerates a missing or unparsable file without throwing", async () => {
  const { loadEnvFile } = await import("../src/config.js");
  assert.doesNotThrow(() => loadEnvFile());
});
