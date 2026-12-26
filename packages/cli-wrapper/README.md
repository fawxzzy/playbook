# @fawxzzy/playbook-cli (launcher)

This package is the thin npm launcher for the Playbook CLI. `bin/playbook.js` spawns `runtime/main.js`; it holds no command logic of its own.

## `runtime/` is generated

`runtime/` is a committed, generated copy of the CLI build (`packages/cli/dist` plus the vendored `core`, `engine` and `node` build output and templates). Do not edit it by hand.

- Regenerate: `node scripts/prepare-cli-wrapper-runtime.mjs` (also run by this package's `prepack`, so `pnpm pack:cli-wrapper` regenerates it before packing). Run `pnpm build` first.
- Guard: `pnpm check:cli-wrapper-runtime` (`scripts/check-cli-wrapper-runtime.mjs`, part of `pnpm verify:local`) fails when the committed snapshot differs from what the generator produces from the current build.

## Why there is no `src/` or tests

The source of every file in `runtime/` lives in `packages/cli`, `packages/core`, `packages/engine` and `packages/node`, and is tested there. The `build` and `test` scripts here are intentional no-ops; the runtime guard above is the check for this package.
