import fs from 'node:fs';
import path from 'node:path';

/**
 * Detector behind `playbook join`'s "CI already runs verify" decision (docs/commands/join.md, "Existing CI").
 *
 * Rule (deterministic, no network, no shell): a workflow under `.github/workflows/*.yml|*.yaml` runs Playbook verify
 * when (1) it triggers on pull_request, pull_request_target, push, merge_group or workflow_call (path/branch filters
 * are not inspected), and (2) a step of one of its jobs has a `run:` value with a SHELL COMMAND that is Playbook verify:
 *   - `playbook verify`, also through `npx`, `pnpm`, `pnpm exec`, `yarn`, `npm exec`, `bunx`, a `.bin/` path or `node <path>/playbook`
 *   - `node <path>/playbook-runtime.mjs verify` (the pinned-runtime bridge the consumer repos vendor)
 *   - the script alias `npm|pnpm|yarn run playbook:verify`
 * Only parsed `run:` values count. Comments, names, env values, `uses:` steps, `echo`/`git commit` text, here-document
 * bodies, other Playbook commands (`join --check`, `index`) and a repo's own `npm run verify` never do. A verify that
 * cannot gate does not count either: a job or step with a literal-false `if:` (`false`, `${{ false }}`) or a literal
 * `continue-on-error: true`; a `||` fallback that does not end the step failing (`|| true`, `|| :`, `|| exit 0`,
 * `|| echo failed`, `|| printf x`: only `|| exit <non-zero>`, `|| false` and a `{ ...; exit 1; }` group keep it gating);
 * `verify && x` followed by more commands (bash `-e` ignores a failure there); a negated `! playbook verify`; a
 * backgrounded `playbook verify &`; a piped `playbook verify | tee` without pipefail (read from the step's `shell:`,
 * `defaults.run.shell` and `set -o pipefail`); a verify after `set +e` that is not the script's last command; a verify
 * inside `( ... )` or `$( ... )`; a step whose `shell:` is not bash or sh; and a verify line with `--help` / `-h`.
 * YAML it cannot parse is "not found", which keeps the old behavior: join generates the workflow. When in doubt the
 * detector says "cannot gate": join then writes a workflow that may duplicate an existing one, the safe direction.
 * Still counted although they may not gate (join then skips the file: the unsafe direction, judged too costly to model;
 * listed in docs/commands/join.md "Limits"): a workflow_call-only file nobody calls, `pull_request` with
 * `types: [closed]` only, branch/path filters, `if:` expressions that are false only at run time, a `trap`, and a
 * Windows job whose default shell is pwsh (`runs-on` is not read).
 */

type YamlValue = string | null | YamlValue[] | Map<string, YamlValue>;

type Line = { indent: number; text: string; raw: string; tabIndent: boolean };

const fail = (reason: string): never => {
  throw new Error(`workflow yaml: ${reason}`);
};

const toLines = (source: string): Line[] => {
  const out: Line[] = [];
  let started = false;
  for (const raw of source.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const tabIndent = /^ *\t/.test(raw);
    const text = raw.trim();
    if (raw === '---' || raw.startsWith('--- ')) {
      if (started) break;
      started = true;
      continue;
    }
    if (raw === '...') break;
    if (text !== '' && !text.startsWith('#')) started = true;
    out.push({ indent: raw.length - raw.trimStart().length, text, raw, tabIndent });
  }
  return out;
};

/** Cuts a ` #` comment from a plain value; a value that starts with a quote ends at its closing quote. */
const stripComment = (value: string): { text: string; commented: boolean } => {
  const v = value.trim();
  const quote = v[0];
  let from = 0;
  if (quote === '"' || quote === "'") {
    for (let i = 1; i < v.length; i += 1) {
      if (quote === '"' && v[i] === '\\') i += 1;
      else if (v[i] === quote) {
        if (quote === "'" && v[i + 1] === "'") i += 1;
        else {
          from = i + 1;
          break;
        }
      }
    }
  }
  const match = /(^|\s)#/.exec(v.slice(from));
  if (!match) return { text: v, commented: false };
  return { text: v.slice(0, from + match.index).trim(), commented: true };
};

/** Splits `key: rest` (plain or quoted key). Returns null when the text is not a mapping entry. */
const splitKey = (text: string): { key: string; rest: string } | null => {
  if (text.startsWith('[') || text.startsWith('{') || text.startsWith('- ') || text === '-') return null;
  if (text.startsWith('"') || text.startsWith("'")) {
    const quote = text[0]!;
    for (let i = 1; i < text.length; i += 1) {
      if (quote === '"' && text[i] === '\\') i += 1;
      else if (text[i] === quote) {
        if (quote === "'" && text[i + 1] === "'") i += 1;
        else {
          const after = text.slice(i + 1);
          if (after === ':' || after.startsWith(': ') || after.startsWith(':\t')) {
            return { key: unquoteText(text.slice(0, i + 1)), rest: after.slice(1).trim() };
          }
          return null;
        }
      }
    }
    return null;
  }
  const match = /^([^\s#][^#]*?):(?:\s+(.*))?$/.exec(text);
  if (!match) return null;
  return { key: match[1]!.trim(), rest: (match[2] ?? '').trim() };
};

const unquoteText = (token: string): string => {
  const quote = token[0];
  const body = token.slice(1, -1);
  if (quote === "'") return body.replace(/''/g, "'");
  return body.replace(/\\(.)/g, (_all, ch: string) => ({ n: '\n', t: '\t', r: '\r', '"': '"', '\\': '\\', '/': '/', ' ': ' ', '0': '\0' }[ch] ?? ch));
};

type Flow = { value: YamlValue; end: number };

/** Minimal flow collections: [a, "b", {k: v}] with nesting; scalars stay strings. */
const parseFlow = (s: string, start: number): Flow => {
  let i = start;
  const skip = (): void => {
    for (;;) {
      while (i < s.length && /\s/.test(s[i]!)) i += 1;
      if (s[i] === '#' && (i === 0 || /\s/.test(s[i - 1]!))) {
        while (i < s.length && s[i] !== '\n') i += 1;
      } else return;
    }
  };
  const scalar = (inMap: boolean): string => {
    skip();
    const quote = s[i];
    if (quote === '"' || quote === "'") {
      const begin = i;
      i += 1;
      for (; i < s.length; i += 1) {
        if (quote === '"' && s[i] === '\\') i += 1;
        else if (s[i] === quote) {
          if (quote === "'" && s[i + 1] === "'") i += 1;
          else break;
        }
      }
      if (i >= s.length) fail('unterminated quote in flow collection');
      i += 1;
      return unquoteText(s.slice(begin, i));
    }
    const begin = i;
    while (i < s.length && !',]}'.includes(s[i]!) && !(inMap && s[i] === ':' && (i + 1 >= s.length || /[\s,\]}]/.test(s[i + 1]!)))) i += 1;
    return s.slice(begin, i).replace(/\s+/g, ' ').trim();
  };
  const node = (): YamlValue => {
    skip();
    if (s[i] === '[') {
      i += 1;
      const list: YamlValue[] = [];
      for (;;) {
        skip();
        if (s[i] === ']') {
          i += 1;
          return list;
        }
        list.push(node());
        skip();
        if (s[i] === ',') i += 1;
        else if (s[i] !== ']') fail('bad flow sequence');
      }
    }
    if (s[i] === '{') {
      i += 1;
      const map = new Map<string, YamlValue>();
      for (;;) {
        skip();
        if (s[i] === '}') {
          i += 1;
          return map;
        }
        const key = scalar(true);
        skip();
        let value: YamlValue = null;
        if (s[i] === ':') {
          i += 1;
          skip();
          value = s[i] === ',' || s[i] === '}' ? null : node();
        }
        map.set(key, value);
        skip();
        if (s[i] === ',') i += 1;
        else if (s[i] !== '}') fail('bad flow mapping');
      }
    }
    const text = scalar(false);
    return text === '' ? null : text;
  };
  const value = node();
  return { value, end: i };
};

const bracketDepth = (text: string): number => {
  let depth = 0;
  let quote = '';
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    if (quote) {
      if (quote === '"' && ch === '\\') i += 1;
      else if (ch === quote) quote = '';
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '#' && (i === 0 || /\s/.test(text[i - 1]!))) {
      while (i < text.length && text[i] !== '\n') i += 1;
    } else if (ch === '[' || ch === '{') depth += 1;
    else if (ch === ']' || ch === '}') depth -= 1;
  }
  return depth;
};

class YamlReader {
  private i = 0;
  constructor(private readonly lines: Line[]) {}

  private structural(line: Line): Line {
    if (line.tabIndent) fail(`tab in indentation near "${line.text.slice(0, 40)}"`);
    return line;
  }

  /** Index of the next line that carries structure (not blank, not a comment-only line). */
  private nextIndex(from = this.i): number {
    let j = from;
    while (j < this.lines.length && (this.lines[j]!.text === '' || this.lines[j]!.text.startsWith('#'))) j += 1;
    return j;
  }

  parseDocument(): YamlValue {
    const j = this.nextIndex();
    if (j >= this.lines.length) return null;
    this.i = j;
    const value = this.parseNode(this.structural(this.lines[j]!).indent);
    if (this.nextIndex() < this.lines.length) fail('content after the document ended (indentation mismatch)');
    return value;
  }

  private parseNode(indent: number): YamlValue {
    const line = this.lines[this.i]!;
    if (line.text === '-' || line.text.startsWith('- ')) return this.parseSeq(indent);
    if (splitKey(line.text)) return this.parseMap(indent);
    this.i += 1;
    return this.parseInline(line.text, indent - 1);
  }

  private parseSeq(indent: number): YamlValue {
    const list: YamlValue[] = [];
    for (;;) {
      const j = this.nextIndex();
      if (j >= this.lines.length) break;
      const line = this.structural(this.lines[j]!);
      if (line.indent !== indent || !(line.text === '-' || line.text.startsWith('- '))) break;
      this.i = j;
      const rest = line.text === '-' ? '' : line.text.slice(2);
      const offset = line.text === '-' ? 1 : 2 + (line.text.slice(2).length - line.text.slice(2).trimStart().length);
      const restText = rest.trim();
      if (restText === '' || restText.startsWith('#')) {
        this.i += 1;
        const k = this.nextIndex();
        if (k < this.lines.length && this.lines[k]!.indent > indent) {
          this.i = k;
          list.push(this.parseNode(this.structural(this.lines[k]!).indent));
        } else list.push(null);
        continue;
      }
      if (restText.startsWith('-  ') || restText === '-' || restText.startsWith('- ') || splitKey(restText)) {
        // `- key: v` / `- - x`: the item content continues on following lines at the column of its first character.
        this.lines[j] = { ...line, indent: indent + offset, text: restText, raw: line.raw };
        list.push(this.parseNode(indent + offset));
        continue;
      }
      this.i += 1;
      list.push(this.parseInline(restText, indent));
    }
    return list;
  }

  private parseMap(indent: number): YamlValue {
    const map = new Map<string, YamlValue>();
    for (;;) {
      const j = this.nextIndex();
      if (j >= this.lines.length) break;
      const line = this.structural(this.lines[j]!);
      if (line.indent !== indent) {
        if (line.indent > indent) fail(`unexpected indentation near "${line.text.slice(0, 40)}"`);
        break;
      }
      const entry = splitKey(line.text);
      if (!entry) {
        if (line.text === '-' || line.text.startsWith('- ')) break;
        fail(`expected "key: value" near "${line.text.slice(0, 40)}"`);
      }
      const { key, rest } = entry!;
      this.i = j + 1;
      const value = this.parseMapValue(rest, indent);
      if (key !== '__proto__') map.set(key, value);
    }
    return map;
  }

  private parseMapValue(rest: string, indent: number): YamlValue {
    const inline = stripComment(rest);
    if (inline.text === '') {
      const k = this.nextIndex();
      if (k >= this.lines.length) return null;
      const next = this.lines[k]!;
      if (next.indent > indent) {
        this.i = k;
        return this.parseNode(this.structural(next).indent);
      }
      if (next.indent === indent && (next.text === '-' || next.text.startsWith('- '))) {
        this.i = k;
        return this.parseSeq(indent);
      }
      return null;
    }
    const block = /^([|>])([+-]?)([1-9]?)([+-]?)$/.exec(inline.text);
    if (block) return this.readBlockScalar(indent, block[1] === '>', (block[2] || block[4]) as '' | '+' | '-');
    return this.parseInline(rest, indent);
  }

  /** Scalar / flow / quoted value that starts on the current text and may continue on lines indented deeper than `parent`. */
  private parseInline(text: string, parent: number): YamlValue {
    const first = text.trim();
    if (first.startsWith('[') || first.startsWith('{')) {
      let joined = first;
      while (bracketDepth(joined) > 0 && this.i < this.lines.length) {
        joined += `\n${this.lines[this.i]!.text}`;
        this.i += 1;
      }
      if (bracketDepth(joined) !== 0) fail('unterminated flow collection');
      return parseFlow(joined, 0).value;
    }
    if (first.startsWith('"') || first.startsWith("'")) return this.readQuoted(first);
    if (/^[&*!]/.test(first)) fail('anchors, aliases and tags are not supported');
    const { text: plain, commented } = stripComment(first);
    let value = plain;
    if (!commented) {
      for (;;) {
        const line = this.lines[this.i];
        if (!line || line.text === '' || line.text.startsWith('#') || line.indent <= parent) break;
        const piece = stripComment(line.text);
        value += ` ${piece.text}`;
        this.i += 1;
        if (piece.commented) break;
      }
    }
    return value === '' || value === '~' || value === 'null' ? null : value;
  }

  private readQuoted(first: string): string {
    const quote = first[0]!;
    let source = first;
    for (;;) {
      let end = -1;
      for (let k = 1; k < source.length; k += 1) {
        if (quote === '"' && source[k] === '\\') k += 1;
        else if (source[k] === quote) {
          if (quote === "'" && source[k + 1] === "'") k += 1;
          else {
            end = k;
            break;
          }
        }
      }
      if (end >= 0) return foldQuoted(quote, source.slice(0, end + 1));
      const line = this.lines[this.i];
      if (!line) return fail('unterminated quoted scalar');
      source += `\n${line.raw.trim()}`;
      this.i += 1;
    }
  }

  private readBlockScalar(parent: number, folded: boolean, chomp: '' | '+' | '-'): string {
    const body: string[] = [];
    let blockIndent = -1;
    while (this.i < this.lines.length) {
      const line = this.lines[this.i]!;
      if (line.text === '') {
        body.push('');
        this.i += 1;
        continue;
      }
      if (blockIndent < 0) {
        if (line.indent <= parent) break;
        blockIndent = line.indent;
      }
      if (line.indent < blockIndent) break;
      body.push(line.raw.slice(blockIndent).replace(/\s+$/, ''));
      this.i += 1;
    }
    let trailing = 0;
    while (body.length > 0 && body[body.length - 1] === '') {
      body.pop();
      trailing += 1;
    }
    // Blank lines before the next key belong to the scalar only under keep (`+`); they are not content otherwise.
    let content = folded ? foldBlock(body) : body.join('\n');
    if (chomp === '+') content += '\n'.repeat(trailing + (body.length > 0 ? 1 : 0));
    else if (chomp === '') content += body.length > 0 ? '\n' : '';
    return content;
  }
}

const foldQuoted = (quote: string, token: string): string => {
  const pieces = token.split('\n');
  let out = '';
  let pendingBreak = 0;
  for (const [index, piece] of pieces.entries()) {
    const part = index === 0 ? piece : piece.trim();
    if (index > 0 && part === '' && index < pieces.length - 1) {
      pendingBreak += 1;
      continue;
    }
    if (index > 0) out += pendingBreak > 0 ? '\n'.repeat(pendingBreak) : ' ';
    pendingBreak = 0;
    out += part;
  }
  return unquoteText(out);
};

/** Folded block scalar: adjacent lines join with a space, a blank line is a newline, more-indented lines keep their break. */
const foldBlock = (body: string[]): string => {
  let out = '';
  for (const [index, line] of body.entries()) {
    if (index === 0) {
      out = line;
      continue;
    }
    const previous = body[index - 1]!;
    if (line === '') out += '\n';
    else if (previous === '') out += line;
    else if (/^\s/.test(line) || /^\s/.test(previous)) out += `\n${line}`;
    else out += ` ${line}`;
  }
  return out;
};

/** Parses the block-YAML subset GitHub workflows use. Maps are `Map`s (file order kept), scalars are strings, empty is null. Throws on anything else. */
export const parseWorkflowYaml = (source: string): YamlValue => new YamlReader(toLines(source)).parseDocument();

// ---- shell command recognition ---------------------------------------------------------------------------------

const SEPARATORS = new Set(['&&', '||', ';', '|', '&', '(', ')']);

/** The `<<[-]WORD` here-document opener on a line (quotes around WORD allowed), ignoring `<<` inside quotes and `<<<`. */
const heredocOpener = (line: string): { delimiter: string; stripTabs: boolean } | null => {
  let quote = '';
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i]!;
    if (quote) {
      if (quote === '"' && ch === '\\') i += 1;
      else if (ch === quote) quote = '';
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '\\') i += 1;
    else if (ch === '#' && (i === 0 || /\s/.test(line[i - 1]!))) return null;
    else if (ch === '<' && line[i + 1] === '<' && line[i + 2] !== '<' && line[i - 1] !== '<') {
      const match = /^<<(-?)\s*(?:'([^'\s]+)'|"([^"\s]+)"|\\?([A-Za-z_][\w.-]*))/.exec(line.slice(i));
      return match ? { delimiter: (match[2] ?? match[3] ?? match[4])!, stripTabs: match[1] === '-' } : null;
    }
  }
  return null;
};

/** Drops here-document bodies (`cat <<EOF ... EOF`): their lines are data, never commands. An unterminated body runs to the end, as in bash. */
const withoutHeredocBodies = (text: string): string => {
  const out: string[] = [];
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i += 1) {
    out.push(lines[i]!);
    const opener = heredocOpener(lines[i]!);
    if (!opener) continue;
    for (i += 1; i < lines.length; i += 1) {
      const candidate = lines[i]!.replace(/\r$/, '');
      if ((opener.stripTabs ? candidate.replace(/^\t+/, '') : candidate) === opener.delimiter) break;
    }
  }
  return out.join('\n');
};

/** `depth` counts the `(` still open around the command: a subshell `( ... )` or a command substitution `$( ... )`. */
type ShellCommand = { words: string[]; after: string; depth: number };

/** Quote-aware split of a shell script into commands: words (quotes removed, comments dropped) and the separator that follows. */
const shellCommands = (script: string): ShellCommand[] => {
  const text = withoutHeredocBodies(script.replace(/\\\r?\n/g, ' '));
  const commands: ShellCommand[] = [];
  let words: string[] = [];
  let word: string | null = null;
  let depth = 0;
  const endWord = (): void => {
    if (word !== null) words.push(word);
    word = null;
  };
  const endCommand = (after = '\n'): void => {
    endWord();
    if (words.length > 0) commands.push({ words, after, depth });
    words = [];
    if (after === '(') depth += 1;
    if (after === ')') depth = Math.max(0, depth - 1);
  };
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    if (ch === "'" ) {
      const close = text.indexOf("'", i + 1);
      const end = close < 0 ? text.length : close;
      word = (word ?? '') + text.slice(i + 1, end);
      i = end;
    } else if (ch === '"') {
      let j = i + 1;
      let chunk = '';
      for (; j < text.length && text[j] !== '"'; j += 1) {
        if (text[j] === '\\' && j + 1 < text.length) j += 1;
        chunk += text[j];
      }
      word = (word ?? '') + chunk;
      i = j;
    } else if (ch === '\\' && i + 1 < text.length) {
      word = (word ?? '') + text[i + 1];
      i += 1;
    } else if (ch === '#' && word === null) {
      while (i < text.length && text[i] !== '\n') i += 1;
      endCommand();
    } else if (ch === '\n') endCommand();
    else if (/\s/.test(ch)) endWord();
    else {
      const two = text.slice(i, i + 2);
      const op = two === '&&' || two === '||' ? two : ch;
      // `&` inside a redirection (`2>&1`, `>&2`, `&>file`, `<&3`) is part of a word, not "run in the background".
      const redirectAmp = op === '&' && (text[i - 1] === '>' || text[i - 1] === '<' || text[i + 1] === '>');
      if (SEPARATORS.has(op) && !redirectAmp) {
        endCommand(op);
        i += op.length - 1;
      } else word = (word ?? '') + ch;
    }
  }
  endCommand();
  return commands;
};

const PREFIXES = new Set(['then', 'do', 'else', '!', 'time', 'exec', 'command', 'env', 'sudo', 'corepack', '{']);
const MANAGERS = new Set(['npm', 'pnpm', 'yarn', 'bun']);
const SHELLS = new Set(['bash', 'sh', 'zsh', 'dash']);

const baseName = (word: string): string => word.replace(/\\/g, '/').split('/').pop()!.toLowerCase();
const isPlaybookBin = (word: string): boolean =>
  /^playbook(\.(cmd|exe|ps1|js|mjs|cjs))?$/.test(baseName(word)) ||
  /^@[\w.-]+\/playbook(-cli)?(@[\w.^~<>=*-]+)?$/.test(word) ||
  /^playbook(-cli)?@[\w.^~<>=*-]+$/.test(word);
const isRuntimeBridge = (word: string): boolean => /^playbook-runtime\.(mjs|js|cjs)$/.test(baseName(word));
const isFlag = (word: string): boolean => word.startsWith('-');

/** The first non-flag word after `from` must be `verify` (`--json verify` and `verify --json` both pass, `verify-x` does not). */
const verifyFollows = (words: string[], from: number): boolean => {
  for (let i = from; i < words.length; i += 1) {
    if (isFlag(words[i]!)) continue;
    return words[i] === 'verify';
  }
  return false;
};

const skipFlags = (words: string[], from: number): number => {
  let i = from;
  while (i < words.length && isFlag(words[i]!)) i += 1;
  return i;
};

/** `--help` / `-h` anywhere on a verify command line prints usage and exits 0: it never checks the repo. */
const isHelpFlag = (word: string): boolean => word === '--help' || word === '-h' || word.startsWith('--help=');

/**
 * A verify command that can fail its step. `! playbook verify` inverts the exit code (and `bash -e` never stops on a
 * negated command) and `playbook verify --help` exits 0 without checking: both cannot gate. A backgrounded
 * `playbook verify &` is judged by the caller from the separator.
 */
const commandIsVerify = (input: string[]): boolean => {
  let words = input;
  let negated = false;
  while (words.length > 0 && (/^[A-Za-z_][A-Za-z0-9_]*=/.test(words[0]!) || PREFIXES.has(words[0]!))) {
    if (words[0] === '!') negated = true;
    words = words.slice(1);
  }
  if (words.length === 0 || negated) return false;
  const head = baseName(words[0]!).replace(/\.(cmd|exe)$/, '');
  if (SHELLS.has(head)) {
    // `bash -c "..."` is a new shell: no errexit and no pipefail unless its own flags (`-e`, `-o pipefail`) turn them on.
    const flagIndex = words.findIndex((word, index) => index > 0 && /^-[a-z]*c[a-z]*$/.test(word));
    if (flagIndex <= 0 || words[flagIndex + 1] === undefined) return false;
    const options = applySetFlags(words.slice(0, flagIndex + 1), { errexit: false, pipefail: false });
    return commandRunsPlaybookVerify(words[flagIndex + 1]!, options);
  }
  return !words.some(isHelpFlag) && invokesVerify(words, head);
};

const invokesVerify = (words: string[], head: string): boolean => {
  if (isPlaybookBin(words[0]!)) return verifyFollows(words, 1);
  if (head === 'npx' || head === 'pnpx' || head === 'bunx') {
    const at = skipFlags(words, 1);
    return at < words.length && isPlaybookBin(words[at]!) && verifyFollows(words, at + 1);
  }
  if (MANAGERS.has(head)) {
    let at = skipFlags(words, 1);
    if (['run', 'run-script'].includes(words[at] ?? '')) return words[skipFlags(words, at + 1)] === 'playbook:verify';
    if (words[at] === 'playbook:verify') return true;
    if (['exec', 'dlx', 'x'].includes(words[at] ?? '')) at = skipFlags(words, at + 1);
    return at < words.length && isPlaybookBin(words[at]!) && verifyFollows(words, at + 1);
  }
  if (head === 'node' || head === 'nodejs') {
    const at = skipFlags(words, 1);
    return at < words.length && (isRuntimeBridge(words[at]!) || isPlaybookBin(words[at]!)) && verifyFollows(words, at + 1);
  }
  return false;
};

/** The shell options that decide whether a failing command fails the step: `-e` (errexit) and `-o pipefail`. */
export type ShellOptions = { errexit: boolean; pipefail: boolean };

/** GitHub's default `run:` shell on Linux and macOS is `bash -e {0}`: errexit on, pipefail off. */
const DEFAULT_SHELL: ShellOptions = { errexit: true, pipefail: false };

/** Applies `set`-style flags (`-e`, `+e`, `-o pipefail`, `-eo pipefail`, `+o errexit`) from `words[1..]`; other words are skipped. */
const applySetFlags = (words: string[], start: ShellOptions): ShellOptions => {
  const options = { ...start };
  for (let k = 1; k < words.length; k += 1) {
    const word = words[k]!;
    if (word === '--' || word === '-') break;
    if (!/^[-+][A-Za-z]+$/.test(word)) continue;
    const on = word[0] === '-';
    for (const flag of word.slice(1)) {
      if (flag === 'e') options.errexit = on;
      if (flag === 'o') {
        k += 1;
        if (words[k] === 'errexit') options.errexit = on;
        if (words[k] === 'pipefail') options.pipefail = on;
      }
    }
  }
  return options;
};

/** `exit N` with N not 0 modulo 256 ends the shell with a failing code. A bare `exit` or `exit $?` is not modelled. */
const exitsNonZero = (words: string[]): boolean =>
  words[0] === 'exit' && words.length === 2 && /^-?\d+$/.test(words[1]!) && ((Number(words[1]) % 256) + 256) % 256 !== 0;
const isFalse = (words: string[]): boolean => words[0] === 'false';
const CLOSERS = new Set(['fi', 'done', 'esac', '}']);
const isCloser = (words: string[]): boolean => words.length === 1 && CLOSERS.has(words[0]!);
const ENDS_LIST = new Set([';', '\n']);

/**
 * One operand of an `&&` / `||` list starting at `start`: a simple command, a pipeline, or a `{ ...; }` group.
 * `kind` says what running it does once verify has failed: `exit` ends the shell with a failing code, `fail` leaves a
 * failing status (`false`, a group whose last command is `false`), `other` may succeed (and so throws the code away).
 * A group counts only when its commands are joined by `;` or newlines; anything richer is `other`. Null: cannot read it.
 */
const readOperand = (commands: ShellCommand[], start: number): { end: number; kind: 'exit' | 'fail' | 'other' } | null => {
  const first = commands[start];
  if (!first) return null;
  if (first.words[0] !== '{') {
    let end = start;
    while (commands[end]?.after === '|') end += 1;
    if (!commands[end]) return null;
    if (end !== start) return { end, kind: 'other' };
    return { end, kind: exitsNonZero(first.words) ? 'exit' : isFalse(first.words) ? 'fail' : 'other' };
  }
  let kind: 'exit' | 'fail' | 'other' = 'other';
  let plain = true;
  for (let at = start; at < commands.length; at += 1) {
    const words = at === start ? first.words.slice(1) : commands[at]!.words;
    if (at !== start && isCloser(words) && words[0] === '}') return { end: at, kind: plain ? kind : 'other' };
    if (words[0] === '{') return null;
    if (words.length > 0 && kind !== 'exit') kind = exitsNonZero(words) ? 'exit' : isFalse(words) ? 'fail' : 'other';
    if (!ENDS_LIST.has(commands[at]!.after)) plain = false;
  }
  return null;
};

/**
 * Whether verify at `index` failing makes the step fail. Verify's own and-or list is walked as bash runs it once
 * verify has failed: an `||` operand must end the shell (`exit 1`) or keep the status failing (`false`), anything
 * else after `||` (`true`, `echo`, `printf`, ...) throws the code away; an `&&` operand is skipped. Then errexit stops
 * the step when the failing command was the last operand of the list (bash ignores `-e` for the others); without that
 * the step fails only when nothing but closing keywords (`fi`, `done`, `}`) follows. When in doubt: cannot gate.
 */
const verifyFailureFailsStep = (commands: ShellCommand[], index: number, options: ShellOptions): boolean => {
  if (commands[index]!.depth > 0) return false; // in a subshell or `$( ... )`: the operators around it are not modelled
  let at = index;
  if (commands[at]!.after === '|') {
    if (!options.pipefail) return false; // without pipefail a pipeline reports its LAST command, not verify
    while (commands[at]?.after === '|') at += 1;
    if (!commands[at]) return false;
  }
  let lastOperandFailed = true;
  let exits = false;
  while (!exits) {
    const separator = commands[at]!.after;
    if (separator !== '||' && separator !== '&&') {
      if (!ENDS_LIST.has(separator)) return false; // `&` (background) or a stray paren
      break;
    }
    const operand = readOperand(commands, at + 1);
    if (!operand) return false;
    if (separator === '||') {
      if (operand.kind === 'other') return false;
      exits = operand.kind === 'exit';
      lastOperandFailed = true;
    } else lastOperandFailed = false;
    at = operand.end;
    if (exits && !ENDS_LIST.has(commands[at]!.after) && commands[at]!.after !== '&&' && commands[at]!.after !== '||') return false;
  }
  // A closer joined by an operator or a pipe (`fi || true`, `} | tee`) wraps verify in a list bash does not stop on (a
  // piped group is even a subshell, so its `exit 1` ends only that subshell).
  const rest = commands.slice(at + 1);
  if (rest.some((command) => isCloser(command.words) && !ENDS_LIST.has(command.after))) return false;
  if (exits || (options.errexit && lastOperandFailed)) return true;
  return rest.every((command) => isCloser(command.words));
};

/**
 * True when a command in a `run:` script is Playbook verify that can fail the step (see the rule at the top of this file).
 * `options` is the shell the script runs in (default: GitHub's `bash -e {0}`); `set -e`, `set +e` and `set -o pipefail`
 * lines before verify update it. `playbook verify || true` (also `|| echo failed`, `|| exit 0`) cannot fail the step, nor
 * can a backgrounded `playbook verify &` or a piped `playbook verify | tee` without pipefail.
 */
export const commandRunsPlaybookVerify = (script: string, options: ShellOptions = DEFAULT_SHELL): boolean => {
  const commands = shellCommands(script);
  let state = options;
  return commands.some((command, index) => {
    let words = command.words;
    while (words.length > 0 && PREFIXES.has(words[0]!) && words[0] !== '!') words = words.slice(1);
    if (command.depth === 0 && words[0] === 'set') state = applySetFlags(words, state);
    if (command.after === '&' || !commandIsVerify(command.words)) return false;
    return verifyFailureFailsStep(commands, index, state);
  });
};

// ---- workflow analysis -----------------------------------------------------------------------------------------

const GATING_EVENTS = new Set(['pull_request', 'pull_request_target', 'push', 'merge_group', 'workflow_call']);

const workflowEvents = (on: YamlValue | undefined): string[] => {
  if (typeof on === 'string') return [on];
  if (Array.isArray(on)) return on.filter((entry): entry is string => typeof entry === 'string');
  if (on instanceof Map) return [...on.keys()];
  return [];
};

/** `${{ x }}` -> `x`; anything else is returned trimmed. Comments are already cut by the YAML reader. */
const expressionBody = (value: string): string => /^\$\{\{([\s\S]*)\}\}$/.exec(value.trim())?.[1]?.trim() ?? value.trim();

/** A literal `false` (`false`, `'false'`, `${{ false }}`, `${{false}}`): the job or step never runs. Real expressions (vars, matrix, event_name) are not literals. */
const isLiteralFalse = (value: YamlValue | undefined): boolean => typeof value === 'string' && expressionBody(value) === 'false';

/** A literal `true` for `continue-on-error`: a failing step does not fail the job. `${{ matrix.x }}` and the like are not literals. */
const isLiteralTrue = (value: YamlValue | undefined): boolean => typeof value === 'string' && expressionBody(value) === 'true';

/** A job or step that can never run (literal-false `if:`) or can never fail its job (literal `continue-on-error: true`). */
const isSwitchedOff = (node: Map<string, YamlValue>): boolean => isLiteralFalse(node.get('if')) || isLiteralTrue(node.get('continue-on-error'));

/** `defaults: run: shell:` of a workflow or a job, when it is a plain string. */
const defaultShell = (node: Map<string, YamlValue> | undefined): string | undefined => {
  const run = node?.get('defaults') instanceof Map ? (node.get('defaults') as Map<string, YamlValue>).get('run') : undefined;
  const shell = run instanceof Map ? run.get('shell') : undefined;
  return typeof shell === 'string' ? shell : undefined;
};

/**
 * The options a step's `shell:` runs its script with (GitHub docs, "jobs.<job_id>.steps[*].shell"): none is `bash -e {0}`,
 * `bash` is `bash --noprofile --norc -eo pipefail {0}`, `sh` is `sh -e {0}`, and a custom `bash ... {0}` / `sh ... {0}`
 * line has its own flags. Null for any other shell (pwsh, powershell, cmd, python, ...): its rules are not modelled.
 */
const shellOptionsFor = (shell: string | undefined): ShellOptions | null => {
  if (shell === undefined) return DEFAULT_SHELL;
  const words = shell.trim().split(/\s+/);
  if (words.length === 1 && words[0] === 'bash') return { errexit: true, pipefail: true };
  if (words.length === 1 && words[0] === 'sh') return DEFAULT_SHELL;
  if (!SHELLS.has(baseName(words[0]!)) || !words.includes('{0}')) return null;
  return applySetFlags(words, { errexit: false, pipefail: false });
};

export type WorkflowVerifyMatch ={ job: string; step: string | null };
export type VerifyWorkflowHit = WorkflowVerifyMatch & { file: string };

/** The first job step (file order) that runs Playbook verify in a workflow that triggers on PRs or pushes; null otherwise. */
export const findWorkflowVerify = (text: string): WorkflowVerifyMatch | null => {
  let doc: YamlValue;
  try {
    doc = parseWorkflowYaml(text);
  } catch {
    return null;
  }
  if (!(doc instanceof Map) || !workflowEvents(doc.get('on')).some((event) => GATING_EVENTS.has(event))) return null;
  const jobs = doc.get('jobs');
  if (!(jobs instanceof Map)) return null;
  for (const [job, definition] of jobs) {
    if (!(definition instanceof Map) || isSwitchedOff(definition)) continue;
    const steps = definition.get('steps');
    if (!Array.isArray(steps)) continue;
    for (const step of steps) {
      if (!(step instanceof Map) || isSwitchedOff(step)) continue;
      const run = step.get('run');
      const stepShell = step.get('shell');
      const shell = shellOptionsFor(typeof stepShell === 'string' ? stepShell : stepShell == null ? (defaultShell(definition) ?? defaultShell(doc)) : '?');
      if (typeof run === 'string' && shell !== null && commandRunsPlaybookVerify(run, shell)) {
        const name = step.get('name');
        return { job, step: typeof name === 'string' ? name : null };
      }
    }
  }
  return null;
};

export const WORKFLOWS_DIR = '.github/workflows';

/** Scans `.github/workflows/*.yml|*.yaml` (file-name order, top level only, as GitHub reads them). `exclude` holds repo-relative POSIX paths. */
export const findVerifyWorkflow = (repoRoot: string, options: { exclude?: string[] } = {}): VerifyWorkflowHit | null => {
  const directory = path.join(repoRoot, ...WORKFLOWS_DIR.split('/'));
  if (!fs.existsSync(directory)) return null;
  const excluded = new Set(options.exclude ?? []);
  const names = fs
    .readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.ya?ml$/i.test(entry.name))
    .map((entry) => entry.name)
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  for (const name of names) {
    const file = `${WORKFLOWS_DIR}/${name}`;
    if (excluded.has(file)) continue;
    const match = findWorkflowVerify(fs.readFileSync(path.join(directory, name), 'utf8'));
    if (match) return { file, ...match };
  }
  return null;
};
