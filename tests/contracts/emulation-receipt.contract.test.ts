import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { PLAYBOOK_SCHEMA_PATHS } from '../../packages/contracts/src/index.js';

describe('emulation receipt contract', () => {
  it('registers the emulation receipt schema path', () => {
    expect(PLAYBOOK_SCHEMA_PATHS.emulationReceipt).toBe('packages/contracts/src/emulation-receipt.schema.json');
  });

  it('pins the emulation-receipt.v1 field set', () => {
    const schemaPath = path.resolve(process.cwd(), PLAYBOOK_SCHEMA_PATHS.emulationReceipt);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const schema = JSON.parse(fs.readFileSync(schemaPath, 'utf8')) as any;

    expect(schema.required).toEqual(['schema', 'appSha', 'createdAt', 'manifest', 'devices', 'scenarios', 'screenshots', 'cls', 'consoleErrors', 'exitStatus']);
    expect(schema.additionalProperties).toBe(false);
    expect(schema.properties.schema?.const).toBe('emulation-receipt.v1');
    expect(schema.properties.devices?.items?.required).toEqual(['name', 'category', 'engine', 'passed']);
    expect(schema.properties.screenshots?.items?.required).toEqual(['path', 'sha256']);
    expect(schema.properties.cls?.required).toEqual(['value', 'budget', 'passed']);
  });
});
