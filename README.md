# orca-decision-api

Structured decision intelligence for Orca coding agents, backed by Microsoft Decision 1.1 in Microsoft Foundry (Azure AI Foundry).

[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)
[![Node.js >=22](https://img.shields.io/badge/node-%3E%3D22-339933.svg)](package.json)
[![CI](https://github.com/ThomasHeinThura/Orca-Decision-API/actions/workflows/ci.yml/badge.svg)](https://github.com/ThomasHeinThura/Orca-Decision-API/actions/workflows/ci.yml)
[![M8ven Score](https://m8ven.ai/badge/mcp/thomasheinthura-orca-decision-api-nuxavs?v=a65dec907231a2df024be29fa5fb1e02)](https://m8ven.ai/mcp/thomasheinthura-orca-decision-api-nuxavs?s=readme)

## What it does

Coding-agent workflows often burn expensive frontier-model reasoning on small, bounded judgments: whether to delegate, which agent should implement, how complex a task is, whether review is needed, or whether a blocked worker should escalate. In Orca those judgments can also trigger unnecessary worker dispatches, repeated context processing, coordinator wake-ups, and subscription-quota consumption.

`orca-decision-api` moves those bounded judgments to Microsoft Decision 1.1, a low-cost structured decision model. Existing agents still do the work. The decision service only returns probabilities, choices, and scores that agents can use as advisory input.

The project is deliberately small:

1. an MCP stdio server exposing one generic `consult` tool;
2. an optional local HTTP/webhook companion service for automations and event classification; and
3. a shared `decision-intelligence` agent skill that teaches agents when consultation is useful and when it is overhead.

It is not an inference proxy, not a new coding harness, and not an orchestration platform.

## Architecture

```text
+-----------------------------+
| Orca Desktop / Orca CLI     |
| Antigravity, Codex, Devin,  |
| Claude Code, other agents   |
+-------------+---------------+
              |
              | MCP stdio
              | consult(state, questions)
              v
+-----------------------------+
| orca-decision-mcp           |
| validate input              |
| enforce size/time limits    |
| normalize answers           |
| fail-open advisory fallback |
+-------------+---------------+
              |
              | HTTPS
              | POST /providers/microsoft/v1/systemone
              v
+-----------------------------+
| Microsoft Foundry           |
| Microsoft Decision 1.1      |
| deployment                  |
+-----------------------------+

+-----------------------------+
| local automations           |
+-------------+---------------+
              | HTTP
              v
+-----------------------------+
| orca-decision-webhook       |
| deterministic event rules   |
| optional decision consult   |
+-------------+---------------+
              |
              +-------> same Foundry deployment, only when judgment is needed
```

The shared skill is not a runtime service. It is agent guidance installed beside the MCP server so that agents use deterministic rules first, consult only for meaningful uncertainty, batch related questions, and fall back to native reasoning when the service is unavailable.

## Quickstart

### Prerequisites

- Node.js 22 or newer.
- An Azure subscription with a Microsoft Foundry resource.
- A Microsoft Decision 1.1 deployment in that Foundry resource.
- Either a Foundry API key or a Microsoft Entra access token.
- Orca Desktop and Orca CLI if you are using the Orca integration.

Microsoft's deployment guide is [Use Microsoft Decision 1.1 in Microsoft Foundry](https://learn.microsoft.com/en-us/azure/foundry/foundry-models/how-to/use-foundry-models-microsoft-decision).

### Install

```bash
git clone https://github.com/ThomasHeinThura/Orca-Decision-API.git
cd Orca-Decision-API
npm install
```

### Configure the environment

Set the required variables in the environment that starts the server. Do not commit them.

```bash
export AZURE_ENDPOINT="https://<your-resource>.services.ai.azure.com"
export AZURE_API_KEY="<your-foundry-api-key>"
export DEPLOYMENT_NAME="<your-deployment-name>"
```

Use `AZURE_ENTRA_TOKEN` instead of `AZURE_API_KEY` when authenticating with Entra ID:

```bash
export AZURE_ENDPOINT="https://<your-resource>.services.ai.azure.com"
export AZURE_ENTRA_TOKEN="<your-entra-access-token>"
export DEPLOYMENT_NAME="<your-deployment-name>"
```

`DEPLOYMENT_NAME` must be the name of your deployment, not necessarily the underlying Microsoft model name. It defaults to `Decision-1.1`; set it explicitly if your Foundry deployment has another name, such as `orca-decision`.

For Docker, copy `.env.example` to `.env` and replace the placeholder values. `.env` is excluded by `.gitignore`.

### Run the MCP server

```bash
node src/server.js
```

When installed as a package, the same server is exposed as the `orca-decision-mcp` binary. In normal use Orca starts this process over stdio; running it manually is a startup check, not an interactive chat session.

### Run the optional webhook service

```bash
node src/webhook-server.js
```

When installed as a package, the binary is `orca-decision-webhook`. By default it binds to `127.0.0.1:8642`.

### Register it in Orca

Open **Orca Desktop → Settings → MCP servers → Add server → Custom server** and paste an `mcpServers` block using absolute paths. See [docs/ORCA-INTEGRATION.md](docs/ORCA-INTEGRATION.md) for the exact registration steps, agent enablement, workspace scoping, verification, and troubleshooting.

### Verify the Orca registration

Inside Orca, verify registration with:

```bash
orca mcp list --json
```

Then start a new chat and inspect available tools with `/mcp`.

## Components

| Component | Runtime | Purpose |
|---|---|---|
| MCP server | `node src/server.js` / `orca-decision-mcp` | Exposes one batched `consult(state, questions)` tool over stdio. |
| Webhook service | `node src/webhook-server.js` / `orca-decision-webhook` | Provides local health, status, consult, and event-classification endpoints for automations. |
| Agent skill | [`skills/decision-intelligence/SKILL.md`](skills/decision-intelligence/SKILL.md) | Teaches agents when to consult, what context to send, and how to handle uncertainty and failure. |

## Microsoft Decision 1.1 contract

The decision client sends:

```text
POST {AZURE_ENDPOINT}/providers/microsoft/v1/systemone
```

Authentication uses either:

```text
api-key: <AZURE_API_KEY>
```

or:

```text
Authorization: Bearer <AZURE_ENTRA_TOKEN>
```

The request body contains `model`, `state`, and `questions`. `model` is the Foundry deployment name. Response `answers` mirror the question names, and `usage` contains token counts reported by the service. The integration uses token counts as operational metadata; they are not part of the MCP or HTTP success payload.

Supported question types:

| Type | Input | Result |
|---|---|---|
| `choice` | `criteria` object mapping 2-10 option names to descriptions | Selected option and its probability; low-confidence results are marked `needsReview`. |
| `noul` | Yes/no question; optional `true` and `false` criteria descriptions | Probability for yes, normalized to `yes`, `no`, or `uncertain` using the configured thresholds. |
| `score` | Ordered low-to-high array of level descriptions | Probability-weighted average of level indexes, plus the scale and nearest level. |

Questions in one request are evaluated against the same state and cannot see one another's answers. Batch independent questions together; make a separate call when one decision genuinely depends on another.

## Configuration

Both servers load variables from the process environment, then fill any gaps from a `.env` file next to `package.json` — resolved from the module location, never the working directory, so MCP hosts spawning the server from anywhere behave identically. Injected environment variables always win over the file. In Docker the file is not copied into the image; `--env-file` injection supplies the environment instead.

| Variable | Default | Required | Description |
|---|---:|---|---|
| `AZURE_ENDPOINT` | none | Yes | Foundry resource endpoint, without the `/providers/...` path. Trailing slashes are ignored. |
| `AZURE_API_KEY` | none | One credential required | API-key credential. If both credentials are set, the client uses this header first. |
| `AZURE_ENTRA_TOKEN` | none | One credential required | Microsoft Entra bearer token. |
| `DEPLOYMENT_NAME` | `Decision-1.1` | No | Foundry deployment name sent as the request `model`. |
| `DECISION_TIMEOUT_MS` | `5000` | No | Abort threshold for one decision request. |
| `DECISION_MAX_QUESTIONS` | `8` | No | Maximum questions in one consultation. |
| `DECISION_MAX_CHOICE_OPTIONS` | `10` | No | Maximum options in one `choice` question. |
| `DECISION_MAX_STATE_BYTES` | `32000` | No | Maximum serialized request-body size in bytes. |
| `DECISION_CONFIDENCE_THRESHOLD` | `0.85` | No | Probability required for a confident positive or accepted choice; a decimal in `[0, 1]` that must stay strictly above `DECISION_NOUL_NEGATIVE_THRESHOLD` — an inverted pair reverts both sides to defaults. |
| `DECISION_NOUL_NEGATIVE_THRESHOLD` | `0.15` | No | Probability at or below which a `noul` answer is treated as a confident no; a decimal in `[0, 1]` strictly below `DECISION_CONFIDENCE_THRESHOLD`. |
| `DECISION_HTTP_PORT` | `8642` | No | Webhook service port. |
| `DECISION_HTTP_HOST` | `127.0.0.1` | No | Webhook service bind address. Keep loopback unless you control the network boundary. |
| `DECISION_HTTP_TOKEN` | unset | No | Optional bearer token required on `/v1/*` HTTP endpoints when set. |
| `DECISION_LOG_LEVEL` | `info` | No | Log verbosity: `error`, `warn`, `info`, or `debug`. |

Thresholds are starting policy values, not proof of correctness. Calibrate them against your own tasks and keep the negative `noul` threshold below the positive confidence threshold. `DECISION_MAX_CHOICE_OPTIONS` can tighten the local policy; the Microsoft Decision `choice` contract itself is limited to 2-10 options. Numeric settings are validated at load: non-numeric input, out-of-range values, and inverted threshold pairs all fall back to the defaults rather than silently weakening the review signal.

## MCP tool contract

The MCP server exposes one tool:

```text
consult(state, questions)
```

Input summary:

| Field | Contract |
|---|---|
| `state` | Non-empty string, maximum 12,000 characters. Send only the minimum authorized context. |
| `questions` | Object of named questions. Names are 1-80 characters; the default maximum is 8 questions. |
| `instructions` | Required per question, 1-1,000 characters. |
| `choice.criteria` | Object mapping 1-120-character option names to descriptions of up to 500 characters; 2-10 options by default. |
| `noul.criteria` | Optional object with `true` and `false` descriptions. |
| `score.criteria` | Array of 2-10 level descriptions ordered from low to high. |

Example tool payload:

```json
{
  "state": "A user asked for a small fix to pagination in an existing Node.js API. The cause is isolated, tests exist, and no authentication or data-migration behavior changes.",
  "questions": {
    "execution_strategy": {
      "type": "choice",
      "instructions": "Choose the lowest-overhead execution strategy that can complete the task safely.",
      "criteria": {
        "direct": "The current agent should implement it directly.",
        "sequential": "Delegate one bounded implementation task.",
        "parallel": "Use multiple independent workers.",
        "uncertain": "The evidence is insufficient to choose."
      }
    },
    "independent_review_required": {
      "type": "noul",
      "instructions": "Does this task require independent review before completion?"
    },
    "complexity": {
      "type": "score",
      "instructions": "Rate implementation complexity.",
      "criteria": ["trivial", "simple", "moderate", "complex"]
    }
  }
}
```

Success response shape:

```json
{
  "status": "success",
  "latencyMs": 421,
  "answers": {
    "execution_strategy": {
      "type": "choice",
      "choice": "direct",
      "probability": 0.91,
      "needsReview": false
    },
    "independent_review_required": {
      "type": "noul",
      "probability": 0.08,
      "assessment": "no",
      "needsReview": false
    },
    "complexity": {
      "type": "score",
      "score": 1.2,
      "scale": ["trivial", "simple", "moderate", "complex"],
      "nearestLevel": "simple"
    }
  }
}
```

Invalid input returns `invalid_input` with a validation message:

```json
{
  "status": "invalid_input",
  "error": "at most 8 questions per consultation"
}
```

Errors arrive in two layers. Inputs that violate the tool's published schema — a missing `state`, the wrong type, a string beyond 12,000 characters — are rejected by the MCP protocol layer itself, surfacing as a standard MCP input-validation error before the tool runs. Inputs that pass the schema but violate decision policy — an empty question batch, too many questions, a one-option `choice` — reach the tool and return the `invalid_input` JSON above. Both layers arrive with the MCP error flag set; only the second is the JSON contract.

A missing configuration, timeout, HTTP failure, or off-contract service response returns:

```json
{
  "status": "unavailable",
  "instruction": "Continue using native reasoning. Do not bypass security or approval checks."
}
```

That fallback is intentional. The decision service is advisory; the agent remains responsible for completing the task with native reasoning and existing controls.

## HTTP API

The optional webhook service exposes JSON-only endpoints:

| Method and path | Body | Success response |
|---|---|---|
| `GET /health` | none | `status: ok` plus integer `uptime` seconds; lightweight health check for local automations. |
| `GET /v1/status` | none | `status: ok`, boolean `configured`, non-secret `deployment`, and service `version`. |
| `POST /v1/consult` | `{"state","questions"}` | `status: success` plus normalized `answers` and `latencyMs`; the HTTP form of the batched consultation. |
| `POST /v1/classify-event` | `{"kind","text"}` | `status: success` plus `action`, `source` (`rule`, `decision-api`, or `rule-fallback`), `reason`, and `needsJudgment`. |

Supported event `kind` values are `worker-alive`, `worker-progress`, `tests-running`, `tests-passed`, `worker-completed`, `worker-blocked`, `ci-failed`, `repeated-failure`, `security-prompt`, and `all-complete`.

Every response `action` is one of the following. Deterministic actions come from rules alone; decision actions appear only when a bounded consultation produced a confident answer for an ambiguous event.

| Action | Source | Meaning |
|---|---|---|
| `ignore` | rule | Heartbeat-class event; no work needed. |
| `update-state` | rule | Fold progress into orchestration state only. |
| `continue-workflow` | rule | A defined success path unblocked the workflow. |
| `verify-acceptance` | rule | Check completion claims against acceptance criteria; acceptance is never authorized by a probability. |
| `inspect-failure` | rule | A first failure; inspect before deciding. |
| `consult-needed` | rule or fallback | Judgment is ambiguous and no confident answer exists; the orchestrator reasons natively. |
| `human-approval` | rule | Security or permission prompt; a human decides. |
| `final-report` | rule | All workers complete; produce the final report. |
| `retry` | decision-api | Confident judgment: retry the same approach once. |
| `change-strategy` | decision-api | Confident judgment: abandon the failing approach. |
| `escalate-human` | decision-api | Confident judgment: pause automation and escalate. |
| `wait` | decision-api | Confident judgment: wait for an external condition. |

All `POST` endpoints require `Content-Type: application/json`. Because browsers cannot send that media type cross-origin without a CORS preflight this server never grants, the requirement blocks drive-by requests from web pages; other media types receive `415` with `status: unsupported_media_type`.

When `DECISION_HTTP_TOKEN` is set, endpoints under `/v1/*` require:

```text
Authorization: Bearer <DECISION_HTTP_TOKEN>
```

`/health` is outside `/v1/*` and remains unauthenticated; it exposes only service liveness and uptime.

Webhook request bodies are capped at 64 KiB. Error responses are JSON: malformed JSON returns `invalid_json`, contract violations return `invalid_input`, non-JSON media types return `unsupported_media_type`, missing or wrong bearer credentials return `unauthorized`, oversized bodies return `payload_too_large`, and decision-service failures return `unavailable` with the native-reasoning instruction.

`classify-event` does not call the decision model when a deterministic rule can answer. It never uses the decision API as the authority for security or permission prompts; those events remain subject to the existing human approval and security controls.

Example consult call:

```bash
curl --fail-with-body \
  "http://127.0.0.1:8642/v1/consult" \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $DECISION_HTTP_TOKEN" \
  -d '{
    "state": "A worker is blocked after the same test failure twice.",
    "questions": {
      "escalate": {
        "type": "noul",
        "instructions": "Should the coordinator escalate instead of retrying unchanged?"
      }
    }
  }'
```

Omit the `Authorization` header only when `DECISION_HTTP_TOKEN` is not configured.

## Docker

Docker is a convenience, not a requirement.

A prebuilt multi-arch image (`linux/amd64` and `linux/arm64`) is published to the GitHub Container Registry on every release:

```bash
docker pull ghcr.io/thomasheinthura/orca-decision-api:latest
```

Versioned tags (`0.1.0`, `0.1`) pin a release; `latest` tracks the most recent one.

Run the webhook service after creating `.env`; the compose file requires it through `env_file`:

```bash
docker compose pull
docker compose up -d
```

Compose reuses the pulled image without rebuilding. Contributors working from source build instead with `docker compose up --build` or:

```bash
docker build -t ghcr.io/thomasheinthura/orca-decision-api .
```

Run the MCP server with stdio passthrough:

```bash
docker run -i --rm --env-file .env ghcr.io/thomasheinthura/orca-decision-api
```

The compose service is named `webhook` and publishes the HTTP service on `127.0.0.1:8642` by default. Inside the container it binds to `0.0.0.0` so Docker port publishing can reach it; the host-side published address remains loopback-only.

## Development

Install dependencies with `npm install`. Run the unit and integration test suite with:

```bash
npm test
```

The smoke test checks a running webhook service. Start the service in one terminal:

```bash
node src/webhook-server.js
```

Then run the smoke test in a second terminal:

```bash
npm run smoke
```

A missing or unreachable Foundry deployment is a successful graceful-degradation result for this smoke test; an unreachable local webhook is a failure. Set `SMOKE_BASE_URL` when the webhook is not listening at the default `http://127.0.0.1:8642`.

## Cost

Microsoft Decision 1.1 is consumption-based. The verified planning figures are approximately `$0.042` per million input tokens for Global Standard and approximately `$0.05` per million input tokens for APAC or EU deployment types; generated output tokens have no additional charge. Typical orchestration use should cost cents per month, but actual cost depends on prompt size and consultation frequency.

Set an Azure budget alert — `$5` per month is a reasonable initial alert — and measure real `usage` rather than assuming savings. A budget alert is not a hard spending limit. Pricing can change; check the current Microsoft pricing before relying on these numbers.

## Security notes

- Never send credentials, secrets, production records, customer-restricted data, or unauthorized proprietary material in `state`.
- Logs must be limited to operational metadata such as event type, counts, latency, token usage, and error category — never raw prompts, decision states, answers, API keys, or bearer tokens.
- Decision probabilities are advisory, not evidence or proof.
- Low-confidence results are flagged `needsReview` and should not be auto-accepted for consequential actions.
- The decision service must never bypass human approval, permission prompts, security review, tests, or acceptance criteria.
- Security-prompt events are always decided through the existing human-controlled policy path.

See [SECURITY.md](SECURITY.md) for reporting and deployment hardening.

## Roadmap

The initial phase is a verified Foundry deployment, the MCP server, Orca registration, the shared skill, decision-enriched worker specifications, event optimization, and baseline benchmarking. Optional prompt hooks and context-compression experiments come later only if measurements justify them.

See [docs/ROADMAP.md](docs/ROADMAP.md) for phases and acceptance targets, and [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for design boundaries and the threat model.

## Contributing

Bug reports and pull requests are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) before opening a change. Participation is governed by the [Contributor Covenant](CODE_OF_CONDUCT.md).

## License

Copyright 2026 Thomas Hein Thura.

Licensed under the Apache License, Version 2.0. See [LICENSE](LICENSE).
