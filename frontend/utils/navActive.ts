// utils/navActive.ts
//
// Which menu link is the page being shown. One rule for every menu: the phone/web side menu
// (utils/SidebarNavigationList), the web sidebar (app/(home)/WebSidebar) and the desktop
// console (components/console/ConsoleShell).
//
//   - A link matches its own page and the pages under it (/orders matches /orders/12),
//     not a page whose name merely starts the same (/hotel does not match /hotelRooms).
//   - Query values in the link must match the URL (/farm?tab=crops is not /farm?tab=dairy).
//     A value the URL does not carry at all still matches, but weakly: that is the page's
//     default tab, so the first such link wins only when nothing matches better.
//   - Of several links in one list, only the best match is active (bestMatch).

/** A route without route groups "(tabs)", query, or trailing slash; lower case. */
export function navPath(route: string): string {
    return (
        String(route || '')
            .split('?')[0]
            .replace(/\/\([^)]+\)/g, '')
            .replace(/\/+$/, '')
            .toLowerCase() || '/'
    );
}

/** The current page is the route's page or a page below it. */
export function underPath(currentPath: string, routePath: string): boolean {
    if (routePath === '/') return currentPath === '/';
    return currentPath === routePath || currentPath.startsWith(routePath + '/');
}

type Params = Record<string, string | string[] | undefined>;

/**
 * How well a link's route matches the current page: -1 when it does not, otherwise higher is
 * better (a longer path, an exact page, and matched query values all count; a query value
 * the URL leaves out counts against it).
 */
export function routeScore(route: string, currentPath: string, params: Params): number {
    const routePath = navPath(route);
    const current = navPath(currentPath);
    if (!underPath(current, routePath)) return -1;
    let score = routePath.length * 100 + (current === routePath ? 50 : 0);
    const query = String(route || '').split('?')[1];
    if (query) {
        for (const [key, value] of new URLSearchParams(query).entries()) {
            const have = params[key];
            const got = Array.isArray(have) ? have[0] : have;
            if (got == null || got === '') score -= 5; // the page's default: a weak match
            else if (String(got) !== value) return -1;
            else score += 10;
        }
    }
    return score;
}

/** The one item of a list that is the current page (the first on a tie), or null. */
export function bestMatch<T>(items: T[], routeOf: (item: T) => string, currentPath: string, params: Params): T | null {
    let best: T | null = null;
    let bestScore = -1;
    for (const item of items) {
        const s = routeScore(routeOf(item), currentPath, params);
        if (s > bestScore) {
            best = item;
            bestScore = s;
        }
    }
    return best;
}

/** Whether any item of a list matches the current page (a section holding the current page). */
export function anyMatch<T>(items: T[] | undefined, routeOf: (item: T) => string, currentPath: string, params: Params): boolean {
    return (items ?? []).some((item) => routeScore(routeOf(item), currentPath, params) >= 0);
}
