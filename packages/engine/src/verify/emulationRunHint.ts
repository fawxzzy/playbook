import { playthroughRunCommand } from '../agentEntry/agentEntry.js';
import { isNonEmptyString, isObject } from './emulationPaths.js';

/** Longest command Playbook will print inside a finding. Longer ones are named by manifest path instead. */
export const EMULATION_RUN_COMMAND_MAX_LENGTH = 300;

/**
 * What a receipt finding can say about running the playthrough, read from the repo's own manifest:
 * - `command`: one printable line, shown verbatim (`playthrough.command`, else `node <playthrough.script>`).
 * - `unprintable`: the manifest declares a playthrough but the line is multi-line, holds control characters or is
 *   over {@link EMULATION_RUN_COMMAND_MAX_LENGTH}; the finding points at the manifest instead.
 * - `none`: the manifest names neither field; the finding keeps its generic text.
 */
export type EmulationRunHint =
  | { kind: 'command'; command: string; manifest: string; uiPaths: string[] }
  | { kind: 'unprintable'; manifest: string; uiPaths: string[] }
  | { kind: 'none'; manifest: string; uiPaths: string[] };

/** True for C0/C1 control characters and the Unicode line and paragraph separators (anything that is not plain printable text). */
const hasControlCharacter = (value: string): boolean =>
  Array.from(value).some((char) => {
    const code = char.charCodeAt(0);
    return code <= 0x1f || (code >= 0x7f && code <= 0x9f) || code === 0x2028 || code === 0x2029;
  });

const isPrintableOneLine = (value: string): boolean => value.length <= EMULATION_RUN_COMMAND_MAX_LENGTH && !hasControlCharacter(value);

/**
 * Picks the command that produces the receipt. Order: a non-empty `playthrough.command` wins; else
 * `playthrough.script` becomes `node <script>` for .js/.mjs/.cjs and is named alone otherwise (no guessed
 * interpreter). Playbook never executes the result. A tolerant reader: a missing or malformed manifest is `none`.
 */
export const emulationRunHint = (manifest: unknown, manifestPath: string, uiPaths: readonly string[] = []): EmulationRunHint => {
  const base = { manifest: manifestPath.replace(/\\/g, '/'), uiPaths: [...uiPaths] };
  const playthrough = isObject(manifest) && isObject(manifest.playthrough) ? manifest.playthrough : undefined;
  if (!playthrough) return { kind: 'none', ...base };

  let candidate: string | null = null;
  if (isNonEmptyString(playthrough.command)) {
    candidate = playthrough.command;
  } else if (isNonEmptyString(playthrough.script)) {
    candidate = playthroughRunCommand(playthrough.script.trim().replace(/\\/g, '/'));
  }
  if (candidate === null) return { kind: 'none', ...base };
  return isPrintableOneLine(candidate) && candidate.trim().length > 0
    ? { kind: 'command', command: candidate.trim(), ...base }
    : { kind: 'unprintable', ...base };
};

/**
 * The fix text for a receipt finding whose remedy is "run the playthrough again".
 * `lead` is what to repair first (may be empty); `generic` is the unchanged text used when the manifest names no command.
 * With a command the hint ends on the bare command so it can be copied as is.
 */
export const emulationRerunFix = (hint: EmulationRunHint | undefined, lead: string, generic: string): string => {
  if (!hint || hint.kind === 'none') return generic;
  if (hint.kind === 'unprintable') return `${generic} (See playthrough in ${hint.manifest}.)`;
  const under = hint.uiPaths.length > 0 ? ` under ${hint.uiPaths.join(', ')}` : '';
  const order = `A later commit${under} makes the receipt stale again. Run in THIS worktree, after your last commit${under} and before verify: ${hint.command}`;
  return lead ? `${lead} ${order}` : order;
};
