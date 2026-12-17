/**
 * Microsoft Decision 1.1 (System One) API client.
 *
 * Contract verified against Microsoft Learn:
 *   POST {endpoint}/providers/microsoft/v1/systemone
 *   auth: `api-key` header, or `Authorization: Bearer` for Entra ID
 *   request `model` is the deployment name, not the underlying model name
 *   response `answers` mirrors question names; `usage` reports token counts
 */
import { validateQuestions, parseAnswers } from "./validate.js";
import { hasCredentials } from "./config.js";

export class DecisionUnavailableError extends Error {
  constructor(message, cause) {
    super(message);
    this.name = "DecisionUnavailableError";
    this.cause = cause;
  }
}

export class DecisionInputError extends Error {
  constructor(message) {
    super(message);
    this.name = "DecisionInputError";
  }
}

/**
 * @param {import("./config.js").DecisionConfig} config
 * @param {{ fetchImpl?: typeof fetch }} [options] - fetch injection point for tests
 */
export function createDecisionClient(config, options = {}) {
  const fetchImpl = options.fetchImpl ?? fetch;

  /**
   * Consult the decision service with one state and a batch of typed questions.
   *
   * @param {string} state - minimal relevant decision context
   * @param {Record<string, object>} questions - named choice/noul/score questions
   * @returns {Promise<{
   *   answers: Record<string, object>,
   *   usage: object|undefined,
   *   latencyMs: number
   * }>}
   * @throws {DecisionInputError} invalid questions or oversized request
   * @throws {DecisionUnavailableError} missing config, HTTP failure, timeout,
   *   or an off-contract response — callers fall back to native reasoning
   */
  async function consult(state, questions) {
    const started = Date.now();

    // Input validation runs before any configuration check, so malformed
    // input is reported as invalid_input even on an unconfigured instance
    // instead of being misclassified as an availability failure.
    if (typeof state !== "string" || state.length < 1 || state.length > 12000) {
      throw new DecisionInputError("state must be a string of 1-12000 characters");
    }

    const { problems, questions: validQuestions } = validateQuestions(questions, config);
    if (problems.length > 0) {
      throw new DecisionInputError(problems.join("; "));
    }

    const body = JSON.stringify({
      model: config.deploymentName,
      state,
      questions: validQuestions,
    });

    if (Buffer.byteLength(body) > config.maxStateBytes) {
      throw new DecisionInputError(
        `decision request too large: ${Buffer.byteLength(body)} bytes exceeds ${config.maxStateBytes}`,
      );
    }

    if (!hasCredentials(config)) {
      throw new DecisionUnavailableError(
        "missing configuration: set AZURE_ENDPOINT plus AZURE_API_KEY or AZURE_ENTRA_TOKEN",
      );
    }

    // Credentials must never travel in cleartext or leak to a redirect target.
    // Azure Foundry endpoints are always HTTPS, so fail closed on anything else.
    if (!config.endpoint.startsWith("https://")) {
      throw new DecisionUnavailableError(
        "AZURE_ENDPOINT must use https:// — refusing to send credentials to an insecure endpoint",
      );
    }

    const headers = { "Content-Type": "application/json" };
    if (config.apiKey) {
      headers["api-key"] = config.apiKey;
    } else {
      headers["Authorization"] = `Bearer ${config.entraToken}`;
    }

    let response;
    try {
      response = await fetchImpl(`${config.endpoint}/providers/microsoft/v1/systemone`, {
        method: "POST",
        headers,
        body,
        // `api-key` is a custom header that fetch does not strip on cross-origin
        // redirects, so redirects are refused outright instead of followed.
        redirect: "error",
        signal: AbortSignal.timeout(config.timeoutMs),
      });
    } catch (error) {
      throw new DecisionUnavailableError(`decision request failed: ${error.message}`, error);
    }

    if (!response.ok) {
      throw new DecisionUnavailableError(`decision endpoint returned HTTP ${response.status}`);
    }

    let data;
    try {
      data = await response.json();
    } catch (error) {
      throw new DecisionUnavailableError("decision response was not valid JSON", error);
    }

    let answers;
    try {
      answers = parseAnswers(data, validQuestions, config);
    } catch (error) {
      throw new DecisionUnavailableError(`decision response off contract: ${error.message}`, error);
    }

    return {
      answers,
      usage: typeof data.usage === "object" && data.usage !== null ? data.usage : undefined,
      latencyMs: Date.now() - started,
    };
  }

  return { consult };
}
