// components/console/menu.ts — desktop console only
//
// The console's menu: the same entries, roles and business-type rules as the sidebar
// (utils/navigationData + SidebarNavigationList), shaped for touch: sections with tiles.

import { useMemo } from 'react';
import { LayoutGrid, type LucideIcon } from 'lucide-react-native';

import { useAuth } from '@/context/AuthContext';
import { useHiddenMenus } from '@/utils/menuPrefs';
import { businessTypeOf, menuForBusinessType } from '@/utils/navigationData';
import { isSuperUser } from '@/utils/platformAdmin';
import { roleValues } from '@/utils/routeAccess';
import { saccoActivitiesOf } from '@/utils/saccoActivities';
import { useMySaccos } from '@/utils/mySaccos';
import { useBusinessWalletAccess } from '@/utils/businessWalletAccess';
import { LUCIDE_ICONS } from '@/utils/SidebarNavigationList';

export interface ConsoleTile {
    key: string;
    title: string;
    route: string;
    icon: LucideIcon;
    tint: string;
}

export interface ConsoleSection extends ConsoleTile {
    tiles: ConsoleTile[];
}

/** The till screen of each business type, best first (a person gets the first they may open). */
export const SELL_ROUTES = ['/newCustomerOrder', '/barCounter', '/newRestaurantOrder', '/newHotelOrder', '/salonSales', '/newWholesaleOrder'];

export const cleanPath = (route: string) => (route.split('?')[0].replace(/\/\([^)]+\)/g, '').replace(/\/+$/, '') || '/').toLowerCase();

const FALLBACK_TINT = '#2a6ff3';

export function iconFor(name?: string): LucideIcon {
    return (name && LUCIDE_ICONS[name]) || LayoutGrid;
}

export function useConsoleMenu() {
    const { user } = useAuth();
    const { hidden } = useHiddenMenus();
    const roles = useMemo(() => roleValues(user), [user]);
    const superuser = isSuperUser(user);
    const businessType = businessTypeOf(user);
    const does = saccoActivitiesOf(user);
    // "Saccos" shows to everyone who belongs to one (utils/mySaccos).
    const inSacco = useMySaccos().length > 0;
    // "Business wallet" shows to people with a part in it (utils/businessWalletAccess).
    const seesBusinessWallet = useBusinessWalletAccess().visible;

    return useMemo(() => {
        const may = (allowed: string[] = [], superuserOnly?: boolean) =>
            superuserOnly ? superuser : allowed.includes('Anyone') || allowed.some((r) => roles.includes(r));

        const sections: ConsoleSection[] = menuForBusinessType(businessType, undefined, does)
            .filter((item) => item.showInSidebar && (may(item.allowedRoles, item.superuserOnly) || (!!item.saccoPeopleToo && inSacco)) && !(item.hideKey && hidden.includes(item.hideKey)) && (!item.businessWalletOnly || seesBusinessWallet))
            .map((item) => {
                const tint = item.tint || FALLBACK_TINT;
                const tiles = (item.subRoutes ?? [])
                    .filter((sub) => sub.showInSidebar && may(sub.allowedRoles, sub.superuserOnly))
                    .map((sub) => ({
                        key: `${item.id}-${sub.id}-${sub.title}`,
                        title: sub.title,
                        route: sub.route,
                        icon: iconFor(sub.icon || item.icon),
                        tint: sub.tint || tint,
                    }));
                return { key: `${item.id}-${item.title}`, title: item.title, route: item.route, icon: iconFor(item.icon), tint, tiles };
            });

        const all: ConsoleTile[] = sections.flatMap((s) => (s.tiles.length ? s.tiles : [s]));
        let sell: ConsoleTile | null = null;
        for (const path of SELL_ROUTES) {
            sell = all.find((t) => cleanPath(t.route) === path.toLowerCase()) ?? null;
            if (sell) break;
        }
        // The business's own sections (after Dashboard) make the rail.
        const own = sections.filter((s) => s.title !== 'Dashboard');
        return { sections, all, sell, own };
    }, [roles, superuser, businessType, hidden, does, inSacco, seesBusinessWallet]);
}
