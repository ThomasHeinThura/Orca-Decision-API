#!/usr/bin/env node
/**
 * MCP stdio server exposing Microsoft Decision 1.1 consultations.
 * stdout carries protocol traffic only; operational events go to stderr as JSON.
 */
import { realpathSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { createLogger, loadConfig, loadEnvFile } from "./config.js";
import { createDecisionClient, DecisionInputError } from "./decision-client.js";
import { questionSchema } from "./validate.js";

const UNAVAILABLE_INSTRUCTION =
  "Continue using native reasoning. Do not bypass security or approval checks.";

const TOOL_DESCRIPTION =
  "Use this tool to evaluate bounded decisions about task routing, complexity, risk, review or escalation; " +
  "send only minimal authorized context; never send credentials, secrets or customer-restricted data; " +
  "do not use for content generation.";

/** Logging must never change the agent-facing fallback behavior. */
function safeLog(logger, level, fields) {
  try {
    logger[level](fields);
  } catch {
    // A logging failure is not a decision failure.
  }
}

/**
 * Build the consult tool handler around an injected decision client.
 * The returned handler always produces the contract JSON and never rethrows.
 *
 * @param {{ consult: (state: string, questions: Record<string, object>) => Promise<object> }} client
 * @param {ReturnType<typeof createLogger>} logger
 */
export function createConsultHandler(client, logger) {
  return async function consultTool(args = {}) {
    const started = Date.now();
    try {
      const { state, questions } = args ?? {};
      const result = await client.consult(state, questions);
      safeLog(logger, "info", {
        event: "decision_success",
        latencyMs: result.latencyMs,
        questionCount: Object.keys(questions ?? {}).length,
        inputTokens: result.usage?.input_tokens ?? null,
      });
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify({
              status: "success",
              answers: result.answers,
              latencyMs: result.latencyMs,
            }),
          },
        ],
        isError: false,
      };
    } catch (error) {
      const latencyMs = Date.now() - started;
      if (error instanceof DecisionInputError || error?.name === "DecisionInputError") {
        safeLog(logger, "warn", { event: "decision_invalid_input", latencyMs });
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify({ status: "invalid_input", error: error.message }),
            },
          ],
          isError: true,
        };
      }

      safeLog(logger, "warn", { event: "decision_unavailable", latencyMs });
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify({ status: "unavailable", instruction: UNAVAILABLE_INSTRUCTION }),
          },
        ],
        isError: true,
      };
    }
  };
}

/**
 * Create the MCP server and register the single decision-consultation tool.
 *
 * @param {{ consult: (state: string, questions: Record<string, object>) => Promise<object> }} client
 * @param {ReturnType<typeof createLogger>} logger
 * @returns {McpServer}
 */
export function buildServer(client, logger) {
  const server = new McpServer({ name: "orca-decision-api", version: "0.1.1" });
  server.registerTool(
    "consult",
    {
      title: "Consult Microsoft Decision",
      description: TOOL_DESCRIPTION,
      inputSchema: {
        state: z.string().min(1).max(12000),
        questions: z.record(z.string().min(1).max(80), questionSchema),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    createConsultHandler(client, logger),
  );
  return server;
}

/** True only when this file is the process entrypoint, including bin symlinks. */
function isDirectRun() {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return import.meta.url === pathToFileURL(realpathSync(resolve(entry))).href;
  } catch {
    return import.meta.url === pathToFileURL(resolve(entry)).href;
  }
}

async function main() {
  loadEnvFile();
  const config = loadConfig();
  const logger = createLogger(config.logLevel);
  try {
    const client = createDecisionClient(config);
    const server = buildServer(client, logger);
    await server.connect(new StdioServerTransport());
  } catch {
    logger.error({ event: "server_startup_failed" });
    process.exitCode = 1;
  }
}

if (isDirectRun()) {
  void main();
}
