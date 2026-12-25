import { beforeEach, describe, expect, it, vi } from 'vitest';

const provider = { refreshAccessToken: vi.fn() as ReturnType<typeof vi.fn> | undefined };
vi.mock('./provider-registry.js', () => ({ socialProviderRegistry: { get: () => provider } }));

const { getValidCredentials } = await import('./credentials.js');

const account = { id: 'acc-1', platform: 'youtube' as const };
const inMinutes = (n: number) => new Date(Date.now() + n * 60_000);

describe('getValidCredentials', () => {
  const refresh = vi.fn();
  const repo = { getAccountCredentials: vi.fn(), storeCredentials: vi.fn() };
  const get = () => getValidCredentials(repo as never, account);

  beforeEach(() => {
    vi.clearAllMocks();
    provider.refreshAccessToken = refresh;
  });

  it('leaves a token alone while it is still good', async () => {
    const creds = { accessToken: 'a', refreshToken: 'r', expiresAt: inMinutes(30) };
    repo.getAccountCredentials.mockResolvedValueOnce(creds);
    expect(await get()).toBe(creds);
    expect(refresh).not.toHaveBeenCalled();
  });

  it('renews an expired token, storing it and keeping the old refresh token', async () => {
    repo.getAccountCredentials.mockResolvedValueOnce({
      accessToken: 'old',
      refreshToken: 'r',
      expiresAt: inMinutes(-1),
    });
    const expiresAt = inMinutes(60);
    refresh.mockResolvedValueOnce({ accessToken: 'new', refreshToken: undefined, expiresAt });
    const expected = { accessToken: 'new', refreshToken: 'r', expiresAt };
    expect(await get()).toEqual(expected);
    expect(refresh).toHaveBeenCalledWith('r');
    expect(repo.storeCredentials).toHaveBeenCalledWith('acc-1', expected);
  });

  it('returns what is stored for platforms that cannot renew', async () => {
    provider.refreshAccessToken = undefined;
    const creds = { accessToken: 'a', refreshToken: 'r', expiresAt: inMinutes(-1) };
    repo.getAccountCredentials.mockResolvedValueOnce(creds);
    expect(await get()).toBe(creds);
  });

  it('stores nothing when the platform refuses', async () => {
    repo.getAccountCredentials.mockResolvedValueOnce({
      accessToken: 'a',
      refreshToken: 'r',
      expiresAt: inMinutes(-1),
    });
    refresh.mockRejectedValueOnce(new Error('Connect YouTube again'));
    await expect(get()).rejects.toThrow('Connect YouTube again');
    expect(repo.storeCredentials).not.toHaveBeenCalled();
  });
});
