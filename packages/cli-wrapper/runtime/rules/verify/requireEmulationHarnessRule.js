export const requireEmulationHarnessRule = {
    id: 'requireEmulationHarness',
    description: 'Fail when a configured emulation harness manifest is missing, malformed or incomplete.',
    check: ({ failure }) => failure.id === 'requireEmulationHarness',
    policy: {
        id: 'requireEmulationHarness',
        description: 'Require every app to declare an emulation harness so it can be tested on any device without a person.'
    },
    explanation: 'An app that cannot be driven by an agent on every device class (phones, tablet, desktop, Safari/WebKit, installed mode) can only be tested by hand, so regressions reach users first. The manifest declares a test mode that is off in production and grants nothing real, a state jump to any screen, a mock server that never writes live data, a device matrix and a scripted playthrough that saves screenshots and checks layout shift and console errors. The rule only reads the manifest and checks that the paths it names exist inside the repo; it never runs the harness.',
    remediation: [
        'Create or complete the manifest named in the fix (start from docs/templates/emulation-harness.example.json).',
        'Commit the files the manifest points at, and keep every path inside the repo.',
        'Keep testMode.grantsRealEffects and mockServer.writesLive set to false, and make the harness honour them.'
    ]
};
//# sourceMappingURL=requireEmulationHarnessRule.js.map