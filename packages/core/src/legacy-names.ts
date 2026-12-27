/**
 * LEO used to be called OwnPilot. This is the one place that still knows the old
 * name, so settings and data saved under it keep working.
 */

import { cpSync, existsSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const OLD_PREFIX = 'OWNPILOT_';

/** The old name as it was written into other programs' settings and saved add-ons. */
export const LEGACY_NAME = 'ownpilot';

/** Turn settings named OWNPILOT_* into LEO_*. A LEO_* setting that is already there wins. */
export function adoptLegacyEnv(env: NodeJS.ProcessEnv = process.env): void {
  for (const [key, value] of Object.entries(env)) {
    if (!key.startsWith(OLD_PREFIX)) continue;
    env[`LEO_${key.slice(OLD_PREFIX.length)}`] ??= value;
    // Not left behind: secrets are kept from other programs by their LEO_ name.
    delete env[key];
  }
}

/**
 * The folder to use for `dir`. The first time, its contents are copied from
 * `oldDir`, which is never changed. If the copy fails, the old folder is used.
 */
export function adoptLegacyDir(dir: string, oldDir: string): string {
  if (existsSync(dir) || !existsSync(oldDir)) return dir;
  // Copied beside it first, so a copy that stops halfway is never taken for the data.
  const partial = `${dir}.copy-${process.pid}`;
  try {
    cpSync(oldDir, partial, { recursive: true, preserveTimestamps: true });
    renameSync(partial, dir);
    return dir;
  } catch {
    rmSync(partial, { recursive: true, force: true });
    return existsSync(dir) ? dir : oldDir;
  }
}

/** LEO's data folder inside `base`, such as the home folder. */
export function leoFolderIn(base: string): string {
  return adoptLegacyDir(join(base, '.leo'), join(base, `.${LEGACY_NAME}`));
}

/** LEO's data folder inside an application data folder, such as %LOCALAPPDATA%. */
export function leoAppFolderIn(base: string): string {
  return adoptLegacyDir(join(base, 'LEO'), join(base, 'OwnPilot'));
}

adoptLegacyEnv();
