import { getUserId, getWorkspaceId } from './helpers.js';
import { Hono, type Context } from 'hono';
import { apiResponse, apiError, ERROR_CODES, parseJsonBody } from './helpers.js';
import { SocialService } from '../services/social/service.js';

import { SocialRepository } from '../db/repositories/social.js';
import { socialProviderRegistry } from '../services/social/provider-registry.js';
import { randomUUID } from 'node:crypto';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import {
  LINKEDIN_PAGE_SCOPES,
  LINKEDIN_SCOPES,
  type LinkedInProvider,
} from '../services/social/providers/linkedin.js';
import { YOUTUBE_SCOPES } from '../services/social/providers/youtube.js';

export const socialRoutes = new Hono();

socialRoutes.get('/accounts', async (c) => {
  const service = new SocialService(getUserId(c), getWorkspaceId(c));
  const accounts = await service.listAccounts();
  return apiResponse(c, { accounts });
});

socialRoutes.get('/accounts/:id/status', async (c) => {
  const service = new SocialService(getUserId(c), getWorkspaceId(c));
  const status = await service.getAccountStatus(c.req.param('id'));
  return apiResponse(c, { status });
});

socialRoutes.get('/publish', async (c) => {
  const repo = new SocialRepository(getUserId(c), getWorkspaceId(c));
  const content = await repo.listPublishRequests();
  return apiResponse(c, { content });
});

socialRoutes.post('/publish', async (c) => {
  const body = (await parseJsonBody(c)) as Record<string, unknown>;
  if (!body || !body.text || !body.platform || !body.accountId) {
    return apiError(c, { code: ERROR_CODES.INVALID_INPUT, message: 'Missing fields' }, 400);
  }

  const { MediaService } = await import('../services/media/service.js');
  const mediaService = new MediaService(getUserId(c), getWorkspaceId(c));
  const resolvedMedia = [];
  if (body.mediaAssetIds && Array.isArray(body.mediaAssetIds)) {
    for (const id of body.mediaAssetIds) {
      const asset = await mediaService.getMedia(id);
      if (asset) resolvedMedia.push(asset);
    }
  }
  body.media = resolvedMedia;

  const service = new SocialService(getUserId(c), getWorkspaceId(c));
  try {
    const result = await service.createPublishTask(
      body as unknown as Parameters<SocialService['createPublishTask']>[0]
    );
    return apiResponse(c, result);
  } catch (err: unknown) {
    return apiError(c, { code: ERROR_CODES.INTERNAL_ERROR, message: (err as Error).message }, 500);
  }
});

socialRoutes.get('/publish/:id', async (c) => {
  const service = new SocialService(getUserId(c), getWorkspaceId(c));
  const request = await service.getPublishStatus(c.req.param('id'));
  if (!request) return apiError(c, { code: ERROR_CODES.NOT_FOUND, message: 'Not found' }, 404);
  return apiResponse(c, { request });
});

socialRoutes.post('/publish/:id/cancel', async (c) => {
  const service = new SocialService(getUserId(c), getWorkspaceId(c));
  try {
    const success = await service.cancelPublish(c.req.param('id'));
    return apiResponse(c, { success });
  } catch (err: unknown) {
    return apiError(c, { code: ERROR_CODES.INTERNAL_ERROR, message: (err as Error).message }, 500);
  }
});

socialRoutes.post('/publish/:id/reconcile', async (c) => {
  const service = new SocialService(getUserId(c), getWorkspaceId(c));
  try {
    const result = await service.reconcilePublish(c.req.param('id'));
    return apiResponse(c, result);
  } catch (err: unknown) {
    return apiError(c, { code: ERROR_CODES.INTERNAL_ERROR, message: (err as Error).message }, 500);
  }
});

// The OAuth `state` is kept in an httpOnly cookie and checked on the way back, so a
// callback LEO didn't start (login CSRF) is rejected.
const stateCookie = (platform: string) => ({
  name: `leo_${platform}_oauth_state`,
  path: `/api/v1/social/${platform}`,
});
const callbackUrl = (c: Context, platform: string) =>
  `${new URL(c.req.url).origin}/api/v1/social/${platform}/callback`;

/** Starts a sign-in and returns its `state`; `mode` comes back from finishOAuth. */
function startOAuth(c: Context, platform: string, mode?: string): string {
  const state = randomUUID();
  const { name, path } = stateCookie(platform);
  setCookie(c, name, mode ? `${state}|${mode}` : state, {
    httpOnly: true,
    sameSite: 'Lax',
    secure: new URL(c.req.url).protocol === 'https:',
    path,
    maxAge: 600,
  });
  return state;
}

function finishOAuth(
  c: Context,
  platform: string,
  label: string
): { code: string; mode?: string } | { error: string } {
  const { name, path } = stateCookie(platform);
  const [expected, mode] = (getCookie(c, name) ?? '').split('|');
  deleteCookie(c, name, { path });

  const denied = c.req.query('error_description') ?? c.req.query('error');
  if (denied) return { error: `${label}: ${denied}` };
  const code = c.req.query('code');
  if (!code || !expected || c.req.query('state') !== expected) {
    return { error: `${label} sign-in expired or was not started here. Try Connect again.` };
  }
  return { code, mode };
}

const backToSocialPage = (c: Context, query: Record<string, string>) =>
  c.redirect(`/social?${new URLSearchParams(query).toString()}`);

socialRoutes.get('/youtube/connect', async (c) => {
  const clientId = process.env.YOUTUBE_CLIENT_ID;
  if (!clientId || !process.env.YOUTUBE_CLIENT_SECRET) {
    return backToSocialPage(c, {
      error: 'YouTube is not set up: add YOUTUBE_CLIENT_ID and YOUTUBE_CLIENT_SECRET to .env',
    });
  }
  return c.redirect(
    'https://accounts.google.com/o/oauth2/v2/auth?' +
      new URLSearchParams({
        client_id: clientId,
        redirect_uri: callbackUrl(c, 'youtube'),
        response_type: 'code',
        scope: YOUTUBE_SCOPES,
        access_type: 'offline',
        prompt: 'consent',
        state: startOAuth(c, 'youtube'),
      }).toString()
  );
});

socialRoutes.get('/youtube/callback', async (c) => {
  const oauth = finishOAuth(c, 'youtube', 'YouTube');
  if ('error' in oauth) return backToSocialPage(c, oauth);

  try {
    const auth = await socialProviderRegistry
      .get('youtube')
      .connect(oauth.code, callbackUrl(c, 'youtube'));
    await new SocialRepository(getUserId(c), getWorkspaceId(c)).createAccount({
      id: `acc_${randomUUID()}`,
      platform: 'youtube',
      accountId: auth.accountId!,
      userId: getUserId(c),
      workspaceId: getWorkspaceId(c),
      accountName: auth.accountName!,
      profileUrl: auth.profileUrl,
      status: 'active',
      accessToken: auth.accessToken,
      refreshToken: auth.refreshToken,
      expiresAt: auth.expiresAt,
    });
    return backToSocialPage(c, { connected: 'youtube' });
  } catch (err: unknown) {
    return backToSocialPage(c, { error: (err as Error).message });
  }
});

socialRoutes.get('/instagram/connect', async (c) => {
  const clientId = process.env.META_CLIENT_ID || '';
  const redirectUri = `${new URL(c.req.url).origin}/api/v1/social/instagram/callback`;
  const state = randomUUID();

  const authUrl =
    `https://www.facebook.com/v19.0/dialog/oauth?` +
    new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: 'instagram_basic,instagram_content_publish,pages_show_list,pages_read_engagement',
      state,
    }).toString();

  return c.redirect(authUrl);
});

socialRoutes.get('/instagram/callback', async (c) => {
  const code = c.req.query('code');
  if (!code) return apiError(c, { code: ERROR_CODES.INVALID_INPUT, message: 'Missing code' }, 400);

  const redirectUri = `${new URL(c.req.url).origin}/api/v1/social/instagram/callback`;
  const provider = socialProviderRegistry.get('instagram');

  try {
    const authData = await provider.connect(code, redirectUri);

    const repo = new SocialRepository(getUserId(c), getWorkspaceId(c));

    await repo.createAccount({
      id: `acc_${randomUUID()}`,
      platform: 'instagram',
      accountId: authData.accountId!,
      userId: getUserId(c),
      workspaceId: getWorkspaceId(c),
      accountName: authData.accountName!,
      profileUrl: authData.profileUrl,
      status: 'active',
      // Stored by the same upsert that creates (or, on reconnect, refreshes)
      // the account. A separate storeCredentials(authData.accountId) matched
      // the platform id against the internal row id, so it updated nothing.
      accessToken: authData.accessToken!,
      refreshToken: authData.refreshToken,
    });

    return apiResponse(c, { success: true, message: 'Instagram account connected' });
  } catch (err: unknown) {
    return apiError(c, { code: ERROR_CODES.INTERNAL_ERROR, message: (err as Error).message }, 500);
  }
});

socialRoutes.get('/facebook/connect', async (c) => {
  const clientId = process.env.META_CLIENT_ID || '';
  const redirectUri = `${new URL(c.req.url).origin}/api/v1/social/facebook/callback`;
  const state = randomUUID();

  const authUrl =
    `https://www.facebook.com/v19.0/dialog/oauth?` +
    new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: 'pages_manage_posts,pages_read_engagement,pages_show_list',
      state,
    }).toString();

  return c.redirect(authUrl);
});

socialRoutes.get('/facebook/callback', async (c) => {
  const code = c.req.query('code');
  if (!code) return apiError(c, { code: ERROR_CODES.INVALID_INPUT, message: 'Missing code' }, 400);

  const redirectUri = `${new URL(c.req.url).origin}/api/v1/social/facebook/callback`;

  try {
    // 1. Exchange code
    const tokenRes = await fetch(
      `https://graph.facebook.com/v19.0/oauth/access_token?client_id=${process.env.META_CLIENT_ID}&client_secret=${process.env.META_CLIENT_SECRET}&redirect_uri=${encodeURIComponent(redirectUri)}&code=${code}`
    );
    if (!tokenRes.ok) throw new Error('Failed to exchange code');
    const tokenData = await tokenRes.json();

    // 2. Fetch pages
    const pagesRes = await fetch(
      `https://graph.facebook.com/v19.0/me/accounts?fields=id,name,access_token&access_token=${(tokenData as { access_token?: string }).access_token}`
    );
    if (!pagesRes.ok) throw new Error('Failed to fetch pages');
    const pagesData = await pagesRes.json();

    const repo = new SocialRepository(getUserId(c), getWorkspaceId(c));

    const pages =
      (pagesData as { data?: Array<{ id?: string; name?: string; access_token?: string }> }).data ||
      [];
    for (const page of pages) {
      if (!page.id || !page.access_token) continue;
      await repo.createAccount({
        id: `acc_${randomUUID()}`,
        platform: 'facebook',
        accountId: page.id,
        userId: getUserId(c),
        workspaceId: getWorkspaceId(c),
        // account_name is NOT NULL: a nameless page must not abort the batch.
        accountName: page.name ?? page.id,
        profileUrl: `https://facebook.com/${page.id}`,
        status: 'active',
        accessToken: page.access_token,
      });
    }

    return apiResponse(c, { success: true, message: `Connected ${pages.length} Facebook pages` });
  } catch (err: unknown) {
    return apiError(c, { code: ERROR_CODES.INTERNAL_ERROR, message: (err as Error).message }, 500);
  }
});

socialRoutes.get('/linkedin/connect', async (c) => {
  const clientId = process.env.LINKEDIN_CLIENT_ID;
  if (!clientId || !process.env.LINKEDIN_CLIENT_SECRET) {
    return apiError(
      c,
      {
        code: ERROR_CODES.SERVICE_UNAVAILABLE,
        message:
          'LinkedIn is not set up: add LINKEDIN_CLIENT_ID and LINKEDIN_CLIENT_SECRET to .env',
      },
      503
    );
  }
  // `?pages=1` also asks for company-page access (needs the Community Management API).
  const pages = c.req.query('pages') === '1';
  return c.redirect(
    'https://www.linkedin.com/oauth/v2/authorization?' +
      new URLSearchParams({
        response_type: 'code',
        client_id: clientId,
        redirect_uri: callbackUrl(c, 'linkedin'),
        state: startOAuth(c, 'linkedin', pages ? 'pages' : undefined),
        scope: pages ? LINKEDIN_PAGE_SCOPES : LINKEDIN_SCOPES,
      }).toString()
  );
});

socialRoutes.get('/linkedin/callback', async (c) => {
  const oauth = finishOAuth(c, 'linkedin', 'LinkedIn');
  if ('error' in oauth) return backToSocialPage(c, oauth);
  const back = (query: Record<string, string>) => backToSocialPage(c, query);

  try {
    const linkedin = socialProviderRegistry.get('linkedin') as LinkedInProvider;
    const auth = await linkedin.connect(oauth.code, callbackUrl(c, 'linkedin'));
    const repo = new SocialRepository(getUserId(c), getWorkspaceId(c));
    await repo.createAccount({
      id: `acc_${randomUUID()}`,
      platform: 'linkedin',
      accountId: auth.accountId!,
      userId: getUserId(c),
      workspaceId: getWorkspaceId(c),
      accountName: auth.accountName!,
      profileUrl: auth.profileUrl,
      status: 'active',
      accessToken: auth.accessToken,
      refreshToken: auth.refreshToken,
      expiresAt: auth.expiresAt,
    });
    if (oauth.mode === 'pages') {
      const companyPages = await linkedin.listAdminPages(auth.accessToken);
      if (companyPages.length === 0) {
        return back({ error: 'LinkedIn: you are not an admin of any company page.' });
      }
      for (const page of companyPages) {
        await repo.createAccount({
          id: `acc_${randomUUID()}`,
          platform: 'linkedin',
          accountId: page.urn,
          userId: getUserId(c),
          workspaceId: getWorkspaceId(c),
          accountName: page.name,
          profileUrl: `https://www.linkedin.com/company/${page.urn.split(':').pop()}`,
          status: 'active',
          accessToken: auth.accessToken,
          refreshToken: auth.refreshToken,
          expiresAt: auth.expiresAt,
        });
      }
      return back({ connected: 'linkedin-pages' });
    }
    return back({ connected: 'linkedin' });
  } catch (err: unknown) {
    return back({ error: (err as Error).message });
  }
});

socialRoutes.get('/tiktok/connect', async (c) => {
  const clientKey = process.env.TIKTOK_CLIENT_KEY || '';
  const redirectUri = `${new URL(c.req.url).origin}/api/v1/social/tiktok/callback`;
  const state = randomUUID();

  const authUrl =
    `https://www.tiktok.com/v2/auth/authorize/?` +
    new URLSearchParams({
      client_key: clientKey,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: 'user.info.basic,video.publish',
      state,
    }).toString();

  return c.redirect(authUrl);
});

socialRoutes.get('/tiktok/callback', async (c) => {
  const code = c.req.query('code');
  if (!code) return apiError(c, { code: ERROR_CODES.INVALID_INPUT, message: 'Missing code' }, 400);

  const redirectUri = `${new URL(c.req.url).origin}/api/v1/social/tiktok/callback`;
  const provider = socialProviderRegistry.get('tiktok');

  try {
    const authData = await provider.connect(code, redirectUri);
    const repo = new SocialRepository(getUserId(c), getWorkspaceId(c));

    await repo.createAccount({
      id: `acc_${randomUUID()}`,
      platform: 'tiktok',
      accountId: authData.accountId!,
      userId: getUserId(c),
      workspaceId: getWorkspaceId(c),
      accountName: authData.accountName!,
      profileUrl: authData.profileUrl,
      status: 'active',
      // Stored by the same upsert that creates (or, on reconnect, refreshes)
      // the account. A separate storeCredentials(authData.accountId) matched
      // the platform id against the internal row id, so it updated nothing.
      accessToken: authData.accessToken!,
      refreshToken: authData.refreshToken,
    });

    return apiResponse(c, { success: true, message: 'TikTok account connected' });
  } catch (err: unknown) {
    return apiError(c, { code: ERROR_CODES.INTERNAL_ERROR, message: (err as Error).message }, 500);
  }
});

import { CampaignService } from '../services/social/campaign-service.js';

import { getIdempotencyKeysRepository } from '../db/repositories/idempotency-keys.js';

socialRoutes.post('/campaigns', async (c) => {
  const userId = getUserId(c);
  const workspaceId = getWorkspaceId(c);
  const idempotencyKey = c.req.header('Idempotency-Key');

  if (idempotencyKey) {
    const repo = getIdempotencyKeysRepository();
    const existing = await repo.getRecord(userId, idempotencyKey);
    if (existing) {
      if ((existing.result as { status?: string }).status === 'FAILED') {
        // If it failed previously, allow retry by deleting the key or just proceed
        // But for safe idempotency, we return the failed result. Let's just return it.
      }
      return apiResponse(c, existing.result);
    }
  }

  try {
    const body = await c.req.json();
    const service = new CampaignService(userId, workspaceId);

    // Check if campaign already exists for this contentItemId and same scheduledFor to prevent duplicates
    // We can list campaigns and find one.
    const existingCampaigns = await service.listCampaigns();
    const duplicate = existingCampaigns.find(
      (camp) =>
        camp.contentItemId === body.contentItemId &&
        camp.scheduledFor === body.scheduledFor &&
        camp.status !== 'FAILED' &&
        camp.status !== 'CANCELLED'
    );

    if (duplicate) {
      return apiResponse(c, duplicate);
    }

    const campaign = await service.createCampaign(body);

    if (idempotencyKey) {
      const repo = getIdempotencyKeysRepository();
      await repo.setRecord(userId, idempotencyKey, campaign);
    }
    return apiResponse(c, campaign);
  } catch (err: unknown) {
    return apiError(c, { code: ERROR_CODES.INVALID_INPUT, message: (err as Error).message }, 400);
  }
});

socialRoutes.get('/campaigns', async (c) => {
  const service = new CampaignService(getUserId(c), getWorkspaceId(c));
  const campaigns = await service.listCampaignsWithResults();
  return apiResponse(c, campaigns);
});

socialRoutes.get('/campaigns/:id', async (c) => {
  const service = new CampaignService(getUserId(c), getWorkspaceId(c));
  const id = c.req.param('id');
  const campaign = await service.getCampaign(id);
  if (!campaign)
    return apiError(c, { code: ERROR_CODES.NOT_FOUND, message: 'Campaign not found' }, 404);
  const targets = await service.getCampaignTargets(id);
  return apiResponse(c, { ...campaign, targets });
});

socialRoutes.post('/campaigns/:id/cancel', async (c) => {
  const service = new CampaignService(getUserId(c), getWorkspaceId(c));
  const id = c.req.param('id');
  try {
    await service.cancelCampaign(id);
    return apiResponse(c, { success: true });
  } catch (err: unknown) {
    return apiError(c, { code: ERROR_CODES.INTERNAL_ERROR, message: (err as Error).message }, 500);
  }
});

socialRoutes.post('/campaigns/:id/reconcile', async (c) => {
  const service = new CampaignService(getUserId(c), getWorkspaceId(c));
  const id = c.req.param('id');
  try {
    await service.reconcileCampaign(id);
    const campaign = await service.getCampaign(id);
    const targets = await service.getCampaignTargets(id);
    return apiResponse(c, { ...campaign, targets });
  } catch (err: unknown) {
    return apiError(c, { code: ERROR_CODES.INTERNAL_ERROR, message: (err as Error).message }, 500);
  }
});
