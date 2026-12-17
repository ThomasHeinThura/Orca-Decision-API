#!/usr/bin/env node
/**
 * Optional loopback HTTP companion service for the decision sidecar.
 *
 * Endpoints:
 *   GET  /health            — liveness, never authenticated
 *   GET  /v1/status         — configuration status, never exposes secrets
 *   POST /v1/consult        — one bounded decision consultation
 *   POST /v1/classify-event — deterministic-first orchestration event routing
 *
 * Logs carry metadata only: kinds, actions, counts, latency. Never bodies,
 * states, question text, answer content, or credentials.
 */
import http from "node:http";
import crypto from "node:crypto";
import { realpathSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { loadConfig, hasCredentials, createLogger, loadEnvFile } from "./config.js";
import { createDecisionClient, DecisionInputError } from "./decision-client.js";
import { consultInputSchema } from "./validate.js";
import { classifyEventDeterministic, EVENT_KINDS } from "./event-rules.js";

const VERSION = "0.1.0";
const BODY_LIMIT_BYTES = 64 * 1024;
const EVENT_TEXT_TRUNCATE = 2000;
const UNAVAILABLE_INSTRUCTION = "Continue using native reasoning. Do not bypass security or approval checks.";

/**
 * Kinds that must never be consulted to the decision service, no matter what.
 * Security prompts are always human-decided; a probability cannot authorize.
 */
const NEVER_CONSULT_KINDS = new Set(["security-prompt"]);

/**
 * Per-kind bounded question templates for the few events worth a judgment.
 * Each carries exactly one choice question whose options are action strings:
 * a confident answer becomes the orchestration action verbatim. A noul adds
 * nothing the response contract can carry, so templates stay single-choice.
 */
const CONSULT_TEMPLATES = Object.freeze({
  "worker-blocked": {
    question: "blocked_action",
    instructions: "A worker agent reports it is blocked. Choose the best orchestrator response to the blocker.",
    options: {
      retry: "The blocker looks transient; retry the same approach once.",
      "change-strategy": "The current approach is fundamentally blocked; switch strategy.",
      "escalate-human": "A human must decide; pause automation and escalate.",
      wait: "Wait for an external dependency; take no action now.",
    },
  },
  "repeated-failure": {
    question: "failure_strategy",
    instructions: "The same failure has repeated. Choose how the orchestrator should respond.",
    options: {
      "change-strategy": "Abandon the failing approach and plan a different one.",
      "escalate-human": "A human must decide; pause automation and escalate.",
      wait: "Wait for an external condition to change before acting.",
    },
  },
  "ci-failed": {
    question: "ci_response",
    instructions: "The CI failure repeats. Choose the best orchestrator response.",
    options: {
      retry: "The failure looks flaky or environmental; retry the pipeline once.",
      "change-strategy": "The failure is a real regression in the current approach; change strategy.",
      "escalate-human": "A human must decide; pause automation and escalate.",
      wait: "Wait for an external CI or dependency issue to clear.",
    },
  },
});

/**
 * Write one JSON response. Every response of this service is JSON.
 * @param {http.ServerResponse} res
 * @param {number} statusCode
 * @param {object} payload
 * @param {object} [extraHeaders]
 */
function sendJson(res, statusCode, payload, extraHeaders = {}) {
  if (res.writableEnded) return;
  res.writeHead(statusCode, { "Content-Type": "application/json", ...extraHeaders });
  res.end(JSON.stringify(payload));
}

/**
 * Read a request body with a hard byte cap. Once the cap is exceeded the
 * remaining bytes are discarded without buffering, so memory stays bounded
 * while the socket drains cleanly.
 *
 * @param {http.IncomingMessage} req
 * @param {number} limitBytes
 * @returns {Promise<{ ok: true, text: string } | { ok: false, reason: "too_large" | "read_error" }>}
 */
function readBody(req, limitBytes) {
  return new Promise((resolvePromise) => {
    const chunks = [];
    let total = 0;
    let tooLarge = false;
    req.on("data", (chunk) => {
      if (tooLarge) return;
      total += chunk.length;
      if (total > limitBytes) {
        tooLarge = true;
        chunks.length = 0;
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (tooLarge) {
        resolvePromise({ ok: false, reason: "too_large" });
      } else {
        resolvePromise({ ok: true, text: Buffer.concat(chunks).toString("utf8") });
      }
    });
    req.on("error", () => resolvePromise({ ok: false, reason: "read_error" }));
  });
}

/**
 * Constant-time bearer token check. Length mismatch short-circuits before
 * the comparison because timingSafeEqual requires equal-size buffers.
 *
 * @param {http.IncomingMessage} req
 * @param {string|undefined} configuredToken
 * @returns {boolean}
 */
function isAuthorized(req, configuredToken) {
  if (!configuredToken) return true;
  const header = req.headers.authorization;
  if (typeof header !== "string" || !header.startsWith("Bearer ")) return false;
  const presented = Buffer.from(header.slice("Bearer ".length), "utf8");
  const expected = Buffer.from(configuredToken, "utf8");
  if (presented.length !== expected.length) return false;
  return crypto.timingSafeEqual(presented, expected);
}

/**
 * Build the bounded consultation state for one event. Text is truncated so
 * one noisy event cannot blow the request byte cap.
 *
 * @param {string} kind
 * @param {string} text
 * @returns {string}
 */
function buildEventState(kind, text) {
  const truncated = text.length > EVENT_TEXT_TRUNCATE ? `${text.slice(0, EVENT_TEXT_TRUNCATE)}\n[truncated]` : text;
  return `Orchestration event kind: ${kind}\n\nEvent text:\n${truncated}`;
}

/**
 * Create the webhook HTTP server without binding it.
 *
 * @param {{
 *   config: import("./config.js").DecisionConfig,
 *   client: { consult: (state: string, questions: Record<string, object>) => Promise<object> },
 *   logger: ReturnType<typeof createLogger>
 * }} deps
 * @returns {http.Server}
 */
export function createWebhookServer({ config, client, logger }) {
  const startedAt = Date.now();
  const log = logger ?? createLogger(config?.logLevel);

  /**
   * Resolve one event classification, consulting the decision API only when
   * the deterministic rule says judgment is needed and credentials exist.
   */
  async function classifyEvent(kind, text) {
    const deterministic = classifyEventDeterministic({ kind, text });
    if (deterministic === null) return { deterministic: null };

    if (!deterministic.needsJudgment || NEVER_CONSULT_KINDS.has(kind)) {
      return { deterministic, action: deterministic.action, source: "rule", reason: deterministic.reason };
    }

    const template = CONSULT_TEMPLATES[kind];
    if (!template || !hasCredentials(config)) {
      return { deterministic, action: deterministic.action, source: "rule", reason: deterministic.reason };
    }

    const state = buildEventState(kind, text);
    const questions = {
      [template.question]: {
        type: "choice",
        instructions: template.instructions,
        criteria: template.options,
      },
    };

    try {
      const result = await client.consult(state, questions);
      const answer = result?.answers?.[template.question];
      if (answer && answer.type === "choice" && answer.needsReview === false && typeof answer.choice === "string") {
        return {
          deterministic,
          action: answer.choice,
          source: "decision-api",
          reason: `confident decision-api answer for ${kind}`,
        };
      }
      return {
        deterministic,
        action: deterministic.action,
        source: "rule-fallback",
        reason: `decision uncertain; ${deterministic.reason}`,
      };
    } catch {
      return {
        deterministic,
        action: deterministic.action,
        source: "rule-fallback",
        reason: `consult failed; ${deterministic.reason}`,
      };
    }
  }

  async function handleConsult(req, res) {
    const started = Date.now();
    const body = await readBody(req, BODY_LIMIT_BYTES);
    if (!body.ok) {
      sendJson(res, body.reason === "too_large" ? 413 : 400, {
        status: body.reason === "too_large" ? "payload_too_large" : "invalid_json",
      });
      return;
    }

    let parsed;
    try {
      parsed = JSON.parse(body.text);
    } catch {
      sendJson(res, 400, { status: "invalid_json" });
      return;
    }

    const input = consultInputSchema.safeParse(parsed);
    if (!input.success) {
      const message = input.error.issues[0]?.message ?? "invalid consult input";
      sendJson(res, 400, { status: "invalid_input", error: message });
      return;
    }

    try {
      const result = await client.consult(input.data.state, input.data.questions);
      const wallMs = Date.now() - started;
      const latencyMs = typeof result?.latencyMs === "number" ? result.latencyMs : wallMs;
      log.info({
        event: "consult",
        outcome: "success",
        questionCount: Object.keys(input.data.questions).length,
        latencyMs,
      });
      sendJson(res, 200, { status: "success", answers: result.answers, latencyMs });
    } catch (error) {
      const latencyMs = Date.now() - started;
      if (error instanceof DecisionInputError) {
        log.info({ event: "consult", outcome: "invalid_input", latencyMs });
        sendJson(res, 400, { status: "invalid_input", error: error.message });
      } else {
        log.warn({ event: "consult", outcome: "unavailable", errorName: error?.name ?? "Error", latencyMs });
        sendJson(res, 503, { status: "unavailable", instruction: UNAVAILABLE_INSTRUCTION });
      }
    }
  }

  async function handleClassifyEvent(req, res) {
    const started = Date.now();
    const body = await readBody(req, BODY_LIMIT_BYTES);
    if (!body.ok) {
      sendJson(res, body.reason === "too_large" ? 413 : 400, {
        status: body.reason === "too_large" ? "payload_too_large" : "invalid_json",
      });
      return;
    }

    let parsed;
    try {
      parsed = JSON.parse(body.text);
    } catch {
      sendJson(res, 400, { status: "invalid_json" });
      return;
    }

    if (
      parsed === null ||
      typeof parsed !== "object" ||
      Array.isArray(parsed) ||
      typeof parsed.kind !== "string" ||
      parsed.kind.length === 0 ||
      typeof parsed.text !== "string"
    ) {
      sendJson(res, 400, {
        status: "invalid_input",
        error: 'body must be an object with a non-empty string "kind" and a string "text"',
      });
      return;
    }

    const { kind, text } = parsed;
    const resolution = await classifyEvent(kind, text);
    if (resolution.deterministic === null) {
      sendJson(res, 400, {
        status: "invalid_input",
        error: `unknown kind "${kind}"; valid kinds: ${EVENT_KINDS.join(", ")}`,
      });
      return;
    }

    const latencyMs = Date.now() - started;
    log.info({
      event: "classify-event",
      kind,
      action: resolution.action,
      source: resolution.source,
      latencyMs,
    });
    sendJson(res, 200, {
      status: "success",
      action: resolution.action,
      source: resolution.source,
      reason: resolution.reason,
      needsJudgment: resolution.deterministic.needsJudgment,
    });
  }

  const server = http.createServer((req, res) => {
    const method = req.method ?? "";
    let pathname;
    try {
      pathname = new URL(req.url ?? "/", "http://localhost").pathname;
    } catch {
      sendJson(res, 404, { status: "not_found" });
      return;
    }

    if (method !== "GET" && method !== "POST") {
      sendJson(res, 405, { status: "method_not_allowed" }, { Allow: "GET, POST" });
      return;
    }

    // Loopback services are reachable from any web page the operator opens.
    // Browsers cannot send application/json cross-origin without a CORS
    // preflight, which this server never grants, so requiring it blocks
    // drive-by form posts while costing real clients nothing.
    if (method === "POST") {
      const contentType = req.headers["content-type"] ?? "";
      if (!contentType.toLowerCase().startsWith("application/json")) {
        sendJson(res, 415, { status: "unsupported_media_type" });
        return;
      }
    }

    if (method === "GET" && pathname === "/health") {
      const uptime = Math.floor((Date.now() - startedAt) / 1000);
      sendJson(res, 200, { status: "ok", uptime });
      return;
    }

    if (pathname.startsWith("/v1/") && !isAuthorized(req, config.httpToken)) {
      sendJson(res, 401, { status: "unauthorized" });
      return;
    }

    if (method === "GET" && pathname === "/v1/status") {
      sendJson(res, 200, {
        status: "ok",
        configured: hasCredentials(config),
        deployment: config.deploymentName,
        version: VERSION,
      });
      return;
    }

    if (method === "POST" && pathname === "/v1/consult") {
      handleConsult(req, res).catch((error) => {
        log.error({ event: "consult", outcome: "handler_error", errorName: error?.name ?? "Error" });
        sendJson(res, 503, { status: "unavailable", instruction: UNAVAILABLE_INSTRUCTION });
      });
      return;
    }

    if (method === "POST" && pathname === "/v1/classify-event") {
      handleClassifyEvent(req, res).catch((error) => {
        log.error({ event: "classify-event", outcome: "handler_error", errorName: error?.name ?? "Error" });
        sendJson(res, 503, { status: "unavailable", instruction: UNAVAILABLE_INSTRUCTION });
      });
      return;
    }

    sendJson(res, 404, { status: "not_found" });
  });

  return server;
}

/**
 * True only when this file is the process entry point, so tests can import
 * createWebhookServer without binding the configured port. realpath resolves
 * npm bin symlinks to this file before comparing.
 */
function isMainModule() {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return import.meta.url === pathToFileURL(realpathSync(resolve(entry))).href;
  } catch {
    return false;
  }
}

if (isMainModule()) {
  loadEnvFile();
  const config = loadConfig();
  const logger = createLogger(config.logLevel);
  const client = createDecisionClient(config);
  const server = createWebhookServer({ config, client, logger });

  server.on("error", (error) => {
    logger.error({ event: "webhook-error", errorName: error?.name ?? "Error" });
    process.exit(1);
  });

  server.listen(config.httpPort, config.httpHost, () => {
    logger.info({
      event: "webhook-listening",
      host: config.httpHost,
      port: config.httpPort,
      configured: hasCredentials(config),
    });
  });

  let shuttingDown = false;
  const shutdown = (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ event: "webhook-shutdown", signal });
    server.close(() => process.exit(0));
    server.closeIdleConnections();
    setTimeout(() => process.exit(0), 3000);
  };
  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
}
