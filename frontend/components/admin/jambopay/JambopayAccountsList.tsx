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
// The WaziPOS system till (WAZIPOS_SYSTEM_TILL: every pay-in lands there, every payout leaves
// from it) has its own panel at the top, separate from the account list: its balance arrives
// over its own socket (hooks/useSystemTillBalanceSocket) on connect and every 5 minutes.

import { SearchBar } from '@/components/common/SearchBar';
import jambopayAccountsApi, { errorOf, isOk, type JambopayAccount, type JambopayReport } from '@/api/jambopayAccountsApi';
import { CellText, formatDateTime, ResponsiveRecords, useListTokens, type RecordColumn } from '@/components/common/listScreen';
import { useJambopayAccountsSocket } from '@/hooks/useJambopayAccountsSocket';
import { useSystemTillBalanceSocket, type TillBalance } from '@/hooks/useSystemTillBalanceSocket';
import PayInsPanel from './PayInsPanel';
import TillPayoutsPanel from './TillPayoutsPanel';
import WalletPinPanel from './WalletPinPanel';
import EscrowPinCard from './EscrowPinCard';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, Text, TextInput, View } from 'react-native';
import { t as tx, tr } from '@/utils/i18n';

type Filter = 'ALL' | 'LINKED' | 'UNLINKED' | 'INACTIVE';
const FILTERS: { key: Filter; label: string }[] = [
    { key: 'ALL', label: 'All' },
    { key: 'LINKED', label: 'Linked' },
    { key: 'UNLINKED', label: 'Not linked' },
    { key: 'INACTIVE', label: 'Inactive' },
];

const money = (v: unknown, currency = 'KES') =>
    `${currency} ${Number(v || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const STALL_MS = 45_000; // no report this long after a run started: fall back to HTTP
const AMBER = '#f59e0b';
const RED = '#f43f5e';
const GREEN = '#10b981';

export default function JambopayAccountsList() {
    const { theme, border, chipBg, inputBg } = useListTokens();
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
    const till = useSystemTillBalanceSocket(focused);
    const [httpReport, setHttpReport] = useState<{ report: JambopayReport; at: string } | null>(null);
    const [httpLoading, setHttpLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [filter, setFilter] = useState<Filter>('ALL');
    const [search, setSearch] = useState('');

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
        till.refresh();
        if (!live.refresh()) void loadOnce();
    }, [live, till, loadOnce]);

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

    const shown = useMemo(() => {
        const terms = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
        return (report?.accounts ?? []).filter((a) => {
            if (filter === 'LINKED' && !a.linked_to.length) return false;
            if (filter === 'UNLINKED' && a.linked_to.length) return false;
            if (filter === 'INACTIVE' && a.is_active) return false;
            if (!terms.length) return true;
            const hay = [a.account_number, a.name, a.description, a.account_type, a.holder_name, a.holder_phone, ...a.linked_to.map((l) => `${l.kind} ${l.label ?? ''}`)]
                .join(' ')
                .toLowerCase();
            return terms.every((t) => hay.includes(t));
        });
    }, [report, filter, search]);

    const shownBalance = shown.reduce((s, a) => s + Number(a.current_balance || 0), 0);
    const t = report?.totals;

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
                        {tx('Every wallet account WaziPOS holds at JamboPay. System super admin only.')}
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

            {/* The system till: its own panel, apart from the account list below. */}
            <SystemTillPanel till={till.till} live={till.live} checking={till.checking} notice={till.notice} />

            {/* What the till owes, paid out to each payee's payout account; manual retry. */}
            <TillPayoutsPanel />

            {/* Every pay-in and where it went: straight to a wallet, or escrow with each recipient's share. */}
            <PayInsPanel />

            {/* PINs of the WaziPOS collection account and escrow: automatic payouts use the active one's. */}
            <EscrowPinCard account="COLLECTION" />
            <EscrowPinCard account="ESCROW" />

            {/* Wallet PINs: check / validate / set / change a profile's PIN by phone. */}
            <WalletPinPanel />

            {/* JamboPay wallet accounts */}
            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15, marginTop: 6 }}>{tx('JamboPay wallet accounts')}</Text>

            {/* Totals */}
            {t ? (
                <View className="flex-row flex-wrap gap-2">
                    <Stat label={tx('Current balance')} value={money(t.current_balance)} strong />
                    <Stat label={tx('Book balance')} value={money(t.book_balance)} />
                    <Stat label={tx('Accounts')} value={tx("{count} ({active} active)", { count: t.count, active: t.active })} />
                    <Stat label={tx('Linked in WaziPOS')} value={String(t.linked)} />
                    <Stat label={tx('Not linked')} value={String(t.unlinked)} tone={t.unlinked ? AMBER : undefined} />
                </View>
            ) : null}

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

            {/* Filters */}
            {report ? (
                <View className="flex-row flex-wrap items-center gap-2">
                    <View className="flex-row rounded-xl p-1" style={{ backgroundColor: chipBg }}>
                        {FILTERS.map((f) => (
                            <Pressable key={f.key} onPress={() => setFilter(f.key)} className="px-3 h-8 rounded-lg justify-center" style={{ backgroundColor: filter === f.key ? theme.panel : 'transparent' }}>
                                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 12 }}>{tr(f.label)}</Text>
                            </Pressable>
                        ))}
                    </View>
                    <SearchBar value={search} onChangeText={setSearch} placeholder={tx('Account, name or phone')} size="sm" style={{ minWidth: 220 }} />
                </View>
            ) : null}

            {!report && loading ? <ActivityIndicator color={theme.primary} style={{ marginTop: 24 }} /> : null}
            {report && shown.length === 0 ? (
                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13, textAlign: 'center', paddingVertical: 24 }}>{tx('No accounts match.')}</Text>
            ) : null}
            {report && shown.length > 0 && (filter !== 'ALL' || search.trim()) ? (
                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12 }}>{tx('{count} shown · {shownBalance}', { count: shown.length, shownBalance: money(shownBalance) })}
                </Text>
            ) : null}

            <ResponsiveRecords
                rows={shown}
                keyOf={(a) => String(a.id ?? a.account_number)}
                columns={ACCOUNT_COLUMNS}
                renderCard={(a) => <AccountCard account={a} />}
            />

            {/* WaziPOS records JamboPay didn't return */}
            {report && report.missing_at_jambopay.length ? (
                <View className="rounded-2xl p-3" style={{ borderWidth: 1, borderColor: RED + '55', backgroundColor: theme.panel, gap: 6, marginTop: 8 }}>
                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15 }}>
                        {tx('In WaziPOS but not returned by JamboPay ({count})', { count: report.missing_at_jambopay.length })}
                    </Text>
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12 }}>
                        {tx('These account numbers are saved in WaziPOS, but JamboPay\'s list doesn\'t include them. Check them with JamboPay.')}
                    </Text>
                    {report.missing_at_jambopay.map((m, i) => (
                        <View key={`${m.account_number}-${i}`} className="flex-row items-center gap-2 rounded-xl px-2.5 py-2" style={{ backgroundColor: chipBg }}>
                            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 12.5, minWidth: 80 }}>{m.account_number}</Text>
                            <Text className="flex-1" style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12 }} numberOfLines={1}>
                                {m.kind} · {m.label ?? '—'}
                                {m.status ? ` · ${m.status}` : ''}
                            </Text>
                        </View>
                    ))}
                </View>
            ) : null}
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

function SystemTillPanel({ till, live, checking, notice }: { till: TillBalance | null; live: boolean; checking: boolean; notice: string | null }) {
    const { theme } = useListTokens();
    const tint = theme.primary;
    return (
        <View className="rounded-2xl p-4" style={{ borderWidth: 1.5, borderColor: tint, backgroundColor: tint + '12', gap: 6 }}>
            <View className="flex-row items-center gap-2">
                <Ionicons name="cash-outline" size={18} color={tint} />
                <Text style={{ color: tint, fontFamily: theme.font.bold, fontSize: 12, letterSpacing: 0.6 }}>{tx('WAZIPOS SYSTEM TILL')}</Text>
                <View style={{ flex: 1 }} />
                <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: live ? GREEN : AMBER }} />
                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 11.5 }}>{live ? tx('Live · every 5 minutes') : tx('Connecting…')}</Text>
            </View>
            <View className="flex-row items-end flex-wrap gap-x-3 gap-y-1">
                {till?.balance != null ? (
                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 26 }}>{money(till.balance, till.currency)}</Text>
                ) : checking || !till ? (
                    <ActivityIndicator color={tint} style={{ marginVertical: 6 }} />
                ) : (
                    <Text style={{ color: RED, fontFamily: theme.font.bold, fontSize: 18 }}>{tx('Balance unavailable')}</Text>
                )}
                {checking && till?.balance != null ? <ActivityIndicator size="small" color={tint} /> : null}
            </View>
            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12 }} selectable>
                {till?.account_number ? tx('Till {account_number}', { account_number: till.account_number }) : tx('Till')} {tx('· every pay-in lands here and every payout leaves from it')}
                {till?.checked_at ? tx(' · checked {checked_at}', { checked_at: formatDateTime(till.checked_at) }) : ''}
            </Text>
            {till?.pin_set === false ? (
                <View className="rounded-xl px-3 py-2" style={{ backgroundColor: RED + '1a' }}>
                    <Text style={{ color: RED, fontFamily: theme.font.bold, fontSize: 12.5 }}>
                        {tx('WAZIPOS_SYSTEM_TILL_PIN has no value in backend/.env — payouts from the till are on hold.')}
                    </Text>
                    <Text style={{ color: RED, fontFamily: theme.font.medium, fontSize: 12 }}>
                        {tx('Set it to the PIN of the till\'s JamboPay profile and restart gunicorn, Daphne and Celery. The super admin has been alerted.')}
                    </Text>
                </View>
            ) : null}
            {till?.error ? <Text style={{ color: RED, fontFamily: theme.font.medium, fontSize: 12 }}>{till.error}</Text> : null}
            {notice ? <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12 }}>{notice}</Text> : null}
        </View>
    );
}

function Stat({ label, value, strong, tone }: { label: string; value: string; strong?: boolean; tone?: string }) {
    const { theme, border } = useListTokens();
    return (
        <View className="rounded-2xl px-3 py-2.5" style={{ borderWidth: 1, borderColor: border, backgroundColor: theme.panel, minWidth: 150, flexGrow: 1 }}>
            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 11.5 }}>{label}</Text>
            <Text style={{ color: tone ?? theme.text, fontFamily: theme.font.bold, fontSize: strong ? 18 : 15 }}>{value}</Text>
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
