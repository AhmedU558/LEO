/**
 * Talks to the PowerShell process that reads and presses controls.
 *
 * Started on first use, ended when idle or when the user presses Stop.
 */

import { spawn, type ChildProcess } from 'node:child_process';
import { createSanitizedEnv } from '@ownpilot/core/sandbox';
import { HELPER_SCRIPT } from './helper-script.js';

const START_MS = 25_000;
const CALL_MS = 20_000;
const IDLE_MS = 10 * 60_000;

export type Request = { op: string; call?: never } & Record<string, unknown>;
export type Call = <T>(request: Request, signal?: AbortSignal) => Promise<T>;

/** The program did not answer in time, which usually means a dialog is waiting in it. */
export class NoAnswerError extends Error {}

type Waiting = { resolve: (value: unknown) => void; reject: (error: Error) => void };

let child: ChildProcess | undefined;
let ready: Promise<void> | undefined;
let nextCall = 1;
let idle: NodeJS.Timeout | undefined;
const waiting = new Map<number, Waiting>();

export function stopHelper(reason = 'Desktop control was stopped.'): void {
  clearTimeout(idle);
  child?.kill();
  child = undefined;
  ready = undefined;
  for (const { reject } of waiting.values()) reject(new Error(reason));
  waiting.clear();
}

function start(): Promise<void> {
  const started = spawn(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', HELPER_SCRIPT],
    { env: createSanitizedEnv(), windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] }
  );
  child = started;
  started.unref();
  let problem = '';
  started.stderr?.setEncoding('utf8').on('data', (text: string) => {
    problem = (problem + text).slice(-2000);
  });
  started.stdin?.on('error', () => undefined);
  return new Promise((resolve, reject) => {
    const fail = (error: Error) => {
      clearTimeout(timer);
      reject(error);
      if (child === started) stopHelper(error.message);
    };
    const timer = setTimeout(
      () => fail(new Error('Desktop control took too long to start.')),
      START_MS
    );
    started.on('error', fail);
    started.on('exit', () => fail(new Error(problem.trim() || 'Desktop control ended.')));
    let buffer = '';
    started.stdout?.setEncoding('utf8').on('data', (text: string) => {
      buffer += text;
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        if (!line.startsWith('{')) continue;
        const reply = JSON.parse(line) as {
          ready?: boolean;
          call?: number;
          ok?: boolean;
          result?: unknown;
          error?: string;
        };
        if (reply.ready) {
          clearTimeout(timer);
          resolve();
          continue;
        }
        const asked = waiting.get(reply.call ?? 0);
        waiting.delete(reply.call ?? 0);
        if (reply.ok) asked?.resolve(reply.result);
        else asked?.reject(new Error(reply.error || 'That did not work.'));
      }
    });
  });
}

export const callHelper: Call = async <T>(request: Request, signal?: AbortSignal): Promise<T> => {
  signal?.throwIfAborted();
  clearTimeout(idle);
  if (process.platform !== 'win32') throw new Error('Using apps works on Windows only.');
  ready ??= start();
  await ready;
  signal?.throwIfAborted();
  // Not `id`: that is the control a request is about.
  const call = nextCall++;
  let timer: NodeJS.Timeout | undefined;
  const onStop = () => {
    waiting.get(call)?.reject(new Error('Stopped by the user.'));
    // A shortcut or drag takes well under a second. Ending it halfway would leave Ctrl or the
    // mouse button held down.
    if (request.op === 'keys' || request.op === 'mouse') setTimeout(() => stopHelper(), 800);
    else stopHelper('Stopped by the user.');
  };
  signal?.addEventListener('abort', onStop, { once: true });
  try {
    return await new Promise<T>((resolve, reject) => {
      waiting.set(call, { resolve: resolve as (value: unknown) => void, reject });
      timer = setTimeout(() => {
        reject(new NoAnswerError('The app did not answer in time.'));
        stopHelper();
      }, CALL_MS);
      child?.stdin?.write(`${JSON.stringify({ ...request, call })}\n`);
    });
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onStop);
    idle = setTimeout(() => stopHelper(), IDLE_MS);
    idle.unref();
  }
};
