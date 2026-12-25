import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { YouTubeProvider } from './providers/youtube.js';
import type { SocialPost } from '@ownpilot/core/social';
import type { MediaAsset } from '@ownpilot/core/media';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

const realFetch = globalThis.fetch;
const fixture = vi.hoisted(() => ({ storage: '' }));
vi.mock('../storage/index.js', async () => {
  const { LocalStorageProvider } = await import('../storage/local-provider.js');
  return {
    get storageProvider() {
      return new LocalStorageProvider(fixture.storage);
    },
  };
});

describe('YouTubeProvider', () => {
  let provider: YouTubeProvider;
  let fixtureRoot: string;

  beforeEach(async () => {
    fixtureRoot = await mkdtemp(join(tmpdir(), 'leo-youtube-'));
    fixture.storage = join(fixtureRoot, '.ownpilot', 'storage');
    await mkdir(fixture.storage, { recursive: true });
    await writeFile(join(fixture.storage, 'k1'), 'fake_data');
    provider = new YouTubeProvider();
    vi.stubGlobal('fetch', vi.fn());
  });

  afterEach(async () => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    await rm(fixtureRoot, { recursive: true, force: true });
  });

  it('connect: exchanges code for tokens and fetches channel', async () => {
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ access_token: 'acc', refresh_token: 'ref', expires_in: 3600 }),
    } as any);
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ items: [{ id: 'ch1', snippet: { title: 'My Channel' } }] }),
    } as any);

    const result = await provider.connect('code123', 'http://localhost');
    expect(result.accountId).toBe('ch1');
    expect(result.accountName).toBe('My Channel');
    expect(result.accessToken).toBe('acc');
    expect(result.refreshToken).toBe('ref');
  });

  it('validateMedia: rejects non-video', async () => {
    const res = await provider.validateMedia([{ id: '1', mediaType: 'image' } as MediaAsset]);
    expect(res.valid).toBe(false);
  });

  it('publish: uploads video using resumable upload', async () => {
    const fetchMock = vi.mocked(fetch);

    const mockHeaders = new Headers();
    mockHeaders.set('Location', 'https://upload.url');
    fetchMock.mockResolvedValueOnce({
      ok: true,
      headers: mockHeaders,
    } as any);

    fetchMock.mockImplementationOnce(async (_url, init) => {
      expect(await new Response(init?.body).text()).toBe('fake_data');
      return new Response(JSON.stringify({ id: 'vid123' }));
    });

    const post: SocialPost = {
      id: 'p1',
      userId: 'u1',
      workspaceId: 'w1',
      accountId: 'a1',
      platform: 'youtube',
      title: 'My video',
      text: 'desc',
      hashtags: ['tag'],
      metadata: {},
      media: [
        { id: 'm1', storageKey: 'k1', mediaType: 'video', mimeType: 'video/mp4' } as MediaAsset,
      ],
    };

    const res = await provider.publish(post, 'token');
    expect(res.status).toBe('published');
    expect(res.providerPostId).toBe('vid123');
    expect(res.publishedUrl).toBe('https://youtu.be/vid123');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('publish: returns unknown if upload returns 500', async () => {
    const fetchMock = vi.mocked(fetch);

    const mockHeaders = new Headers();
    mockHeaders.set('Location', 'https://upload.url');
    fetchMock.mockResolvedValueOnce({
      ok: true,
      headers: mockHeaders,
    } as any);

    fetchMock.mockImplementationOnce(async (_url, init) => {
      expect(await new Response(init?.body).text()).toBe('fake_data');
      return new Response('Internal Server Error', { status: 500 });
    });

    const post: SocialPost = {
      id: 'p1',
      userId: 'u1',
      workspaceId: 'w1',
      accountId: 'a1',
      platform: 'youtube',
      title: 'My video',
      text: 'desc',
      hashtags: ['tag'],
      metadata: {},
      media: [
        { id: 'm1', storageKey: 'k1', mediaType: 'video', mimeType: 'video/mp4' } as MediaAsset,
      ],
    };

    const res = await provider.publish(post, 'token');
    expect(res.status).toBe('unknown');
    expect(res.error?.code).toBe('UPLOAD_UNCERTAIN');
  });

  it('checkPublishStatus: verifies status', async () => {
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ items: [{ status: { uploadStatus: 'processed' } }] }),
    } as any);

    const res = await provider.checkPublishStatus('vid123', 'token');
    expect(res.status).toBe('published');
    expect(res.providerPostId).toBe('vid123');
  });

  it('cancelPublish: calls DELETE', async () => {
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 204,
    } as any);

    const res = await provider.cancelPublish('vid123', 'token');
    expect(res).toBe(true);
    expect(fetchMock.mock.calls[0][1]?.method).toBe('DELETE');
  });

  const video = (over: Partial<SocialPost> = {}) =>
    ({
      title: 'My video',
      text: 'desc',
      hashtags: ['#tag'],
      metadata: {},
      media: [
        {
          id: 'm1',
          storageKey: 'k1',
          mediaType: 'video',
          mimeType: 'video/mp4',
          sizeBytes: 9,
        } as MediaAsset,
      ],
      ...over,
    }) as SocialPost;

  it('sends the whole file with its length and the chosen visibility', async () => {
    const received: { length?: string; body?: string } = {};
    const server = createServer((req, res) => {
      received.length = req.headers['content-length'];
      let body = '';
      req.on('data', (d) => (body += d));
      req.on('end', () => {
        received.body = body;
        res.end(JSON.stringify({ id: 'vid9' }));
      });
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    const { port } = server.address() as AddressInfo;

    let metadata: { snippet: Record<string, unknown>; status: Record<string, unknown> };
    vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
      if (!url.includes('uploadType=resumable')) return realFetch(url, init);
      metadata = JSON.parse(init.body as string);
      return Promise.resolve(
        new Response(null, { headers: { Location: `http://127.0.0.1:${port}/session` } })
      );
    });

    const res = await provider.publish(video({ metadata: { privacyStatus: 'unlisted' } }), 'tok');
    server.close();

    expect(res).toMatchObject({ status: 'published', providerPostId: 'vid9' });
    expect(received).toEqual({ length: '9', body: 'fake_data' });
    expect(metadata!.status.privacyStatus).toBe('unlisted');
    expect(metadata!.snippet).toMatchObject({ title: 'My video', tags: ['tag'] });
  });

  it.each([
    ['no video', { media: [] }, /exactly 1 video/],
    ['no title', { title: ' ' }, /need a title/],
    ['a title over 100 characters', { title: 'x'.repeat(101) }, /allows 100/],
    ['angle brackets', { text: 'a <b>' }, /does not allow/],
    ['a description over 5000 bytes', { text: 'é'.repeat(2501) }, /5000 bytes/],
    ['too many tags', { hashtags: Array.from({ length: 60 }, () => 'x'.repeat(9)) }, /500/],
  ])('publish: refuses %s before contacting YouTube', async (_what, over, message) => {
    const res = await provider.publish(video(over as Partial<SocialPost>), 'tok');
    expect(res.status).toBe('failed');
    expect(res.error?.message).toMatch(message);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('publish: keeps a video private unless a known visibility is given', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(
      new Response(JSON.stringify({ error: { message: 'Quota exceeded' } }), { status: 403 })
    );
    const res = await provider.publish(video({ metadata: { privacyStatus: 'everyone' } }), 'tok');
    const body = JSON.parse(vi.mocked(fetch).mock.calls[0]![1]!.body as string);
    expect(body.status.privacyStatus).toBe('private');
    expect(res.error?.message).toBe('YouTube refused the upload: Quota exceeded');
  });

  it('publish: a failure before any bytes are sent is a plain failure, after that unknown', async () => {
    vi.mocked(fetch).mockRejectedValueOnce(new Error('offline'));
    expect((await provider.publish(video(), 'tok')).status).toBe('failed');

    vi.mocked(fetch)
      .mockResolvedValueOnce(new Response(null, { headers: { Location: 'https://upload.url' } }))
      .mockRejectedValueOnce(new TypeError('fetch failed', { cause: new Error('socket hang up') }));
    const cutOff = await provider.publish(video(), 'tok');
    expect(cutOff.status).toBe('unknown');
    expect(cutOff.error?.message).toMatch(/YouTube Studio/);
    expect(cutOff.error?.providerDetails).toBe('fetch failed: socket hang up');
  });

  it('connect: refuses a sign-in without permission to upload', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(
      Response.json({
        access_token: 'a',
        expires_in: 3600,
        scope: 'https://www.googleapis.com/auth/youtube.readonly',
      })
    );
    await expect(provider.connect('c', 'http://localhost')).rejects.toThrow(/box ticked/);
  });

  it('refreshAccessToken: renews, and asks to reconnect once Google refuses', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(
      Response.json({ access_token: 'new', expires_in: 3600 })
    );
    const fresh = await provider.refreshAccessToken('ref');
    expect(fresh.accessToken).toBe('new');
    expect(fresh.expiresAt!.getTime()).toBeGreaterThan(Date.now() + 3_500_000);
    const sent = vi.mocked(fetch).mock.calls[0]![1]!.body as URLSearchParams;
    expect(sent.get('grant_type')).toBe('refresh_token');
    expect(sent.get('refresh_token')).toBe('ref');

    vi.mocked(fetch).mockResolvedValueOnce(
      Response.json({ error: 'invalid_grant' }, { status: 400 })
    );
    await expect(provider.refreshAccessToken('ref')).rejects.toThrow(/Connect YouTube again/);
  });
});
