export type PlaybookConfig = {
  version: 1;
  docs: {
    notesPath: string;
    architecturePath: string;
    governancePath: string;
    checklistPath: string;
  };
  analyze: {
    detectors: string[];
  };
  plugins: string[];
  verify: {
    policy: {
      rules: string[];
    };
    local: {
      enabled: boolean;
      scriptName: string;
      fallbackScriptName: string | null;
      command: string | null;
    };
    rules: {
      requireNotesOnChanges: Array<{
        whenChanged: string[];
        mustTouch: string[];
      }>;
      /** Opt-in: files matching `globs` may only be added in a diff, never modified, renamed or deleted. */
      migrationsAppendOnly: Array<{
        globs: string[];
      }>;
      /** Opt-in: when a changed file matches `inputs`, a changed file must also match `outputs`. */
      generatedFilesInSync: Array<{
        inputs: string[];
        outputs: string[];
        regenerate?: string;
      }>;
      /** Opt-in: an added file matching `tests` (and no `covered` glob) must be listed in one of the `registries`. */
      requireTestRegistration: Array<{
        tests: string[];
        registries: string[];
        covered?: string[];
      }>;
      /** Opt-in: each entry names a JSON emulation harness manifest that must be complete and point at real repo paths. */
      requireEmulationHarness: Array<{
        manifest: string;
        /** Opt-in (default false): also require a fresh, green emulation-receipt.v1. */
        requireReceipt?: boolean;
        /** Repo-relative receipt path (default .playbook/emulation-receipt.json). */
        receipt?: string;
        /** Git pathspecs for UI source; a change there after the receipt's appSha makes it stale (default: whole repo). */
        uiPaths?: string[];
      }>;
      /**
       * Opt-in: each entry names an agent instructions file (default AGENTS.md) whose generated Playbook block
       * must match this config (see docs/AGENT_ENTRY.md; `playbook join --write` refreshes it).
       */
      requireAgentEntry: Array<{
        /** Repo-relative path of the agent instructions file. Default `AGENTS.md`. */
        file?: string;
        /** How agents invoke the CLI in this repo, for example `pnpm playbook`. Default `npx playbook`. */
        command?: string;
      }>;
    };
  };
  /**
   * Opt-in repository-index layout. Absent by default (no default value), so `playbook index` keeps its
   * src/workspace module detection unless a repository sets it. See docs/REFERENCE/index-module-roots.md.
   */
  index?: {
    /** Repo-relative folder globs; each matched folder becomes a module (replaces src/workspace module detection). */
    moduleRoots?: string[];
    /** Repo-relative folder globs for test folders, mapped to modules by folder name or mirrored path. */
    testRoots?: string[];
  };
  /**
   * Opt-in: finds a new variant that copied a declared core instead of reusing it with config only. Absent by default.
   * Run by the verify rule requireCoreReuse and by scripts/core-reuse-check.mjs (same implementation). See docs/REFERENCE/verify-rules.md.
   */
  coreReuse?: {
    /** Required: an explicit true or false. A missing or non-boolean value fails verify as config-invalid; it never switches the rule off. */
    enabled: boolean;
    /** Git ref the diff is taken against. Default origin/main. */
    base?: string;
    cores: Array<{ id: string; paths: string[]; description?: string }>;
    /** Globs where new variant code may appear. Default: everything outside the core paths. */
    watch?: string[];
    /** Globs never checked. Default: tests, specs, .d.ts. */
    ignore?: string[];
    patterns?: Array<{ id: string; pathRegex?: string; identRegex?: string; flags?: string; message: string; core?: string }>;
    /** minTokenJaccard (default 0.6): shared normalized words. minShapeJaccard (default 0.85): code shape with every name, string and number ignored. */
    similarity?: { minTokenJaccard?: number; minShapeJaccard?: number };
    /** Repo-relative JSON file of { file, reason, owner, expires } entries. Default docs/core-reuse-justifications.json. */
    justifications?: string;
  };
  memory: {
    pressurePolicy: {
      budgetBytes: number;
      budgetFiles: number;
      budgetEvents: number;
      watermarks: {
        warm: number;
        pressure: number;
        critical: number;
      };
      hysteresis: number;
    };
  };
};

export const defaultConfig: PlaybookConfig = {
  version: 1,
  docs: {
    notesPath: 'docs/PLAYBOOK_NOTES.md',
    architecturePath: 'docs/ARCHITECTURE.md',
    governancePath: 'docs/PROJECT_GOVERNANCE.md',
    checklistPath: 'docs/PLAYBOOK_CHECKLIST.md'
  },
  analyze: {
    detectors: ['nextjs', 'supabase', 'tailwind']
  },
  plugins: [],
  verify: {
    policy: {
      rules: ['protected-doc.governance']
    },
    local: {
      enabled: true,
      scriptName: 'verify:local',
      fallbackScriptName: null,
      command: null
    },
    rules: {
      requireNotesOnChanges: [
        {
          whenChanged: ['src/**', 'app/**', 'server/**', 'supabase/**'],
          mustTouch: ['docs/PLAYBOOK_NOTES.md']
        }
      ],
      migrationsAppendOnly: [],
      generatedFilesInSync: [],
      requireTestRegistration: [],
      requireEmulationHarness: [],
      requireAgentEntry: []
    }
  },
  memory: {
    pressurePolicy: {
      budgetBytes: 50 * 1024 * 1024,
      budgetFiles: 2000,
      budgetEvents: 5000,
      watermarks: {
        warm: 0.65,
        pressure: 0.85,
        critical: 1
      },
      hysteresis: 0.05
    }
  }
};
