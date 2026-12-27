/**
 * LEO's file tools, for the folders the user chose on their PC.
 *
 * Reading is free. Every change shows the user exactly what will happen, and is
 * checked again after they approve. Paths outside those folders are not handled here.
 */

import { execFile } from 'node:child_process';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { promisify } from 'node:util';
import {
  isPathAllowedAsync,
  resolveFilePath,
  type ToolContext,
  type ToolExecutionResult,
  type ToolExecutor,
  type ToolRegistry,
} from '@ownpilot/core/tools';
import { getErrorMessage } from '@ownpilot/core/services';
import { ask, failed, inTurn, NOT_APPROVED, NOT_IN_CHAT, showHidden, userIsHere } from './ask.js';
import {
  isSecretPath,
  listPcFolders,
  looksLikePcPath,
  resolvePcPath,
  samePath,
  type PcPath,
} from './folders.js';

const MAX_TEXT_BYTES = 2 * 1024 * 1024;
/** A change the user cannot review in the dialog is refused, never cut short. */
const MAX_SHOWN = 40_000;
const MAX_LISTED = 200;

const READ_TOOLS = ['read_file', 'read_pdf', 'get_file_info', 'list_directory', 'search_files'];
const CHANGE_TOOLS = ['write_file', 'edit_file', 'delete_file', 'create_directory'];
const TWO_PATH_TOOLS = ['copy_file', 'move_file'];

type Args = Record<string, unknown>;

const done = (result: Record<string, unknown>): ToolExecutionResult => ({
  content: JSON.stringify({ success: true, ...result }),
});

const statOrNull = (p: string) => fs.lstat(p).catch(() => null);

/** Lines that change, with the unchanged start and end left out. */
export function describeChange(before: string, after: string): string {
  const a = before.split('\n');
  const b = after.split('\n');
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let end = 0;
  while (
    end < a.length - start &&
    end < b.length - start &&
    a[a.length - 1 - end] === b[b.length - 1 - end]
  ) {
    end++;
  }
  const mark = (lines: string[], sign: string) => lines.map((l) => `${sign} ${l}`);
  return [
    `From line ${start + 1}:`,
    ...mark(a.slice(start, a.length - end), '-'),
    ...mark(b.slice(start, b.length - end), '+'),
  ].join('\n');
}

/** Everything in a folder, so the user sees what goes with it. */
async function listEverything(root: string): Promise<string[]> {
  const found: string[] = [];
  const walk = async (dir: string) => {
    for (const item of await fs.readdir(dir, { withFileTypes: true })) {
      const full = path.join(dir, item.name);
      found.push(path.relative(root, full) + (item.isDirectory() ? path.sep : ''));
      if (item.isDirectory()) await walk(full);
    }
  };
  await walk(root);
  return found.sort();
}

function shortList(items: string[]): string {
  const more = items.length - MAX_LISTED;
  return [
    ...items.slice(0, MAX_LISTED),
    ...(more > 0 ? [`... and ${more} more (${items.length} in total)`] : []),
  ].join('\n');
}

const RECYCLE = `
$ErrorActionPreference = 'Stop'
$p = $env:LEO_RECYCLE_PATH
$drive = New-Object System.IO.DriveInfo ([System.IO.Path]::GetPathRoot($p))
if ($drive.DriveType -ne 'Fixed') { throw 'This drive has no Recycle Bin.' }
Add-Type -AssemblyName Microsoft.VisualBasic
$fs = [Microsoft.VisualBasic.FileIO.FileSystem]
if ([System.IO.Directory]::Exists($p)) { $fs::DeleteDirectory($p, 'OnlyErrorDialogs', 'SendToRecycleBin') }
else { $fs::DeleteFile($p, 'OnlyErrorDialogs', 'SendToRecycleBin') }
`;

// ponytail: Windows only, and Windows itself skips the bin for items larger than it.
async function moveToRecycleBin(target: string): Promise<void> {
  if (process.platform !== 'win32') throw new Error('Deleting is only supported on Windows.');
  await promisify(execFile)(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', RECYCLE],
    { env: { ...process.env, LEO_RECYCLE_PATH: target }, windowsHide: true, timeout: 60_000 }
  );
}

async function read(
  tool: string,
  args: Args,
  at: PcPath,
  context: ToolContext,
  original: ToolExecutor
): Promise<ToolExecutionResult> {
  const result = await original(
    { ...args, path: at.real },
    { ...context, workspaceDir: at.folder }
  );
  if (tool !== 'search_files' || result.isError) return result;
  // Search opens every file it finds, so take password files out of what LEO sees.
  const found = JSON.parse(String(result.content)) as { results?: Array<{ file: string }> };
  const results = (found.results ?? []).filter((r) => !isSecretPath(path.join(at.real, r.file)));
  return { ...result, content: JSON.stringify({ ...found, count: results.length, results }) };
}

/** The file's text, or null when it does not exist yet. */
async function readText(file: string): Promise<string | null> {
  const info = await statOrNull(file);
  if (!info) return null;
  if (!info.isFile()) throw new Error('That is not a file.');
  if (info.size > MAX_TEXT_BYTES) throw new Error('That file is too large for LEO to change.');
  const bytes = await fs.readFile(file);
  const text = bytes.toString('utf-8');
  if (bytes.includes(0) || !Buffer.from(text, 'utf-8').equals(bytes)) {
    throw new Error('That is not a plain text file, so LEO cannot change it safely.');
  }
  return text;
}

/** What the file would contain, worked out on a copy so nothing changes before the user agrees. */
async function editedText(
  args: Args,
  before: string,
  context: ToolContext,
  original: ToolExecutor
): Promise<string | ToolExecutionResult> {
  const scratch = await fs.mkdtemp(path.join(os.tmpdir(), 'leo-edit-'));
  try {
    const copy = path.join(scratch, 'copy.txt');
    await fs.writeFile(copy, before);
    const result = await original({ ...args, path: copy }, { ...context, workspaceDir: scratch });
    return result.isError ? result : await fs.readFile(copy, 'utf-8');
  } finally {
    await fs.rm(scratch, { recursive: true, force: true });
  }
}

async function change(
  tool: string,
  args: Args,
  at: PcPath,
  context: ToolContext,
  original: ToolExecutor,
  recheck: () => Promise<PcPath>
): Promise<ToolExecutionResult> {
  const { real } = at;
  const stillThere = async () => samePath((await recheck()).real, real);
  const moved = () => failed('That path changed while waiting, so nothing was done. Look again.');

  if (tool === 'create_directory') {
    if (await statOrNull(real)) return done({ path: real, action: 'already exists' });
    if (!(await ask(context, 'pc_file', 'Create this folder?', showHidden(real)))) {
      return failed(NOT_APPROVED);
    }
    if (!(await stillThere())) return moved();
    await fs.mkdir(real, { recursive: true });
    return done({ path: real, action: 'created' });
  }

  if (tool === 'delete_file') {
    const info = await statOrNull(real);
    if (!info) return failed(`There is nothing at ${real}.`);
    if (samePath(real, at.folder)) return failed('LEO cannot delete a folder you chose for it.');
    const contents = async () => (info.isDirectory() ? await listEverything(real) : []);
    const shown = await contents();
    const details = info.isDirectory()
      ? `${real}\n\n${shown.length ? `With everything in it:\n${shortList(shown)}` : '(empty folder)'}`
      : real;
    const question = `Move this ${info.isDirectory() ? 'folder' : 'file'} to the Recycle Bin?`;
    if (!(await ask(context, 'pc_file', question, showHidden(details)))) {
      return failed(NOT_APPROVED);
    }
    const now = await statOrNull(real);
    if (
      !(await stillThere()) ||
      now?.isDirectory() !== info.isDirectory() ||
      (await contents()).join('\n') !== shown.join('\n')
    ) {
      return moved();
    }
    await moveToRecycleBin(real);
    return (await statOrNull(real))
      ? failed('Windows did not delete it. Tell the user.')
      : done({ path: real, action: 'moved to the Recycle Bin' });
  }

  const before = await readText(real);
  let after: string;
  if (tool === 'edit_file') {
    if (before === null) return failed(`There is no file at ${real}.`);
    const edited = await editedText(args, before, context, original);
    if (typeof edited !== 'string') return edited;
    after = edited;
  } else {
    if (typeof args.content !== 'string') return failed('`content` must be text.');
    after = args.append === true && before !== null ? before + args.content : args.content;
  }
  if (after === before) return done({ path: real, action: 'already had this content' });

  const text = showHidden(before === null ? after : describeChange(before, after));
  if (text.length > MAX_SHOWN) {
    return failed('That change is too long for the user to review. Make it in smaller steps.');
  }
  const question = before === null ? 'Create this file?' : 'Change this file?';
  if (!(await ask(context, 'pc_file', question, `${showHidden(real)}\n\n${text}`))) {
    return failed(NOT_APPROVED);
  }
  if (!(await stillThere()) || (await readText(real)) !== before) return moved();
  await fs.mkdir(path.dirname(real), { recursive: true });
  await fs.writeFile(real, after, { flag: before === null ? 'wx' : 'w' });
  return done({ path: real, action: before === null ? 'created' : 'changed' });
}

interface End {
  real: string;
  /** Unset when this end is LEO's own workspace */
  folder?: string;
}

async function copyOrMove(
  tool: string,
  args: Args,
  context: ToolContext,
  userId: string
): Promise<ToolExecutionResult> {
  const move = tool === 'move_file' || args.move === true;
  const locate = async (given: unknown): Promise<End> => {
    if (typeof given !== 'string' || !given) throw new Error('Give a source and a destination.');
    if (looksLikePcPath(given, userId)) return resolvePcPath(given, userId);
    const own = resolveFilePath(given, context.workspaceDir);
    if (path.isAbsolute(given) || !(await isPathAllowedAsync(own, context.workspaceDir))) {
      throw new Error('That path is outside the folders the user chose.');
    }
    return { real: own };
  };
  const plan = async () => {
    const from = await locate(args.source);
    let to = await locate(args.destination);
    if ((await statOrNull(to.real))?.isDirectory()) {
      to = await locate(path.join(String(args.destination), path.basename(from.real)));
    }
    return { from, to };
  };

  const { from, to } = await plan();
  const info = await statOrNull(from.real);
  if (!info) return failed(`There is nothing at ${from.real}.`);
  if (from.folder && samePath(from.real, from.folder) && move) {
    return failed('LEO cannot move a folder you chose for it.');
  }
  if (move && from.folder && !to.folder) {
    return failed("LEO does not move files out of the user's folders. Copy it instead.");
  }
  if (await statOrNull(to.real)) {
    return failed(`${to.real} already exists. Choose another name, or delete it first.`);
  }

  const contents = async () => (info.isDirectory() ? await listEverything(from.real) : []);
  const shown = await contents();
  const details = [
    `From: ${from.real}`,
    `To: ${to.real}`,
    ...(shown.length ? ['', 'With everything in it:', shortList(shown)] : []),
  ].join('\n');
  const question = `${move ? 'Move' : 'Copy'} this ${info.isDirectory() ? 'folder' : 'file'}?`;
  if (!(await ask(context, 'pc_file', question, showHidden(details)))) return failed(NOT_APPROVED);

  const again = await plan();
  const now = await statOrNull(again.from.real);
  if (
    !samePath(again.from.real, from.real) ||
    !samePath(again.to.real, to.real) ||
    now?.mtimeMs !== info.mtimeMs ||
    now.size !== info.size ||
    (await contents()).join('\n') !== shown.join('\n')
  ) {
    return failed('Something changed while waiting, so nothing was done. Look again.');
  }
  await fs.mkdir(path.dirname(to.real), { recursive: true });
  if (move) {
    await fs.rename(from.real, to.real);
  } else {
    // Password files stay where they are.
    await fs.cp(from.real, to.real, {
      recursive: true,
      errorOnExist: true,
      force: false,
      filter: (item) => !isSecretPath(item),
    });
  }
  return done({ source: from.real, destination: to.real, action: move ? 'moved' : 'copied' });
}

/** Wrap one file tool. Paths outside the chosen folders go to the original unchanged. */
export function withPcFolders(
  tool: string,
  original: ToolExecutor,
  defaultUserId: string
): ToolExecutor {
  const twoPaths = TWO_PATH_TOOLS.includes(tool);
  return async (args, context) => {
    const userId = context.userId ?? defaultUserId;
    const given = twoPaths ? [args.source, args.destination] : [args.path];
    if (!given.some((p) => looksLikePcPath(p, userId))) {
      const result = await original(args, context);
      const folders = listPcFolders(userId);
      return result.isError && folders.length > 0 && userIsHere(context) && given.some(isAbsolute)
        ? {
            ...result,
            content: `${text(result.content)}\nPC folders LEO may use: ${folders.join(', ')}`,
          }
        : result;
    }
    if (!userIsHere(context)) return failed(NOT_IN_CHAT);
    try {
      if (twoPaths) return await inTurn(() => copyOrMove(tool, args, context, userId));
      const locate = () => resolvePcPath(String(args.path), userId);
      if (READ_TOOLS.includes(tool)) {
        return await read(tool, args, await locate(), context, original);
      }
      return await inTurn(async () =>
        change(tool, args, await locate(), context, original, locate)
      );
    } catch (err) {
      return failed(getErrorMessage(err));
    }
  };
}

const isAbsolute = (p: unknown) => typeof p === 'string' && path.isAbsolute(p);
const text = (content: unknown) =>
  typeof content === 'string' ? content : JSON.stringify(content);

const wrapped = new WeakSet<ToolExecutor>();

/** Let the file tools in a registry reach the user's chosen folders. Safe to call twice. */
export function applyPcFolders(registry: ToolRegistry, userId: string): void {
  for (const tool of [...READ_TOOLS, ...CHANGE_TOOLS, ...TWO_PATH_TOOLS]) {
    const name = registry.has(tool) ? tool : `core.${tool}`;
    const original = registry.get(name)?.executor;
    if (!original || wrapped.has(original)) continue;
    const executor = withPcFolders(tool, original, userId);
    wrapped.add(executor);
    registry.updateExecutor(name, executor);
  }
}
