export const requireCoreReuseRule = {
    id: 'requireCoreReuse',
    description: 'Fail when a newly added file looks like a second copy of a declared core instead of reusing it with config.',
    check: ({ failure }) => failure.id === 'requireCoreReuse',
    policy: {
        id: 'requireCoreReuse',
        description: 'Require a new mode, screen or variant to reuse the existing core with config only, not copy it.'
    },
    explanation: 'A new mode or variant of an existing feature (for example a Daily mode of an Endless game) must reuse the real engine, screen, renderer and board sizing with config values. A second generator, a second screen or a copied function drifts from the real thing and the result does not match the spec. The rule only looks at files added or renamed into place versus the diff base: a path or declared identifier that matches a configured pattern, or a file or function whose normalized token set is at least minTokenJaccard similar to a core file, is a finding. A justification entry (file, reason, owner, expires) suppresses a file until it expires.',
    remediation: [
        'Reuse the named core with config only: pass the variant values into the existing code.',
        'If a separate implementation is truly needed, add { file, reason, owner, expires } to the justifications file; it stops suppressing on the expires date.',
        'Keep the coreReuse block in playbook.config.json (cores, watch, patterns) current when the core moves.'
    ]
};
//# sourceMappingURL=requireCoreReuseRule.js.map