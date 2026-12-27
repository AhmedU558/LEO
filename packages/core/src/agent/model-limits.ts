/**
 * Which AI models are at their usage limit right now.
 *
 * Shared by every chat, so one that starts later skips a model that just
 * reported its limit instead of asking it again.
 */

import { askedWait, httpStatusOf } from './retry.js';

interface Limit {
  until: number;
  /** The provider said when, so waiting for it makes sense. */
  known: boolean;
  /** What the provider answered. */
  message: string;
}

const MINUTE = 60_000;
const limits = new Map<string, Limit>();

/** True when the model refused because of a usage limit or missing credit. */
export function isLimitError(message: string): boolean {
  const status = httpStatusOf(message);
  if (status !== null) return status === 429 || status === 413 || status === 402;
  return /rate.?limit|too many requests|quota|resource.exhausted|insufficient (credits|balance)/i.test(
    message
  );
}

/** Free models at OpenRouter share one limit for the whole account. */
const keysOf = (place: string, model: string) => [
  `${place}|${model}`,
  ...(model.endsWith(':free') ? [`${place}|:free`] : []),
];

export function noteLimit(place: string, model: string, message: string): void {
  // Only this request was too big. A smaller one still works.
  if (httpStatusOf(message) === 413) return;
  const [own, shared] = keysOf(place, model);
  const key = shared && message.includes('free-models-per') ? shared : own!;
  const reset = Number(/X-RateLimit-Reset\W+(\d{13})\b/i.exec(message)?.[1] ?? 0);
  const wait = askedWait(message);
  const guess = httpStatusOf(message) === 402 ? 10 * MINUTE : MINUTE;
  limits.set(key, {
    until: reset || Date.now() + (wait ?? guess),
    known: !!reset || wait !== null,
    message,
  });
}

/** The limit a model is at, or undefined when it can be used. */
export function limitOf(place: string, model: string): Limit | undefined {
  for (const key of keysOf(place, model)) {
    const limit = limits.get(key);
    if (limit && limit.until > Date.now()) return limit;
    limits.delete(key);
  }
  return undefined;
}

export function clearLimits(): void {
  limits.clear();
}
