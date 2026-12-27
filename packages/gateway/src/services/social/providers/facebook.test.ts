import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createServer, type IncomingHttpHeaders } from 'node:http';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { SocialPost } from '@leo/core/social';
import type { MediaAsset } from '@leo/core/media';
import { FacebookProvider } from './facebook.js';

const realFetch = globalThis.fetch;
const fixture = vi.hoisted(() => ({ storage: '' }));
vi.mock('../../storage/index.js', async () => {
  const { LocalStorageProvider } = await import('../../storage/local-provider.js');
  return {
    get storageProvider() {
      return new LocalStorageProvider(fixture.storage);
    },
  };
});

const FILE = Buffer.from(Array.from({ length: 200_000 }, (_, i) => i % 256));
const asset = (over: Partial<MediaAsset> = {}) =>
  ({
    id: 'm1',
    storageKey: 'k1',
    mediaType: 'image',
    filename: 'my "photo".jpg',
    mimeType: 'image/jpeg',
    sizeBytes: FILE.length,
    ...over,
  }) as MediaAsset;
const post = (over: Partial<SocialPost> = {}) =>
  ({
    accountId: 'acc-1',
    platform: 'facebook',
    text: 'Hello',
    hashtags: ['AI'],
    media: [],
    metadata: { providerAccountId: '900' },
    ...over,
  }) as SocialPost;
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

describe('FacebookProvider', () => {
  const provider = new FacebookProvider();
  const fetchMock = vi.fn<typeof fetch>();
  let root: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'leo-facebook-'));
    fixture.storage = join(root, '.leo', 'storage');
    await mkdir(fixture.storage, { recursive: true });
    await writeFile(join(fixture.storage, 'k1'), FILE);
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
    vi.stubEnv('META_CLIENT_ID', 'app-1');
    vi.stubEnv('META_CLIENT_SECRET', 'secret');
  });

  afterEach(async () => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    await rm(root, { recursive: true, force: true });
  });

  describe('connectPages', () => {
    it('trades the code for a long-lived token before asking for the Pages', async () => {
      fetchMock
        .mockResolvedValueOnce(reply({ access_token: 'short' }))
        .mockResolvedValueOnce(reply({ access_token: 'long' }))
        .mockResolvedValueOnce(
          reply({
            data: [
              { id: 'p1', name: 'Page One', access_token: 't1' },
              { id: 'p2', name: 'No token' },
              { id: 'p3', access_token: 't3' },
            ],
          })
        );
      expect(await provider.connectPages('code', 'http://localhost/cb')).toEqual([
        { id: 'p1', name: 'Page One', accessToken: 't1' },
        { id: 'p3', name: 'p3', accessToken: 't3' },
      ]);
      const [first, second, third] = fetchMock.mock.calls.map(([u]) => new URL(String(u)));
      expect(first!.searchParams.get('redirect_uri')).toBe('http://localhost/cb');
      expect(second!.searchParams.get('grant_type')).toBe('fb_exchange_token');
      expect(second!.searchParams.get('fb_exchange_token')).toBe('short');
      expect(third!.pathname).toMatch(/\/me\/accounts$/);
      expect(third!.searchParams.get('access_token')).toBe('long');
    });

    it("passes on Facebook's own reason when sign-in fails", async () => {
      fetchMock.mockResolvedValueOnce(
        reply({ error: { message: 'Code was used', code: 100 } }, 400)
      );
      await expect(provider.connectPages('c', 'u')).rejects.toThrow('Code was used');
    });
  });

  it('validateMedia: allows no media, one photo or one video, within Facebook limits', async () => {
    const valid = async (...media: MediaAsset[]) => (await provider.validateMedia(media)).valid;
    expect(await valid()).toBe(true);
    expect(await valid(asset())).toBe(true);
    expect(await valid(asset({ mediaType: 'video', mimeType: 'video/mp4' }))).toBe(true);
    expect(await valid(asset(), asset())).toBe(false);
    expect(await valid(asset({ mimeType: 'image/svg+xml' }))).toBe(false);
    expect(await valid(asset({ sizeBytes: 11 * 1024 * 1024 }))).toBe(false);
  });

  it('posts plain text to the Page feed', async () => {
    fetchMock.mockResolvedValueOnce(reply({ id: '900_1' }));
    expect(await provider.publish(post(), 'tok')).toEqual({
      status: 'published',
      providerPostId: '900_1',
      publishedUrl: 'https://www.facebook.com/900_1',
    });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).toMatch(/^https:\/\/graph\.facebook\.com\/v[\d.]+\/900\/feed$/);
    expect(Object.fromEntries(init!.body as URLSearchParams)).toEqual({
      access_token: 'tok',
      message: 'Hello\n\n#AI',
    });
  });

  it('needs something to post', async () => {
    const res = await provider.publish(post({ text: '', hashtags: [] }), 'tok');
    expect(res.status).toBe('failed');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    {
      media: asset(),
      endpoint: /^https:\/\/graph\.facebook\.com\/v[\d.]+\/900\/photos$/,
      fields: { access_token: 'tok', caption: 'Hello\n\n#AI' },
      answer: { id: '7', post_id: '900_7' },
      url: 'https://www.facebook.com/900_7',
    },
    {
      media: asset({ mediaType: 'video', mimeType: 'video/mp4', filename: 'v.mp4' }),
      endpoint: /^https:\/\/graph-video\.facebook\.com\/v[\d.]+\/900\/videos$/,
      fields: { access_token: 'tok', description: 'Hello\n\n#AI', title: 'T' },
      answer: { id: '8' },
      url: 'https://www.facebook.com/900/videos/8',
    },
  ])('sends the $media.mediaType itself, byte for byte', async (c) => {
    // A real server, so the streamed body and its Content-Length are really sent.
    let headers: IncomingHttpHeaders = {};
    let body = Buffer.alloc(0);
    const server = createServer(async (req, res) => {
      headers = req.headers;
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      body = Buffer.concat(chunks);
      res.end(JSON.stringify(c.answer));
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    try {
      const { port } = server.address() as AddressInfo;
      fetchMock.mockImplementationOnce((_url, init) => realFetch(`http://127.0.0.1:${port}`, init));
      const res = await provider.publish(post({ title: 'T', media: [c.media] }), 'tok');
      expect(res).toMatchObject({ status: 'published', publishedUrl: c.url });
    } finally {
      server.close();
    }

    expect(String(fetchMock.mock.calls[0]![0])).toMatch(c.endpoint);
    expect(Number(headers['content-length'])).toBe(body.length);
    const form = await new Response(body, {
      headers: { 'Content-Type': headers['content-type']! },
    }).formData();
    const file = form.get('source') as File;
    form.delete('source');
    expect(Object.fromEntries(form)).toEqual(c.fields);
    expect(file.type).toBe(c.media.mimeType);
    expect(Buffer.from(await file.arrayBuffer()).equals(FILE)).toBe(true);
  });

  describe('when it goes wrong', () => {
    it('a refusal is a failure, in words the user can act on', async () => {
      fetchMock.mockResolvedValueOnce(
        reply({ error: { code: 200, message: 'No permission' } }, 403)
      );
      expect(await provider.publish(post(), 'tok')).toMatchObject({
        status: 'failed',
        error: { message: 'No permission' },
      });
      fetchMock.mockResolvedValueOnce(reply({ error: { code: 190, message: 'x' } }, 401));
      expect((await provider.publish(post(), 'tok')).error?.message).toMatch(/Connect Facebook/);
    });

    it('a post that may have gone through is unknown, not failed', async () => {
      fetchMock.mockResolvedValueOnce(new Response('oops', { status: 502 }));
      expect((await provider.publish(post(), 'tok')).status).toBe('unknown');
      fetchMock.mockRejectedValueOnce(new TypeError('fetch failed'));
      expect((await provider.publish(post(), 'tok')).status).toBe('unknown');
    });

    it('a post that never left is failed', async () => {
      const offline = Object.assign(new Error('getaddrinfo'), { code: 'ENOTFOUND' });
      fetchMock.mockRejectedValueOnce(new TypeError('fetch failed', { cause: offline }));
      expect((await provider.publish(post(), 'tok')).status).toBe('failed');

      fetchMock.mockImplementationOnce(async (_url, init) => {
        await new Response(init!.body).arrayBuffer();
        return reply({ id: '1' });
      });
      const missing = post({ media: [asset({ storageKey: 'gone' })] });
      expect((await provider.publish(missing, 'tok')).status).toBe('failed');
    });
  });

  it('checks and deletes a post by its id', async () => {
    fetchMock.mockResolvedValueOnce(reply({ id: '900_1' }));
    expect((await provider.checkPublishStatus('900_1', 'tok')).status).toBe('published');
    fetchMock.mockResolvedValueOnce(reply({ error: { code: 100, message: 'gone' } }, 400));
    expect((await provider.checkPublishStatus('900_1', 'tok')).status).toBe('unknown');
    fetchMock.mockResolvedValueOnce(reply({ success: true }));
    expect(await provider.cancelPublish('900_1', 'tok')).toBe(true);
    expect(fetchMock.mock.lastCall![1]?.method).toBe('DELETE');
  });
});
