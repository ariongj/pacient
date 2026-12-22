import { useIsFetching, useQueryClient, type Query } from '@tanstack/react-query';
import { useEffect, useLayoutEffect, useState, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';

/** After this long the page is shown as it is, whatever is still on its way. */
const LIMIT_MS = 1_000;

const neverLoaded = (q: Query) => q.state.status === 'pending';

/**
 * A page asks for its cards one by one, and each answer used to push the cards below it down – also
 * the link somebody was about to click. While a page loads its data for the first time, its header
 * stays visible and the rest is kept transparent (styles.css, .settling); then everything appears
 * at once. Nothing is unmounted, so state, focus and announcements for screen readers are as usual,
 * and later refreshes, filters and tabs are not affected.
 */
export function Settling({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  const client = useQueryClient();
  const [settledPath, setSettledPath] = useState('');
  const settling = settledPath !== pathname;
  const waiting = useIsFetching({ predicate: neverLoaded });

  // Everything the page needs is already here (visited a moment ago): show it without a gap.
  useLayoutEffect(() => {
    const missing = client
      .getQueryCache()
      .findAll({ predicate: neverLoaded })
      .some((q) => (q.options as { enabled?: unknown }).enabled !== false);
    if (!missing) setSettledPath(pathname);
  }, [client, pathname]);

  useEffect(() => {
    if (!settling) return;
    const limit = setTimeout(() => setSettledPath(pathname), LIMIT_MS);
    return () => clearTimeout(limit);
  }, [settling, pathname]);

  useEffect(() => {
    if (!settling || waiting > 0) return;
    // A moment of quiet: an answer may lead to one more question (e.g. a card's details).
    const quiet = setTimeout(() => {
      if (client.isFetching({ predicate: neverLoaded }) === 0) setSettledPath(pathname);
    }, 30);
    return () => clearTimeout(quiet);
  }, [client, settling, waiting, pathname]);

  return <div className={settling ? 'settling' : undefined}>{children}</div>;
}
