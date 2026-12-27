/**
 * Social routes tests.
 *
 * Collaborators are mocked so these pin the route's own behaviour: input
 * validation, status codes, error mapping, idempotency and duplicate handling,
 * and -- in every OAuth callback -- that the tokens are stored by the same
 * upsert that creates the account.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Hono } from 'hono';

const m = vi.hoisted(() => ({
  social: {
    listAccounts: vi.fn(),
    getAccountStatus: vi.fn(),
    createPublishTask: vi.fn(),
    getPublishStatus: vi.fn(),
    cancelPublish: vi.fn(),
    reconcilePublish: vi.fn(),
  },
  repo: { listPublishRequests: vi.fn(), createAccount: vi.fn(), storeCredentials: vi.fn() },
  provider: { connect: vi.fn(), listAdminPages: vi.fn(), connectPages: vi.fn() },
  registryGet: vi.fn(),
  media: { getMedia: vi.fn() },
  campaign: {
    listCampaigns: vi.fn(),
    listCampaignsWithResults: vi.fn(),
    createCampaign: vi.fn(),
    getCampaign: vi.fn(),
    getCampaignTargets: vi.fn(),
    cancelCampaign: vi.fn(),
    reconcileCampaign: vi.fn(),
  },
  idem: { getRecord: vi.fn(), setRecord: vi.fn() },
  ctor: { social: vi.fn(), repo: vi.fn() },
}));

vi.mock('../services/social/service.js', () => ({
  SocialService: vi.fn(function (this: unknown, ...args: unknown[]) {
    m.ctor.social(...args);
    return m.social;
  }),
}));
vi.mock('../db/repositories/social.js', () => ({
  SocialRepository: vi.fn(function (this: unknown, ...args: unknown[]) {
    m.ctor.repo(...args);
    return m.repo;
  }),
}));
vi.mock('../services/social/provider-registry.js', () => ({
  socialProviderRegistry: { get: m.registryGet },
}));
vi.mock('../services/media/service.js', () => ({
  MediaService: vi.fn(function () {
    return m.media;
  }),
}));
vi.mock('../services/social/campaign-service.js', () => ({
  CampaignService: vi.fn(function () {
    return m.campaign;
  }),
}));
vi.mock('../db/repositories/idempotency-keys.js', () => ({
  getIdempotencyKeysRepository: () => m.idem,
}));

const { socialRoutes } = await import('./social.js');

const BASE = '/api/v1/social';

describe('social routes', () => {
  let app: Hono;
  const json = (body: unknown) => ({
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

  beforeEach(() => {
    vi.clearAllMocks();
    m.registryGet.mockReturnValue(m.provider);
    app = new Hono();
    app.use('*', async (c, next) => {
      c.set('userId' as never, 'user-1' as never);
      await next();
    });
    app.route(BASE, socialRoutes);
  });

  afterEach(() => vi.unstubAllGlobals());

  describe('accounts', () => {
    it('lists accounts for the caller and workspace', async () => {
      m.social.listAccounts.mockResolvedValueOnce([{ id: 'acc-1' }]);
      const res = await app.request(`${BASE}/accounts`, { headers: { 'X-Workspace-ID': 'ws-9' } });
      expect(res.status).toBe(200);
      expect((await res.json()).data.accounts).toEqual([{ id: 'acc-1' }]);
      expect(m.ctor.social).toHaveBeenCalledWith('user-1', 'ws-9');
    });

    it('reports one account’s status', async () => {
      m.social.getAccountStatus.mockResolvedValueOnce('active');
      const res = await app.request(`${BASE}/accounts/acc-1/status`);
      expect((await res.json()).data.status).toBe('active');
      expect(m.social.getAccountStatus).toHaveBeenCalledWith('acc-1');
    });
  });

  describe('publishing', () => {
    it('lists publish requests', async () => {
      m.repo.listPublishRequests.mockResolvedValueOnce([{ id: 'req-1' }]);
      const res = await app.request(`${BASE}/publish`);
      expect((await res.json()).data.content).toEqual([{ id: 'req-1' }]);
      expect(m.ctor.repo).toHaveBeenCalledWith('user-1', 'default');
    });

    it.each([
      ['text', { platform: 'youtube', accountId: 'a' }],
      ['platform', { text: 't', accountId: 'a' }],
      ['accountId', { text: 't', platform: 'youtube' }],
    ])('rejects a publish request without %s', async (_field, body) => {
      const res = await app.request(`${BASE}/publish`, json(body));
      expect(res.status).toBe(400);
      expect(m.social.createPublishTask).not.toHaveBeenCalled();
    });

    it('resolves only the media assets that exist', async () => {
      m.media.getMedia.mockImplementation(async (id: string) => (id === 'm-1' ? { id } : null));
      m.social.createPublishTask.mockResolvedValueOnce({ taskId: 't-1' });
      const res = await app.request(
        `${BASE}/publish`,
        json({ text: 't', platform: 'youtube', accountId: 'a', mediaAssetIds: ['m-1', 'gone'] })
      );
      expect(res.status).toBe(200);
      expect((await res.json()).data).toEqual({ taskId: 't-1' });
      expect(m.social.createPublishTask.mock.calls[0]![0].media).toEqual([{ id: 'm-1' }]);
    });

    it('publishes with no media when none are referenced', async () => {
      m.social.createPublishTask.mockResolvedValueOnce({ taskId: 't-2' });
      await app.request(
        `${BASE}/publish`,
        json({ text: 't', platform: 'youtube', accountId: 'a' })
      );
      expect(m.media.getMedia).not.toHaveBeenCalled();
      expect(m.social.createPublishTask.mock.calls[0]![0].media).toEqual([]);
    });

    it('maps a publish failure to 500', async () => {
      m.social.createPublishTask.mockRejectedValueOnce(new Error('Account disconnected'));
      const res = await app.request(
        `${BASE}/publish`,
        json({ text: 't', platform: 'youtube', accountId: 'a' })
      );
      expect(res.status).toBe(500);
      expect((await res.json()).error.message).toBe('Account disconnected');
    });

    it('returns a publish request, or 404 when unknown', async () => {
      m.social.getPublishStatus.mockResolvedValueOnce({ id: 'req-1' });
      expect((await (await app.request(`${BASE}/publish/req-1`)).json()).data.request).toEqual({
        id: 'req-1',
      });
      m.social.getPublishStatus.mockResolvedValueOnce(null);
      expect((await app.request(`${BASE}/publish/missing`)).status).toBe(404);
    });

    it.each([
      ['cancel', 'cancelPublish', { success: true }],
      ['reconcile', 'reconcilePublish', { state: 'PUBLISHED' }],
    ] as const)('%s succeeds and maps failure to 500', async (action, method, ok) => {
      m.social[method].mockResolvedValueOnce(method === 'cancelPublish' ? true : ok);
      const res = await app.request(`${BASE}/publish/req-1/${action}`, { method: 'POST' });
      expect(res.status).toBe(200);
      expect((await res.json()).data).toEqual(ok);
      m.social[method].mockRejectedValueOnce(new Error('boom'));
      expect(
        (await app.request(`${BASE}/publish/req-1/${action}`, { method: 'POST' })).status
      ).toBe(500);
    });
  });

  describe('OAuth connect', () => {
    it.each([
      ['instagram', 'www.facebook.com'],
      ['tiktok', 'tiktok.com'],
    ])('%s redirects to the provider with a callback and state', async (platform, host) => {
      const res = await app.request(`http://leo.test${BASE}/${platform}/connect`);
      expect(res.status).toBe(302);
      const location = new URL(res.headers.get('location')!);
      expect(location.host).toContain(host);
      expect(location.searchParams.get('state')).toMatch(/^[0-9a-f-]{36}$/);
      const redirect =
        location.searchParams.get('redirect_uri') ?? location.searchParams.get('redirect_url');
      expect(redirect).toBe(`http://leo.test${BASE}/${platform}/callback`);
    });
  });

  describe('OAuth callbacks', () => {
    it.each(['instagram', 'tiktok'])('%s rejects a callback without a code', async (platform) => {
      const res = await app.request(`${BASE}/${platform}/callback`);
      expect(res.status).toBe(400);
      expect(m.repo.createAccount).not.toHaveBeenCalled();
    });

    it.each(['instagram', 'tiktok'])(
      '%s stores the tokens with the account in one upsert',
      async (platform) => {
        m.provider.connect.mockResolvedValueOnce({
          accountId: 'platform-42',
          accountName: 'Me',
          profileUrl: 'https://example.com/me',
          accessToken: 'access',
          refreshToken: 'refresh',
        });
        const res = await app.request(`http://leo.test${BASE}/${platform}/callback?code=abc`);
        expect(res.status).toBe(200);
        expect(m.provider.connect).toHaveBeenCalledWith(
          'abc',
          `http://leo.test${BASE}/${platform}/callback`
        );
        expect(m.repo.createAccount).toHaveBeenCalledWith(
          expect.objectContaining({
            platform,
            accountId: 'platform-42',
            accessToken: 'access',
            refreshToken: 'refresh',
            status: 'active',
          })
        );
        // A follow-up storeCredentials(platformId) matched against the internal
        // row id and so stored nothing.
        expect(m.repo.storeCredentials).not.toHaveBeenCalled();
      }
    );

    it.each(['instagram', 'tiktok'])('%s maps a provider failure to 500', async (platform) => {
      m.provider.connect.mockRejectedValueOnce(new Error('invalid_grant'));
      const res = await app.request(`${BASE}/${platform}/callback?code=abc`);
      expect(res.status).toBe(500);
      expect((await res.json()).error.message).toBe('invalid_grant');
    });
  });

  describe('campaigns', () => {
    const body = { contentItemId: 'item-1', scheduledFor: '2026-05-01T09:00:00Z' };

    it('returns the cached result for a repeated idempotency key', async () => {
      m.idem.getRecord.mockResolvedValueOnce({ result: { id: 'camp-1', status: 'FAILED' } });
      const res = await app.request(`${BASE}/campaigns`, {
        ...json(body),
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': 'k-1' },
      });
      expect((await res.json()).data).toEqual({ id: 'camp-1', status: 'FAILED' });
      expect(m.idem.getRecord).toHaveBeenCalledWith('user-1', 'k-1');
      expect(m.campaign.createCampaign).not.toHaveBeenCalled();
    });

    it('returns an existing live campaign instead of creating a duplicate', async () => {
      m.campaign.listCampaigns.mockResolvedValueOnce([
        { id: 'old', ...body, status: 'CANCELLED' },
        { id: 'live', ...body, status: 'SCHEDULED' },
      ]);
      const res = await app.request(`${BASE}/campaigns`, json(body));
      expect((await res.json()).data.id).toBe('live');
      expect(m.campaign.createCampaign).not.toHaveBeenCalled();
    });

    it('creates a campaign and records its idempotency key', async () => {
      m.idem.getRecord.mockResolvedValueOnce(null);
      m.campaign.listCampaigns.mockResolvedValueOnce([{ id: 'x', ...body, status: 'FAILED' }]);
      m.campaign.createCampaign.mockResolvedValueOnce({ id: 'new' });
      const res = await app.request(`${BASE}/campaigns`, {
        ...json(body),
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': 'k-2' },
      });
      expect((await res.json()).data).toEqual({ id: 'new' });
      expect(m.idem.setRecord).toHaveBeenCalledWith('user-1', 'k-2', { id: 'new' });
    });

    it('creates without recording when no idempotency key is sent', async () => {
      m.campaign.listCampaigns.mockResolvedValueOnce([]);
      m.campaign.createCampaign.mockResolvedValueOnce({ id: 'new' });
      await app.request(`${BASE}/campaigns`, json(body));
      expect(m.idem.setRecord).not.toHaveBeenCalled();
    });

    it('maps a creation failure to 400', async () => {
      m.campaign.listCampaigns.mockResolvedValueOnce([]);
      m.campaign.createCampaign.mockRejectedValueOnce(new Error('Unknown content item'));
      const res = await app.request(`${BASE}/campaigns`, json(body));
      expect(res.status).toBe(400);
      expect((await res.json()).error.message).toBe('Unknown content item');
    });

    it('lists campaigns', async () => {
      m.campaign.listCampaignsWithResults.mockResolvedValueOnce([{ id: 'c' }]);
      expect((await (await app.request(`${BASE}/campaigns`)).json()).data).toEqual([{ id: 'c' }]);
    });

    it('returns a campaign with its targets, or 404', async () => {
      m.campaign.getCampaign.mockResolvedValueOnce({ id: 'c' });
      m.campaign.getCampaignTargets.mockResolvedValueOnce([{ id: 't' }]);
      expect((await (await app.request(`${BASE}/campaigns/c`)).json()).data).toEqual({
        id: 'c',
        targets: [{ id: 't' }],
      });
      m.campaign.getCampaign.mockResolvedValueOnce(null);
      expect((await app.request(`${BASE}/campaigns/missing`)).status).toBe(404);
    });

    it('cancels a campaign and maps failure to 500', async () => {
      m.campaign.cancelCampaign.mockResolvedValueOnce(undefined);
      const res = await app.request(`${BASE}/campaigns/c/cancel`, { method: 'POST' });
      expect((await res.json()).data).toEqual({ success: true });
      m.campaign.cancelCampaign.mockRejectedValueOnce(new Error('Already published'));
      expect((await app.request(`${BASE}/campaigns/c/cancel`, { method: 'POST' })).status).toBe(
        500
      );
    });

    it('reconciles a campaign and returns its fresh state', async () => {
      m.campaign.reconcileCampaign.mockResolvedValueOnce(undefined);
      m.campaign.getCampaign.mockResolvedValueOnce({ id: 'c', status: 'PUBLISHED' });
      m.campaign.getCampaignTargets.mockResolvedValueOnce([]);
      const res = await app.request(`${BASE}/campaigns/c/reconcile`, { method: 'POST' });
      expect((await res.json()).data).toEqual({ id: 'c', status: 'PUBLISHED', targets: [] });
      m.campaign.reconcileCampaign.mockRejectedValueOnce(new Error('Provider down'));
      expect((await app.request(`${BASE}/campaigns/c/reconcile`, { method: 'POST' })).status).toBe(
        500
      );
    });
  });

  describe('linkedin', () => {
    beforeEach(() => {
      process.env.LINKEDIN_CLIENT_ID = 'cid';
      process.env.LINKEDIN_CLIENT_SECRET = 'secret';
    });
    afterEach(() => {
      delete process.env.LINKEDIN_CLIENT_ID;
      delete process.env.LINKEDIN_CLIENT_SECRET;
    });

    const startConnect = async () => {
      const res = await app.request(`http://localhost:8199${BASE}/linkedin/connect`);
      const location = new URL(res.headers.get('location')!);
      const cookie = res.headers.get('set-cookie')!.split(';')[0]!;
      return { res, location, cookie, state: location.searchParams.get('state')! };
    };

    it('says what is missing when LinkedIn is not set up', async () => {
      delete process.env.LINKEDIN_CLIENT_SECRET;
      const res = await app.request(`${BASE}/linkedin/connect`);
      expect(res.status).toBe(503);
      expect((await res.json()).error.message).toContain('LINKEDIN_CLIENT_ID');
    });

    it('redirects to LinkedIn with the scopes, callback URL and a state cookie', async () => {
      const { res, location, cookie, state } = await startConnect();
      expect(res.status).toBe(302);
      expect(location.origin + location.pathname).toBe(
        'https://www.linkedin.com/oauth/v2/authorization'
      );
      expect(location.searchParams.get('scope')).toBe('openid profile w_member_social');
      expect(location.searchParams.get('redirect_uri')).toBe(
        'http://localhost:8199/api/v1/social/linkedin/callback'
      );
      expect(cookie).toBe(`leo_linkedin_oauth_state=${state}`);
      expect(res.headers.get('set-cookie')).toContain('HttpOnly');
    });

    it('stores the account and returns to the Social page', async () => {
      const { cookie, state } = await startConnect();
      const expiresAt = new Date('2027-01-01');
      m.provider.connect.mockResolvedValueOnce({
        accountId: 'member123',
        accountName: 'Ahmed U',
        profileUrl: 'https://www.linkedin.com/in/me',
        accessToken: 'tok',
        expiresAt,
      });

      const res = await app.request(
        `http://localhost:8199${BASE}/linkedin/callback?code=c1&state=${state}`,
        { headers: { Cookie: cookie } }
      );

      expect(res.status).toBe(302);
      expect(res.headers.get('location')).toBe('/social?connected=linkedin');
      expect(m.registryGet).toHaveBeenCalledWith('linkedin');
      expect(m.provider.connect).toHaveBeenCalledWith(
        'c1',
        'http://localhost:8199/api/v1/social/linkedin/callback'
      );
      expect(m.repo.createAccount).toHaveBeenCalledWith(
        expect.objectContaining({
          platform: 'linkedin',
          accountId: 'member123',
          accessToken: 'tok',
          expiresAt,
        })
      );
    });

    it('connects the company pages the member administers when asked', async () => {
      const res = await app.request(`http://localhost:8199${BASE}/linkedin/connect?pages=1`);
      const location = new URL(res.headers.get('location')!);
      const state = location.searchParams.get('state')!;
      expect(location.searchParams.get('scope')).toBe(
        'openid profile w_member_social w_organization_social r_organization_admin'
      );
      const cookie = res.headers.get('set-cookie')!.split(';')[0]!;
      expect(decodeURIComponent(cookie)).toBe(`leo_linkedin_oauth_state=${state}|pages`);

      m.provider.connect.mockResolvedValueOnce({
        accountId: 'member123',
        accountName: 'Ahmed U',
        accessToken: 'tok',
      });
      m.provider.listAdminPages.mockResolvedValueOnce([
        { urn: 'urn:li:organization:42', name: 'Aqvion Labs' },
      ]);

      const back = await app.request(
        `http://localhost:8199${BASE}/linkedin/callback?code=c1&state=${state}`,
        { headers: { Cookie: cookie } }
      );

      expect(back.headers.get('location')).toBe('/social?connected=linkedin-pages');
      expect(m.provider.listAdminPages).toHaveBeenCalledWith('tok');
      expect(m.repo.createAccount).toHaveBeenCalledWith(
        expect.objectContaining({
          accountId: 'urn:li:organization:42',
          accountName: 'Aqvion Labs',
          profileUrl: 'https://www.linkedin.com/company/42',
          accessToken: 'tok',
        })
      );
    });

    it('does not list company pages on a plain LinkedIn connect', async () => {
      const { cookie, state } = await startConnect();
      m.provider.connect.mockResolvedValueOnce({
        accountId: 'm',
        accountName: 'A',
        accessToken: 't',
      });
      await app.request(`http://localhost:8199${BASE}/linkedin/callback?code=c1&state=${state}`, {
        headers: { Cookie: cookie },
      });
      expect(m.provider.listAdminPages).not.toHaveBeenCalled();
    });

    it.each([
      ['a wrong state', (state: string, cookie: string) => [`code=c1&state=x${state}`, cookie]],
      ['no state cookie', (state: string) => [`code=c1&state=${state}`, '']],
    ])('rejects a callback with %s', async (_name, build) => {
      const { cookie, state } = await startConnect();
      const [query, sentCookie] = build(state, cookie);

      const res = await app.request(`${BASE}/linkedin/callback?${query}`, {
        headers: sentCookie ? { Cookie: sentCookie } : {},
      });

      expect(res.headers.get('location')).toContain('/social?error=');
      expect(m.provider.connect).not.toHaveBeenCalled();
      expect(m.repo.createAccount).not.toHaveBeenCalled();
    });

    it('returns to the Social page when the user cancels on LinkedIn', async () => {
      const res = await app.request(
        `${BASE}/linkedin/callback?error=user_cancelled_login&error_description=The+user+cancelled`
      );
      const location = new URL(res.headers.get('location')!, 'http://localhost');
      expect(location.pathname).toBe('/social');
      expect(location.searchParams.get('error')).toBe('LinkedIn: The user cancelled');
    });
  });

  describe('facebook', () => {
    beforeEach(() => {
      vi.stubEnv('META_CLIENT_ID', 'app-1');
      vi.stubEnv('META_CLIENT_SECRET', 'secret');
    });
    afterEach(() => vi.unstubAllEnvs());

    const connect = () => app.request(`http://localhost:8199${BASE}/facebook/connect`);
    const finish = (query: string, cookie = '') =>
      app.request(`http://localhost:8199${BASE}/facebook/callback?${query}`, {
        headers: { Cookie: cookie },
      });
    const started = async () => {
      const res = await connect();
      const cookie = res.headers.get('set-cookie')!.split(';')[0]!;
      return { cookie, state: cookie.split('=')[1]! };
    };
    const errorOf = (res: Response) =>
      new URL(res.headers.get('location')!, 'http://x').searchParams.get('error');

    it('says what is missing when Facebook is not set up', async () => {
      vi.stubEnv('META_CLIENT_SECRET', '');
      expect(errorOf(await connect())).toContain('META_CLIENT_ID');
    });

    it('asks Facebook for Page posting access, with a state cookie', async () => {
      const res = await connect();
      const location = new URL(res.headers.get('location')!);
      expect(location.host).toBe('www.facebook.com');
      expect(location.searchParams.get('client_id')).toBe('app-1');
      expect(location.searchParams.get('scope')).toContain('pages_manage_posts');
      expect(location.searchParams.get('redirect_uri')).toBe(
        `http://localhost:8199${BASE}/facebook/callback`
      );
      expect(res.headers.get('set-cookie')).toContain(
        `leo_facebook_oauth_state=${location.searchParams.get('state')}`
      );
    });

    it('stores every shared Page with its own token and returns to the Social page', async () => {
      const { cookie, state } = await started();
      m.provider.connectPages.mockResolvedValueOnce([
        { id: 'p1', name: 'Page One', accessToken: 'tok-1' },
        { id: 'p3', name: 'Page Three', accessToken: 'tok-3' },
      ]);
      const res = await finish(`code=abc&state=${state}`, cookie);
      expect(res.headers.get('location')).toBe('/social?connected=facebook');
      expect(m.provider.connectPages).toHaveBeenCalledWith(
        'abc',
        `http://localhost:8199${BASE}/facebook/callback`
      );
      expect(m.repo.createAccount.mock.calls.map(([a]) => a)).toEqual([
        expect.objectContaining({ platform: 'facebook', accountId: 'p1', accessToken: 'tok-1' }),
        expect.objectContaining({
          accountId: 'p3',
          accountName: 'Page Three',
          accessToken: 'tok-3',
        }),
      ]);
    });

    it('rejects a callback LEO did not start, a refusal, no Pages, and a failed exchange', async () => {
      expect(errorOf(await finish('code=c1&state=forged'))).toMatch(/not started here/);
      expect(errorOf(await finish('error=access_denied'))).toBe('Facebook: access_denied');
      expect(m.provider.connectPages).not.toHaveBeenCalled();

      let { cookie, state } = await started();
      m.provider.connectPages.mockResolvedValueOnce([]);
      expect(errorOf(await finish(`code=c&state=${state}`, cookie))).toMatch(/no Pages/);

      ({ cookie, state } = await started());
      m.provider.connectPages.mockRejectedValueOnce(new Error('bad code'));
      expect(errorOf(await finish(`code=c&state=${state}`, cookie))).toBe('bad code');
      expect(m.repo.createAccount).not.toHaveBeenCalled();
    });
  });

  describe('youtube', () => {
    beforeEach(() => {
      vi.stubEnv('YOUTUBE_CLIENT_ID', 'cid');
      vi.stubEnv('YOUTUBE_CLIENT_SECRET', 'secret');
    });
    afterEach(() => vi.unstubAllEnvs());

    const startConnect = async () => {
      const res = await app.request(`http://localhost:8199${BASE}/youtube/connect`);
      const location = new URL(res.headers.get('location')!);
      return {
        location,
        cookie: res.headers.get('set-cookie')!.split(';')[0]!,
        state: location.searchParams.get('state')!,
      };
    };
    const finish = (query: string, cookie = '') =>
      app.request(`http://localhost:8199${BASE}/youtube/callback?${query}`, {
        headers: { Cookie: cookie },
      });
    const errorOf = (res: Response) =>
      new URL(res.headers.get('location')!, 'http://x').searchParams.get('error');

    it('says what is missing when YouTube is not set up', async () => {
      vi.stubEnv('YOUTUBE_CLIENT_SECRET', '');
      const res = await app.request(`${BASE}/youtube/connect`);
      expect(errorOf(res)).toContain('YOUTUBE_CLIENT_ID');
    });

    it('asks Google for lasting upload access, with a state cookie', async () => {
      const { location, cookie, state } = await startConnect();
      expect(location.host).toBe('accounts.google.com');
      expect(location.searchParams.get('access_type')).toBe('offline');
      expect(location.searchParams.get('scope')).toContain('youtube.upload');
      expect(location.searchParams.get('redirect_uri')).toBe(
        `http://localhost:8199${BASE}/youtube/callback`
      );
      expect(cookie).toBe(`leo_youtube_oauth_state=${state}`);
    });

    it('stores the channel with its token expiry and returns to the Social page', async () => {
      const { cookie, state } = await startConnect();
      const expiresAt = new Date('2027-01-01');
      m.provider.connect.mockResolvedValueOnce({
        accountId: 'UC1',
        accountName: 'My Channel',
        accessToken: 'tok',
        refreshToken: 'ref',
        expiresAt,
      });
      const res = await finish(`code=c1&state=${state}`, cookie);
      expect(res.headers.get('location')).toBe('/social?connected=youtube');
      expect(m.repo.createAccount).toHaveBeenCalledWith(
        expect.objectContaining({
          platform: 'youtube',
          accountId: 'UC1',
          accessToken: 'tok',
          refreshToken: 'ref',
          expiresAt,
        })
      );
    });

    it('rejects a callback LEO did not start, a refusal, and a failed exchange', async () => {
      expect(errorOf(await finish('code=c1&state=forged'))).toMatch(/not started here/);
      expect(errorOf(await finish('error=access_denied'))).toBe('YouTube: access_denied');
      expect(m.provider.connect).not.toHaveBeenCalled();

      const { cookie, state } = await startConnect();
      m.provider.connect.mockRejectedValueOnce(new Error('No YouTube channel found'));
      expect(errorOf(await finish(`code=c&state=${state}`, cookie))).toMatch(/No YouTube channel/);
      expect(m.repo.createAccount).not.toHaveBeenCalled();
    });
  });
});
