// components/common/SubscriptionBanner.tsx

import { C } from '@/utils/looks';
import { SubscriptionFormModal } from '@/components/admin/subscriptions/SubscriptionFormModal';
import { FloatingSheet } from '@/components/common/listScreen/AdminSheet';
import { useAuth } from '@/context/AuthContext';
import { useSubscriptionSync } from '@/context/SubscriptionSyncContext';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import React, { useState } from 'react';
import {
    ActivityIndicator,
    Pressable,
    StyleSheet,
    Text,
    useWindowDimensions,
    View,
} from 'react-native';
import { t } from '@/utils/i18n';

export function SubscriptionBanner() {
    const { theme, user } = useAuth();
    const { latestSubscription, hasActiveSubscription, summary, isSyncing, forceRefresh } = useSubscriptionSync();
    const { width } = useWindowDimensions();

    const [isRenewModalVisible, setIsRenewModalVisible] = useState(false);
    const [isBottomSheetOpen, setIsBottomSheetOpen] = useState(false);

    // Breakpoint to trigger mobile/small screen layout
    const isMobile = width < 768;

    // Don't show banner while initially loading
    if (isSyncing && !latestSubscription) return null;

    // Get entity title directly from the logged-in user's context
    const entityTitle = user?.entity_title || latestSubscription?.entity_title || t('My Entity');
    const entityType =
        user?.entity_type ||
        user?.roles?.find((r: any) => r.entity_type)?.entity_type ||
        '';

    // Format monthly subscription
    const rawAmount = user?.monthly_subscription;
    const numericAmount = Number(rawAmount);
    const monthlyAmountText = !isNaN(numericAmount) && numericAmount > 0
        ? `KES ${numericAmount.toLocaleString()}`
        : 'N/A';

    // Totals across all active subscriptions, so prepaid renewals are included
    const daysLeft = summary.totalDaysRemaining;
    const activeCount = summary.activeCount;

    const isActive = hasActiveSubscription && daysLeft > 0;

    const openDetails = () => {
        setIsBottomSheetOpen(false);
        router.push("/(admin)/subscriptions" as any);
    };
    const statusColor = isActive ? C.strong : C.danger;
    const statusBg = isActive ? C.a(C.strong, 0.08) : C.a(C.danger, 0.08);
    const statusBorder = isActive ? C.a(C.strong, 0.2) : C.a(C.danger, 0.2);

    // ─────────────────────────────────────────────────────────────
    // INNER CONTENT COMPONENT (Used in Desktop Banner & Mobile Sheet)
    // ─────────────────────────────────────────────────────────────
    const BannerContent = ({ isSheet = false }: { isSheet?: boolean }) => (
        <View
            className={`flex-col ${isSheet ? 'gap-4' : 'md:flex-row md:items-center md:justify-between md:gap-0 gap-3'} w-full`}
            style={{ maxWidth: isSheet ? '100%' : 1400, marginHorizontal: 'auto' }}
        >
            {/* 1. Entity Info */}
            <View className="flex-row items-center gap-3 shrink-0">
                <Ionicons
                    name={isActive ? "checkmark-circle" : "alert-circle"}
                    size={isSheet ? 28 : 24}
                    color={statusColor}
                />
                <View className="flex-row items-center gap-2 flex-wrap">
                    <Text
                        className={`font-bold ${isSheet ? 'text-base' : 'text-sm'}`}
                        style={{ color: theme.text, fontFamily: theme.font.bold }}
                    >
                        {entityTitle}
                    </Text>
                    {entityType ? (
                        <View
                            className="px-2 py-0.5 rounded border"
                            style={{
                                backgroundColor: isActive ? C.a(C.strong, 0.1) : C.a(C.danger, 0.1),
                                borderColor: statusBorder,
                            }}
                        >
                            <Text
                                className="uppercase tracking-wider text-[10px] font-bold"
                                style={{ color: isActive ? C.strong : C.danger, fontFamily: theme.font.bold }}
                            >
                                {entityType.replace(/([A-Z])/g, ' $1').trim()}
                            </Text>
                        </View>
                    ) : null}
                </View>
            </View>

            {/* 2. Stats */}
            <View
                className={`flex-row items-center gap-3 ${isSheet ? 'gap-4 flex-wrap' : 'md:gap-6 md:flex-1 md:justify-center'}`}
            >
                <Text className="font-bold text-[13px]" style={{ color: isActive ? C.strong : C.danger, fontFamily: theme.font.bold }}>
                    {isActive ? t('Active') : t('Expired')}
                </Text>
                <Text className="text-[13px]" style={{ color: theme.textDark, fontFamily: theme.font.medium }}>
                    • {daysLeft} {daysLeft === 1 ? t('day') : t('days')} {t('left')}
                </Text>
                <Text className="text-[13px]" style={{ color: theme.textDark, fontFamily: theme.font.medium }}>
                    {t('• {activeCount} active', { activeCount })} {activeCount === 1 ? t('subscription') : t('subscriptions')}
                </Text>
                <Text className="text-[13px]" style={{ color: theme.textDark, fontFamily: theme.font.medium }}>
                    {t('• {monthlyAmountText}/mo', { monthlyAmountText })}
                </Text>
            </View>

            {/* 3. Actions */}
            <View className={`flex-row items-center gap-3 shrink-0 ${isSheet ? 'justify-end w-full mt-2' : 'w-full md:w-auto justify-end'}`}>
                {/* Live WebSocket Indicator */}
                <View
                    className="flex-row items-center gap-1.5 px-2 py-1 rounded-full bg-black/5"
                    style={{ backgroundColor: theme.surfaceAlt }}
                >
                    <View className="w-1.5 h-1.5 rounded-full bg-green-500" />
                    <Text className="text-[10px] uppercase tracking-wider font-bold" style={{ color: theme.textDark, fontFamily: theme.font.bold }}>
                        {t('Live Sync')}
                    </Text>
                </View>

                <Pressable
                    onPress={openDetails}
                    accessibilityRole="button"
                    accessibilityLabel={t('View subscription details')}
                    className={`rounded-lg flex-row items-center gap-1.5 border ${isSheet ? 'px-5 py-2.5' : 'px-4 py-2'}`}
                    style={{ borderColor: statusBorder, backgroundColor: theme.surface }}
                >
                    <Ionicons name="list" size={14} color={theme.text} />
                    <Text className="text-xs uppercase tracking-wider font-bold" style={{ color: theme.text, fontFamily: theme.font.bold }}>
                        {t('Details')}
                    </Text>
                </Pressable>

                {isSyncing ? (
                    <ActivityIndicator size="small" color={theme.primary} />
                ) : (
                    <Pressable
                        onPress={() => {
                            if (isSheet) setIsBottomSheetOpen(false);
                            setIsRenewModalVisible(true);
                        }}
                        className={`rounded-lg flex-row items-center shadow-sm ${isSheet ? 'px-6 py-2.5' : 'px-5 py-2'}`}
                        style={{ backgroundColor: isActive ? theme.primary : C.dangerFill }}
                    >
                        <Text className="text-xs uppercase tracking-wider font-bold text-white" style={{ fontFamily: theme.font.bold }}>
                            {t('Renew Now')}
                        </Text>
                    </Pressable>
                )}
            </View>
        </View>
    );

    return (
        <>
            {/* ─────────────────────────────────────────────────────────────
                DESKTOP VIEW (Full Width Banner)
            ───────────────────────────────────────────────────────────── */}
            {!isMobile && (
                <View
                    className="w-full border-b"
                    style={{ backgroundColor: statusBg, borderBottomColor: statusBorder }}
                >
                    <View className="w-full px-4 py-3">
                        <BannerContent />
                    </View>
                </View>
            )}

            {/* ─────────────────────────────────────────────────────────────
                MOBILE VIEW (Slim Bar + Bottom Sheet)
            ───────────────────────────────────────────────────────────── */}
            {isMobile && (
                <Pressable
                    onPress={() => setIsBottomSheetOpen(true)}
                    className="w-full border-b px-4 py-2.5 flex-row items-center justify-between gap-3"
                    style={{ backgroundColor: statusBg, borderBottomColor: statusBorder }}
                >
                    <View className="flex-row items-center gap-2">
                        <Ionicons
                            name={isActive ? "checkmark-circle" : "alert-circle"}
                            size={18}
                            color={statusColor}
                        />
                        <Text className="font-bold text-xs" style={{ color: theme.text, fontFamily: theme.font.bold }}>
                            {t('Subscription')} {isActive ? t('Active · {daysLeft} {value}', { daysLeft, value: daysLeft === 1 ? t('day') : t('days') }) : t('Expired')}
                        </Text>
                    </View>
                    <Text className="text-[11px] font-bold uppercase tracking-wider" style={{ color: statusColor, fontFamily: theme.font.bold }}>
                        {t('View Details')}
                    </Text>
                </Pressable>
            )}

            {/* Mobile Bottom Sheet Modal */}
            {isMobile && (
                <FloatingSheet
                    visible={isBottomSheetOpen}
                    onClose={() => setIsBottomSheetOpen(false)}
                    panelStyle={{ borderColor: theme.border, borderWidth: 1 }}
                >
                    {/* Drag Handle */}
                    <View className="items-center py-3">
                        <View className="w-10 h-1 rounded-full" style={{ backgroundColor: theme.border }} />
                    </View>

                    {/* Content */}
                    <View className="px-5 pb-6">
                        <BannerContent isSheet />
                    </View>
                </FloatingSheet>
            )}

            {/* ─────────────────────────────────────────────────────────────
                SHARED MODAL (Renew Form)
            ───────────────────────────────────────────────────────────── */}
            <SubscriptionFormModal
                visible={isRenewModalVisible}
                onClose={() => setIsRenewModalVisible(false)}
                onSuccess={() => {
                    setIsRenewModalVisible(false);
                    // The WebSocket will catch this and update the banner automatically, 
                    // but we call forceRefresh just in case the WS is momentarily disconnected.
                    forceRefresh();
                }}
            />
        </>
    );
}

const styles = StyleSheet.create({
    overlay: {
        flex: 1,
        backgroundColor: 'rgba(0,0,0,0.5)',
    },
    sheetContainer: {
        position: 'absolute',
        bottom: 0,
        left: 0,
        right: 0,
        borderTopLeftRadius: 24,
        borderTopRightRadius: 24,
        // Remove bottom corners for a flush bottom fit
        borderBottomLeftRadius: 0,
        borderBottomRightRadius: 0,
    },
});
