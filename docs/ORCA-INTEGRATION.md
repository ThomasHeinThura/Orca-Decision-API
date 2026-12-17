# Orca integration guide

This guide registers `orca-decision-api` with Orca Desktop and Orca CLI. It was written against the documented Orca 1.4.x MCP behavior: centralized MCP registration, per-host server lists, per-agent enable switches, and per-workspace scoping.

Orca versions change. If your installed Orca differs, verify the current UI labels with Orca's documentation before assuming that an old screenshot or path still applies.

## 1. Understand the integration boundary

The integration is intentionally simple:

- Orca starts the MCP server as a local stdio child process.
- Compatible agents can call one tool: `consult(state, questions)`.
- The shared `decision-intelligence` skill teaches agents when to use that tool.
- Existing Orca orchestration, agent authentication, permission prompts, and human approval remain unchanged.

The MCP server does not intercept every chat message or inference request. It is available when an agent chooses — or is instructed by skill guidance — to consult it.

## 2. Install the server locally

```bash
git clone https://github.com/ThomasHeinThura/Orca-Decision-API.git
cd Orca-Decision-API
npm install
```

Find the absolute Node executable:

```bash
command -v node
```

Find the absolute repository path:

```bash
pwd
```

You need both values for the Orca configuration. Use the real absolute paths; do not use `~`, shell variables, or a relative path in the pasted MCP configuration.

## 3. Prepare Microsoft Foundry configuration

You need:

- a Microsoft Foundry resource;
- a Microsoft Decision 1.1 deployment; and
- either an API key or a Microsoft Entra access token.

The deployment name is the value sent as `model`. It is not automatically the underlying model name. If you named the deployment `orca-decision`, set `DEPLOYMENT_NAME` to `orca-decision`. If the deployment is named `Decision-1.1`, the default already matches.

| Variable | Required | Example |
|---|---|---|
| `AZURE_ENDPOINT` | Yes | `https://<your-resource>.services.ai.azure.com` |
| `AZURE_API_KEY` | Yes, unless using Entra | `<foundry-api-key>` |
| `AZURE_ENTRA_TOKEN` | Yes, unless using API key | `<entra-access-token>` |
| `DEPLOYMENT_NAME` | No, unless different from `Decision-1.1` | `orca-decision` |

`AZURE_ENDPOINT` is the resource endpoint only. Do not append `/providers/microsoft/v1/systemone`; the client adds that path.

Enter secrets in Orca's private environment settings or another private secret store. Never commit them to the repository, paste them into shared configuration, or include them in a decision `state`.

## 4. Register the MCP server in Orca Desktop

Open:

```text
Orca Desktop → Settings → MCP servers → Add server → Custom server
```

Paste this JSON block, replacing the two absolute paths:

```json
{
  "mcpServers": {
    "orca-decision-api": {
      "command": "/ABSOLUTE/PATH/TO/node",
      "args": [
        "/ABSOLUTE/PATH/TO/Orca-Decision-API/src/server.js"
      ]
    }
  }
}
```

`orca-decision-api` is the registration key used throughout this guide and in `examples/`. The key is the local Orca server identifier; if you choose a different key, use it consistently for enablement and verification. The tool name exposed by the server remains `consult`, and the shared agent skill keeps its separate name `decision-intelligence`.

Example only — do not copy these paths unless they match your machine:

```json
{
  "mcpServers": {
    "orca-decision-api": {
      "command": "/opt/homebrew/bin/node",
      "args": [
        "/Users/example/Orca-Decision-API/src/server.js"
      ]
    }
  }
}
```

The server automatically loads the `.env` file sitting next to its `package.json` (resolved from the module location, never the working directory), so if you already created `.env` while preparing the configuration, registration is complete — nothing else to paste. Variables you set in Orca's private environment always win over the file, which makes the UI the right place for machine-specific overrides.

If you prefer not to use a `.env` file, configure the private environment values in Orca instead:

```text
AZURE_ENDPOINT=https://<your-resource>.services.ai.azure.com
AZURE_API_KEY=<your-foundry-api-key>
DEPLOYMENT_NAME=<your-deployment-name>
```

Use `AZURE_ENTRA_TOKEN` instead of `AZURE_API_KEY` when using Entra authentication. Entra tokens can expire; refresh or replace them using your organization's normal identity flow.

## 5. Enable agents selectively

Orca maintains MCP server registration per host, with per-agent enable switches and per-workspace scoping. Registration alone does not mean every agent in every workspace should use the server.

Recommended initial enablement:

| Agent or profile | Enable `orca-decision-api`? | Reason |
|---|---|---|
| Antigravity / Gemini Native Chat | Yes | Primary orchestrator; benefits from routing, complexity, delegation, review, and escalation judgments. |
| Codex Work | Yes | Complex engineering, review, and technical decision support. |
| Codex Personal | Yes | Independent engineering tasks where the same bounded judgments are useful. |
| Devin workers | Initially no | Workers usually receive pre-scoped tasks and can inherit decisions through `decision_context`. |
| Claude Code | Initially no | Enable only for workflows where it makes routing or review judgments rather than receiving scoped work. |
| Other agents | Initially no | Add only when there is a measured use case. |

This is a starting policy, not a permanent rule. Reassess after benchmarking.

### Terminal agents read their own MCP configuration

Orca's server list reaches agents it launches through its native integration. Terminal-mode agents may read only their own MCP configuration file, which Orca does not write. Devin is the common case: register the server in `~/.config/devin/mcp_config.json` as well, merging alongside any existing entries:

```json
"orca-decision-api": {
  "command": "/ABSOLUTE/PATH/TO/node",
  "args": ["/ABSOLUTE/PATH/TO/Orca-Decision-API/src/server.js"]
}
```

Verify with `devin mcp list`. Because the server auto-loads its `.env`, no secret values need copying into agent configuration files. The same pattern applies to other terminal harnesses with their own MCP files; for the Antigravity terminal (`agy`), Orca offers to sync servers into its file the first time a server is enabled for it.

## 6. Scope workspaces deliberately

Use Orca's per-workspace scoping so the server is enabled only where it is appropriate.

Recommended practice:

- enable it in engineering workspaces where agents make delegation and review decisions;
- enable it in proposal or presentation workspaces only when those workflows use bounded routing or quality judgments;
- do not enable it broadly in customer-restricted repositories until data-handling authorization is clear; and
- keep it disabled for workspaces where agents merely execute narrow instructions.

MCP configuration and enablement changes apply to new sessions. A chat may pick up some tool changes on a later turn, but do not rely on an already running session or worker reloading configuration. Start a new session when verifying the installation.

## 7. Verify registration

From a terminal, run:

```bash
orca mcp list --json
```

Confirm that the output includes `orca-decision-api` and that the command and argument paths are the intended absolute paths.

Then start a new Orca chat and inspect MCP availability with:

```text
/mcp
```

Test with a prompt such as:

```text
Use the consult tool from the orca-decision-api MCP server to classify whether fixing a multi-tenant authorization issue requires independent security review. Ask one choice question for complexity and one noul question for review requirement, then explain that the result is advisory.
```

Expected behavior:

1. The agent calls the `consult` tool rather than answering entirely from memory.
2. The consultation uses a short sanitized state.
3. The answer contains structured `choice` and `noul` results.
4. Low-confidence output is treated as `needsReview`, not proof.
5. The agent still preserves security-review and human-approval requirements.

A numeric probability is not evidence that review can be skipped.

## 8. Install the shared skill

The MCP server provides capability; the skill provides judgment about when to use it. Install both.

### Option A: use the skills installer

From the repository root:

```bash
cd /ABSOLUTE/PATH/TO/Orca-Decision-API
npx skills add . --skill decision-intelligence --global
```

If the installer prompts for target agents, select Antigravity and Codex for the recommended initial configuration. The exact prompt depends on the installed skills tooling.

### Option B: copy the skill manually

Copy:

```text
skills/decision-intelligence/SKILL.md
```

into the documented skill directory for each agent you want to enable. Skill locations are agent-specific, so use the current documentation for the installed agent rather than copying an outdated path from another machine.

### Add activation guidance

For reliable activation, add this short instruction to each agent's supported global instructions or the applicable Orca instruction configuration:

```text
Use the decision-intelligence skill for uncertain routing, delegation, escalation, and review decisions. Execute obvious tasks directly and preserve full deliverable quality.
```

Verify that the skill is discovered and actually invoked. Installation alone does not prove activation.

## 9. Enrich worker specifications with decisions

A coordinator can consult Microsoft Decision once and pass the resulting judgments to workers in the existing task specification. This avoids giving every worker direct access to the decision service and avoids repeated consultation on unchanged evidence.

Use a compact YAML block at the start of the worker specification:

```yaml
decision_context:
  task_type: implementation
  complexity: complex
  execution_strategy: parallel
  selected_agent: devin
  scope: permission_module
  independent_review: required
  completion:
    - acceptance_criteria_satisfied
    - regression_tests_passed
    - security_review_completed
  constraints:
    - reuse_existing_architecture
    - avoid_unrelated_changes
    - preserve_security_controls
```

The original task specification follows this block.

Keep the context short:

- include the selected route, complexity, review expectation, scope, and completion constraints;
- do not include raw probabilities unless they are needed for review;
- do not paste the full parent conversation;
- do not repeatedly consult when the evidence has not changed; and
- do not use the block to weaken security controls or acceptance criteria.

The worker should treat the block as coordination context, not as proof that verification can be skipped. A reusable template with a filled example is available at [examples/worker-spec-template.md](../examples/worker-spec-template.md).

## 10. Docker alternative registration

Docker is optional. Use it only when you want the MCP server packaged as a container.

A prebuilt multi-arch image is published to the GitHub Container Registry for every release. Pull it:

```bash
docker pull ghcr.io/thomasheinthura/orca-decision-api:latest
```

Contributors modifying the source build locally instead:

```bash
cd /ABSOLUTE/PATH/TO/Orca-Decision-API
docker build -t ghcr.io/thomasheinthura/orca-decision-api .
```

Copy `.env.example` to `.env` and replace the placeholder values with the Foundry configuration. `.env` is excluded by `.gitignore`.

Find the absolute Docker executable:

```bash
command -v docker
```

Register this MCP configuration in Orca, replacing the paths:

```json
{
  "mcpServers": {
    "orca-decision-api": {
      "command": "/ABSOLUTE/PATH/TO/docker",
      "args": [
        "run",
        "-i",
        "--rm",
        "--env-file",
        "/ABSOLUTE/PATH/TO/Orca-Decision-API/.env",
        "ghcr.io/thomasheinthura/orca-decision-api"
      ]
    }
  }
}
```

Keep `-i`; the MCP server uses stdio. Do not run this registration in detached mode. Start a new Orca session after changing the registration.

## 11. Use the webhook service from automations

The webhook service is optional. It is useful when a local automation is not an MCP client but needs the same validation, consultation, or deterministic-first event classification.

Start it directly:

```bash
cd /ABSOLUTE/PATH/TO/Orca-Decision-API
node src/webhook-server.js
```

Or use compose:

```bash
docker compose up
```

The compose service is named `webhook` and publishes on `127.0.0.1:8642` by default. Inside the container it binds to `0.0.0.0` so Docker port publishing can reach it; the host-side published address remains loopback-only.

### Health precheck

Before using the service from an automation, check health:

```bash
curl -fsS "http://127.0.0.1:8642/health"
```

A shell precheck can fall back without stopping the parent workflow:

```bash
if curl -fsS "http://127.0.0.1:8642/health" >/dev/null; then
  echo "decision webhook is reachable"
else
  echo "decision webhook unavailable; continue with native policy" >&2
fi
```

### Classify an event

`POST /v1/classify-event` accepts `kind` and `text`. Supported `kind` values are:

```text
worker-alive
worker-progress
tests-running
tests-passed
worker-completed
worker-blocked
ci-failed
repeated-failure
security-prompt
all-complete
```

The possible `action` values are the deterministic `ignore`, `update-state`, `continue-workflow`, `verify-acceptance`, `inspect-failure`, `consult-needed`, `human-approval`, and `final-report`, plus the decision actions `retry`, `change-strategy`, `escalate-human`, and `wait`, which appear only when a confident consultation answered an ambiguous event. Acceptance of worker completion is always the deterministic `verify-acceptance` path; no probability can emit an acceptance. See the action table in the README for meanings.

A successful response contains the selected `action`, whether it came from `rule`, `decision-api`, or `rule-fallback`, a short machine-generated reason, and whether the deterministic rule judged the event ambiguous:

```json
{
  "status": "success",
  "action": "change-strategy",
  "source": "decision-api",
  "reason": "confident decision-api answer for worker-blocked",
  "needsJudgment": true
}
```

Example request:

```bash
curl --fail-with-body \
  "http://127.0.0.1:8642/v1/classify-event" \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $DECISION_HTTP_TOKEN" \
  -d '{
    "kind": "worker-blocked",
    "text": "Worker is blocked after the same test failure twice."
  }'
```

Omit the `Authorization` header if `DECISION_HTTP_TOKEN` is not configured. If it is configured, all `/v1/*` calls must use the same bearer token.

The endpoint applies deterministic rules first. It consults Microsoft Decision only when the event requires meaningful judgment. Do not use it to automate security or permission prompts; those remain human-decided through existing controls.

### Consult over HTTP

`POST /v1/consult` accepts the same logical payload as the MCP tool:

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

## 12. Operating rules for agents

The shared skill contains the authoritative behavioral guidance. The short version is:

- execute obvious tasks directly;
- use deterministic rules and tests before decision consultation;
- consult only when a bounded judgment is genuinely uncertain;
- batch independent questions in one call, up to the configured limit;
- send the minimum authorized context;
- never send credentials, secrets, customer-restricted data, or full transcripts unnecessarily;
- treat probabilities as advisory;
- treat `needsReview` as uncertainty;
- do not repeatedly consult on unchanged evidence;
- continue with native reasoning when the service is unavailable; and
- never bypass human approval, permission prompts, tests, review, or acceptance criteria.

## 13. Troubleshooting

| Symptom | Likely cause | What to check |
|---|---|---|
| Server does not appear in `orca mcp list --json` | Registration was saved on a different host, JSON is invalid, the Node or server path is wrong, or the server was not added through centralized MCP settings. | Reopen **Settings → MCP servers**, confirm the host, paste valid JSON, verify both absolute paths, and save the custom server. |
| Server appears but `/mcp` does not show `consult` | Agent enable switch or workspace scope is off, or the session started before the change. | Enable the server for the agent and workspace, then start a new session. |
| Existing session does not see newly added tools | MCP changes apply to new sessions; existing chats may only notice changes on a later turn and running workers do not reload configuration. | Start a new chat or worker session. Do not debug registration in an old long-running session. |
| Orca reports or implies that sign-in is needed | The underlying agent profile is not signed in, or the selected Orca account profile is unavailable. | Sign in to the agent through Orca's normal account flow. The MCP server does not replace agent subscription authentication. |
| Entra-backed decision calls ask for sign-in or become unauthorized | `AZURE_ENTRA_TOKEN` is expired or absent; the MCP server does not perform an interactive identity flow. | Acquire a fresh token through your organization's normal flow and update the private environment value, or use a valid API key where policy permits. |
| Foundry returns HTTP 401 | API key is incorrect or expired, Entra token is expired, or the credential does not match the Foundry resource. | Check which credential type is configured, refresh or rotate it, and update Orca's private environment value. Do not print the secret in chat or logs. |
| Decision calls return `unavailable` | Missing environment, network failure, timeout, wrong endpoint, non-2xx response, or off-contract response. | Check `AZURE_ENDPOINT`, one credential, deployment availability, and network access. Continue with native reasoning until fixed. |
| Foundry accepts authentication but cannot find the model | `DEPLOYMENT_NAME` does not match the Foundry deployment name. | Set `DEPLOYMENT_NAME` to the deployment name exactly as shown in Foundry. |
| Tool returns `invalid_input` | Question batch violates decision policy (empty batch, too many questions, wrong `choice` option count). | Check maximum 8 questions by default and the `choice` option count. A plain-text MCP input-validation error instead means the call shape itself violated the tool schema — fix types, lengths, missing `instructions`, and the `score` criteria array first. |
| Docker registration exits or never exposes tools | Stdio was not kept open or paths are wrong. | Keep `-i` in the Docker args, use absolute paths, confirm `.env` exists, and test `docker run -i --rm --env-file .env orca-decision-api` locally. |
| Webhook `/v1/*` returns unauthorized | `DECISION_HTTP_TOKEN` is configured but missing or wrong in the request. | Send `Authorization: Bearer <token>` exactly. If the token is intentionally unset, omit the header. |
| Health check succeeds but consult fails | The webhook process is running, but Foundry configuration or network access is broken. | Check the webhook environment and deployment name; health does not prove that a decision call succeeded. |
| Every answer seems uncertain | Thresholds are too strict for your wording or the questions are ambiguous. | Calibrate `DECISION_CONFIDENCE_THRESHOLD` and `DECISION_NOUL_NEGATIVE_THRESHOLD` against labeled examples; improve criteria wording. |

## 14. Rollback

Rollback is intentionally simple:

1. Disable `orca-decision-api` for the relevant agents or workspaces in Orca.
2. Remove the custom MCP server from Orca settings if required.
3. Stop the webhook service or compose service if it is running.
4. Keep or remove the local clone; no database or external state needs migration.

Existing agents continue with their native reasoning because the integration is advisory rather than a required execution path.
