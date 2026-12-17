// components/admin/jambopay/JambopayAccountsList.tsx
//
// System super admin only: every wallet account WaziPOS holds at JamboPay with its
// current and book balance, and what WaziPOS links to it (platform account, a user's
// wallet, a business / charity / vehicle wallet). Accounts nothing links to are
// flagged, and WaziPOS records whose account JamboPay didn't return are listed below.
//
// Live: a websocket (hooks/useJambopayAccountsSocket) brings a new report every 5 minutes
// while the screen is open. Refresh asks for one now; if the socket is down it falls back
// to a one-off HTTP request. Backend: payments/consumers.py, payments/utils/jambopay_accounts*.py.
//
// Only the account list is shown (user, 2026-12-17): the system till, till payouts, pay-ins, PIN
// cards and wallet PIN panels were taken off this screen (their components are kept).

import jambopayAccountsApi, { errorOf, isOk, type JambopayAccount, type JambopayReport } from '@/api/jambopayAccountsApi';
import { CellText, formatDateTime, ResponsiveRecords, useListTokens, type RecordColumn } from '@/components/common/listScreen';
import { useJambopayAccountsSocket } from '@/hooks/useJambopayAccountsSocket';
import EscrowPinCard from './EscrowPinCard';
import IprsTopUpCard from './IprsTopUpCard';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, Text, View } from 'react-native';
import { t as tx } from '@/utils/i18n';


const money = (v: unknown, currency = 'KES') =>
    `${currency} ${Number(v || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const STALL_MS = 45_000; // no report this long after a run started: fall back to HTTP
const AMBER = '#f59e0b';
const RED = '#f43f5e';
const GREEN = '#10b981';

export default function JambopayAccountsList() {
    const { theme, chipBg } = useListTokens();
    // The socket is open only while this screen is in front (the server stops calling
    // JamboPay a few minutes after the last screen closes).
    const [focused, setFocused] = useState(false);
    useFocusEffect(
        useCallback(() => {
            setFocused(true);
            return () => setFocused(false);
        }, []),
    );
    const live = useJambopayAccountsSocket(focused);
    const [httpReport, setHttpReport] = useState<{ report: JambopayReport; at: string } | null>(null);
    const [httpLoading, setHttpLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);

    // Fallback when the socket isn't open: one HTTP request.
    const loadOnce = useCallback(async () => {
        setHttpLoading(true);
        setError(null);
        try {
            const res: any = await jambopayAccountsApi.getAccounts();
            if (isOk(res)) setHttpReport({ report: res.data.jambopay, at: new Date().toISOString() });
            else setError(errorOf(res, tx("Could not load JamboPay accounts.")));
        } catch (e: any) {
            setError(e?.message || tx('Could not reach the server.'));
        } finally {
            setHttpLoading(false);
        }
    }, []);

    const load = useCallback(() => {
        setError(null);
        if (!live.refresh()) void loadOnce();
    }, [live, loadOnce]);

    // Watchdog: the server queued a run (Celery) but no report came back in time — e.g. the
    // Celery worker isn't running or doesn't know the task yet. Load once over HTTP instead.
    const [stalled, setStalled] = useState(false);
    useEffect(() => {
        if (!live.refreshing) {
            setStalled(false);
            return;
        }
        const t = setTimeout(() => {
            setStalled(true);
            void loadOnce();
        }, STALL_MS);
        return () => clearTimeout(t);
    }, [live.refreshing, loadOnce]);

    // The newer of the socket's report and a fallback HTTP one.
    const useHttp = !!httpReport && (!live.generatedAt || httpReport.at > live.generatedAt);
    const report = useHttp ? httpReport!.report : live.report;
    const updatedAt = useHttp ? httpReport!.at : live.generatedAt;
    const loading = (live.refreshing && !stalled) || httpLoading;

    // Only the WaziPOS collection account and the IPRS wallet are shown (user, 2026-12-17).
    const shown = useMemo(
        () =>
            (report?.accounts ?? []).filter((a) =>
                a.linked_to.some((l) => l.kind === 'Platform' && /^WaziPOS (collection account|IPRS account)/.test(l.label ?? '')),
            ),
        [report],
    );

    return (
        <ScrollView
            style={{ flex: 1, backgroundColor: theme.background }}
            contentContainerStyle={{ padding: 16, gap: 12, maxWidth: 1400, width: '100%', alignSelf: 'center', paddingBottom: 60 }}
            refreshControl={<RefreshControl refreshing={loading && !!report} onRefresh={load} tintColor={theme.primary} />}
        >
            <View className="flex-row items-end justify-between flex-wrap gap-2">
                <View>
                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 20 }}>{tx('JamboPay accounts')}</Text>
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12.5 }}>
                        {tx('The WaziPOS collection account at JamboPay. System super admin only.')}
                    </Text>
                    <View className="flex-row items-center gap-1.5" style={{ marginTop: 4 }}>
                        <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: live.status === 'live' ? GREEN : live.status === 'stopped' ? RED : AMBER }} />
                        <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 11.5 }}>
                            {live.status === 'live' ? tx('Live · updates every 5 minutes') : live.status === 'stopped' ? tx('Not live') : tx('Connecting…')}
                            {updatedAt ? tx(' · updated {updatedAt}', { updatedAt: formatDateTime(updatedAt) }) : ''}
                        </Text>
                    </View>
                </View>
                <Pressable onPress={load} disabled={loading} className="flex-row items-center gap-1.5 px-3 h-9 rounded-xl" style={{ backgroundColor: chipBg, opacity: loading ? 0.6 : 1 }}>
                    {loading ? <ActivityIndicator size="small" color={theme.primary} /> : <Ionicons name="refresh" size={16} color={theme.text} />}
                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 12.5 }}>{tx('Refresh')}</Text>
                </Pressable>
            </View>

            {/* JamboPay wallet accounts */}
            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15, marginTop: 6 }}>{tx('WaziPOS collection account')}</Text>

            {live.stopReason ? <Banner color={RED} text={live.stopReason} /> : null}
            {error ? <Banner color={RED} text={error} /> : null}
            {live.runErrors.length ? (
                <Banner color={RED} text={tx('The last update failed{value}: {runErrors}', { value: report ? tx(' (showing the previous one)') : '', runErrors: live.runErrors.join(' ') })} />
            ) : null}
            {live.notice ? <Banner color={theme.textDark} text={live.notice} /> : null}
            {stalled ? (
                <Banner
                    color={AMBER}
                    text={tx('Live updates aren\'t arriving, so this was loaded directly. Restart the server\'s socket service (Daphne) and Celery to pick up the latest code.')}
                />
            ) : null}
            {!report && !loading && live.status === 'live' && !live.runErrors.length ? (
                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12.5 }}>{tx('Waiting for the first report…')}</Text>
            ) : null}
            {report?.partial ? <Banner color={AMBER} text={tx('Only part of JamboPay\'s list arrived; balances below may be incomplete.')} /> : null}
            {(report?.errors ?? []).map((e, i) => (
                <Banner key={i} color={AMBER} text={e} />
            ))}

            {!report && loading ? <ActivityIndicator color={theme.primary} style={{ marginTop: 24 }} /> : null}
            {report && shown.length === 0 ? (
                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13, textAlign: 'center', paddingVertical: 24 }}>{tx('The WaziPOS collection account was not found in JamboPay\'s list.')}</Text>
            ) : null}
            <ResponsiveRecords
                rows={shown}
                keyOf={(a) => String(a.id ?? a.account_number)}
                columns={ACCOUNT_COLUMNS}
                renderCard={(a) => <AccountCard account={a} />}
            />

            {/* The collection account's PIN (WAZIPOS_COLLECTION_PIN): automatic payouts to payout accounts use it. */}
            <EscrowPinCard account="COLLECTION" />

            {/* Top up the IPRS wallet (ID checks) by mobile money. */}
            <IprsTopUpCard onPaid={load} />

        </ScrollView>
    );
}

/** Wide screens: one account per table row. */
const ACCOUNT_COLUMNS: RecordColumn<JambopayAccount>[] = [
    { key: 'name', label: 'Account', flex: 1.8, render: (a) => <AccountName account={a} /> },
    { key: 'number', label: 'Number', flex: 0.9, render: (a) => <Text selectable><CellText strong>{a.account_number}</CellText></Text> },
    { key: 'holder', label: 'Holder', flex: 1.3, render: (a) => [a.holder_name, a.holder_phone].filter(Boolean).join(' · ') || '—' },
    { key: 'linked', label: 'Linked to', flex: 1.6, render: (a) => <LinkedChips account={a} /> },
    { key: 'opened', label: 'Opened', flex: 1, render: (a) => (a.created ? formatDateTime(a.created) : '—') },
    { key: 'balance', label: 'Balance', flex: 1, align: 'right', render: (a) => <Balance account={a} /> },
];

function AccountName({ account: a }: { account: JambopayAccount }) {
    const { theme } = useListTokens();
    return (
        <View style={{ gap: 3, opacity: a.is_active ? 1 : 0.7 }}>
            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 13 }} numberOfLines={2}>
                {a.name || a.description || tx('Unnamed account')}
            </Text>
            <View className="flex-row flex-wrap gap-1">
                {a.account_type ? <Pill text={a.account_type} color={theme.primary} /> : null}
                {a.is_default ? <Pill text={tx('Default')} color={theme.textDark} /> : null}
                {!a.is_active ? <Pill text={tx('Inactive')} color={RED} /> : null}
            </View>
        </View>
    );
}

function Balance({ account: a }: { account: JambopayAccount }) {
    const { theme } = useListTokens();
    return (
        <View style={{ alignItems: 'flex-end' }}>
            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{money(a.current_balance, a.currency)}</Text>
            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 11 }}>{tx('book {book_balance}', { book_balance: money(a.book_balance, a.currency) })}</Text>
        </View>
    );
}

function LinkedChips({ account: a }: { account: JambopayAccount }) {
    const { theme, chipBg } = useListTokens();
    return (
        <View className="flex-row flex-wrap gap-1.5">
            {a.linked_to.length > 0 ? (
                a.linked_to.map((l, i) => (
                    <View key={i} className="flex-row items-center gap-1 rounded-lg px-2 py-1" style={{ backgroundColor: chipBg }}>
                        <Ionicons name="link" size={12} color={GREEN} />
                        <Text style={{ color: theme.text, fontFamily: theme.font.medium, fontSize: 11.5 }}>
                            {l.kind}: {l.label ?? '—'}
                            {l.status && l.status !== 'ACTIVE' ? ` (${l.status.toLowerCase()})` : ''}
                        </Text>
                    </View>
                ))
            ) : (
                <View className="flex-row items-center gap-1 rounded-lg px-2 py-1" style={{ backgroundColor: AMBER + '22' }}>
                    <Ionicons name="alert-circle-outline" size={12} color={AMBER} />
                    <Text style={{ color: AMBER, fontFamily: theme.font.bold, fontSize: 11.5 }}>{tx('Not linked to anything in WaziPOS')}</Text>
                </View>
            )}
        </View>
    );
}

function AccountCard({ account: a }: { account: JambopayAccount }) {
    const { theme, border } = useListTokens();
    return (
        <View className="rounded-2xl p-3" style={{ borderWidth: 1, borderColor: border, backgroundColor: theme.panel, gap: 8, opacity: a.is_active ? 1 : 0.7 }}>
            <View className="flex-row items-start gap-3">
                <View className="flex-1 min-w-0" style={{ gap: 2 }}>
                    <View className="flex-row items-center flex-wrap gap-1.5">
                        <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15 }} numberOfLines={1}>
                            {a.name || a.description || tx('Unnamed account')}
                        </Text>
                        {a.account_type ? <Pill text={a.account_type} color={theme.primary} /> : null}
                        {a.is_default ? <Pill text={tx('Default')} color={theme.textDark} /> : null}
                        {!a.is_active ? <Pill text={tx('Inactive')} color={RED} /> : null}
                    </View>
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12 }} selectable>
                        {tx('Acc {account_number}{value}{value2}', { account_number: a.account_number, value: a.holder_name ? ` · ${a.holder_name}` : '', value2: a.holder_phone ? ` · ${a.holder_phone}` : '' })}
                        {a.created ? tx(' · opened {created}', { created: formatDateTime(a.created) }) : ''}
                    </Text>
                </View>
                <View style={{ alignItems: 'flex-end' }}>
                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 16 }}>{money(a.current_balance, a.currency)}</Text>
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 11.5 }}>{tx('book {book_balance}', { book_balance: money(a.book_balance, a.currency) })}</Text>
                </View>
            </View>
            <LinkedChips account={a} />
        </View>
    );
}

function Pill({ text, color }: { text: string; color: string }) {
    const { theme } = useListTokens();
    return (
        <View className="rounded-md px-1.5 py-0.5" style={{ backgroundColor: color + '22' }}>
            <Text style={{ color, fontFamily: theme.font.bold, fontSize: 10.5 }}>{text}</Text>
        </View>
    );
}

function Banner({ color, text }: { color: string; text: string }) {
    const { theme } = useListTokens();
    return (
        <View className="rounded-xl px-3 py-2" style={{ backgroundColor: color + '1a' }}>
            <Text style={{ color, fontFamily: theme.font.medium, fontSize: 12.5 }}>{text}</Text>
        </View>
    );
}
