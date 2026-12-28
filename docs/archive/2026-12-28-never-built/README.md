# Never-built features (archived 2026-12-28)

Docs and roadmap text for features that were described but never built, or built only as a small slice. Archived after the 2026-12-28 value audit found them still advertised as implemented (for example `PB-V09-AUTOMATION-SYNTHESIS-001` was `implemented-hardening`). Nothing was deleted: text was moved verbatim, and the live docs keep a short "not built" stub that links here. None of this is product truth.

Reopen an item only when its `reopen_when` condition in `docs/roadmap/ROADMAP.json` holds (or, for items without a card, when a real consumer needs it): move the text back, fix the links, add a card.

## Files in this folder

| File | What it holds | Why it is here |
| --- | --- | --- |
| [PLAYBOOK_PRODUCT_ROADMAP_never-built-sections_2026-12-28.md](./PLAYBOOK_PRODUCT_ROADMAP_never-built-sections_2026-12-28.md) | Five sections moved out of the product roadmap: proof-of-value (ROI) measurement, Visual Contracts / UI Truth Layer (`ui:capture`, `ui:diff`, `ui:audit`, `ui:normalize`), Automation Synthesis / Playbook Agent plus the planned `playbook/verify` GitHub Action, packaging stance (SKUs), embeddable runtime/API direction | No code behind any of it: there is no `ui:*` command, no synthesis pipeline or agent, no SKU, no ROI computation, no API, and no published `playbook/verify` action |
| [ARCHITECTURE_never-built-sections_2026-12-28.md](./ARCHITECTURE_never-built-sections_2026-12-28.md) | Two sections moved out of `docs/ARCHITECTURE.md`: the 8-stage Automation Synthesis direction and the embeddable runtime/API direction | Same reason; only a 371-line suggestion-only slice exists for synthesis |

## Archived earlier (still in their own folders)

| Folder | Contents |
| --- | --- |
| [../enterprise/](../enterprise/) | Business strategy, SKU/packaging, metrics-ROI, pilot design-partner, workspace/tenant governance, governed interface/API surfaces (archived 2026-12-25) |
| [../automation-synthesis/](../automation-synthesis/) | Automation synthesis vision and governed knowledge consumption architecture (archived 2026-12-25) |
| [../theory/](../theory/), [../research/](../research/) | Theory notes and research (archived 2026-12-25) |

## Status of each never-built item

| Item | State today | Roadmap card |
| --- | --- | --- |
| Automation synthesis pipeline and Playbook Agent | Not built; one suggestion-only slice (`packages/engine/src/knowledge/automationSuggestions.ts`, surfaced by `interop followups`) | `PB-V09-AUTOMATION-SYNTHESIS-001`, now `archived` |
| `ui:capture`, `ui:diff`, `ui:audit`, `ui:normalize` | Not built, no code | none |
| Plugin ecosystem / marketplace | Not built. The in-repo plugin loader is real and documented in `docs/contracts/PLUGIN_CONTRACT_V1.md`; it stays until a later PR decides its fate | none |
| SKUs, ROI metrics, multi-tenant or hosted deployment, API | Not built; docs in `../enterprise/` | archived 2026-11-27 |
| Published `playbook/verify` GitHub Action | Not built; use the repo-local action (`.github/action.yml`) | none |
| CLI-side release signature verification | Not built; cosign signs the SBOM in CI only | none |

## Code that still references archived features (for the follow-up code cut)

- Automation synthesis: `packages/engine/src/knowledge/automationSuggestions.ts` (+ `.test.ts`), `packages/contracts/src/automation-suggestions.schema.json`, exports in `packages/contracts/src/index.ts` and `packages/engine/src/index.ts`, and the "Automation synthesis" summary lines in `packages/cli/src/commands/interop.ts` (+ `interop.test.ts`). `docs/commands/interop.md` mentions the suggestions.
- `ui:*`: no code references (docs only).
- Plugins: the loader in `packages/engine/src/plugins/` (`loadPlugins.ts`, `pluginIdentity.ts`, `pluginRegistry.ts`, `pluginTypes.ts`, `unifiedPluginRegistry.ts`, `legacyPredicateShim.ts`), `packages/contracts/src/plugin-manifest.schema.json`, `packages/cli/src/lib/pluginContract.test.ts`, `packages/cli/src/lib/loadVerifyRules.ts`, `packages/engine/src/config/schema.ts` (`plugins`), and the plugin calls in the analyze, verify, plan, apply, fix and index paths. Contract docs: `docs/contracts/PLUGIN_CONTRACT_V1.md`, `docs/concepts/plugins-and-adapters.md`.
- Observer control-plane read slices that serve workspace/tenant data: `docs/commands/observer.md`, `docs/architecture/PLAYBOOK_MULTI_REPO_CONTROL_PLANE_INTERFACES.md` (kept in place because a slice-agreement test reads it).
