import { beforeEach, describe, expect, it, vi } from 'vitest';

const catalog: Record<string, { baseUrl?: string; models: unknown[] }> = {};
const createFallbackProvider = vi.fn((config: unknown) => config);
vi.mock('@ownpilot/core/agent', () => ({
  getProviderConfig: (id: string) => catalog[id] ?? null,
  createFallbackProvider: (config: unknown) => createFallbackProvider(config),
}));
const repo = {
  getDisabledModelIds: vi.fn(async () => new Set<string>()),
  getDisabledBuiltinProviderIds: vi.fn(async () => new Set<string>()),
};
vi.mock('../../db/repositories/model-configs.js', () => ({ modelConfigsRepo: repo }));
let connected: string[] = [];
vi.mock('../app-settings.js', () => ({
  getConfiguredProviderIds: async () => new Set(connected),
}));
vi.mock('../auth/oauth-flow.js', () => ({ resolveAuthForRequest: async () => undefined }));
const getProviderApiKey = vi.fn(async (id: string): Promise<string | undefined> => `${id}-key`);
vi.mock('./cache.js', () => ({
  getProviderApiKey: (id: string) => getProviderApiKey(id),
  loadProviderConfig: (id: string) => ({ baseUrl: `https://${id}` }),
  NATIVE_PROVIDERS: new Set(['google']),
}));
vi.mock('../log.js', () => ({ getLog: () => ({ warn: vi.fn() }) }));

const { findBackupModels, createSwitchingProvider } = await import('./model-switching.js');

const model = (id: string, price: [number, number], more: object = {}) => ({
  id,
  inputPrice: price[0],
  outputPrice: price[1],
  contextWindow: 131_072,
  capabilities: ['chat', 'function_calling'],
  ...more,
});
const sees = { capabilities: ['chat', 'function_calling', 'vision'] };

beforeEach(() => {
  vi.clearAllMocks();
  connected = ['groq', 'openrouter', 'google', 'openai'];
  Object.assign(catalog, {
    groq: {
      models: [
        model('qwen', [0.8, 4], sees),
        model('gpt-oss-20b', [0.17, 0.36]),
        model('gpt-oss-120b', [0.33, 0.71]),
        model('gpt-oss-safeguard', [0.17, 0.36]),
        model('pricey', [3, 15]),
        model('no-price', [0, 0]),
        model('no-tools', [0.1, 0.1], { capabilities: ['chat'] }),
        model('tiny', [0.1, 0.1], { contextWindow: 8000 }),
      ],
    },
    openrouter: {
      models: [
        model('paid', [0.01, 0.01]),
        model('openrouter/auto', [0, 0]),
        model('text:free', [0, 0]),
        model('vision:free', [0, 0], sees),
      ],
    },
    google: { models: [model('gemini-pro', [2, 10]), model('gemma-4', [0, 0], sees)] },
    openai: { models: [model('gpt', [0.1, 0.1])] },
    lmstudio: { baseUrl: 'http://127.0.0.1:1234/v1', models: [model('local', [0, 0])] },
  });
});

const names = async (...args: Parameters<typeof findBackupModels>) =>
  (await findBackupModels(...args)).map((m) => `${m.provider}/${m.model}`);

describe('findBackupModels', () => {
  it('offers nothing that could cost more than the picked model', async () => {
    expect(await names({ provider: 'groq', model: 'qwen' })).toEqual([
      'groq/gpt-oss-120b',
      'groq/gpt-oss-20b',
      'openrouter/vision:free',
      'openrouter/text:free',
      'google/gemma-4',
    ]);
  });

  it('goes from a free model only to free ones', async () => {
    expect(await names({ provider: 'openrouter', model: 'text:free' })).toEqual([
      'openrouter/vision:free',
      'google/gemma-4',
    ]);
  });

  it("puts the user's own backup first, then others at no higher price there", async () => {
    expect(
      await names(
        { provider: 'openrouter', model: 'text:free' },
        { provider: 'groq', model: 'qwen' }
      )
    ).toEqual([
      'groq/qwen',
      'openrouter/vision:free',
      'groq/gpt-oss-120b',
      'groq/gpt-oss-20b',
      'google/gemma-4',
    ]);
  });

  it('leaves out what the user turned off or did not connect', async () => {
    connected = ['groq', 'openrouter', 'google'];
    repo.getDisabledModelIds.mockResolvedValue(new Set(['groq/gpt-oss-120b']));
    repo.getDisabledBuiltinProviderIds.mockResolvedValue(new Set(['openrouter']));
    expect(await names({ provider: 'groq', model: 'qwen' })).toEqual([
      'groq/gpt-oss-20b',
      'google/gemma-4',
    ]);
    repo.getDisabledModelIds.mockResolvedValue(new Set());
    repo.getDisabledBuiltinProviderIds.mockResolvedValue(new Set());
  });

  it('never moves a local model to the cloud, unless the user set that backup', async () => {
    expect(await names({ provider: 'lmstudio', model: 'local' })).toEqual([]);
    expect(await names({ provider: 'my-ollama', model: 'llama' })).toEqual([]);
    expect(
      await names({ provider: 'my-ollama', model: 'llama' }, { provider: 'groq', model: 'qwen' })
    ).toEqual(['groq/qwen']);
  });
});

describe('when the settings cannot be read', () => {
  it("still uses the user's own backup", async () => {
    repo.getDisabledModelIds.mockRejectedValueOnce(new Error('database is down'));
    expect(
      await names({ provider: 'groq', model: 'qwen' }, { provider: 'google', model: 'gemini-pro' })
    ).toEqual(['google/gemini-pro']);
  });
});

describe('createSwitchingProvider', () => {
  const primary = { provider: 'openai', apiKey: 'mine', baseUrl: 'https://groq' } as const;

  it('gives every backup its own key, address and model name', async () => {
    getProviderApiKey.mockImplementation(async (id) =>
      id === 'openrouter' ? undefined : `${id}-key`
    );
    await createSwitchingProvider(primary, { provider: 'groq', model: 'qwen' });
    const { fallbacks } = createFallbackProvider.mock.calls[0]![0] as {
      fallbacks: Record<string, unknown>[];
    };
    expect(fallbacks).toMatchObject([
      { apiKey: 'mine', defaultModel: { model: 'gpt-oss-120b' }, features: { vision: false } },
      { apiKey: 'mine', defaultModel: { model: 'gpt-oss-20b' } },
      {
        provider: 'google',
        apiKey: 'google-key',
        baseUrl: 'https://google',
        defaultModel: { model: 'gemma-4' },
        features: { vision: true },
      },
    ]);
  });

  it('is left out when there is nothing to switch to, or the settings cannot be read', async () => {
    connected = [];
    expect(await createSwitchingProvider(primary, { provider: 'x', model: 'y' })).toBeUndefined();
    repo.getDisabledModelIds.mockRejectedValueOnce(new Error('database is down'));
    expect(
      await createSwitchingProvider(primary, { provider: 'groq', model: 'qwen' })
    ).toBeUndefined();
  });
});
