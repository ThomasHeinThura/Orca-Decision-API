/**
 * Central configuration, loaded from environment variables.
 * No secrets are ever logged or returned from status endpoints.
 */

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

function intFromEnv(env, name, fallback) {
  const raw = env[name];
  if (raw === undefined || raw === "") return fallback;
  const value = Number.parseInt(raw, 10);
  if (Number.isNaN(value) || value < 0) return fallback;
  return value;
}

function floatFromEnv(env, name, fallback) {
  const raw = env[name];
  if (raw === undefined || raw === "") return fallback;
  const value = Number.parseFloat(raw);
  if (Number.isNaN(value)) return fallback;
  return value;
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
  const endpoint = env.AZURE_ENDPOINT?.replace(/\/+$/, "") || undefined;
  return {
    endpoint,
    apiKey: env.AZURE_API_KEY || undefined,
    entraToken: env.AZURE_ENTRA_TOKEN || undefined,
    deploymentName: env.DEPLOYMENT_NAME || DEFAULTS.deploymentName,
    timeoutMs: intFromEnv(env, "DECISION_TIMEOUT_MS", DEFAULTS.timeoutMs),
    maxQuestions: intFromEnv(env, "DECISION_MAX_QUESTIONS", DEFAULTS.maxQuestions),
    maxChoiceOptions: intFromEnv(env, "DECISION_MAX_CHOICE_OPTIONS", DEFAULTS.maxChoiceOptions),
    maxStateBytes: intFromEnv(env, "DECISION_MAX_STATE_BYTES", DEFAULTS.maxStateBytes),
    confidenceThreshold: floatFromEnv(env, "DECISION_CONFIDENCE_THRESHOLD", DEFAULTS.confidenceThreshold),
    noulNegativeThreshold: floatFromEnv(env, "DECISION_NOUL_NEGATIVE_THRESHOLD", DEFAULTS.noulNegativeThreshold),
    httpPort: intFromEnv(env, "DECISION_HTTP_PORT", DEFAULTS.httpPort),
    httpHost: env.DECISION_HTTP_HOST || DEFAULTS.httpHost,
    httpToken: env.DECISION_HTTP_TOKEN || undefined,
    logLevel: env.DECISION_LOG_LEVEL || DEFAULTS.logLevel,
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
