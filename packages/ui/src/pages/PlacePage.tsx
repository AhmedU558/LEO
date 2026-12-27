import { Link, useOutletContext } from 'react-router';
import { CanUse, DoingNow, NeedsYou, useLeoStatus } from '../components/frame/LeoStatus';
import { LogOut } from '../components/icons';
import { NAV_DESCRIPTIONS } from '../constants/nav-descriptions';
import { PLACES, type Place } from '../constants/nav-items';
import { useAuth } from '../hooks/useAuth';
import type { NeedItem } from '../hooks/useNeedsYou';

const INTRO: Partial<Record<Place['id'], string>> = {
  work: 'Helpers, automations and everything LEO makes for you.',
  connect: 'What LEO can use: models, this PC, Chrome, apps and messages.',
  settings: 'You, safety, and how LEO runs.',
};

/** What is happening in this place right now. */
function PlaceStatus({ id }: { id: 'work' | 'connect' }) {
  const data = useLeoStatus();
  const needs = useOutletContext<NeedItem[] | null>() ?? [];
  return (
    <div
      className={`grid gap-x-10 gap-y-6 rounded-2xl bg-bg-secondary p-5 ${id === 'work' ? 'sm:grid-cols-2' : ''}`}
    >
      {id === 'work' ? (
        <>
          <DoingNow data={data} />
          <NeedsYou needs={needs} />
        </>
      ) : (
        <CanUse data={data} wide />
      )}
    </div>
  );
}

/** The front page of a place: every page in it, with what each is for. */
export function PlacePage({ id }: { id: Place['id'] }) {
  const { passwordConfigured, logout } = useAuth();
  const place = PLACES.find((p) => p.id === id)!;

  return (
    <div className="mx-auto w-full max-w-4xl space-y-8 px-5 py-8 md:px-8">
      <header>
        <h1 className="text-3xl font-bold">{place.label}</h1>
        <p className="mt-1 text-text-secondary">{INTRO[id]}</p>
      </header>

      {(id === 'work' || id === 'connect') && <PlaceStatus id={id} />}

      {place.groups.map((group) => (
        <section key={group.label} aria-label={group.label}>
          <h2 className="mb-2 text-base font-semibold">{group.label}</h2>
          <ul className="grid gap-x-6 sm:grid-cols-2">
            {group.items.map(({ to, icon: Icon, label }) => (
              <li key={to}>
                <Link
                  to={to}
                  className="-mx-3 flex items-start gap-3 rounded-xl px-3 py-2.5 transition-colors hover:bg-bg-tertiary"
                >
                  <Icon className="mt-0.5 size-5 shrink-0 text-primary" />
                  <span>
                    <span className="block text-sm font-medium">{label}</span>
                    <span className="block text-sm text-text-muted">{NAV_DESCRIPTIONS[to]}</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ))}

      {id === 'settings' && passwordConfigured && (
        <button
          type="button"
          onClick={() => void logout()}
          className="flex items-center gap-2 rounded-lg border border-border px-4 py-2 text-sm font-medium hover:border-error hover:text-error"
        >
          <LogOut className="size-4" />
          Log out
        </button>
      )}
    </div>
  );
}
