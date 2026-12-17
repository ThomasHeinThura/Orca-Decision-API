# Security policy

## Supported versions

`orca-decision-api` is pre-1.0 software. Only the current 0.1.x line is supported with security fixes.

| Version | Supported |
|---|---|
| 0.1.x | Yes |
| 1.x | Not released |
| < 0.1.0 | No |

## Reporting a vulnerability

Do not report security vulnerabilities in public issues, discussions, or pull requests.

Use GitHub's private vulnerability reporting:

<https://github.com/ThomasHeinThura/Orca-Decision-API/security/advisories/new>

If private reporting is unavailable, use the maintainer contact listed on the maintainer's GitHub profile rather than posting details publicly.

Include enough information to reproduce the issue:

- affected version or commit;
- deployment mode (MCP, webhook, Docker, or another packaging);
- attacker or user model;
- reproduction steps;
- impact; and
- relevant redacted logs or configuration keys.

Do not include real API keys, bearer tokens, customer data, production prompts, or secrets in the report. Redact credential values before attaching logs.

## Security scope

This project sits between local coding agents and Microsoft Foundry. Reports are in scope when this repository's implementation:

- exposes `AZURE_API_KEY`, `AZURE_ENTRA_TOKEN`, `DECISION_HTTP_TOKEN`, or another credential;
- logs raw prompts, decision states, answers, or secrets;
- permits unauthenticated access to `/v1/*` when `DECISION_HTTP_TOKEN` is configured;
- mishandles validation in a way that creates a practical security impact;
- bypasses or weakens existing agent permission prompts, human approval, or security controls;
- exposes the webhook service beyond the configured bind address because of a defect;
- corrupts or misrepresents decision output in a way that evades `needsReview` handling; or
- introduces a dependency or supply-chain issue affecting this project.

The following are generally outside this repository's control and should be reported to the relevant vendor unless this project adds a separate vulnerability around them:

- vulnerabilities in Microsoft Foundry, Azure, Orca, Node.js, Docker, or an agent harness;
- model behavior or incorrect probabilities that do not bypass an implemented control;
- social-engineering content included in user-supplied prompts; and
- credential exposure caused by committing secrets or sending restricted data against the documented warnings.

An incorrect or low-quality decision is not automatically a security vulnerability. The design treats decision output as advisory and requires agents and operators to preserve tests, review, human approval, and permission boundaries.

## Credential-handling design

- Configuration is read from environment variables.
- `AZURE_API_KEY` and `AZURE_ENTRA_TOKEN` are alternative Foundry credentials; only one is required.
- `DECISION_HTTP_TOKEN` is optional bearer authentication for the local HTTP `/v1/*` endpoints.
- Secrets must never be committed, written to logs, returned from status endpoints, or included in decision `state`.
- Enter credentials in Orca's private environment settings, a local `.env` file excluded from Git, or another secret store controlled by the operator.
- Prefer Entra ID where your organization requires centralized identity policy; use an API key only with appropriate access control and rotation.

## Data-minimization design

Decision consultation requires only enough context to make the bounded judgment. Do not send:

- passwords, private keys, session tokens, API keys, or connection strings;
- customer financial, production, or restricted records;
- confidential source code or proprietary documents without authorization;
- full conversation transcripts when a short task summary is sufficient; or
- personal data that is unnecessary for the decision.

The service is designed to log operational metadata such as event type, latency, question count, and token usage. It must not log raw prompts, decision states, answer content, or credentials.

Decision probabilities are not proof. Low-confidence or uncertain output is marked `needsReview`; it must not be treated as authorization.

## Deployer hardening checklist

Before using the project beyond local experimentation:

- [ ] Use Node.js 22 or a currently supported newer LTS release.
- [ ] Keep npm dependencies updated and review `package-lock.json` changes.
- [ ] Use a dedicated Foundry deployment with the minimum required access.
- [ ] Prefer Entra ID when required by organizational policy; otherwise protect and rotate API keys.
- [ ] Store credentials only in private environment configuration or a managed secret store.
- [ ] Confirm `.env`, keys, logs, and local runtime state are excluded from source control.
- [ ] Keep `DECISION_HTTP_HOST` at `127.0.0.1` for direct host deployment unless you understand and control the network boundary. The compose file uses `0.0.0.0` inside the container only so the loopback-only host port binding can reach it.
- [ ] Set `DECISION_HTTP_TOKEN` whenever the webhook service can be reached by untrusted local processes or other hosts.
- [ ] Use HTTPS endpoints for Foundry and never send credentials over plaintext HTTP.
- [ ] Configure an Azure budget alert, initially `$5` per month or an organization-approved value; remember that an alert is not a hard spending limit.
- [ ] Restrict decision states to the minimum authorized context.
- [ ] Do not use the decision service as the authority for security prompts, permission approvals, or access-control decisions.
- [ ] Treat `needsReview`, timeout, unavailable-service, and malformed-response cases as uncertainty, not approval.
- [ ] Preserve tests, independent review, human approval, and existing agent security controls.
- [ ] Review logs before sharing them and remove environment-specific identifiers where necessary.

## Disclosure

Please give the maintainer a reasonable opportunity to investigate and release a fix before public disclosure. The project does not currently operate a paid bug bounty or guarantee a formal response SLA.
