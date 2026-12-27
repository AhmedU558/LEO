/**
 * Fallback Provider
 *
 * Automatically tries alternative providers when the primary one fails.
 * This provides resilience against provider outages or rate limits.
 */

import type { Result } from '../../types/result.js';
import { ok, err } from '../../types/result.js';
import { InternalError, TimeoutError, ValidationError } from '../../types/errors.js';
import { getLog } from '../../services/get-log.js';

const log = getLog('Fallback');
import type {
  ProviderConfig,
  CompletionRequest,
  CompletionResponse,
  StreamChunk,
  Message,
  AIProvider,
} from '../types.js';
import { type IProvider, createProvider, type ProviderHealthResult } from '../provider.js';
import { logError, logRetry } from '../debug.js';
import { isLimitError, limitOf, noteLimit } from '../model-limits.js';
import { sleep } from '../retry.js';

/**
 * Circuit breaker states
 */
type CircuitState = 'closed' | 'open' | 'half-open';

interface CircuitBreakerEntry {
  state: CircuitState;
  failureCount: number;
  lastFailureTime: number;
  lastSuccessTime: number;
}

/** A provider with its place in [primary, ...fallbacks]. */
interface Entry {
  provider: IProvider;
  origIndex: number;
}

/** Longest wait for a limit to pass when every model is at one. */
const MAX_LIMIT_WAIT_MS = 60_000;

/** Circuit breaker defaults */
const CIRCUIT_FAILURE_THRESHOLD = 5;
const CIRCUIT_COOLDOWN_MS = 60_000; // 1 minute

/**
 * Fallback provider configuration
 */
export interface FallbackProviderConfig {
  /** Primary provider configuration */
  primary: ProviderConfig;
  /** Fallback provider configurations (in priority order) */
  fallbacks: ProviderConfig[];
  /** Whether to enable fallback (default: true) */
  enableFallback?: boolean;
  /** Consecutive failures before opening circuit (default: 5) */
  circuitBreakerThreshold?: number;
  /** Cooldown in ms before retesting an open circuit (default: 60000) */
  circuitBreakerCooldown?: number;
  /** Callback when fallback is triggered */
  onFallback?: (failedProvider: AIProvider, error: Error, nextProvider: AIProvider) => void;
}

/**
 * Fallback provider that automatically tries alternative providers on failure
 */
export class FallbackProvider implements IProvider {
  readonly type: AIProvider;
  private readonly primary: IProvider;
  private readonly fallbacks: IProvider[];
  private readonly config: FallbackProviderConfig;
  /** Provider configs in invocation order: [primary, ...fallbacks]. */
  private readonly orderedConfigs: ProviderConfig[];
  private currentProviderIndex: number = 0;
  private readonly circuits = new Map<number, CircuitBreakerEntry>();
  private readonly failureThreshold: number;
  private readonly cooldownMs: number;
  /** Ends the current request, so a stopped one is not handed to the next model. */
  private stop = new AbortController();

  constructor(config: FallbackProviderConfig) {
    this.config = {
      enableFallback: true,
      ...config,
    };

    // With a backup at hand, switching beats waiting for a limit to pass.
    const create = (c: ProviderConfig) =>
      createProvider(
        this.config.enableFallback && config.fallbacks.length ? { ...c, failFastOnLimit: true } : c
      );
    this.primary = create(config.primary);
    this.type = config.primary.provider;
    this.fallbacks = config.fallbacks.map(create);
    this.orderedConfigs = [config.primary, ...config.fallbacks];
    this.failureThreshold = config.circuitBreakerThreshold ?? CIRCUIT_FAILURE_THRESHOLD;
    this.cooldownMs = config.circuitBreakerCooldown ?? CIRCUIT_COOLDOWN_MS;
  }

  /**
   * Build the request for the provider at `index`. A fallback whose config
   * carries a `defaultModel` gets the request's model swapped to it, because
   * the incoming request carries the PRIMARY model string which is usually
   * invalid on a different fallback provider. The primary (index 0) and any
   * provider without a defaultModel use the request's model unchanged — so
   * existing callers that don't set a fallback model keep their behavior.
   */
  private requestForProvider(request: CompletionRequest, index: number): CompletionRequest {
    if (index === 0) return request;
    const fallbackModel = this.orderedConfigs[index]?.defaultModel;
    if (!fallbackModel) return request;
    return { ...request, model: fallbackModel };
  }

  // ── Circuit Breaker ─────────────────────────────────────────────

  private getCircuit(index: number): CircuitBreakerEntry {
    let entry = this.circuits.get(index);
    if (!entry) {
      entry = { state: 'closed', failureCount: 0, lastFailureTime: 0, lastSuccessTime: 0 };
      this.circuits.set(index, entry);
    }
    return entry;
  }

  /** Returns true if the provider should be skipped */
  private isCircuitOpen({ provider, origIndex }: Entry): boolean {
    const circuit = this.getCircuit(origIndex);
    if (circuit.state === 'closed') return false;
    if (circuit.state === 'open') {
      // Check if cooldown has elapsed → transition to half-open
      if (Date.now() - circuit.lastFailureTime >= this.cooldownMs) {
        circuit.state = 'half-open';
        log.info(`CircuitBreaker ${provider.type}: open → half-open (cooldown elapsed)`);
        return false; // allow one test request
      }
      return true; // still open, skip
    }
    // half-open: allow request through
    return false;
  }

  private recordSuccess({ provider, origIndex }: Entry): void {
    const circuit = this.getCircuit(origIndex);
    if (circuit.state !== 'closed') {
      log.info(`CircuitBreaker ${provider.type}: ${circuit.state} → closed`);
    }
    circuit.state = 'closed';
    circuit.failureCount = 0;
    circuit.lastSuccessTime = Date.now();
  }

  private recordFailure({ provider, origIndex }: Entry): void {
    const circuit = this.getCircuit(origIndex);
    circuit.failureCount++;
    circuit.lastFailureTime = Date.now();

    if (circuit.state === 'half-open') {
      // Failed during test → re-open
      circuit.state = 'open';
      log.warn(`CircuitBreaker ${provider.type}: half-open → open (test failed)`);
    } else if (circuit.failureCount >= this.failureThreshold) {
      circuit.state = 'open';
      log.warn(
        `CircuitBreaker ${provider.type}: closed → open (${circuit.failureCount} consecutive failures)`
      );
    }
  }

  // ── Usage limits ────────────────────────────────────────────────

  private place(index: number): string {
    const config = this.orderedConfigs[index]!;
    return config.baseUrl ?? config.provider;
  }

  private modelAt(index: number, request: CompletionRequest): string {
    return this.requestForProvider(request, index).model?.model ?? '';
  }

  private limitAt(index: number, request: CompletionRequest) {
    return limitOf(this.place(index), this.modelAt(index, request));
  }

  private noteFailure(index: number, request: CompletionRequest, error: Error): void {
    if (isLimitError(error.message)) {
      noteLimit(this.place(index), this.modelAt(index, request), error.message);
    }
  }

  /** Backups that can take this request: not at a limit, and able to see its pictures. */
  private usable(entries: Entry[], request: CompletionRequest): Entry[] {
    const hasPicture = request.messages.some(
      (m) => Array.isArray(m.content) && m.content.some((part) => part.type === 'image')
    );
    return entries.filter(
      ({ origIndex }) =>
        !this.limitAt(origIndex, request) &&
        (origIndex === 0 ||
          !hasPicture ||
          this.orderedConfigs[origIndex]?.features?.vision !== false)
    );
  }

  /** When no model is left: waits for the first limit to pass, if that is soon. */
  private async waitForLimit(entries: Entry[], request: CompletionRequest): Promise<Entry[]> {
    const next = entries
      .map((entry) => ({ entry, limit: this.limitAt(entry.origIndex, request) }))
      .filter(({ limit }) => limit?.known && limit.until - Date.now() <= MAX_LIMIT_WAIT_MS)
      .sort((a, b) => a.limit!.until - b.limit!.until)[0];
    if (!next) return [];
    const wait = Math.max(0, next.limit!.until - Date.now());
    const model = this.modelAt(next.entry.origIndex, request);
    request.onSwitch?.(
      `Every available model is at its limit. Waiting ${Math.ceil(wait / 1000)} seconds for ${model}.`
    );
    // Timers can end a moment early.
    await sleep(wait + 20, this.stop.signal);
    return this.stop.signal.aborted ? [] : [next.entry];
  }

  private announce(index: number, request: CompletionRequest): void {
    if (index === 0) return;
    const picked = this.modelAt(0, request);
    const model = this.modelAt(index, request);
    const why = this.limitAt(0, request) ? 'is at its usage limit' : 'could not answer';
    request.onSwitch?.(`${picked} ${why}, so LEO switched to ${model}.`, model);
  }

  /** The error for the user when nothing answered. */
  private failure<E extends Error>(request: CompletionRequest, last: E | null): E | InternalError {
    const limit = this.limitAt(0, request);
    if (!limit) return last ?? new InternalError('All providers failed');
    const minutes = Math.ceil((limit.until - Date.now()) / 60_000);
    const when = !limit.known
      ? ''
      : minutes < 120
        ? ` It should work again in about ${minutes} minute${minutes === 1 ? '' : 's'}.`
        : ` It should work again in about ${Math.round(minutes / 60)} hours.`;
    return new InternalError(
      `${this.modelAt(0, request)} is at its usage limit, and no other model could answer.${when} ` +
        `Details: ${limit.message}`
    );
  }

  // ── Provider Access ───────────────────────────────────────────

  /**
   * Get all providers in order (primary + fallbacks)
   */
  private getAllProviders(): IProvider[] {
    return [this.primary, ...this.fallbacks];
  }

  /**
   * Check if any provider is ready
   */
  isReady(): boolean {
    return this.getAllProviders().some((p) => p.isReady());
  }

  /**
   * Complete request with automatic fallback
   */
  async complete(
    request: CompletionRequest
  ): Promise<Result<CompletionResponse, InternalError | TimeoutError | ValidationError>> {
    // Keep each provider's ORIGINAL index (into orderedConfigs) through the
    // readiness filter, so the per-fallback model swap maps to the right config
    // even when some providers are filtered out.
    const providers = this.getAllProviders()
      .map((provider, origIndex) => ({ provider, origIndex }))
      .filter((e) => e.provider.isReady());

    if (providers.length === 0) {
      return err(new ValidationError('No providers are configured or ready'));
    }

    // If fallback is disabled, just use primary
    if (!this.config.enableFallback) {
      return this.primary.complete(request);
    }

    let lastError: InternalError | TimeoutError | ValidationError | null = null;

    this.stop = new AbortController();
    let queue = this.usable(providers, request);
    let waited = false;

    for (let i = 0; ; i++) {
      if (i >= queue.length && !waited) {
        waited = true;
        queue = [...queue, ...(await this.waitForLimit(providers, request))];
      }
      const entry = queue[i];
      if (!entry || this.stop.signal.aborted) break;
      // A limit reported a moment ago can cover more models of the same account.
      if (this.limitAt(entry.origIndex, request)) continue;
      const provider = entry.provider;

      // Circuit breaker: skip providers whose circuit is open
      if (this.isCircuitOpen(entry)) {
        log.info(`Skipping ${provider.type} (circuit open)`);
        continue;
      }

      this.currentProviderIndex = entry.origIndex;
      this.announce(entry.origIndex, request);

      try {
        log.info(`Trying provider ${i + 1}/${queue.length}: ${provider.type}`);

        const result = await provider.complete(this.requestForProvider(request, entry.origIndex));

        if (result.ok) {
          this.recordSuccess(entry);
          if (i > 0) {
            log.info(`Success with fallback provider: ${provider.type}`);
          }
          return result;
        }

        // Request failed
        lastError = result.error;
        const errorMessage = result.error.message;

        log.warn(`Provider ${provider.type} failed: ${errorMessage}`);
        logError(provider.type, result.error, 'Fallback triggered');
        this.recordFailure(entry);
        this.noteFailure(entry.origIndex, request, result.error);

        // Check if we should try next provider
        if (i < queue.length - 1 && this.shouldFallback(result.error)) {
          const nextProvider = queue[i + 1]?.provider;
          if (nextProvider) {
            log.info(`Switching to next provider: ${nextProvider.type}`);

            if (this.config.onFallback) {
              this.config.onFallback(provider.type, result.error, nextProvider.type);
            }

            logRetry(i + 1, queue.length, result.error, 0);
          }
        }
      } catch (error) {
        const errorObj = error instanceof Error ? error : new Error(String(error));
        lastError = new InternalError(errorObj.message);
        log.error(`Provider ${provider.type} threw exception: ${errorObj.message}`);
        logError(provider.type, errorObj, 'Exception during fallback');
        this.recordFailure(entry);
      }
    }

    // All providers failed
    log.error(`All ${providers.length} providers failed`);
    return err(this.failure(request, lastError));
  }

  /**
   * Stream with automatic fallback
   */
  async *stream(
    request: CompletionRequest
  ): AsyncGenerator<Result<StreamChunk, InternalError>, void, unknown> {
    const providers = this.getAllProviders()
      .map((provider, origIndex) => ({ provider, origIndex }))
      .filter((e) => e.provider.isReady());

    if (providers.length === 0) {
      yield err(new InternalError('No providers are configured or ready'));
      return;
    }

    // If fallback is disabled, just use primary
    if (!this.config.enableFallback) {
      yield* this.primary.stream(request);
      return;
    }

    this.stop = new AbortController();
    let queue = this.usable(providers, request);
    let waited = false;
    let failed: InternalError | null = null;

    for (let i = 0; ; i++) {
      if (i >= queue.length && !waited) {
        waited = true;
        queue = [...queue, ...(await this.waitForLimit(providers, request))];
      }
      const entry = queue[i];
      if (!entry || this.stop.signal.aborted) break;
      // A limit reported a moment ago can cover more models of the same account.
      if (this.limitAt(entry.origIndex, request)) continue;
      const provider = entry.provider;

      // Circuit breaker: skip providers whose circuit is open
      if (this.isCircuitOpen(entry)) {
        log.info(`Stream: Skipping ${provider.type} (circuit open)`);
        continue;
      }

      this.currentProviderIndex = entry.origIndex;
      this.announce(entry.origIndex, request);

      try {
        log.info(`Stream: Trying provider ${i + 1}/${queue.length}: ${provider.type}`);

        let hasYielded = false;
        let hasError = false;
        let lastError: InternalError | null = null;

        const generator = provider.stream(this.requestForProvider(request, entry.origIndex));

        for await (const result of generator) {
          if (!result.ok) {
            hasError = true;
            lastError = result.error;
            break;
          }

          hasYielded = true;
          yield result;

          if (result.value.done) {
            this.recordSuccess(entry);
            return;
          }
        }

        // If we yielded data and finished without error, we're done
        if (hasYielded && !hasError) {
          this.recordSuccess(entry);
          return;
        }

        // If error occurred, try next provider
        if (hasError && lastError) {
          log.warn(`Stream: Provider ${provider.type} failed: ${lastError.message}`);
          this.recordFailure(entry);
          this.noteFailure(entry.origIndex, request, lastError);
          failed = lastError;

          // If we already sent chunks to the client, do NOT retry with another
          // provider — the client would see duplicate/overlapping content.
          // Instead, signal the error and stop.
          if (hasYielded) {
            log.warn('Stream: Partial data already sent — cannot retry. Yielding error.');
            yield err(
              new InternalError(`Stream interrupted after partial data: ${lastError.message}`)
            );
            return;
          }

          // One broken backup must not end the search for a working one.
          if (entry.origIndex > 0 || this.shouldFallback(lastError)) {
            const nextProvider = queue[i + 1]?.provider;
            if (nextProvider) {
              log.info(`Stream: Switching to next provider: ${nextProvider.type}`);

              if (this.config.onFallback) {
                this.config.onFallback(provider.type, lastError, nextProvider.type);
              }
            }
            continue;
          }

          yield err(lastError);
          return;
        }
      } catch (error) {
        const errorObj = error instanceof Error ? error : new Error(String(error));
        log.error(`Stream: Provider ${provider.type} threw exception: ${errorObj.message}`);
        this.recordFailure(entry);

        failed = new InternalError(errorObj.message);
      }
    }

    yield err(this.failure(request, failed));
  }

  /**
   * Count tokens using primary provider
   */
  countTokens(messages: readonly Message[]): number {
    return this.primary.countTokens(messages);
  }

  /**
   * Get models from all providers
   */
  async getModels(): Promise<Result<string[], InternalError>> {
    const allModels: string[] = [];
    const providers = this.getAllProviders().filter((p) => p.isReady());

    for (const provider of providers) {
      const result = await provider.getModels();
      if (result.ok) {
        allModels.push(...result.value);
      }
    }

    return ok([...new Set(allModels)]); // Deduplicate
  }

  /**
   * Determine if we should try the next provider based on the error
   */
  private shouldFallback(error: Error): boolean {
    // Always fallback on timeout
    if (error instanceof TimeoutError) {
      return true;
    }

    // Fallback on internal errors (typically API issues)
    if (error instanceof InternalError) {
      const message = error.message.toLowerCase();

      // Don't fallback on validation errors that would fail everywhere
      if (
        message.includes('invalid api key') ||
        message.includes('api key not configured') ||
        message.includes('not configured')
      ) {
        return false;
      }

      // Fallback on rate limits, server errors, timeouts, connection issues
      if (
        message.includes('timeout') ||
        message.includes('rate limit') ||
        message.includes('429') ||
        message.includes('500') ||
        message.includes('502') ||
        message.includes('503') ||
        message.includes('504') ||
        message.includes('econnreset') ||
        message.includes('econnrefused') ||
        message.includes('etimedout') ||
        message.includes('enotfound') ||
        message.includes('socket') ||
        message.includes('network')
      ) {
        return true;
      }

      // Default: try fallback for unknown errors
      return true;
    }

    // For validation errors, don't fallback (they'll fail everywhere)
    if (error instanceof ValidationError) {
      return false;
    }

    // Unknown error types: try fallback
    return true;
  }

  /**
   * Get the currently active provider type
   */
  getCurrentProvider(): AIProvider {
    const providers = this.getAllProviders();
    return providers[this.currentProviderIndex]?.type ?? this.type;
  }

  /**
   * Health check - check all providers, return best result.
   * Returns 'ok' if at least one provider is reachable.
   */
  async healthCheck(): Promise<Result<ProviderHealthResult, InternalError>> {
    const results: ProviderHealthResult[] = [];

    for (const provider of this.getAllProviders()) {
      const result = await provider.healthCheck();
      if (result.ok) {
        results.push(result.value);
      }
    }

    if (results.length === 0) {
      return err(new InternalError('No providers available for health check'));
    }

    // Return the best result (prefer ok, then lowest latency)
    const okResults = results.filter((r) => r.status === 'ok');
    if (okResults.length > 0) {
      const sorted = okResults.sort(
        (a, b) => (a.latencyMs ?? Infinity) - (b.latencyMs ?? Infinity)
      );
      return ok(sorted[0]!);
    }

    // All unavailable — return the fastest-failing one
    const unavailableResults = results.sort(
      (a, b) => (a.latencyMs ?? Infinity) - (b.latencyMs ?? Infinity)
    );
    return ok(unavailableResults[0]!);
  }

  /**
   * Record telemetry for the current active provider.
   * Delegates to the primary provider's recordMetric.
   */
  async recordMetric(input: {
    modelId: string;
    latencyMs: number;
    error: boolean;
    errorType?: string | null;
    promptTokens?: number | null;
    completionTokens?: number | null;
    costUsd?: number | null;
    workflowId?: string | null;
    agentId?: string | null;
    userId?: string | null;
  }): Promise<void> {
    // Delegate to primary provider (or first available fallback)
    const providers = this.getAllProviders();
    if (providers.length > 0) {
      await providers[0]!.recordMetric(input);
    }
  }

  /**
   * Cancel request on all providers
   */
  cancel(): void {
    this.stop.abort();
    const providers = this.getAllProviders();
    for (const provider of providers) {
      if ('cancel' in provider && typeof provider.cancel === 'function') {
        provider.cancel();
      }
    }
  }
}

/**
 * Create a fallback provider from configuration
 */
export function createFallbackProvider(config: FallbackProviderConfig): FallbackProvider {
  return new FallbackProvider(config);
}

/**
 * Helper to create a provider with common fallbacks
 */
export function createProviderWithFallbacks(
  primary: ProviderConfig,
  options?: {
    fallbacks?: ProviderConfig[];
    enableFallback?: boolean;
    onFallback?: FallbackProviderConfig['onFallback'];
  }
): IProvider {
  // If no fallbacks provided, just return the primary provider
  if (!options?.fallbacks?.length) {
    return createProvider(primary);
  }

  return new FallbackProvider({
    primary,
    fallbacks: options.fallbacks,
    enableFallback: options.enableFallback ?? true,
    onFallback: options.onFallback,
  });
}
