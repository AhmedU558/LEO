import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { adoptLegacyEnv, leoAppFolderIn, leoFolderIn } from './legacy-names.js';

describe('adoptLegacyEnv', () => {
  it('renames old settings, keeps new ones and leaves others alone', () => {
    const env = { OWNPILOT_URL: 'old', OWNPILOT_KEY: 'old', LEO_KEY: 'new', PORT: '1' };
    adoptLegacyEnv(env as unknown as NodeJS.ProcessEnv);
    expect(env).toEqual({ LEO_URL: 'old', LEO_KEY: 'new', PORT: '1' });
  });
});

describe('data folders', () => {
  let base: string;
  beforeEach(() => {
    base = mkdtempSync(join(tmpdir(), 'leo-names-'));
  });
  afterEach(() => rmSync(base, { recursive: true, force: true }));

  it('copies the old folder once and never changes it', () => {
    mkdirSync(join(base, 'OwnPilot', 'credentials'), { recursive: true });
    writeFileSync(join(base, 'OwnPilot', 'credentials', 'key'), 'secret');

    const dir = leoAppFolderIn(base);
    expect(dir).toBe(join(base, 'LEO'));
    writeFileSync(join(dir, 'credentials', 'key'), 'changed');

    expect(leoAppFolderIn(base)).toBe(dir);
    expect(readFileSync(join(dir, 'credentials', 'key'), 'utf-8')).toBe('changed');
    expect(readFileSync(join(base, 'OwnPilot', 'credentials', 'key'), 'utf-8')).toBe('secret');
  });

  it('creates nothing when there is no old folder', () => {
    expect(leoFolderIn(base)).toBe(join(base, '.leo'));
    expect(existsSync(join(base, '.leo'))).toBe(false);
  });
});
