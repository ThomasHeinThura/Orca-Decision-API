# Examples

These examples use placeholder endpoints, paths, and credentials. Replace them locally and never commit real secrets.

| File | Purpose |
| --- | --- |
| `orca-mcp-config.json` | Orca MCP configuration for running the stdio server directly with Node.js. |
| `orca-mcp-config-docker.json` | Orca MCP configuration for running the stdio server through `docker run -i`. |
| `curl-examples.sh` | Manual webhook checks, a routing consultation, event classification, and optional direct Foundry verification. |
| `smoke-test.js` | Small smoke test invoked by `npm run smoke` while the webhook service is running. |
| `worker-spec-template.md` | Format for passing concise decision context into an Orca worker specification. |

## Orca MCP configuration

`orca-mcp-config.json` is the direct Node.js form. Replace the absolute paths, then add the server through Orca Desktop's custom MCP server configuration. Find the Node.js executable with:

```bash
command -v node
```

The `env` object shows the required keys so the schema is visible. Prefer entering real credential values in Orca's private environment settings instead of saving them in a shared or committed JSON file.

`orca-mcp-config-docker.json` is equivalent for a containerized server. Pull the prebuilt image first (or build it locally with the same tag):

```bash
docker pull ghcr.io/thomasheinthura/orca-decision-api:latest
```

Then replace `/ABSOLUTE/PATH/TO/Orca-Decision-API/.env` with the path to a local `.env` file. The `-i` flag is required because MCP uses standard input and output.

## Webhook examples

Start the webhook locally or through Docker Compose, then run:

```bash
./examples/curl-examples.sh
```

The script reads `DECISION_BASE_URL` (default `http://127.0.0.1:8642`) and, when configured, `DECISION_HTTP_TOKEN`. If `AZURE_ENDPOINT` and `AZURE_API_KEY` are present, it also performs the optional direct Foundry verification request.

## Smoke test

With the webhook service running:

```bash
npm run smoke
```

Set `SMOKE_BASE_URL` when the service is not at `http://127.0.0.1:8642`. A missing or unreachable Foundry deployment is a successful graceful-degradation result for this smoke test; an unreachable local webhook is a failure.
