import { describe, expect, it } from 'vitest';
import { EMULATION_RUN_COMMAND_MAX_LENGTH, emulationRerunFix, emulationRunHint } from '../src/verify/emulationRunHint.js';

const MANIFEST = 'docs/emulation-harness.json';
/** Mazer's real shape: playthrough.command carries the flags, playthrough.script is the entry file. */
const MAZER_COMMAND = 'node scripts/test-harness/run.mjs --preset default --scenario all';
const mazer = { playthrough: { command: MAZER_COMMAND, script: 'scripts/test-harness/run.mjs', saves: ['screenshots'], checks: ['layout-shift', 'console-errors'] } };
const scriptOnly = { playthrough: { script: 'scripts/emulation/playthrough.mjs', saves: ['screenshots'], checks: ['layout-shift', 'console-errors'] } };

describe('emulationRunHint (command source order)', () => {
  it('prefers playthrough.command over playthrough.script (Mazer shape)', () => {
    expect(emulationRunHint(mazer, MANIFEST, ['src'])).toEqual({ kind: 'command', command: MAZER_COMMAND, manifest: MANIFEST, uiPaths: ['src'] });
  });

  it('falls back to `node <script>` for .js, .mjs and .cjs when there is no command', () => {
    expect(emulationRunHint(scriptOnly, MANIFEST)).toMatchObject({ kind: 'command', command: 'node scripts/emulation/playthrough.mjs' });
    for (const ext of ['js', 'cjs']) {
      expect(emulationRunHint({ playthrough: { script: `run.${ext}` } }, MANIFEST)).toMatchObject({ command: `node run.${ext}` });
    }
  });

  it('names a non-JavaScript script alone and never guesses an interpreter', () => {
    expect(emulationRunHint({ playthrough: { script: 'scripts\\play.ps1' } }, MANIFEST)).toMatchObject({ kind: 'command', command: 'scripts/play.ps1' });
    expect(emulationRunHint({ playthrough: { script: 'scripts/play.sh' } }, MANIFEST)).toMatchObject({ command: 'scripts/play.sh' });
  });

  it('an empty or non-string command falls through to the script', () => {
    expect(emulationRunHint({ playthrough: { command: '   ', script: 'a.mjs' } }, MANIFEST)).toMatchObject({ command: 'node a.mjs' });
    expect(emulationRunHint({ playthrough: { command: 7, script: 'a.mjs' } }, MANIFEST)).toMatchObject({ command: 'node a.mjs' });
  });

  it('neither field, no playthrough, or a bad manifest is `none`', () => {
    expect(emulationRunHint({ playthrough: { saves: [] } }, MANIFEST).kind).toBe('none');
    expect(emulationRunHint({}, MANIFEST).kind).toBe('none');
    expect(emulationRunHint(null, MANIFEST).kind).toBe('none');
    expect(emulationRunHint([], MANIFEST).kind).toBe('none');
    expect(emulationRunHint({ playthrough: 'x' }, MANIFEST).kind).toBe('none');
  });

  it('a multi-line, control-character or oversized command is `unprintable`, never printed', () => {
    for (const command of ['node a.mjs\nnode b.mjs', 'node a.mjs\r\nrm -rf x', 'node a.mjs\u0000', 'node a.mjs\u001b[31m', `node ${'x'.repeat(EMULATION_RUN_COMMAND_MAX_LENGTH)}`]) {
      expect(emulationRunHint({ playthrough: { command, script: 'a.mjs' } }, MANIFEST).kind).toBe('unprintable');
    }
    expect(emulationRunHint({ playthrough: { command: `n${'x'.repeat(EMULATION_RUN_COMMAND_MAX_LENGTH - 1)}` } }, MANIFEST).kind).toBe('command');
  });
});

describe('emulationRunHint (hostile text)', () => {
  it('rejects format and separator characters in a command (bidi override, zero-width space, line and paragraph separators)', () => {
    for (const code of [0x202e, 0x200b, 0x2028, 0x2029, 0x0085, 0x2066]) {
      const command = `node a.mjs${String.fromCodePoint(code)}b`;
      expect(emulationRunHint({ playthrough: { command } }, MANIFEST)).toMatchObject({ kind: 'unprintable' });
    }
  });

  it('a script path with whitespace or shell metacharacters is not turned into a command (generic text)', () => {
    for (const script of ['scripts/my run.MJS', 'a.mjs; rm -rf x', 'a`id`.mjs', 'a$(id).mjs', "it's.mjs", 'a&b.mjs']) {
      expect(emulationRunHint({ playthrough: { script } }, MANIFEST)).toMatchObject({ kind: 'none' });
    }
    expect(emulationRerunFix(emulationRunHint({ playthrough: { script: 'scripts/my run.MJS' } }, MANIFEST), 'lead', 'generic text')).toBe('generic text');
  });
});

describe('emulationRerunFix', () => {
  const generic = 'Re-run the playthrough on this commit so it writes a fresh receipt (docs/EMULATION_HARNESS.md).';

  it('with a command: lead, order advice naming uiPaths, and the bare command last', () => {
    const fix = emulationRerunFix(emulationRunHint(mazer, MANIFEST, ['src', 'public']), 'Fix the console errors.', generic);
    expect(fix).toBe(
      `Fix the console errors. A later commit under src, public makes the receipt stale again. Run in THIS worktree, after your last commit under src, public and before verify: ${MAZER_COMMAND}`
    );
    expect(fix.endsWith(MAZER_COMMAND)).toBe(true);
  });

  it('without uiPaths the advice drops the "under" clause (the whole repo is the UI)', () => {
    expect(emulationRerunFix(emulationRunHint(scriptOnly, MANIFEST), '', generic)).toBe(
      'A later commit makes the receipt stale again. Run in THIS worktree, after your last commit and before verify: node scripts/emulation/playthrough.mjs'
    );
  });

  it('with neither field the generic text is unchanged; with an unprintable command it points at the manifest', () => {
    expect(emulationRerunFix(emulationRunHint({ playthrough: {} }, MANIFEST), 'lead', generic)).toBe(generic);
    expect(emulationRerunFix(undefined, 'lead', generic)).toBe(generic);
    expect(emulationRerunFix(emulationRunHint({ playthrough: { command: 'a\nb' } }, MANIFEST), 'lead', generic)).toBe(`${generic} (See playthrough in ${MANIFEST}.)`);
  });
});
