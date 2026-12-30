import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { commandRunsPlaybookVerify, findVerifyWorkflow, findWorkflowVerify, parseWorkflowYaml } from '../src/agentEntry/workflowVerify.js';

/**
 * The four shapes the consumers use on origin/main (2026-12-29), trimmed to the lines that matter:
 *  - fitness  ci.yml:               job `playbook-clean-environment`, `node scripts/playbook-runtime.mjs verify` in a `run: |` block
 *  - Web      ci.yml:               job `playbook-verify`, `run: npm run playbook:verify`; plus a job `verify` that is NOT Playbook
 *  - mazer    verify.yml:           `run: |` block with `unset PLAYBOOK_BIN` then `npm run playbook:verify`; pull_request has paths-ignore
 *  - ATLAS    playbook-verify.yml:  `PLAYBOOK_BIN="$PWD/..." node ops/scripts/playbook/playbook-runtime.mjs verify`
 */
const FITNESS = `name: CI

on:
  pull_request:
  push:
    branches: [main]

jobs:
  verify:
    runs-on: ubuntu-latest
    steps:
      - name: Verify curated engine, planning intake, and roadmap contracts
        run: |
          npm run verify:engine
          npm run verify:planning
  playbook-clean-environment:
    name: Playbook clean-environment validation
    runs-on: ubuntu-24.04
    steps:
      - name: Acquire Playbook runtime from the canonical official distribution
        run: node scripts/playbook-runtime.mjs --install-official-fallback
      - name: Validate canonical Playbook command ladder
        run: |
          unset PLAYBOOK_BIN

          node scripts/playbook-runtime.mjs ai-context
          node scripts/playbook-runtime.mjs index
          node scripts/playbook-runtime.mjs verify
          node scripts/playbook-runtime.mjs join --check
`;

const WEB = `name: CI

on:
  push:
    branches:
      - main
  pull_request:
    branches:
      - main

env:
  EVIDENCE_SHA: \${{ github.event.pull_request.head.sha || github.sha }}

jobs:
  # \`npm run verify\` is split across parallel jobs.
  static-checks:
    runs-on: ubuntu-latest
    steps:
      - name: Verify (all steps except e2e)
        run: |
          steps="$(node .github/scripts/verify-static-steps.mjs)"
          bash -eo pipefail -c "$steps"
  verify:
    name: verify
    needs: [static-checks]
    if: \${{ always() }}
    steps:
      - name: Require every verify job to succeed
        env:
          NEEDS: \${{ toJSON(needs) }}
        run: echo "$NEEDS" | node .github/scripts/assert-verify-jobs.mjs
  playbook-verify:
    name: Playbook verify
    runs-on: ubuntu-24.04
    steps:
      - name: Bridge unit tests
        run: npm run playbook:test
      - name: Run Playbook verify (gate)
        run: npm run playbook:verify
      - name: Run Playbook join check
        run: node scripts/playbook-runtime.mjs join --check
`;

const MAZER = `name: Verify

on:
  pull_request:
    # KEEP IN SYNC with .github/workflows/verify-board-only.yml
    paths-ignore:
      - "config/mazer-owner-work-registry.json"
  push:
    branches: [main]

jobs:
  playbook-clean-environment:
    name: Playbook clean-environment validation
    steps:
      # Writes the receipt; Playbook verify below (rule requireEmulationHarness) fails without it.
      - name: Run the emulation playthrough
        run: node scripts/test-harness/run.mjs --preset default
      - name: Run Playbook verify
        run: |
          unset PLAYBOOK_BIN
          npm run playbook:verify
          node scripts/playbook-runtime.mjs join --check
`;

const ATLAS = `name: Playbook Verify

on:
  pull_request:
  push:
    branches:
      - main

jobs:
  playbook-verify:
    name: Playbook verify (pinned)
    runs-on: ubuntu-latest
    steps:
      - name: Acquire Playbook runtime from the canonical official distribution
        run: node ops/scripts/playbook/playbook-runtime.mjs --install-official-fallback
      - name: Run Playbook verify
        # ATLAS has no root package.json, so the CLI is passed explicitly through PLAYBOOK_BIN.
        run: |
          PLAYBOOK_BIN="$PWD/.playbook/runtime/node_modules/.bin/playbook" node ops/scripts/playbook/playbook-runtime.mjs verify
`;

describe('findWorkflowVerify: the four real consumer shapes', () => {
  it('fitness ci.yml: the verify job is the repo own `npm run verify`, the Playbook ladder job is found', () => {
    expect(findWorkflowVerify(FITNESS)).toEqual({ job: 'playbook-clean-environment', step: 'Validate canonical Playbook command ladder' });
  });

  it('Web ci.yml: `npm run playbook:verify` is found; `verify` and `static-checks` jobs (not Playbook) are not', () => {
    expect(findWorkflowVerify(WEB)).toEqual({ job: 'playbook-verify', step: 'Run Playbook verify (gate)' });
  });

  it('mazer verify.yml: `npm run playbook:verify` inside a `run: |` block, pull_request with paths-ignore still counts', () => {
    expect(findWorkflowVerify(MAZER)).toEqual({ job: 'playbook-clean-environment', step: 'Run Playbook verify' });
  });

  it('ATLAS playbook-verify.yml: env assignment prefix plus a path to playbook-runtime.mjs', () => {
    expect(findWorkflowVerify(ATLAS)).toEqual({ job: 'playbook-verify', step: 'Run Playbook verify' });
  });
});

describe('findWorkflowVerify: shapes that must NOT count', () => {
  const wrap = (steps: string, on = 'on:\n  pull_request:\n') => `name: x\n${on}jobs:\n  build:\n    steps:\n${steps}`;

  it('a repo whose CI never runs Playbook verify', () => {
    const text = wrap('      - run: npm ci\n      - run: npm test\n      - run: npm run verify\n');
    expect(findWorkflowVerify(text)).toBeNull();
  });

  it('a commented-out verify line, in a block scalar and as a whole YAML line', () => {
    const block = wrap('      - run: |\n          npm ci\n          # npx playbook verify\n          npm test\n');
    const line = wrap('      - run: npm ci\n      # - run: npx playbook verify\n');
    const trailing = wrap('      - run: npm test # npx playbook verify\n');
    expect(findWorkflowVerify(block)).toBeNull();
    expect(findWorkflowVerify(line)).toBeNull();
    expect(findWorkflowVerify(trailing)).toBeNull();
  });

  it('a workflow that only mentions verify in a name, a job name, a comment or an env value', () => {
    const text = `name: Playbook verify\n# runs playbook verify\non:\n  pull_request:\njobs:\n  playbook-verify:\n    name: Playbook verify\n    env:\n      NOTE: npx playbook verify\n    steps:\n      - name: pnpm playbook verify\n        run: echo done\n      - name: Run Playbook verify\n        uses: ./.github/actions/something\n`;
    expect(findWorkflowVerify(text)).toBeNull();
  });

  it('a command that only prints or commits the words', () => {
    const text = wrap('      - run: echo "run npx playbook verify"\n      - run: git commit -m "playbook verify"\n');
    expect(findWorkflowVerify(text)).toBeNull();
  });

  it('other Playbook commands (join --check, index, status) are not verify', () => {
    const text = wrap('      - run: npx playbook join --check\n      - run: npx playbook index\n      - run: npm run playbook:index\n');
    expect(findWorkflowVerify(text)).toBeNull();
  });

  it('a workflow that never runs on pull requests or pushes (schedule, workflow_dispatch only)', () => {
    const text = wrap('      - run: npx playbook verify\n', 'on:\n  schedule:\n    - cron: "0 3 * * *"\n  workflow_dispatch:\n');
    expect(findWorkflowVerify(text)).toBeNull();
  });

  it('YAML it cannot parse (tabs, unterminated quote) is "not found", never a throw', () => {
    expect(findWorkflowVerify('on: pull_request\njobs:\n\tbuild:\n\t\tsteps: []\n')).toBeNull();
    expect(findWorkflowVerify('on: pull_request\njobs:\n  b:\n    steps:\n      - run: "npx playbook verify\n')).toBeNull();
    expect(findWorkflowVerify('')).toBeNull();
    expect(findWorkflowVerify('just a string')).toBeNull();
  });
});

describe('findWorkflowVerify: a verify that cannot gate does not count (review of #117)', () => {
  const HEAD = 'on: [pull_request]\njobs:\n  j:\n';
  const job = (jobKeys: string, stepKeys: string, run = 'npx playbook verify') =>
    `${HEAD}${jobKeys}    runs-on: ubuntu-latest\n    steps:\n      - name: Gate\n${stepKeys}        run: ${run}\n`;

  it('control: the same workflow without any switch counts', () => {
    expect(findWorkflowVerify(job('', ''))).toEqual({ job: 'j', step: 'Gate' });
  });

  it.each([
    ['false', 'false'],
    ['${{ false }}', '${{ false }}'],
    ['${{false}}', '${{false}}'],
    ['single quoted', "'false'"],
    ['double quoted', '"false"'],
    ['quoted expression', '"${{ false }}"'],
    ['false with a trailing comment', 'false # keep this off for now'],
    ['${{ false }} with a trailing comment', '${{ false }}   # off']
  ])('a job with `if: %s` is switched off', (_label, condition) => {
    expect(findWorkflowVerify(job(`    if: ${condition}\n`, ''))).toBeNull();
  });

  it.each([
    ['false', 'false'],
    ['${{ false }}', '${{ false }}'],
    ['${{false}}', '${{false}}'],
    ['single quoted', "'false'"],
    ['double quoted', '"false"'],
    ['false with a trailing comment', 'false # off']
  ])('a step with `if: %s` is switched off', (_label, condition) => {
    expect(findWorkflowVerify(job('', `        if: ${condition}\n`))).toBeNull();
  });

  it('a switched-off step does not hide a live verify step after it, nor a live job after a dead one', () => {
    const text = `${HEAD}    steps:\n      - if: false\n        run: npx playbook verify\n      - name: live\n        run: pnpm playbook verify\n  k:\n    if: \${{ false }}\n    steps:\n      - run: npx playbook verify\n`;
    expect(findWorkflowVerify(text)).toEqual({ job: 'j', step: 'live' });
  });

  it.each([
    ['always()', 'always()'],
    ['a github expression', "github.event_name == 'pull_request'"],
    ['a wrapped expression', "${{ github.event_name == 'pull_request' }}"],
    ['a repository variable', '${{ vars.RUN_VERIFY }}'],
    ['a matrix value', "${{ matrix.os == 'ubuntu-latest' }}"],
    ['true', 'true'],
    ['not-false text', '${{ false || github.ref == \'refs/heads/main\' }}']
  ])('a real condition (%s) still counts, on the job and on the step', (_label, condition) => {
    expect(findWorkflowVerify(job(`    if: ${condition}\n`, ''))).toMatchObject({ job: 'j' });
    expect(findWorkflowVerify(job('', `        if: ${condition}\n`))).toMatchObject({ job: 'j' });
  });

  it.each([
    ['npx playbook verify || true', 'npx playbook verify || true'],
    ['pnpm playbook verify || :', '"pnpm playbook verify || :"'],
    ['npx playbook verify || exit 0', 'npx playbook verify || exit 0'],
    ['trailing || true after flags', 'npx playbook verify --json || true'],
    ['wrapped in bash -c', 'bash -c "npx playbook verify || true"'],
    ['in a subshell', '(npx playbook verify || true)'],
    ['on its own line of a block', '|\n          npm ci\n          npx playbook verify || true\n          npm test'],
    ['negated with !', '|\n          ! npx playbook verify'],
    ['negated with ! in a quoted scalar', '"! npx playbook verify"'],
    ['negated after then', '|\n          if true; then ! pnpm playbook verify; fi'],
    ['negated inside bash -c', 'bash -c "! npx playbook verify"'],
    ['sent to the background with a trailing &', 'npx playbook verify &'],
    ['backgrounded, then another command', '|\n          npx playbook verify &\n          npm test'],
    ['backgrounded on one line', 'npx playbook verify & npm test'],
    ['--help after verify', 'npx playbook verify --help'],
    ['-h after verify', 'pnpm playbook verify -h'],
    ['--help before verify', 'npx playbook --help verify'],
    ['--help through the bridge', 'node scripts/playbook-runtime.mjs verify --help'],
    ['--help through the script alias', 'npm run playbook:verify -- --help']
  ])('%s cannot fail the step', (_label, run) => {
    expect(findWorkflowVerify(job('', '', run))).toBeNull();
  });

  it.each([
    ['|| exit 1', 'npx playbook verify || exit 1'],
    ['|| echo and exit', 'npx playbook verify || { echo failed; exit 1; }'],
    ['&& next', 'npx playbook verify && echo ok'],
    ['; true after (set -e still stops on a failure)', 'npx playbook verify; true'],
    ['verify as the fallback of another command', 'npm ci || npx playbook verify'],
    ['a failing-capable verify next to a swallowed other command', '|\n          npm test || true\n          npx playbook verify'],
    ['stderr merged into stdout (2>&1 is a redirection, not a background &)', 'npx playbook verify --json 2>&1'],
    ['output redirected with &>', 'npx playbook verify &> verify.log'],
    ['stderr redirected with >&2', 'npx playbook verify >&2'],
    ['a backgrounded other command before verify', '|\n          npm run serve &\n          npx playbook verify'],
    ['a help-looking word that is not a flag', 'npx playbook verify --json --out help.json']
  ])('a verify that can still fail the step counts: %s', (_label, run) => {
    expect(findWorkflowVerify(job('', '', run))).toMatchObject({ job: 'j' });
  });

  it.each([
    ['true', 'true'],
    ['${{ true }}', '${{ true }}'],
    ['${{true}}', '${{true}}'],
    ['single quoted', "'true'"],
    ['true with a trailing comment', 'true # advisory']
  ])('a step with `continue-on-error: %s` cannot fail the job', (_label, value) => {
    expect(findWorkflowVerify(job('', `        continue-on-error: ${value}\n`))).toBeNull();
  });

  it('a job with `continue-on-error: true` cannot fail the workflow', () => {
    expect(findWorkflowVerify(job('    continue-on-error: true\n', ''))).toBeNull();
  });

  it.each(['false', '${{ matrix.experimental }}', '${{ false }}'])('`continue-on-error: %s` leaves verify gating', (value) => {
    expect(findWorkflowVerify(job('', `        continue-on-error: ${value}\n`))).toMatchObject({ job: 'j' });
    expect(findWorkflowVerify(job(`    continue-on-error: ${value}\n`, ''))).toMatchObject({ job: 'j' });
  });

  it.each([
    ['<<EOF', 'cat <<EOF > notes.txt\n          npx playbook verify\n          EOF'],
    ["<<'EOF'", "cat <<'EOF' > notes.txt\n          npx playbook verify\n          EOF"],
    ['<<"EOF"', 'cat <<"EOF" > notes.txt\n          npx playbook verify\n          EOF'],
    ['<<-EOF', 'cat <<-EOF > notes.txt\n          npx playbook verify\n          EOF'],
    ['<< EOF with a space', 'cat << EOF > notes.txt\n          pnpm playbook verify\n          EOF'],
    ['a custom delimiter', 'cat <<NOTES > n.txt\n          npx playbook verify\n          NOTES'],
    ['an unterminated body', 'cat <<EOF > n.txt\n          npx playbook verify']
  ])('a here-document body (%s) is text, not a command', (_label, body) => {
    expect(findWorkflowVerify(job('', '', `|\n          ${body}\n`))).toBeNull();
  });

  it('a real verify after the here-document ends still counts, and `<<` inside quotes opens nothing', () => {
    const after = job('', '', '|\n          cat <<EOF > n.txt\n          hello\n          EOF\n          npx playbook verify');
    const quoted = job('', '', '|\n          echo "a <<EOF b"\n          npx playbook verify');
    const herestring = job('', '', '|\n          cat <<<"x"\n          npx playbook verify');
    expect(findWorkflowVerify(after)).toMatchObject({ job: 'j' });
    expect(findWorkflowVerify(quoted)).toMatchObject({ job: 'j' });
    expect(findWorkflowVerify(herestring)).toMatchObject({ job: 'j' });
  });
});

describe('findWorkflowVerify: YAML forms', () => {
  it.each([
    ['plain', '      - run: npx playbook verify --ci --json\n'],
    ['double quoted', '      - run: "npx playbook verify"\n'],
    ['single quoted', "      - run: 'npx playbook verify'\n"],
    ['literal block', '      - run: |\n          npm ci\n          npx playbook verify\n'],
    ['literal block, strip', '      - run: |-\n          npx playbook verify\n'],
    ['folded block', '      - run: >\n          npx playbook\n          verify\n'],
    ['key after other step keys', '      - name: Gate\n        if: always()\n        run: npx playbook verify\n'],
    ['plain scalar continued on the next line', '      - run: npm ci &&\n          npx playbook verify\n'],
    ['flow-mapping step', '      - { name: Gate, run: npx playbook verify }\n'],
    ['crlf line endings', '      - name: Gate\r\n        run: npx playbook verify\r\n'],
    ['steps list at the same indent as the key', '']
  ])('finds verify in a %s run', (label, steps) => {
    const text =
      label === 'steps list at the same indent as the key'
        ? 'on: [push]\njobs:\n  build:\n    steps:\n    - run: npx playbook verify\n'
        : `on: pull_request\njobs:\n  build:\n    runs-on: x\n    steps:\n${steps}`;
    expect(findWorkflowVerify(text)).toMatchObject({ job: 'build' });
  });

  it.each([
    ['scalar', 'on: pull_request\n'],
    ['flow list', 'on: [workflow_dispatch, pull_request]\n'],
    ['block list', 'on:\n  - push\n'],
    ['mapping', 'on:\n  push:\n    branches: [main]\n'],
    ['quoted key', '"on":\n  merge_group:\n'],
    ['reusable', 'on:\n  workflow_call:\n']
  ])('accepts %s triggers', (_label, on) => {
    expect(findWorkflowVerify(`${on}jobs:\n  a:\n    steps:\n      - run: pnpm playbook verify\n`)).toMatchObject({ job: 'a' });
  });

  it('keeps the job id (not the display name) and the first job in file order', () => {
    const text = 'on: push\njobs:\n  z-last:\n    steps:\n      - run: npx playbook verify\n  a-first:\n    name: Pretty\n    steps:\n      - run: npx playbook verify\n';
    expect(findWorkflowVerify(text)).toMatchObject({ job: 'z-last' });
  });

  it('a step with no name reports a null step', () => {
    expect(findWorkflowVerify('on: push\njobs:\n  a:\n    steps:\n      - run: npx playbook verify\n')).toEqual({ job: 'a', step: null });
  });
});

describe('commandRunsPlaybookVerify', () => {
  it.each([
    'playbook verify',
    'npx playbook verify --ci --json',
    'npx --no-install playbook verify',
    'npx --yes @fawxzzy/playbook-cli verify',
    'pnpm playbook verify --json',
    'pnpm exec playbook verify',
    'yarn playbook verify',
    'npm exec -- playbook verify',
    './node_modules/.bin/playbook verify',
    'node node_modules/.bin/playbook verify',
    'node scripts/playbook-runtime.mjs verify',
    'node ./ops/scripts/playbook/playbook-runtime.mjs verify --json',
    'npm run playbook:verify',
    'npm run playbook:verify -- --ci',
    'pnpm run playbook:verify',
    'pnpm playbook:verify',
    'yarn playbook:verify',
    'PLAYBOOK_BIN="$PWD/x/playbook" node ops/playbook-runtime.mjs verify',
    'cd app && npx playbook verify',
    'npm ci; npx playbook verify',
    'npm test | tee out.txt && pnpm playbook verify',
    'if [ -f x ]; then npx playbook verify; fi',
    'playbook.cmd verify'
  ])('yes: %s', (command) => {
    expect(commandRunsPlaybookVerify(command)).toBe(true);
  });

  it.each([
    'npm run verify',
    'npm run verify:engine',
    'pnpm verify',
    'node scripts/verify-static-steps.mjs',
    'node .github/scripts/assert-verify-jobs.mjs',
    'npx playbook join --check',
    'npx playbook index',
    'node scripts/playbook-runtime.mjs --install-official-fallback',
    'node scripts/playbook-runtime.mjs join --check',
    'npm run playbook:index',
    'echo npx playbook verify',
    'echo "playbook verify"',
    'git commit -m "playbook verify"',
    '# npx playbook verify',
    'npx playbook verify-something',
    'npx playbook --help',
    'npx playbook docs audit',
    ''
  ])('no: %s', (command) => {
    expect(commandRunsPlaybookVerify(command)).toBe(false);
  });

  // Each pair differs only in the token that stops verify from gating, so the "no" side cannot pass for another reason.
  it.each([
    ['! negation', '! npx playbook verify', 'npx playbook verify'],
    ['! after then', 'if true; then ! npx playbook verify; fi', 'if true; then npx playbook verify; fi'],
    ['trailing &', 'npx playbook verify &', 'npx playbook verify'],
    ['& before the next command', 'npx playbook verify & npm test', 'npx playbook verify && npm test'],
    ['--help', 'npx playbook verify --help', 'npx playbook verify --json'],
    ['-h', 'npx playbook verify -h', 'npx playbook verify -j'],
    ['--help=all', 'npx playbook verify --help=all', 'npx playbook verify --json=all'],
    ['--help on the script alias', 'npm run playbook:verify -- --help', 'npm run playbook:verify -- --json'],
    ['--help on the bridge', 'node scripts/playbook-runtime.mjs verify --help', 'node scripts/playbook-runtime.mjs verify --json']
  ])('cannot gate (%s), while the same line without it can', (_label, cannot, can) => {
    expect(commandRunsPlaybookVerify(cannot)).toBe(false);
    expect(commandRunsPlaybookVerify(can)).toBe(true);
  });

  it.each(['npx playbook verify 2>&1', 'npx playbook verify >&2', 'npx playbook verify &>verify.log', 'npx playbook verify <&0'])(
    'an & inside a redirection is not a background job: %s',
    (command) => {
      expect(commandRunsPlaybookVerify(command)).toBe(true);
    }
  );
});

// Re-review of #117 (P1): after `||` only a fallback that ENDS the step failing keeps verify gating. Every pair differs
// only in the fallback or the shell setting, so the "cannot" side fails for that reason alone.
describe('commandRunsPlaybookVerify: a fallback or shell setting that swallows the exit code (re-review of #117)', () => {
  it.each([
    ['|| echo', 'npx playbook verify || echo failed', 'npx playbook verify || exit 1'],
    ['|| echo ::warning::', 'npx playbook verify || echo "::warning::verify failed"', 'npx playbook verify || { echo "::warning::verify failed"; exit 1; }'],
    ['|| printf', 'npx playbook verify || printf x', 'npx playbook verify || false'],
    ['|| exit 0 vs exit 2', 'npx playbook verify || exit 0', 'npx playbook verify || exit 2'],
    ['|| exit 256 is 0', 'npx playbook verify || exit 256', 'npx playbook verify || exit 255'],
    ['bare exit is not modelled', 'npx playbook verify || exit', 'npx playbook verify || exit -1'],
    ['|| echo inside bash -c', 'bash -c "npx playbook verify || echo failed"', 'bash -c "npx playbook verify || exit 1"'],
    ['group that ends succeeding', 'npx playbook verify || { echo failed; true; }', 'npx playbook verify || { echo failed; false; }'],
    ['group whose exit is behind &&', 'npx playbook verify || { echo failed && exit 1; }', 'npx playbook verify || { echo failed; exit 1; }'],
    ['multi-line group', 'npx playbook verify || {\n  echo failed\n  echo done\n}', 'npx playbook verify || {\n  echo failed\n  exit 1\n}'],
    ['false, then || true', 'npx playbook verify || false || true', 'npx playbook verify || false || exit 1'],
    ['fallback run in the background', 'npx playbook verify || exit 1 &', 'npx playbook verify || exit 1'],
    ['&& with more commands after (bash -e ignores it)', 'npx playbook verify && echo ok\nnpm test', 'npx playbook verify && echo ok'],
    ['set +e before verify', 'set +e\nnpx playbook verify\nnpm test', 'set +e\nset -e\nnpx playbook verify\nnpm test'],
    ['set +o errexit', 'set +o errexit\nnpx playbook verify\nnpm test', 'set +o errexit\nnpm test\nnpx playbook verify'],
    ['pipe without pipefail', 'npx playbook verify | tee verify.log', 'set -o pipefail\nnpx playbook verify | tee verify.log'],
    ['pipe in bash -c', 'bash -c "npx playbook verify | tee log"', 'bash -eo pipefail -c "npx playbook verify | tee log"'],
    ['bash -c runs without -e', 'bash -c "npx playbook verify; echo done"', 'bash -ec "npx playbook verify; echo done"'],
    ['subshell', '(cd app && npx playbook verify)', 'cd app && npx playbook verify'],
    ['subshell in an || list', '(npx playbook verify; echo done) || true', 'npx playbook verify; echo done'],
    ['substitution with more commands', 'x=$(npx playbook verify; echo done)', 'npx playbook verify; echo done'],
    ['command substitution', 'echo "$(date)" $(npx playbook verify)', 'echo "$(date)"; npx playbook verify'],
    ['if block in an || list', 'if true; then npx playbook verify; fi || true', 'if true; then npx playbook verify; fi'],
    ['piped group', '{ npx playbook verify || exit 1; } | tee log', '{ npx playbook verify || exit 1; }']
  ])('cannot gate (%s), while the same line with a failing ending can', (_label, cannot, can) => {
    expect(commandRunsPlaybookVerify(cannot)).toBe(false);
    expect(commandRunsPlaybookVerify(can)).toBe(true);
  });

  it('the shell options passed in decide errexit and pipefail', () => {
    expect(commandRunsPlaybookVerify('npx playbook verify | tee log', { errexit: true, pipefail: true })).toBe(true);
    expect(commandRunsPlaybookVerify('npx playbook verify\nnpm test', { errexit: false, pipefail: false })).toBe(false);
    expect(commandRunsPlaybookVerify('npm test\nnpx playbook verify', { errexit: false, pipefail: false })).toBe(true);
  });
});

describe('findWorkflowVerify: the step shell and swallowed fallbacks (re-review of #117)', () => {
  const step = (run: string, keys = '', top = '', jobKeys = '') =>
    `on: [pull_request]\n${top}jobs:\n  ci:\n    runs-on: ubuntu-latest\n${jobKeys}    steps:\n      - name: Gate\n${keys}        run: ${run}\n`;

  it.each([
    ['|| echo failed', 'npx playbook verify || echo failed'],
    ['|| echo "::warning::..."', '|\n          npx playbook verify || echo "::warning::Playbook verify failed"'],
    ['|| printf x', "npx playbook verify || printf 'x'"],
    ['bash -c with || echo', 'bash -c "npx playbook verify || echo failed"'],
    ['a pipe without pipefail under the default shell', 'npx playbook verify | tee verify.log']
  ])('a ci.yml with %s does not count, also with CRLF line endings', (_label, run) => {
    const text = step(run);
    expect(findWorkflowVerify(text)).toBeNull();
    expect(findWorkflowVerify(text.split('\n').join('\r\n'))).toBeNull();
  });

  it('the CRLF control: the same ci.yml with || exit 1 counts', () => {
    const text = step('|\n          npx playbook verify || exit 1\n          npm test');
    expect(findWorkflowVerify(text)).toMatchObject({ job: 'ci' });
    expect(findWorkflowVerify(text.split('\n').join('\r\n'))).toMatchObject({ job: 'ci' });
  });

  it.each([
    ['step shell: bash (pipefail on)', '        shell: bash\n', '', ''],
    ['job defaults.run.shell: bash', '', '', '    defaults:\n      run:\n        shell: bash\n'],
    ['workflow defaults.run.shell: bash', '', 'defaults:\n  run:\n    shell: bash\n', ''],
    ['custom bash -eo pipefail {0}', "        shell: 'bash -eo pipefail {0}'\n", '', '']
  ])('a piped verify counts with %s', (_label, keys, top, jobKeys) => {
    expect(findWorkflowVerify(step('npx playbook verify | tee verify.log', keys, top, jobKeys))).toMatchObject({ job: 'ci' });
    expect(findWorkflowVerify(step('npx playbook verify | tee verify.log', '        shell: sh\n', top, jobKeys))).toBeNull();
  });

  it.each([
    ['pwsh', '        shell: pwsh\n'],
    ['python', '        shell: python\n'],
    ['cmd', '        shell: cmd\n'],
    ['custom bash without -e', "        shell: 'bash {0}'\n"]
  ])('a step with shell %s is not modelled (or runs without -e) and does not count with a later command', (_label, keys) => {
    expect(findWorkflowVerify(step('|\n          npx playbook verify\n          npm test', keys))).toBeNull();
    expect(findWorkflowVerify(step('|\n          npx playbook verify\n          npm test'))).toMatchObject({ job: 'ci' });
  });
});

const toPlain = (value: unknown): unknown =>
  value instanceof Map ? Object.fromEntries([...value].map(([key, entry]) => [key, toPlain(entry)])) : Array.isArray(value) ? value.map(toPlain) : value;

describe('parseWorkflowYaml', () => {
  it('parses nested maps, lists, block scalars and flow collections', () => {
    const parsed = toPlain(parseWorkflowYaml('a: 1\nb:\n  - x\n  - k: v\n    n: [1, "two", {z: 3}]\nc: |\n  line1\n\n  line2\nd: >-\n  folded\n  text\ne: \'it\'\'s\'\n'));
    expect(parsed).toEqual({ a: '1', b: ['x', { k: 'v', n: ['1', 'two', { z: '3' }] }], c: 'line1\n\nline2\n', d: 'folded text', e: "it's" });
  });
});

describe('findVerifyWorkflow (directory scan)', () => {
  const makeRepo = (files: Record<string, string>): string => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'playbook-wfverify-'));
    for (const [file, content] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
      fs.writeFileSync(path.join(dir, file), content);
    }
    return dir;
  };

  it('returns the first workflow (by file name) that runs verify, with its repo-relative path', () => {
    const repo = makeRepo({ '.github/workflows/b.yml': MAZER, '.github/workflows/a.yaml': ATLAS, '.github/workflows/c.txt': MAZER });
    expect(findVerifyWorkflow(repo)).toEqual({ file: '.github/workflows/a.yaml', job: 'playbook-verify', step: 'Run Playbook verify' });
  });

  it('skips excluded paths, non-workflow files and a missing directory', () => {
    const repo = makeRepo({ '.github/workflows/playbook-verify.yml': ATLAS, '.github/workflows/readme.md': MAZER });
    expect(findVerifyWorkflow(repo, { exclude: ['.github/workflows/playbook-verify.yml'] })).toBeNull();
    expect(findVerifyWorkflow(makeRepo({ 'x.txt': '' }))).toBeNull();
  });
});

describe('findWorkflowVerify: file encoding', () => {
  it('reads a workflow that starts with a byte order mark and one with CRLF line endings', () => {
    const text = 'name: CI\non:\n  pull_request:\njobs:\n  ci:\n    steps:\n      - run: npx playbook verify\n';
    const bom = String.fromCharCode(0xfeff);
    expect(findWorkflowVerify(bom + text)).toMatchObject({ job: 'ci' });
    expect(findWorkflowVerify(text.split('\n').join('\r\n'))).toMatchObject({ job: 'ci' });
  });
});
