// components/billing/TokenBanner.tsx — slim status bar for business staff. Token details
// (balance, low, top up) are for the owner and admins only; other staff see just the shop and,
// when selling is paused, a polite "contact your business admin" (no link to Billing).
// (replaces the
// monthly SubscriptionBanner). Shows only when there is something to know:
// awaiting approval, welcome tokens left, tokens low / empty / till paused.
// Always leads with the current shop (name · type) so staff know which business they're in;
// with no billing message the bar shows the shop alone. Taps open Billing. Last copy is kept on the device so it shows offline too.

import billingApi, { type BillingStatus } from '@/api/billingApi';
import { useAuth } from '@/context/AuthContext';
import { useTokenState } from '@/hooks/useTokenLink';
import { displayName } from '@/utils/displayName';
import { isServerOk } from '@/utils/serverResponse';
import AsyncStorage from '@/utils/scopedAsyncStorage';
import { router } from 'expo-router';
import { AlertTriangle, ChevronRight, Clock, Coins, Gift, Store, X } from 'lucide-react-native';
import React, { useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { t as tx } from '@/utils/i18n';

const CACHE = 'wazipos_billing_v1';
const NO_BILLING = new Set(['', 'Default', 'Bank', 'Insurance', 'Telco']);

/** "PharmaceuticalRetailer" -> "Pharmaceutical Retailer" */
const typeLabel = (t: string) => t.replace(/([a-z])([A-Z])/g, '$1 $2').trim();

export function TokenBanner() {
    const { theme, user } = useAuth() as any;
    const [s, setS] = useState<BillingStatus | null>(null);
    const [hidden, setHidden] = useState(false);
    const entityType: string = user?.entity_type || '';
    const live_ = useTokenState();
    const canOperateNow = live_?.can_operate; // tokens bought or run out: ask again at once
    const waiting = (live_?.devices ?? []).reduce((n, d) => n + d.total, 0);
    const applies = !!user && !NO_BILLING.has(entityType);

    useEffect(() => {
        if (!applies) return;
        let live = true;
        const pull = async () => {
            const res: any = await billingApi.status().catch(() => null);
            if (live && isServerOk(res)) {
                setS(res.data.billing);
                AsyncStorage.setItem(CACHE, JSON.stringify(res.data.billing)).catch(() => undefined);
            }
        };
        AsyncStorage.getItem(CACHE)
            .then((raw) => {
                if (raw && live) setS((cur) => cur ?? JSON.parse(raw));
            })
            .catch(() => undefined);
        void pull();
        const t = setInterval(() => void pull(), 5 * 60 * 1000);
        return () => {
            live = false;
            clearInterval(t);
        };
    }, [applies, user?.entity, canOperateNow]);

    if (!applies) return null;
    // Billing status for another business (cached from before a switch) is ignored.
    const status = s && s.entity?.id === String(user?.entity ?? s.entity?.id) ? s : null;
    const rawTitle: string = user?.entity_title || status?.entity?.title || '';
    const shopTitle = displayName(rawTitle);
    // Server messages quote the name as stored ("TEST BOUTIQUE has no tokens"); show it as in the chip.
    const withShopName = (msg: string) => (rawTitle && rawTitle !== shopTitle ? msg.split(rawTitle).join(shopTitle) : msg);
    const shopType = typeLabel(entityType || status?.entity?.entity_type || '');

    let tone: 'info' | 'success' | 'warning' | 'danger' | null = null;
    let Icon = Coins;
    let text = '';
    const bal = Number(status?.balance) || 0;
    const contactAdmin = !!status?.contact_admin && !status.can_operate;
    const isAdmin = !!status?.is_admin && !contactAdmin;
    if (!status || hidden) {
        // no billing message: shop details only
    } else if (contactAdmin) {
        // Out of tokens, for everyone but the owner and administrator.
        tone = 'danger';
        Icon = AlertTriangle;
        text = status.can_work_offline ? tx('Contact your administrator. Only cash sales, saved on this device, can be made for now.') : tx('Contact your administrator.');
    } else if (!isAdmin) {
        // Staff: no balances or top-up prompts — only a polite note when selling is paused
        // (the server words it: "…please contact your business admin").
        if (!status.can_operate) {
            tone = 'danger';
            Icon = AlertTriangle;
            text = withShopName(status.blocked_reason || tx('Selling is paused for now. Contact your administrator.'));
        }
    } else if (status.mode === 'SETUP') {
        tone = 'info';
        Icon = Clock;
        text = status.approval === 'PENDING' ? tx("Waiting for WaziPOS approval — you get free welcome tokens when approved") : tx("Finish setting up your business and submit it for approval");
    } else if (status.mode === 'TOKENS' && status.can_operate && !status.is_low && Number(status.welcome_left) > 0 && status.welcome_days_left != null) {
        tone = 'success';
        Icon = Gift;
        text = tx("{left} welcome tokens · expire in {value} day{value2} · {orders} orders so far", { left: Number(status.welcome_left).toFixed(0), value: status.welcome_days_left, value2: status.welcome_days_left === 1 ? '' : 's', orders: status.month.orders });
    } else if (status.mode === 'TOKENS') {
        if (!status.can_operate) {
            tone = 'danger';
            Icon = AlertTriangle;
            text = waiting
                ? tx('Out of tokens. {waiting} records wait on staff devices: buy tokens to receive them', { waiting })
                : withShopName(status.blocked_reason || tx("Out of tokens — top up to keep selling"));
        } else if (bal <= 0) {
            tone = 'danger';
            Icon = AlertTriangle;
            text = tx("Out of tokens ({value}) — top up now", { value: bal.toFixed(0) });
        } else if (status.is_low) {
            tone = 'warning';
            text = tx("{value} tokens left — top up soon", { value: bal.toFixed(0) });
        }
    }
    if (!tone && !shopTitle) return null;

    const color = tone === 'danger' ? theme.danger : tone === 'warning' ? theme.warning : tone === 'success' ? theme.success : theme.primary;
    const bg = tone === 'danger' ? theme.dangerSoft : tone === 'warning' ? theme.warningSoft : tone === 'success' ? theme.successSoft : theme.primarySoft;
    const target = status?.mode === 'SETUP' ? '/(tabs)/business' : '/billing';
    const label = [shopTitle && `${shopTitle}${shopType ? ` (${shopType})` : ''}`, text].filter(Boolean).join(' — ');

    return (
        <View style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: bg, paddingHorizontal: 12, paddingVertical: 7, gap: 8 }}>
            <Pressable onPress={() => (isAdmin || status?.mode === 'SETUP' ? router.push(target as any) : undefined)} style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, minWidth: 0 }} accessibilityRole="button" accessibilityLabel={label}>
                {shopTitle ? (
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1, maxWidth: text ? '45%' : '100%' }}>
                        <Store size={15} color={color} />
                        <Text style={{ flexShrink: 1, color, fontSize: 12.5 }} numberOfLines={1}>
                            <Text style={{ fontFamily: theme.font.bold }}>{shopTitle}</Text>
                            {shopType ? <Text style={{ fontFamily: theme.font.regular, opacity: 0.8 }}>{` · ${shopType}`}</Text> : null}
                        </Text>
                    </View>
                ) : null}
                {shopTitle && text ? <View style={{ width: 1, alignSelf: 'stretch', marginVertical: 2, backgroundColor: color, opacity: 0.3 }} /> : null}
                {text ? (
                    <>
                        <Icon size={15} color={color} />
                        <Text style={{ flex: 1, color, fontFamily: theme.font.bold, fontSize: 12.5 }} numberOfLines={2}>
                            {text}
                        </Text>
                    </>
                ) : (
                    <View style={{ flex: 1 }} />
                )}
                <ChevronRight size={15} color={color} />
            </Pressable>
            {live_?.online ? (
                <Pressable
                    onPress={() => router.push('/(tabs)/profile' as any)}
                    accessibilityRole="button"
                    accessibilityLabel={tx('Devices online now: {count}', { count: live_.online.length })}
                    style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 9, paddingVertical: 3, borderRadius: 999, backgroundColor: theme.panel }}
                >
                    <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: theme.success }} />
                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 11.5 }}>{tx('{count} online', { count: live_.online.length })}</Text>
                </Pressable>
            ) : null}
            {tone && tone !== 'danger' ? (
                <Pressable onPress={() => setHidden(true)} hitSlop={10} accessibilityLabel={tx('Hide')}>
                    <X size={14} color={color} />
                </Pressable>
            ) : null}
        </View>
    );
}
