# Benchmark methodology

This directory defines how to measure whether decision consultation improves Orca agent execution. It is a measurement plan, not a claim of results. Do not enable every optimization at once: incremental measurement is the only way to attribute savings or quality changes to a specific component.

## Benchmark groups

| Group | Configuration |
| --- | --- |
| A — Baseline | Current Orca workflow |
| B — Skill only | Orca + shared decision-intelligence skill |
| C — Decision | Orca + skill + Microsoft Decision MCP |
| D — Hooks | Group C + supported prompt-enrichment hooks |
| E — Compression | Best previous group + Headroom or RTK |

Run groups in order. Promote a later group only after the preceding group has enough evidence to isolate its effect.

## Test workloads

| Workload | Test cases |
| --- | ---: |
| Bug fixing | 10 |
| Complex feature implementation | 10 |
| Code review and security | 10 |
| Architecture and decision support | 10 |
| Customer proposals | 5 |
| PowerPoint preparation | 5 |
| **Total** | **50** |

Use identical starting repositories, task requirements, model versions, account conditions, and acceptance criteria across compared runs. Repeat important tasks to account for model variability. Record when a run cannot be compared fairly instead of silently dropping it.

## Success metrics

| Metric | Initial acceptance target |
| --- | --- |
| Task success rate | No material regression |
| Critical security failures | Zero introduced |
| Frontier model usage per successful task | Reduce by at least 20% |
| Unnecessary worker creation | Reduce by at least 30% |
| Coordinator wake-ups | Reduce by at least 50% |
| Decision API monthly cost | Initially below $5 |
| Routing accuracy on labeled examples | At least 90% |
| Rework and failed attempts | No increase |
| Proposal completeness | Equal or better |
| Presentation quality | Equal or better |

These are engineering acceptance targets, not predicted results.

## Result template

| Metric | Baseline | Optimized | Improvement |
| --- | --- | --- | --- |
| Successful tasks | — | — | — |
| Gemini usage | — | — | — |
| Codex usage | — | — | — |
| Devin usage | — | — | — |
| Coordinator turns | — | — | — |
| Worker count | — | — | — |
| Execution time | — | — | — |
| Decision API cost | $0 | — | — |
| Quality score | — | — | — |

Replace agent-specific rows if the measured installation uses different agents. Keep the measurement definition unchanged across groups.

## Honest measurement rules

- Measure actual provider-reported token or quota usage where the provider exposes accurate counters.
- If a subscription does not expose accurate counters, use clearly labeled proxy metrics, such as completed tasks before reaching a limit.
- Never claim exact token or dollar savings that were not measured.
- Record decision-service latency, failures, fallbacks to native reasoning, and consultation count.
- Report quality separately from cost. A cheaper run that misses acceptance criteria is not a successful optimization.
- Do not hide regressions inside averages; report failed tasks, rework, security findings, and incomplete deliverables.
- Do not compare runs with different task statements, starting code, model versions, or account quota conditions without marking them as non-comparable.
- Treat decision probabilities as measurement inputs, not proof of correctness.

## Labeled routing cases

`cases/routing-01.json` through `cases/routing-05.json` are synthetic labeled examples for validating routing behavior. Each case has:

- `state`: minimal task context.
- `questions`: a valid consultation question map.
- `expected`: expected normalized outputs keyed by question name.
- `notes`: why the label is correct.

For a `choice` answer, compare the answer's `choice` value. For a `noul` answer, compare the normalized `assessment` value (`yes`, `no`, or `uncertain`). These labels are calibration data, not universal routing policy.

## Running the routing cases

Start the webhook service with valid Foundry configuration, then run this from the repository root. Set `DECISION_HTTP_TOKEN` first when the webhook requires authentication.

```bash
BASE_URL="${DECISION_BASE_URL:-http://127.0.0.1:8642}" node --input-type=module <<'EOF'
import { readdir, readFile } from "node:fs/promises";

const baseUrl = process.env.BASE_URL.replace(/\/+$/, "");
const headers = { "content-type": "application/json" };
if (process.env.DECISION_HTTP_TOKEN) {
  headers.authorization = `Bearer ${process.env.DECISION_HTTP_TOKEN}`;
}

let correct = 0;
let total = 0;
const files = (await readdir("benchmarks/cases"))
  .filter((name) => name.endsWith(".json"))
  .sort();

for (const file of files) {
  const testCase = JSON.parse(await readFile(`benchmarks/cases/${file}`, "utf8"));
  const response = await fetch(`${baseUrl}/v1/consult`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      state: testCase.state,
      questions: testCase.questions,
    }),
  });

  if (!response.ok) {
    console.log(`${file}: HTTP ${response.status}; not measured`);
    continue;
  }

  const payload = await response.json();
  if (payload.status !== "success") {
    console.log(`${file}: consultation status ${payload.status}; not measured`);
    continue;
  }

  for (const [questionName, expected] of Object.entries(testCase.expected)) {
    total += 1;
    const answer = payload.answers?.[questionName];
    const actual = answer?.type === "choice"
      ? answer.choice
      : answer?.type === "noul"
        ? answer.assessment
        : undefined;
    const matched = actual === expected;
    if (matched) correct += 1;
    console.log(`${file}/${questionName}: expected=${expected} actual=${actual ?? "missing"} ${matched ? "match" : "mismatch"}`);
  }
}

if (total === 0) {
  console.error("no routing cases were measurable");
  process.exitCode = 1;
} else {
  const percent = ((correct / total) * 100).toFixed(1);
  console.log(`routing accuracy: ${correct}/${total} (${percent}%)`);
}
EOF
```

The snippet is a measurement aid, not a CI gate. Investigate mismatches before changing prompts, thresholds, or labels. A mismatch can mean the case label is wrong, the question wording is ambiguous, the thresholds are unsuitable, or the decision service is genuinely routing poorly.
