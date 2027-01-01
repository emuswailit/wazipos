// components/account/ShopStatusCard.tsx
//
// The business's own switches (backend core/shop_status.py):
//   Open today  off = closed for the day: buyers can't place orders (shop, B2B, food)
//               until tomorrow, when it opens again by itself. Staff can still sell.
//   Deliveries  off = buyers are offered pickup only; paid deliveries still go out.
//               With no active delivery persons of its own the business is pickup only
//               whatever the switch says (has_delivery_persons): link to Delivery team.
// Everyone in the business sees them; its admins change them.

import { C } from '@/utils/looks';
import verifyApi from '@/api/verifyApi';
import { useListTokens } from '@/components/common/listScreen';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Switch, Text, TextInput, View } from 'react-native';
import { t } from '@/utils/i18n';

type ShopStatus = { open_today: boolean; delivery_enabled: boolean; takes_delivery: boolean; has_delivery_persons?: boolean; closed_note: string };

const ok = (res: any) => res?.ok && res.data?.response_code === 0;
const errorOf = (res: any, fallback: string) => {
    const e = res?.data?.errors;
    return (Array.isArray(e) ? e[0] : null) || res?.data?.response_message || fallback;
};

export default function ShopStatusCard({ style }: { style?: object }) {
    const { theme, cardBorder } = useListTokens();
    const [s, setS] = useState<ShopStatus | null>(null);
    const [busy, setBusy] = useState<string | null>(null);
    const [note, setNote] = useState('');
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        verifyApi
            .shopStatus()
            .then((res: any) => {
                if (ok(res)) {
                    setS(res.data.shop);
                    setNote(res.data.shop?.closed_note ?? '');
                }
            })
            .catch(() => undefined);
    }, []);

    const save = async (key: string, data: Record<string, any>) => {
        setBusy(key);
        setError(null);
        const res: any = await verifyApi.setShopStatus(data).catch(() => null);
        setBusy(null);
        if (ok(res)) setS(res.data.shop);
        else setError(errorOf(res, t("Not changed. Try again.")));
    };

    if (!s) return null; // not in a business

    const row = (key: string, icon: keyof typeof Ionicons.glyphMap, title: string, hint: string, value: boolean, onChange: (v: boolean) => void, color: string) => (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <View style={{ width: 38, height: 38, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: `${color}1f` }}>
                <Ionicons name={icon} size={19} color={color} />
            </View>
            <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15 }}>{title}</Text>
                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5, marginTop: 2 }}>{hint}</Text>
            </View>
            {busy === key ? <ActivityIndicator color={theme.primary} /> : <Switch value={value} onValueChange={onChange} trackColor={{ true: C.strong }} />}
        </View>
    );

    return (
        <View style={[{ marginTop: 16, padding: 16, borderRadius: 16, borderWidth: 1, gap: 14, borderColor: cardBorder, backgroundColor: theme.panel }, style]}>
            {row(
                'open',
                s.open_today ? 'storefront-outline' : 'moon-outline',
                s.open_today ? 'Open today' : 'Closed today',
                s.open_today ? t("Buyers can order from you. Switch off to close for the rest of today.") : t("Buyers can’t order until tomorrow, when you open again by yourself. Your staff can still sell."),
                s.open_today,
                (v) => void save('open', { open_today: v, ...(v ? {} : { closed_note: note }) }),
                s.open_today ? C.strong : C.quiet,
            )}
            {!s.open_today ? (
                <TextInput
                    value={note}
                    onChangeText={setNote}
                    onEndEditing={() => void save('note', { closed_note: note })}
                    placeholder={t('Why, for buyers (optional) — e.g. stock taking')}
                    placeholderTextColor={theme.textDark}
                    maxLength={200}
                    style={{ borderWidth: 1, borderColor: cardBorder, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 0, height: 42, color: theme.text, fontFamily: theme.font.medium, fontSize: 14.5 }}
                />
            ) : null}
            {row(
                'delivery',
                'bicycle-outline',
                s.delivery_enabled ? t("Deliveries on") : t("Deliveries off"),
                s.delivery_enabled
                    ? t("Buyers can choose delivery when a delivery person is available. Switch off for pickup only.")
                    : t("Buyers can only collect. Deliveries already paid for still go out."),
                s.delivery_enabled,
                (v) => void save('delivery', { delivery_enabled: v }),
                s.delivery_enabled ? C.strong : C.subtle,
            )}
            {s.has_delivery_persons === false ? (
                <Text
                    onPress={() => router.push('/deliveryTeam?tab=deliveryTeam' as any)}
                    style={{ color: C.quiet, fontFamily: theme.font.bold, fontSize: 13 }}
                >
                    {t('Pickup only: you have no delivery persons yet. Invite riders near you under Deliveries → Delivery team.')}
                </Text>
            ) : null}
            {error ? <Text style={{ color: C.danger, fontFamily: theme.font.medium, fontSize: 13 }}>{error}</Text> : null}
        </View>
    );
}
