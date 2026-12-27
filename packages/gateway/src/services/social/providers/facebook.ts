import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import type {
  SocialProvider,
  ProviderCapability,
  SocialPost,
  PublishResult,
  PlatformError,
} from '@leo/core/social';
import type { MediaAsset } from '@leo/core/media';
import { toWebByteStream } from '../../../utils/web-stream.js';

// Meta retires each version about two years after release (v19 went in May 2026).
const VERSION = 'v26.0';
const GRAPH = `https://graph.facebook.com/${VERSION}`;
const GRAPH_VIDEO = `https://graph-video.facebook.com/${VERSION}`;
export const FACEBOOK_LOGIN_URL = `https://www.facebook.com/${VERSION}/dialog/oauth`;
export const FACEBOOK_SCOPES = 'pages_show_list,pages_read_engagement,pages_manage_posts';

const MAX_PHOTO_BYTES = 10 * 1024 * 1024;
const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/bmp', 'image/tiff'];
/** No connection, or no file to send (ENOENT): nothing can have been posted. */
const NEVER_SENT = ['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'UND_ERR_CONNECT_TIMEOUT', 'ENOENT'];

export interface FacebookPage {
  id: string;
  name: string;
  accessToken: string;
}

const safeJson = (res: Response): Promise<Record<string, any>> =>
  res.json().catch(() => ({ error: { message: `HTTP ${res.status}` } })) as Promise<
    Record<string, any>
  >;

/** A multipart form whose file is streamed from storage: a video can be 500 MB. */
function multipart(fields: Record<string, string>, asset: MediaAsset, file: Readable) {
  const boundary = `leo-${randomUUID()}`;
  const head = Buffer.from(
    Object.entries(fields)
      .map(
        ([name, value]) =>
          `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`
      )
      .join('') +
      `--${boundary}\r\nContent-Disposition: form-data; name="source"; filename="${encodeURIComponent(asset.filename)}"\r\n` +
      `Content-Type: ${asset.mimeType}\r\n\r\n`
  );
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`);
  async function* parts() {
    yield head;
    yield* file;
    yield tail;
  }
  return {
    headers: {
      'Content-Type': `multipart/form-data; boundary=${boundary}`,
      'Content-Length': String(head.length + asset.sizeBytes + tail.length),
    },
    body: toWebByteStream(Readable.from(parts(), { objectMode: false })),
    duplex: 'half' as const,
  };
}

export class FacebookProvider implements SocialProvider {
  readonly platform = 'facebook';

  getCapabilities(): ProviderCapability {
    return {
      supportsScheduling: false, // LEO's own job queue does the scheduling
      supportsVideo: true,
      supportsImages: true,
      supportsCancellation: true, // a post can be deleted
      maxMediaCount: 1,
    };
  }

  async connect(): Promise<never> {
    throw new Error('Not used directly: one Facebook sign-in can bring several Pages.');
  }

  /** Every Page the person chose to share, each with a token that does not expire on a timer. */
  async connectPages(code: string, redirectUri: string): Promise<FacebookPage[]> {
    const app = {
      client_id: process.env.META_CLIENT_ID ?? '',
      client_secret: process.env.META_CLIENT_SECRET ?? '',
    };
    const get = async (path: string, params: Record<string, string>) => {
      const res = await fetch(`${GRAPH}/${path}?${new URLSearchParams(params).toString()}`);
      const data = await safeJson(res);
      if (!res.ok) throw new Error(`Facebook sign-in failed: ${this.normalizeError(data).message}`);
      return data;
    };

    const short = await get('oauth/access_token', { ...app, redirect_uri: redirectUri, code });
    // Page tokens only last if they come from a long-lived user token.
    const long = await get('oauth/access_token', {
      ...app,
      grant_type: 'fb_exchange_token',
      fb_exchange_token: short.access_token,
    });
    const pages = await get('me/accounts', {
      fields: 'id,name,access_token',
      limit: '100',
      access_token: long.access_token,
    });
    return ((pages.data ?? []) as Array<{ id?: string; name?: string; access_token?: string }>)
      .filter((p) => p.id && p.access_token)
      .map((p) => ({ id: p.id!, name: p.name ?? p.id!, accessToken: p.access_token! }));
  }

  async getConnectionStatus(accessToken: string): Promise<'active' | 'disconnected' | 'error'> {
    try {
      const res = await fetch(
        `${GRAPH}/me?${new URLSearchParams({ access_token: accessToken }).toString()}`
      );
      return res.ok ? 'active' : 'disconnected';
    } catch {
      return 'error';
    }
  }

  async validateMedia(media: MediaAsset[]): Promise<{ valid: boolean; error?: string }> {
    if (media.length > 1)
      return { valid: false, error: 'Facebook: only 1 photo or video per post' };
    const asset = media[0];
    if (!asset || asset.mediaType === 'video') return { valid: true };
    if (!PHOTO_TYPES.includes(asset.mimeType)) {
      return { valid: false, error: `Facebook does not accept ${asset.mimeType} files` };
    }
    if (asset.sizeBytes > MAX_PHOTO_BYTES) {
      return { valid: false, error: 'Facebook photos can be up to 10 MB' };
    }
    return { valid: true };
  }

  async publish(post: SocialPost, accessToken: string): Promise<PublishResult> {
    const asset = post.media?.[0];
    const text = [post.text, post.hashtags.map((h) => `#${h.replace(/^#/, '')}`).join(' ')]
      .filter(Boolean)
      .join('\n\n');
    const problem =
      (await this.validateMedia(post.media ?? [])).error ??
      (!asset && !text ? 'A Facebook post needs text, a photo or a video' : undefined);
    if (problem) {
      return {
        status: 'failed',
        error: { code: 'INVALID_INPUT', message: problem, retryable: false },
      };
    }
    const pageId = (post.metadata?.providerAccountId as string) || post.accountId;

    // Until the request goes out nothing can exist on Facebook, so an error is a plain
    // failure; after that the outcome is unknown.
    let sending = false;
    try {
      let url = `${GRAPH}/${pageId}/feed`;
      let init: RequestInit = {
        body: new URLSearchParams({ access_token: accessToken, message: text }),
      };
      if (asset) {
        const { storageProvider } = await import('../../storage/index.js');
        const file = await storageProvider.download(asset.storageKey);
        const isVideo = asset.mediaType === 'video';
        url = isVideo ? `${GRAPH_VIDEO}/${pageId}/videos` : `${GRAPH}/${pageId}/photos`;
        const fields: Record<string, string> = isVideo
          ? { description: text, ...(post.title ? { title: post.title } : {}) }
          : { caption: text };
        init = multipart({ access_token: accessToken, ...fields }, asset, file);
      }

      sending = true;
      const res = await fetch(url, { method: 'POST', ...init });
      const data = await safeJson(res);
      if (res.status >= 500) return this.uncertain(this.normalizeError(data).message);
      if (!res.ok) return { status: 'failed', error: this.normalizeError(data) };

      // A photo answers with its own id and the id of the post showing it.
      const id = String(data.post_id ?? data.id);
      return {
        status: 'published',
        providerPostId: id,
        publishedUrl:
          asset?.mediaType === 'video'
            ? `https://www.facebook.com/${pageId}/videos/${id}`
            : `https://www.facebook.com/${id}`,
      };
    } catch (err: unknown) {
      const { code, cause } = err as { code?: string; cause?: { code?: string } };
      if (!sending || NEVER_SENT.includes(cause?.code ?? code ?? '')) {
        return { status: 'failed', error: this.normalizeError(err) };
      }
      return this.uncertain(this.normalizeError(err).message);
    }
  }

  private uncertain(details: string): PublishResult {
    return {
      status: 'unknown',
      error: {
        code: 'UPLOAD_UNCERTAIN',
        message: 'Facebook did not confirm the post. Check your Page before trying again.',
        retryable: false,
        providerDetails: details,
      },
    };
  }

  async checkPublishStatus(providerPostId: string, accessToken: string): Promise<PublishResult> {
    const res = await fetch(
      `${GRAPH}/${providerPostId}?${new URLSearchParams({ fields: 'id', access_token: accessToken }).toString()}`
    );
    if (!res.ok) return { status: 'unknown', error: this.normalizeError(await safeJson(res)) };
    return {
      status: 'published',
      providerPostId,
      publishedUrl: `https://www.facebook.com/${providerPostId}`,
    };
  }

  async cancelPublish(providerPostId: string, accessToken: string): Promise<boolean> {
    const res = await fetch(
      `${GRAPH}/${providerPostId}?${new URLSearchParams({ access_token: accessToken }).toString()}`,
      { method: 'DELETE' }
    );
    return res.ok;
  }

  normalizeError(error: unknown): PlatformError {
    if (error instanceof Error) {
      // fetch only says "fetch failed"; what went wrong is in its cause.
      const cause = error.cause instanceof Error ? `: ${error.cause.message}` : '';
      return { code: 'FACEBOOK_ERROR', message: error.message + cause, retryable: false };
    }
    const err = (error as { error?: { code?: number; message?: string } } | undefined)?.error;
    const expired = err?.code === 190;
    return {
      code: String(err?.code ?? 'UNKNOWN'),
      message: expired
        ? 'The Facebook sign-in has expired. Connect Facebook again on the Social page.'
        : (err?.message ?? 'Facebook request failed'),
      retryable: err?.code === 1 || err?.code === 2,
    };
  }
}
