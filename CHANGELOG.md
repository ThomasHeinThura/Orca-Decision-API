# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.1.1] - 2026-12-21

### Added

- Explicit MCP `ToolAnnotations` (`readOnlyHint: true`, `destructiveHint: false`, `idempotentHint: true`, `openWorldHint: false`) on the `consult` tool, with protocol-level test assertions over `tools/list`.
- Automated multi-arch (`linux/amd64`, `linux/arm64`) GitHub Container Registry publishing workflow for `ghcr.io/thomasheinthura/orca-decision-api`.
- Terminal-agent MCP registration and pull-based Docker usage documentation.

### Changed

- Switched the Docker image to a two-stage Alpine 3.24 to distroless `scratch` build with esbuild-bundled entrypoints (under 100 MB, without shell, package manager, or `node_modules`).

### Security

- Hardened `docker-compose.yml` with `read_only`, `cap_drop: ALL`, `no-new-privileges`, and an exec-form Node healthcheck.
- Added CI verification for Docker image size (<100 MB), minimal surface, and hardened MCP stdio/webhook container execution.

## [0.1.0] - 2026-12-17

### Added

- Initial Microsoft Decision 1.1 client for the Foundry System One endpoint, with API-key and Microsoft Entra bearer authentication.
- MCP stdio server exposing one batched `consult(state, questions)` tool for `choice`, `noul`, and `score` questions.
- Input validation for state, question shape, option counts, question count, and serialized request size.
- Answer normalization with confidence thresholds, `needsReview` markers, `noul` assessments, and score scales.
- Graceful degradation contract: invalid input returns `invalid_input`; missing configuration, timeout, service failure, or off-contract output returns `unavailable` with instructions to continue using native reasoning.
- Optional webhook/HTTP companion service with `GET /health`, `GET /v1/status`, `POST /v1/consult`, and `POST /v1/classify-event`.
- Deterministic-first event classification for orchestration events, with decision consultation only for meaningful judgment calls and never as the authority for security prompts.
- Optional bearer authentication for `/v1/*` HTTP endpoints through `DECISION_HTTP_TOKEN`.
- Environment-based configuration for Foundry credentials, deployment name, timeouts, question limits, confidence thresholds, HTTP binding, and log level, with a redacted `.env.example` template.
- Shared `decision-intelligence` agent skill covering selective consultation, delegation discipline, data minimization, uncertainty handling, and completion verification.
- Orca Desktop and Orca CLI integration documentation, including centralized MCP registration, per-agent enablement, workspace scoping, verification, and troubleshooting.
- Decision-enriched worker specification format using a compact `decision_context` block.
- Benchmark methodology with baseline, skill-only, decision-enabled, hooks, and compression groups; 50 planned workloads; acceptance targets; and labeled routing cases.
- Docker and docker compose usage for the MCP server and optional webhook service.
- Test and smoke-test commands.
- Initial architecture, security, roadmap, contribution, and licensing documentation.

### Added

- Automatic `.env` loading at server startup, resolved from the module location rather than the working directory, with injected environment variables taking precedence — MCP registration in Orca is a single paste, and secrets stay out of the host's server configuration.

### Security

- Foundry endpoints must use `https://`; insecure endpoints are refused before any credential is sent, and HTTP redirects are never followed so credentials cannot leak to a redirect target.
- Webhook `POST` endpoints require `Content-Type: application/json`, blocking cross-origin browser simple-request CSRF against the loopback service; other media types return `415 unsupported_media_type`.
- Numeric environment settings are strictly parsed and range-validated; invalid values, non-integer input, and inverted confidence/`noul` threshold pairs fall back to safe defaults instead of silently disabling `needsReview` enforcement.
- Question input is validated before credential configuration is consulted, whitespace-only credentials are treated as absent, and undeclared question fields are stripped from the forwarded request body.
- Worker completion acceptance is deterministic by design: `worker-completed` always yields `verify-acceptance`, because a probability cannot authorize accepting a self-reported completion claim.
- CI workflow runs with least-privilege `contents: read` token permissions.

[Unreleased]: https://github.com/ThomasHeinThura/Orca-Decision-API/compare/v0.1.1...HEAD
[0.1.1]: https://github.com/ThomasHeinThura/Orca-Decision-API/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/ThomasHeinThura/Orca-Decision-API/releases/tag/v0.1.0
