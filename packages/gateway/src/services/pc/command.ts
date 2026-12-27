/**
 * Run one command on the user's PC, after they approve that exact command.
 *
 * The folder is only where the command starts: once approved it can reach anything
 * the user's account can, so the approval is the protection.
 */

import { spawn, execFile, type ChildProcess } from 'node:child_process';
import * as fs from 'node:fs/promises';
import type { ToolContext, ToolExecutionResult } from '@ownpilot/core/tools';
import { createSanitizedEnv } from '@ownpilot/core/sandbox';
import { isDestructiveCommand } from '@ownpilot/core/security';
import { getErrorMessage } from '@ownpilot/core/services';
import {
  ask,
  failed,
  hasHiddenCharacters,
  inTurn,
  NOT_APPROVED,
  NOT_IN_CHAT,
  STOPPED,
  userIsHere,
} from './ask.js';
import { isSecretPath, resolvePcPath, samePath } from './folders.js';

const MAX_COMMAND = 4000;
const MAX_OUTPUT = 30_000;
const DEFAULT_SECONDS = 60;
const MAX_SECONDS = 600;
const isWindows = process.platform === 'win32';

/** LEO's own settings would change how the user's programs behave (a dev server on LEO's port). */
const OWN_SETTINGS = ['PORT', 'HOST', 'NODE_ENV', 'NODE_OPTIONS', 'WORKSPACE_DIR'];

/** Windows commands that wipe disks or backups, or run code the user cannot see. */
const NEVER = [
  /\b(Format-Volume|Clear-Disk|Initialize-Disk|Remove-Partition|diskpart|bcdedit|cipher\s+\/w)\b/i,
  /\bvssadmin\b.*\bdelete\b/i,
  /\b(Stop|Restart)-Computer\b/i,
  /\b(iex|Invoke-Expression)\b/i,
  /\s-e(nc|ncodedcommand|c)?\s+[A-Za-z0-9+/=]{16,}/i,
];

const DELETES = /(^|[\s;|&({])(rm|del|erase|rd|rmdir|ri|Remove-Item|Clear-Content)(?=[\s;]|$)/i;

export function namesSecretFile(command: string): boolean {
  return command.split(/[\s"'`;|&<>(){},=]+/).some((word) => word !== '' && isSecretPath(word));
}

function start(command: string, cwd: string): ChildProcess {
  const env = createSanitizedEnv();
  for (const name of OWN_SETTINGS) delete env[name];
  const options = {
    cwd,
    env,
    windowsHide: true,
    // On other systems a group of its own, so Stop reaches everything it starts.
    detached: !isWindows,
    // No input: a command that asks a question ends instead of hanging.
    stdio: ['ignore', 'pipe', 'pipe'] as ['ignore', 'pipe', 'pipe'],
  };
  if (!isWindows) return spawn('sh', ['-c', command], options);
  const script = [
    "$ProgressPreference = 'SilentlyContinue'",
    '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
    command,
    '$leoOk = $?',
    'if ($null -ne $LASTEXITCODE) { exit $LASTEXITCODE }',
    'if (-not $leoOk) { exit 1 }',
  ].join('\n');
  return spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], options);
}

/** Why a command is refused without asking the user, or null. Only looks at the text. */
export function commandProblem(command: string): string | null {
  if (!command) return 'Give the command to run.';
  if (command.length > MAX_COMMAND) return 'That command is too long to review.';
  if (hasHiddenCharacters(command)) return 'That command contains hidden characters.';
  if (isDestructiveCommand(command) || NEVER.some((p) => p.test(command))) {
    return 'That command is blocked because it is dangerous or cannot be reviewed.';
  }
  if (namesSecretFile(command)) return 'LEO does not open password or key files.';
  return null;
}

function endWithChildren(child: ChildProcess): void {
  if (child.pid === undefined) return;
  if (isWindows) {
    execFile('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }, () =>
      child.kill()
    );
    return;
  }
  try {
    process.kill(-child.pid, 'SIGKILL');
  } catch {
    child.kill('SIGKILL');
  }
}

function run(
  command: string,
  cwd: string,
  seconds: number,
  signal?: AbortSignal
): Promise<ToolExecutionResult> {
  return new Promise((resolve) => {
    const child = start(command, cwd);
    let output = '';
    let cut = false;
    let ended: 'stopped' | 'timeout' | undefined;

    const collect = (chunk: string) => {
      output += chunk;
      if (output.length > MAX_OUTPUT) {
        // The end of the output is where errors and results are.
        output = output.slice(-MAX_OUTPUT);
        cut = true;
      }
    };
    child.stdout?.setEncoding('utf8').on('data', collect);
    child.stderr?.setEncoding('utf8').on('data', collect);

    const end = (why: 'stopped' | 'timeout') => {
      ended ??= why;
      endWithChildren(child);
    };
    const onStop = () => end('stopped');
    const timer = setTimeout(() => end('timeout'), seconds * 1000);
    signal?.addEventListener('abort', onStop, { once: true });
    if (signal?.aborted) onStop();

    const finish = (result: ToolExecutionResult) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onStop);
      resolve(result);
    };
    child.on('error', (err) => finish(failed(`The command did not start: ${err.message}`)));
    child.on('close', (exitCode) => {
      const note =
        ended === 'stopped'
          ? 'Stopped by the user before it finished.'
          : ended === 'timeout'
            ? `Ended after ${seconds} seconds without finishing.`
            : undefined;
      finish({
        content: JSON.stringify({
          exitCode,
          output,
          ...(cut && { outputCut: 'Only the end of the output is shown.' }),
          ...(note && { note }),
        }),
        isError: !!ended || exitCode !== 0,
      });
    });
  });
}

export async function runPcCommand(
  args: Record<string, unknown>,
  userId: string,
  context?: ToolContext
): Promise<ToolExecutionResult> {
  if (!context || !userIsHere(context)) return failed(NOT_IN_CHAT);
  const command =
    typeof args.command === 'string' ? args.command.replace(/\r\n/g, '\n').trim() : '';
  const problem = commandProblem(command);
  if (problem) return failed(problem);
  const seconds = Math.min(
    Math.max(Number(args.timeoutSeconds) || DEFAULT_SECONDS, 1),
    MAX_SECONDS
  );

  return inTurn(async () => {
    try {
      const locate = () => resolvePcPath(String(args.folder ?? ''), userId);
      const { real } = await locate();
      if (!(await fs.stat(real)).isDirectory()) return failed('`folder` must be a folder.');
      const warning = DELETES.test(command)
        ? ' It can delete files for good, without the Recycle Bin.'
        : '';
      const question = `Run this command in ${real}?${warning}`;
      const approved = await ask(context, 'pc_command', question, command);
      if (context.signal?.aborted) return failed(STOPPED);
      if (!approved) return failed(NOT_APPROVED);
      if (!samePath((await locate()).real, real)) return failed('That folder changed. Try again.');
      return await run(command, real, seconds, context.signal);
    } catch (err) {
      return failed(getErrorMessage(err));
    }
  });
}
