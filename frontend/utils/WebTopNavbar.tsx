// utils/WebTopNavbar.tsx

import { t, tr } from '@/utils/i18n';
import { useAuth } from "@/context/AuthContext";
import walletApi, { isOk } from "@/api/walletApi";
import { isSuperUser } from "@/utils/platformAdmin";
import { useBusinessWalletAccess } from "@/utils/businessWalletAccess";
import { useRouter } from "expo-router";
import { Building2, ChevronDown, ChevronRight, Landmark, LogOut, Menu, ShieldCheck, UserRound, Wallet, X } from "lucide-react-native";
import { useEffect, useMemo, useRef, useState } from "react";
import { Platform, Text, TouchableOpacity, View } from "react-native";

/** "1234.5" -> "KES 1,234.50" */
function money(amount: string | null | undefined, currency?: string | null): string {
    const n = Number(amount);
    if (amount == null || amount === '' || !Number.isFinite(n)) return '—';
    return `${currency || 'KES'} ${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

const humanize = (v?: string | null) => String(v || '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/_/g, ' ').trim();

interface WebTopNavbarProps {
    isDarkMode: boolean;
    dropdownOpen: boolean;
    setDropdownOpen: (open: boolean) => void;
    setSidebarOpen: (open: boolean | ((prev: boolean) => boolean)) => void;
    sidebarOpen: boolean;
    userFullName: string;
    userUsername: string;
    userEmail: string;
    userCompany: string;
    themePrimaryColor: string;
    onLogoutTrigger: () => void;
}

export default function WebTopNavbar({
    isDarkMode,
    dropdownOpen,
    setDropdownOpen,
    setSidebarOpen,
    sidebarOpen,
    userFullName,
    userUsername,
    userEmail,
    userCompany,
    themePrimaryColor,
    onLogoutTrigger,
}: WebTopNavbarProps) {
    const { theme, user } = useAuth();
    const router = useRouter();
    const mutedText = isDarkMode ? "#94a3b8" : "#64748b";
    const softBg = isDarkMode ? "#0f172a" : "#f8fafc";

    // The business this session works in and the roles it holds there (core/access.py: only these count).
    const entityId = String(user?.entity_id || user?.entity || '');
    const entityTitle: string = user?.entity_title || '';
    const entityType: string = user?.entity_type || '';
    const superUser = isSuperUser(user);
    const currentRoles = useMemo(() => {
        const all: any[] = Array.isArray(user?.roles) ? user.roles : [];
        const here = entityId ? all.filter((r) => String(r?.entity) === entityId) : all;
        const seen = new Set<string>();
        return here
            .map((r) => String(r?.title || humanize(r?.value)))
            .filter((x) => x && !seen.has(x) && (seen.add(x), true));
    }, [user?.roles, entityId]);

    const businessWallet = useBusinessWalletAccess();

    // Personal wallet balance, fetched each time the menu opens (JamboPay is asked live).
    const [wallet, setWallet] = useState<{ loading: boolean; has: boolean; balance: string | null; currency?: string | null }>({ loading: false, has: false, balance: null });
    useEffect(() => {
        if (!dropdownOpen) return;
        let alive = true;
        setWallet((w) => ({ ...w, loading: true })); // keep the last balance shown meanwhile
        walletApi.get()
            .then((res: any) => {
                if (!alive) return;
                const data = isOk(res) ? res.data.wallet : null;
                const w = data?.wallet;
                setWallet({ loading: false, has: !!w && w.status === 'ACTIVE', balance: data?.balance ?? null, currency: w?.currency });
            })
            .catch(() => alive && setWallet({ loading: false, has: false, balance: null }));
        return () => {
            alive = false;
        };
    }, [dropdownOpen]);

    // Close on a click anywhere outside the menu (and its button), or on Escape.
    const menuRef = useRef<View>(null);
    useEffect(() => {
        if (!dropdownOpen || Platform.OS !== 'web' || typeof document === 'undefined') return;
        const onDown = (e: Event) => {
            const box = menuRef.current as unknown as HTMLElement | null;
            if (box && e.target instanceof Node && box.contains(e.target)) return;
            setDropdownOpen(false);
        };
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') setDropdownOpen(false);
        };
        document.addEventListener('mousedown', onDown, true);
        document.addEventListener('touchstart', onDown, true);
        document.addEventListener('keydown', onKey);
        return () => {
            document.removeEventListener('mousedown', onDown, true);
            document.removeEventListener('touchstart', onDown, true);
            document.removeEventListener('keydown', onKey);
        };
    }, [dropdownOpen, setDropdownOpen]);

    const go = (path: string) => {
        setDropdownOpen(false);
        router.push(path as any);
    };
    const cardSurfaceBg = isDarkMode ? "#1e293b" : "#ffffff";
    const masterTextColor = isDarkMode ? "#f8fafc" : "#0f172a";
    const subtleBorderColor = isDarkMode ? "#334155" : "#e2e8f0";

    return (
        <View
            style={{ backgroundColor: cardSurfaceBg }}
            className="h-16 w-full px-6 flex-row justify-between gap-3 items-center shadow-sm relative z-50"
        >
            <View className="flex-row items-center gap-x-4">
                <TouchableOpacity
                    onPress={(e) => {
                        if (Platform.OS === "web") e.stopPropagation();
                        setSidebarOpen(!sidebarOpen);
                    }}
                    accessibilityRole="button"
                    accessibilityLabel={sidebarOpen ? t('Close menu') : t('Open menu')}
                    style={{ borderColor: subtleBorderColor }}
                    className="w-10 h-10 rounded-xl border items-center justify-center web:hover:opacity-80"
                >
                    {sidebarOpen ? <X size={18} color={masterTextColor} strokeWidth={2.2} /> : <Menu size={18} color={masterTextColor} strokeWidth={2.2} />}
                </TouchableOpacity>
                <View className="flex-row items-center gap-x-2 hidden sm:flex">
                    <Text
                        style={{
                            fontFamily: theme.font.bold,
                            fontSize: theme.fontSize.xs,
                        }}
                        className="text-slate-400 uppercase tracking-wider"
                    >
                        {t("Workspace:")}
                    </Text>
                    <Text
                        style={{
                            color: masterTextColor,
                            fontFamily: theme.font.bold,
                            fontSize: theme.fontSize.sm,
                        }}
                        className="tracking-tight"
                    >
                        {entityTitle || userCompany}
                    </Text>
                </View>
            </View>
            <View ref={menuRef} className="relative">
                <TouchableOpacity
                    activeOpacity={1}
                    onPress={(e) => {
                        if (Platform.OS === "web") e.stopPropagation();
                        setDropdownOpen(!dropdownOpen);
                    }}
                    style={{
                        backgroundColor: isDarkMode ? "#334155" : "#f1f5f9",
                        borderColor: subtleBorderColor,
                    }}
                    className="flex-row items-center gap-x-3 px-3 py-1.5 rounded-xl border"
                >
                    <View
                        style={{ backgroundColor: themePrimaryColor }}
                        className="w-8 h-8 rounded-full items-center justify-center"
                    >
                        <Text
                            style={{
                                fontFamily: theme.font.bold,
                                fontSize: theme.fontSize.xs,
                            }}
                            className="text-white uppercase"
                        >
                            {userFullName.charAt(0)}
                        </Text>
                    </View>
                    {/* 🌟 Updated to show Full Name and Email */}
                    <View className="items-start flex">
                        <Text
                            style={{
                                color: masterTextColor,
                                fontFamily: theme.font.bold,
                                fontSize: theme.fontSize.xs,
                            }}
                            className="leading-none"
                        >
                            {userFullName}
                        </Text>
                        <Text
                            style={{
                                fontFamily: theme.font.medium,
                                fontSize: theme.fontSize.xs,
                            }}
                            className="text-slate-400 mt-0.5"
                        >
                            {userEmail}
                        </Text>
                    </View>
                    <View style={{ transform: [{ rotate: dropdownOpen ? '180deg' : '0deg' }] }}>
                        <ChevronDown size={16} color={mutedText} />
                    </View>
                </TouchableOpacity>
                {dropdownOpen && (
                    <TouchableOpacity
                        activeOpacity={1}
                        onPress={(e) =>
                            Platform.OS === "web" && e.stopPropagation()
                        }
                        style={{
                            backgroundColor: cardSurfaceBg,
                            borderColor: subtleBorderColor,
                        }}
                        className="absolute right-0 top-14 w-80 border rounded-2xl shadow-2xl p-2 z-50"
                    >
                        {/* Who */}
                        <View className="flex-row items-center gap-3 px-3 pt-3 pb-3">
                            <View style={{ backgroundColor: themePrimaryColor }} className="w-10 h-10 rounded-full items-center justify-center">
                                <Text style={{ fontFamily: theme.font.bold, fontSize: 15 }} className="text-white uppercase">
                                    {userFullName.charAt(0)}
                                </Text>
                            </View>
                            <View style={{ flex: 1, minWidth: 0 }}>
                                <Text numberOfLines={1} style={{ color: masterTextColor, fontFamily: theme.font.bold, fontSize: 14 }}>
                                    {userFullName}
                                </Text>
                                <Text numberOfLines={1} style={{ color: mutedText, fontFamily: theme.font.regular, fontSize: 12, marginTop: 1 }}>
                                    {userEmail}
                                </Text>
                            </View>
                        </View>

                        {/* Where and as what */}
                        <View style={{ backgroundColor: softBg, borderColor: subtleBorderColor }} className="mx-1 rounded-xl border px-3 py-3 gap-2.5">
                            <View className="flex-row items-center gap-2.5">
                                <Building2 size={16} color={themePrimaryColor} />
                                <View style={{ flex: 1, minWidth: 0 }}>
                                    <Text numberOfLines={1} style={{ color: masterTextColor, fontFamily: theme.font.semibold, fontSize: 13 }}>
                                        {entityTitle || t('No business yet')}
                                    </Text>
                                    <Text numberOfLines={1} style={{ color: mutedText, fontFamily: theme.font.regular, fontSize: 11.5 }}>
                                        {entityTitle ? tr(humanize(entityType)) || t('Current business') : t('Shopping account')}
                                    </Text>
                                </View>
                            </View>
                            {superUser || currentRoles.length ? (
                                <View className="flex-row flex-wrap gap-1.5">
                                    {superUser ? (
                                        <View style={{ backgroundColor: '#8b5cf61f' }} className="flex-row items-center gap-1 rounded-full px-2 py-0.5">
                                            <ShieldCheck size={11} color="#8b5cf6" />
                                            <Text style={{ color: '#8b5cf6', fontFamily: theme.font.semibold, fontSize: 11 }}>{t('System admin')}</Text>
                                        </View>
                                    ) : null}
                                    {currentRoles.slice(0, 3).map((r) => (
                                        <View key={r} style={{ backgroundColor: `${themePrimaryColor}1a` }} className="rounded-full px-2 py-0.5">
                                            <Text numberOfLines={1} style={{ color: themePrimaryColor, fontFamily: theme.font.semibold, fontSize: 11 }}>{tr(r)}</Text>
                                        </View>
                                    ))}
                                    {currentRoles.length > 3 ? (
                                        <Text style={{ color: mutedText, fontFamily: theme.font.medium, fontSize: 11, alignSelf: 'center' }}>
                                            {t('+{n} more', { n: currentRoles.length - 3 })}
                                        </Text>
                                    ) : null}
                                </View>
                            ) : null}
                        </View>

                        {/* Wallet: only for people who have one */}
                        {wallet.has ? (
                            <TouchableOpacity
                                onPress={() => go('/myWallet')}
                                accessibilityRole="button"
                                accessibilityLabel={t('My wallet')}
                                className="mx-1 mt-2 flex-row items-center gap-2.5 rounded-xl px-3 h-12 web:hover:opacity-80"
                                style={{ backgroundColor: softBg }}
                            >
                                <Wallet size={16} color="#10b981" />
                                <View style={{ flex: 1, minWidth: 0 }}>
                                    <Text numberOfLines={1} style={{ color: mutedText, fontFamily: theme.font.medium, fontSize: 11 }}>
                                        {t('Wallet balance')}
                                    </Text>
                                    <Text numberOfLines={1} style={{ color: masterTextColor, fontFamily: theme.font.bold, fontSize: 14 }}>
                                        {money(wallet.balance, wallet.currency)}
                                    </Text>
                                </View>
                                <ChevronRight size={14} color={mutedText} />
                            </TouchableOpacity>
                        ) : null}

                        {/* The current business's wallet: only for people with a part in it (no balance here) */}
                        {businessWallet.visible ? (
                            <TouchableOpacity
                                onPress={() => go('/businessWallet')}
                                accessibilityRole="button"
                                accessibilityLabel={t('Business wallet')}
                                className="mx-1 mt-2 flex-row items-center gap-2.5 rounded-xl px-3 h-12 web:hover:opacity-80"
                                style={{ backgroundColor: softBg }}
                            >
                                <Landmark size={16} color="#0f766e" />
                                <Text numberOfLines={1} style={{ flex: 1, color: masterTextColor, fontFamily: theme.font.bold, fontSize: 13.5 }}>
                                    {t('Business wallet')}
                                </Text>
                                <ChevronRight size={14} color={mutedText} />
                            </TouchableOpacity>
                        ) : null}

                        {/* Actions */}
                        <View style={{ borderTopColor: subtleBorderColor }} className="mt-2 pt-1.5 border-t">
                            <TouchableOpacity
                                onPress={() => go('/(tabs)/profile')}
                                accessibilityRole="button"
                                className="flex-row items-center gap-2.5 rounded-lg px-3 h-10 web:hover:opacity-70"
                            >
                                <UserRound size={16} color={masterTextColor} />
                                <Text style={{ color: masterTextColor, fontFamily: theme.font.medium, fontSize: 13 }}>{t('View Full Profile')}</Text>
                            </TouchableOpacity>
                            <TouchableOpacity
                                onPress={() => {
                                    setDropdownOpen(false);
                                    onLogoutTrigger();
                                }}
                                accessibilityRole="button"
                                className="flex-row items-center gap-2.5 rounded-lg px-3 h-10 web:hover:opacity-70"
                            >
                                <LogOut size={16} color="#f43f5e" />
                                <Text style={{ color: '#f43f5e', fontFamily: theme.font.medium, fontSize: 13 }}>{t('Sign Out')}</Text>
                            </TouchableOpacity>
                        </View>
                    </TouchableOpacity>
                )}
            </View>
        </View>
    );
}