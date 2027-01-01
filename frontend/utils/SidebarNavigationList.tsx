// components/navigation/SidebarNavigationList.tsx

import { t } from '@/utils/i18n';
import { useAuth } from "@/context/AuthContext";
import { useHiddenMenus } from "@/utils/menuPrefs";
import { businessTypeOf, menuForBusinessType } from "@/utils/navigationData";
import { saccoActivitiesOf } from "@/utils/saccoActivities";
import { useMySaccos } from "@/utils/mySaccos";
import { useBusinessWalletAccess } from "@/utils/businessWalletAccess";
import { isSuperUser } from "@/utils/platformAdmin";
import { useGlobalSearchParams, usePathname, useRouter } from "expo-router";
import { anyMatch, bestMatch } from "@/utils/navActive";
import {
    Activity, AlertTriangle, ArrowLeftRight, BadgePercent, BarChart3, BookOpen,
    Boxes, CalendarX, ChevronDown, ChevronUp, ClipboardCheck, ClipboardList,
    Clock, CreditCard, FileCheck, FileText, FlaskConical, FolderTree, Gift,
    Layers, Layers2, LayoutDashboard, Megaphone, Package, PackageX, Pill,
    PlusCircle, Receipt, RefreshCw, Route, ShieldCheck, ShoppingBag,
    ShoppingCart, Sliders, Store, Tag, TestTube, TrendingUp, Undo2, User,
    UserCircle, Users, Wallet, Warehouse, Truck, Bike, PackageCheck, UtensilsCrossed, Wifi,
    AlertCircle, Banknote, BedDouble, Building2, CalendarCheck, CalendarDays, CircleDollarSign, ClipboardPlus,
    FileEdit, FileSearch, Gauge, HandCoins, LineChart, ListOrdered, Package2, PackageOpen, PackagePlus,
    Factory, Radio, ReceiptText, Repeat2, RotateCcw, RotateCw, ShoppingBasket, Briefcase, Bookmark, Search, X,
    Church, MapPin, HouseHeart, EyeOff, HeartHandshake, UsersRound, MessageSquare, UserCog, Landmark, Map, Bus, Scissors, Wine, Shirt, Tv, UserPlus, Car, Sprout, Egg, Milk, Tractor, Sparkles, ScanLine, Bot, type LucideIcon,
} from "lucide-react-native";
import React, { useEffect, useMemo, useState } from "react";
import { Platform, ScrollView, Text, TextInput, TouchableOpacity, View } from "react-native";

interface NavListProps {
    themePrimaryColor?: string;
    themeTextDarkColor?: string;
    onCloseSidebarTrigger?: () => void;
}

function cleanPath(path: string): string {
    return (path.replace(/\/\([^)]+\)/g, "").replace(/\/+$/, "") || "/");
}


/** Menu icon names (utils/navigationData) -> icons; also used by the desktop console. */
export const LUCIDE_ICONS: Record<string, LucideIcon> = {
    Activity, AlertTriangle, ArrowLeftRight, BadgePercent, BarChart3, BookOpen,
    Boxes, CalendarX, ClipboardCheck, ClipboardList, Clock, CreditCard,
    FileCheck, FileText, FlaskConical, FolderTree, Gift, LayoutDashboard,
    Layers, Layers2, Megaphone, Package, PackageX, Pill, PlusCircle, Receipt,
    RefreshCw, Route, ShieldCheck, ShoppingBag, ShoppingCart, Sliders, Store,
    Tag, TestTube, TrendingUp, Undo2, User, UserCircle, Users, Wallet, Warehouse,
    Truck, Bike, PackageCheck, UtensilsCrossed, Wifi,
    // Used by navigationData but missing before (they showed as initials, e.g. "PL", "PR").
    AlertCircle, Banknote, BedDouble, Building2, CalendarCheck, CalendarDays, CircleDollarSign, ClipboardPlus,
    FileEdit, FileSearch, Gauge, HandCoins, LineChart, ListOrdered, Package2, PackageOpen, PackagePlus,
    Factory, Radio, ReceiptText, Repeat2, RotateCcw, RotateCw, ShoppingBasket,
    Briefcase, Bookmark, Search,
    Church, MapPin, HouseHeart, EyeOff, HeartHandshake, UsersRound, MessageSquare, UserCog, Landmark, Map, Bus,
    UserPlus, Car, Scissors, Wine, Shirt, Tv,
    Sprout, Egg, Milk, Tractor, Sparkles, ScanLine, Bot,
};

/** Every search word must appear in the title, the parent's title or the route (so "billing" finds "Tokens & usage"). */
function matches(item: any, terms: string[], parentTitle = ""): boolean {
    const route = String(item.route ?? "").replace(/[/?=&_-]+/g, " ");
    // English and the chosen language both match ("stock" and "stoki").
    const hay = `${item.title ?? ""} ${t(item.title)} ${parentTitle} ${t(parentTitle)} ${route}`.toLowerCase();
    return terms.every((w) => hay.includes(w));
}

function initials(title: string): string {
    const parts = title.replace(/[^a-zA-Z ]/g, "").trim().split(/\s+/);
    if (parts.length === 0) return "•";
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[1][0]).toUpperCase();
}

/*
 * IconSlot now renders the icon in the SAME color as the label.
 * No tinted square background — the icon floats next to the text.
 */
function IconSlot({
    item,
    color,
    size = 18,
    iconSize = 16,
}: {
    item: any;
    color: string;
    size?: number;
    iconSize?: number;
}) {
    const Comp = item.icon ? LUCIDE_ICONS[item.icon as string] : undefined;

    if (Comp) {
        return <Comp size={iconSize} color={color} strokeWidth={2} />;
    }

    // Fallback: initials glyph, same color as label
    return (
        <View
            style={{
                width: size,
                height: size,
                alignItems: "center",
                justifyContent: "center",
            }}
        >
            <Text
                style={{
                    fontSize: iconSize - 3,
                    fontWeight: "700",
                    color,
                    letterSpacing: 0.4,
                }}
            >
                {initials(String(item.title ?? "?"))}
            </Text>
        </View>
    );
}

export default function SidebarNavigationList({ onCloseSidebarTrigger }: NavListProps) {
    const { user, theme, isDarkMode } = useAuth();
    const router = useRouter();
    const pathname = usePathname();
    const searchParams = useGlobalSearchParams() as Record<string, any>;
    // The open section: null = none picked yet (the current page's section shows open),
    // "" = the person closed it, otherwise that section's title.
    const [activeMenu, setActiveMenu] = useState<string | null>(null);
    // Keyword filter for the menu: all typed words must match (title or route words).
    const [query, setQuery] = useState("");
    const terms = useMemo(() => query.trim().toLowerCase().split(/\s+/).filter(Boolean), [query]);
    const searching = terms.length > 0;

    const userRolesArray: string[] = useMemo(
        () => user?.roles?.map((r: any) => r?.value).filter(Boolean) || ["Client"],
        [user]
    );

    const superuser = isSuperUser(user);
    const hasAccessPermission = (routeAllowedRoles: string[], superuserOnly?: boolean) =>
        superuserOnly
            ? superuser
            : routeAllowedRoles.includes('Anyone') || routeAllowedRoles.some((role) => userRolesArray.includes(role));

    // Sections the person hid (e.g. Church) stay out of the menu; see utils/menuPrefs.
    const { hidden } = useHiddenMenus();

    // Inside a business: that business type's own sections first, named for it (e.g.
    // Boutique), and other types' sections left out (utils/navigationData menuForBusinessType).
    const businessType = businessTypeOf(user);
    // A sacco's menu follows what it does: savings, matatus, bodabodas (utils/saccoActivities).
    const does = saccoActivitiesOf(user);
    // "Saccos" shows to everyone who belongs to one (utils/mySaccos).
    const inSacco = useMySaccos().length > 0;
    // "Business wallet" shows to people with a part in it (utils/businessWalletAccess).
    const seesBusinessWallet = useBusinessWalletAccess().visible;

    const authorizedRoutes = useMemo(
        () =>
            menuForBusinessType(businessType, undefined, does).filter(
                (item) => item.showInSidebar && (hasAccessPermission(item.allowedRoles, item.superuserOnly) || (!!item.saccoPeopleToo && inSacco)) && !(item.hideKey && hidden.includes(item.hideKey)) && (!item.businessWalletOnly || seesBusinessWallet)
            ),
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [userRolesArray, hidden, businessType, superuser, does, inSacco, seesBusinessWallet]
    );

    const visibleSubs = (link: any): any[] =>
        (link.subRoutes ?? []).filter((sub: any) => sub.showInSidebar && hasAccessPermission(sub.allowedRoles, sub.superuserOnly));

    /* While searching: a parent whose own title matches keeps all its items; otherwise it shows
       only the items that match (hidden when none do). Results are shown opened. */
    const shownRoutes = useMemo(() => {
        if (!searching) return authorizedRoutes.map((link) => ({ link, subs: visibleSubs(link) }));
        const out: { link: any; subs: any[] }[] = [];
        for (const link of authorizedRoutes) {
            const subs = visibleSubs(link);
            if (matches(link, terms)) {
                out.push({ link, subs });
                continue;
            }
            const hits = subs.filter((sub) => matches(sub, terms, link.title));
            if (hits.length) out.push({ link, subs: hits });
        }
        return out;
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [authorizedRoutes, terms, searching]);

    /** Enter in the search box opens the first result. */
    const openFirstResult = () => {
        const first = shownRoutes[0];
        if (!first) return;
        const target = first.subs.length ? first.subs[0] : first.link;
        setQuery("");
        router.push(target.route as any);
        if (onCloseSidebarTrigger) onCloseSidebarTrigger();
    };

    const cleanCurrentPath = cleanPath(pathname);

    // The one link of the whole menu that is the current page (utils/navActive): a section's
    // items, or a section's own link when it has none. Only that link shows as active.
    const activeEntry = useMemo(() => {
        const entries: { link: any; sub: any | null; route: string }[] = [];
        for (const link of authorizedRoutes) {
            const subs = visibleSubs(link);
            if (subs.length) subs.forEach((sub) => entries.push({ link, sub, route: sub.route }));
            else entries.push({ link, sub: null, route: link.route });
        }
        return bestMatch(entries, (e) => e.route, pathname, searchParams);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [authorizedRoutes, pathname, searchParams]);

    useEffect(() => {
        const parent = authorizedRoutes.find((link) =>
            activeEntry?.link === link || anyMatch(link.subRoutes, (sub: any) => sub.route, pathname, searchParams)
        );
        if (parent) setActiveMenu(parent.title);
        // Only when the page changes: a section the person closed stays closed.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [cleanCurrentPath]);

    const childActive = (link: any) =>
        activeEntry?.link === link;
    const isOpen = (link: any) => activeMenu === link.title || (activeMenu === null && childActive(link));

    const handleMenuClick = (link: any) => {
        const hasSubroutes = link.subRoutes && link.subRoutes.length > 0;
        if (hasSubroutes && searching) {
            // Tapping a parent in the results clears the search and leaves that menu open.
            setQuery("");
            setActiveMenu(link.title);
        } else if (hasSubroutes) {
            // Tapping an open section closes it; a closed one opens (and closes the others).
            setActiveMenu(isOpen(link) ? "" : link.title);
        } else {
            setActiveMenu("");
            setQuery("");
            router.push(link.route as any);
            if (onCloseSidebarTrigger) onCloseSidebarTrigger();
        }
    };

    const dividerColor = isDarkMode ? "#334155" : "#e2e8f0";
    const inactiveLabel = isDarkMode ? "#94a3b8" : "#64748b";
    const inactiveLabelStrong = isDarkMode ? "#cbd5e1" : "#334155";
    const activeBg = isDarkMode ? "rgba(255,255,255,0.08)" : `${theme.primary}12`;
    const headerLabelColor = isDarkMode ? "#ffffff" : theme.textDark;

    return (
        <View style={{ flex: 1, minHeight: 0 }}>
            {Platform.OS === "web" && onCloseSidebarTrigger && (
                <View
                    style={{ borderBottomColor: dividerColor }}
                    className="flex-row justify-between gap-3 items-center pb-3 border-b mb-2 px-1"
                >
                    <Text
                        className="tracking-widest text-[10px]"
                        style={{ flexShrink: 1, fontFamily: theme.font.bold, color: headerLabelColor }}
                    >
                        {t("Navigation Menu")}
                    </Text>
                    <TouchableOpacity
                        activeOpacity={0.6}
                        onPress={onCloseSidebarTrigger}
                        className="p-1.5 px-2.5 rounded-md"
                        style={{ backgroundColor: "rgba(244,63,94,0.10)" }}
                    >
                        <Text
                            className="text-red-500 text-[10px] tracking-wider"
                            style={{ fontFamily: theme.font.bold }}
                        >
                            ✕ {t("Close")}
                        </Text>
                    </TouchableOpacity>
                </View>
            )}

            {/* Search the menu */}
            <View
                style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 8,
                    borderWidth: 1,
                    borderColor: searching ? theme.primary : dividerColor,
                    backgroundColor: isDarkMode ? "rgba(255,255,255,0.04)" : "#f8fafc",
                    borderRadius: 10,
                    paddingHorizontal: 10,
                    marginBottom: 8,
                    marginHorizontal: 2,
                }}
            >
                <Search size={14} color={searching ? theme.primary : inactiveLabel} />
                <TextInput
                    value={query}
                    onChangeText={setQuery}
                    placeholder={t("Search menu...")}
                    placeholderTextColor={inactiveLabel}
                    returnKeyType="go"
                    onSubmitEditing={openFirstResult}
                    onKeyPress={(e: any) => {
                        if (e?.nativeEvent?.key === "Escape") setQuery("");
                    }}
                    autoCorrect={false}
                    autoCapitalize="none"
                    accessibilityLabel={t("Search menu")}
                    style={[
                        {
                            flex: 1,
                            minWidth: 0,
                            paddingVertical: 8,
                            fontSize: 13,
                            fontFamily: theme.font.medium,
                            color: inactiveLabelStrong,
                        },
                        Platform.OS === "web" ? ({ outlineStyle: "none" } as any) : null,
                    ]}
                />
                {searching ? (
                    <TouchableOpacity onPress={() => setQuery("")} hitSlop={8} accessibilityRole="button" accessibilityLabel={t("Clear search")}>
                        <X size={14} color={inactiveLabel} />
                    </TouchableOpacity>
                ) : null}
            </View>

            <ScrollView
                showsVerticalScrollIndicator={false}
                keyboardShouldPersistTaps="handled"
                style={{ flex: 1 }}
                contentContainerStyle={{ paddingBottom: 16, flexGrow: 1 }}
            >
                {searching && shownRoutes.length === 0 ? (
                    <Text style={{ color: inactiveLabel, fontFamily: theme.font.medium, fontSize: 12, paddingHorizontal: 8, paddingVertical: 12 }}>
                        {t('Nothing in the menu matches "{q}".', { q: query.trim() })}
                    </Text>
                ) : null}
                {shownRoutes.map(({ link, subs }) => {
                    const hasSubroutes = link.subRoutes && link.subRoutes.length > 0;
                    // The section holds the current page (utils/navActive).
                    const parentIsActive = activeEntry?.link === link;
                    const isMenuOpen = searching || isOpen(link);

                    // Label + icon share this color for parent rows
                    const parentColor = parentIsActive
                        ? theme.primary
                        : inactiveLabelStrong;

                    return (
                        <View key={link.id}>
                            <TouchableOpacity
                                activeOpacity={0.7}
                                accessibilityRole="button"
                                accessibilityState={{ selected: parentIsActive, expanded: isMenuOpen }}
                                onPress={() => handleMenuClick(link)}
                                style={{ backgroundColor: parentIsActive ? activeBg : "transparent" }}
                                className="flex-row items-center justify-between gap-3 py-2.5 px-2 rounded-lg web:hover:bg-slate-500/5"
                            >
                                <View className="flex-row items-center gap-3 flex-1 min-w-0">
                                    <IconSlot item={link} color={parentColor} />
                                    <Text
                                        numberOfLines={1}
                                        className="text-[13px] flex-1"
                                        style={{
                                            fontFamily: parentIsActive
                                                ? theme.font.bold
                                                : theme.font.medium,
                                            color: parentColor,
                                        }}
                                    >
                                        {t(link.title)}
                                    </Text>
                                </View>

                                {hasSubroutes ? (
                                    <View className="ml-1">
                                        {isMenuOpen ? (
                                            <ChevronUp size={14} color={parentColor} />
                                        ) : (
                                            <ChevronDown size={14} color={parentColor} />
                                        )}
                                    </View>
                                ) : null}
                            </TouchableOpacity>

                            {hasSubroutes && isMenuOpen && (
                                <View
                                    className="ml-5 pl-4 mt-0.5 mb-1"
                                    style={{ borderLeftWidth: 1, borderLeftColor: dividerColor }}
                                >
                                    {subs.map((subItem: any) => {
                                            const isSubActive = activeEntry?.sub === subItem;

                                            // Label + icon share this color for sub rows
                                            const subColor = isSubActive
                                                ? theme.primary
                                                : inactiveLabel;

                                            return (
                                                <TouchableOpacity
                                                    key={subItem.title}
                                                    activeOpacity={0.6}
                                                    accessibilityRole="button"
                                                    accessibilityState={{ selected: isSubActive }}
                                                    onPress={() => {
                                                        if (searching) setQuery("");
                                                        router.push(subItem.route as any);
                                                        if (onCloseSidebarTrigger) onCloseSidebarTrigger();
                                                    }}
                                                    style={{
                                                        backgroundColor: isSubActive ? activeBg : "transparent",
                                                    }}
                                                    className="flex-row items-center gap-2.5 py-2 pl-2 pr-2 rounded-lg web:hover:bg-slate-500/5"
                                                >
                                                    <IconSlot
                                                        item={subItem}
                                                        color={subColor}
                                                        size={16}
                                                        iconSize={14}
                                                    />
                                                    <Text
                                                        numberOfLines={1}
                                                        className="text-[12px] flex-1"
                                                        style={{
                                                            fontFamily: isSubActive
                                                                ? theme.font.bold
                                                                : theme.font.medium,
                                                            color: subColor,
                                                        }}
                                                    >
                                                        {t(subItem.title)}
                                                    </Text>
                                                </TouchableOpacity>
                                            );
                                        })}
                                </View>
                            )}
                        </View>
                    );
                })}
            </ScrollView>
        </View>
    );
}