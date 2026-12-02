// components/admin/jambopay/TillPayoutsPanel.tsx
//
// System super admin (JamboPay screen): what the WaziPOS system till owes and how it is being
// paid. Every pay-in lands in the till; the payout ledger splits it into one payout per payee
// (to their payout account), sent from the till by the payout job and released with the
// till's PIN (WAZIPOS_SYSTEM_TILL_PIN). Here the admin can:
//   * Pay out now        run the payout job at once (instead of waiting up to 2 minutes);
//   * Retry / Check      a failed payout is sent again; one being paid is checked with JamboPay;
//   * Retry all failed   every failed payout is sent again.
// Backend: payments/utils/till_payouts_admin.py (superuser only).

import jambopayAccountsApi, { errorOf, isOk, type TillPayout, type TillPayouts, type TillSetupCheck } from '@/api/jambopayAccountsApi';
import { formatDateTime, useListTokens } from '@/components/common/listScreen';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from 'expo-router';
import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';

const RED = '#f43f5e';
const GREEN = '#10b981';
const AMBER = '#f59e0b';
const BLUE = '#3b82f6';

const FILTERS: { key: string; label: string }[] = [
    { key: 'OPEN', label: 'To pay' },
    { key: 'FAILED', label: 'Failed' },
    { key: 'PROCESSING', label: 'Being paid' },
    { key: 'NO_ACCOUNT', label: 'No account' },
    { key: 'PAID', label: 'Paid' },
];
const STATUS_COLOR: Record<string, string> = { DUE: BLUE, PROCESSING: AMBER, PAID: GREEN, FAILED: RED, NO_ACCOUNT: AMBER };

const money = (v: unknown) => `KES ${Number(v || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export default function TillPayoutsPanel() {
    const { theme, border, chipBg } = useListTokens();
    const [status, setStatus] = useState('OPEN');
    const [data, setData] = useState<TillPayouts | null>(null);
    const [loading, setLoading] = useState(false);
    const [busy, setBusy] = useState<string | null>(null); // 'NOW' | 'ALL' | row id
    const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
    const [setup, setSetup] = useState<TillSetupCheck | null>(null);

    const checkSetup = async () => {
        setBusy('SETUP');
        setSetup(null);
        setMessage(null);
        try {
            const res: any = await jambopayAccountsApi.checkTillSetup();
            if (isOk(res)) setSetup(res.data.till_setup);
            else setMessage({ ok: false, text: errorOf(res, 'Could not check the till setup.') });
        } catch (e: any) {
            setMessage({ ok: false, text: e?.message || 'Could not reach the server.' });
        } finally {
            setBusy(null);
        }
    };

    const load = useCallback(async () => {
        setLoading(true);
        try {
            const res: any = await jambopayAccountsApi.getTillPayouts(status);
            if (isOk(res)) setData(res.data.till_payouts);
            else setMessage({ ok: false, text: errorOf(res, 'Could not load payouts.') });
        } catch (e: any) {
            setMessage({ ok: false, text: e?.message || 'Could not reach the server.' });
        } finally {
            setLoading(false);
        }
    }, [status]);

    useFocusEffect(
        useCallback(() => {
            void load();
        }, [load]),
    );

    // While anything is due or being paid, follow it every 20 s.
    const inFlight = !!data && ((data.summary.DUE?.count ?? 0) > 0 || (data.summary.PROCESSING?.count ?? 0) > 0);
    useEffect(() => {
        if (!inFlight) return;
        const t = setInterval(() => void load(), 20_000);
        return () => clearInterval(t);
    }, [inFlight, load]);

    const act = async (key: string, call: () => Promise<any>) => {
        setBusy(key);
        setMessage(null);
        try {
            const res: any = await call();
            if (isOk(res)) {
                setData(res.data.till_payouts);
                setMessage({ ok: true, text: res.data.response_message || 'Done' });
            } else setMessage({ ok: false, text: errorOf(res, 'Not done.') });
        } catch (e: any) {
            setMessage({ ok: false, text: e?.message || 'Could not reach the server.' });
        } finally {
            setBusy(null);
        }
    };

    const s = data?.summary ?? {};
    const owed = ['DUE', 'PROCESSING', 'NO_ACCOUNT', 'FAILED'].reduce((t, k) => t + Number(s[k]?.amount || 0), 0);
    const failed = s.FAILED?.count ?? 0;

    return (
        <View className="rounded-2xl p-4" style={{ borderWidth: 1, borderColor: border, backgroundColor: theme.panel, gap: 10 }}>
            <View className="flex-row items-center flex-wrap gap-2">
                <Ionicons name="arrow-redo-outline" size={18} color={theme.primary} />
                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15, flex: 1 }}>Payouts from the system till</Text>
                {loading ? <ActivityIndicator size="small" color={theme.primary} /> : null}
            </View>
            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12 }}>
                Every pay-in is split into payouts to each payee's payout account, sent from till {data?.till ?? '—'} and released with the till's PIN.
                Payouts run every 2 minutes and whenever this screen opens; use Pay out now to run them at once.
            </Text>

            {/* Totals */}
            <View className="flex-row flex-wrap gap-2">
                <Figure label="Still owed" value={money(owed)} strong theme={theme} border={border} />
                <Figure label="Due" value={`${s.DUE?.count ?? 0} · ${money(s.DUE?.amount)}`} theme={theme} border={border} />
                <Figure label="Being paid" value={`${s.PROCESSING?.count ?? 0} · ${money(s.PROCESSING?.amount)}`} theme={theme} border={border} />
                <Figure label="Failed" value={`${failed} · ${money(s.FAILED?.amount)}`} tone={failed ? RED : undefined} theme={theme} border={border} />
                <Figure label="No payout account" value={`${s.NO_ACCOUNT?.count ?? 0} · ${money(s.NO_ACCOUNT?.amount)}`} theme={theme} border={border} />
            </View>

            {/* Actions */}
            <View className="flex-row flex-wrap gap-2">
                <Button label="Pay out now" icon="flash-outline" busy={busy === 'NOW'} disabled={!!busy} onPress={() => act('NOW', () => jambopayAccountsApi.payOutNow(status))} color={theme.primary} theme={theme} />
                <Button
                    label={`Retry all failed${failed ? ` (${failed})` : ''}`}
                    icon="refresh-outline"
                    busy={busy === 'ALL'}
                    disabled={!!busy || !failed}
                    onPress={() => act('ALL', () => jambopayAccountsApi.retryAllFailed(status))}
                    color={RED}
                    theme={theme}
                    outline
                />
            </View>
            <Button label="Check till setup" icon="medkit-outline" busy={busy === 'SETUP'} disabled={!!busy} onPress={checkSetup} color={theme.textDark} theme={theme} outline />
            {message ? <Text style={{ color: message.ok ? GREEN : RED, fontFamily: theme.font.semibold, fontSize: 12.5 }}>{message.text}</Text> : null}
            {setup ? <SetupResult setup={setup} /> : null}

            {/* Filter */}
            <View className="flex-row flex-wrap rounded-xl p-1" style={{ backgroundColor: chipBg, alignSelf: 'flex-start' }}>
                {FILTERS.map((f) => (
                    <Pressable key={f.key} onPress={() => setStatus(f.key)} className="px-3 h-8 rounded-lg justify-center" style={{ backgroundColor: status === f.key ? theme.panel : 'transparent' }}>
                        <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 12 }}>{f.label}</Text>
                    </Pressable>
                ))}
            </View>

            {data && data.rows.length === 0 ? (
                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12.5, paddingVertical: 8 }}>
                    {status === 'OPEN' ? 'Nothing owed from the till right now.' : 'No payouts here.'}
                </Text>
            ) : null}
            {(data?.rows ?? []).map((r) => (
                <PayoutRow key={r.id} row={r} busy={busy === r.id} disabled={!!busy} onRetry={() => act(r.id, () => jambopayAccountsApi.retryTillPayout(r.id, status))} />
            ))}
        </View>
    );
}

function PayoutRow({ row, busy, disabled, onRetry }: { row: TillPayout; busy: boolean; disabled: boolean; onRetry: () => void }) {
    const { theme, chipBg } = useListTokens();
    const color = STATUS_COLOR[row.status] ?? theme.textDark;
    const action = row.status === 'FAILED' ? 'Retry' : row.status === 'PROCESSING' ? 'Check' : row.status === 'DUE' ? 'Send now' : null;
    return (
        <View className="rounded-xl px-3 py-2.5" style={{ backgroundColor: chipBg, gap: 4 }}>
            <View className="flex-row items-center gap-2">
                <View className="flex-1 min-w-0">
                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 13 }} numberOfLines={1}>
                        {row.payee ?? 'Unknown payee'} <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 11.5 }}>· {row.payee_kind_label}</Text>
                    </Text>
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 11.5 }} numberOfLines={1} selectable>
                        {row.order_reference}
                        {row.account ? ` · to ${row.account}` : ''}
                        {row.psp_reference ? ` · JamboPay ref ${row.psp_reference}` : ''}
                    </Text>
                </View>
                <View style={{ alignItems: 'flex-end' }}>
                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{money(row.amount)}</Text>
                    <Text style={{ color, fontFamily: theme.font.bold, fontSize: 11 }}>{row.status_label}</Text>
                </View>
            </View>
            {row.note ? (
                <Text style={{ color: row.status === 'FAILED' ? RED : theme.textDark, fontFamily: theme.font.medium, fontSize: 11.5 }} selectable>
                    {row.note}
                </Text>
            ) : null}
            <View className="flex-row items-center gap-2">
                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 11, flex: 1 }}>
                    {row.paid_at ? `Paid ${formatDateTime(row.paid_at)}` : row.due_at ? `Due since ${formatDateTime(row.due_at)}` : ''}
                </Text>
                {action ? (
                    <Pressable onPress={onRetry} disabled={disabled} className="flex-row items-center gap-1 px-3 h-8 rounded-lg" style={{ borderWidth: 1, borderColor: color, opacity: disabled && !busy ? 0.5 : 1 }}>
                        {busy ? <ActivityIndicator size="small" color={color} /> : <Ionicons name={row.status === 'PROCESSING' ? 'search-outline' : 'refresh-outline'} size={14} color={color} />}
                        <Text style={{ color, fontFamily: theme.font.bold, fontSize: 12 }}>{action}</Text>
                    </Pressable>
                ) : null}
            </View>
        </View>
    );
}

function SetupResult({ setup }: { setup: TillSetupCheck }) {
    const { theme, chipBg } = useListTokens();
    const failed = setup.checks.some((c) => c.ok === false);
    return (
        <View className="rounded-xl px-3 py-2.5" style={{ backgroundColor: chipBg, gap: 6 }}>
            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 13 }}>Till setup</Text>
            {setup.checks.map((c) => (
                <View key={c.key} className="flex-row items-start gap-2">
                    <Ionicons
                        name={c.ok === true ? 'checkmark-circle' : c.ok === false ? 'close-circle' : 'help-circle'}
                        size={16}
                        color={c.ok === true ? GREEN : c.ok === false ? RED : AMBER}
                        style={{ marginTop: 1 }}
                    />
                    <View className="flex-1">
                        <Text style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 12.5 }}>{c.label}</Text>
                        {c.detail ? (
                            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 11.5 }} selectable>
                                {c.detail}
                            </Text>
                        ) : null}
                    </View>
                </View>
            ))}
            <Text style={{ color: failed ? RED : theme.text, fontFamily: theme.font.bold, fontSize: 12.5, marginTop: 2 }} selectable>
                {setup.verdict}
            </Text>
        </View>
    );
}

function Figure({ label, value, strong, tone, theme, border }: { label: string; value: string; strong?: boolean; tone?: string; theme: any; border: string }) {
    return (
        <View className="rounded-xl px-3 py-2" style={{ borderWidth: 1, borderColor: border, minWidth: 140, flexGrow: 1 }}>
            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 11 }}>{label}</Text>
            <Text style={{ color: tone ?? theme.text, fontFamily: theme.font.bold, fontSize: strong ? 16 : 13 }}>{value}</Text>
        </View>
    );
}

function Button({
    label, icon, onPress, busy, disabled, color, theme, outline,
}: { label: string; icon: any; onPress: () => void; busy: boolean; disabled: boolean; color: string; theme: any; outline?: boolean }) {
    return (
        <Pressable
            onPress={onPress}
            disabled={disabled}
            className="flex-row items-center gap-2 px-4 h-10 rounded-xl"
            style={{ backgroundColor: outline ? 'transparent' : color, borderWidth: outline ? 1.5 : 0, borderColor: color, opacity: disabled && !busy ? 0.45 : 1 }}
            accessibilityRole="button"
        >
            {busy ? <ActivityIndicator size="small" color={outline ? color : '#fff'} /> : <Ionicons name={icon} size={16} color={outline ? color : '#fff'} />}
            <Text style={{ color: outline ? color : '#fff', fontFamily: theme.font.bold, fontSize: 13 }}>{label}</Text>
        </Pressable>
    );
}
