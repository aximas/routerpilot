import { useCallback, useEffect, useState } from 'react';

/** Pages of the panel. Add a path here and a case in App to create a new page. */
export const ROUTES = ['/devices', '/history', '/monitoring', '/wifi', '/router'] as const;
export type RoutePath = (typeof ROUTES)[number];

const DEFAULT_ROUTE: RoutePath = '/devices';

function parse(pathname: string): RoutePath {
  const clean = pathname.replace(/\/+$/, '') || '/';
  return (ROUTES as readonly string[]).includes(clean) ? (clean as RoutePath) : DEFAULT_ROUTE;
}

/** Tiny History API router: no dependency, the server already falls back to index.html for unknown paths. */
export function useRoute(): [RoutePath, (to: RoutePath) => void] {
  const [route, setRoute] = useState<RoutePath>(() => parse(window.location.pathname));

  useEffect(() => {
    // Normalise "/" and unknown paths so the address bar always shows the real page.
    if (parse(window.location.pathname) !== window.location.pathname.replace(/\/+$/, '')) {
      window.history.replaceState(null, '', route);
    }
    const onPop = () => setRoute(parse(window.location.pathname));
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [route]);

  const navigate = useCallback((to: RoutePath) => {
    if (to !== parse(window.location.pathname)) window.history.pushState(null, '', to);
    setRoute(to);
    window.scrollTo(0, 0);
  }, []);

  return [route, navigate];
}
