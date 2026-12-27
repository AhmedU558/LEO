import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { Outlet, useLocation } from 'react-router';
import { placeFor } from '../constants/nav-items';
import { CHAT_PATH } from '../constants/routes';
import { useIsMobile } from '../hooks/useMediaQuery';
import { useNeedsYou } from '../hooks/useNeedsYou';
import { useGateway } from '../hooks/useWebSocket';
import { PlaceNav } from './frame/PlaceNav';
import { Rail } from './frame/Rail';
import { RealtimeBridge, type BadgeCounts } from './RealtimeBridge';
import { SecurityBanner } from './SecurityBanner';

const StatsPanel = lazy(() => import('./StatsPanel').then((m) => ({ default: m.StatsPanel })));
const DebugDrawer = lazy(() => import('./DebugDrawer').then((m) => ({ default: m.DebugDrawer })));
const MiniChat = lazy(() => import('./MiniChat').then((m) => ({ default: m.MiniChat })));
const MiniTerminal = lazy(() =>
  import('./MiniTerminal').then((m) => ({ default: m.MiniTerminal }))
);
const GlobalSearchOverlay = lazy(() =>
  import('./GlobalSearchOverlay').then((m) => ({ default: m.GlobalSearchOverlay }))
);

/** LEO's frame: five places, the pages of the open place, and the page itself. */
export function Layout() {
  const { status } = useGateway();
  const isMobile = useIsMobile();
  const needs = useNeedsYou();
  const { pathname } = useLocation();
  const [isFinding, setIsFinding] = useState(false);
  const [isStatsCollapsed, setIsStatsCollapsed] = useState(true);
  const [badges, setBadges] = useState<BadgeCounts>({ inbox: 0, tasks: 0 });
  const updateBadges = useCallback(
    (updater: (prev: BadgeCounts) => BadgeCounts) => setBadges(updater),
    []
  );

  const place = placeFor(pathname);
  // The conversation has its own list of chats and its own status panel.
  const inConversation = pathname === CHAT_PATH;

  // Opening a page clears its unread count.
  useEffect(() => {
    const seen = pathname.startsWith('/history')
      ? 'inbox'
      : pathname.startsWith('/tasks')
        ? 'tasks'
        : null;
    if (seen) setBadges((prev) => (prev[seen] === 0 ? prev : { ...prev, [seen]: 0 }));
  }, [pathname]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
        e.preventDefault();
        setIsFinding(true);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  return (
    <>
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-[100] focus:rounded-md focus:bg-bg-secondary focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-text-primary focus:shadow-lg"
      >
        Skip to content
      </a>

      <div className="sky flex h-dvh flex-col md:flex-row">
        <Rail needs={needs.length} status={status} onFind={() => setIsFinding(true)} />

        {!inConversation && (
          <PlaceNav place={place} badges={{ '/history': badges.inbox, '/tasks': badges.tasks }} />
        )}

        <div className="flex min-h-0 min-w-0 flex-1 flex-col md:pt-2 md:pr-2">
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden border-border bg-bg-primary shadow-card md:rounded-2xl md:border">
            <SecurityBanner />
            <main
              id="main-content"
              className="flex min-h-0 flex-1 flex-col overflow-y-auto"
              tabIndex={-1}
            >
              <Outlet context={needs} />
            </main>
          </div>
          {!isMobile && (
            <Suspense fallback={<div className="h-7" />}>
              <DebugDrawer />
            </Suspense>
          )}
        </div>

        {!isMobile && !inConversation && (
          <Suspense fallback={null}>
            <StatsPanel
              isCollapsed={isStatsCollapsed}
              onToggle={() => setIsStatsCollapsed(!isStatsCollapsed)}
            />
          </Suspense>
        )}

        <RealtimeBridge onBadgeUpdate={updateBadges} />

        {!isMobile && (
          <Suspense fallback={null}>
            <MiniChat />
            <MiniTerminal />
          </Suspense>
        )}
        {isFinding && (
          <Suspense fallback={null}>
            <GlobalSearchOverlay onClose={() => setIsFinding(false)} />
          </Suspense>
        )}
      </div>
    </>
  );
}
