import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import type { ModelInfo } from '../types';
import { ChevronDown } from './icons';

interface ModelMenuProps {
  provider: string;
  model: string;
  providerNames: Record<string, string>;
  /** Models of every connected provider; command-line tools may have none. */
  modelsByProvider: Record<string, ModelInfo[]>;
  isLoading: boolean;
  onProvider: (id: string) => void;
  onModel: (id: string) => void;
}

/** Command-line tools (Claude Code, Codex…) that answer in place of a model. */
const isTool = (id: string, name: string) =>
  id.startsWith('bridge-') || id.startsWith('cli-') || name.toLowerCase().startsWith('bridge-');

/** Picks the model LEO answers with. */
export function ModelMenu({
  provider,
  model,
  providerNames,
  modelsByProvider,
  isLoading,
  onProvider,
  onModel,
}: ModelMenuProps) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  const nameOf = (id: string) => providerNames[id] ?? id;
  const entries = Object.entries(modelsByProvider);
  const groups = [
    { label: 'Models', items: entries.filter(([id]) => !isTool(id, nameOf(id))) },
    { label: 'Tools on this PC', items: entries.filter(([id]) => isTool(id, nameOf(id))) },
  ].filter((group) => group.items.length > 0);

  const current = isLoading
    ? 'Loading models…'
    : !provider
      ? 'Choose a model'
      : isTool(provider, nameOf(provider))
        ? nameOf(provider)
        : model;

  return (
    <div className="relative min-w-0">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        disabled={isLoading}
        aria-expanded={open}
        title={provider ? `${nameOf(provider)}: ${model}` : undefined}
        className="flex max-w-full items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sm text-text-secondary transition-colors hover:bg-bg-tertiary hover:text-text-primary disabled:opacity-60"
      >
        <span className="truncate">{current}</span>
        <ChevronDown
          className={`size-4 shrink-0 transition-transform ${open ? 'rotate-180' : ''}`}
        />
      </button>

      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <div className="absolute top-full left-0 z-50 mt-1 max-h-96 w-80 max-w-[85vw] overflow-y-auto rounded-xl border border-border bg-bg-secondary p-1.5 shadow-2xl">
            {groups.length === 0 && (
              <p className="p-3 text-sm text-text-muted">
                No model is connected yet.{' '}
                <Link to="/settings/api-keys" className="font-medium text-primary hover:underline">
                  Connect one
                </Link>
              </p>
            )}
            {groups.map((group) => (
              <section key={group.label}>
                <h3 className="px-2.5 pt-2 pb-1 text-xs font-semibold text-text-muted">
                  {group.label}
                </h3>
                {group.items.map(([id, models]) => (
                  <div key={id}>
                    <button
                      type="button"
                      aria-pressed={provider === id}
                      onClick={() => {
                        onProvider(id);
                        if (models.length === 0) setOpen(false);
                      }}
                      className={`w-full rounded-lg px-2.5 py-1.5 text-left text-sm font-medium transition-colors hover:bg-bg-tertiary ${
                        provider === id ? 'text-primary' : ''
                      }`}
                    >
                      {nameOf(id)}
                    </button>
                    {provider === id &&
                      models.map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          aria-pressed={model === m.id}
                          title={m.description}
                          onClick={() => {
                            onModel(m.id);
                            setOpen(false);
                          }}
                          className={`flex w-full items-baseline justify-between gap-3 rounded-lg py-1.5 pr-2.5 pl-5 text-left text-sm transition-colors ${
                            model === m.id
                              ? 'bg-bg-tertiary text-text-primary'
                              : 'text-text-secondary hover:bg-bg-tertiary/60'
                          }`}
                        >
                          <span className="min-w-0 truncate">{m.name}</span>
                          {m.recommended && (
                            <span className="shrink-0 text-xs text-text-muted">Recommended</span>
                          )}
                        </button>
                      ))}
                  </div>
                ))}
              </section>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
