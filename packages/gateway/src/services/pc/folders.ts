/**
 * The folders on the user's PC that LEO may work in.
 *
 * Only the settings page adds folders; there is deliberately no tool for it.
 */

import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { realpathNearestExistingAncestor } from '@ownpilot/core/tools';
import { getOwnPilotRoot } from '@ownpilot/core/security';
import { settingsRepo } from '../../db/repositories/settings/index.js';
import { getDataPaths } from '../../paths/index.js';

const MAX_FOLDERS = 20;
const settingKey = (userId: string) => `pc_folders:${userId}`;

const fold = (p: string) => (process.platform === 'win32' ? p.toLowerCase() : p);

export function samePath(a: string, b: string): boolean {
  return fold(a) === fold(b);
}

/** True when `child` is `parent` or anything below it. Both must be absolute. */
export function isWithin(child: string, parent: string): boolean {
  const root = parent.endsWith(path.sep) ? parent : parent + path.sep;
  return samePath(child, parent) || fold(child).startsWith(fold(root));
}

const SECRET_FOLDER = /^\.(ssh|gnupg|aws|azure|kube)$/i;
const SECRET_FILE =
  /^(\.env(\..+)?|.+\.env|.*\.(pem|key|pfx|p12|jks|keystore|kdbx?|ppk)|id_(rsa|dsa|ecdsa|ed25519)|\.npmrc|\.pypirc|[._]netrc|\.pgpass|\.git-credentials|\.htpasswd|credentials(\.\w+)?|client_secret.*\.json|service[-_]?account.*\.json|secrets?\.\w+|passwords?\.\w+|login data|wallet\.dat)$/i;
const SECRET_TEMPLATE = /^\.env\.(example|sample|template)$/i;

/** Password and key files, recognised by name. */
export function isSecretPath(target: string): boolean {
  const parts = target.split(/[\\/]+/).filter(Boolean);
  // Windows ignores trailing dots and spaces: ".env." opens ".env".
  const name = (parts.at(-1) ?? '').replace(/[. ]+$/, '');
  return (
    parts.some((p) => SECRET_FOLDER.test(p)) ||
    (SECRET_FILE.test(name) && !SECRET_TEMPLATE.test(name))
  );
}

/** Folders that hold the system, other programs' data, or LEO itself. */
async function protectedFolders(): Promise<string[]> {
  const env = process.env;
  const candidates = [
    getOwnPilotRoot(),
    getDataPaths().root,
    ...(process.platform === 'win32'
      ? [
          env.SystemRoot,
          env.ProgramFiles,
          env['ProgramFiles(x86)'],
          env.ProgramData,
          env.APPDATA,
          env.LOCALAPPDATA,
        ]
      : ['/etc', '/usr', '/bin', '/sbin', '/lib', '/var', '/boot', '/dev', '/proc', '/sys']),
    // Contains AppData, browser profiles and keys.
    path.join(os.homedir(), '.ssh'),
  ].filter((p): p is string => !!p);
  return Promise.all(candidates.map(realpathNearestExistingAncestor));
}

/** Why a folder cannot be chosen, or null when it can. `real` must have its links resolved. */
export async function folderProblem(real: string): Promise<string | null> {
  if (path.parse(real).root === real) return 'Choose a folder, not a whole drive.';
  if (real.startsWith('\\\\')) return 'Network folders are not supported.';
  if (isSecretPath(real)) return 'That folder holds passwords or keys.';
  for (const blocked of await protectedFolders()) {
    if (isWithin(real, blocked) || isWithin(blocked, real)) {
      return "That folder holds Windows, program data or LEO's own files. Choose a smaller folder, such as Documents.";
    }
  }
  return null;
}

/** Tells the model which folders it may use; empty when there are none. */
function pcFoldersSection(userId: string): string {
  const folders = listPcFolders(userId);
  if (folders.length === 0) return '';
  return [
    '',
    '',
    "## The user's PC folders",
    "You may work in these folders on the user's own PC:",
    ...folders.map((f) => `- \`${f}\``),
    'Always use full paths. Read with list_directory, search_files and read_file. Change with ' +
      'write_file, edit_file, copy_file, move_file, create_directory and delete_file. Run commands ' +
      'with run_command, which works even when code execution is disabled.',
    'You already know these, so call them without searching first: ' +
      'use_tool("list_directory", {path}), use_tool("read_file", {path}), ' +
      'use_tool("write_file", {path, content}), use_tool("run_command", {command, folder}).',
    'LEO shows the user every change and command to approve, so call the tool directly instead of ' +
      'asking in chat first. If one is not approved, do not try another way.',
  ].join('\n');
}

/** Names the tools, so models call them without searching first. */
const APPS_SECTION =
  process.platform === 'win32'
    ? "\n\n## The user's apps\nYou can use Windows apps on the user's PC: " +
      'use_tool("open_app", {app}), use_tool("read_app", {app}), ' +
      'use_tool("use_app", {app, steps: [{do: "click", name}, {do: "type", name, text}, {do: "keys", keys}]}). ' +
      'You already know these, so do not search first. LEO asks the user by itself when needed. ' +
      'Websites need the Chrome tools.'
    : '';

/** The system prompt with the current folders in it, replacing any earlier list. */
export function withPcFoldersPrompt(prompt: string, userId: string): string {
  const rest = prompt.replace(
    /\n\n## The user's (?:PC folders|apps)[\s\S]*?(?=\n\n## [^#]|$)/g,
    ''
  );
  // Later sections are rebuilt for every message, so an addition at the end would be lost.
  const at = rest.indexOf('\n\n## Code Execution');
  const section = pcFoldersSection(userId) + APPS_SECTION;
  return at < 0 ? rest + section : rest.slice(0, at) + section + rest.slice(at);
}

export function listPcFolders(userId: string): string[] {
  const saved = settingsRepo.get<unknown>(settingKey(userId));
  return Array.isArray(saved) ? saved.filter((f): f is string => typeof f === 'string') : [];
}

/** Throws a message for the user when the folder cannot be added. */
export async function addPcFolder(userId: string, input: string): Promise<string[]> {
  // Explorer's "Copy as path" adds quotes.
  const typed = input.trim().replace(/^"(.*)"$/, '$1');
  if (!path.isAbsolute(typed) || typed.includes('\0')) {
    throw new Error('Enter the full path of the folder, for example C:\\Users\\you\\Documents.');
  }
  const real = await fs.realpath(typed).catch(() => null);
  if (!real || !(await fs.stat(real)).isDirectory()) throw new Error('That folder does not exist.');
  const problem = await folderProblem(real);
  if (problem) throw new Error(problem);

  const folders = listPcFolders(userId);
  if (folders.some((f) => samePath(f, real))) return folders;
  if (folders.length >= MAX_FOLDERS) throw new Error(`You can add up to ${MAX_FOLDERS} folders.`);
  const updated = [...folders, real];
  await settingsRepo.set(settingKey(userId), updated);
  return updated;
}

export async function removePcFolder(userId: string, folder: string): Promise<string[]> {
  const updated = listPcFolders(userId).filter((f) => !samePath(f, folder));
  await settingsRepo.set(settingKey(userId), updated);
  return updated;
}

/** True when a path is written as being in a chosen folder, before links are resolved. */
export function looksLikePcPath(target: unknown, userId: string): target is string {
  return (
    typeof target === 'string' &&
    path.isAbsolute(target) &&
    listPcFolders(userId).some((f) => isWithin(path.resolve(target), f))
  );
}

export interface PcPath {
  /** The chosen folder it is in */
  folder: string;
  /** The real location, with links resolved */
  real: string;
}

/** Resolve a path in a chosen folder, or throw a message saying why LEO may not use it. */
export async function resolvePcPath(target: string, userId: string): Promise<PcPath> {
  const full = path.resolve(target);
  // "file.txt:hidden" and ".env::$DATA" reach other data of the same file.
  if (target.includes('\0') || full.slice(path.parse(full).root.length).includes(':')) {
    throw new Error('That path is not allowed.');
  }
  const real = await realpathNearestExistingAncestor(full);
  for (const folder of listPcFolders(userId)) {
    if (!isWithin(real, folder)) continue;
    // The chosen folder itself may have been swapped for a link since it was added.
    if (!samePath(await realpathNearestExistingAncestor(folder), folder)) continue;
    if (await folderProblem(folder)) continue;
    if (isSecretPath(real) || isSecretPath(full)) {
      throw new Error(
        'LEO does not open password or key files. Tell the user to do this themselves.'
      );
    }
    return { folder, real };
  }
  throw new Error('That path is outside the folders the user chose.');
}
