import { useState, type MouseEvent } from 'react';
import { NavLink, useNavigate } from 'react-router';
import type { Conversation } from '../../api/types';
import { CHAT_PATH } from '../../constants/routes';
import { getConvTitle, useSidebarRecents, type SourceFilter } from '../../hooks/useSidebarRecents';
import { useDialog } from '../ConfirmDialog';
import { Edit2, MessageSquare, Telegram, Trash2, WhatsApp } from '../icons';
import { useToast } from '../ToastProvider';

const SOURCES: Array<{ id: SourceFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'web', label: 'Here' },
  { id: 'whatsapp', label: 'WhatsApp' },
  { id: 'telegram', label: 'Telegram' },
];

function SourceIcon({ conv }: { conv: Conversation }) {
  if (conv.source !== 'channel') return null;
  const Icon =
    conv.channelPlatform === 'telegram'
      ? Telegram
      : conv.channelPlatform === 'whatsapp'
        ? WhatsApp
        : MessageSquare;
  return <Icon className="size-3.5 shrink-0 opacity-70" />;
}

interface ChatListProps {
  activeId: string | null;
  /** Called after a chat is opened, so a small screen can close the list. */
  onChosen: () => void;
}

/** Past chats beside the conversation: search, open, rename, delete. */
export function ChatList({ activeId, onChosen }: ChatListProps) {
  const recents = useSidebarRecents();
  const navigate = useNavigate();
  const toast = useToast();
  const dialog = useDialog();
  const [cancelled, setCancelled] = useState(false);

  const older = recents.total - recents.conversations.length;
  const sources = SOURCES.filter(
    ({ id }) => id === 'all' || id === 'web' || recents.availablePlatforms.has(id)
  );

  const rename = async (id: string) => {
    if (cancelled) return setCancelled(false);
    try {
      await recents.commitEdit(id);
    } catch {
      toast.error('The chat could not be renamed.');
    }
  };

  const remove = async (conv: Conversation, e: MouseEvent) => {
    e.stopPropagation();
    const ok = await dialog.confirm({
      title: 'Delete chat',
      message: `Delete “${getConvTitle(conv)}”? This cannot be undone.`,
      confirmText: 'Delete',
      variant: 'danger',
    });
    if (!ok) return;
    try {
      await recents.handleDelete(conv.id);
      if (activeId === conv.id) navigate(CHAT_PATH);
    } catch {
      toast.error('The chat could not be deleted.');
    }
  };

  return (
    <div data-testid="chat-list" className="flex h-full flex-col gap-2 overflow-y-auto p-3">
      <input
        type="search"
        value={recents.search}
        onChange={(e) => recents.setSearch(e.target.value)}
        placeholder="Search chats"
        aria-label="Search chats"
        className="w-full rounded-lg border border-border bg-bg-primary px-3 py-1.5 text-sm placeholder:text-text-muted"
      />
      {sources.length > 2 && (
        <div className="flex gap-1">
          {sources.map(({ id, label }) => (
            <button
              key={id}
              type="button"
              aria-pressed={recents.sourceFilter === id}
              onClick={() => recents.setSourceFilter(id)}
              className={`rounded-md px-2 py-1 text-xs transition-colors ${
                recents.sourceFilter === id
                  ? 'bg-bg-tertiary font-medium text-text-primary'
                  : 'text-text-muted hover:text-text-primary'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      )}

      {recents.conversations.length === 0 && (
        <p className="px-1 py-2 text-sm text-text-muted">
          {recents.isLoading
            ? 'Loading…'
            : recents.search
              ? 'No chat matches that.'
              : 'Your chats will be listed here.'}
        </p>
      )}

      {recents.groups.map((group) => (
        <section key={group.label}>
          <h2 className="px-2 py-1 text-xs font-semibold text-text-muted">{group.label}</h2>
          {group.items.map((conv) => {
            const title = getConvTitle(conv);
            if (recents.editingId === conv.id) {
              return (
                <input
                  key={conv.id}
                  autoFocus
                  aria-label="Chat name"
                  value={recents.editTitle}
                  onChange={(e) => recents.setEditTitle(e.target.value)}
                  onBlur={() => void rename(conv.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') e.currentTarget.blur();
                    if (e.key === 'Escape') {
                      setCancelled(true);
                      recents.cancelEdit();
                    }
                  }}
                  className="w-full rounded-lg border border-primary bg-bg-primary px-2 py-1.5 text-sm"
                />
              );
            }
            return (
              <div
                key={conv.id}
                className={`group flex items-center rounded-lg pr-1 transition-colors ${
                  activeId === conv.id ? 'bg-bg-tertiary' : 'hover:bg-bg-tertiary/60'
                }`}
              >
                <button
                  type="button"
                  title={title}
                  aria-current={activeId === conv.id ? 'true' : undefined}
                  onClick={() => {
                    navigate(`${CHAT_PATH}?conversationId=${conv.id}`);
                    onChosen();
                  }}
                  className="flex min-w-0 flex-1 items-center gap-2 px-2 py-1.5 text-left text-sm"
                >
                  <SourceIcon conv={conv} />
                  <span className="truncate">{title}</span>
                </button>
                <span className="flex shrink-0 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100">
                  <button
                    type="button"
                    aria-label={`Rename ${title}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      setCancelled(false);
                      recents.startEdit(conv);
                    }}
                    className="rounded p-1 text-text-muted hover:text-text-primary"
                  >
                    <Edit2 className="size-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label={`Delete ${title}`}
                    onClick={(e) => void remove(conv, e)}
                    className="rounded p-1 text-text-muted hover:text-error"
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                </span>
              </div>
            );
          })}
        </section>
      ))}

      <NavLink
        to="/history"
        className="mt-auto px-2 py-1.5 text-xs text-text-muted transition-colors hover:text-text-primary"
      >
        {older > 0 ? `All past chats (${older} older)` : 'All past chats'}
      </NavLink>
    </div>
  );
}
