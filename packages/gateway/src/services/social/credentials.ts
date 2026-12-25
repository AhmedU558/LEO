import type { SocialAccount } from '@ownpilot/core/social';
import type { SocialRepository } from '../../db/repositories/social.js';
import { socialProviderRegistry } from './provider-registry.js';

/** Renew this long before expiry, so a token cannot lapse between the check and the call. */
const RENEW_BEFORE_MS = 5 * 60_000;

/**
 * An account's credentials with an access token that still works: one that is about to
 * expire is renewed and stored first. Throws when the platform refuses to renew it.
 */
export async function getValidCredentials(
  repo: SocialRepository,
  account: Pick<SocialAccount, 'id' | 'platform'>
): Promise<{ accessToken: string; refreshToken?: string; expiresAt?: Date } | null> {
  const creds = await repo.getAccountCredentials(account.id);
  if (!creds?.refreshToken || !creds.expiresAt) return creds;
  if (new Date(creds.expiresAt).getTime() - Date.now() > RENEW_BEFORE_MS) return creds;

  const provider = socialProviderRegistry.get(account.platform);
  if (!provider.refreshAccessToken) return creds;
  const fresh = await provider.refreshAccessToken(creds.refreshToken);
  // Google keeps the old refresh token and usually sends no new one.
  const next = { ...fresh, refreshToken: fresh.refreshToken ?? creds.refreshToken };
  await repo.storeCredentials(account.id, next);
  return next;
}
