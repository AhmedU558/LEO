/**
 * Lets LEO go on with another model when the picked one is at its usage limit.
 *
 * It never picks something that could cost more than the user agreed to: their
 * own backup from Model Routing, then models at no higher price from the providers
 * of those two, then models marked free at the other providers they connected. A local
 * model is never replaced by one in the cloud, because its chats stay on the PC.
 */

import {
  createFallbackProvider,
  getProviderConfig,
  type IProvider,
  type ProviderConfig,
} from '@ownpilot/core/agent';
import { modelConfigsRepo } from '../../db/repositories/model-configs.js';
import { getConfiguredProviderIds } from '../app-settings.js';
import { resolveAuthForRequest } from '../auth/oauth-flow.js';
import { getLog } from '../log.js';
import { getProviderApiKey, loadProviderConfig, NATIVE_PROVIDERS } from './cache.js';

const log = getLog('ModelSwitching');

export interface ModelRef {
  provider: string;
  model: string;
}

type Model = NonNullable<ReturnType<typeof getProviderConfig>>['models'][number];

/** Enough choice without a long wait when a whole provider is down. */
const MAX_PER_PROVIDER = 4;
/** LEO's instructions and tools need room. */
const MIN_CONTEXT = 32_000;

/**
 * Models that cannot cost money. A price of 0 is not enough: the catalog also
 * uses it when it has no price, and for routers that pick paid models.
 */
const isFree = (provider: string, id: string) =>
  id.endsWith(':free') ||
  (provider === 'openrouter' && id === 'openrouter/free') ||
  (provider === 'google' && id.startsWith('gemma-'));

const ON_THIS_PC = /\/\/(localhost|127\.|0\.0\.0\.0|\[::1\])/;

const sees = (m: Model) => m.capabilities.includes('vision');

export async function findBackupModels(picked: ModelRef, backup?: ModelRef): Promise<ModelRef[]> {
  const found = [
    ...(backup ? [backup] : []),
    // The user's own backup must work even when these can't be looked up.
    ...(await findOthers(picked, backup).catch((error) => {
      log.warn(`Cannot look up more models: ${String(error)}`);
      return [];
    })),
  ];
  const seen = new Set([`${picked.provider}/${picked.model}`]);
  return found.filter(({ provider, model }) => {
    const id = `${provider}/${model}`;
    return !seen.has(id) && !!seen.add(id);
  });
}

async function findOthers(picked: ModelRef, backup?: ModelRef): Promise<ModelRef[]> {
  const known = getProviderConfig(picked.provider);
  const found: ModelRef[] = [];

  if (known && !ON_THIS_PC.test(known.baseUrl ?? '')) {
    // Choosing a model means agreeing to its price at that provider.
    const agreed = new Map(
      [backup, picked].flatMap((ref) => {
        const m = getProviderConfig(ref?.provider ?? '')?.models.find((x) => x.id === ref?.model);
        return ref && m ? [[ref.provider, m] as const] : [];
      })
    );
    const [connected, offModels, offProviders] = await Promise.all([
      getConfiguredProviderIds(),
      modelConfigsRepo.getDisabledModelIds(),
      modelConfigsRepo.getDisabledBuiltinProviderIds(),
    ]);
    const others = [...connected].filter((p) => !agreed.has(p) && !offProviders.has(p));

    for (const provider of new Set([picked.provider, ...agreed.keys(), ...others])) {
      const price = agreed.get(provider);
      const affordable = (m: Model) =>
        isFree(provider, m.id) ||
        (!!price &&
          m.inputPrice > 0 &&
          m.outputPrice > 0 &&
          m.inputPrice <= price.inputPrice &&
          m.outputPrice <= price.outputPrice);
      found.push(
        ...(getProviderConfig(provider)?.models ?? [])
          .filter(
            (m) =>
              affordable(m) &&
              m.capabilities.includes('function_calling') &&
              m.contextWindow >= MIN_CONTEXT &&
              !/guard/i.test(m.id) &&
              !offModels.has(`${provider}/${m.id}`)
          )
          .sort(
            (a, b) =>
              Number(sees(b)) - Number(sees(a)) ||
              b.inputPrice - a.inputPrice ||
              b.contextWindow - a.contextWindow
          )
          .slice(0, MAX_PER_PROVIDER)
          .map((m) => ({ provider, model: m.id }))
      );
    }
  }

  return found;
}

/** A provider that switches by itself, or undefined when there is nothing to switch to. */
export async function createSwitchingProvider(
  primary: ProviderConfig,
  picked: ModelRef,
  backup?: ModelRef
): Promise<IProvider | undefined> {
  try {
    const configs = new Map<string, ProviderConfig | null>([[picked.provider, primary]]);
    const fallbacks: ProviderConfig[] = [];
    for (const { provider, model } of await findBackupModels(picked, backup)) {
      if (!configs.has(provider)) {
        const resolvedAuth = await resolveAuthForRequest(provider);
        const apiKey = resolvedAuth?.value ?? (await getProviderApiKey(provider));
        const config = loadProviderConfig(provider);
        configs.set(
          provider,
          apiKey
            ? {
                id: provider,
                provider: (NATIVE_PROVIDERS.has(provider)
                  ? provider
                  : 'openai') as ProviderConfig['provider'],
                apiKey,
                resolvedAuth,
                baseUrl: config?.baseUrl,
                headers: config?.headers,
              }
            : null
        );
      }
      const config = configs.get(provider);
      if (!config) continue;
      const info = getProviderConfig(provider)?.models.find((m) => m.id === model);
      fallbacks.push({
        ...config,
        defaultModel: { model },
        ...(info && { features: { ...config.features, vision: sees(info) } }),
      });
    }
    if (!fallbacks.length) return undefined;
    return createFallbackProvider({
      primary,
      fallbacks,
      onFallback: (failed, error, next) =>
        log.warn(`${picked.model}: ${String(failed)} -> ${String(next)}: ${error.message}`),
    });
  } catch (error) {
    log.warn(`No backup models for ${picked.provider}/${picked.model}: ${String(error)}`);
    return undefined;
  }
}
