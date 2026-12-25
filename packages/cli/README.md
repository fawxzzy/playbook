# Playbook CLI package

Playbook is a deterministic repository runtime and trust layer for human+AI delivery workflows.

![CI](https://github.com/fawxzzy/playbook/actions/workflows/ci.yml/badge.svg) ![License: MIT](https://img.shields.io/badge/license-MIT-green)

This package provides the `playbook` CLI. It is not a general-purpose chat assistant; it executes deterministic repository commands with machine-readable outputs.

## Canonical serious-user quickstart

```bash
pnpm playbook ai-context --json
pnpm playbook ai-contract --json
pnpm playbook context --json
pnpm playbook verify --json
pnpm playbook plan --json
pnpm playbook apply --from-plan .playbook/plan.json
pnpm playbook verify --ci --json
```

Repository-intelligence commands (`index`, `query`, `explain`, `ask --repo-context`) are part of the same canonical ladder between context bootstrap and remediation.

`analyze` remains available as a lightweight compatibility entrypoint, but it is not the primary serious-user governance flow.

For full command inventory and command contracts, use:
- Root repo README: [`README.md`](../../README.md)
- Command docs: [`docs/commands/README.md`](../../docs/commands/README.md)

## Local branch-accurate execution

```bash
pnpm -C packages/cli build
pnpm playbook ai-context --json
pnpm playbook verify --json
```

## Offline/limited-registry tgz test

```bash
pnpm run pack:cli
pnpm playbook verify --json
```

## Install and release

This package is not published to npm yet, so there is no version to pin here. Install status and the consumer install path (the GitHub release tarball) are in the [root README install section](../../README.md#install-status); the release process is in [docs/RELEASING.md](../../docs/RELEASING.md). The current version of this package is `version` in [`package.json`](./package.json).

The verify GitHub Action runs from a checkout of this repository only; there is no published `fawxzzy/playbook/actions/verify@<tag>` to reference from other repositories (see the root README, "Using Playbook with GitHub Actions" section).

## Quickstart (contributors)

```bash
corepack enable
pnpm install
pnpm -r build
pnpm -r test
```

## Development checks

```bash
pnpm lint
pnpm -r build
pnpm -r test
pnpm smoke
```
