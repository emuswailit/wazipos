// utils/WebTopNavbar.tsx

import { t } from '@/utils/i18n';
import { useAuth } from "@/context/AuthContext";
import { useRouter } from "expo-router";
import { Platform, Text, TouchableOpacity, View } from "react-native";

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
    const { theme } = useAuth();
    const router = useRouter();
    const cardSurfaceBg = isDarkMode ? "#1e293b" : "#ffffff";
    const masterTextColor = isDarkMode ? "#f8fafc" : "#0f172a";
    const subtleBorderColor = isDarkMode ? "#334155" : "#e2e8f0";

    return (
        <View
            style={{ backgroundColor: cardSurfaceBg }}
            className="h-16 w-full px-6 flex-row justify-between items-center shadow-sm relative z-50"
        >
            <View className="flex-row items-center gap-x-4">
                <TouchableOpacity
                    onPress={(e) => {
                        if (Platform.OS === "web") e.stopPropagation();
                        setSidebarOpen(!sidebarOpen);
                    }}
                    style={{ borderColor: subtleBorderColor }}
                    className="p-2 rounded-xl border bg-slate-50/5 active:bg-slate-50/10"
                >
                    <Text
                        style={{
                            color: masterTextColor,
                            fontFamily: theme.font.bold,
                            fontSize: theme.fontSize.sm,
                        }}
                        className="tracking-tight px-1"
                    >
                        {sidebarOpen ? t('✕ Close') : t('☰ Menu')}
                    </Text>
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
                        {userCompany}
                    </Text>
                </View>
            </View>
            <View className="relative">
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
                    <Text
                        style={{
                            fontFamily: theme.font.bold,
                            fontSize: theme.fontSize.xs,
                        }}
                        className="text-slate-400 ml-1"
                    >
                        {dropdownOpen ? "▲" : "▼"}
                    </Text>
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
                        className="absolute right-0 top-12 w-64 border rounded-xl shadow-2xl p-4 z-50 gap-y-3"
                    >
                        <View className="pb-3 border-b border-slate-700/50">
                            <Text
                                style={{
                                    fontFamily: theme.font.bold,
                                    fontSize: theme.fontSize.xs,
                                }}
                                className="text-slate-400 uppercase tracking-wider"
                            >
                                {t("Session Profile")}
                            </Text>
                            <Text
                                style={{
                                    color: masterTextColor,
                                    fontFamily: theme.font.bold,
                                    fontSize: theme.fontSize.sm,
                                }}
                                className="mt-1 truncate"
                            >
                                {userFullName}
                            </Text>
                            <Text
                                style={{
                                    fontFamily: theme.font.regular,
                                    fontSize: theme.fontSize.xs,
                                }}
                                className="text-slate-400 truncate mt-0.5"
                            >
                                {userEmail}
                            </Text>
                        </View>
                        <View className="gap-y-1 py-1">
                            <TouchableOpacity
                                onPress={() => {
                                    router.push("/(tabs)/profile");
                                    setDropdownOpen(false);
                                }}
                                className="w-full py-2 px-3 rounded-lg items-start"
                            >
                                <Text
                                    style={{
                                        color: themePrimaryColor,
                                        fontFamily: theme.font.bold,
                                        fontSize: theme.fontSize.xs,
                                    }}
                                >
                                    {t("View Full Profile")}
                                </Text>
                            </TouchableOpacity>
                            <TouchableOpacity
                                onPress={() => {
                                    onLogoutTrigger();
                                    setDropdownOpen(false);
                                }}
                                className="w-full py-2 px-3 rounded-lg bg-red-500/10 items-start mt-2"
                            >
                                <Text
                                    style={{
                                        fontFamily: theme.font.bold,
                                        fontSize: theme.fontSize.xs,
                                    }}
                                    className="text-red-500"
                                >
                                    {t("Sign Out of wazipos")}
                                </Text>
                            </TouchableOpacity>
                        </View>
                    </TouchableOpacity>
                )}
            </View>
        </View>
    );
}