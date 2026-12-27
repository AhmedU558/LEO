import type { ReactNode } from 'react';
import { NAV_DESCRIPTIONS } from '../../constants/nav-descriptions';
import { ALL_NAV_ITEMS } from '../../constants/nav-items';
import { Info } from '../icons';

interface PageHeaderProps {
  /** Address of the page; its name and description come from the menu, so they always agree. */
  page: string;
  /** Something current about the page, such as "5 pending". */
  note?: ReactNode;
  /** The page's "How it works" text, when it has one. */
  guide?: { open: boolean; onToggle: () => void };
  /** Buttons for the page. */
  children?: ReactNode;
}

/** The top of every page: what it is, what is going on, and what you can do. */
export function PageHeader({ page, note, guide, children }: PageHeaderProps) {
  const label = ALL_NAV_ITEMS.find((item) => item.to === page)?.label;
  return (
    <header className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3 px-6 pt-6 pb-4">
      <div className="min-w-0">
        <div className="flex flex-wrap items-baseline gap-x-3">
          <h1 className="text-2xl font-bold text-text-primary">{label}</h1>
          {note && <div className="text-sm text-text-muted">{note}</div>}
        </div>
        <p className="mt-0.5 text-sm text-text-secondary">{NAV_DESCRIPTIONS[page]}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2 *:flex-wrap">
        {guide && (
          <button
            type="button"
            aria-expanded={guide.open}
            onClick={guide.onToggle}
            className="flex items-center gap-1.5 rounded-lg px-2.5 py-2 text-sm text-text-secondary transition-colors hover:bg-bg-tertiary hover:text-text-primary"
          >
            <Info className="size-4" />
            {guide.open ? 'Close guide' : 'How it works'}
          </button>
        )}
        {children}
      </div>
    </header>
  );
}
