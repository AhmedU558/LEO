import { useRef, useEffect, useState, useCallback, lazy, Suspense } from 'react';
import { useOutletContext, useSearchParams } from 'react-router';
import { ChatInput, type ChatInputHandle } from '../components/ChatInput';
import { MessageList } from '../components/MessageList';
import { SuggestionChips } from '../components/SuggestionChips';
import { MemoryCards } from '../components/MemoryCards';
import { ContextBar } from '../components/ContextBar';
import { ContextDetailModal } from '../components/ContextDetailModal';
import { WorkspaceSelector } from '../components/WorkspaceSelector';
import { useChatStore } from '../hooks/useChatStore';
import { ExecutionSecurityPanel } from '../components/ExecutionSecurityPanel';
import { ToolCallLimitPanel } from '../components/ToolCallLimitPanel';
import { ThinkingToggle } from '../components/ThinkingToggle';
import { ChatStarterPrompts } from '../components/ChatStarterPrompts';
import { ChatList } from '../components/frame/ChatList';
import { LeoPanel } from '../components/frame/LeoPanel';
import { TalkMenu } from '../components/frame/TalkMenu';
import { LeoOrb, type OrbState } from '../components/leo/LeoOrb';
import { ModelMenu } from '../components/ModelMenu';
import { STORAGE_KEYS } from '../constants/storage-keys';
import type { NeedItem } from '../hooks/useNeedsYou';
import { findSite, useTalk } from '../hooks/useTalk';
import { useIsMobile } from '../hooks/useMediaQuery';
import { useGateway } from '../hooks/useWebSocket';
import { ChatTimeline } from '../components/ChatTimeline';
import { StreamingResponseArea } from '../components/StreamingResponseArea';
import { ChannelMessageList } from '../components/ChannelMessageList';
import type { Conversation, ChannelInfo } from '../api';

// Lazy-load rarely-used components
const ExecutionApprovalDialog = lazy(() =>
  import('../components/ExecutionApprovalDialog').then((m) => ({
    default: m.ExecutionApprovalDialog,
  }))
);
import {
  Bot,
  History,
  MessageSquare,
  Mic,
  PanelRight,
  Plus,
  SlidersHorizontal,
  Telegram,
  WhatsApp,
  X,
} from '../components/icons';
import { modelsApi, providersApi, settingsApi, agentsApi, chatApi } from '../api';
import { ignoreError } from '../utils/ignore-error';
import type { ModelInfo, AgentDetail, MessageAttachment } from '../types';

const NO_NEEDS: NeedItem[] = [];

const isWide = () =>
  typeof window.matchMedia === 'function' && window.matchMedia('(min-width: 1280px)').matches;

export function ChatPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const {
    messages,
    isLoading,
    error,
    lastFailedMessage,
    provider,
    model,
    workspaceId,
    streamingContent,
    progressEvents,
    setProvider,
    setModel,
    setAgentId,
    setWorkspaceId,
    suggestions,
    extractedMemories,
    pendingApproval,
    sessionId,
    sessionInfo,
    autoCompactPrompt,
    isCompacting,
    compactSession,
    dismissAutoCompactPrompt,
    disableAutoCompactPrompt,
    lastCompactionSummary,
    clearLastCompactionSummary,
    sendMessage,
    retryLastMessage,
    loadConversation,
    cancelRequest,
    clearSuggestions,
    acceptMemory,
    rejectMemory,
    resolveApproval,
    isThinking,
    thinkingContent,
    activeSessionId,
    sessionTabs,
    createSession,
    switchSession,
    closeSession,
  } = useChatStore();

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const chatInputRef = useRef<ChatInputHandle>(null);
  const [models, setModels] = useState<ModelInfo[]>([]);
  const [configuredProviders, setConfiguredProviders] = useState<string[]>([]);
  const [providerNames, setProviderNames] = useState<Record<string, string>>({});
  const [isLoadingModels, setIsLoadingModels] = useState(true);
  const [currentAgent, setCurrentAgent] = useState<AgentDetail | null>(null);
  const [showContextDetail, setShowContextDetail] = useState(false);
  const [timelineMode, setTimelineMode] = useState(false);

  const [showOptions, setShowOptions] = useState(false);
  const [panelOpen, setPanelOpen] = useState(isWide);
  const [listOpen, setListOpen] = useState(
    () => isWide() && localStorage.getItem(STORAGE_KEYS.CHAT_LIST_OPEN) === '1'
  );
  /** Something LEO did without the model, such as opening a site. */
  const [notice, setNotice] = useState<{ text: string; link?: string } | null>(null);
  const isMobile = useIsMobile();
  const needs = useOutletContext<NeedItem[] | null>() ?? NO_NEEDS;

  // Channel mode state
  const [activeConv, setActiveConv] = useState<Conversation | null>(null);
  const [channelMessages, setChannelMessages] = useState<
    Array<{
      id: string;
      role: 'user' | 'assistant';
      content: string;
      timestamp: string;
      direction: 'inbound' | 'outbound';
      senderName?: string;
    }>
  >([]);
  const [channelInfo, setChannelInfo] = useState<ChannelInfo | null>(null);
  const [isChannelMode, setIsChannelMode] = useState(false);
  const { subscribe } = useGateway();

  // WS subscription for real-time channel message updates in channel mode
  useEffect(() => {
    if (!isChannelMode || !channelInfo) return;
    return subscribe<{
      id: string;
      channelId: string;
      sender: string;
      content: string;
      timestamp: string;
      direction: 'incoming' | 'outgoing';
    }>('channel:message', (data) => {
      if (data.channelId !== channelInfo.channelPluginId) return;
      const role = data.direction === 'incoming' ? 'user' : 'assistant';
      setChannelMessages((prev) => {
        // Deduplicate by content+role+approximate time (optimistic messages)
        const isOptimistic =
          role === 'user' &&
          prev.some(
            (m) => m.id.startsWith('optimistic:') && m.content === data.content && m.role === 'user'
          );
        if (isOptimistic) {
          // Replace the optimistic message with the real one
          return prev.map((m) =>
            m.id.startsWith('optimistic:') && m.content === data.content && m.role === 'user'
              ? { ...m, id: data.id }
              : m
          );
        }
        // Avoid adding duplicates
        if (prev.some((m) => m.id === data.id)) return prev;
        return [
          ...prev,
          {
            id: data.id,
            role,
            content: data.content,
            timestamp: data.timestamp,
            direction: data.direction === 'incoming' ? 'inbound' : 'outbound',
            senderName: data.sender,
          },
        ];
      });
    });
  }, [isChannelMode, channelInfo, subscribe]);

  // Fetch data on mount (only if provider not set - preserves state on navigation)
  useEffect(() => {
    if (!provider) {
      fetchData();
    } else {
      // Provider already set, just load models list for dropdown
      fetchModelsOnly();
    }
  }, []);

  // Fetch only models list (for dropdown) without changing provider/model
  const fetchModelsOnly = async () => {
    try {
      const [modelsData, providersData] = await Promise.all([
        modelsApi.list(),
        providersApi.list(),
      ]);

      const namesMap: Record<string, string> = {};
      for (const p of providersData.providers) {
        namesMap[p.id] = p.name;
      }
      setProviderNames(namesMap);
      // Persist for useChatStore bridge detection (provider ID → name lookup)
      try {
        localStorage.setItem('leo-provider-names', JSON.stringify(namesMap));
      } catch {
        /* ignore */
      }
      setModels(modelsData.models);
      setConfiguredProviders(modelsData.configuredProviders);
    } catch {
      // API client handles error reporting
    } finally {
      setIsLoadingModels(false);
    }
  };

  const fetchData = async () => {
    try {
      // Fetch models, providers, and settings in parallel
      const [modelsData, providersData, settingsData] = await Promise.all([
        modelsApi.list(),
        providersApi.list(),
        settingsApi.get(),
      ]);

      // Build provider names lookup
      const namesMap: Record<string, string> = {};
      for (const p of providersData.providers) {
        namesMap[p.id] = p.name;
      }
      setProviderNames(namesMap);
      // Persist for useChatStore bridge detection (provider ID → name lookup)
      try {
        localStorage.setItem('leo-provider-names', JSON.stringify(namesMap));
      } catch {
        /* ignore */
      }

      setModels(modelsData.models);
      setConfiguredProviders(modelsData.configuredProviders);

      // Check URL params for agent/provider/model
      const agentId = searchParams.get('agent');
      const urlProvider = searchParams.get('provider');
      const urlModel = searchParams.get('model');

      // If agent is specified, fetch agent details
      if (agentId) {
        try {
          const agentData = await agentsApi.get(agentId);
          setCurrentAgent(agentData);
          setAgentId(agentData.id); // Set agentId for chat requests

          // Resolve "default" provider/model to actual values
          let agentProvider = agentData.provider;
          let agentModel = agentData.model;

          // If provider is "default", use settings default or first configured
          if (agentProvider === 'default') {
            if (
              settingsData.defaultProvider &&
              modelsData.configuredProviders.includes(settingsData.defaultProvider)
            ) {
              agentProvider = settingsData.defaultProvider;
            } else if (modelsData.configuredProviders.length > 0) {
              agentProvider = modelsData.configuredProviders[0]!;
            }
          }

          // If model is "default", use settings default or first model of provider
          if (agentModel === 'default') {
            if (settingsData.defaultModel) {
              agentModel = settingsData.defaultModel;
            } else {
              const firstModel = modelsData.models.find((m) => m.provider === agentProvider);
              if (firstModel) agentModel = firstModel.id;
            }
          }

          setProvider(agentProvider);
          setModel(agentModel);
          return; // Agent takes priority
        } catch {
          // Agent not found, continue with URL params or defaults
        }
      }

      // Use URL params if provided
      if (urlProvider && modelsData.configuredProviders.includes(urlProvider)) {
        setProvider(urlProvider);
        if (urlModel) {
          setModel(urlModel);
        } else {
          // Set first model of provider
          const firstModel = modelsData.models.find((m) => m.provider === urlProvider);
          if (firstModel) setModel(firstModel.id);
        }
        return;
      }

      // Use settings default if available
      if (
        settingsData.defaultProvider &&
        modelsData.configuredProviders.includes(settingsData.defaultProvider)
      ) {
        setProvider(settingsData.defaultProvider);
        if (settingsData.defaultModel) {
          setModel(settingsData.defaultModel);
        } else {
          const firstModel = modelsData.models.find(
            (m) => m.provider === settingsData.defaultProvider
          );
          if (firstModel) setModel(firstModel.id);
        }
        return;
      }

      // Fallback to first configured provider (fetchData only runs when provider is empty)
      if (modelsData.configuredProviders.length > 0) {
        const firstProvider = modelsData.configuredProviders[0]!;
        const firstModel = modelsData.models.find((m) => m.provider === firstProvider);
        if (firstModel) {
          setProvider(firstProvider);
          setModel(firstModel.id);
        }
      }
    } catch {
      // API client handles error reporting
    } finally {
      setIsLoadingModels(false);
    }
  };

  // Load conversation from URL ?conversationId= param (e.g. from Sidebar Recent click)
  useEffect(() => {
    const convId = searchParams.get('conversationId');
    if (convId) {
      handleLoadConversation(convId);
    }
  }, [searchParams]); // handleLoadConversation stable ref from closure

  // Auto-scroll to bottom when new messages or streaming content arrives
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, streamingContent, progressEvents, suggestions, extractedMemories, channelMessages]);

  // Group models by provider (only configured providers)
  const modelsByProvider = models.reduce<Record<string, ModelInfo[]>>((acc, m) => {
    // Only include models from configured providers
    if (!configuredProviders.includes(m.provider)) return acc;
    if (!acc[m.provider]) acc[m.provider] = [];
    acc[m.provider]!.push(m);
    return acc;
  }, {});
  // Ensure CLI providers appear in dropdown even without model entries
  for (const pid of configuredProviders) {
    if (pid.startsWith('cli-') && !modelsByProvider[pid]) {
      modelsByProvider[pid] = [];
    }
  }

  // Update model when provider changes
  const handleProviderChange = (newProvider: string) => {
    setProvider(newProvider);
    // CLI and bridge providers don't have model selection — set empty model
    if (newProvider.startsWith('cli-') || newProvider.startsWith('bridge-')) {
      setModel('default');
    } else {
      const providerModels = modelsByProvider[newProvider];
      if (providerModels && providerModels.length > 0) {
        const recommended = providerModels.find((m) => m.recommended);
        setModel(recommended?.id ?? providerModels[0]!.id);
      }
    }
  };

  const toggleList = () => {
    localStorage.setItem(STORAGE_KEYS.CHAT_LIST_OPEN, listOpen ? '0' : '1');
    setListOpen(!listOpen);
  };

  // --- Talking: speech becomes a message, and the answer to it is read aloud ---

  /** Set while an answer is on its way: the last message there was before asking. */
  const askedRef = useRef<{ after: string | undefined } | null>(null);

  const handleSend = async (text: string, tools?: string[], images?: MessageAttachment[]) => {
    setNotice(null);
    talk.clearError();
    talk.stopSpeaking();
    const site = tools || images ? null : await findSite(text);
    if (site) {
      const tab = window.open(site.url, '_blank');
      if (tab) tab.opener = null;
      setNotice(
        tab
          ? { text: site.say }
          : {
              text: 'Your browser blocked the new tab. Allow pop-ups for LEO, or use this link:',
              link: site.url,
            }
      );
      if (tab && talk.speakReplies) void talk.speak(site.say);
      return;
    }
    askedRef.current = { after: messages[messages.length - 1]?.id };
    void sendMessage(text, tools, images);
  };

  const talk = useTalk({ onHeard: (text) => void handleSend(text), busy: isLoading });

  useEffect(() => {
    if (isLoading || !askedRef.current) return;
    const answer = messages[messages.length - 1];
    if (answer?.role !== 'assistant' || answer.id === askedRef.current.after) return;
    askedRef.current = null;
    if (talk.speakReplies && !answer.isError) void talk.speak(answer.content);
  }, [isLoading, messages, talk]);

  const lastPressRef = useRef(0);
  const pressToTalk = () => {
    // One tap on a touch screen arrives twice: as a touch, then as a mouse press.
    const now = Date.now();
    if (now - lastPressRef.current < 600) return;
    lastPressRef.current = now;
    if (talk.state === 'listening') void talk.finish();
    else void talk.start();
  };

  const orbState: OrbState = talk.state !== 'idle' ? talk.state : isLoading ? 'thinking' : 'idle';

  const handleNewChat = () => {
    askedRef.current = null;
    talk.stopSpeaking();
    // Create a new session — saves current conversation to session map
    createSession();
    setCurrentAgent(null);
    setAgentId(null);
    setSearchParams({});
    // Reset channel mode
    setIsChannelMode(false);
    setActiveConv(null);
    setChannelInfo(null);
    setChannelMessages([]);
    // Reset backend agent context so the new session uses the current provider/model.
    // Without this, the first message in a new chat may use stale agent config
    // because the UI shows the correct provider/model but the backend agent
    // hasn't been re-initialized with it.
    ignoreError(chatApi.resetContext(provider, model), 'chatpage:resetContext');
    // Auto-focus chat input so user can start typing immediately
    chatInputRef.current?.focus();
  };

  const handleLoadConversation = async (id: string) => {
    askedRef.current = null;
    talk.stopSpeaking();
    try {
      const {
        conversation: conv,
        messages: unified,
        channelInfo: chInfo,
      } = await chatApi.getUnifiedHistory(id);

      if (conv.source === 'channel') {
        // Channel mode: show unified history in separate state, not useChatStore
        setActiveConv({ ...conv, id, source: 'channel' } as Conversation);
        setChannelInfo(chInfo ?? null);
        setIsChannelMode(true);
        setChannelMessages(
          unified
            .filter((m) => m.role === 'user' || m.role === 'assistant')
            .map((m) => ({
              id: m.id,
              role: m.role as 'user' | 'assistant',
              content: m.content,
              timestamp: m.createdAt,
              direction: m.direction,
              senderName: m.senderName,
            }))
        );
        // Also set the session so the sidebar highlights correctly
        loadConversation(id, []);
        // v7.2: Restore provider/model from conversation metadata
        if (conv.provider) {
          setProvider(conv.provider);
          if (conv.model) {
            setModel(conv.model);
          }
        }
        setSearchParams({});
      } else {
        // Web mode: load into useChatStore as usual
        setIsChannelMode(false);
        setActiveConv(null);
        setChannelInfo(null);
        setChannelMessages([]);
        const msgs = unified
          .filter((m) => m.role === 'user' || m.role === 'assistant')
          .map((m) => ({
            id: m.id,
            role: m.role as 'user' | 'assistant',
            content: m.content,
            timestamp: m.createdAt,
            toolCalls: (m.toolCalls ?? undefined) as
              Array<{ id: string; name: string; arguments: Record<string, unknown> }> | undefined,
            provider: m.provider ?? undefined,
            model: m.model ?? undefined,
            isError: m.isError,
            attachments: m.attachments ?? undefined,
          }));
        if (msgs.length > 0) {
          loadConversation(id, msgs);
        } else {
          // DB has no messages (early persist only) — try in-memory session
          switchSession(id);
        }
        // v7.2: Restore provider/model from conversation metadata
        if (conv.provider) {
          setProvider(conv.provider);
          if (conv.model) {
            setModel(conv.model);
          }
        }
        setSearchParams({});
      }
      setTimeout(() => messagesEndRef.current?.scrollIntoView({ behavior: 'instant' }), 50);
    } catch {
      // Fallback — just set the session ID so next message continues correctly
      setIsChannelMode(false);
      setActiveConv(null);
      loadConversation(id, []);
    }
  };

  const handleSendChannelMessage = useCallback(
    async (text: string) => {
      if (!activeConv) return;
      // Optimistically append the user message
      const optimisticId = `optimistic:${Date.now()}`;
      setChannelMessages((prev) => [
        ...prev,
        {
          id: optimisticId,
          role: 'user',
          content: text,
          timestamp: new Date().toISOString(),
          direction: 'inbound' as const,
        },
      ]);
      try {
        await chatApi.sendChannelMessage(activeConv.id, text);
      } catch {
        // Remove optimistic message on failure
        setChannelMessages((prev) => prev.filter((m) => m.id !== optimisticId));
      }
    },
    [activeConv]
  );

  const handleCompactContext = async () => {
    const res = await compactSession();
    if (!res.compacted) {
      // Map server reasons to human-friendly messages so the modal can show
      // why the compaction did nothing instead of a generic "Failed".
      const reasonText: Record<string, string> = {
        too_few_messages: 'Need a few more messages before compacting is worthwhile.',
        no_api_key:
          'This provider has no API key configured. Add one in Settings to enable compacting.',
        summary_failed:
          'The summarization model returned an error. Try again in a moment, or pick a different model.',
        no_agent: 'No active chat session yet — send a message first.',
        concurrent_modification:
          'A reply came in while compacting. Try again now that the message has finished.',
        exception: 'Something went wrong while compacting. Check the server logs.',
      };
      const message = res.reason
        ? (reasonText[res.reason] ?? `Could not compact: ${res.reason}`)
        : 'Could not compact this conversation.';
      throw new Error(message);
    }
  };

  const handleAcceptAutoCompact = async () => {
    try {
      await compactSession();
    } catch {
      /* swallow — the bar reflects whatever the server returned */
    }
  };

  const contextWindow = models.find(
    (m) => m.id === model && m.provider === provider
  )?.contextWindow;

  // Extract agent display name (remove emoji if present)
  const agentDisplayName =
    currentAgent?.name?.match(/^(\p{Emoji})\s*(.+)$/u)?.[2] ?? currentAgent?.name;

  return (
    <div className="relative flex h-full overflow-hidden">
      {listOpen && (
        <aside
          aria-label="Past chats"
          className="absolute inset-y-0 left-0 z-30 w-72 border-r border-border bg-bg-secondary shadow-2xl lg:static lg:shadow-none"
        >
          <ChatList
            activeId={searchParams.get('conversationId') || sessionId}
            onChosen={() => {
              if (!window.matchMedia('(min-width: 1024px)').matches) setListOpen(false);
            }}
          />
        </aside>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center gap-1 px-3 py-2">
          <button
            type="button"
            onClick={toggleList}
            aria-expanded={listOpen}
            className="flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-sm text-text-secondary transition-colors hover:bg-bg-tertiary hover:text-text-primary"
          >
            <History className="size-4" />
            Chats
          </button>

          {isChannelMode ? (
            <h1 className="flex min-w-0 items-center gap-2 px-2 text-sm font-semibold">
              {activeConv?.channelPlatform === 'telegram' ? (
                <Telegram className="size-4 shrink-0" />
              ) : activeConv?.channelPlatform === 'whatsapp' ? (
                <WhatsApp className="size-4 shrink-0" />
              ) : (
                <MessageSquare className="size-4 shrink-0" />
              )}
              <span className="truncate">
                {activeConv?.title ?? activeConv?.channelSenderName ?? 'Channel chat'}
              </span>
              <span className="shrink-0 font-normal text-text-muted">
                Messages go to {activeConv?.channelPlatform ?? 'the channel'}
              </span>
            </h1>
          ) : (
            <>
              <h1 className="sr-only">LEO</h1>
              {agentDisplayName && (
                <span className="flex min-w-0 items-center gap-1.5 px-2 text-sm font-semibold">
                  <Bot className="size-4 shrink-0" />
                  <span className="truncate">{agentDisplayName}</span>
                </span>
              )}
              <ModelMenu
                provider={provider}
                model={model}
                providerNames={providerNames}
                modelsByProvider={modelsByProvider}
                isLoading={isLoadingModels}
                onProvider={handleProviderChange}
                onModel={setModel}
              />
            </>
          )}

          <div className="ml-auto flex items-center gap-1">
            <button
              type="button"
              onClick={handleNewChat}
              className="flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sm font-medium whitespace-nowrap transition-colors hover:bg-bg-tertiary"
            >
              <Plus className="size-4" />
              New chat
            </button>
            <button
              type="button"
              onClick={() => setPanelOpen(!panelOpen)}
              aria-expanded={panelOpen}
              aria-label={needs.length > 0 ? `Status, ${needs.length} waiting for you` : 'Status'}
              title="What LEO is doing, needs and can use"
              className="relative rounded-lg p-2 text-text-secondary transition-colors hover:bg-bg-tertiary hover:text-text-primary"
            >
              <PanelRight className="size-4" />
              {needs.length > 0 && !panelOpen && (
                <span aria-hidden className="absolute top-1 right-1 size-2 rounded-full bg-heart" />
              )}
            </button>
          </div>
        </header>

        {/* Open chats, when there is more than one */}
        {sessionTabs.length > 0 && (
          <div className="flex items-center gap-1 overflow-x-auto border-b border-border px-3 pb-1.5">
            {sessionTabs.map((tab) => (
              <span
                key={tab.id}
                className={`flex shrink-0 items-center rounded-lg text-xs transition-colors ${
                  tab.id === activeSessionId
                    ? 'bg-bg-tertiary font-medium text-text-primary'
                    : 'text-text-secondary hover:bg-bg-tertiary/60'
                }`}
              >
                <button
                  type="button"
                  onClick={() => {
                    askedRef.current = null;
                    switchSession(tab.id);
                  }}
                  className="max-w-40 truncate py-1.5 pl-3"
                >
                  {tab.title}
                </button>
                <button
                  type="button"
                  aria-label={`Close ${tab.title}`}
                  onClick={() => closeSession(tab.id)}
                  className="px-2 py-1.5 text-text-muted hover:text-error"
                >
                  ×
                </button>
              </span>
            ))}
          </div>
        )}

        {!isChannelMode && sessionInfo && (
          <ContextBar
            sessionInfo={sessionInfo}
            defaultMaxTokens={contextWindow}
            isCompacting={isCompacting}
            onNewSession={handleNewChat}
            onShowDetail={() => setShowContextDetail(true)}
          />
        )}

        {/* Appears once when the conversation is nearly too long for the model */}
        {!isChannelMode && autoCompactPrompt && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-heart/40 bg-heart/10 px-4 py-2 text-sm">
            <span className="min-w-0 flex-1">
              This chat is {autoCompactPrompt.fillPercent}% full. Shorten the older messages into a
              summary to make room?
            </span>
            <button
              type="button"
              onClick={handleAcceptAutoCompact}
              disabled={isCompacting}
              className="rounded-lg bg-heart px-3 py-1 font-medium text-[#2a1c00] disabled:opacity-50"
            >
              {isCompacting ? 'Shortening…' : 'Shorten'}
            </button>
            <button
              type="button"
              onClick={dismissAutoCompactPrompt}
              className="px-1 py-1 text-text-secondary hover:text-text-primary"
            >
              Not now
            </button>
            <button
              type="button"
              onClick={disableAutoCompactPrompt}
              title="You can still shorten a chat from the context bar."
              className="px-1 py-1 text-text-muted hover:text-text-primary"
            >
              Don't ask again
            </button>
          </div>
        )}

        {!isChannelMode && showContextDetail && (
          <ContextDetailModal
            sessionInfo={
              sessionInfo ?? {
                sessionId: '',
                messageCount: 0,
                estimatedTokens: 0,
                maxContextTokens: contextWindow ?? 128_000,
                contextFillPercent: 0,
              }
            }
            provider={provider}
            model={model}
            onClose={() => setShowContextDetail(false)}
            onCompact={handleCompactContext}
            onClear={handleNewChat}
            lastCompactionSummary={lastCompactionSummary}
            onDismissSummary={clearLastCompactionSummary}
          />
        )}

        {isChannelMode ? (
          <ChannelMessageList messages={channelMessages} ref={messagesEndRef} />
        ) : (
          <div className="flex-1 overflow-y-auto px-4 md:px-6">
            <div className="mx-auto flex min-h-full max-w-3xl flex-col py-4">
              {messages.length === 0 ? (
                <ChatStarterPrompts
                  show
                  hero={
                    <LeoOrb
                      state={orbState}
                      label={talk.state === 'listening' ? 'Send what I said' : 'Talk to LEO'}
                      disabled={talk.state === 'thinking' || isLoading}
                      onPress={pressToTalk}
                      onRelease={() => undefined}
                      onKeyDown={(e) => {
                        if ((e.key === 'Enter' || e.key === ' ') && !e.repeat) {
                          e.preventDefault();
                          pressToTalk();
                        }
                      }}
                      onKeyUp={() => undefined}
                    />
                  }
                  onSend={(prompt) => void handleSend(prompt)}
                  onDraftQuestions={(text) => chatInputRef.current?.setValue(text)}
                  isLoadingModels={isLoadingModels}
                  configuredProviders={configuredProviders}
                />
              ) : (
                <>
                  <MessageList
                    messages={messages}
                    onRetry={retryLastMessage}
                    canRetry={!!lastFailedMessage && !isLoading}
                    workspaceId={workspaceId || sessionId}
                    onSuggestionSelect={(_title, detail) => {
                      clearSuggestions();
                      chatInputRef.current?.setValue(detail);
                    }}
                  />

                  {!timelineMode && (
                    <StreamingResponseArea
                      isLoading={isLoading}
                      streamingContent={streamingContent}
                      thinkingContent={thinkingContent}
                      isThinking={isThinking}
                      progressEvents={progressEvents}
                    />
                  )}

                  {/* Every step as it happens */}
                  {timelineMode && isLoading && (
                    <div className="mt-4 rounded-xl border border-border bg-bg-secondary p-4">
                      <ChatTimeline
                        events={progressEvents}
                        isLoading={isLoading}
                        streamingContent={streamingContent}
                        isThinking={isThinking}
                        thinkingContent={thinkingContent}
                      />
                    </div>
                  )}

                  {!isLoading && extractedMemories.length > 0 && (
                    <MemoryCards
                      memories={extractedMemories}
                      onAccept={acceptMemory}
                      onReject={rejectMemory}
                    />
                  )}

                  {!isLoading && suggestions.length > 0 && (
                    <SuggestionChips
                      suggestions={suggestions}
                      onSelect={(s) => {
                        clearSuggestions();
                        chatInputRef.current?.setValue(s.detail);
                      }}
                    />
                  )}

                  <div ref={messagesEndRef} />
                </>
              )}
            </div>
          </div>
        )}

        {/* Ask bar */}
        <div className="mx-auto w-full max-w-[calc(48rem+3rem)] space-y-2 px-4 pb-4 md:px-6">
          {!isChannelMode && error && (
            <p
              role="alert"
              className="rounded-xl border border-error/30 bg-error/10 px-4 py-2 text-sm text-error"
            >
              {error}
            </p>
          )}
          {pendingApproval && (
            <Suspense fallback={null}>
              <ExecutionApprovalDialog approval={pendingApproval} onResolve={resolveApproval} />
            </Suspense>
          )}
          {!isChannelMode && (
            <>
              {(notice || talk.error) && (
                <p
                  role="status"
                  className="flex items-start gap-3 rounded-xl border border-border bg-bg-secondary px-4 py-2 text-sm"
                >
                  <span className="flex-1">
                    {talk.error ?? notice?.text}
                    {!talk.error && notice?.link && (
                      <>
                        {' '}
                        <a
                          href={notice.link}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={() => setNotice(null)}
                          className="font-semibold text-primary underline"
                        >
                          Open {new URL(notice.link).hostname}
                        </a>
                      </>
                    )}
                  </span>
                  <button
                    type="button"
                    aria-label="Dismiss"
                    onClick={() => {
                      talk.clearError();
                      setNotice(null);
                    }}
                    className="text-text-muted hover:text-text-primary"
                  >
                    <X className="size-4" />
                  </button>
                </p>
              )}

              {talk.state !== 'idle' && (
                <div role="status" className="flex items-center gap-3 px-1 text-sm">
                  <span aria-hidden className="size-2 animate-pulse rounded-full bg-heart" />
                  {talk.state === 'listening' && 'Listening. I send it when you stop talking.'}
                  {talk.state === 'thinking' && 'Writing down what you said…'}
                  {talk.state === 'speaking' && 'Speaking'}
                  {talk.state === 'listening' && (
                    <button type="button" onClick={talk.cancel} className="text-primary underline">
                      Cancel
                    </button>
                  )}
                  {talk.state === 'speaking' && (
                    <button
                      type="button"
                      onClick={talk.stopSpeaking}
                      className="text-primary underline"
                    >
                      Stop
                    </button>
                  )}
                </div>
              )}

              {/* Kept mounted: the thinking mode is applied from here */}
              <div
                hidden={!showOptions}
                className="space-y-3 rounded-2xl border border-border bg-bg-secondary p-4"
              >
                <TalkMenu talk={talk} />
                <div className="flex flex-wrap items-center gap-3 border-t border-border pt-3">
                  <WorkspaceSelector
                    selectedWorkspaceId={workspaceId}
                    onWorkspaceChange={setWorkspaceId}
                  />
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={timelineMode}
                      onChange={(e) => setTimelineMode(e.target.checked)}
                    />
                    Show every step while LEO works
                  </label>
                </div>
                <ExecutionSecurityPanel />
                <ToolCallLimitPanel />
                <ThinkingToggle />
              </div>
            </>
          )}

          <ChatInput
            ref={chatInputRef}
            onSend={
              isChannelMode
                ? handleSendChannelMessage
                : (text, tools, images) => void handleSend(text, tools, images)
            }
            onStop={cancelRequest}
            isLoading={isLoading}
            placeholder={
              isChannelMode
                ? `Message ${activeConv?.channelPlatform ?? 'channel'}…`
                : isMobile
                  ? 'Ask LEO'
                  : 'Ask LEO, or say “open YouTube”'
            }
            voiceControl={
              isChannelMode ? undefined : (
                <>
                  <button
                    type="button"
                    onClick={() => setShowOptions(!showOptions)}
                    aria-expanded={showOptions}
                    aria-label="Voice and chat options"
                    title="Voice and chat options"
                    className={`rounded-lg p-2.5 transition-colors hover:bg-bg-tertiary ${
                      showOptions ? 'text-primary' : 'text-text-muted hover:text-text-primary'
                    }`}
                  >
                    <SlidersHorizontal className="size-5" />
                  </button>
                  <button
                    type="button"
                    onClick={pressToTalk}
                    disabled={isLoading || talk.state === 'thinking'}
                    aria-label={talk.state === 'listening' ? 'Send what I said' : 'Talk to LEO'}
                    title={talk.state === 'listening' ? 'Send what I said' : 'Talk to LEO'}
                    className={`rounded-lg p-2.5 transition-colors disabled:opacity-40 ${
                      talk.state === 'listening'
                        ? 'bg-heart text-[#2a1c00]'
                        : 'text-text-muted hover:bg-bg-tertiary hover:text-text-primary'
                    }`}
                  >
                    <Mic className="size-5" />
                  </button>
                </>
              )
            }
          />
        </div>
      </div>

      {panelOpen && !isChannelMode && (
        <LeoPanel needs={needs} onClose={() => setPanelOpen(false)} />
      )}
    </div>
  );
}
