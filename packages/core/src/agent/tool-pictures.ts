/**
 * Pictures returned by tools, such as a screenshot of an app window.
 *
 * Tool results are text for every provider, while pictures in user messages work
 * everywhere. So the newest picture is sent as a user message right after the
 * results it came with. Older ones are left out: they show an outdated screen
 * and would be paid for again on every step.
 */

import { loadProviderConfig } from './providers/configs/index.js';
import type { ImageContent, Message } from './types.js';

/** False only when the model is known to take text alone. */
export function modelSeesPictures(provider: string, model: string): boolean {
  const known = loadProviderConfig(provider)?.models.find((m) => m.id === model);
  return !known || known.capabilities.includes('vision');
}

/** The picture a tool put in its result's metadata. */
export function toolPicture(metadata?: Record<string, unknown>): ImageContent | undefined {
  const picture = metadata?.picture as ImageContent | undefined;
  return picture?.type === 'image' && typeof picture.data === 'string' ? picture : undefined;
}

export function withToolPicture(
  messages: readonly Message[],
  canSee: () => boolean
): readonly Message[] {
  const at = messages.findLastIndex((m) => m.toolResults?.some((r) => r.picture));
  if (at < 0) return messages;
  const picture = messages[at]!.toolResults!.findLast((r) => r.picture)!.picture!;
  const message: Message = {
    role: 'user',
    content: canSee()
      ? [{ type: 'text', text: '[Picture from the tool result above, not from the user]' }, picture]
      : '[The tool returned a picture, but this AI model only reads text. Do not guess what it ' +
        'shows. Tell the user to pick a model that can see pictures.]',
  };
  return [...messages.slice(0, at + 1), message, ...messages.slice(at + 1)];
}
