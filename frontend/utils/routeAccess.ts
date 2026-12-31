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
const ALWAYS_OPEN = new Set(['/', '/business', '/restaurants', '/hotels', '/profile', '/welcome', '/login', '/register', '/menu', '/verify-email', '/job', '/trip', '/church', '/salons', '/myappointments', '/privacy', '/terms', '/data-deletion']);

const clean = (route: string) => (route.split('?')[0].replace(/\/\([^)]+\)/g, '').replace(/\/+$/, '') || '/').toLowerCase();

type Rule = { roles: Set<string>; superuserOnly: boolean };

const tabOf = (route: string) => {
    const q = route.split('?')[1] || '';
    const m = /(?:^|&)tab=([^&]+)/.exec(q);
    return m ? decodeURIComponent(m[1]).toLowerCase() : '';
};

/*
 * Who may open what, from the menu entries (an entry = a section, or an item in one):
 *   - PATH: path -> the roles of every entry for that path. A superuser-only entry adds no
 *     roles; a path whose entries are ALL superuser-only is superuser-only.
 *   - TAB:  path + ?tab= -> the roles of the entries for exactly that tab, so a link to a
 *     restricted tab (e.g. /insurance?tab=desk) needs that tab's roles, not the screen's.
 *   - A section WITH items never opens its own link (tapping it opens / closes the list, in
 *     the sidebar and the desktop console alike), so its link is a placeholder: it grants
 *     its roles only to a path no entry lists, never on top of the items' own roles.
 */
const PATH = new Map<string, Rule>();
const TAB = new Map<string, Rule>();
(() => {
    const add = (map: Map<string, Rule>, key: string, roles: string[], su: boolean) => {
        const rule = map.get(key) ?? { roles: new Set<string>(), superuserOnly: true };
        if (!su) {
            roles.forEach((r) => rule.roles.add(r));
            rule.superuserOnly = false;
        }
        map.set(key, rule);
    };
    const entry = (route: string, roles: string[] = [], su = false) => {
        const p = clean(route);
        if (ALWAYS_OPEN.has(p)) return;
        add(PATH, p, roles, su);
        const tab = tabOf(route);
        if (tab) add(TAB, `${p}?tab=${tab}`, roles, su);
    };
    const placeholders: { route: string; roles: string[]; su: boolean }[] = [];
    for (const item of SIDEBAR_NAV_MANIFEST as any[]) {
        const subs = item.subRoutes ?? [];
        if (subs.length) placeholders.push({ route: item.route, roles: item.allowedRoles ?? [], su: !!item.superuserOnly });
        else entry(item.route, item.allowedRoles ?? [], !!item.superuserOnly);
        subs.forEach((s: any) => entry(s.route, s.allowedRoles ?? [], !!(s.superuserOnly || item.superuserOnly)));
    }
    for (const ph of placeholders) if (!PATH.has(clean(ph.route))) entry(ph.route, ph.roles, ph.su);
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
        if (PATH.has(p)) return p;
        p = p.slice(0, p.lastIndexOf('/')) || '/';
    }
    return null;
}

const allows = (rule: Rule, user: any) =>
    rule.superuserOnly ? isSuperUser(user) : rule.roles.has('Anyone') || roleValues(user).some((r) => rule.roles.has(r));

/** May this session open this screen (and, when given, this ?tab= of it)? */
export function canOpen(pathname: string, user: any, tab?: string | null): boolean {
    const p = clean(pathname);
    // Billing decides by itself what to show: owners and admins top up, other staff see only whether
    // selling is on (backend billing.services.status). Never blocked by role, so the "no tokens left"
    // banner always leads somewhere, also for a business with an old type (e.g. RETAIL) whose admin
    // role isn't in the menu. Its WaziPOS-only tabs keep their own roles.
    if (p === '/billing' && !['wallets', 'payments'].includes(String(tab ?? '').toLowerCase())) return true;
    if (ALWAYS_OPEN.has(p) || ALWAYS_OPEN.has('/' + p.split('/')[1])) return true;
    const key = governing(p);
    if (!key) return true;
    if (!allows(PATH.get(key)!, user)) return false;
    // A listed tab of this very screen needs that tab's own roles.
    const t = String(tab ?? '').toLowerCase();
    const tabRule = t && key === p ? TAB.get(`${p}?tab=${t}`) : undefined;
    return tabRule ? allows(tabRule, user) : true;
}
