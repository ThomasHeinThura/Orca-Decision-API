# Architecture

## Overview

`orca-decision-api` adds a small decision sidecar to an existing Orca environment. It does not replace the coding agents, their harnesses, Orca's orchestration, subscription authentication, or human approval boundaries.

The sidecar answers bounded questions such as:

- Is this task simple, moderate, or complex?
- Is delegation likely to add enough value?
- Which available agent is the best fit?
- Is independent review justified?
- Should a blocked worker retry, change strategy, or escalate?

Microsoft Decision 1.1 returns structured probabilities, choices, and scores. The calling agent remains responsible for reasoning, implementation, verification, and final output.

## Components

| Component | File or process | Responsibility |
|---|---|---|
| MCP stdio server | `src/server.js`, binary `orca-decision-mcp` | Exposes one `consult(state, questions)` tool to compatible agents. |
| Decision client | `src/decision-client.js` | Builds the Foundry request, applies credentials and timeout, validates response shape, and normalizes answers. |
| Validation contracts | `src/validate.js` | Defines `choice`, `noul`, and `score` input schemas plus answer normalization. |
| Configuration and logging | `src/config.js` | Loads environment variables, applies defaults, and writes structured operational logs to stderr. |
| Webhook service | `src/webhook-server.js`, binary `orca-decision-webhook` | Optional local HTTP interface for status, consultation, and deterministic-first event classification. |
| Shared skill | `skills/decision-intelligence/SKILL.md` | Teaches agents when consultation is useful, what context to send, and how to handle uncertainty. |

Only the MCP server and shared skill are required for the minimum integration. The webhook service is optional and intended for automations that are not themselves MCP clients.

## Runtime topology

```text
                         +--------------------------------------+
                         | Microsoft Foundry                    |
                         | Microsoft Decision 1.1 deployment    |
                         +-------------------+------------------+
                                             ^
                                             | HTTPS
                                             | POST /providers/microsoft/v1/systemone
+------------------+       MCP stdio         |                    |
| Orca Desktop/CLI | ----------------+       |                    |
| agents           |                 |       |                    |
+------------------+                 v       |                    |
                         +-------------------+------------------+
                         | orca-decision-mcp                    |
                         | validation, limits, normalization,   |
                         | unavailable fallback                 |
                         +--------------------------------------+

+------------------+       HTTP loopback
| local automation | ----------------+
+------------------+                 |
                                     v
                         +-------------------+------------------+
                         | orca-decision-webhook                |
                         | deterministic event rules first;     |
                         | decision consult only when needed    |
                         +--------------------------------------+
```

The MCP server is a child process using stdio. Standard output is reserved for MCP protocol traffic. Operational logs are JSON lines on stderr and are restricted to metadata by call-site convention.

The webhook service binds to `127.0.0.1:8642` by default. It is a convenience for scripts and orchestration helpers, not a required network hop for agents using MCP.

## Decision consultation data flow

```text
agent
  | 1. consult(state, questions)
  v
MCP input schema
  | 2. enforce outer tool contract
  v
decision client
  | 3. validate state and questions, enforce byte cap,
  |    then check configuration
  v
Microsoft Foundry
  | 4. evaluate typed questions against the same state
  v
response parser
  | 5. require answers for every question, correct type,
  |    valid option, valid probability or in-range score
  v
normalized result
  | 6. success answers plus latency, or invalid_input/unavailable
  v
agent native workflow
```

Detailed behavior:

1. An agent calls `consult` with a short state and up to `DECISION_MAX_QUESTIONS` questions (default 8).
2. The MCP schema requires a non-empty state of at most 12,000 characters and a questions object whose names are 1-80 characters.
3. Each question is validated before any configuration check, so malformed input is reported as invalid input even on an unconfigured instance rather than being misclassified as an availability failure:
   - `choice`: criteria object with 2-10 options by default;
   - `noul`: yes/no instructions with optional true/false criteria;
   - `score`: 2-10 level descriptions ordered low to high.
4. The client serializes `model`, `state`, and the zod-stripped questions. The serialized body is limited by `DECISION_MAX_STATE_BYTES` (default 32,000 bytes).
5. Only then does the client check that `AZURE_ENDPOINT` and one credential are present. Missing configuration is an availability failure, not an input error.
6. The client sends one request to `{AZURE_ENDPOINT}/providers/microsoft/v1/systemone` with either the `api-key` header or an Entra `Authorization: Bearer` header.
7. The request is aborted after `DECISION_TIMEOUT_MS` (default 5,000 ms). There is no automatic retry in the initial design.
8. The response parser requires an `answers` object containing every requested question name, with the same question type and in-range output.
9. Answers are normalized:
   - `choice`: selected option, probability, and `needsReview` when below `DECISION_CONFIDENCE_THRESHOLD` (default 0.85);
   - `noul`: probability, `yes`/`no`/`uncertain` assessment, and `needsReview` when the probability is between the negative and positive thresholds;
   - `score`: probability-weighted level index, original scale, and nearest level.
10. Success returns `{"status":"success","answers","latencyMs"}` through the MCP text payload.

Questions in a batch do not see one another's answers. This is important by design: batch independent judgments, but use a separate consultation when a second judgment genuinely depends on the first result.

## Error and fallback flow

The service distinguishes caller input problems from service availability problems.

| Condition | Agent-facing status | Intended agent behavior |
|---|---|---|
| Input violating the tool's MCP schema (wrong types, oversized state) | MCP protocol input-validation error, plain text | Fix the call shape; the tool never ran. |
| Input passing the schema but violating decision policy (empty batch, too many questions, one-option choice) | `invalid_input` | Fix the call or continue without decision assistance. |
| Missing endpoint or credential | `unavailable` | Continue with native reasoning. |
| Timeout, network failure, or non-2xx Foundry response | `unavailable` | Continue with native reasoning. |
| Response is not valid JSON or does not match the requested schema | `unavailable` | Continue with native reasoning. |
| Low-confidence answer | `success` with `needsReview: true` | Treat as uncertain; do not auto-accept consequential action. |

`unavailable` includes the instruction:

```text
Continue using native reasoning. Do not bypass security or approval checks.
```

This is fail-open for advisory optimization only. It does not open or weaken security controls. If the optimization service is absent, the agent simply operates as it did before the integration.

## Event classification data flow

The optional `POST /v1/classify-event` endpoint accepts:

```json
{
  "kind": "worker-completed",
  "text": "Tests passed; implementation is complete"
}
```

The intended processing order is:

```text
event
  |
  v
deterministic rules
  |-- routine progress/alive/status update --> local classification, no model call
  |-- defined success path -----------------> local classification, no model call
  |-- security or permission prompt ---------> existing human-controlled policy
  |-- ambiguous blocker/failure/escalation --> optional decision consultation
  v
automation or coordinator action
```

Examples of deterministic handling include worker-alive messages, percentage progress updates, tests still running, and defined completion paths. Decision consultation is reserved for ambiguous judgment calls such as repeated failure classification, blocker severity, or whether escalation is beneficial.

The decision API is never the sole authority for security or permission prompts. Those events must follow the existing human approval and security-control path.

The project does not implement a scheduler, polling loop, heartbeat supervisor, or replacement event bus. Orca's native worker lifecycle and progress mechanisms remain authoritative.

## Design principles

### 1. Deterministic before decision model

If a rule, test, exit code, or state machine can answer a question correctly, use it. Do not spend model calls on routine worker-alive events, fixed workflow transitions, or explicit user decisions.

### 2. Decision model before generative reasoning

When a bounded judgment is genuinely uncertain, prefer a small structured decision over asking a frontier model to reason through the same narrow question. This is the main quota-saving mechanism.

### 3. One generic decision interface

Use one `consult` tool with typed questions instead of separate routers or microservices for agent selection, complexity, review, escalation, and completion. Decision categories belong in question templates and skills, not in a growing service mesh.

### 4. Graceful degradation

The integration is an optimization layer. Its absence must not prevent work. Timeouts, missing configuration, service failure, and malformed responses all fall back to native reasoning.

### 5. Fail-open advisory, closed security boundaries

Fail-open applies only to decision assistance. Human approval, security prompts, permission systems, tests, review requirements, and acceptance criteria remain closed and mandatory. A probability cannot authorize an action.

### 6. Data minimization

Send the minimum authorized state needed for the judgment. Never send credentials, secrets, customer-restricted data, unnecessary personal data, or full transcripts when a short task summary is enough.

### 7. Strict contracts at trust boundaries

Validate both the request and the model response. Reject unknown question types, out-of-range probabilities, unknown selected options, impossible scores, missing answers, and type mismatches instead of guessing.

### 8. Small operational surface

Use environment configuration, stdio for agent integration, loopback HTTP for optional automation, no database, no queue, and no persistent decision store. Structured logs contain metadata, not content.

## What the project deliberately does not do

| Non-goal | Reason |
|---|---|
| Inference proxy or LiteLLM gateway | Intercepting all model traffic is invasive, difficult to combine with subscription authentication, and unnecessary for bounded decisions. |
| New coding harness | Orca, Antigravity, Codex, Devin, Claude Code, and other existing harnesses already execute work. |
| New orchestration platform | Orca owns worker lifecycle, sessions, and task execution. |
| LangChain, LangGraph, or another orchestration framework | The decision sidecar does not need a framework-managed agent graph. |
| Local LLM, vLLM, or specialized inference hardware | Local inference is outside the cost and maintenance scope of this project. |
| Database, Redis, queue, or persistent decision store | The initial integration is stateless; local configuration and metadata logs are sufficient. |
| Docker requirement | Docker is optional packaging convenience. Node.js on the host is the primary path. |
| Per-decision microservices | One generic consult contract keeps the system understandable and avoids service sprawl. |
| Automatic interception of every inference request | Orca does not expose that control boundary, and the project does not try to bypass harness internals. |
| Security approval automation | Probabilities are advisory and must never replace human approval or permission controls. |
| Context compression engine | Compression experiments are deferred until the simpler optimizations are measured. |

## Threat model summary

### Assets

- Foundry API keys and Entra tokens.
- `DECISION_HTTP_TOKEN`.
- Decision states that may summarize sensitive work.
- Integrity of routing, review, escalation, and completion judgments.
- Availability and cost of the Foundry deployment.
- Existing agent permission and approval boundaries.

### Threats and controls

| Threat | Controls | Residual risk |
|---|---|---|
| Credential disclosure through source control | `.gitignore` excludes `.env` and key files; documentation directs credentials to private environment settings. | Operators can still intentionally commit or paste secrets; rotation is required after exposure. |
| Credential or prompt disclosure through logs | Call sites pass metadata only; stdout is reserved for MCP; documentation forbids raw states and answers in logs. | The logger does not provide perfect data-loss prevention; review logging changes carefully. |
| Sensitive data sent to Foundry | Skill instructions, README warnings, state-size limits, and data-minimization design. | The service cannot reliably detect every secret or restricted field; agents and operators must enforce authorization. |
| Unauthorized webhook use | Loopback bind default and optional bearer token for `/v1/*`. | Binding to a non-loopback host without network controls can expose the service. |
| Malformed or manipulated decision response | Strict type, probability, option, score, and answer-name validation; malformed output becomes `unavailable`. | The model can still return plausible but poor judgments within valid ranges. |
| Prompt injection or misuse through state content | No shell, file, deployment, or credential-management tools are exposed; output is advisory structured data. | Agents must not treat output as executable instruction or proof. |
| Overreliance on probabilities | `needsReview` thresholds, skill guidance, human approval, tests, and acceptance criteria. | Users may ignore warnings; policy and training remain necessary. |
| Cost or denial-of-service pressure | Question caps, request byte caps, timeout, no automatic retry, and Azure budget alerts. | No cap can replace account-level controls; operators should monitor usage. |
| Supply-chain compromise | Minimal runtime dependencies and committed lockfile. | Dependencies still require normal review and update discipline. |

### Security invariant

The decision service may influence advisory routing and review decisions, but it must never become the authority that permits a security-sensitive action. Security-prompt events remain human-decided through existing controls.

## Logging and observability boundary

Operational logs may include:

- event type;
- latency;
- question count;
- token counts returned in `usage`;
- success, invalid-input, or unavailable category.

They must not include:

- raw `state`;
- question instructions or criteria text;
- answer content;
- authorization headers;
- API keys or tokens;
- customer-identifying data.

This intentionally limits observability. It is a trade-off in favor of confidentiality. Detailed prompt debugging belongs in a controlled local development session, not normal operational logs.

## Compatibility boundary

The MCP integration assumes an MCP-compatible agent or Orca's centralized MCP registration. It does not depend on undocumented internals of any one coding agent.

The optional Orca plugin hook discussed in the roadmap is a separate future integration point. It is not required for the core architecture because Orca's documented hook coverage does not intercept every Native Chat message or internal inference request.
