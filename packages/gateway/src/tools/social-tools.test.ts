import { beforeEach, describe, expect, it, vi } from 'vitest';

const repo = {
  listAccounts: vi.fn(),
  getAccount: vi.fn(),
  getPublishRequest: vi.fn(),
};
const createPublishTask = vi.fn();

vi.mock('../db/repositories/social.js', () => ({
  SocialRepository: vi.fn(function () {
    return repo;
  }),
}));
vi.mock('../services/social/service.js', () => ({
  SocialService: vi.fn(function () {
    return { createPublishTask };
  }),
}));

const media = { listMedia: vi.fn(), getMedia: vi.fn() };
vi.mock('../services/media/service.js', () => ({
  MediaService: vi.fn(function () {
    return media;
  }),
}));

const { executeSocialTool } = await import('./social-tools.js');

const personal = {
  id: 'acc-me',
  platform: 'linkedin',
  accountId: 'abc123',
  accountName: 'Ahmed Umer',
  status: 'active',
};
const page = {
  id: 'acc-page',
  platform: 'linkedin',
  accountId: 'urn:li:organization:42',
  accountName: 'Aqvion Labs',
  status: 'active',
};

describe('social tools', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    repo.getAccount.mockResolvedValue(personal);
    createPublishTask.mockResolvedValue({ request: { id: 'req-1' }, taskId: 't-1' });
    repo.getPublishRequest.mockResolvedValue({
      status: 'published',
      publishedUrl: 'https://www.linkedin.com/feed/update/urn:li:share:1',
    });
  });

  it('lists personal profiles and company pages', async () => {
    repo.listAccounts.mockResolvedValue([personal, page]);
    const res = await executeSocialTool('list_social_accounts', {});
    expect(res.result).toEqual({
      accounts: [
        expect.objectContaining({ id: 'acc-me', kind: 'personal profile' }),
        expect.objectContaining({ id: 'acc-page', kind: 'company page', name: 'Aqvion Labs' }),
      ],
    });
  });

  it('posts to a Facebook Page, naming it as one in the approval', async () => {
    const facebook = {
      id: 'acc-fb',
      platform: 'facebook',
      accountId: '900',
      accountName: 'Aqvion Labs',
      status: 'active',
    };
    repo.listAccounts.mockResolvedValue([facebook]);
    repo.getAccount.mockResolvedValue(facebook);
    const listed = await executeSocialTool('list_social_accounts', {});
    expect(listed.result).toEqual({ accounts: [expect.objectContaining({ kind: 'Page' })] });

    const requestApproval = vi.fn().mockResolvedValue(true);
    await executeSocialTool(
      'publish_social_post',
      { accountId: 'acc-fb', text: 'Hi', hashtags: ['AI'] },
      'default',
      { requestApproval }
    );
    expect(requestApproval).toHaveBeenCalledWith(
      'social',
      'publish_social_post',
      'Publish this post publicly to the Aqvion Labs Page on facebook?',
      { code: 'Hi\n\n#AI' }
    );
    expect(createPublishTask).toHaveBeenCalledWith(
      expect.objectContaining({ platform: 'facebook', text: 'Hi', hashtags: ['AI'] })
    );
  });

  it('refuses to post where nobody can approve it', async () => {
    const res = await executeSocialTool('publish_social_post', { accountId: 'acc-me', text: 'Hi' });
    expect(res.success).toBe(false);
    expect(createPublishTask).not.toHaveBeenCalled();
  });

  it('publishes nothing when the user rejects', async () => {
    const requestApproval = vi.fn().mockResolvedValue(false);
    const res = await executeSocialTool(
      'publish_social_post',
      { accountId: 'acc-me', text: 'Hi' },
      'default',
      { requestApproval }
    );
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/did not approve/);
    expect(createPublishTask).not.toHaveBeenCalled();
  });

  it('shows the exact post and target, then publishes what was approved', async () => {
    repo.getAccount.mockResolvedValue(page);
    const requestApproval = vi.fn().mockResolvedValue(true);
    const res = await executeSocialTool(
      'publish_social_post',
      { accountId: 'acc-page', text: 'Quantum is coming.', hashtags: ['#Quantum', 'AI'] },
      'default',
      { requestApproval }
    );

    expect(requestApproval).toHaveBeenCalledWith(
      'social',
      'publish_social_post',
      expect.stringContaining('Aqvion Labs company page'),
      { code: 'Quantum is coming.\n\n#Quantum #AI' }
    );
    expect(createPublishTask).toHaveBeenCalledWith(
      expect.objectContaining({
        accountId: 'acc-page',
        text: 'Quantum is coming.',
        hashtags: ['Quantum', 'AI'],
      })
    );
    expect(res).toEqual({
      success: true,
      result: { status: 'published', url: 'https://www.linkedin.com/feed/update/urn:li:share:1' },
    });
  });

  it('rejects posts over LinkedIn’s length limit before asking', async () => {
    const requestApproval = vi.fn();
    const res = await executeSocialTool(
      'publish_social_post',
      { accountId: 'acc-me', text: 'x'.repeat(3001) },
      'default',
      { requestApproval }
    );
    expect(res.success).toBe(false);
    expect(requestApproval).not.toHaveBeenCalled();
  });

  it('reports a provider failure', async () => {
    repo.getPublishRequest.mockResolvedValue({
      status: 'failed',
      error: { message: 'Token expired' },
    });
    const res = await executeSocialTool(
      'publish_social_post',
      { accountId: 'acc-me', text: 'Hi' },
      'default',
      { requestApproval: vi.fn().mockResolvedValue(true) }
    );
    expect(res).toEqual({ success: false, error: 'linkedin rejected the post: Token expired' });
  });

  it('says the post may exist when the outcome is unknown, instead of "still publishing"', async () => {
    repo.getPublishRequest.mockResolvedValue({
      status: 'unknown',
      error: { message: 'The upload was cut off. Check YouTube Studio before trying again.' },
    });
    const res = await executeSocialTool(
      'publish_social_post',
      { accountId: 'acc-me', text: 'Hi' },
      'default',
      { requestApproval: vi.fn().mockResolvedValue(true) }
    );
    expect(res.success).toBe(false);
    expect(res.error).toMatch(/cut off.*may already be on linkedin/i);
    expect(repo.getPublishRequest).toHaveBeenCalledTimes(1);
  });

  describe('youtube', () => {
    const channel = { id: 'acc-yt', platform: 'youtube', accountId: 'UC1', accountName: 'Aqvion' };
    const clip = { id: 'm-1', filename: 'demo.mp4', mediaType: 'video', createdAt: 'today' };
    const post = (args: Record<string, unknown>, requestApproval = vi.fn()) =>
      executeSocialTool(
        'publish_social_post',
        { accountId: 'acc-yt', text: 'What we built.', ...args },
        'default',
        { requestApproval }
      );
    beforeEach(() => {
      repo.getAccount.mockResolvedValue(channel);
      media.getMedia.mockImplementation(async (id: string) => (id === 'm-1' ? clip : undefined));
    });

    it('lists the videos that can be published', async () => {
      repo.listAccounts.mockResolvedValue([channel]);
      media.listMedia.mockResolvedValue([clip, { id: 'm-2', mediaType: 'image' }]);
      const res = await executeSocialTool('list_social_accounts', {});
      expect(res.result).toEqual({
        accounts: [expect.objectContaining({ kind: 'channel' })],
        videos: [{ id: 'm-1', filename: 'demo.mp4', uploadedAt: 'today' }],
      });
    });

    it('shows title, video and visibility for approval, then uploads exactly that', async () => {
      const approve = vi.fn().mockResolvedValue(true);
      await post({ videoId: 'm-1', title: 'Demo', privacy: 'public', hashtags: ['AI'] }, approve);
      const [, , question, { code }] = approve.mock.calls[0]!;
      expect(question).toBe('Upload this video to the Aqvion channel on YouTube as public?');
      for (const line of ['Title: Demo', 'Video: demo.mp4', 'Visibility: public', 'Tags: AI']) {
        expect(code).toContain(line);
      }
      expect(createPublishTask).toHaveBeenCalledWith(
        expect.objectContaining({
          platform: 'youtube',
          title: 'Demo',
          text: 'What we built.',
          media: [clip],
          metadata: { privacyStatus: 'public' },
        })
      );
    });

    it('is private unless the user chose otherwise', async () => {
      const approve = vi.fn().mockResolvedValue(false);
      await post({ videoId: 'm-1', title: 'Demo' }, approve);
      expect(approve.mock.calls[0]![2]).toMatch(/as private\?$/);
      expect(createPublishTask).not.toHaveBeenCalled();
    });

    it.each([
      [{ title: 'Demo' }, /needs a video/],
      [{ videoId: 'm-1' }, /need a title/],
    ])('asks for what is missing before the approval: %o', async (args, message) => {
      const approve = vi.fn();
      const res = await post(args, approve);
      expect(res.error).toMatch(message);
      expect(approve).not.toHaveBeenCalled();
    });
  });
});
