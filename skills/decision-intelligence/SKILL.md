---
name: decision-intelligence
description: >
  Optimize agent execution through selective decision consultation, efficient
  delegation, context reuse, appropriate reasoning effort, and evidence-based
  quality verification.
---

# Decision Intelligence

## Objective

Deliver the highest practical quality with the least unnecessary reasoning,
context duplication, delegation, and rework.

The decision service is advisory. It supplies bounded judgments about routing,
risk, review, escalation, and completion; agents still perform the work and
verify evidence themselves.

## Core rules

- Execute obvious and straightforward tasks directly.
- Do not consult the decision engine for every prompt.
- Use deterministic rules, tests, and scripts before AI decisions.
- Batch related decisions into one consultation.
- Send only the minimum authorized context.
- Never send credentials, secrets, production records, or restricted data.
- Never treat decision probabilities as proof.
- Respect explicit user instructions, selected agents, and available quotas.

## Consult before deciding when uncertain

Use the `consult` tool exposed by this integration when meaningful uncertainty
exists about:

- Task complexity or risk.
- Whether delegation is beneficial.
- Which available agent should execute the task.
- Whether high reasoning effort is justified.
- Whether independent review is necessary.
- Whether to retry, change strategy, or escalate.
- Which supplied evidence is relevant.
- Whether acceptance criteria may be incomplete.

Do not consult when the answer is obvious, the user has already decided, a
deterministic test can answer the question, or the same evidence has already
been evaluated. Do not use the service for ordinary content generation.

## Agent selection

Agent names are configurable roles. The reference Orca setup uses Antigravity,
Codex, and Devin; adapt these mappings to the agents actually installed and
authorized.

Antigravity:

- Primary orchestration.
- Research and technical comparisons.
- Architecture and decision support.
- Proposals, documentation, and presentations.

Codex:

- Complex implementation and debugging.
- Security-sensitive engineering.
- Code review and difficult technical reasoning.

Devin:

- Well-scoped implementation tasks.
- Independent parallel engineering tasks.
- Changes with clear acceptance criteria.

The first decision is whether delegation adds enough value to justify its
overhead. Do not dispatch another agent merely because one is available.

## Orchestration

- Use the host orchestrator's native capabilities rather than building a new
  control plane.
- Prefer direct execution unless delegation adds value.
- Avoid duplicate workers and repeated investigations.
- Reuse previously verified findings.
- Use isolated worktrees when parallel edits require them.
- Do not send heartbeat messages that trigger needless coordinator reasoning.
- Treat routine worker progress as state updates, not new decision problems.
- Report meaningful changes, blockers, and completion.

## Coding

- Prefer the simplest correct implementation.
- Reuse existing architecture and components.
- Avoid unrelated refactoring and new abstractions.
- Read targeted files before scanning entire repositories.
- Preserve security, reliability, and maintainability.
- Run relevant tests and inspect actual results.

## Documents and presentations

- Preserve completeness and professional quality.
- Do not shorten required deliverables merely to save tokens.
- Reuse verified research and existing project context.
- Check facts, calculations, citations, and formatting.
- Validate rendered artifacts when applicable.

## Decision handling

- Treat low-confidence results as uncertain.
- Include an abstention or uncertainty option for ambiguous choices.
- Never repeatedly consult on unchanged evidence.
- Fall back to native reasoning if the decision service fails.
- Never bypass mandatory approvals, security controls, or verification steps.
- Keep decision context in worker specifications short: selected route, scope,
  completion requirements, and constraints are enough.

## Completion

Verify actual acceptance criteria before reporting success. A positive decision
score cannot replace tests, source verification, artifact inspection, security
review, or human approval.
