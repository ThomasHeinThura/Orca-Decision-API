/**
 * Central configuration, loaded from environment variables.
 * No secrets are ever logged or returned from status endpoints.
 */
import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";

const DEFAULTS = {
  deploymentName: "Decision-1.1",
  timeoutMs: 5000,
  maxQuestions: 8,
  maxChoiceOptions: 10,
  maxStateBytes: 32000,
  confidenceThreshold: 0.85,
  noulNegativeThreshold: 0.15,
  httpPort: 8642,
  httpHost: "127.0.0.1",
  logLevel: "info",
};

/**
 * Strict numeric parsing: unlike parseFloat, Number() rejects trailing
 * garbage ("85%") and empty input, so a mistyped value falls back to the
 * default instead of being silently misread. Hex input ("0x10") does parse,
 * but the finite/integer range checks still bound it to a safe value.
 */
function strictNumber(raw) {
  if (typeof raw !== "string") return NaN;
  const trimmed = raw.trim();
  if (trimmed === "") return NaN;
  const value = Number(trimmed);
  return Number.isFinite(value) ? value : NaN;
}

function intFromEnv(env, name, fallback, { min = 0, max = Number.MAX_SAFE_INTEGER } = {}) {
  const raw = env[name];
  if (raw === undefined || raw.trim() === "") return fallback;
  const value = strictNumber(raw);
  if (!Number.isInteger(value) || value < min || value > max) return fallback;
  return value;
}

function floatFromEnv(env, name, fallback, { min = 0, max = 1 } = {}) {
  const raw = env[name];
  if (raw === undefined || raw.trim() === "") return fallback;
  const value = strictNumber(raw);
  if (Number.isNaN(value) || value < min || value > max) return fallback;
  return value;
}

/** Whitespace-only credentials are treated as absent. */
function trimmedSecret(raw) {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  return trimmed === "" ? undefined : trimmed;
}

/**
 * @typedef {object} DecisionConfig
 * @property {string|undefined} endpoint - Foundry resource endpoint, no trailing slash
 * @property {string|undefined} apiKey - API key credential (never log)
 * @property {string|undefined} entraToken - Microsoft Entra bearer token (never log)
 * @property {string} deploymentName - model deployment name sent as `model`
 * @property {number} timeoutMs - abort threshold for one Foundry call
 * @property {number} maxQuestions - per-consultation question cap
 * @property {number} maxChoiceOptions - per-question option cap
 * @property {number} maxStateBytes - serialized request body cap
 * @property {number} confidenceThreshold - probability needed to auto-accept
 * @property {number} noulNegativeThreshold - probability below which a noul is confidently false
 * @property {number} httpPort - webhook service port
 * @property {string} httpHost - webhook service bind address
 * @property {string|undefined} httpToken - optional bearer token for HTTP endpoints
 * @property {string} logLevel - error | warn | info | debug
 */

/**
 * Load configuration from the process environment.
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {DecisionConfig}
 */
export function loadConfig(env = process.env) {
  const endpoint = trimmedSecret(env.AZURE_ENDPOINT)?.replace(/\/+$/, "") || undefined;
  const confidenceThreshold = floatFromEnv(env, "DECISION_CONFIDENCE_THRESHOLD", DEFAULTS.confidenceThreshold);
  const noulNegativeThreshold = floatFromEnv(env, "DECISION_NOUL_NEGATIVE_THRESHOLD", DEFAULTS.noulNegativeThreshold);
  // The review signal is only meaningful while noul-negative sits strictly
  // below confidence. An inverted pair (even one produced by overriding a
  // single side) would make every noul resolve confidently negative, so the
  // whole pair falls back to defaults rather than disabling needsReview.
  const thresholdsSane = noulNegativeThreshold < confidenceThreshold;
  return {
    endpoint,
    apiKey: trimmedSecret(env.AZURE_API_KEY),
    entraToken: trimmedSecret(env.AZURE_ENTRA_TOKEN),
    deploymentName: env.DEPLOYMENT_NAME?.trim() || DEFAULTS.deploymentName,
    timeoutMs: intFromEnv(env, "DECISION_TIMEOUT_MS", DEFAULTS.timeoutMs, { min: 1, max: 2_147_483_647 }),
    maxQuestions: intFromEnv(env, "DECISION_MAX_QUESTIONS", DEFAULTS.maxQuestions, { min: 1 }),
    // The System One contract allows 2-10 options per choice question, so
    // values outside that range fall back rather than clipping, which would
    // hide the misconfiguration.
    maxChoiceOptions: intFromEnv(env, "DECISION_MAX_CHOICE_OPTIONS", DEFAULTS.maxChoiceOptions, { min: 2, max: 10 }),
    maxStateBytes: intFromEnv(env, "DECISION_MAX_STATE_BYTES", DEFAULTS.maxStateBytes, { min: 1 }),
    confidenceThreshold: thresholdsSane ? confidenceThreshold : DEFAULTS.confidenceThreshold,
    noulNegativeThreshold: thresholdsSane ? noulNegativeThreshold : DEFAULTS.noulNegativeThreshold,
    httpPort: intFromEnv(env, "DECISION_HTTP_PORT", DEFAULTS.httpPort, { min: 0, max: 65535 }),
    httpHost: env.DECISION_HTTP_HOST?.trim() || DEFAULTS.httpHost,
    httpToken: trimmedSecret(env.DECISION_HTTP_TOKEN),
    logLevel: env.DECISION_LOG_LEVEL?.trim() || DEFAULTS.logLevel,
  };
}

/**
 * True when the minimum credential configuration is present.
 * @param {DecisionConfig} config
 */
export function hasCredentials(config) {
  return Boolean(config.endpoint && (config.apiKey || config.entraToken));
}

const LEVELS = { error: 0, warn: 1, info: 2, debug: 3 };

/**
 * Structured logger writing JSON lines to stderr.
 * stdout stays clean for the MCP stdio transport.
 * Never pass secrets, raw prompts, or decision states here.
 */
export function createLogger(level = "info") {
  const threshold = LEVELS[level] ?? LEVELS.info;
  function write(kind, fields) {
    if ((LEVELS[kind] ?? 2) > threshold) return;
    const line = JSON.stringify({ time: new Date().toISOString(), level: kind, ...fields });
    process.stderr.write(line + "\n");
  }
  return {
    error: (fields) => write("error", fields),
    warn: (fields) => write("warn", fields),
    info: (fields) => write("info", fields),
    debug: (fields) => write("debug", fields),
  };
}

/**
 * Merge variables from the project `.env` file into `process.env` without
 * overriding anything already set. Explicitly injected environment always
 * wins: Orca's private server environment, Docker `--env-file` injection,
 * or a shell export each take precedence over the file.
 *
 * The file is resolved relative to this module (the repository root), never
 * the process working directory, so MCP hosts spawning the server from any
 * directory get identical behavior. A missing or unreadable file is not an
 * error: configuration simply falls through to the injected environment.
 */
export function loadEnvFile() {
  const envPath = new URL("../.env", import.meta.url);
  let text;
  try {
    text = readFileSync(envPath, "utf8");
  } catch {
    return;
  }
  let parsed;
  try {
    parsed = parseEnv(text);
  } catch {
    return;
  }
  for (const [key, value] of Object.entries(parsed)) {
    if (process.env[key] === undefined) {
      process.env[key] = value;
    }
  }
}
