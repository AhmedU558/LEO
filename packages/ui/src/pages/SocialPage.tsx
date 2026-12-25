import { useEffect, useState, type ChangeEvent, type ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import { Share2 } from 'lucide-react';
import { useToast } from '../components/ToastProvider';
import { useAuth } from '../hooks/useAuth';
import type { PublishingCampaign, SocialAccount } from '../types/leo';

/**
 * Local card shell. This page was committed referencing `PageContainer` and
 * `Card`, neither of which exists in this codebase, so it never compiled. The
 * surrounding pages hand-roll their shell markup; this keeps that convention
 * without adding a component library for one page.
 */
function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="rounded-xl border border-border dark:border-dark-border bg-bg-secondary dark:bg-dark-bg-secondary p-4">
      <h3 className="text-sm font-semibold text-text-primary dark:text-dark-text-primary mb-4">
        {title}
      </h3>
      {children}
    </section>
  );
}

const PLATFORM_NAMES: Record<string, string> = {
  youtube: 'YouTube',
  instagram: 'Instagram',
  facebook: 'Facebook',
  tiktok: 'TikTok',
  linkedin: 'LinkedIn',
  'linkedin-pages': 'LinkedIn company pages',
};

/** GET /social/campaigns adds how each account's post turned out. */
type Campaign = PublishingCampaign & {
  results?: Array<{ platform: string; status: string; url?: string; error?: string }>;
};

const stillPublishing = (camp: Campaign) =>
  ['QUEUED', 'PUBLISHING'].includes(camp.status) &&
  // One that never finished must not keep the page asking forever.
  Date.now() - new Date(camp.createdAt).getTime() < 60 * 60_000;

export const SocialPage = () => {
  const { isAuthenticated } = useAuth();
  const toast = useToast();
  const [accounts, setAccounts] = useState<SocialAccount[]>([]);
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);

  const [draftTitle, setDraftTitle] = useState('');
  const [draftText, setDraftText] = useState('');
  const [draftTags, setDraftTags] = useState('');
  const [youtubePrivacy, setYoutubePrivacy] = useState('private');
  const [selectedAccounts, setSelectedAccounts] = useState<string[]>([]);
  const [uploading, setUploading] = useState(false);
  const [uploadedMedia, setUploadedMedia] = useState<{
    id: string;
    filename: string;
    mediaType: string;
  } | null>(null);

  useEffect(() => {
    fetchAccounts();
    fetchCampaigns();
  }, [isAuthenticated]);

  // Uploads finish in the background; keep looking until they have.
  useEffect(() => {
    if (!campaigns.some(stillPublishing)) return;
    const timer = setTimeout(fetchCampaigns, 5000);
    return () => clearTimeout(timer);
  }, [campaigns]);

  const toYouTube = accounts.some(
    (a) => a.platform === 'youtube' && selectedAccounts.includes(a.id)
  );

  // OAuth callbacks return here with ?connected=<platform> or ?error=<message>.
  const [searchParams] = useSearchParams();
  const connected = searchParams.get('connected');
  const connectError = searchParams.get('error');
  const connectResult = connected
    ? { ok: true, message: `${PLATFORM_NAMES[connected] ?? connected} connected.` }
    : connectError
      ? { ok: false, message: connectError }
      : null;

  const fetchAccounts = async () => {
    try {
      const res = await fetch('/api/v1/social/accounts');
      const data = await res.json();
      // GET /social/accounts returns { accounts: [...] }, not a bare array.
      setAccounts(data.data?.accounts ?? []);
    } catch (e) {
      console.error(e);
    }
  };

  const fetchCampaigns = async () => {
    try {
      const res = await fetch('/api/v1/social/campaigns');
      const data = await res.json();
      setCampaigns(data.data || []);
    } catch (e) {
      console.error(e);
    }
  };

  const handleFileUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setUploading(true);
    const formData = new FormData();
    formData.append('file', file);

    try {
      const res = await fetch('/api/v1/media/upload', {
        method: 'POST',
        body: formData,
      });

      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error?.message ?? 'Failed to upload media');
      setUploadedMedia(data.data);
      toast.success('Media uploaded successfully');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to upload media');
      console.error(error);
    } finally {
      setUploading(false);
    }
  };

  const handleCreateCampaign = async () => {
    if (!draftText || selectedAccounts.length === 0) {
      toast.error('Please enter text and select at least one account');
      return;
    }
    if (toYouTube && (!draftTitle.trim() || uploadedMedia?.mediaType !== 'video')) {
      toast.error('YouTube needs a title and an uploaded video');
      return;
    }

    try {
      // 1. Create content item
      const contentRes = await fetch('/api/v1/content', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: draftTitle,
          description: draftText,
          hashtags: draftTags
            .split(',')
            .map((t) => t.trim())
            .filter(Boolean),
          mediaAssetIds: uploadedMedia ? [uploadedMedia.id] : [],
        }),
      });

      if (!contentRes.ok) throw new Error('Failed to create content');
      const content = (await contentRes.json()).data;

      // 2. Create platform variants for all selected platforms
      const selectedPlatforms = new Set(
        selectedAccounts.map((id) => accounts.find((a) => a.id === id)?.platform).filter(Boolean)
      );

      for (const platform of selectedPlatforms) {
        const variantRes = await fetch(`/api/v1/content/${content.id}/variants/${platform}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title: draftTitle,
            description: draftText,
            hashtags: draftTags
              .split(',')
              .map((t) => t.trim())
              .filter(Boolean),
            privacyStatus: platform === 'youtube' ? youtubePrivacy : 'public',
          }),
        });
        if (!variantRes.ok) throw new Error(`Failed to prepare the ${platform} version`);
      }

      // 3. Create Campaign
      const campRes = await fetch('/api/v1/social/campaigns', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contentItemId: content.id,
          accountIds: selectedAccounts,
        }),
      });

      if (!campRes.ok) {
        const body = await campRes.json().catch(() => null);
        throw new Error(body?.error?.message ?? 'Failed to create campaign');
      }

      toast.success('Campaign created successfully');
      setDraftTitle('');
      setDraftText('');
      setDraftTags('');
      setSelectedAccounts([]);
      setUploadedMedia(null);
      fetchCampaigns();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to create campaign');
      console.error(error);
    }
  };

  const handleCancelCampaign = async (id: string) => {
    try {
      await fetch(`/api/v1/social/campaigns/${id}/cancel`, { method: 'POST' });
      toast.success('Campaign cancelled');
      fetchCampaigns();
    } catch {
      toast.error('Failed to cancel campaign');
    }
  };

  const handleReconcileCampaign = async (id: string) => {
    try {
      await fetch(`/api/v1/social/campaigns/${id}/reconcile`, { method: 'POST' });
      toast.success('Campaign reconciled');
      fetchCampaigns();
    } catch {
      toast.error('Failed to reconcile campaign');
    }
  };

  const toggleAccount = (id: string) => {
    if (selectedAccounts.includes(id)) {
      setSelectedAccounts(selectedAccounts.filter((a) => a !== id));
    } else {
      setSelectedAccounts([...selectedAccounts, id]);
    }
  };

  return (
    <div className="flex flex-col h-full overflow-y-auto bg-bg-primary dark:bg-dark-bg-primary text-text-primary dark:text-dark-text-primary p-6">
      <header className="flex items-center gap-3 mb-6">
        <Share2 className="w-5 h-5 text-accent" />
        <h2 className="text-lg font-semibold">Social Publishing</h2>
      </header>
      {connectResult && (
        <p
          role="status"
          className={`mb-4 rounded-lg px-3 py-2 text-sm ${
            connectResult.ok ? 'bg-success/10 text-success' : 'bg-error/10 text-error'
          }`}
        >
          {connectResult.message}
        </p>
      )}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-1 space-y-6">
          <Card title="Connected Accounts">
            <div className="space-y-4">
              {accounts.length > 0 ? (
                accounts.map((acc) => (
                  <div
                    key={acc.id}
                    className="flex items-center justify-between p-3 rounded-lg border border-border bg-bg-secondary"
                  >
                    <div>
                      <p className="font-medium text-text-primary">{acc.accountName}</p>
                      <p className="text-xs text-text-tertiary capitalize">{acc.platform}</p>
                    </div>
                    <span className="text-xs px-2 py-1 bg-success/10 text-success rounded-full">
                      Active
                    </span>
                  </div>
                ))
              ) : (
                <p className="text-sm text-text-tertiary text-center py-4">
                  No accounts connected yet.
                </p>
              )}

              <div className="pt-4 border-t border-border grid grid-cols-2 gap-2">
                <a
                  href="/api/v1/social/youtube/connect"
                  className="text-center py-2 bg-red-600/10 text-red-500 rounded-lg text-xs font-medium"
                >
                  YouTube
                </a>
                <a
                  href="/api/v1/social/instagram/connect"
                  className="text-center py-2 bg-pink-600/10 text-pink-500 rounded-lg text-xs font-medium"
                >
                  Instagram
                </a>
                <a
                  href="/api/v1/social/facebook/connect"
                  className="text-center py-2 bg-blue-600/10 text-blue-500 rounded-lg text-xs font-medium"
                >
                  Facebook
                </a>
                <a
                  href="/api/v1/social/tiktok/connect"
                  className="text-center py-2 bg-black/10 text-black dark:text-white dark:bg-white/10 rounded-lg text-xs font-medium"
                >
                  TikTok
                </a>
                <a
                  href="/api/v1/social/linkedin/connect"
                  className="text-center py-2 bg-sky-700/10 text-sky-600 rounded-lg text-xs font-medium"
                >
                  LinkedIn
                </a>
                <a
                  href="/api/v1/social/linkedin/connect?pages=1"
                  title="Company pages you admin. Needs LinkedIn's Community Management API on your LinkedIn app."
                  className="text-center py-2 bg-sky-700/10 text-sky-600 rounded-lg text-xs font-medium"
                >
                  LinkedIn Page
                </a>
              </div>
            </div>
          </Card>

          <Card title="New Campaign">
            <div className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-text-secondary mb-2">
                  Target Accounts
                </label>
                <div className="space-y-2 max-h-40 overflow-y-auto border border-border rounded-lg p-2">
                  {accounts.map((acc) => (
                    <label
                      key={acc.id}
                      className="flex items-center space-x-2 p-2 hover:bg-bg-secondary rounded cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={selectedAccounts.includes(acc.id)}
                        onChange={() => toggleAccount(acc.id)}
                      />
                      <span className="text-sm">
                        {acc.accountName} ({acc.platform})
                      </span>
                    </label>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-text-secondary mb-2">
                  Media Upload
                </label>
                <input
                  type="file"
                  onChange={handleFileUpload}
                  disabled={uploading}
                  accept="video/*,image/*"
                  className="w-full text-sm file:mr-4 file:py-2 file:px-4 file:rounded-lg file:border-0 file:bg-accent/10 file:text-accent hover:file:bg-accent/20 cursor-pointer disabled:opacity-50"
                />
                {uploading && <p className="text-xs text-text-tertiary mt-2">Uploading…</p>}
                {uploadedMedia && (
                  <p className="text-xs text-success mt-2 break-all">
                    Media ready: {uploadedMedia.filename}
                  </p>
                )}
              </div>

              <div>
                <label className="block text-sm font-medium text-text-secondary mb-2">Title</label>
                <input
                  type="text"
                  value={draftTitle}
                  onChange={(e) => setDraftTitle(e.target.value)}
                  className="w-full bg-bg-tertiary border border-border rounded-lg p-3"
                  placeholder={toYouTube ? 'Required for YouTube' : 'Optional'}
                  maxLength={toYouTube ? 100 : undefined}
                />
              </div>

              {toYouTube && (
                <div>
                  <label
                    htmlFor="youtube-privacy"
                    className="block text-sm font-medium text-text-secondary mb-2"
                  >
                    Who can watch on YouTube
                  </label>
                  <select
                    id="youtube-privacy"
                    value={youtubePrivacy}
                    onChange={(e) => setYoutubePrivacy(e.target.value)}
                    className="w-full bg-bg-tertiary border border-border rounded-lg p-3"
                  >
                    <option value="private">Private: only you</option>
                    <option value="unlisted">Unlisted: anyone with the link</option>
                    <option value="public">Public: everyone</option>
                  </select>
                  <p className="text-xs text-text-tertiary mt-2">
                    Uploaded as &quot;not made for kids&quot;. You can change that in YouTube
                    Studio.
                  </p>
                </div>
              )}

              <div>
                <label className="block text-sm font-medium text-text-secondary mb-2">
                  Content / Caption
                </label>
                <textarea
                  value={draftText}
                  onChange={(e) => setDraftText(e.target.value)}
                  className="w-full bg-bg-tertiary border border-border rounded-lg p-3 min-h-[100px]"
                  placeholder="What do you want to share?"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-text-secondary mb-2">
                  Tags (comma separated)
                </label>
                <input
                  type="text"
                  value={draftTags}
                  onChange={(e) => setDraftTags(e.target.value)}
                  className="w-full bg-bg-tertiary border border-border rounded-lg p-3"
                />
              </div>

              <button
                onClick={handleCreateCampaign}
                className="w-full py-3 bg-accent text-white rounded-lg hover:bg-accent/90 transition-colors font-medium"
              >
                Create Campaign
              </button>
            </div>
          </Card>
        </div>

        <div className="lg:col-span-2 space-y-6">
          <Card title="Publishing Campaigns">
            <div className="space-y-4">
              {campaigns.map((camp) => (
                <div key={camp.id} className="p-4 rounded-lg border border-border bg-bg-secondary">
                  <div className="flex items-start justify-between mb-4">
                    <div>
                      <p className="font-medium text-text-primary">
                        Post from{' '}
                        {new Date(camp.createdAt).toLocaleString(undefined, {
                          dateStyle: 'medium',
                          timeStyle: 'short',
                        })}
                      </p>
                      <p className="text-xs text-text-tertiary break-all">{camp.id}</p>
                    </div>
                    <span
                      className={`px-2 py-1 text-xs rounded-full bg-bg-tertiary text-text-secondary capitalize`}
                    >
                      {camp.status.toLowerCase().replaceAll('_', ' ')}
                    </span>
                  </div>
                  {camp.results?.map((result, i) => (
                    <p key={i} className="mb-2 text-sm break-words">
                      {PLATFORM_NAMES[result.platform] ?? result.platform}:{' '}
                      {result.url ? (
                        <a
                          href={result.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-accent underline"
                        >
                          View post
                        </a>
                      ) : result.error ? (
                        <span className="text-error">{result.error}</span>
                      ) : (
                        <span className="text-text-tertiary">
                          {result.status.toLowerCase().replaceAll('_', ' ')}
                        </span>
                      )}
                    </p>
                  ))}
                  <div className="flex gap-2 mb-2">
                    {camp.status !== 'CANCELLED' && camp.status !== 'PUBLISHED' && (
                      <button
                        onClick={() => handleCancelCampaign(camp.id)}
                        className="text-xs px-3 py-1 bg-error/10 text-error rounded hover:bg-error/20"
                      >
                        Cancel
                      </button>
                    )}
                    {(camp.status === 'NEEDS_RECONCILIATION' || camp.status === 'UNKNOWN') && (
                      <button
                        onClick={() => handleReconcileCampaign(camp.id)}
                        className="text-xs px-3 py-1 bg-warning/10 text-warning rounded hover:bg-warning/20"
                      >
                        Reconcile
                      </button>
                    )}
                  </div>
                </div>
              ))}
              {campaigns.length === 0 && (
                <p className="text-sm text-text-tertiary text-center py-8">
                  No campaigns available.
                </p>
              )}
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
};
