// components/billing/BillingHub.tsx — WaziPOS Tokens: balance, this month's usage, buy tokens, history.
//
// Pay per use instead of a monthly fee. 1 token = KES 1; each order uses a few
// tokens priced on its value, cheaper per order as the month gets busier, with a
// monthly ceiling. The first month from approval is free (usage shown at 0 with
// what it would have cost). The last copy is kept on the device, so the screen
// opens offline. WaziPOS admins also get the All wallets and Token payments tabs.

import { C } from '@/utils/looks';
import { SearchBar } from '@/components/common/SearchBar';
import billingApi, { type BillingStatus, type LedgerEntry, type TokenPack, type TokenPaymentRow, type TokenPaymentsPage, type TopUp, type WalletRow } from '@/api/billingApi';
import { AdminSheet } from '@/components/common/listScreen';
import WaitingDevicesCard from '@/components/billing/WaitingDevicesCard';
import PaymentStatusModal from '@/components/common/PaymentStatusModal';
import { toast } from '@/components/common/Toast';
import { InlineNotice, OfflineNotice, PosCard, PosHeader, PrimaryCTA, Segmented, SoftButton, StatusPill } from '@/components/ui/pos';
import { useAuth } from '@/context/AuthContext';
import { useNetworkStatus } from '@/context/NetworkMonitorContext';
import { describeResponse } from '@/utils/apiFeedback';
import { isPlatformAdmin } from '@/utils/platformAdmin';
import { isServerOk } from '@/utils/serverResponse';
import AsyncStorage from '@/utils/scopedAsyncStorage';
import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import { Coins, Gift, Plus, Search, Sparkles, Zap } from 'lucide-react-native';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, Text, TextInput, View, useWindowDimensions } from 'react-native';
import ClearInputButton from '@/components/common/ClearInputButton';
import { t as tx } from '@/utils/i18n';

const CACHE = 'wazipos_billing_v1';
const n = (v: string | number | null | undefined) => Number(v ?? 0) || 0;
const fmt = (v: string | number | null | undefined, dp = 0) => n(v).toLocaleString('en-KE', { minimumFractionDigits: dp, maximumFractionDigits: dp });
const tokensText = (v: string | number) => {
    const x = n(v);
    return Math.abs(x) < 10 && x % 1 !== 0 ? x.toFixed(2) : fmt(x);
};
const when = (iso: string) => new Date(iso).toLocaleString('en-KE', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('en-KE', { day: 'numeric', month: 'short', year: 'numeric' }) : '');

type Tab = 'overview' | 'history' | 'wallets' | 'payments';

export default function BillingHub() {
    const { theme, user } = useAuth() as any;
    const { isOnline } = useNetworkStatus();
    const params = useLocalSearchParams<{ tab?: string }>();
    const admin = isPlatformAdmin(user);
    const [tab, setTab] = useState<Tab>((['history', 'wallets', 'payments'].includes(String(params.tab)) ? params.tab : 'overview') as Tab);
    // Follow menu links (/billing?tab=…) while the screen is already open.
    useEffect(() => {
        const t = String(params.tab ?? '');
        if (['history', 'wallets', 'payments'].includes(t)) setTab(t as Tab);
        else if (!t) setTab('overview');
    }, [params.tab]);
    const [status, setStatus] = useState<BillingStatus | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [refreshing, setRefreshing] = useState(false);
    const [buying, setBuying] = useState(false);

    const load = useCallback(async () => {
        const raw = await AsyncStorage.getItem(CACHE).catch(() => null);
        if (raw) {
            try {
                setStatus((s) => s ?? JSON.parse(raw));
            } catch {
                /* stale copy */
            }
        }
        const res: any = await billingApi.status().catch(() => null);
        if (isServerOk(res)) {
            setStatus(res.data.billing);
            setError(null);
            AsyncStorage.setItem(CACHE, JSON.stringify(res.data.billing)).catch(() => undefined);
        } else if (res) setError(describeResponse(res, tx("Billing could not be loaded.")).message);
    }, []);

    useFocusEffect(
        useCallback(() => {
            void load();
        }, [load]),
    );

    const refresh = async () => {
        setRefreshing(true);
        await load();
        setRefreshing(false);
    };

    // Tokens are the business owner's and admins' (backend billing.services.status): staff see only whether they can sell.
    const staffOnly = !!status && !status.is_admin && !admin;
    const tabs: [Tab, string][] = staffOnly
        ? []
        : [['overview', 'Overview'], ['history', 'History'], ...(admin ? ([['wallets', 'All wallets'], ['payments', 'Token payments']] as [Tab, string][]) : [])];
    // Only a tab this person's bar shows can open (a ?tab= link to another falls back).
    const shown: Tab = tabs.some(([k]) => k === tab) ? tab : 'overview';

    return (
        <View style={{ flex: 1, backgroundColor: theme.background }}>
            <ScrollView
                contentContainerStyle={{ padding: 16, paddingBottom: 48, maxWidth: 1100, width: '100%', alignSelf: 'center', gap: 14 }}
                refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} tintColor={theme.primary} />}
            >
                <PosHeader
                    icon={Coins}
                    title={tx('Billing')}
                    subtitle={tx('WaziPOS Tokens — pay only for the orders you process. No monthly fee.')}
                    right={status?.is_admin ? <SoftButton label={tx('Buy tokens')} icon={Plus} onPress={() => setBuying(true)} disabled={!isOnline} /> : null}
                />
                {!isOnline ? <OfflineNotice title={tx('Offline')} message={tx('Showing your last saved balance. Top-ups need a connection.')} /> : null}
                {tabs.length > 1 ? <Segmented options={tabs} value={shown} onChange={setTab} /> : null}

                {shown === 'wallets' ? (
                    <AdminWallets />
                ) : shown === 'payments' ? (
                    <AdminTokenPayments />
                ) : !status ? (
                    <View style={{ paddingVertical: 60, alignItems: 'center', gap: 10 }}>
                        {error ? <InlineNotice message={error} /> : <ActivityIndicator color={theme.primary} />}
                        {error ? <SoftButton label={tx('Try again')} onPress={() => void load()} /> : null}
                    </View>
                ) : staffOnly ? (
                    <InlineNotice
                        message={
                            status.can_operate
                                ? tx('Selling is on. WaziPOS tokens are managed by your business\'s owner and admins.')
                                : status.blocked_reason || tx('Selling is paused for now. Contact your administrator.')
                        }
                    />
                ) : shown === 'overview' ? (
                    <Overview s={status} onBuy={() => setBuying(true)} onChanged={() => void load()} />
                ) : (
                    <History />
                )}
            </ScrollView>
            {status && !staffOnly ? (
                <BuySheet
                    visible={buying}
                    status={status}
                    defaultPhone={user?.phone ?? ''}
                    onClose={() => setBuying(false)}
                    onPaid={() => {
                        setBuying(false);
                        void load();
                    }}
                />
            ) : null}
        </View>
    );
}

/* ------------------------------------------------------------ overview */

function modeInfo(s: BillingStatus): { tone: 'success' | 'warning' | 'danger' | 'info'; label: string; line: string } {
    if (s.mode === 'SETUP') {
        return s.approval === 'PENDING'
            ? { tone: 'info', label: tx('Awaiting approval'), line: tx("WaziPOS is reviewing your business. You get free welcome tokens when it is approved.") }
            : { tone: 'info', label: tx('Setting up'), line: tx("Finish setting up in the Business tab and submit for approval. You get free welcome tokens then.") };
    }
    if (s.mode === 'EXEMPT') {
        return { tone: 'success', label: tx('Not billed'), line: tx("WaziPOS does not charge tokens for this kind of business.") };
    }
    if (s.mode === 'LEGACY') {
        return { tone: 'success', label: tx('Monthly plan'), line: tx("Your monthly subscription covers orders until {value}. Then you move to tokens.", { value: day(s.legacy_until) }) };
    }
    if (!s.can_operate) return { tone: 'danger', label: tx('Top up needed'), line: s.blocked_reason || tx("Buy tokens to keep selling.") };
    if (n(s.balance) <= 0) return { tone: 'warning', label: tx('Out of tokens'), line: tx("Sales keep working until -{value} tokens. Top up now.", { value: fmt(s.pricing.overdraft) }) };
    if (s.is_low) return { tone: 'warning', label: tx('Running low'), line: tx("Top up soon. Bigger packs carry bonus tokens.") };
    if (n(s.welcome_left) > 0 && s.welcome_expires_at) {
        return { tone: 'success', label: tx('Welcome tokens'), line: tx("{left} free tokens left, valid until {day}. They are used before tokens you buy; what is left then expires.", { left: fmt(s.welcome_left), day: day(s.welcome_expires_at) }) };
    }
    const soon = (s.topups || [])[0];
    if (soon && soon.days_left <= 7) {
        return { tone: 'warning', label: tx('Tokens expiring'), line: tx("{left} of your tokens expire on {day}. Tokens are used oldest first.", { left: fmt(soon.tokens), day: day(soon.expires_at) }) };
    }
    return { tone: 'success', label: tx('Pay as you go'), line: s.runway_days != null ? tx("At this month's pace your tokens last about {runway_days} more day{value}.", { runway_days: s.runway_days, value: s.runway_days === 1 ? '' : 's' }) : tx("Each order uses a few tokens, priced on its value.") };
}

/** Business admins: the balance at which WaziPOS reminds them to top up (besides the pace check). */
function ReminderRow({ s, onChanged }: { s: BillingStatus; onChanged: () => void }) {
    const { theme } = useAuth();
    const [value, setValue] = useState(String(Math.round(n(s.low_balance_at))));
    const [busy, setBusy] = useState(false);
    useEffect(() => setValue(String(Math.round(n(s.low_balance_at)))), [s.low_balance_at]);
    const changed = value.trim() !== '' && Number(value) !== Math.round(n(s.low_balance_at));
    const save = async () => {
        const tokens = Number(value);
        if (!Number.isFinite(tokens) || tokens < 0) return toast.error(tx('Enter a number of tokens'));
        setBusy(true);
        const res: any = await billingApi.setReminder(tokens).catch(() => null);
        setBusy(false);
        if (isServerOk(res)) {
            toast.success(tx('Reminder saved'));
            onChanged();
        } else toast.error(describeResponse(res, tx('The reminder could not be saved.')).message);
    };
    return (
        <PosCard style={{ gap: 8 }}>
            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15 }}>{tx('Top-up reminder')}</Text>
            <Text style={{ color: theme.textMuted, fontFamily: theme.font.medium, fontSize: 13.5, lineHeight: 18 }}>
                {tx('WaziPOS emails your admins when tokens fall to this level, or when they last about {days} days at your recent pace, and sends an SMS when about a day is left.', { days: 3 })}
            </Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <TextInput
                    value={value}
                    onChangeText={(v) => setValue(v.replace(/[^0-9]/g, ''))}
                    keyboardType="number-pad"
                    style={{ flex: 1, maxWidth: 160, borderWidth: 1, borderColor: theme.border, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 9, color: theme.text, fontFamily: theme.font.medium, backgroundColor: theme.surface }}
                />
                <Text style={{ color: theme.textMuted, fontFamily: theme.font.medium, fontSize: 14 }}>{tx('tokens')}</Text>
                <SoftButton label={tx('Save')} onPress={() => void save()} disabled={!changed || busy} />
            </View>
        </PosCard>
    );
}

function Overview({ s, onBuy, onChanged }: { s: BillingStatus; onBuy: () => void; onChanged: () => void }) {
    const { theme } = useAuth();
    const { width } = useWindowDimensions();
    const wide = width >= 860;
    const info = modeInfo(s);
    const free = s.mode !== 'TOKENS';
    const capPct = Math.min(100, s.month.cap_used_pct);

    return (
        <View style={{ gap: 14 }}>
            <WaitingDevicesCard onBuy={onBuy} />
            {(s.pricing.upcoming ?? []).map((u) => (
                <InlineNotice key={u.key} tone="info" message={tx('From {day}: {line}.', { day: day(u.starts_on), line: tx(u.line) })} />
            ))}
            <View style={{ flexDirection: wide ? 'row' : 'column', gap: 14 }}>
                {/* Balance */}
                <View style={{ flex: 1.1, borderRadius: 22, padding: 20, backgroundColor: theme.navy, gap: 10, overflow: 'hidden' }}>
                    <View style={{ flexDirection: 'row', gap: 12, justifyContent: 'space-between', alignItems: 'center' }}>
                        <Text style={{ flexShrink: 1, color: 'rgba(255,255,255,0.7)', fontFamily: theme.font.bold, fontSize: 13, letterSpacing: 0.8 }}>{tx('TOKEN BALANCE')}</Text>
                        <StatusPill tone={info.tone} label={info.label} />
                    </View>
                    <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 8 }}>
                        <Text style={{ color: '#fff', fontFamily: theme.font.bold, fontSize: 44, lineHeight: 50 }}>{tokensText(s.balance)}</Text>
                        <Text style={{ color: 'rgba(255,255,255,0.7)', fontFamily: theme.font.medium, fontSize: 14, marginBottom: 8 }}>{tx('tokens · KES {balance}', { balance: fmt(s.balance) })}</Text>
                    </View>
                    <Text style={{ color: 'rgba(255,255,255,0.85)', fontFamily: theme.font.medium, fontSize: 14, lineHeight: 19 }}>{info.line}</Text>
                    {s.is_admin && s.mode === 'TOKENS' && s.topups?.[0] && s.topups[0].days_left > 7 ? (
                        <Text style={{ color: 'rgba(255,255,255,0.7)', fontFamily: theme.font.bold, fontSize: 13.5 }}>
                            {tx('{n} tokens expire on {day}.', { n: fmt(s.topups[0].tokens), day: day(s.topups[0].expires_at) })}
                        </Text>
                    ) : null}
                    {s.is_admin && s.mode === 'TOKENS' && s.days_left != null && n(s.balance) > 0 ? (
                        <Text style={{ color: s.is_low ? C.quiet : 'rgba(255,255,255,0.7)', fontFamily: theme.font.bold, fontSize: 13.5 }}>
                            {tx('About {days} day{s} of sales left at your recent pace', { days: s.days_left, s: s.days_left === 1 ? '' : 's' })}
                        </Text>
                    ) : null}
                    {s.is_admin ? (
                        <Pressable onPress={onBuy} style={{ alignSelf: 'flex-start', marginTop: 4, flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: '#fff', borderRadius: 12, paddingHorizontal: 14, paddingVertical: 10 }}>
                            <Zap size={16} color={theme.navy} />
                            <Text style={{ color: theme.navy, fontFamily: theme.font.bold, fontSize: 14.5 }}>{tx('Top up by M-Pesa / Airtel')}</Text>
                        </Pressable>
                    ) : (
                        <Text style={{ color: 'rgba(255,255,255,0.6)', fontFamily: theme.font.medium, fontSize: 13 }}>{tx('Ask your business admin to top up.')}</Text>
                    )}
                </View>

                {/* This month */}
                <PosCard style={{ flex: 1, gap: 12 }}>
                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15 }}>{tx('This month')}</Text>
                    <View style={{ flexDirection: 'row', gap: 10 }}>
                        <Stat label={tx('Orders')} value={fmt(s.month.orders)} />
                        <Stat label={free ? tx('Would cost') : tx('Tokens used')} value={tokensText(free ? s.month.listed : s.month.charged)} />
                        <Stat label={tx('Month estimate')} value={tokensText(s.month.projected)} />
                    </View>
                    <View style={{ gap: 6 }}>
                        <View style={{ flexDirection: 'row', gap: 12, justifyContent: 'space-between' }}>
                            <Text style={{ flexShrink: 1, color: theme.textMuted, fontFamily: theme.font.medium, fontSize: 13 }}>{tx('Monthly ceiling')}</Text>
                            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 13 }}>{tx('{charged} / {cap} tokens', { charged: fmt(s.month.charged), cap: fmt(s.month.cap) })}</Text>
                        </View>
                        <View style={{ height: 8, borderRadius: 8, backgroundColor: theme.surfaceAlt, overflow: 'hidden' }}>
                            <View style={{ width: `${capPct}%`, height: 8, borderRadius: 8, backgroundColor: capPct >= 90 ? theme.success : theme.primary }} />
                        </View>
                        <Text style={{ color: theme.textMuted, fontFamily: theme.font.medium, fontSize: 13 }}>
                            {tx('Past {cap} tokens, every order is free for the rest of the month.', { cap: fmt(s.month.cap) })}
                        </Text>
                    </View>
                    {s.month.by_meter.length ? (
                        <View style={{ gap: 6, borderTopWidth: 1, borderTopColor: theme.border, paddingTop: 10 }}>
                            {s.month.by_meter.map((m) => (
                                <View key={m.meter} style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
                                    <Text style={{ color: theme.text, fontFamily: theme.font.medium, fontSize: 13.5, flex: 1 }} numberOfLines={1}>
                                        {m.label} · {fmt(m.orders)}
                                    </Text>
                                    <Text style={{ color: theme.textMuted, fontFamily: theme.font.medium, fontSize: 13.5 }}>{tx('KES {value} sold', { value: fmt(m.value) })}</Text>
                                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 13.5, minWidth: 60, textAlign: 'right' }}>{m.free_now ? tx('Free') : `${tokensText(free ? m.listed : m.charged)} t`}</Text>
                                </View>
                            ))}
                        </View>
                    ) : null}
                </PosCard>
            </View>

            {s.is_admin && s.mode === 'TOKENS' ? <ReminderRow s={s} onChanged={onChanged} /> : null}

            <PriceList s={s} />

            <PosCard style={{ gap: 4 }}>
                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15, marginBottom: 6 }}>{tx('Latest activity')}</Text>
                {s.recent.length ? s.recent.slice(0, 10).map((e) => <EntryRow key={e.id} e={e} />) : (
                    <Text style={{ color: theme.textMuted, fontFamily: theme.font.medium, fontSize: 14 }}>{tx('No activity yet. Your first paid order shows up here.')}</Text>
                )}
            </PosCard>
        </View>
    );
}

function Stat({ label, value }: { label: string; value: string }) {
    const { theme } = useAuth();
    return (
        <View style={{ flex: 1, backgroundColor: theme.surfaceAlt, borderRadius: 14, padding: 10, gap: 2 }}>
            <Text style={{ color: theme.textMuted, fontFamily: theme.font.medium, fontSize: 12.5 }} numberOfLines={1}>{label}</Text>
            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 18 }} numberOfLines={1}>{value}</Text>
        </View>
    );
}

/** One price: what it is for, how much, and whether it is still free. */
function PriceRow({ label, price, note, free, starts }: { label: string; price: string; note?: string; free?: boolean; starts?: string | null }) {
    const { theme } = useAuth();
    return (
        <View style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 9, borderTopWidth: 1, borderTopColor: theme.border, gap: 10 }}>
            <View style={{ flex: 1, gap: 2 }}>
                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{label}</Text>
                <Text style={{ color: theme.textMuted, fontFamily: theme.font.medium, fontSize: 13, lineHeight: 17 }}>
                    {price}
                    {note ? ` · ${note}` : ''}
                </Text>
            </View>
            {free ? <StatusPill tone="success" label={starts ? tx('Free until {day}', { day: day(starts) }) : tx('Free for now')} /> : null}
        </View>
    );
}

function PriceList({ s }: { s: BillingStatus }) {
    const { theme } = useAuth();
    const sms = s.pricing.auto_sms;
    const meters = s.pricing.meters.filter((m) => s.applies.includes(m.meter));
    return (
        <PosCard style={{ gap: 10 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Sparkles size={16} color={theme.primary} />
                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15 }}>{tx('How you are charged')}</Text>
            </View>
            <Text style={{ color: theme.textMuted, fontFamily: theme.font.medium, fontSize: 13.5, lineHeight: 18 }}>
                {tx('1 token = KES {token_kes}. Each paid order uses a small share of its value, between a minimum and a maximum. On approval you get {welcome_tokens} free welcome tokens, valid {welcome_days} days. Sales made offline are free.', { token_kes: s.pricing.token_kes, welcome_tokens: fmt(s.pricing.welcome_tokens), welcome_days: s.pricing.welcome_days })}
                {n(s.pricing.welcome_service_limit) ? ` ${tx('Up to {n} welcome tokens can go to SMS, ID checks and WaziPOS AI.', { n: fmt(s.pricing.welcome_service_limit) })}` : ''}
            </Text>
            {/* Only what this kind of business is charged for (backend billing/pricing TYPE_METERS). */}
            {!meters.length ? (
                <Text style={{ color: theme.textMuted, fontFamily: theme.font.medium, fontSize: 13.5, lineHeight: 18 }}>
                    {tx("{title}'s orders are not charged per order.", { title: s.entity.title })}
                </Text>
            ) : null}
            {meters.map((m) => (
                <PriceRow
                    key={m.meter}
                    label={m.label}
                    price={m.price_text ? tx(m.price_text) : tx('{pct}% · min {min} · max {max}', { pct: m.rate_pct, min: m.min, max: m.max })}
                    free={m.free_now}
                    starts={m.starts_on}
                />
            ))}
            {sms ? (
                <PriceRow
                    label={tx('Automatic SMS to your customers')}
                    price={tx('{free} free a month, then {tokens} token each', { free: sms.free, tokens: n(sms.tokens) })}
                    note={tx('{n} sent this month', { n: fmt(s.auto_sms_month) })}
                    free={sms.free_now}
                    starts={sms.starts_on}
                />
            ) : null}
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                {s.pricing.tiers.map((t) => (
                    <View key={t.from_orders} style={{ backgroundColor: theme.primarySoft, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 5 }}>
                        <Text style={{ color: theme.primary, fontFamily: theme.font.bold, fontSize: 13 }}>{t.label}</Text>
                    </View>
                ))}
                <View style={{ backgroundColor: theme.surfaceAlt, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 5 }}>
                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 13 }}>{tx('Ceiling {monthly_cap} tokens/month', { monthly_cap: fmt(s.pricing.monthly_cap) })}</Text>
                </View>
            </View>
        </PosCard>
    );
}

const KIND_LABEL: Record<string, string> = { TOPUP: 'Top-up', BONUS: 'Bonus', WELCOME: 'Welcome tokens', WELCOME_EXPIRED: 'Welcome tokens expired', TOPUP_EXPIRED: 'Unused tokens expired', USAGE: 'Order', COVERED: 'Covered', ADJUST: 'Adjustment', SERVICE: 'Paid service' };

function EntryRow({ e }: { e: LedgerEntry }) {
    const { theme } = useAuth();
    const t = n(e.tokens);
    const usage = ['USAGE', 'COVERED', 'WELCOME_EXPIRED', 'TOPUP_EXPIRED'].includes(e.kind);
    const free = e.kind === 'COVERED';
    return (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 9, borderTopWidth: 1, borderTopColor: theme.border }}>
            <View style={{ width: 34, height: 34, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: usage ? theme.surfaceAlt : theme.successSoft ?? theme.primarySoft }}>
                {e.kind === 'BONUS' || e.kind === 'WELCOME' ? <Gift size={16} color={theme.success} /> : usage ? <Zap size={16} color={theme.textMuted} /> : <Coins size={16} color={theme.success} />}
            </View>
            <View style={{ flex: 1, gap: 1 }}>
                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }} numberOfLines={1}>
                    {usage ? e.meter_label || tx('Order') : e.kind === 'SERVICE' ? e.meter_label || KIND_LABEL.SERVICE : KIND_LABEL[e.kind] || e.kind}
                    {usage && n(e.order_value) ? tx(' · KES {order_value}', { order_value: fmt(e.order_value) }) : ''}
                </Text>
                <Text style={{ color: theme.textMuted, fontFamily: theme.font.medium, fontSize: 13 }} numberOfLines={1}>
                    {when(e.created)}
                    {e.note ? ` · ${e.note}` : ''}
                </Text>
            </View>
            <View style={{ alignItems: 'flex-end' }}>
                <Text style={{ color: t > 0 ? theme.success : free ? theme.textMuted : theme.text, fontFamily: theme.font.bold, fontSize: 14.5 }}>
                    {free ? '0' : `${t > 0 ? '+' : ''}${tokensText(t)}`}
                </Text>
                {free && n(e.list_tokens) ? <Text style={{ color: theme.textMuted, fontFamily: theme.font.medium, fontSize: 12.5, textDecorationLine: 'line-through' }}>{tokensText(e.list_tokens)}</Text> : null}
            </View>
        </View>
    );
}

/* ------------------------------------------------------------ history */

function History() {
    const { theme } = useAuth();
    const [kind, setKind] = useState<'ALL' | 'IN' | 'OUT'>('ALL');
    const [rows, setRows] = useState<LedgerEntry[]>([]);
    const [page, setPage] = useState(1);
    const [more, setMore] = useState(false);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);

    const fetchPage = useCallback(
        async (p: number) => {
            setLoading(true);
            const res: any = await billingApi.ledger({ ...(kind !== 'ALL' ? { kind } : {}), page: p }).catch(() => null);
            setLoading(false);
            if (isServerOk(res)) {
                const l = res.data.ledger;
                setRows((r) => (p === 1 ? l.results : [...r, ...l.results]));
                setMore(!!l.has_more);
                setPage(p);
                setError(null);
            } else setError(describeResponse(res, tx("History could not be loaded.")).message);
        },
        [kind],
    );

    useEffect(() => {
        void fetchPage(1);
    }, [fetchPage]);

    return (
        <PosCard style={{ gap: 6 }}>
            <Segmented options={[['ALL', 'Everything'], ['OUT', 'Orders'], ['IN', 'Top-ups']]} value={kind} onChange={setKind} />
            {error ? <InlineNotice message={error} /> : null}
            {rows.map((e) => <EntryRow key={e.id} e={e} />)}
            {!loading && !rows.length && !error ? <Text style={{ color: theme.textMuted, fontFamily: theme.font.medium, fontSize: 14, paddingVertical: 20, textAlign: 'center' }}>{tx('Nothing here yet.')}</Text> : null}
            {loading ? <ActivityIndicator color={theme.primary} style={{ marginVertical: 12 }} /> : more ? <SoftButton label={tx('Load more')} tone="neutral" onPress={() => void fetchPage(page + 1)} /> : null}
        </PosCard>
    );
}

/* ------------------------------------------------------------ buy */

const KE_PHONE = /^(?:\+?254|0)?(7|1)\d{8}$/;

/** JamboPay statuses: paid, failed, or still going. */
const PAID = ['SUCCESS', 'COMPLETED', 'PAID'];
const NOT_PAID = ['FAILED', 'CANCELLED', 'CANCELED', 'REVERSED', 'EXPIRED', 'TIMEOUT', 'REJECTED', 'DECLINED'];
const WATCH_MS = 3 * 60 * 1000;

function BuySheet({ visible, status, defaultPhone, onClose, onPaid }: { visible: boolean; status: BillingStatus; defaultPhone: string; onClose: () => void; onPaid: () => void }) {
    const { theme, token } = useAuth() as any;
    // Live payment status (ws/subscriptions/payment/<reference>/), like customer orders; a slower
    // RefreshTopUp check runs alongside in case the socket drops.
    const ws = useRef<WebSocket | null>(null);
    const done = useRef(false);
    const giveUp = useRef<ReturnType<typeof setTimeout> | null>(null);
    const [payStatus, setPayStatus] = useState<string | null>(null);
    const [payDesc, setPayDesc] = useState<string | null>(null);
    const [stalled, setStalled] = useState(false);
    const packs = status.pricing.packs;
    const [code, setCode] = useState<string>(packs[1]?.code ?? packs[0]?.code ?? 'CUSTOM');
    const [amount, setAmount] = useState('');
    const [phone, setPhone] = useState(defaultPhone);
    const [busy, setBusy] = useState(false);
    const [topup, setTopup] = useState<TopUp | null>(null);
    const [err, setErr] = useState<string | null>(null);
    const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const tries = useRef(0);

    const stopWatching = () => {
        if (ws.current) {
            ws.current.onclose = null;
            ws.current.onerror = null;
            ws.current.onmessage = null;
            ws.current.close();
            ws.current = null;
        }
        if (timer.current) clearTimeout(timer.current);
        if (giveUp.current) clearTimeout(giveUp.current);
    };

    useEffect(() => {
        if (!visible) {
            stopWatching();
            setTopup(null);
            setErr(null);
            setBusy(false);
            setPayStatus(null);
            setStalled(false);
        }
    }, [visible]);
    useEffect(() => () => stopWatching(), []);

    /** A status from the socket or the check: shown in the status window; final ones end the wait. */
    const onStatus = (raw: string | undefined, description?: string | null, t?: TopUp) => {
        if (done.current || !raw) return;
        const st = String(raw).toUpperCase();
        if (PAID.includes(st)) {
            done.current = true;
            stopWatching();
            setBusy(false);
            setPayStatus('SUCCESS');
            setPayDesc(t ? tx("{value} tokens are in your wallet.", { value: tokensText(t.tokens) }) : description || tx("Your tokens are in your wallet."));
            toast.success(tx("Tokens added"), tx("Your WaziPOS tokens are in your wallet."));
            return;
        }
        if (NOT_PAID.includes(st)) {
            done.current = true;
            stopWatching();
            setBusy(false);
            setPayStatus('FAILED');
            setPayDesc(description || tx("The payment did not go through. Nothing was charged."));
            return;
        }
        setPayStatus('PENDING');
        if (description) setPayDesc(description);
    };

    const watch = (t: TopUp) => {
        done.current = false;
        setStalled(false);
        setPayStatus('PENDING');
        setPayDesc(tx("Check your phone and enter your PIN to pay KES {value}.", { value: fmt(t.kes) }));
        if (t.reference_number && token) {
            try {
                const sock = new WebSocket(`wss://api.wazipos.co.ke/ws/subscriptions/payment/${t.reference_number}/?token=${token}`);
                ws.current = sock;
                sock.onmessage = (event) => {
                    try {
                        const data = JSON.parse(String(event.data));
                        if (data?.payment) onStatus(data.payment.status, data.payment.description, t);
                    } catch {
                        /* not a status frame */
                    }
                };
                sock.onerror = () => {
                    /* the check below keeps going */
                };
            } catch {
                /* no socket: the check below keeps going */
            }
        }
        tries.current = 0;
        poll(t.payment_id);
        giveUp.current = setTimeout(() => {
            if (done.current) return;
            stopWatching();
            setBusy(false);
            setPayStatus(null);
            setStalled(true);
            setErr(tx('No confirmation yet. If you entered your PIN, your tokens arrive within a few minutes — tap "Check again".'));
        }, WATCH_MS);
    };

    const checkAgain = async () => {
        if (!topup) return;
        setErr(null);
        const res: any = await billingApi.refreshTopUp(topup.payment_id).catch(() => null);
        const t: TopUp | undefined = isServerOk(res) ? res.data.topup : undefined;
        if (!t) return setErr(describeResponse(res, tx("Could not check the payment.")).message);
        done.current = false;
        if (String(t.status).toUpperCase() === 'PENDING') return setErr(tx('Still waiting for the payment confirmation.'));
        setStalled(false);
        onStatus(t.status, t.description, t);
    };

    const chosen: TokenPack | null = code === 'CUSTOM' ? null : packs.find((p) => p.code === code) ?? null;
    const customKes = n(amount);
    const minK = n(status.pricing.custom.min);
    const maxK = n(status.pricing.custom.max);
    // Testing discount (backend .env TOKEN_TEST_DISCOUNT_PCT): same tokens, smaller charge.
    const off = n(status.pricing.test_discount_pct ?? '0');
    const payOf = (kes: number) => (off ? Math.max(1, Math.round((kes * (100 - off)) / 100)) : kes);
    const packPay = (p: TokenPack) => (p.pay_kes ? n(p.pay_kes) : payOf(n(p.kes)));
    // "Other amount" is what is PAID (backend billing/pricing.custom_pack_paid); the tokens follow:
    // its value before the testing discount, plus the pro-rata bonus of the biggest pack it reaches.
    const tokensForPaid = (paid: number) => {
        if (!paid) return { tokens: 0, bonus: 0 };
        const listKes = Math.round((off ? (paid * 100) / (100 - off) : paid) * 100) / 100;
        let bonus = 0;
        for (const p of [...packs].sort((a, b) => n(a.kes) - n(b.kes))) {
            if (listKes >= n(p.kes) && n(p.kes) > 0) bonus = Math.round((listKes * n(p.bonus)) / n(p.kes));
        }
        return { tokens: Math.round((listKes / n(status.pricing.token_kes || '1') + bonus) * 100) / 100, bonus };
    };
    const custom = tokensForPaid(customKes);

    const poll = (id: string) => {
        timer.current = setTimeout(async () => {
            if (done.current) return;
            tries.current += 1;
            const res: any = await billingApi.refreshTopUp(id).catch(() => null);
            const t: TopUp | undefined = isServerOk(res) ? res.data.topup : undefined;
            if (t) {
                setTopup(t);
                onStatus(t.status, t.description, t);
            }
            if (!done.current) poll(id);
        }, 8000);
    };

    const pay = async () => {
        setErr(null);
        const ph = phone.replace(/\s+/g, '');
        if (!KE_PHONE.test(ph)) return setErr(tx('Enter the M-Pesa / Airtel Money number, e.g. 0712345678'));
        if (code === 'CUSTOM' && (customKes < minK || customKes > maxK)) return setErr(tx('Pay at least KES {minK} (up to KES {maxK})', { minK: minK.toFixed(2), maxK: fmt(maxK) }));
        setBusy(true);
        const res: any = await billingApi.buy({ ...(code === 'CUSTOM' ? { amount: customKes } : { pack: code }), phone: ph }).catch(() => null);
        if (isServerOk(res)) {
            const t: TopUp = res.data.topup;
            setTopup(t);
            watch(t);
        } else {
            setBusy(false);
            const d = describeResponse(res, tx("The payment prompt could not be sent."));
            setErr(d.message);
        }
    };

    return (
        <AdminSheet visible={visible} onClose={onClose} title={tx('Buy WaziPOS tokens')} subtitle={tx('Pay by M-Pesa or Airtel Money — bigger packs carry bonus tokens')} icon="flash-outline" dismissible={!busy} width={620}>
            <View style={{ gap: 14 }}>
                {off ? <InlineNotice tone="warning" message={tx('Testing: {off}% off every pack. You still get the full tokens.', { off: fmt(off) })} /> : null}
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
                    {packs.map((p) => {
                        const on = code === p.code;
                        return (
                            <Pressable
                                key={p.code}
                                disabled={busy}
                                onPress={() => {
                                    setCode(p.code);
                                    setAmount(''); // a pack, not the typed amount
                                }}
style={{ flexGrow: 1, flexBasis: 150, borderRadius: 16, padding: 12, borderWidth: 1.5, borderColor: on ? theme.primary : theme.border, backgroundColor: on ? theme.primarySoft : theme.panel, gap: 2 }}>
                                <Text style={{ color: theme.textMuted, fontFamily: theme.font.bold, fontSize: 12.5, letterSpacing: 0.5 }}>{p.label.toUpperCase()}</Text>
                                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 19 }}>
                                    {tx('KES {packPay}', { packPay: fmt(packPay(p)) })}
                                    {packPay(p) !== n(p.kes) ? <Text style={{ color: theme.textMuted, fontSize: 13, textDecorationLine: 'line-through' }}>{tx('  KES {kes}', { kes: fmt(p.kes) })}</Text> : null}
                                </Text>
                                <Text style={{ color: n(p.bonus) ? theme.success : theme.textMuted, fontFamily: theme.font.bold, fontSize: 13 }}>{tx('{tokens} tokens', { tokens: fmt(p.tokens) })}{n(p.bonus) ? tx(' · +{bonus} free', { bonus: fmt(p.bonus) }) : ''}
                                </Text>
                            </Pressable>
                        );
                    })}
                </View>

                {/* Or any amount (KES 20.00 and up): its own field, tokens worked out as you type. */}
                <View style={{ gap: 6 }}>
                    <Text style={{ color: theme.textMuted, fontFamily: theme.font.bold, fontSize: 12.5, letterSpacing: 0.5 }}>{tx('OR ENTER ANOTHER AMOUNT')}</Text>
                    <View
                        style={{
                            height: 48,
                            borderRadius: 12,
                            paddingHorizontal: 14,
                            flexDirection: 'row',
                            alignItems: 'center',
                            gap: 8,
                            backgroundColor: theme.surfaceAlt,
                            borderWidth: 1.5,
                            borderColor: code === 'CUSTOM' ? theme.primary : 'transparent',
                        }}
                    >
                        <Text style={{ color: theme.textMuted, fontFamily: theme.font.bold, fontSize: 15 }}>{tx('KES')}</Text>
                        <TextInput
                            value={amount}
                            onFocus={() => setCode('CUSTOM')}
                            onChangeText={(t) => {
                                setCode('CUSTOM');
                                setAmount(t.replace(/[^0-9]/g, ''));
                            }}
                            placeholder={tx('{minK} or more', { minK: minK.toFixed(2) })}
                            placeholderTextColor={theme.textMuted}
                            keyboardType="number-pad"
                            editable={!busy}
                            accessibilityLabel={tx('Another amount to pay, in shillings')}
                            style={{ flex: 1, height: '100%', color: theme.text, fontFamily: theme.font.bold, fontSize: 16 }}
                        />
                        {customKes ? (
                            <Text style={{ color: customKes < minK ? theme.danger : custom.bonus ? theme.success : theme.primary, fontFamily: theme.font.bold, fontSize: 14 }}>
                                {customKes < minK ? tx('Min KES {minK}', { minK: minK.toFixed(2) }) : tx('= {tokens} tokens', { tokens: fmt(custom.tokens) })}
                            </Text>
                        ) : null}
                    </View>
                    {customKes >= minK && custom.bonus ? (
                        <Text style={{ color: theme.success, fontFamily: theme.font.semibold, fontSize: 13 }}>{tx('Includes +{bonus} free tokens', { bonus: fmt(custom.bonus) })}</Text>
                    ) : null}
                </View>

                <View style={{ gap: 6 }}>
                    <Text style={{ color: theme.textMuted, fontFamily: theme.font.bold, fontSize: 12.5, letterSpacing: 0.5 }}>{tx('PAY FROM')}</Text>
                    <TextInput
                        value={phone}
                        onChangeText={setPhone}
                        placeholder="0712345678"
                        placeholderTextColor={theme.textMuted}
                        keyboardType="phone-pad"
                        editable={!busy}
                        style={{ height: 48, borderRadius: 12, paddingHorizontal: 14, backgroundColor: theme.surfaceAlt, color: theme.text, fontFamily: theme.font.medium, fontSize: 16 }}
                    />
                </View>

                {topup && busy ? <InlineNotice tone="info" message={tx('Check your phone and enter your PIN to pay KES {kes}. Waiting for confirmation…', { kes: fmt(topup.kes) })} /> : null}
                {err ? <InlineNotice message={err} /> : null}
                {stalled && topup ? <SoftButton label={tx('Check again')} onPress={() => void checkAgain()} /> : null}

                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 13.5 }}>
                    {tx('Use these tokens by {day}. What is left then expires. Older tokens are used first.', { day: day(new Date(Date.now() + (status.pricing.topup_days ?? 30) * 86400000).toISOString()) })}
                </Text>
                <PrimaryCTA
                    label={
                        busy
                            ? tx('Waiting for payment…')
                            : chosen
                              ? tx('Pay KES {packPay}', { packPay: fmt(packPay(chosen)) })
                              : tx('Pay KES {customKes}{value}', { customKes: fmt(customKes), value: customKes >= minK ? ` · ${fmt(custom.tokens)} tokens` : '' })
                    }
                    icon={Zap}
                    loading={busy}
                    disabled={busy || (code === 'CUSTOM' && (!customKes || customKes < minK || customKes > maxK))}
                    onPress={() => void pay()}
                />
            </View>
            {/* Mobile money status, as for customer orders: waiting -> paid / failed. */}
            <PaymentStatusModal
                visible={!!payStatus}
                status={payStatus}
                description={payDesc}
                onClose={() => {
                    setPayStatus(null);
                    if (!done.current) {
                        stopWatching();
                        setBusy(false);
                        setStalled(true);
                        setErr(tx('Stopped watching. If you entered your PIN, your tokens arrive within a few minutes — tap "Check again".'));
                    }
                }}
                onSuccess={() => {
                    setPayStatus(null);
                    onPaid();
                }}
                onRetry={() => {
                    setPayStatus(null);
                    void pay();
                }}
            />
        </AdminSheet>
    );
}

/* ------------------------------------------------------------ admin: every token payment */

const PAY_STATUS: Record<string, { label: string; tone: 'success' | 'warning' | 'danger' | 'info' }> = {
    SUCCESS: { label: 'Paid', tone: 'success' },
    PENDING: { label: 'Pending', tone: 'warning' },
    FAILED: { label: 'Failed', tone: 'danger' },
    CANCELLED: { label: 'Cancelled', tone: 'danger' },
};
const PAYOUT_TONE: Record<string, 'success' | 'warning' | 'danger' | 'info'> = { PAID: 'success', DUE: 'info', PROCESSING: 'info', NO_ACCOUNT: 'warning', FAILED: 'danger' };
const STATUS_FILTERS: [string, string][] = [['', 'All'], ['SUCCESS', 'Paid'], ['PENDING', 'Pending'], ['FAILED', 'Failed']];
const DAY_FILTERS: [string, string][] = [['1', 'Today'], ['7', '7 days'], ['30', '30 days'], ['0', 'All time']];
const PAGE_SIZE = 50;

function AdminTokenPayments() {
    const { theme } = useAuth();
    const [q, setQ] = useState('');
    const [status, setStatus] = useState('');
    const [days, setDays] = useState('30');
    const [data, setData] = useState<TokenPaymentsPage | null>(null);
    const [rows, setRows] = useState<TokenPaymentRow[]>([]);
    const [error, setError] = useState<string | null>(null);
    const [loadingMore, setLoadingMore] = useState(false);
    const [open, setOpen] = useState<string | null>(null);
    const [checking, setChecking] = useState<string | null>(null);
    const seq = useRef(0);

    const load = useCallback(
        async (page = 1) => {
            const mine = ++seq.current;
            const res: any = await billingApi
                .adminTokenPayments({ q: q.trim() || undefined, status: status || undefined, days: Number(days) || undefined, page, page_size: PAGE_SIZE })
                .catch(() => null);
            if (mine !== seq.current) return; // a newer filter is loading
            if (isServerOk(res)) {
                const pageData: TokenPaymentsPage = res.data.token_payments;
                setData(pageData);
                setRows((prev) => (page === 1 ? pageData.payments : [...prev, ...pageData.payments]));
                setError(null);
            } else setError(describeResponse(res, tx("Token payments could not be loaded.")).message);
        },
        [q, status, days],
    );

    useEffect(() => {
        const t = setTimeout(() => void load(1), 300);
        return () => clearTimeout(t);
    }, [load]);

    const more = async () => {
        if (!data?.has_more) return;
        setLoadingMore(true);
        await load(data.page + 1);
        setLoadingMore(false);
    };

    const recheck = async (row: TokenPaymentRow) => {
        setChecking(row.id);
        const res: any = await billingApi.adminRecheckTokenPayment(row.id).catch(() => null);
        setChecking(null);
        if (isServerOk(res)) {
            const fresh: TokenPaymentRow = res.data.token_payment;
            setRows((prev) => prev.map((r) => (r.id === fresh.id ? fresh : r)));
            toast.success('Checked', `${fresh.entity_title ?? 'Payment'}: ${PAY_STATUS[fresh.status]?.label ?? fresh.status}`);
        } else toast.error('Not checked', describeResponse(res, 'The payment could not be checked.').message);
    };

    const t = data?.totals;
    const chip = (active: boolean) => ({ paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999, backgroundColor: active ? theme.primary : theme.surfaceAlt });
    const chipText = (active: boolean) => ({ color: active ? '#fff' : theme.text, fontFamily: theme.font.semibold, fontSize: 13.5 });
    const muted = { color: theme.textMuted, fontFamily: theme.font.medium, fontSize: 13 } as const;

    return (
        <View style={{ gap: 12 }}>
            {t ? (
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
                    <Stat label={tx('Paid')} value={`KES ${fmt(t.paid_kes)}`} />
                    <Stat label={tx('Paid payments')} value={fmt(t.paid_count)} />
                    <Stat label={tx('Tokens sold')} value={fmt(t.paid_tokens)} />
                    <Stat label={tx('Pending')} value={`${fmt(t.pending_count)} · KES ${fmt(t.pending_kes)}`} />
                    <Stat label={tx('Failed / cancelled')} value={fmt(t.failed_count)} />
                </View>
            ) : null}
            <SearchBar value={q} onChangeText={setQ} placeholder={tx('Business, ref or payer')} grow={false} />
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                {STATUS_FILTERS.map(([v, label]) => (
                    <Pressable key={`s-${v}`} onPress={() => setStatus(v)} style={chip(status === v)} accessibilityRole="button" accessibilityState={{ selected: status === v }}>
                        <Text style={chipText(status === v)}>{label}</Text>
                    </Pressable>
                ))}
                <View style={{ width: 10 }} />
                {DAY_FILTERS.map(([v, label]) => (
                    <Pressable key={`d-${v}`} onPress={() => setDays(v)} style={chip(days === v)} accessibilityRole="button" accessibilityState={{ selected: days === v }}>
                        <Text style={chipText(days === v)}>{label}</Text>
                    </Pressable>
                ))}
            </View>
            {error ? <InlineNotice message={error} /> : null}
            {!data && !error ? <ActivityIndicator color={theme.primary} /> : null}
            {data && rows.length === 0 ? <Text style={muted}>{tx('No token payments match.')}</Text> : null}
            {rows.map((p) => {
                const st = PAY_STATUS[p.status] ?? { label: p.status, tone: 'info' as const };
                const expanded = open === p.id;
                const notCredited = p.status === 'SUCCESS' && p.tokens_credited === null;
                return (
                    <PosCard key={p.id} style={{ gap: 8 }}>
                        <Pressable onPress={() => setOpen(expanded ? null : p.id)} style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }} accessibilityRole="button">
                            <View style={{ flex: 1, gap: 2, minWidth: 0 }}>
                                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }} numberOfLines={1}>
                                    {p.entity_title ?? tx('Unknown business')}
                                </Text>
                                <Text style={muted} numberOfLines={1}>
                                    {p.created ? when(p.created) : ''} · {p.payer || p.payer_phone || tx('Unknown payer')} {tx('· {tokensText} tokens', { tokensText: tokensText(p.tokens) })}
                                </Text>
                            </View>
                            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15 }}>{tx('KES {amount}', { amount: fmt(p.amount) })}</Text>
                            <StatusPill tone={st.tone} label={st.label} />
                        </Pressable>
                        {notCredited ? <InlineNotice message={tx('Paid, but no tokens were credited yet. Open it and press Credit tokens.')} /> : null}
                        {expanded ? (
                            <View style={{ gap: 4, borderTopWidth: 1, borderTopColor: theme.border, paddingTop: 8 }}>
                                <Detail label={tx('Reference')} value={p.reference_number} />
                                <Detail label={tx('M-Pesa / provider ref')} value={p.provider_reference_number} />
                                <Detail label={tx('JamboPay ref')} value={p.psp_reference_number} />
                                <Detail label={tx('Payer')} value={[p.payer, p.payer_phone, p.payer_email].filter(Boolean).join(' · ') || null} />
                                <Detail label={tx('Business type')} value={p.entity_type ? p.entity_type.replace(/([A-Z])/g, ' $1').trim() : null} />
                                <Detail label={tx('Tokens credited')} value={p.tokens_credited !== null ? tokensText(p.tokens_credited) : p.status === 'SUCCESS' ? 'Not yet' : '—'} />
                                <Detail label={tx('Message')} value={p.description} />
                                <Detail label={tx('Updated')} value={p.updated ? when(p.updated) : null} />
                                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 2 }}>
                                    <Text style={[muted, { width: 150 }]}>{tx('Paid on to WaziPOS bank')}</Text>
                                    {p.payout_status ? (
                                        <StatusPill tone={PAYOUT_TONE[p.payout_status] ?? 'info'} label={p.payout_status_label ?? p.payout_status} />
                                    ) : (
                                        <Text style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 13.5 }}>{p.status === 'SUCCESS' ? tx('Not queued') : '—'}</Text>
                                    )}
                                </View>
                                {p.payout_note ? <Text style={muted}>{p.payout_note}</Text> : null}
                                {p.status === 'PENDING' || notCredited ? (
                                    <View style={{ flexDirection: 'row', marginTop: 4 }}>
                                        {checking === p.id ? (
                                            <ActivityIndicator color={theme.primary} />
                                        ) : (
                                            <SoftButton label={notCredited ? tx('Credit tokens') : tx('Re-check with JamboPay')} onPress={() => void recheck(p)} />
                                        )}
                                    </View>
                                ) : null}
                            </View>
                        ) : null}
                    </PosCard>
                );
            })}
            {data?.has_more ? loadingMore ? <ActivityIndicator color={theme.primary} /> : <SoftButton label={tx('Load more')} tone="neutral" onPress={() => void more()} /> : null}
        </View>
    );
}

function Detail({ label, value }: { label: string; value: string | null | undefined }) {
    const { theme } = useAuth();
    if (!value) return null;
    return (
        <View style={{ flexDirection: 'row', gap: 8 }}>
            <Text style={{ width: 150, color: theme.textMuted, fontFamily: theme.font.medium, fontSize: 13 }}>{label}</Text>
            <Text selectable style={{ flex: 1, color: theme.text, fontFamily: theme.font.semibold, fontSize: 13.5 }}>
                {value}
            </Text>
        </View>
    );
}

/* ------------------------------------------------------------ admin: all wallets */

function AdminWallets() {
    const { theme } = useAuth();
    const [q, setQ] = useState('');
    const [data, setData] = useState<{ wallets: WalletRow[]; totals: Record<string, any> } | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [adjusting, setAdjusting] = useState<WalletRow | null>(null);

    const load = useCallback(async (term = '') => {
        const res: any = await billingApi.adminWallets(term || undefined).catch(() => null);
        if (isServerOk(res)) {
            setData(res.data.overview);
            setError(null);
        } else setError(describeResponse(res, tx("Wallets could not be loaded.")).message);
    }, []);

    useEffect(() => {
        const t = setTimeout(() => void load(q.trim()), 300);
        return () => clearTimeout(t);
    }, [q, load]);

    return (
        <View style={{ gap: 12 }}>
            {data ? (
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
                    <Stat label={tx('Wallets')} value={fmt(data.totals.wallets)} />
                    <Stat label={tx('Top-ups this month')} value={`KES ${fmt(data.totals.month_topups_kes)}`} />
                    <Stat label={tx('Tokens used')} value={fmt(data.totals.month_usage)} />
                    <Stat label={tx('With welcome tokens')} value={fmt(data.totals.with_welcome)} />
                    <Stat label={tx('Empty')} value={fmt(data.totals.empty)} />
                </View>
            ) : null}
            <SearchBar value={q} onChangeText={setQ} placeholder={tx('Search businesses')} grow={false} />
            {error ? <InlineNotice message={error} /> : null}
            {!data && !error ? <ActivityIndicator color={theme.primary} /> : null}
            {data?.wallets.map((w) => (
                <PosCard key={w.entity} style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                    <View style={{ flex: 1, gap: 2 }}>
                        <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }} numberOfLines={1}>{w.title}</Text>
                        <Text style={{ color: theme.textMuted, fontFamily: theme.font.medium, fontSize: 13 }} numberOfLines={1}>
                            {w.entity_type.replace(/([A-Z])/g, ' $1').trim()} · {w.mode.toLowerCase()}{w.welcome_expires_at ? tx(' · welcome tokens until {day}', { day: day(w.welcome_expires_at) }) : ''} {tx('· {month_orders} orders this month', { month_orders: w.month_orders })}
                        </Text>
                    </View>
                    <Text style={{ color: n(w.balance) <= 0 ? theme.danger : theme.text, fontFamily: theme.font.bold, fontSize: 15 }}>{tokensText(w.balance)}</Text>
                    <SoftButton label={tx('Adjust')} tone="neutral" onPress={() => setAdjusting(w)} />
                </PosCard>
            ))}
            <AdjustSheet row={adjusting} onClose={() => setAdjusting(null)} onDone={() => { setAdjusting(null); void load(q.trim()); }} />
        </View>
    );
}

function AdjustSheet({ row, onClose, onDone }: { row: WalletRow | null; onClose: () => void; onDone: () => void }) {
    const { theme } = useAuth();
    const [tokens, setTokens] = useState('');
    const [note, setNote] = useState('');
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState<string | null>(null);
    useEffect(() => {
        setTokens('');
        setNote('');
        setErr(null);
    }, [row]);
    const save = async () => {
        if (!row) return;
        setBusy(true);
        const res: any = await billingApi.adminAdjust(row.entity, Number(tokens), note.trim()).catch(() => null);
        setBusy(false);
        if (isServerOk(res)) {
            toast.success(tx("Tokens adjusted"), row.title);
            onDone();
        } else setErr(describeResponse(res, tx("Could not adjust tokens.")).message);
    };
    const input = { height: 46, borderRadius: 12, paddingHorizontal: 14, backgroundColor: theme.surfaceAlt, color: theme.text, fontFamily: theme.font.medium, fontSize: 15 } as const;
    return (
        <AdminSheet visible={!!row} onClose={onClose} title={tx('Adjust tokens')} subtitle={row?.title} icon="gift-outline" dismissible={!busy} width={460}>
            <View style={{ gap: 10 }}>
                <TextInput value={tokens} onChangeText={(t) => setTokens(t.replace(/[^0-9.-]/g, ''))} placeholder={tx('Tokens, e.g. 200 or -50')} placeholderTextColor={theme.textMuted} keyboardType="numbers-and-punctuation" style={input} />
                <TextInput value={note} onChangeText={setNote} placeholder={tx('Reason (shown to the business)')} placeholderTextColor={theme.textMuted} style={input} />
                {err ? <InlineNotice message={err} /> : null}
                <PrimaryCTA label={tx('Save adjustment')} loading={busy} disabled={!Number(tokens) || !note.trim()} onPress={() => void save()} />
            </View>
        </AdminSheet>
    );
}
