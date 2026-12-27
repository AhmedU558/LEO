/**
 * Asking the user before LEO changes anything on their PC.
 */

import type { ToolContext, ToolExecutionResult } from '@leo/core/tools';

export type Approve = NonNullable<ToolContext['requestApproval']>;

export const failed = (content: string): ToolExecutionResult => ({ content, isError: true });
export const STOPPED = 'Stopped by the user. Nothing was done.';
export const NOT_APPROVED =
  'The user did not approve this, so nothing was done. Ask what to change.';
export const NOT_IN_CHAT =
  "The user's PC folders can only be used while they are in the LEO chat window.";

const chatWindow = new WeakSet<Approve>();

/**
 * Mark the callback that opens a dialog in front of the user. Other contexts have
 * approval callbacks too, but some of those answer by themselves.
 */
export function asChatWindow(approve: Approve): Approve {
  chatWindow.add(approve);
  return approve;
}

export function userIsHere(
  context?: Pick<ToolContext, 'requestApproval'>
): context is { requestApproval: Approve } {
  return !!context?.requestApproval && chatWindow.has(context.requestApproval);
}

let queue: Promise<unknown> = Promise.resolve();

/** One change at a time, so each question describes the folder as it is when it is asked. */
export function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const turn = queue.then(work);
  queue = turn.catch(() => undefined);
  return turn;
}

/** Show the exact action and wait. Stop answers the question with a no. */
export async function ask(
  context: ToolContext,
  actionType: 'pc_file' | 'pc_command' | 'pc_app' | 'pc_app_action' | 'pc_helper',
  question: string,
  details: string
): Promise<boolean> {
  const { signal, requestApproval } = context;
  if (!requestApproval || !userIsHere(context) || signal?.aborted) return false;
  let stop: (() => void) | undefined;
  const stopped = new Promise<false>((resolve) => {
    stop = () => resolve(false);
    signal?.addEventListener('abort', stop, { once: true });
  });
  try {
    const answer = await Promise.race([
      requestApproval('pc', actionType, question, { code: details }),
      stopped,
    ]);
    return answer === true && !signal?.aborted;
  } finally {
    if (stop) signal?.removeEventListener('abort', stop);
  }
}

// Characters that can make text look different from what it is.
const HIDDEN = /[\p{Cc}\p{Cf}\u2028\u2029]/gu;
const HARMLESS = /[\n\t]/;

export function hasHiddenCharacters(text: string): boolean {
  return (text.match(HIDDEN) ?? []).some((c) => !HARMLESS.test(c));
}

/** Spell hidden characters out so the user sees them. */
export function showHidden(text: string): string {
  return text
    .replace(/\r\n/g, '\n')
    .replace(HIDDEN, (c) =>
      HARMLESS.test(c) ? c : `[U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}]`
    );
}
