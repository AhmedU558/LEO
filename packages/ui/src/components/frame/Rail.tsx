import { Link, useLocation } from 'react-router';
import { PLACES, placeFor } from '../../constants/nav-items';
import { useAuth } from '../../hooks/useAuth';
import type { ConnectionStatus } from '../../hooks/useWebSocket';
import { LogOut, Search } from '../icons';

const CONNECTION: Record<ConnectionStatus, { dot: string; label: string }> = {
  connected: { dot: 'bg-success', label: 'Connected' },
  connecting: { dot: 'bg-warning animate-pulse', label: 'Connecting' },
  disconnected: { dot: 'bg-error', label: 'Offline' },
  error: { dot: 'bg-error', label: 'Offline' },
};

const BUTTON =
  'relative flex min-w-13 flex-col items-center gap-1 rounded-xl px-1 py-1.5 text-[11px] font-medium transition-colors md:w-full md:py-2.5 md:text-xs';
const QUIET = 'text-text-secondary hover:bg-bg-tertiary hover:text-text-primary';

interface RailProps {
  /** How many things are waiting for the user; shown in gold on LEO. */
  needs: number;
  status: ConnectionStatus;
  onFind: () => void;
}

/** LEO's five places and Find: a column on the left, or a bar at the bottom of a phone. */
export function Rail({ needs, status, onFind }: RailProps) {
  const here = placeFor(useLocation().pathname);
  const { passwordConfigured, logout } = useAuth();
  const connection = CONNECTION[status];

  return (
    <nav
      aria-label="Places"
      data-testid="rail"
      className="order-last flex shrink-0 justify-around gap-1 px-2 pt-1.5 pb-[max(0.375rem,env(safe-area-inset-bottom))] md:order-first md:w-21 md:flex-col md:justify-start md:py-3"
    >
      {PLACES.map((place) => {
        const active = place.id === here.id;
        return (
          <Link
            key={place.id}
            to={place.to}
            aria-current={active ? 'page' : undefined}
            className={`${BUTTON} ${active ? 'bg-bg-tertiary text-text-primary' : QUIET}`}
          >
            {place.id === 'leo' ? (
              <img src="/logo.svg" alt="" className="size-6 rounded-md md:size-7" />
            ) : (
              <place.icon className="size-5 md:size-6" />
            )}
            {place.label}
            {place.id === 'leo' && needs > 0 && (
              <span className="absolute top-0.5 right-1 grid h-4.5 min-w-4.5 place-items-center rounded-full bg-heart px-1 text-[10px] font-bold text-[#2a1c00] md:right-2">
                {needs > 99 ? '99+' : needs}
                <span className="sr-only"> waiting for you</span>
              </span>
            )}
          </Link>
        );
      })}
      <button type="button" onClick={onFind} title="Find (Ctrl K)" className={`${BUTTON} ${QUIET}`}>
        <Search className="size-5 md:size-6" />
        Find
      </button>

      <div className="mt-auto hidden flex-col items-center gap-3 md:flex">
        {passwordConfigured && (
          <button
            type="button"
            onClick={() => void logout()}
            title="Log out"
            aria-label="Log out"
            className="rounded-lg p-2 text-text-muted transition-colors hover:bg-error/10 hover:text-error"
          >
            <LogOut className="size-4" />
          </button>
        )}
        <span className="flex items-center gap-1.5 text-[11px] text-text-muted" role="status">
          <span aria-hidden className={`size-1.5 rounded-full ${connection.dot}`} />
          {connection.label}
        </span>
      </div>
    </nav>
  );
}
