#!/usr/bin/env bash
set -euo pipefail

BASE_URL="${DECISION_BASE_URL:-http://127.0.0.1:8642}"
BASE_URL="${BASE_URL%/}"
TOKEN="${DECISION_HTTP_TOKEN:-}"

# Keep this as a function instead of an empty array expansion: macOS still
# ships bash 3.2, where expanding an empty array fails under `set -u`.
api_curl() {
  if [[ -n "$TOKEN" ]]; then
    curl -H "Authorization: Bearer ${TOKEN}" "$@"
  else
    curl "$@"
  fi
}

printf '%s\n' "== GET /health =="
curl -sS "${BASE_URL}/health"
printf '\n\n'

printf '%s\n' "== GET /v1/status =="
api_curl -sS "${BASE_URL}/v1/status"
printf '\n\n'

printf '%s\n' "== POST /v1/consult: support-ticket routing =="
api_curl -sS -X POST \
  -H "Content-Type: application/json" \
  --data-binary @- \
  "${BASE_URL}/v1/consult" <<'JSON'
{
  "state": "Support ticket: a customer reports that password-reset links expire immediately for accounts in one tenant. The defect appears isolated to the notification service, but identity and audit logging may be involved. Available agents: current coding agent, Codex, and Devin. Constraints: preserve security controls and avoid unrelated refactoring.",
  "questions": {
    "complexity": {
      "type": "choice",
      "instructions": "Classify the engineering complexity of resolving this support ticket.",
      "criteria": {
        "simple": "A small isolated correction in one component",
        "moderate": "Several related changes in one service",
        "complex": "Cross-component or security-sensitive engineering",
        "uncertain": "Insufficient information to classify confidently"
      }
    },
    "independent_review": {
      "type": "noul",
      "instructions": "Does resolving this support ticket require independent review before completion?",
      "criteria": {
        "true": "Independent review is needed because the change is risky or security-sensitive",
        "false": "Normal tests and author review are sufficient"
      }
    }
  }
}
JSON
printf '\n\n'

printf '%s\n' "== POST /v1/classify-event: worker blocked =="
api_curl -sS -X POST \
  -H "Content-Type: application/json" \
  --data-binary @- \
  "${BASE_URL}/v1/classify-event" <<'JSON'
{
  "kind": "worker-blocked",
  "text": "Worker permission-review is blocked because the test environment rejects the service-account token. It asks whether to retry with a mock, repair the environment, or escalate for access."
}
JSON
printf '\n\n'

# Optional verification of the underlying Microsoft Foundry deployment.
# This bypasses the local webhook and requires AZURE_ENDPOINT and AZURE_API_KEY
# in the caller's environment. It is not needed for normal operation.
if [[ -n "${AZURE_ENDPOINT:-}" && -n "${AZURE_API_KEY:-}" ]]; then
  FOUNDRY_ENDPOINT="${AZURE_ENDPOINT%/}"
  DEPLOYMENT="${DEPLOYMENT_NAME:-Decision-1.1}"

  printf '%s\n' "== POST direct Foundry verification =="
  curl -sS -X POST \
    -H "Content-Type: application/json" \
    -H "api-key: ${AZURE_API_KEY}" \
    --data-binary @- \
    "${FOUNDRY_ENDPOINT}/providers/microsoft/v1/systemone" <<JSON
{
  "model": "${DEPLOYMENT}",
  "state": "Fix a critical authorization bug affecting multiple APIs.",
  "questions": {
    "complexity": {
      "type": "choice",
      "instructions": "Classify the task complexity.",
      "criteria": {
        "simple": "Small isolated change",
        "moderate": "Several related changes",
        "complex": "Cross-component engineering",
        "uncertain": "Insufficient information"
      }
    },
    "review_required": {
      "type": "noul",
      "instructions": "Does this require independent security review?"
    }
  }
}
JSON
  printf '\n'
else
  printf '%s\n' "Skipping direct Foundry verification: AZURE_ENDPOINT or AZURE_API_KEY is not set."
fi
