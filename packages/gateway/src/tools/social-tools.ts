/**
 * Social Tools — lets chat draft and publish posts to connected social accounts.
 *
 *   - list_social_accounts — what LEO can post to (personal profile, company pages)
 *   - publish_social_post  — posts ONLY after the user clicks Approve in the chat
 *                            approval dialog, which shows the exact final text.
 *
 * Contexts without an approval channel (triggers, claws, messaging channels) are
 * refused, so a post can never go out without a person approving that exact text.
 */

import type { ToolDefinition } from '@leo/core/tools';
import { getErrorMessage } from '@leo/core/services';
import type { MediaAsset } from '@leo/core/media';
import { SocialRepository } from '../db/repositories/social.js';
import { SocialService } from '../services/social/service.js';
import { isLinkedInPage } from '../services/social/providers/linkedin.js';
import { checkYouTubeText, youTubePrivacy } from '../services/social/providers/youtube.js';
import { MediaService } from '../services/media/service.js';
import type { ToolExecutionResult } from '../services/tool/executor.js';

const WORKSPACE = 'default';
const LINKEDIN_MAX_CHARS = 3000;
const PUBLISH_WAIT_MS = 30_000;

type Approve = (
  category: string,
  actionType: string,
  description: string,
  params: Record<string, unknown>
) => Promise<boolean>;

export const SOCIAL_TOOLS: ToolDefinition[] = [
  {
    name: 'list_social_accounts',
    description:
      "List the social accounts LEO can post to, e.g. the user's personal LinkedIn profile and any LinkedIn company pages, their Facebook Pages, or their YouTube channel. With YouTube connected it also lists the uploaded videos that can be published there. Call this before drafting a post so you can ask the user where it should go.",
    category: 'social',
    parameters: { type: 'object', properties: {} },
  },
  {
    name: 'publish_social_post',
    description:
      'Publish a post to a connected social account (LinkedIn or a Facebook Page), or a video to YouTube. Workflow: (1) call list_social_accounts; ' +
      '(2) write the draft and show it to the user in chat; (3) ask whether to post on their personal ' +
      'profile or a company page — if the page they want is not in the list, say it has to be connected ' +
      'on the Social page first; (4) revise until the user says it is ready; (5) call this tool. ' +
      'The user then sees the exact text in an approval dialog and nothing is posted unless they click ' +
      'Approve. If they reject, ask what to change. Put hashtags in `hashtags`, not in `text`. ' +
      'YouTube takes videos only: also pass `videoId`, `title` and `privacy`, with `text` as the ' +
      'description, and ask the user whether it should be public, unlisted or private. If their ' +
      'video is not in the list, ask them to upload it on the Social page first.',
    category: 'social',
    parameters: {
      type: 'object',
      properties: {
        accountId: {
          type: 'string',
          description: 'The `id` of the account from list_social_accounts.',
        },
        text: { type: 'string', description: 'The post body, exactly as it should appear.' },
        hashtags: {
          type: 'array',
          items: { type: 'string' },
          description: 'Hashtags without the # sign, e.g. ["AI", "Java"].',
        },
        videoId: {
          type: 'string',
          description: 'YouTube only: the `id` of the video from list_social_accounts.',
        },
        title: {
          type: 'string',
          description: 'YouTube only: the video title, up to 100 characters.',
        },
        privacy: {
          type: 'string',
          enum: ['private', 'unlisted', 'public'],
          description: 'YouTube only: who can see the video. Private if left out.',
        },
      },
      required: ['accountId', 'text'],
    },
  },
];

function accountKind(account: { platform: string; accountId: string }): string {
  if (account.platform === 'youtube') return 'channel';
  if (account.platform === 'facebook') return 'Page';
  return account.platform === 'linkedin' && isLinkedInPage(account.accountId)
    ? 'company page'
    : 'personal profile';
}

export const SOCIAL_TOOL_NAMES = SOCIAL_TOOLS.map((t) => t.name);

export async function executeSocialTool(
  toolName: string,
  args: Record<string, unknown>,
  userId = 'default',
  context?: { requestApproval?: Approve }
): Promise<ToolExecutionResult> {
  try {
    const repo = new SocialRepository(userId, WORKSPACE);
    switch (toolName) {
      case 'list_social_accounts': {
        const accounts = await repo.listAccounts();
        const videos = accounts.some((a) => a.platform === 'youtube')
          ? (await new MediaService(userId, WORKSPACE).listMedia())
              .filter((m) => m.mediaType === 'video')
              .slice(0, 10)
              .map((m) => ({ id: m.id, filename: m.filename, uploadedAt: m.createdAt }))
          : undefined;
        return {
          success: true,
          result: {
            accounts: accounts.map((a) => ({
              id: a.id,
              platform: a.platform,
              name: a.accountName,
              kind: accountKind(a),
              status: a.status,
            })),
            ...(videos ? { videos } : {}),
          },
        };
      }
      case 'publish_social_post':
        return await publish(repo, args, userId, context?.requestApproval);
      default:
        return { success: false, error: `Unknown social tool: ${toolName}` };
    }
  } catch (err) {
    return { success: false, error: getErrorMessage(err) };
  }
}

async function publish(
  repo: SocialRepository,
  args: Record<string, unknown>,
  userId: string,
  requestApproval: Approve | undefined
): Promise<ToolExecutionResult> {
  if (!requestApproval) {
    return {
      success: false,
      error:
        'Posting needs the user to approve it in the LEO chat window; it cannot run from here.',
    };
  }
  const accountId = String(args.accountId ?? '');
  const text = String(args.text ?? '').trim();
  const hashtags = Array.isArray(args.hashtags)
    ? args.hashtags.map((h) => String(h).replace(/^#/, '').trim()).filter(Boolean)
    : [];
  if (!text) return { success: false, error: 'The post text is empty.' };

  const account = await repo.getAccount(accountId);
  if (!account) {
    return {
      success: false,
      error: `No connected account "${accountId}". Use list_social_accounts.`,
    };
  }

  // Exactly what the provider will publish (see LinkedInProvider and FacebookProvider).
  const preview = [text, hashtags.map((h) => `#${h}`).join(' ')].filter(Boolean).join('\n\n');
  if (account.platform === 'linkedin' && preview.length > LINKEDIN_MAX_CHARS) {
    return {
      success: false,
      error: `The post is ${preview.length} characters; LinkedIn allows ${LINKEDIN_MAX_CHARS}. Shorten it.`,
    };
  }

  const kind = accountKind(account);
  const where =
    kind === 'personal profile'
      ? `${account.accountName}'s personal profile`
      : `the ${account.accountName} ${kind}`;
  let question = `Publish this post publicly to ${where} on ${account.platform}?`;
  let shown = preview;
  let video: { title: string; media: MediaAsset[]; metadata: Record<string, unknown> } | undefined;

  if (account.platform === 'youtube') {
    const title = String(args.title ?? '').trim();
    const privacyStatus = youTubePrivacy(args.privacy);
    const asset = await new MediaService(userId, WORKSPACE).getMedia(String(args.videoId ?? ''));
    if (asset?.mediaType !== 'video') {
      return {
        success: false,
        error:
          'YouTube needs a video. Pass a `videoId` from list_social_accounts, or ask the user to upload one on the Social page.',
      };
    }
    const problem = checkYouTubeText(title, text, hashtags);
    if (problem) return { success: false, error: `${problem}.` };

    video = { title, media: [asset], metadata: { privacyStatus } };
    question = `Upload this video to ${where} on YouTube as ${privacyStatus}?`;
    shown = [
      `Title: ${title}`,
      `Video: ${asset.filename}`,
      `Visibility: ${privacyStatus}`,
      'Audience: not made for kids',
      ...(hashtags.length ? [`Tags: ${hashtags.join(', ')}`] : []),
      '',
      text,
    ].join('\n');
  }

  const approved = await requestApproval('social', 'publish_social_post', question, {
    code: shown,
  });
  if (!approved) {
    return {
      success: false,
      error: 'The user did not approve the post, so nothing was published. Ask what to change.',
    };
  }

  const { request } = await new SocialService(userId, WORKSPACE).createPublishTask({
    accountId: account.id,
    platform: account.platform,
    text,
    hashtags,
    media: [],
    metadata: {},
    ...video,
  });

  // The publish runs on the job queue; wait briefly so the reply can include the link.
  const deadline = Date.now() + PUBLISH_WAIT_MS;
  while (Date.now() < deadline) {
    const current = await repo.getPublishRequest(request.id);
    if (current?.status === 'published') {
      return { success: true, result: { status: 'published', url: current.publishedUrl } };
    }
    if (current?.status === 'failed') {
      return {
        success: false,
        error: `${account.platform} rejected the post: ${current.error?.message ?? 'unknown error'}`,
      };
    }
    if (current?.status === 'unknown') {
      return {
        success: false,
        error:
          `${current.error?.message ?? 'The outcome is unknown.'} The post may already be on ` +
          `${account.platform}: ask the user to check there, and do not post it again until they have.`,
      };
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  return {
    success: true,
    result: { status: 'publishing', note: 'Still publishing; check the Social page shortly.' },
  };
}
