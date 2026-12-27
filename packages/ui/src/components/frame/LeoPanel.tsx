import type { NeedItem } from '../../hooks/useNeedsYou';
import { X } from '../icons';
import { CanUse, DoingNow, NeedsYou, useLeoStatus } from './LeoStatus';

interface LeoPanelProps {
  needs: NeedItem[];
  onClose: () => void;
}

/** What LEO is doing, what waits for the user, and what LEO can reach right now. */
export function LeoPanel({ needs, onClose }: LeoPanelProps) {
  const data = useLeoStatus();

  return (
    <aside
      aria-label="LEO's status"
      data-testid="leo-panel"
      className="absolute inset-y-0 right-0 z-30 w-72 space-y-6 overflow-y-auto border-l border-border bg-bg-secondary p-5 shadow-2xl xl:static xl:shadow-none"
    >
      <button
        type="button"
        onClick={onClose}
        aria-label="Close status"
        className="absolute top-3.5 right-3 rounded-lg p-1.5 text-text-muted hover:bg-bg-tertiary xl:hidden"
      >
        <X className="size-4" />
      </button>

      <DoingNow data={data} />
      <NeedsYou needs={needs} />
      <CanUse data={data} />
    </aside>
  );
}
