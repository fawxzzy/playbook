# packages/contracts

Not a workspace package: there is no `package.json` here, so `pnpm-workspace.yaml` (`packages/*`) matches the folder but nothing builds or publishes it.

It holds the JSON schemas for Playbook artifacts and contracts, one file per contract: `src/*.schema.json`. `src/index.ts` is a map of repo-relative schema paths (`PLAYBOOK_SCHEMA_PATHS`), not runtime logic.

## Who consumes the files

Consumers reference the schemas by repo-relative path, not by import:

- `packages/cli/src/commands/contracts.ts` (the `playbook contracts` registry) and `packages/core/src/contracts/schemaRegistry.ts`.
- Engine code that validates against a schema, for example `packages/engine/src/routing/executionPlan.ts`, `packages/engine/src/pr/analyzePr.ts` and `packages/engine/src/release/index.ts`.
- Tests: `tests/contracts/*` (they import `src/index.ts`), `packages/engine/test/*Contract.test.ts` and related.
- The changelog classifier (`.playbook/changelog-config.json`: `packages/contracts/src/**` is a `feature`).

Docs that name individual schemas: `docs/contracts/CONTRACT_REGISTRY_V1.md` and `docs/commands/contracts.md`.
