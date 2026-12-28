# Architecture sections for features that were never built (archived 2026-12-28)

Moved verbatim out of `docs/ARCHITECTURE.md` on 2026-12-28. Not product truth. See [README.md](./README.md).

---

## Long-Term Direction: Automation Synthesis

Automation Synthesis is a platform direction that extends Playbook's `verify -> plan -> apply` philosophy into recurring-work automation, while preserving deterministic governance.

What exists today is one thin slice: `packages/engine/src/knowledge/automationSuggestions.ts` builds and validates `.playbook/automation-suggestions.json` from promoted knowledge only (it excludes raw chat memory, unreviewed candidates and evidence-free rules). It is an engine API with tests; no CLI command calls it. Steps 3-8 below (prompt generation, LLM output, sandbox verification, approval gates, deployment, runtime monitoring) are design only and not built.

Separation of concerns should remain explicit:

1. **Trigger ingestion**: collect recurring-work signals from repository workflows and approved remediation history.
2. **Pattern classification/template selection**: map signals to known, policy-backed automation templates.
3. **Prompt generation**: build bounded synthesis prompts from deterministic contracts and template context.
4. **LLM output generation**: produce candidate automation artifacts as draft outputs.
5. **Sandbox verification**: execute and test candidates in isolated environments against deterministic checks.
6. **Approval gates**: require explicit human/policy approval before promotion.
7. **Deployment/orchestration**: publish approved automations to selected orchestration backends through controlled interfaces.
8. **Runtime monitoring/rollback**: track behavior, alert on drift/failures, and support deterministic rollback.

Rule: generated automations are **untrusted by default** and must not execute in trusted environments until verification and approval gates pass.

---

## Future direction: embeddable runtime/API for app-integrated actions

For internal dashboards, CI control planes, admin panels, and product-integrated tooling, Playbook should expose server-side/library integration surfaces over time.

Design direction:

- expose validated server-side actions for capabilities such as `index`, `query`, `ask`, `explain`, and remediation orchestration
- keep repository mutations behind policy-checked server/runtime boundaries
- avoid browser-side arbitrary command execution as the default integration path

Pattern: app-integrated Playbook actions should call a **server-side API/runtime** (or trusted library surface) rather than executing raw CLI commands directly from browser clients.
