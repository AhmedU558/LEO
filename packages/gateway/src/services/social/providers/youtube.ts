import type {
  SocialProvider,
  ProviderCapability,
  SocialAccount,
  SocialPost,
  PublishResult,
  PlatformError,
} from '@ownpilot/core/social';
import type { MediaAsset } from '@ownpilot/core/media';
import { toWebByteStream } from '../../../utils/web-stream.js';

interface YouTubeConfig {
  clientId: string;
  clientSecret: string;
}

const UPLOAD_SCOPE = 'https://www.googleapis.com/auth/youtube.upload';
export const YOUTUBE_SCOPES = `${UPLOAD_SCOPE} https://www.googleapis.com/auth/youtube.readonly`;

const PRIVACY = ['private', 'unlisted', 'public'] as const;
export type YouTubePrivacy = (typeof PRIVACY)[number];
/** Anything unrecognised stays private: a video can be made public later, not unseen. */
export const youTubePrivacy = (value: unknown): YouTubePrivacy =>
  PRIVACY.find((p) => p === value) ?? 'private';

/** YouTube's limits on a video's text; returns what is wrong, or undefined when it is fine. */
export function checkYouTubeText(
  title: string | undefined,
  description: string,
  tags: string[]
): string | undefined {
  if (!title?.trim()) return 'YouTube videos need a title';
  if (title.length > 100) return `The title is ${title.length} characters; YouTube allows 100`;
  if (/[<>]/.test(title + description)) return 'YouTube does not allow < or > in the title or text';
  if (Buffer.byteLength(description) > 5000)
    return 'The description is over the 5000 bytes YouTube allows';
  // Tags are joined with commas, and one containing a space is counted with quotes around it.
  const tagLength = tags.reduce((n, t) => n + t.length + (t.includes(' ') ? 3 : 1), -1);
  if (tagLength > 500) return 'The tags are over the 500 characters YouTube allows in total';
  return undefined;
}

/** Google's own explanation, e.g. "The user has exceeded the number of videos they may upload." */
async function googleError(res: Response): Promise<string> {
  const body = await res.text().catch(() => '');
  try {
    const data = JSON.parse(body) as {
      error?: { message?: string } | string;
      error_description?: string;
    };
    const nested = typeof data.error === 'object' ? data.error.message : undefined;
    return nested ?? data.error_description ?? String(data.error ?? res.status);
  } catch {
    return `HTTP ${res.status}`;
  }
}

export class YouTubeProvider implements SocialProvider {
  readonly platform = 'youtube';
  private config: YouTubeConfig;

  constructor() {
    this.config = {
      clientId: process.env.YOUTUBE_CLIENT_ID || '',
      clientSecret: process.env.YOUTUBE_CLIENT_SECRET || '',
    };
  }

  getCapabilities(): ProviderCapability {
    return {
      supportsScheduling: false, // YT API has publishAt, but we'll use execution task scheduling
      supportsVideo: true,
      supportsImages: false,
      supportsCancellation: true, // we can delete the video
      maxMediaCount: 1, // one video per post
    };
  }

  async connect(
    code: string,
    redirectUri: string
  ): Promise<
    Partial<SocialAccount> & { accessToken: string; refreshToken?: string; expiresAt?: Date }
  > {
    const res = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: this.config.clientId,
        client_secret: this.config.clientSecret,
        redirect_uri: redirectUri,
        grant_type: 'authorization_code',
      }),
    });

    if (!res.ok) throw new Error(`YouTube sign-in failed: ${await googleError(res)}`);

    const data = (await res.json()) as {
      access_token: string;
      refresh_token?: string;
      expires_in: number;
      scope?: string;
    };
    // Google lets people untick individual permissions on the consent screen.
    if (data.scope && !data.scope.split(' ').includes(UPLOAD_SCOPE)) {
      throw new Error('YouTube: LEO needs the "Manage your YouTube videos" box ticked to upload.');
    }

    // Get channel info to use as accountName/accountId
    const channelRes = await fetch(
      'https://youtube.googleapis.com/youtube/v3/channels?part=snippet&mine=true',
      {
        headers: { Authorization: `Bearer ${data.access_token}` },
      }
    );

    if (!channelRes.ok) {
      throw new Error(`YouTube would not share your channel: ${await googleError(channelRes)}`);
    }

    const channelData = (await channelRes.json()) as {
      items?: Array<{ id: string; snippet: { title: string } }>;
    };

    const channel = channelData?.items?.[0];
    if (!channel) {
      throw new Error('No YouTube channel found for this account.');
    }

    return {
      accountId: channel.id,
      accountName: channel.snippet.title,
      profileUrl: `https://youtube.com/channel/${channel.id}`,
      accessToken: data.access_token,
      refreshToken: data.refresh_token,
      expiresAt: new Date(Date.now() + data.expires_in * 1000),
    };
  }

  /** Google access tokens last an hour. */
  async refreshAccessToken(
    refreshToken: string
  ): Promise<{ accessToken: string; refreshToken?: string; expiresAt?: Date }> {
    const res = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        refresh_token: refreshToken,
        client_id: this.config.clientId,
        client_secret: this.config.clientSecret,
        grant_type: 'refresh_token',
      }),
    });
    if (!res.ok) {
      // 400 invalid_grant: revoked, or older than 7 days while the Google app is in "Testing".
      throw new Error(
        res.status === 400
          ? 'The YouTube sign-in has expired. Connect YouTube again on the Social page.'
          : `Could not renew the YouTube sign-in: ${await googleError(res)}`
      );
    }
    const data = (await res.json()) as {
      access_token: string;
      refresh_token?: string;
      expires_in: number;
    };
    return {
      accessToken: data.access_token,
      refreshToken: data.refresh_token,
      expiresAt: new Date(Date.now() + data.expires_in * 1000),
    };
  }

  async getConnectionStatus(accessToken: string): Promise<'active' | 'disconnected' | 'error'> {
    try {
      const res = await fetch(
        'https://youtube.googleapis.com/youtube/v3/channels?part=id&mine=true',
        {
          headers: { Authorization: `Bearer ${accessToken}` },
        }
      );
      if (res.status === 401) return 'disconnected';
      if (!res.ok) return 'error';
      return 'active';
    } catch {
      return 'error';
    }
  }

  async validateMedia(media: MediaAsset[]): Promise<{ valid: boolean; error?: string }> {
    if (media.length === 0) return { valid: false, error: 'YouTube requires exactly 1 video' };
    if (media.length > 1) return { valid: false, error: 'YouTube supports only 1 video per post' };

    const asset = media[0]!;
    if (asset.mediaType !== 'video')
      return { valid: false, error: 'YouTube requires a video asset' };

    return { valid: true };
  }

  async publish(post: SocialPost, accessToken: string): Promise<PublishResult> {
    const tags = (post.hashtags ?? []).map((t) => t.replace(/^#/, ''));
    const problem =
      (await this.validateMedia(post.media ?? [])).error ??
      checkYouTubeText(post.title, post.text ?? '', tags);
    if (problem) {
      return {
        status: 'failed',
        error: { code: 'INVALID_INPUT', message: problem, retryable: false },
      };
    }

    // Until the bytes are on their way nothing can exist on YouTube, so an error is a plain
    // failure; after that the outcome is unknown.
    let sending = false;
    try {
      const videoAsset = post.media[0]!;
      const metadata = post.metadata || {};
      const privacyStatus = youTubePrivacy(metadata.privacyStatus);

      const { storageProvider } = await import('../../storage/index.js');
      const mediaStream = await storageProvider.download(videoAsset.storageKey);

      // 2. Start resumable upload session
      const snippet = {
        title: post.title!.trim(),
        description: post.text || '',
        tags,
        categoryId: (metadata.categoryId as string) || '22', // 22 = People & Blogs
      };

      const initRes = await fetch(
        'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
            'X-Upload-Content-Type': videoAsset.mimeType || 'video/mp4',
            ...(videoAsset.sizeBytes
              ? { 'X-Upload-Content-Length': String(videoAsset.sizeBytes) }
              : {}),
          },
          body: JSON.stringify({
            snippet,
            status: { privacyStatus, selfDeclaredMadeForKids: false },
          }),
        }
      );

      if (!initRes.ok) {
        return {
          status: 'failed',
          error: {
            code: 'INIT_UPLOAD_FAILED',
            message: `YouTube refused the upload: ${await googleError(initRes)}`,
            retryable: initRes.status === 429 || initRes.status >= 500,
          },
        };
      }

      const uploadUrl = initRes.headers.get('Location');
      if (!uploadUrl) {
        return {
          status: 'failed',
          error: { code: 'NO_LOCATION', message: 'No upload location returned', retryable: true },
        };
      }

      // 3. Upload the actual video data
      const uploadOptions: RequestInit & { duplex: 'half' } = {
        method: 'PUT',
        headers: {
          'Content-Type': videoAsset.mimeType || 'video/mp4',
          ...(videoAsset.sizeBytes ? { 'Content-Length': String(videoAsset.sizeBytes) } : {}),
        },
        body: toWebByteStream(mediaStream),
        duplex: 'half',
      };
      sending = true;
      const uploadRes = await fetch(uploadUrl, uploadOptions);

      if (!uploadRes.ok) {
        // If upload fails in the middle or returns 500, we don't know if YT processed it
        if (uploadRes.status >= 500) {
          return {
            status: 'unknown',
            error: {
              code: 'UPLOAD_UNCERTAIN',
              message: `YouTube returned ${uploadRes.status}`,
              retryable: false,
            },
          };
        }
        return {
          status: 'failed',
          error: {
            code: 'UPLOAD_FAILED',
            message: `YouTube upload failed: ${await googleError(uploadRes)}`,
            retryable: uploadRes.status === 429,
          },
        };
      }

      const resultData = (await uploadRes.json()) as { id: string };

      return {
        status: 'published',
        providerPostId: resultData.id,
        publishedUrl: `https://youtu.be/${resultData.id}`,
      };
    } catch (err: unknown) {
      if (!sending) return { status: 'failed', error: this.normalizeError(err) };
      return {
        status: 'unknown',
        error: {
          code: 'UPLOAD_UNCERTAIN',
          message: 'The upload was cut off. Check YouTube Studio before trying again.',
          retryable: false,
          providerDetails: this.normalizeError(err).message,
        },
      };
    }
  }

  async checkPublishStatus(providerPostId: string, accessToken: string): Promise<PublishResult> {
    const res = await fetch(
      `https://youtube.googleapis.com/youtube/v3/videos?part=status&id=${providerPostId}`,
      {
        headers: { Authorization: `Bearer ${accessToken}` },
      }
    );

    if (!res.ok) {
      return {
        status: 'unknown',
        error: { code: 'STATUS_CHECK_FAILED', message: 'API error', retryable: true },
      };
    }

    const data = (await res.json()) as {
      items?: Array<{ status: { uploadStatus: string; failureReason?: string } }>;
    };

    if (!data?.items || data?.items.length === 0) {
      return {
        status: 'failed',
        error: { code: 'NOT_FOUND', message: 'Video not found', retryable: false },
      };
    }

    const uploadStatus = data.items[0]!.status.uploadStatus;
    if (uploadStatus === 'rejected' || uploadStatus === 'failed') {
      return {
        status: 'failed',
        providerPostId,
        error: {
          code: 'YT_PROCESSING_FAILED',
          message: data.items[0]!.status.failureReason || 'Failed',
          retryable: false,
        },
      };
    }

    return {
      status: 'published',
      providerPostId,
      publishedUrl: `https://youtu.be/${providerPostId}`,
    };
  }

  async cancelPublish(providerPostId: string, accessToken: string): Promise<boolean> {
    const res = await fetch(
      `https://youtube.googleapis.com/youtube/v3/videos?id=${providerPostId}`,
      {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${accessToken}` },
      }
    );

    // 204 No Content is success for DELETE
    if (res.status === 204) return true;
    if (res.status === 404) return true; // Already gone

    return false;
  }

  normalizeError(error: unknown): PlatformError {
    // fetch only says "fetch failed"; what went wrong is in its cause.
    const cause = error instanceof Error && error.cause instanceof Error ? error.cause.message : '';
    const msg = [error instanceof Error ? error.message : String(error), cause]
      .filter(Boolean)
      .join(': ');
    return {
      code: 'YOUTUBE_ERROR',
      message: msg,
      retryable: msg.includes('network') || msg.includes('timeout'),
    };
  }
}
