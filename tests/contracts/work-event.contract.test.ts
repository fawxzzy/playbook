import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { PLAYBOOK_SCHEMA_PATHS } from '../../packages/contracts/src/index.js';

describe('work event contract', () => {
  it('registers the work event schema path', () => {
    expect(PLAYBOOK_SCHEMA_PATHS.workEvent).toBe('packages/contracts/src/work-event.schema.json');
  });

  it('pins the work-event.v1 field set', () => {
    const schemaPath = path.resolve(process.cwd(), PLAYBOOK_SCHEMA_PATHS.workEvent);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const schema = JSON.parse(fs.readFileSync(schemaPath, 'utf8')) as any;

    expect(schema.required).toEqual(['schema', 'ts', 'repo', 'source', 'kind', 'key', 'detail', 'ref']);
    expect(schema.properties.schema?.const).toBe('work-event.v1');
    expect(Object.keys(schema.properties)).toEqual(schema.required);
  });
});
