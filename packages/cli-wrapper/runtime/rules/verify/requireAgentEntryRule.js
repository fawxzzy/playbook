export const requireAgentEntryRule = {
    id: 'requireAgentEntry',
    description: 'Fail when the generated Playbook agent entry block in AGENTS.md is missing or does not match playbook.config.json.',
    check: ({ failure }) => failure.id === 'requireAgentEntry',
    policy: {
        id: 'requireAgentEntry',
        description: 'Require one generated, current Playbook block in the agent instructions file so every agent reads the same commands and rules.'
    },
    explanation: 'Agents (Claude Code, Codex-style tools, Cursor and others) read AGENTS.md before they act. When the Playbook instructions there are written by hand they drift from the rules verify actually enforces, and agents skip the gate or run the wrong command. The block between the PLAYBOOK:AGENT_ENTRY markers is rendered only from playbook.config.json, so the rule can compare the committed block with a fresh render and fail on any difference. Text outside the markers belongs to the repo and is never compared or changed.',
    remediation: [
        'Run the command named in the fix (`<command> join --write`) to refresh the block between the markers.',
        'Commit the refreshed AGENTS.md in the same change as the config edit that made it stale.',
        'If the markers are broken, keep exactly one start line and one end line after it, then rerun join.'
    ]
};
//# sourceMappingURL=requireAgentEntryRule.js.map