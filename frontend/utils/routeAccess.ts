// utils/routeAccess.ts
//
// Screens open strictly by role: the same rule as the menu (utils/navigationData
// allowedRoles; SidebarNavigationList). A screen listed in the menu opens only for
// someone holding one of the roles of a menu entry with that path, whether they arrive
// from the menu, a dashboard tile, a link, a notification or a typed URL. Screens below a
// listed path (e.g. a detail page under /clients) follow that path's roles.
//
// Always open: the tabs (shopping home, restaurants, hotels, business, profile), sign-in
// screens and public pages, and anything the menu doesn't list.

import { SIDEBAR_NAV_MANIFEST } from '@/utils/navigationData';
import { isSuperUser } from '@/utils/platformAdmin';

/** Tab screens and public pages: never blocked (Business holds Start selling for shoppers). */
const ALWAYS_OPEN = new Set(['/', '/business', '/restaurants', '/hotels', '/profile', '/welcome', '/login', '/register', '/menu', '/verify-email', '/job', '/church', '/salons', '/myappointments', '/privacy', '/terms', '/data-deletion']);

const clean = (route: string) => (route.split('?')[0].replace(/\/\([^)]+\)/g, '').replace(/\/+$/, '') || '/').toLowerCase();

/** path -> every role any menu entry for that path allows. */
const ACCESS: Map<string, Set<string>> = (() => {
    const map = new Map<string, Set<string>>();
    const add = (route: string, roles: string[]) => {
        const p = clean(route);
        if (ALWAYS_OPEN.has(p)) return;
        const set = map.get(p) ?? new Set<string>();
        roles.forEach((r) => set.add(r));
        map.set(p, set);
    };
    for (const item of SIDEBAR_NAV_MANIFEST as any[]) {
        // A section's own route is often a real screen too (e.g. /retailerReports): it
        // follows the section's roles; its entries follow their own.
        add(item.route, item.allowedRoles ?? []);
        (item.subRoutes ?? []).forEach((s: any) => add(s.route, s.allowedRoles ?? []));
    }
    return map;
})();

/** Paths of menu entries marked superuserOnly: only the system super user opens them. */
const SUPERUSER_ONLY: Set<string> = (() => {
    const set = new Set<string>();
    for (const item of SIDEBAR_NAV_MANIFEST as any[]) {
        if (item.superuserOnly) set.add(clean(item.route));
        (item.subRoutes ?? []).forEach((s: any) => s.superuserOnly && set.add(clean(s.route)));
    }
    return set;
})();

/** The role values in the signed-in session (same as the menu; no roles = a shopper). */
export function roleValues(user: any): string[] {
    const values = (user?.roles ?? []).map((r: any) => r?.value).filter(Boolean);
    return values.length ? values : ['Client'];
}

/** The menu path that governs this screen: itself, or its nearest listed parent. */
function governing(pathname: string): string | null {
    let p = clean(pathname);
    while (p && p !== '/') {
        if (ACCESS.has(p)) return p;
        p = p.slice(0, p.lastIndexOf('/')) || '/';
    }
    return null;
}

/** May this session open this screen? */
export function canOpen(pathname: string, user: any): boolean {
    const p = clean(pathname);
    if (ALWAYS_OPEN.has(p) || ALWAYS_OPEN.has('/' + p.split('/')[1])) return true;
    const key = governing(p);
    if (!key) return true;
    if (SUPERUSER_ONLY.has(key)) return isSuperUser(user);
    const allowed = ACCESS.get(key)!;
    // 'Anyone': every signed-in person (e.g. the jobs board).
    return allowed.has('Anyone') || roleValues(user).some((r) => allowed.has(r));
}
