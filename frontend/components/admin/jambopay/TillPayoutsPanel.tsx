// components/admin/jambopay/TillPayoutsPanel.tsx
//
// System super admin (JamboPay screen): what the WaziPOS system till owes and how it is being
// paid. Every pay-in lands in the till; the payout ledger splits it into one payout per payee
// (to their payout account). Since 2026-12-11 nothing leaves the till by itself: each payout is
// released with the OTP JamboPay texts to the till holder's phone. Here the admin can:
//   * Request OTP        one due payout (or "Request OTPs" for the next 10): JamboPay texts a code;
//   * Release            type that code on the payout; Resend OTP starts a fresh attempt;
//   * Check              a payout being paid is checked with JamboPay;
//   * Retry all failed   every failed payout is due again;
//   * Refresh ledger     sweep new pay-ins into payouts and check those being paid.
// Backend: payments/utils/till_payouts_admin.py (superuser only).

import { C } from '@/utils/looks';
import jambopayAccountsApi, { errorOf, isOk, type TillPayout, type TillPayouts, type TillSetupCheck } from '@/api/jambopayAccountsApi';
import { formatDateTime, useListTokens } from '@/components/common/listScreen';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from 'expo-router';
import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, Text, TextInput, View } from 'react-native';
import { t as tx, tr } from '@/utils/i18n';






const FILTERS: { key: string; label: string }[] = [
    { key: 'OPEN', label: 'To pay' },
    { key: 'AWAITING_OTP', label: 'Waiting for OTP' },
    { key: 'FAILED', label: 'Failed' },
    { key: 'PROCESSING', label: 'Being paid' },
    { key: 'NO_ACCOUNT', label: 'No account' },
    { key: 'PAID', label: 'Paid' },
];
const STATUS_COLOR: Record<string, string> = { get DUE() { return C.strong; }, get AWAITING_OTP() { return C.strong; }, get PROCESSING() { return C.quiet; }, get PAID() { return C.strong; }, get FAILED() { return C.danger; }, get NO_ACCOUNT() { return C.quiet; } };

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
            else setMessage({ ok: false, text: errorOf(res, tx("Could not check the till setup.")) });
        } catch (e: any) {
            setMessage({ ok: false, text: e?.message || tx('Could not reach the server.') });
        } finally {
            setBusy(null);
        }
    };

    const load = useCallback(async () => {
        setLoading(true);
        try {
            const res: any = await jambopayAccountsApi.getTillPayouts(status);
            if (isOk(res)) setData(res.data.till_payouts);
            else setMessage({ ok: false, text: errorOf(res, tx("Could not load payouts.")) });
        } catch (e: any) {
            setMessage({ ok: false, text: e?.message || tx('Could not reach the server.') });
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
    const inFlight = !!data && (data.summary.PROCESSING?.count ?? 0) > 0;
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
                setMessage({ ok: true, text: res.data.response_message || tx('Done') });
            } else setMessage({ ok: false, text: errorOf(res, tx("Not done.")) });
        } catch (e: any) {
            setMessage({ ok: false, text: e?.message || tx('Could not reach the server.') });
        } finally {
            setBusy(null);
        }
    };

    const s = data?.summary ?? {};
    const owed = ['DUE', 'AWAITING_OTP', 'PROCESSING', 'NO_ACCOUNT', 'FAILED'].reduce((t, k) => t + Number(s[k]?.amount || 0), 0);
    const failed = s.FAILED?.count ?? 0;

    return (
        <View className="rounded-2xl p-4" style={{ borderWidth: 1, borderColor: border, backgroundColor: theme.panel, gap: 10 }}>
            <View className="flex-row items-center flex-wrap gap-2">
                <Ionicons name="arrow-redo-outline" size={18} color={theme.primary} />
                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15, flex: 1 }}>{tx('Payouts from the system till')}</Text>
                {loading ? <ActivityIndicator size="small" color={theme.primary} /> : null}
            </View>
            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>
                {tx('Older order money WaziPOS still holds is paid to each payee from the account it was collected into (till {value}); agent network commissions, bonuses and stocktaker pay are paid from the WaziPOS collection account, where token payments land. Each payout is released with the OTP JamboPay texts to the holder of the account it leaves: tap Request OTP, then type the code on that payout and Release. Nothing is paid without it.', { value: data?.till ?? '—' })}
            </Text>

            {/* Totals */}
            <View className="flex-row flex-wrap gap-2">
                <Figure label={tx('Still owed')} value={money(owed)} strong theme={theme} border={border} />
                <Figure label={tx('Due')} value={`${s.DUE?.count ?? 0} · ${money(s.DUE?.amount)}`} theme={theme} border={border} />
                <Figure label={tx('Waiting for OTP')} value={`${s.AWAITING_OTP?.count ?? 0} · ${money(s.AWAITING_OTP?.amount)}`} theme={theme} border={border} />
                <Figure label={tx('Being paid')} value={`${s.PROCESSING?.count ?? 0} · ${money(s.PROCESSING?.amount)}`} theme={theme} border={border} />
                <Figure label={tx('Failed')} value={`${failed} · ${money(s.FAILED?.amount)}`} tone={failed ? C.danger : undefined} theme={theme} border={border} />
                <Figure label={tx('No payout account')} value={`${s.NO_ACCOUNT?.count ?? 0} · ${money(s.NO_ACCOUNT?.amount)}`} theme={theme} border={border} />
            </View>

            {/* Actions */}
            <View className="flex-row flex-wrap gap-2">
                <Button
                    label={tx('Request OTPs{value}', { value: s.DUE?.count ? ` (next ${Math.min(10, s.DUE.count)})` : '' })}
                    icon="chatbubble-ellipses-outline"
                    busy={busy === 'OTPS'}
                    disabled={!!busy || !s.DUE?.count}
                    onPress={() => act('OTPS', () => jambopayAccountsApi.requestTillOtps(status))}
                    color={theme.primary}
                    theme={theme}
                />
                <Button label={tx('Refresh ledger')} icon="sync-outline" busy={busy === 'NOW'} disabled={!!busy} onPress={() => act('NOW', () => jambopayAccountsApi.payOutNow(status))} color={theme.primary} theme={theme} outline />
                <Button
                    label={tx('Retry all failed{value}', { value: failed ? ` (${failed})` : '' })}
                    icon="refresh-outline"
                    busy={busy === 'ALL'}
                    disabled={!!busy || !failed}
                    onPress={() => act('ALL', () => jambopayAccountsApi.retryAllFailed(status))}
                    color={C.danger}
                    theme={theme}
                    outline
                />
            </View>
            <Button label={tx('Check till setup')} icon="medkit-outline" busy={busy === 'SETUP'} disabled={!!busy} onPress={checkSetup} color={theme.textDark} theme={theme} outline />
            {message ? <Text style={{ color: message.ok ? C.strong : C.danger, fontFamily: theme.font.semibold, fontSize: 13.5 }}>{message.text}</Text> : null}
            {setup ? <SetupResult setup={setup} /> : null}

            {/* Filter */}
            <View className="flex-row flex-wrap rounded-xl p-1" style={{ backgroundColor: chipBg, alignSelf: 'flex-start' }}>
                {FILTERS.map((f) => (
                    <Pressable key={f.key} onPress={() => setStatus(f.key)} className="px-3 h-8 rounded-lg justify-center" style={{ backgroundColor: status === f.key ? theme.panel : 'transparent' }}>
                        <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 13 }}>{tr(f.label)}</Text>
                    </Pressable>
                ))}
            </View>

            {data && data.rows.length === 0 ? (
                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5, paddingVertical: 8 }}>
                    {status === 'OPEN' ? tx('Nothing owed from the till right now.') : tx('No payouts here.')}
                </Text>
            ) : null}
            {(data?.rows ?? []).map((r) => (
                <PayoutRow
                    key={r.id}
                    row={r}
                    busy={busy === r.id}
                    disabled={!!busy}
                    onRetry={() => act(r.id, () => (r.status === 'DUE' || r.status === 'AWAITING_OTP' ? jambopayAccountsApi.requestTillOtp(r.id, status) : jambopayAccountsApi.retryTillPayout(r.id, status)))}
                    onRelease={(otp) => act(r.id, () => jambopayAccountsApi.releaseTillPayout(r.id, otp, status))}
                />
            ))}
        </View>
    );
}

function PayoutRow({ row, busy, disabled, onRetry, onRelease }: { row: TillPayout; busy: boolean; disabled: boolean; onRetry: () => void; onRelease: (otp: string) => void }) {
    const { theme, chipBg, border } = useListTokens();
    const [otp, setOtp] = useState('');
    const color = STATUS_COLOR[row.status] ?? theme.textDark;
    const action =
        row.status === 'FAILED' ? 'Retry' : row.status === 'PROCESSING' ? 'Check' : row.status === 'DUE' ? tx("Request OTP") : row.status === 'AWAITING_OTP' ? tx("Resend OTP") : null;
    return (
        <View className="rounded-xl px-3 py-2.5" style={{ backgroundColor: chipBg, gap: 4 }}>
            <View className="flex-row items-center gap-2">
                <View className="flex-1 min-w-0">
                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }} numberOfLines={1}>
                        {row.payee ?? tx('Unknown payee')} <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>· {row.payee_kind_label}</Text>
                    </Text>
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }} numberOfLines={1} selectable>
                        {row.order_reference}
                        {row.source_account ? tx(' · from {value} {source_account}', { value: row.from_wazipos_account ? tx('WaziPOS account') : tx('till'), source_account: row.source_account }) : ''}
                        {row.account ? tx(' · to {account}', { account: row.account }) : ''}
                        {row.psp_reference ? tx(' · JamboPay ref {psp_reference}', { psp_reference: row.psp_reference }) : ''}
                    </Text>
                </View>
                <View style={{ alignItems: 'flex-end' }}>
                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{money(row.amount)}</Text>
                    <Text style={{ color, fontFamily: theme.font.bold, fontSize: 12.5 }}>{row.status_label}</Text>
                </View>
            </View>
            {row.note ? (
                <Text style={{ color: row.status === 'FAILED' ? C.danger : theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }} selectable>
                    {row.note}
                </Text>
            ) : null}
            <View className="flex-row items-center gap-2">
                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12.5, flex: 1 }}>
                    {row.paid_at ? tx('Paid {paid_at}', { paid_at: formatDateTime(row.paid_at) }) : row.due_at ? tx('Due since {due_at}', { due_at: formatDateTime(row.due_at) }) : ''}
                </Text>
                {action ? (
                    <Pressable onPress={onRetry} disabled={disabled} className="flex-row items-center gap-1 px-3 h-8 rounded-lg" style={{ borderWidth: 1, borderColor: color, opacity: disabled && !busy ? 0.5 : 1 }}>
                        {busy ? <ActivityIndicator size="small" color={color} /> : <Ionicons name={row.status === 'PROCESSING' ? 'search-outline' : row.status === 'DUE' || row.status === 'AWAITING_OTP' ? 'chatbubble-ellipses-outline' : 'refresh-outline'} size={14} color={color} />}
                        <Text style={{ color, fontFamily: theme.font.bold, fontSize: 13 }}>{action}</Text>
                    </Pressable>
                ) : null}
            </View>
            {row.status === 'AWAITING_OTP' ? (
                <View className="flex-row items-center gap-2">
                    <TextInput
                        value={otp}
                        onChangeText={(v) => setOtp(v.replace(/[^0-9]/g, '').slice(0, 8))}
                        placeholder={tx('OTP from the account holder\'s phone')}
                        placeholderTextColor={theme.textDark}
                        keyboardType="number-pad"
                        autoComplete="one-time-code"
                        textContentType="oneTimeCode"
                        style={{ flex: 1, height: 36, borderRadius: 8, borderWidth: 1, borderColor: border, paddingHorizontal: 10, color: theme.text, fontFamily: theme.font.semibold, backgroundColor: theme.panel }}
                    />
                    <Pressable
                        onPress={() => {
                            onRelease(otp);
                            setOtp('');
                        }}
                        disabled={disabled || otp.length < 4}
                        className="flex-row items-center gap-1 px-3 h-9 rounded-lg"
                        style={{ backgroundColor: C.primary, opacity: disabled || otp.length < 4 ? 0.5 : 1 }}
                    >
                        <Ionicons name="lock-open-outline" size={14} color="#fff" />
                        <Text style={{ color: '#fff', fontFamily: theme.font.bold, fontSize: 13 }}>{tx('Release')}</Text>
                    </Pressable>
                </View>
            ) : null}
        </View>
    );
}

function SetupResult({ setup }: { setup: TillSetupCheck }) {
    const { theme, chipBg } = useListTokens();
    const failed = setup.checks.some((c) => c.ok === false);
    return (
        <View className="rounded-xl px-3 py-2.5" style={{ backgroundColor: chipBg, gap: 6 }}>
            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{tx('Till setup')}</Text>
            {setup.checks.map((c) => (
                <View key={c.key} className="flex-row items-start gap-2">
                    <Ionicons
                        name={c.ok === true ? 'checkmark-circle' : c.ok === false ? 'close-circle' : 'help-circle'}
                        size={16}
                        color={c.ok === true ? C.strong : c.ok === false ? C.danger : C.quiet}
                        style={{ marginTop: 1 }}
                    />
                    <View className="flex-1">
                        <Text style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 13.5 }}>{c.label}</Text>
                        {c.detail ? (
                            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }} selectable>
                                {c.detail}
                            </Text>
                        ) : null}
                    </View>
                </View>
            ))}
            <Text style={{ color: failed ? C.danger : theme.text, fontFamily: theme.font.bold, fontSize: 13.5, marginTop: 2 }} selectable>
                {setup.verdict}
            </Text>
        </View>
    );
}

function Figure({ label, value, strong, tone, theme, border }: { label: string; value: string; strong?: boolean; tone?: string; theme: any; border: string }) {
    return (
        <View className="rounded-xl px-3 py-2" style={{ borderWidth: 1, borderColor: border, minWidth: 140, flexGrow: 1 }}>
            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12.5 }}>{label}</Text>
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
            <Text style={{ color: outline ? color : '#fff', fontFamily: theme.font.bold, fontSize: 14 }}>{label}</Text>
        </Pressable>
    );
}
