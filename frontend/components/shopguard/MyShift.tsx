// components/shopguard/MyShift.tsx
//
// Staff: clock in when you start (your location is checked against the shop's),
// clock out when you finish by counting the cash drawer. What the system expects is
// shown only after you've entered what you counted.
// Also your sales commission this month and last month (if the owner set one).

import { C } from '@/utils/looks';
import { apiError, isOk } from '@/api/deliveriesApi';
import shopGuardApi, { type CommissionStatement, type Shift } from '@/api/shopGuardApi';
import { SheetButton, useListTokens } from '@/components/admin/kit';
import { formatKES } from '@/components/admin/subscriptionPayments/subscriptionPaymentsConfig';
import { Ionicons } from '@expo/vector-icons';
import { getDeviceLocation, openLocationSettings } from '@/utils/deviceLocation';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import React, { useCallback, useState } from 'react';
import { ActivityIndicator, Alert, Platform, RefreshControl, ScrollView, Text, TextInput, View } from 'react-native';
import { t as tx } from '@/utils/i18n';
import { since } from './shiftTime';

/**
 * Where the till is, for the shift record. Location off / refused / on a computer: explain how
 * to fix it (Open settings on phones, use a phone on web) and ask whether to go on without it —
 * the owner is alerted when someone clocks in or out without sharing their location.
 */
async function here(what: 'clock in' | 'clock out'): Promise<{ latitude: number; longitude: number } | null | 'cancel'> {
    const r = await getDeviceLocation({ purpose: tx("{what} at the shop", { what }), accuracy: 'high' });
    if (r.ok) return { latitude: r.coords.latitude, longitude: r.coords.longitude };
    const question = tx("{message}\n\n{value} without your location? The owner will be told.", { message: r.message, value: what === 'clock in' ? 'Clock in' : 'Clock out' });
    if (Platform.OS === 'web') return typeof window !== 'undefined' && window.confirm(question) ? null : 'cancel';
    return new Promise((resolve) =>
        Alert.alert(tx('Location needed'), question, [
            ...(r.canOpenSettings ? [{ text: tx('Open settings'), onPress: () => { openLocationSettings(); resolve('cancel' as const); } }] : []),
            { text: tx('Cancel'), style: 'cancel' as const, onPress: () => resolve('cancel' as const) },
            { text: tx("{value} anyway", { value: what === 'clock in' ? 'Clock in' : 'Clock out' }), style: 'destructive' as const, onPress: () => resolve(null) },
        ]),
    );
}

export default function MyShift() {
    const { theme, border, chipBg } = useListTokens();
    // Sent here to clock in from New sale / Customer orders: go back there afterwards.
    const { back } = useLocalSearchParams<{ back?: string }>();
    const [shift, setShift] = useState<Shift | null>(null);
    const [canClock, setCanClock] = useState(false);
    const [loaded, setLoaded] = useState(false);
    const [refreshing, setRefreshing] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [float_, setFloat] = useState('');
    const [counted, setCounted] = useState('');
    const [note, setNote] = useState('');
    const [closed, setClosed] = useState<Shift | null>(null);
    const [commission, setCommission] = useState<CommissionStatement[]>([]);

    const load = useCallback(async () => {
        setRefreshing(true);
        try {
            const [s, c]: any[] = await Promise.all([shopGuardApi.getMyShift(), shopGuardApi.getMyCommission()]);
            if (isOk(s)) {
                setShift(s.data.data.shift);
                setCanClock(!!s.data.data.can_clock_in);
            }
            if (isOk(c)) setCommission(c.data.statements ?? []);
        } finally {
            setLoaded(true);
            setRefreshing(false);
        }
    }, []);
    useFocusEffect(useCallback(() => { void load(); }, [load]));

    const clockIn = async () => {
        setBusy(true);
        setError(null);
        try {
            const at = await here('clock in');
            if (at === 'cancel') return;
            const res: any = await shopGuardApi.clockIn({ ...(at ?? {}), ...(float_.trim() ? { opening_float: float_.trim() } : {}) });
            if (isOk(res)) {
                setShift(res.data.shift);
                setClosed(null);
                setFloat('');
                if (back && router.canGoBack()) router.back();
            } else setError(apiError(res, tx("Could not clock in.")));
        } finally {
            setBusy(false);
        }
    };

    const clockOut = async () => {
        if (!shift?.is_owner && counted.trim() === '') return setError(tx('Count the cash in the drawer and enter it.'));
        setBusy(true);
        setError(null);
        try {
            const at = await here('clock out');
            if (at === 'cancel') return;
            const res: any = await shopGuardApi.clockOut({ ...(at ?? {}), ...(counted.trim() ? { counted_cash: counted.trim() } : {}), ...(note.trim() ? { note: note.trim() } : {}) });
            if (isOk(res)) {
                setClosed(res.data.shift);
                setShift(null);
                setCounted('');
                setNote('');
            } else setError(apiError(res, tx("Could not clock out.")));
        } finally {
            setBusy(false);
        }
    };

    const input = (value: string, onChange: (t: string) => void, placeholder: string, numeric = true) => (
        <TextInput
            value={value}
            onChangeText={(t) => onChange(numeric ? t.replace(/[^0-9.]/g, '') : t)}
            placeholder={placeholder}
            placeholderTextColor={theme.textDark}
            keyboardType={numeric ? 'decimal-pad' : 'default'}
            style={{ height: 46, paddingHorizontal: 12, borderRadius: 12, borderWidth: 1, borderColor: border, color: theme.text, fontFamily: theme.font.bold, fontSize: numeric ? 17 : 14 }}
        />
    );
    const variance = closed?.cash_variance != null ? Number(closed.cash_variance) : null;

    return (
        <ScrollView
            style={{ flex: 1, backgroundColor: theme.background }}
            contentContainerStyle={{ padding: 16, gap: 12, maxWidth: 620, width: '100%', alignSelf: 'center' }}
            refreshControl={<RefreshControl refreshing={refreshing} onRefresh={load} tintColor={theme.primary} />}
        >
            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 24 }}>{tx('My shift')}</Text>
            {!loaded ? <ActivityIndicator color={theme.primary} /> : null}
            {loaded && !canClock ? (
                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium }}>{tx('Only the shop\'s staff clock in here.')}</Text>
            ) : null}

            {loaded && canClock && shift ? (
                <View style={{ padding: 14, gap: 10, borderRadius: 16, borderWidth: 1, borderColor: C.a(C.strong, 0.33), backgroundColor: C.a(C.strong, 0.06) }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                        <Ionicons name="time-outline" size={20} color={C.strong} />
                        <Text style={{ flex: 1, color: theme.text, fontFamily: theme.font.bold, fontSize: 15 }}>{tx('On shift for {since}', { since: since(shift.clock_in_at) })}</Text>
                    </View>
                    {shift.in_inside === false ? (
                        <Text style={{ color: C.quiet, fontFamily: theme.font.medium, fontSize: 13 }}>{tx('You clocked in {in_distance_m} m from the shop; the owner was told.', { in_distance_m: shift.in_distance_m?.toLocaleString() })}</Text>
                    ) : null}
                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{tx('Finishing? Count the cash in the drawer first.')}</Text>
                    {input(counted, setCounted, shift.is_owner ? tx("Cash counted (optional)") : tx("Cash you counted (KES)"))}
                    {input(note, setNote, 'Note (optional)', false)}
                    <SheetButton label={tx('Clock out')} icon="log-out-outline" onPress={clockOut} loading={busy} grow />
                </View>
            ) : null}

            {loaded && canClock && !shift ? (
                <View style={{ padding: 14, gap: 10, borderRadius: 16, borderWidth: 1, borderColor: border, backgroundColor: theme.panel }}>
                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15 }}>{tx('Not on shift')}</Text>
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5 }}>
                        {tx('Clock in when you start. Your location is checked against the shop\'s.')}
                    </Text>
                    {input(float_, setFloat, tx("Cash already in the drawer (float), if any"))}
                    <SheetButton label={tx('Clock in')} icon="log-in-outline" onPress={clockIn} loading={busy} grow />
                </View>
            ) : null}

            {closed ? (
                <View style={{ padding: 14, gap: 4, borderRadius: 16, borderWidth: 1, borderColor: border, backgroundColor: chipBg }}>
                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15 }}>{tx('Shift closed')}</Text>
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5 }}>{tx('{value} sale(s) · {kES} · cash recorded {kES2}', { value: closed.sales_count ?? 0, kES: formatKES(closed.sales_total ?? '0'), kES2: formatKES(closed.expected_cash ?? '0') })}
                        {closed.counted_cash != null ? tx(' · you counted {counted_cash}', { counted_cash: formatKES(closed.counted_cash) }) : ''}
                    </Text>
                    {variance !== null && closed.counted_cash != null ? (
                        <Text style={{ color: variance === 0 ? C.strong : variance < 0 ? C.danger : C.quiet, fontFamily: theme.font.bold, fontSize: 14 }}>
                            {variance === 0 ? tx('Cash balances') : tx('{value} by {variance}', { value: variance < 0 ? tx('Short') : tx('Over'), variance: formatKES(String(Math.abs(variance))) })}
                        </Text>
                    ) : null}
                </View>
            ) : null}
            {error ? <Text style={{ color: C.danger, fontFamily: theme.font.medium, fontSize: 13.5 }}>{error}</Text> : null}

            {commission.some((c) => Number(c.rate_percent) > 0 || Number(c.sales_total) > 0) ? (
                <View style={{ gap: 6 }}>
                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 16, marginTop: 6 }}>{tx('My commission')}</Text>
                    {commission.map((c) => (
                        <View key={c.period} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, padding: 12, borderRadius: 12, borderWidth: 1, borderColor: border, backgroundColor: theme.panel }}>
                            <View style={{ flex: 1 }}>
                                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14.5 }}>{c.period}</Text>
                                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>{tx('{sales_count} sale(s) · {sales_total} · {rate_percent}%', { sales_count: c.sales_count, sales_total: formatKES(c.sales_total), rate_percent: Number(c.rate_percent) })}
                                    {Number(c.monthly_target) ? tx(' above {monthly_target}', { monthly_target: formatKES(c.monthly_target) }) : ''}
                                </Text>
                            </View>
                            <View style={{ alignItems: 'flex-end' }}>
                                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15 }}>{formatKES(c.amount)}</Text>
                                <Text style={{ color: c.paid ? C.strong : theme.textDark, fontFamily: theme.font.medium, fontSize: 12.5 }}>{c.paid ? tx('Paid') : tx('So far')}</Text>
                            </View>
                        </View>
                    ))}
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>
                        {tx('Every sale you record on the till counts. Sales not on the till don\'t.')}
                    </Text>
                    {commission.length && !commission[0].has_payout_account ? (
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, padding: 10, borderRadius: 12, backgroundColor: C.a(C.quiet, 0.08) }}>
                            <Text style={{ flex: 1, color: theme.text, fontFamily: theme.font.medium, fontSize: 13.5 }}>{tx('Add a payout account so your commission can be paid to you.')}</Text>
                            <SheetButton label={tx('Add')} variant="secondary" onPress={() => router.push('/myPayoutAccounts' as any)} />
                        </View>
                    ) : null}
                </View>
            ) : null}
        </ScrollView>
    );
}
