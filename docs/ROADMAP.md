# Roadmap

This roadmap is measurement-driven. The first objective is not to add features; it is to prove whether the MCP server and shared skill reduce frontier-model use without reducing task quality or security. Checkboxes represent verified outcomes in a real Orca environment, not merely the presence of implementation files in the repository.

## P0 — Core integration and baseline evidence

- [ ] Verify the Microsoft Foundry Microsoft Decision 1.1 deployment and API authentication.
- [ ] Complete and harden the MCP implementation: one `consult` tool, validation, timeout, normalization, safe logging, and native-reasoning fallback.
- [ ] Register the MCP server through Orca's centralized MCP configuration.
- [ ] Verify consultation from Antigravity Native Chat and the intended Codex profiles.
- [ ] Install and validate the shared `decision-intelligence` skill.
- [ ] Add compact decision enrichment to existing Orca worker specifications using `decision_context`.
- [ ] Optimize orchestration event handling by removing unnecessary coordinator wake-ups and dispatches.
- [ ] Run the baseline benchmark comparing groups A, B, and C.
- [ ] Publish benchmark limitations and rollback instructions.

P0 is complete only when the integration works end-to-end in the target Orca environment and there is measured evidence for whether it helps.

## P1 — Optional Orca plugin hooks

- [ ] Implement an optional Orca plugin using the `agent.prompt.before` hook only if benchmarking shows meaningful worker-dispatch paths that still lack decision enrichment.
- [ ] Confirm exactly which Orca terminal submission paths the installed version supports before writing the plugin.
- [ ] Avoid duplicate consultation when the coordinator already supplied `decision_context`.
- [ ] Keep the plugin fail-open for advisory optimization and leave all security and permission controls unchanged.

Do not implement this phase merely because hooks exist. Orca's documented hook coverage does not intercept every Native Chat message or internal inference request, so a plugin may prove unnecessary.

## P2 — Deferred context-compression experiments

- [ ] Evaluate context compression only after P0 evidence is stable.
- [ ] Test compression independently from the decision integration so savings and regressions can be attributed correctly.
- [ ] Measure interaction with prompt caching, answer completeness, proposal quality, and presentation quality.
- [ ] Reject compression if it increases cost, loses required context, or reduces deliverable quality.

Compression is deliberately deferred. It can interfere with prompt caching and can increase real cost even when nominal token counts fall.

## Benchmark methodology

The full benchmark plan and result templates live in [benchmarks/README.md](../benchmarks/README.md).

### Benchmark groups

| Group | Configuration |
|---|---|
| A — Baseline | Existing Orca workflow without this project. |
| B — Skill only | Orca plus the shared `decision-intelligence` skill. |
| C — Skill + MCP | Orca plus the skill and Microsoft Decision MCP consultation. |
| D — Hooks | Group C plus supported prompt-enrichment hooks. |
| E — Compression | Best previous group plus a separately measured compression experiment. |

Do not enable every optimization at once. Each group should isolate one major change; otherwise the benchmark cannot identify which component caused savings or regressions.

### Test workloads

| Workload | Cases |
|---|---:|
| Bug fixing | 10 |
| Complex feature implementation | 10 |
| Code review and security | 10 |
| Architecture and decision support | 10 |
| Customer proposals | 5 |
| Presentation preparation | 5 |
| **Total** | **50** |

Use identical starting repositories, task requirements, model versions, and comparable account conditions. Repeat important tasks where practical because model output and agent behavior vary.

Measure provider-reported usage when available. If a subscription does not expose accurate token or quota counters, use clearly labeled proxy metrics, such as completed tasks before hitting a limit, rather than claiming exact token savings.

### Acceptance targets

These are engineering targets, not predicted results.

| Metric | Target |
|---|---:|
| Frontier-model usage per successful task | Reduce by at least 20% |
| Unnecessary worker creation | Reduce by at least 30% |
| Coordinator wake-ups | Reduce by at least 50% |
| Routing accuracy on labeled examples | At least 90% |
| Task success rate | No material regression |
| Critical security failures introduced | Zero |
| Rework and failed attempts | No increase |
| Proposal completeness | Equal or better |
| Presentation quality | Equal or better |
| Initial Decision API monthly cost | Below the $5 budget-alert level |

A result that reduces cost by lowering deliverable quality is not a success. Quality and security gates take precedence over quota savings.

## Decision-enrichment rollout order

1. Use obvious deterministic rules.
2. Execute straightforward tasks directly.
3. Add the shared skill.
4. Add MCP consultation for uncertain bounded judgments.
5. Add decision context to worker specifications where the coordinator already knows the answer.
6. Measure.
7. Consider hooks or compression only for measured gaps.

## Explicitly out of scope

The roadmap does not include local LLMs, an inference proxy, LiteLLM, LangChain, a database or Redis deployment, a new coding harness, a replacement event bus, or per-decision microservices. Those additions conflict with the project's architecture and maintenance goals.
