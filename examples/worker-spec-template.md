# Decision-enriched worker specification template

Use this format when a coordinator has consulted the decision service and is dispatching a worker through Orca. The `decision_context` block records only the decisions needed to execute the worker. The original task specification follows it.

## Template

```yaml
decision_context:
  task_type: implementation | research | documentation | review | presentation
  complexity: simple | moderate | complex | uncertain
  execution_strategy: direct | sequential | parallel
  selected_agent: current | antigravity | codex | devin
  scope: short_scope_identifier
  independent_review: required | not_required | conditional
  completion:
    - acceptance_criteria_satisfied
    - relevant_tests_passed
  constraints:
    - reuse_existing_architecture
    - avoid_unrelated_changes
    - preserve_security_controls
```

```markdown
## Objective

State the worker's task in one or two sentences.

## In scope

- List the files, components, or deliverables the worker may change.

## Out of scope

- List important adjacent work the worker must not perform.

## Acceptance criteria

- State observable completion criteria.
- State required tests, checks, or rendered-artifact inspection.

## Evidence to report

- State the exact test output, artifact paths, or review findings to return.
```

## Filled example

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

```markdown
## Objective

Fix permission enforcement in the project-member invitation flow without changing the public API contract.

## In scope

- Permission checks in the invitation service.
- Regression tests for member, administrator, and unauthorized-user cases.
- Focused documentation of any corrected behavior.

## Out of scope

- Authentication-provider migration.
- UI redesign.
- Unrelated lint or formatting cleanup.

## Acceptance criteria

- Unauthorized users cannot create, resend, or revoke invitations.
- Authorized administrators retain the existing successful behavior.
- Unit and integration regression tests pass.
- No credential, token, or permission-check logging is introduced.

## Evidence to report

- Files changed.
- Test commands and their results.
- Any remaining security concern that requires independent review.
```

## Keep the context short

- Do not include raw probability tables unless the user explicitly asks for them.
- Do not copy the parent conversation into the worker specification.
- Do not repeat standing policies that the worker already receives through its instructions or skills.
- Do not include secrets, credentials, production records, or restricted customer data.
- Include uncertainty when it changes execution, for example `complexity: uncertain` or `independent_review: conditional`.
- A positive decision is advisory only. Tests, artifact inspection, review, and required human approvals still determine completion.
