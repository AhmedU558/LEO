/**
 * Hand a big job to Google Antigravity, on the user's own plan, after they approve it.
 *
 * LEO starts Google's own `agy` program and lets it sign in by itself. Google's terms
 * allow that, but not using Antigravity's login inside another app, so never read or
 * copy its credentials here, and do not turn this into a model behind LEO's own loop.
 */

import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import type { ToolContext, ToolExecutionResult } from '@leo/core/tools';
import { createSanitizedEnv } from '@leo/core/sandbox';
import { getErrorMessage, getExtensionService } from '@leo/core/services';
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
import { endWithChildren, OWN_SETTINGS } from './command.js';
import { resolvePcPath, samePath } from './folders.js';

const MAX_TASK = 12_000;
/** Windows refuses to start a program with more than about 32,000 characters. */
const MAX_PROMPT = 30_000;
const MAX_ANSWER = 30_000;
const DEFAULT_MINUTES = 15;
const MAX_MINUTES = 30;

const LIMITS =
  'You are doing one job for LEO, the assistant of the person who approved it. Nobody can answer ' +
  'questions while you work, so make sensible choices and list them at the end. You may search the ' +
  'web, and read and write files in the folder you were given. Do not run commands, open web pages, ' +
  'or read files anywhere else: that needs a permission nobody is here to give, and the job ends ' +
  'at once. Do not publish, commit, send or delete anything: LEO does that after asking the person. ' +
  'Do not open password, key or .env files. End with a short report: what you did, the full path of ' +
  'every file you wrote or changed, and what is still open.';

interface Answer {
  conversation_id?: string;
  status?: string;
  response?: string;
  error?: string;
  denied_actions?: { action?: string }[];
}

function program(): string {
  const installed = path.join(process.env.LOCALAPPDATA ?? '', 'agy', 'bin', 'agy.exe');
  return existsSync(installed) ? installed : 'agy';
}

/** The instructions of a skill the user has in LEO, or null when there is no such skill. */
function skillText(id: string): string | null {
  const service = getExtensionService() as unknown as {
    getSystemPromptSectionsForIds(ids: string[]): string[];
  };
  return service.getSystemPromptSectionsForIds([id])[0] ?? null;
}

function run(
  args: string[],
  cwd: string,
  minutes: number,
  signal?: AbortSignal
): Promise<ToolExecutionResult> {
  return new Promise((resolve) => {
    const env = createSanitizedEnv();
    for (const name of OWN_SETTINGS) delete env[name];
    // Add-ons in Antigravity take it for Claude Code if these are left over from the
    // terminal LEO was started in, and then refuse every tool.
    for (const name of Object.keys(env)) if (/^(CLAUDE|AI_AGENT)/i.test(name)) delete env[name];
    let ended: string | undefined;
    const child = execFile(
      program(),
      args,
      { cwd, env, windowsHide: true, maxBuffer: 10 * 1024 * 1024 },
      (err, stdout, stderr) => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onStop);
        if (ended) return resolve(failed(ended));
        if ((err as NodeJS.ErrnoException | null)?.code === 'ENOENT') {
          return resolve(
            failed('Antigravity is not installed on this PC. The user can get it from Google.')
          );
        }
        let answer: Answer = {};
        try {
          answer = JSON.parse(stdout) as Answer;
        } catch {
          // Without an answer the reason is in stderr.
        }
        if (!err && answer.denied_actions?.length && !answer.response?.trim()) {
          // Its own message suggests switching off every permission check, so leave it out.
          const refused = answer.denied_actions.map((d) => d.action).join(', ');
          return resolve(
            failed(
              `Antigravity stopped because it tried something it may not do here (${refused}). ` +
                'Files it already wrote are still there. To go on, call this again with ' +
                `conversationId ${answer.conversation_id} and tell it to finish without that.`
            )
          );
        }
        if (err || answer.status !== 'SUCCESS' || !answer.response?.trim()) {
          const why = answer.error || stderr.trim().slice(-1500) || 'It gave no answer.';
          return resolve(failed(`Antigravity could not finish: ${why}`));
        }
        const text = answer.response.trim();
        resolve({
          content: JSON.stringify({
            answer: text.slice(0, MAX_ANSWER),
            ...(text.length > MAX_ANSWER && { note: 'The end of a very long answer was cut off.' }),
            conversationId: answer.conversation_id,
          }),
        });
      }
    );
    // It waits for more input otherwise.
    child.stdin?.end();
    const end = (why: string) => {
      ended ??= why;
      endWithChildren(child);
    };
    const onStop = () => end('Stopped by the user. Files it already wrote are still there.');
    const timer = setTimeout(
      () => end(`Ended after ${minutes} minutes without finishing. Give it a smaller job.`),
      minutes * 60_000
    );
    signal?.addEventListener('abort', onStop, { once: true });
    if (signal?.aborted) onStop();
  });
}

export async function askAntigravity(
  args: Record<string, unknown>,
  userId: string,
  context?: ToolContext
): Promise<ToolExecutionResult> {
  if (!context || !userIsHere(context)) return failed(NOT_IN_CHAT);
  const text = (name: string) => (typeof args[name] === 'string' ? args[name].trim() : '');
  const task = text('task').replace(/\r\n/g, '\n');
  if (!task) return failed('Describe the job in `task`.');
  if (task.length > MAX_TASK) return failed('That job is too long to review. Make it shorter.');
  if (hasHiddenCharacters(task)) return failed('That job contains hidden characters.');
  const model = text('model');
  if (model && !/^[a-z0-9][a-z0-9.-]*$/i.test(model)) return failed('That is not a model name.');
  const conversationId = text('conversationId');
  if (conversationId && !/^[0-9a-f-]{36}$/i.test(conversationId)) {
    return failed('Use the conversationId from an earlier answer, or leave it out.');
  }
  const minutes = Math.min(Math.max(Number(args.minutes) || DEFAULT_MINUTES, 1), MAX_MINUTES);

  const skill = text('skill');
  const guide = skill ? skillText(skill) : '';
  if (guide === null) return failed(`There is no skill "${skill}" switched on in LEO.`);
  const prompt = [
    LIMITS,
    guide &&
      `Follow this guide for the job. It was written for LEO, so use your own tools in place of the ones it names, and leave its commands to LEO.\n\n${guide}`,
    `The job:\n${task}`,
  ]
    .filter(Boolean)
    .join('\n\n');
  if (prompt.length > MAX_PROMPT) return failed('The job and its skill are too long together.');

  return inTurn(async () => {
    try {
      const chosen = text('folder');
      const locate = async () => (await resolvePcPath(chosen, userId)).real;
      let cwd = path.join(os.tmpdir(), 'leo-antigravity');
      if (chosen) {
        cwd = await locate();
        if (!(await fs.stat(cwd)).isDirectory()) return failed('`folder` must be a folder.');
      } else {
        await fs.mkdir(cwd, { recursive: true });
      }

      const question =
        'Give this job to Antigravity? It uses your Antigravity plan. ' +
        (chosen
          ? `It can read, add and change files in ${cwd} without asking again.`
          : 'It works in a folder of its own, not in yours.') +
        ' Commands you always allow in Antigravity can run too.';
      const details = [task, skill && `Skill: ${skill}`, model && `Model: ${model}`]
        .filter(Boolean)
        .join('\n\n');
      const approved = await ask(context, 'pc_helper', question, details);
      if (context.signal?.aborted) return failed(STOPPED);
      if (!approved) return failed(NOT_APPROVED);
      if (chosen && !samePath(await locate(), cwd)) {
        return failed('That folder changed. Try again.');
      }

      // accept-edits: files in the folder only. Anything else would need a yes that
      // nobody is there to give, so the program refuses it by itself.
      const flags = ['--output-format', 'json', '--mode', 'accept-edits'];
      flags.push('--add-dir', cwd, '--disable-slash-commands');
      // Its own limit is 5 minutes.
      flags.push('--print-timeout', `${minutes}m`);
      if (model) flags.push('--model', model);
      if (conversationId) flags.push('--conversation', conversationId);
      return await run(['-p', prompt, ...flags], cwd, minutes, context.signal);
    } catch (err) {
      return failed(getErrorMessage(err));
    }
  });
}
