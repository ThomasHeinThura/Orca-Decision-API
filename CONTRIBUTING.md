# Contributing to orca-decision-api

Thanks for helping improve the project. This repository is intentionally small, so the default answer to new abstraction, services, or dependencies is "not unless there is evidence that they are needed".

## Reporting bugs

Open a GitHub issue with:

- what you expected to happen;
- what actually happened;
- the exact command or Orca setup used;
- Node.js version (`node --version`);
- operating system;
- relevant package versions from `package-lock.json`;
- redacted configuration keys, never credential values; and
- a minimal reproduction when possible.

Do not attach raw decision states, prompts, customer data, API keys, bearer tokens, or `.env` files. If the report describes a security vulnerability, do not open a public issue; use the private reporting process in [SECURITY.md](SECURITY.md).

## Proposing changes

For small fixes, open a pull request directly. For larger changes, open an issue first and describe:

1. the measured problem or missing capability;
2. why the existing MCP tool, webhook service, or skill cannot solve it;
3. the smallest compatible design; and
4. the effect on cost, security, and graceful degradation.

The project has explicit non-goals. Proposals to turn it into an inference proxy, a new coding harness, an orchestration framework, a database-backed service, or a collection of per-decision microservices are unlikely to be accepted.

## Development setup

Requirements:

- Node.js 22 or newer;
- npm; and
- optionally, a Microsoft Foundry Microsoft Decision 1.1 deployment for live smoke testing.

Install dependencies:

```bash
npm install
```

Run tests:

```bash
npm test
```

Start the webhook service in one terminal when you need the smoke test:

```bash
node src/webhook-server.js
```

Then run the smoke test in a second terminal:

```bash
npm run smoke
```

The smoke test accepts a missing or unreachable Foundry deployment as a graceful-degradation pass; it fails when the local webhook itself is unreachable or off contract. Set `SMOKE_BASE_URL` when the webhook is not listening at `http://127.0.0.1:8642`.

Set credentials only in your local environment or another private secret store. Do not commit `.env` files or test fixtures containing real credentials.

## Test requirements

- Add or update tests for behavior changes.
- Cover invalid input, unavailable-service behavior, and threshold edge cases when changing validation or normalization.
- Do not make tests depend on a live Azure deployment unless they are clearly isolated as smoke or integration tests.
- Run `npm test` before opening a pull request. CI runs the suite on Node.js 22 and 24 and separately checks the Docker image plus webhook smoke path.
- If you change an external contract, update the relevant documentation in the same pull request.

A pull request should not reduce graceful degradation: when Microsoft Decision is unavailable, agents must be able to continue with native reasoning.

## Code style

- Use JavaScript ES modules (`"type": "module"`).
- Keep dependencies minimal. Do not add a runtime dependency without discussing it first.
- Use JSDoc for exported functions and non-obvious contracts.
- Prefer small synchronous validation and pure normalization functions where practical.
- Use the native `fetch` API unless there is a demonstrated need for a client dependency.
- Keep stdout clean in the MCP server; structured operational logs belong on stderr.
- Never log secrets, raw prompts, decision states, or answer content.
- Preserve deterministic-before-model behavior. Do not call the decision service when a simple rule can decide correctly.

## Commits and pull requests

- Keep commits focused and easy to review.
- Write commit messages in the imperative mood, for example `Validate score answer bounds`.
- Resolve merge conflicts before requesting review.
- Include test output for behavior changes.
- Update `CHANGELOG.md` for user-visible changes when the unreleased section is active.
- Link issues and explain any compatibility impact in the pull request description.

No Developer Certificate of Origin sign-off or contributor license agreement is required. By submitting a contribution, you agree that it may be distributed under the project's Apache-2.0 license.

## Conduct

Participation is governed by the [Contributor Covenant Code of Conduct](CODE_OF_CONDUCT.md).
