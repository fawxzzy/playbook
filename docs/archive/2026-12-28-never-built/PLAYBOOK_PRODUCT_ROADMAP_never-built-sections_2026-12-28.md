# Product roadmap sections for features that were never built (archived 2026-12-28)

Moved verbatim out of `docs/PLAYBOOK_PRODUCT_ROADMAP.md` on 2026-12-28. Nothing here describes shipped behavior; none of it is product truth. See [README.md](./README.md) for the full list of what was archived and why.

Heading levels below are as they were in the roadmap. Links inside the moved text keep their original repo-relative form and may not resolve from this folder.

---

### Packaging stance: product layer over one runtime

Packaging is a product-layer framing over the same deterministic runtime/governance architecture, not a separate engine family.

Canonical packaging reference: `docs/archive/enterprise/PLAYBOOK_PACKAGING_AND_SKU_ARCHITECTURE_OPEN_CORE_TO_TEAM_TO_ENTERPRISE.md`.

Rule: SKU boundaries must not change core runtime semantics.
Rule: Cloud must remain optional.
Pattern: Same runtime, different operational surfaces.

---

### Embeddable runtime/API direction (future)

For app-integrated actions (internal dashboards, CI control planes, admin/dev panels), Playbook should expose server-side/library surfaces over time.

- browser clients should call validated server endpoints/actions
- avoid raw browser-side arbitrary command execution as the default model
- retain deterministic governance and policy checks server-side

---

## Proof-of-value measurement architecture alignment

Canonical reference: `docs/archive/enterprise/PLAYBOOK_METRICS_ROI_AND_PROOF_OF_VALUE_ARCHITECTURE.md`.

Roadmap and adoption decisions should measure value through deterministic repository outcomes, trust signals, governance improvements, and evidence-linked before/after pilot windows.

Rule: adoption-over-revenue Year 1 remains the operating stance, but proof-of-value measurement must be explicit from day one.

Measurement guardrails:

- measure outcomes, trust, governance, and coordination impact rather than vanity usage activity
- preserve CLI-first, offline-capable, private-first operation; cloud aggregation is optional, never required
- preserve per-repo explainability/provenance when aggregating to team/workspace/tenant views

---

## Visual Contracts / UI Truth Layer

Goal:
Extend Playbook beyond code + docs into visual truth by enabling screenshot-based UI understanding, regression detection, and pattern extraction.

Why:
UI correctness and system integrity cannot be fully verified through code alone. Visual regressions, layout drift, and pattern inconsistencies require a first-class visual analysis layer.

Outcome:
Playbook becomes capable of:
- detecting visual regressions across PRs
- identifying UI pattern drift and inconsistencies
- extracting structural UI metadata from screenshots
- aligning screens to shared UI families and contracts

This initiative sits between repository intelligence and execution enforcement: screenshots become first-class evidence artifacts that `analyze`, `analyze-pr`, `verify`, `docs`, and the pattern system can consume without changing the current command-truth boundary for already-shipped surfaces.

Rule: UI systems require visual truth in addition to code truth.
Pattern: Screenshot -> structure -> contract -> enforcement loop.
Failure Mode: Pixel diff without semantic understanding leads to noisy, low-signal validation.

### Capabilities

- Screenshot Capture
  - Route/state/device matrix capture
  - Baseline snapshots stored as artifacts

- Visual Diffing
  - Before/after PR comparison
  - Structural + semantic diff (not just pixel diff)

- UI Structure Extraction
  - Header pattern detection
  - CTA placement + ownership
  - Layout hierarchy (cards, lists, panels)
  - Bottom action stack presence + consistency

- Visual Contract Enforcement
  - Detect deviations from canonical screen families
  - Flag layout drift (spacing, hierarchy, ownership)
  - Surface violations in verify / CI

- Pattern Detection + Promotion
  - Identify recurring UI structures across screens/repos
  - Promote to reusable UI patterns/contracts

### Planned Commands

```
playbook ui:capture
playbook ui:diff
playbook ui:audit
playbook ui:normalize
```

Planned-command note: these names describe roadmap intent only. Current live command truth remains `docs/commands/README.md` until implementation lands.

### Phases

Phase 1 — Artifact Capture
- Store screenshots per route/state/device
- Attach to PRs / analysis outputs

Phase 2 — Visual Diff
- Basic before/after comparison
- Highlight layout shifts and major changes

Phase 3 — Structural Understanding
- Extract UI structure (header, sections, actions)
- Classify screen families

Phase 4 — Contract Enforcement
- Define visual contracts
- Enforce in verify / CI

Phase 5 — Pattern Promotion
- Auto-detect reusable UI patterns
- Feed into Playbook pattern/rule system

### Integrations

- analyze / analyze-pr
  → include visual diff + summary

- verify
  → fail or warn on visual contract violations

- docs
  → generate UI audit + normalization reports

- pattern system
  → promote visual patterns into reusable contracts

Execution-system alignment:
- extends the existing evidence -> analysis -> verify -> promotion path with screenshot artifacts rather than introducing a parallel validation stack
- positions visual contracts as a future intelligence input first, then a governed execution/CI enforcement surface after semantic signal quality is trustworthy

---

## Future Capability Track: Automation Synthesis / Playbook Agent

Detailed product direction: see `docs/archive/automation-synthesis/AUTOMATION_SYNTHESIS_VISION.md` and `docs/archive/automation-synthesis/PLAYBOOK_AUTOMATION_SYNTHESIS_GOVERNED_KNOWLEDGE_CONSUMPTION.md`.

Goal:
Extend Playbook from deterministic remediation into a future **Automation Synthesis** platform that can propose and safely operationalize recurring engineering automations without bypassing governance.

This track is dependency-ordered after inspectable, provenance-linked repository knowledge query surfaces so automation consumes governed knowledge that humans can inspect first.

Why this matters:

- Teams repeatedly perform the same operational and repository maintenance work.
- Capturing these repeats as reviewed automations reduces toil while preserving policy, explainability, and repository safety.
- Playbook can reuse its existing contract-first execution model so synthesized automation remains reviewable and deterministic rather than opaque agent behavior.

Core concept:

- detect recurring work signals (for example from verify/plan/apply history and approved remediation patterns)
- classify work into known automation patterns/templates using approved trigger taxonomy and promoted/reviewed pattern knowledge
- synthesize candidate automation logic and runbooks from governed, inspectable, provenance-linked knowledge context packages
- treat generated automations as untrusted until verified in isolated sandboxes
- route verified candidates through explicit approval gates before deployment to orchestration backends
- monitor runtime behavior with rollback-ready controls

Foundational requirements:

- deterministic contracts for automation definitions, approvals, and execution states
- synthesis input eligibility rules that exclude raw chat memory, unreviewed candidate knowledge, and evidence-free inferred rules
- provenance-linked synthesis outputs that attach lineage to governed knowledge/evidence inputs
- reusable template and policy packs tied to docs-backed governance behavior
- sandboxed verification before any production orchestration action
- human-reviewable outputs (diffs, risk summaries, and execution intent)
- security-first approval and deployment boundaries aligned with existing apply safety model

Likely phased implementation sequence:

1. **Signal + Pattern Layer**: capture recurring work telemetry and map it to stable Automation Synthesis patterns.
2. **Synthesis + Verification Layer**: generate candidate automations and validate them in deterministic sandboxes.
3. **Approval + Deployment Layer**: add policy/owner approval flows and controlled promotion into orchestration targets.
4. **Runtime Intelligence Layer**: add observability, anomaly detection, and rollback workflows for deployed automations.

Explicit out-of-scope boundaries for initial versions:

- not a replacement for core repository intelligence and remediation priorities
- no autonomous direct repository writes outside `verify -> plan -> apply` policy controls
- no vendor-locked orchestration dependency as a required default
- no fully hands-off self-modifying automation runtime without human approval

Feature: Plugin Ecosystem

Status: planned, not shipped. Plugin Contract v1 exists (`docs/contracts/PLUGIN_CONTRACT_V1.md`), but none of the package names below exist yet.

Planned external packages (names are intent only, not published or present in this repository):

- playbook-plugin-react
- playbook-plugin-next
- playbook-plugin-supabase

Plugins provide:

- verify rules
- analyze rules
- fix handlers

Purpose:

Enable a community ecosystem similar to ESLint plugins.

Feature: Agent Interface

Expose machine-readable interfaces:

- pnpm playbook analyze --json
- pnpm playbook status --json
- pnpm playbook plan --json
- pnpm playbook apply --json
- pnpm playbook fix --json (convenience path)
- pnpm playbook verify --json

Purpose:

Allow AI coding tools to safely interact with repositories through Playbook.

Feature: GitHub Action

Status: planned reference syntax, not shipped. No `playbook/verify` action is published. Today, use the repository-local action (`uses: ./.github` for `.github/action.yml`, with `mode: verify|plan|apply`) or the composite actions under `.github/actions/` (see README.md for current usage).

Planned: allow repositories to add:

uses: playbook/verify

Purpose:

Automate governance checks in CI.
