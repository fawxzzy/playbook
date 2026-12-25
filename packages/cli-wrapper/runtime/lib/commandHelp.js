import { getCommandMetadata } from './commandMetadata.js';
/**
 * Help is answered by the dispatcher (main.ts), before any command runs.
 *
 * Root cause this guards against: each command parsed its own `--help`, so a command that forgot to
 * (analyze, plan, index, fix, ...) ran live, and every run, help included, wrote runtime telemetry.
 * The dispatcher now owns the decision; a command cannot opt out by forgetting.
 */
export const GLOBAL_OPTIONS_HELP = `Global options:
  --repo <path>               Target repository root for command execution
  --ci                        CI mode (deterministic, quiet unless errors)
  --format <text|json>        Output format (default text; verify also supports sarif)
  --json                      Alias for --format=json
  --out <path>                Write the JSON result as an artifact (any format; raw SARIF for verify --format sarif); an error for commands without one
  --quiet                     Suppress success output in text mode
  --explain                   Show why findings matter and how to fix them (text mode)
  --policy                    Enable policy enforcement mode for verify
  --help                      Show help
  --version                   Show version`;
/**
 * Commands whose own `--help` output is richer than the metadata help (option lists, subcommands).
 * For these the dispatcher still lets the command print its help, but only ever with the single argument
 * `--help` (so `memory promote --help` prints `memory` help and never reaches `promote`), with no runtime
 * telemetry cycle and a forced exit 0. Every other command gets `renderMetadataHelp`.
 * The table test in main.help.test.ts proves each member is side-effect free; adding a command here is opt-in,
 * so a new command defaults to the safe metadata help.
 */
export const COMMANDS_WITH_OWN_HELP = new Set([
    'init',
    'analyze-pr',
    'review-pr',
    'test-triage',
    'test-fix-plan',
    'test-autofix',
    'remediation-status',
    'failure',
    'rendezvous',
    'interop',
    'verify',
    'orchestrate',
    'execute',
    'cycle',
    'apply',
    'commit',
    'doctor',
    'ai',
    'changelog',
    'release',
    'ask',
    'route',
    'session',
    'patterns',
    'memory',
    'improve',
    'knowledge',
    'security',
    'telemetry',
    'policy',
    'agent',
    'observer',
    'receipt'
]);
export const renderMetadataHelp = (name) => {
    const metadata = getCommandMetadata(name);
    if (!metadata) {
        throw new Error(`No command metadata for "${name}"`);
    }
    const lines = [
        `Usage: playbook ${name} [options]`,
        '',
        metadata.description,
        '',
        `Category: ${metadata.category}`,
        `Example:  playbook ${metadata.exampleArgs}`,
        `Details:  docs/commands/${name}.md in the Playbook repository`,
        '',
        GLOBAL_OPTIONS_HELP
    ];
    return lines.join('\n');
};
//# sourceMappingURL=commandHelp.js.map