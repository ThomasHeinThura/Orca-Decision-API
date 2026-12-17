# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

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

[Unreleased]: https://github.com/ThomasHeinThura/Orca-Decision-API/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/ThomasHeinThura/Orca-Decision-API/releases/tag/v0.1.0
