import { NavLink } from 'react-router';
import type { Place } from '../../constants/nav-items';

interface PlaceNavProps {
  place: Place;
  /** Unread counts by page address. */
  badges: Record<string, number>;
}

/** The pages of one place: a short column, or a row that scrolls sideways on a phone. */
export function PlaceNav({ place, badges }: PlaceNavProps) {
  return (
    <nav
      aria-label={`${place.label} pages`}
      data-testid="place-nav"
      className="flex shrink-0 gap-1 overflow-x-auto px-2 py-2 md:w-56 md:flex-col md:gap-4 md:overflow-x-visible md:overflow-y-auto md:py-4 md:pr-3 md:pl-1"
    >
      {place.groups.map((group) => (
        <div key={group.label} className="flex gap-1 md:flex-col md:gap-0.5">
          {group.label && (
            <h2 className="hidden px-3 pb-1 text-xs font-semibold text-text-muted md:block">
              {group.label}
            </h2>
          )}
          {group.items.map(({ to, icon: Icon, label }) => (
            <NavLink
              key={to}
              to={to}
              end={to === '/'}
              className={({ isActive }) =>
                `flex items-center gap-2.5 rounded-lg px-3 py-1.5 text-sm whitespace-nowrap transition-colors ${
                  isActive
                    ? 'bg-bg-tertiary font-medium text-text-primary'
                    : 'text-text-secondary hover:bg-bg-tertiary/60 hover:text-text-primary'
                }`
              }
            >
              <Icon className="size-4 shrink-0" />
              <span className="truncate">{label}</span>
              {(badges[to] ?? 0) > 0 && (
                <span className="ml-auto grid h-4.5 min-w-4.5 place-items-center rounded-full bg-primary px-1 text-[10px] font-bold text-on-primary">
                  {badges[to]! > 99 ? '99+' : badges[to]}
                </span>
              )}
            </NavLink>
          ))}
        </div>
      ))}
    </nav>
  );
}
