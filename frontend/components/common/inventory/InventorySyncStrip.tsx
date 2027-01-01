// components/common/inventory/InventorySyncStrip.tsx
//
// Where the inventory on screen stands with the server, at a glance:
//   live · syncing · offline (changes kept on this device) · N changes waiting ·
//   a push the server refused — with "Sync now" when it can help.

import { C } from '@/utils/looks';
import { useListTokens } from '@/components/common/listScreen';
import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { t } from '@/utils/i18n';

type Props = {
    online: boolean;
    live: boolean;
    syncing: boolean;
    /** Local stock changes (new / edited receipts) not yet on the server. */
    pending: number;
    error?: string | null;
    lastSynced?: string | null;
    onSync: () => void;
};

export function InventorySyncStrip({ online, live, syncing, pending, error, lastSynced, onSync }: Props) {
    const { theme } = useListTokens();

    let tone = C.strong;
    let icon: keyof typeof Ionicons.glyphMap = 'radio-outline';
    let title = t('Live');
    let detail = lastSynced ? t("Up to date · {lastSynced}", { lastSynced }) : t("Stock updates arrive as they happen");

    if (!online) {
        tone = C.quiet;
        icon = 'cloud-offline-outline';
        title = 'Offline';
        detail = pending
            ? t("{pending} change{value} saved on this device — they sync when you're back online", { pending, value: pending === 1 ? '' : 's' })
            : t("Showing stock saved on this device. Changes you make sync when you're back online");
    } else if (syncing) {
        tone = C.strong;
        icon = 'sync-outline';
        title = 'Syncing…';
        detail = pending ? t("Sending {pending} change{value}", { pending, value: pending === 1 ? '' : 's' }) : t("Fetching the latest stock");
    } else if (error) {
        tone = C.danger;
        icon = 'alert-circle-outline';
        title = t("Sync problem");
        detail = error;
    } else if (pending) {
        tone = C.quiet;
        icon = 'cloud-upload-outline';
        title = t("{pending} change{value} waiting to sync", { pending, value: pending === 1 ? '' : 's' });
        detail = t("They are saved on this device");
    } else if (!live) {
        tone = C.quiet;
        icon = 'time-outline';
        title = 'Connecting…';
        detail = lastSynced ? t("Last synced {lastSynced}", { lastSynced }) : t("Showing stock saved on this device");
    }

    const canSync = online && !syncing && (pending > 0 || !!error || !live);

    return (
        <View
            accessibilityRole={!online || error ? 'alert' : undefined}
            className="flex-row items-center rounded-2xl px-3.5 py-2.5"
            style={{ backgroundColor: `${tone}14`, borderWidth: 1, borderColor: `${tone}55`, gap: 10 }}
        >
            <View className="w-8 h-8 rounded-full items-center justify-center" style={{ backgroundColor: `${tone}22` }}>
                {syncing ? <ActivityIndicator size="small" color={tone} /> : <Ionicons name={icon} size={17} color={tone} />}
            </View>
            <View className="flex-1 min-w-0">
                <Text style={{ color: tone, fontFamily: theme.font.bold, fontSize: 14 }} numberOfLines={1}>
                    {title}
                </Text>
                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }} numberOfLines={2}>
                    {detail}
                </Text>
            </View>
            {canSync ? (
                <Pressable onPress={onSync} className="flex-row items-center gap-1.5 px-3 h-8 rounded-xl" style={{ backgroundColor: theme.primary }}>
                    <Ionicons name="sync" size={14} color="#fff" />
                    <Text style={{ color: '#fff', fontFamily: theme.font.bold, fontSize: 13 }}>{t('Sync now')}</Text>
                </Pressable>
            ) : null}
        </View>
    );
}
