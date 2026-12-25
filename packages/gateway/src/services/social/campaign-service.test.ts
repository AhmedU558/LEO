import { describe, it, expect, vi, beforeEach } from 'vitest';
import { CampaignService } from './campaign-service.js';
import { SocialRepository } from '../../db/repositories/social.js';
import { ContentService } from '../content/service.js';
import { MediaService } from '../media/service.js';
import { SocialService } from './service.js';

vi.mock('../../db/repositories/social.js');
vi.mock('../content/service.js');
vi.mock('../media/service.js');
vi.mock('../../db/client.js');
vi.mock('./service.js');

describe('CampaignService', () => {
  let service: CampaignService;

  beforeEach(() => {
    service = new CampaignService('user1', 'workspace1');
    vi.clearAllMocks();
  });

  it('createCampaign: validates and creates successfully', async () => {
    const mockContentService = {
      getContent: vi.fn().mockResolvedValue({
        item: { id: 'content1', workspaceId: 'workspace1', mediaAssetIds: ['media1'] },
        variants: [{ platform: 'youtube', title: 'Test', metadata: {} }],
      }),
    };
    (ContentService as any).mockImplementation(function () {
      return mockContentService;
    });

    const mockSocialRepo = {
      getAccount: vi.fn().mockResolvedValue({ id: 'acc1', platform: 'youtube' }),
      createCampaign: vi.fn().mockResolvedValue(undefined),
      createCampaignTarget: vi.fn().mockResolvedValue(undefined),
      getCampaign: vi.fn().mockResolvedValue({ id: 'camp1', status: 'READY' }),
      getCampaignTargets: vi.fn().mockResolvedValue([]),
      listCampaigns: vi.fn().mockResolvedValue([]),
    };
    (SocialRepository as any).mockImplementation(function () {
      return mockSocialRepo;
    });

    const mockMediaService = {
      getMedia: vi.fn().mockResolvedValue({ id: 'media1' }),
    };
    (MediaService as any).mockImplementation(function () {
      return mockMediaService;
    });

    const mockSocialService = {
      createPublishTask: vi.fn().mockResolvedValue({ request: { id: 'req1' }, taskId: 'task1' }),
    };
    (SocialService as any).mockImplementation(function () {
      return mockSocialService;
    });

    const campaign = await service.createCampaign({
      contentItemId: 'content1',
      accountIds: ['acc1'],
    });

    expect(campaign.status).toBe('READY');
    expect(mockContentService.getContent).toHaveBeenCalledWith('content1');
    expect(mockSocialRepo.createCampaign).toHaveBeenCalled();
    expect(mockSocialRepo.createCampaignTarget).toHaveBeenCalled();
    expect(mockSocialService.createPublishTask).toHaveBeenCalled();
  });

  it('createCampaign: posts the body text, not the title, and passes the title separately', async () => {
    (ContentService as any).mockImplementation(function () {
      return {
        getContent: vi.fn().mockResolvedValue({
          item: { id: 'content1', workspaceId: 'workspace1', mediaAssetIds: [] },
          variants: [
            { platform: 'linkedin', title: 'Headline', description: 'The post body', metadata: {} },
          ],
        }),
      };
    });
    (SocialRepository as any).mockImplementation(function () {
      return {
        getAccount: vi.fn().mockResolvedValue({ id: 'acc1', platform: 'linkedin' }),
        createCampaign: vi.fn().mockResolvedValue(undefined),
        createCampaignTarget: vi.fn().mockResolvedValue(undefined),
        getCampaign: vi.fn().mockResolvedValue({ id: 'camp1', status: 'READY' }),
        getCampaignTargets: vi.fn().mockResolvedValue([]),
        listCampaigns: vi.fn().mockResolvedValue([]),
      };
    });
    const createPublishTask = vi
      .fn()
      .mockResolvedValue({ request: { id: 'req1' }, taskId: 'task1' });
    (SocialService as any).mockImplementation(function () {
      return { createPublishTask };
    });

    await service.createCampaign({ contentItemId: 'content1', accountIds: ['acc1'] });

    expect(createPublishTask).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Headline', text: 'The post body' })
    );
  });

  it('createCampaign: fails if ContentItem missing', async () => {
    const mockContentService = { getContent: vi.fn().mockResolvedValue(null) };
    (ContentService as any).mockImplementation(function () {
      return mockContentService;
    });

    await expect(
      service.createCampaign({ contentItemId: 'none', accountIds: ['acc1'] })
    ).rejects.toThrow('ContentItem not found');
  });

  it('aggregateCampaignStatus: sets PUBLISHED if all published', async () => {
    const mockSocialRepo = {
      getCampaign: vi.fn().mockResolvedValue({ id: 'camp1', status: 'READY' }),
      getCampaignTargets: vi
        .fn()
        .mockResolvedValue([{ status: 'PUBLISHED' }, { status: 'PUBLISHED' }]),
      updateCampaign: vi.fn(),
    };
    (SocialRepository as any).mockImplementation(function () {
      return mockSocialRepo;
    });

    await service.aggregateCampaignStatus('camp1');

    expect(mockSocialRepo.updateCampaign).toHaveBeenCalledWith('camp1', { status: 'PUBLISHED' });
  });

  it('aggregateCampaignStatus: sets NEEDS_RECONCILIATION if any unknown', async () => {
    const mockSocialRepo = {
      getCampaign: vi.fn().mockResolvedValue({ id: 'camp1', status: 'READY' }),
      getCampaignTargets: vi
        .fn()
        .mockResolvedValue([{ status: 'PUBLISHED' }, { status: 'UNKNOWN' }]),
      updateCampaign: vi.fn(),
    };
    (SocialRepository as any).mockImplementation(function () {
      return mockSocialRepo;
    });

    await service.aggregateCampaignStatus('camp1');

    expect(mockSocialRepo.updateCampaign).toHaveBeenCalledWith('camp1', {
      status: 'NEEDS_RECONCILIATION',
    });
  });

  it('aggregateCampaignStatus: sets PARTIAL if published and failed', async () => {
    const mockSocialRepo = {
      getCampaign: vi.fn().mockResolvedValue({ id: 'camp1', status: 'READY' }),
      getCampaignTargets: vi
        .fn()
        .mockResolvedValue([{ status: 'PUBLISHED' }, { status: 'FAILED' }]),
      updateCampaign: vi.fn(),
    };
    (SocialRepository as any).mockImplementation(function () {
      return mockSocialRepo;
    });

    await service.aggregateCampaignStatus('camp1');

    expect(mockSocialRepo.updateCampaign).toHaveBeenCalledWith('camp1', { status: 'PARTIAL' });
  });

  it('createCampaign: passes the chosen visibility on to the platform', async () => {
    const createPublishTask = vi.fn().mockResolvedValue({ request: { id: 'req1' } });
    (ContentService as any).mockImplementation(function () {
      return {
        getContent: vi.fn().mockResolvedValue({
          item: { id: 'content1', workspaceId: 'workspace1', mediaAssetIds: [] },
          variants: [{ platform: 'youtube', title: 'T', privacyStatus: 'unlisted' }],
        }),
      };
    });
    (SocialRepository as any).mockImplementation(function () {
      return {
        getAccount: vi.fn().mockResolvedValue({ id: 'acc1', platform: 'youtube' }),
        createCampaign: vi.fn(),
        createCampaignTarget: vi.fn(),
        getCampaign: vi.fn().mockResolvedValue({ id: 'camp1', status: 'READY' }),
        getCampaignTargets: vi.fn().mockResolvedValue([]),
        listCampaigns: vi.fn().mockResolvedValue([]),
      };
    });
    (SocialService as any).mockImplementation(function () {
      return { createPublishTask };
    });

    await service.createCampaign({ contentItemId: 'content1', accountIds: ['acc1'] });
    expect(createPublishTask).toHaveBeenCalledWith(
      expect.objectContaining({ metadata: { privacyStatus: 'unlisted' } })
    );
  });

  it('listCampaignsWithResults: picks up finished publishes with their link or reason', async () => {
    const targets = [
      { id: 't1', platform: 'youtube', status: 'QUEUED', publishRequestId: 'r1' },
      { id: 't2', platform: 'linkedin', status: 'QUEUED', publishRequestId: 'r2' },
    ];
    const requests: Record<string, unknown> = {
      r1: { status: 'published', publishedUrl: 'https://youtu.be/v1' },
      r2: { status: 'failed', error: { message: 'Token expired' } },
    };
    const campaign = { id: 'camp1', status: 'QUEUED' };
    const repo = {
      listCampaigns: vi.fn().mockResolvedValue([{ ...campaign }]),
      getCampaign: vi.fn(async () => ({ ...campaign })),
      getCampaignTargets: vi.fn(async () => targets.map((t) => ({ ...t }))),
      getPublishRequest: vi.fn(async (id: string) => requests[id]),
      updateCampaignTarget: vi.fn(async (id: string, u: { status: string }) => {
        targets.find((t) => t.id === id)!.status = u.status;
      }),
      updateCampaign: vi.fn(async (_id: string, u: { status: string }) => {
        campaign.status = u.status;
      }),
    };
    (SocialRepository as any).mockImplementation(function () {
      return repo;
    });

    expect(await service.listCampaignsWithResults()).toEqual([
      {
        id: 'camp1',
        status: 'PARTIAL',
        results: [
          {
            platform: 'youtube',
            status: 'PUBLISHED',
            url: 'https://youtu.be/v1',
            error: undefined,
          },
          { platform: 'linkedin', status: 'FAILED', url: undefined, error: 'Token expired' },
        ],
      },
    ]);
  });
});
