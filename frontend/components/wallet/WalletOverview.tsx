// components/wallet/WalletOverview.tsx
//
// My Wallet, below the balance: what is waiting, this month vs last, six months of
// money in and out, where it came from and went, payments coming up (Community
// plans, repayments of existing WaziPOS Credit loans) and the full activity list with filters and pages.
// Data: walletApi.summary / walletApi.activity (backend payments/utils/wallet_summary.py).
// Orders paid straight from the wallet show as Purchases.

import walletApi, {
    errorOf,
    isOk,
    type WalletActivity,
    type WalletActivityQuery,
    type WalletEntry,
    type WalletEntryStatus,
    type WalletSource,
    type WalletSourceAmount,
    type WalletSummary,
} from '@/api/walletApi';
import { PaginationBar, type PageSize } from '@/components/common/PaginationBar';
import { DateRangeFilter, FilterChips, useIsWide, useListTokens } from '@/components/common/listScreen';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { t as tt, tr } from '@/utils/i18n';

const num = (v: string | number | null | undefined) => {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
};
export const kes = (v: string | number | null | undefined, sign = '') =>
    v === null || v === undefined || v === '' ? '—' : `${sign}KES ${num(v).toLocaleString('en-KE', { maximumFractionDigits: 2 })}`;
/** Short axis money: 1.2k, 35k, 1.4M. */
const short = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(n >= 1e4 ? 0 : 1)}k` : `${Math.round(n)}`);
const monthName = (ym: string, long = false) => {
    const [y, m] = ym.split('-').map(Number);
    return new Date(y, (m || 1) - 1, 1).toLocaleString(undefined, { month: long ? 'long' : 'short' });
};
const dueText = (iso: string) => {
    const d = new Date(`${iso}T00:00:00`);
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const days = Math.round((d.getTime() - today.getTime()) / 86400000);
    if (days === 0) return tt('Due today');
    if (days === 1) return tt('Due tomorrow');
    if (days < 0) return tt('{n} days late', { n: -days });
    if (days < 7) return tt('Due in {n} days', { n: days });
    return tt('Due {date}', { date: d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) });
};

export const ENTRY_STATUS: Record<WalletEntryStatus, { label: string; icon: keyof typeof Ionicons.glyphMap }> = {
    DONE: { label: 'Done', icon: 'checkmark-circle' },
    PENDING: { label: 'Pending', icon: 'time-outline' },
    NEEDS_OTP: { label: 'Needs your OTP', icon: 'keypad-outline' },
    FAILED: { label: 'Failed', icon: 'close-circle' },
};

const SOURCE_ICON: Record<WalletSource, keyof typeof Ionicons.glyphMap> = {
    TOPUP: 'arrow-down-circle-outline',
    RECEIVED: 'hand-left-outline',
    DELIVERY: 'bicycle-outline',
    COMMISSION: 'trending-up-outline',
    STOCKTAKE: 'clipboard-outline',
    FARES: 'bus-outline',
    EARNINGS: 'cash-outline',
    PURCHASE: 'bag-handle-outline',
    SALES: 'storefront-outline',
    ORDERS: 'cube-outline',
    LENDING: 'return-down-back-outline',
    PAYOUT: 'arrow-up-circle-outline',
    WITHDRAWAL: 'arrow-up-circle-outline',
    TRANSFER: 'swap-horizontal-outline',
    COMMUNITY: 'people-outline',
    DONATION: 'heart-outline',
};

/* ------------------------------------------------------------------ shell */

function Section({ title, icon, right, children }: { title: string; icon: keyof typeof Ionicons.glyphMap; right?: React.ReactNode; children: React.ReactNode }) {
    const t = useListTokens();
    return (
        <View className="rounded-2xl p-4" style={[{ backgroundColor: t.theme.panel, borderWidth: 1, borderColor: t.cardBorder, gap: 14 }, t.cardShadow]}>
            <View className="flex-row items-center" style={{ gap: 8 }}>
                <Ionicons name={icon} size={18} color={t.theme.primary} />
                <Text numberOfLines={1} style={{ flex: 1, color: t.theme.text, fontFamily: t.theme.font.bold, fontSize: 18 }}>{title}</Text>
                {right}
            </View>
            {children}
        </View>
    );
}

function Muted({ children }: { children: React.ReactNode }) {
    const { theme } = useListTokens();
    return <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 14.5, lineHeight: 18 }}>{children}</Text>;
}

/* ------------------------------------------------------------------ summary hook */

export function useWalletSummary(fetcher: () => Promise<any> = walletApi.summary) {
    const [summary, setSummary] = useState<WalletSummary | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [loading, setLoading] = useState(false);
    const load = useCallback(async () => {
        setLoading(true);
        try {
            const res: any = await fetcher();
            if (isOk(res)) {
                setSummary(res.data.summary);
                setError(null);
            } else setError(errorOf(res, tt('Could not load your wallet summary.')));
        } catch (e: any) {
            setError(e?.message || tt('Could not reach the server.'));
        } finally {
            setLoading(false);
        }
    }, [fetcher]);
    return { summary, error, loading, load };
}

/* ------------------------------------------------------------------ waiting strip */

/** Three small tiles under the balance: going out, coming in, held until earned. */
export function WaitingStrip({ summary, business }: { summary: WalletSummary; business?: boolean }) {
    const t = useListTokens();
    const { theme } = t;
    const p = summary.pending;
    const tiles = [
        {
            key: 'out', icon: 'hourglass-outline' as const, color: theme.textMuted, label: tt('Going out'),
            value: kes(p.out.amount),
            hint: p.out.needs_otp
                ? business ? tt('{n} waiting for the owner', { n: p.out.needs_otp }) : tt('{n} need your OTP', { n: p.out.needs_otp })
                : p.out.count ? tt('{n} pending', { n: p.out.count }) : tt('Nothing pending'),
            warn: p.out.needs_otp > 0,
        },
        {
            key: 'in', icon: 'download-outline' as const, color: theme.primary, label: business ? tt('Settlements due') : tt('On its way in'),
            value: kes(p.in.amount), hint: p.in.count ? tt('{n} payments', { n: p.in.count }) : tt('Nothing pending'), warn: false,
        },
        ...(num(p.held) > 0
            ? [{ key: 'held', icon: 'lock-closed-outline' as const, color: theme.textMuted, label: business ? tt('Held in escrow') : tt('Held until delivered'), value: kes(p.held), hint: business ? tt('Paid once orders are dispatched') : tt('Paid once the job is done'), warn: false }]
            : []),
    ];
    return (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
            {tiles.map((x) => (
                <View
                    key={x.key}
                    className="rounded-2xl px-3.5 py-3"
                    style={{ flexGrow: 1, flexBasis: 150, backgroundColor: theme.panel, borderWidth: 1, borderColor: x.warn ? theme.primary : t.cardBorder, gap: 2 }}
                >
                    <View className="flex-row items-center" style={{ gap: 6 }}>
                        <Ionicons name={x.icon} size={14} color={x.color} />
                        <Text numberOfLines={1} style={{ flexShrink: 1, color: theme.textDark, fontFamily: theme.font.medium, fontSize: 14 }}>{x.label}</Text>
                    </View>
                    <Text numberOfLines={1} style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 19 }}>{x.value}</Text>
                    <Text numberOfLines={1} style={{ color: x.warn ? theme.text : theme.textDark, fontFamily: theme.font.medium, fontSize: 14.5 }}>{x.hint}</Text>
                </View>
            ))}
        </View>
    );
}

/* ------------------------------------------------------------------ this month vs last */

function MonthTile({ label, color, now, before, lastMonth, goodWhenUp }: { label: string; color: string; now: number; before: number; lastMonth: string; goodWhenUp: boolean }) {
    const t = useListTokens();
    const { theme } = t;
    return (
        <View className="rounded-xl px-3.5 py-3" style={{ flexGrow: 1, flexBasis: 140, backgroundColor: theme.surfaceAlt, gap: 4 }}>
            <Text numberOfLines={1} style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 14 }}>{label}</Text>
            <Text numberOfLines={1} style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 24 }}>{kes(now)}</Text>
            <ChangeLine now={now} before={before} lastMonth={lastMonth} goodWhenUp={goodWhenUp} />
        </View>
    );
}

function ChangeLine({ now, before, lastMonth, goodWhenUp }: { now: number; before: number; lastMonth: string; goodWhenUp: boolean }) {
    const { theme } = useListTokens();
    if (!before) {
        return <Text numberOfLines={1} style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 14.5 }}>{now ? tt('Nothing in {month}', { month: lastMonth }) : tt('No activity yet')}</Text>;
    }
    const pct = Math.round(((now - before) / before) * 100);
    const color = pct === 0 ? theme.textDark : (pct > 0) === goodWhenUp ? theme.primary : theme.danger;
    return (
        <View className="flex-row items-center" style={{ gap: 3 }}>
            <Ionicons name={pct === 0 ? 'remove' : pct > 0 ? 'arrow-up' : 'arrow-down'} size={12} color={color} />
            <Text numberOfLines={1} style={{ flexShrink: 1, color, fontFamily: theme.font.semibold, fontSize: 14.5 }}>
                {tt('{pct}% vs {month} ({amount})', { pct: Math.abs(pct), month: lastMonth, amount: kes(before) })}
            </Text>
        </View>
    );
}

export function MonthCompare({ summary }: { summary: WalletSummary }) {
    const lastMonth = monthName(summary.last_month.month);
    const thisIn = num(summary.this_month.in), thisOut = num(summary.this_month.out);
    const lastIn = num(summary.last_month.in), lastOut = num(summary.last_month.out);
    const net = thisIn - thisOut;
    const { theme } = useListTokens();
    return (
        <Section title={tt('{month} so far', { month: monthName(summary.this_month.month, true) })} icon="calendar-outline">
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
                <MonthTile label={tt('Money in')} color={theme.primary} now={thisIn} before={lastIn} lastMonth={lastMonth} goodWhenUp />
                <MonthTile label={tt('Money out')} color={theme.textMuted} now={thisOut} before={lastOut} lastMonth={lastMonth} goodWhenUp={false} />
            </View>
            <View className="flex-row items-center justify-between" style={{ gap: 12 }}>
                <Text style={{ flexShrink: 1, color: theme.textDark, fontFamily: theme.font.medium, fontSize: 14.5 }}>{tt('Net this month')}</Text>
                <Text style={{ color: net >= 0 ? theme.primary : theme.danger, fontFamily: theme.font.bold, fontSize: 16 }}>{kes(Math.abs(net), net >= 0 ? '+' : '−')}</Text>
            </View>
        </Section>
    );
}

/* ------------------------------------------------------------------ six months */

export function InOutChart({ summary }: { summary: WalletSummary }) {
    const t = useListTokens();
    const { theme } = t;
    const months = summary.months;
    const max = Math.max(1, ...months.flatMap((m) => [num(m.in), num(m.out)]));
    const H = 120;
    const totalIn = months.reduce((a, m) => a + num(m.in), 0);
    const totalOut = months.reduce((a, m) => a + num(m.out), 0);
    return (
        <Section
            title={tt('Last 6 months')}
            icon="bar-chart-outline"
            right={
                <View className="flex-row items-center" style={{ gap: 10 }}>
                    <Legend color={theme.primary} label={tt('In')} />
                    <Legend color={theme.textMuted} label={tt('Out')} />
                </View>
            }
        >
            <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 6, height: H + 22 }}>
                {months.map((m) => {
                    const i = num(m.in), o = num(m.out);
                    return (
                        <View key={m.month} style={{ flex: 1, alignItems: 'center', gap: 6 }} accessibilityLabel={tt('{month}: in {in}, out {out}', { month: monthName(m.month, true), in: kes(i), out: kes(o) })}>
                            <View style={{ height: H, flexDirection: 'row', alignItems: 'flex-end', gap: 3 }}>
                                <View style={{ width: 12, height: Math.max(i ? 3 : 0, (i / max) * H), borderRadius: 4, backgroundColor: theme.primary }} />
                                <View style={{ width: 12, height: Math.max(o ? 3 : 0, (o / max) * H), borderRadius: 4, backgroundColor: theme.textMuted }} />
                            </View>
                            <Text numberOfLines={1} style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 14 }}>{monthName(m.month)}</Text>
                        </View>
                    );
                })}
            </View>
            <View className="flex-row flex-wrap" style={{ gap: 16, borderTopWidth: 1, borderTopColor: t.divider, paddingTop: 10 }}>
                <Muted>{tt('In {amount}', { amount: kes(totalIn) })}</Muted>
                <Muted>{tt('Out {amount}', { amount: kes(totalOut) })}</Muted>
                <Muted>{tt('Peak month {amount}', { amount: short(max) })}</Muted>
            </View>
        </Section>
    );
}

function Legend({ color, label }: { color: string; label: string }) {
    const { theme } = useListTokens();
    return (
        <View className="flex-row items-center" style={{ gap: 5 }}>
            <View style={{ width: 8, height: 8, borderRadius: 2, backgroundColor: color }} />
            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 14.5 }}>{label}</Text>
        </View>
    );
}

/* ------------------------------------------------------------------ where from / where to */

function SourceList({ title, color, now, before, lastMonth }: { title: string; color: string; now: WalletSourceAmount[]; before: WalletSourceAmount[]; lastMonth: string }) {
    const { theme } = useListTokens();
    const total = Math.max(1, now.reduce((a, s) => a + num(s.amount), 0));
    const prev = (k: WalletSource) => num(before.find((b) => b.source === k)?.amount);
    return (
        <View style={{ flexGrow: 1, flexBasis: 240, gap: 10 }}>
            <Text style={{ color: theme.textDark, fontFamily: theme.font.semibold, fontSize: 18 }}>{title}</Text>
            {now.length === 0 ? (
                <Muted>{tt('Nothing yet')}</Muted>
            ) : (
                now.map((s) => {
                    const v = num(s.amount);
                    const p = prev(s.source);
                    return (
                        <View key={s.source} style={{ gap: 5 }}>
                            <View className="flex-row items-center" style={{ gap: 8 }}>
                                <Ionicons name={SOURCE_ICON[s.source]} size={14} color={color} />
                                <Text numberOfLines={1} style={{ flex: 1, color: theme.text, fontFamily: theme.font.medium, fontSize: 15 }}>{tr(s.label)}</Text>
                                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15 }}>{kes(v)}</Text>
                            </View>
                            <View style={{ height: 6, borderRadius: 3, backgroundColor: `${color}1a`, overflow: 'hidden' }}>
                                <View style={{ width: `${Math.round((v / total) * 100)}%`, height: 6, borderRadius: 3, backgroundColor: color }} />
                            </View>
                            <Text numberOfLines={1} style={{ color: theme.textDark, fontFamily: theme.font.regular, fontSize: 14 }}>
                                {tt('{month}: {amount}', { month: lastMonth, amount: kes(p) })}
                            </Text>
                        </View>
                    );
                })
            )}
        </View>
    );
}

export function SourceBreakdown({ summary }: { summary: WalletSummary }) {
    const { theme } = useListTokens();
    const lastMonth = monthName(summary.last_month.month);
    return (
        <Section title={tt('Where it came from and went')} icon="pie-chart-outline">
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 20 }}>
                <SourceList title={tt('Money in this month')} color={theme.primary} now={summary.sources.in.this} before={summary.sources.in.last} lastMonth={lastMonth} />
                <SourceList title={tt('Money out this month')} color={theme.textMuted} now={summary.sources.out.this} before={summary.sources.out.last} lastMonth={lastMonth} />
            </View>
        </Section>
    );
}

/* ------------------------------------------------------------------ coming up */

export function Upcoming({ summary, business }: { summary: WalletSummary; business?: boolean }) {
    const t = useListTokens();
    const { theme } = t;
    const router = useRouter();
    const items = summary.upcoming;
    const total = items.reduce((a, u) => a + num(u.amount), 0);
    const short_ = num(summary.balance) < total && summary.balance !== null;
    return (
        <Section
            title={tt('Coming up')}
            icon="time-outline"
            right={items.length ? <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15 }}>{kes(total)}</Text> : null}
        >
            {items.length === 0 ? (
                // SHELVED 2026-12-30: original code, kept to restore
                // <Muted>{business ? tt('No scheduled payments. Lipa Baadaye repayments by the business show here.') : tt('No scheduled payments. Community plan contributions and Lipa Baadaye repayments show here.')}</Muted>
                <Muted>{business ? tt('No scheduled payments.') : tt('No scheduled payments. Community plan contributions show here.')}</Muted>
            ) : (
                <>
                    {short_ ? (
                        <View className="rounded-xl px-3 py-2.5 flex-row items-center" style={{ gap: 8, backgroundColor: theme.warningSoft }}>
                            <Ionicons name="alert-circle-outline" size={16} color={theme.text} />
                            <Text style={{ flex: 1, color: theme.text, fontFamily: theme.font.medium, fontSize: 14.5 }}>
                                {tt('Your balance is {short} short of what is coming up. Load funds to stay on time.', { short: kes(total - num(summary.balance)) })}
                            </Text>
                        </View>
                    ) : null}
                    {items.map((u, i) => (
                        <Pressable
                            key={`${u.kind}-${u.title}-${u.due_on}`}
                            onPress={() => router.push(u.link as any)}
                            accessibilityRole="button"
                            className="flex-row items-center"
                            style={{ gap: 12, paddingTop: i ? 12 : 0, borderTopWidth: i ? 1 : 0, borderColor: t.divider }}
                        >
                            <View className="w-9 h-9 rounded-full items-center justify-center" style={{ backgroundColor: `${u.overdue ? theme.danger : theme.primary}14` }}>
                                <Ionicons name={u.kind === 'CREDIT' ? 'card-outline' : 'people-outline'} size={16} color={u.overdue ? theme.danger : theme.primary} />
                            </View>
                            <View style={{ flex: 1, minWidth: 0 }}>
                                <Text numberOfLines={1} style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 15.5 }}>{u.title}</Text>
                                <Text numberOfLines={1} style={{ color: theme.textDark, fontFamily: theme.font.regular, fontSize: 14.5 }}>
                                    {u.detail}
                                    {u.auto ? ` · ${tt('auto from wallet')}` : ''}
                                </Text>
                            </View>
                            <View style={{ alignItems: 'flex-end' }}>
                                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15.5 }}>{kes(u.amount)}</Text>
                                <Text style={{ color: u.overdue ? theme.danger : theme.textDark, fontFamily: theme.font.medium, fontSize: 14 }}>{dueText(u.due_on)}</Text>
                            </View>
                        </Pressable>
                    ))}
                </>
            )}
        </Section>
    );
}

/* ------------------------------------------------------------------ activity */

type Dir = 'ALL' | 'IN' | 'OUT';

export function Activity({
    summary, reloadKey, onChanged, fetcher = walletApi.activity,
}: {
    summary: WalletSummary | null;
    reloadKey: number;
    onChanged: () => void;
    /** Where the rows come from (default: the person's own wallet). */
    fetcher?: (q: WalletActivityQuery) => Promise<any>;
}) {
    const t = useListTokens();
    const { theme } = t;
    const wide = useIsWide();
    const [direction, setDirection] = useState<Dir>('ALL');
    const [source, setSource] = useState<WalletSource | 'ALL'>('ALL');
    const [status, setStatus] = useState<WalletEntryStatus | 'ALL'>('ALL');
    const [from, setFrom] = useState('');
    const [to, setTo] = useState('');
    const [page, setPage] = useState(1);
    const [pageSize, setPageSize] = useState<PageSize>(25);
    const [data, setData] = useState<WalletActivity | null>(null);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const query: WalletActivityQuery = useMemo(
        () => ({
            direction: direction === 'ALL' ? '' : direction,
            source: source === 'ALL' ? '' : source,
            status: status === 'ALL' ? '' : status,
            from, to, page, page_size: pageSize,
        }),
        [direction, source, status, from, to, page, pageSize],
    );

    useEffect(() => setPage(1), [direction, source, status, from, to, pageSize]);

    useEffect(() => {
        let alive = true;
        setLoading(true);
        fetcher(query)
            .then((res: any) => {
                if (!alive) return;
                if (isOk(res)) {
                    setData(res.data.activity);
                    setError(null);
                } else setError(errorOf(res, tt('Could not load your wallet activity.')));
            })
            .catch((e: any) => alive && setError(e?.message || tt('Could not reach the server.')))
            .finally(() => alive && setLoading(false));
        return () => {
            alive = false;
        };
    }, [query, reloadKey, fetcher]);

    const sourceOptions = useMemo(() => {
        const all = summary?.sources_all ?? [];
        const shown = direction === 'ALL' ? all : all.filter((s) => s.direction === direction);
        return [{ key: 'ALL' as const, label: 'All types' }, ...shown.map((s) => ({ key: s.source, label: s.label }))];
    }, [summary, direction]);

    useEffect(() => {
        if (source !== 'ALL' && !sourceOptions.some((o) => o.key === source)) setSource('ALL');
    }, [sourceOptions, source]);

    const total = data?.total ?? 0;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const filtered = direction !== 'ALL' || source !== 'ALL' || status !== 'ALL' || !!from || !!to;

    const act = async (entry: WalletEntry, what: 'refresh' | 'cancel') => {
        if (!entry.transaction) return;
        await (what === 'refresh' ? walletApi.refresh(entry.transaction) : walletApi.cancelPayout(entry.transaction));
        onChanged();
    };

    return (
        <Section
            title={tt('Activity')}
            icon="list-outline"
            right={loading ? <ActivityIndicator size="small" color={theme.primary} /> : null}
        >
            <View style={{ gap: 10 }}>
                <FilterChips<Dir>
                    options={[
                        { key: 'ALL', label: 'All' },
                        { key: 'IN', label: 'Money in', icon: 'arrow-down' },
                        { key: 'OUT', label: 'Money out', icon: 'arrow-up' },
                    ]}
                    value={direction}
                    onChange={setDirection}
                />
                <FilterChips<WalletSource | 'ALL'> options={sourceOptions as any} value={source} onChange={setSource} />
                <View style={{ flexDirection: wide ? 'row' : 'column', gap: 10, alignItems: wide ? 'center' : 'stretch' }}>
                    <FilterChips<WalletEntryStatus | 'ALL'>
                        options={[
                            { key: 'ALL', label: 'Any status' },
                            { key: 'DONE', label: 'Done' },
                            { key: 'PENDING', label: 'Pending' },
                            { key: 'NEEDS_OTP', label: 'Needs OTP' },
                            { key: 'FAILED', label: 'Failed' },
                        ]}
                        value={status}
                        onChange={setStatus}
                    />
                    <DateRangeFilter from={from} to={to} onFromChange={setFrom} onToChange={setTo} variant={wide ? 'web' : 'mobile'} />
                </View>
            </View>

            {data ? (
                <View className="flex-row flex-wrap rounded-xl px-3.5 py-2.5" style={{ gap: 16, backgroundColor: t.chipBg }}>
                    <Text style={{ color: theme.primary, fontFamily: theme.font.semibold, fontSize: 14.5 }}>{tt('In {amount}', { amount: kes(data.totals.in) })}</Text>
                    <Text style={{ color: theme.textMuted, fontFamily: theme.font.semibold, fontSize: 14.5 }}>{tt('Out {amount}', { amount: kes(data.totals.out) })}</Text>
                    <Text style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 14.5 }}>
                        {tt('Net {amount}', { amount: kes(Math.abs(num(data.totals.net)), num(data.totals.net) >= 0 ? '+' : '−') })}
                    </Text>
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 14.5 }}>{tt('{n} entries', { n: total })}</Text>
                </View>
            ) : null}

            {error ? <Text style={{ color: theme.danger, fontFamily: theme.font.medium, fontSize: 14.5 }}>{error}</Text> : null}

            {data && data.items.length === 0 ? (
                <Muted>{filtered ? tt('Nothing matches these filters.') : tt('Nothing yet. Load your wallet to get started.')}</Muted>
            ) : null}

            {data?.items.map((e, i) => {
                const meta = ENTRY_STATUS[e.status];
                const inbound = e.direction === 'IN';
                const color = inbound ? theme.primary : theme.textMuted;
                const when = new Date(e.at);
                return (
                    <View key={e.id} className="flex-row items-center" style={{ gap: 12, paddingTop: i ? 12 : 0, borderTopWidth: i ? 1 : 0, borderColor: t.divider }}>
                        <View className="w-9 h-9 rounded-full items-center justify-center" style={{ backgroundColor: `${color}18` }}>
                            <Ionicons name={SOURCE_ICON[e.source] ?? (inbound ? 'arrow-down' : 'arrow-up')} size={16} color={color} />
                        </View>
                        <View style={{ flex: 1, minWidth: 0 }}>
                            <Text numberOfLines={1} style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 15.5 }}>{tr(e.title)}</Text>
                            <Text numberOfLines={1} style={{ color: theme.textDark, fontFamily: theme.font.regular, fontSize: 14.5 }}>
                                {when.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })} {when.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}
                                {' · '}
                                {tr(e.source_label)}
                                {e.reference ? ` · ${e.reference}` : ''}
                                {e.note ? ` · ${e.note}` : ''}
                            </Text>
                            {e.kind === 'WALLET' && e.transaction && (e.status === 'PENDING' || e.status === 'NEEDS_OTP') ? (
                                <View className="flex-row" style={{ gap: 14, marginTop: 4 }}>
                                    <Pressable onPress={() => void act(e, 'refresh')} hitSlop={6} accessibilityRole="button">
                                        <Text style={{ color: theme.primary, fontFamily: theme.font.semibold, fontSize: 14 }}>{tt('Check status')}</Text>
                                    </Pressable>
                                    {e.status === 'NEEDS_OTP' ? (
                                        <Pressable onPress={() => void act(e, 'cancel')} hitSlop={6} accessibilityRole="button">
                                            <Text style={{ color: theme.danger, fontFamily: theme.font.semibold, fontSize: 14 }}>{tt('Cancel')}</Text>
                                        </Pressable>
                                    ) : null}
                                </View>
                            ) : null}
                        </View>
                        <View style={{ alignItems: 'flex-end' }}>
                            <Text style={{ color: e.status === 'FAILED' ? theme.textDark : theme.text, fontFamily: theme.font.bold, fontSize: 15.5, textDecorationLine: e.status === 'FAILED' ? 'line-through' : 'none' }}>
                                {kes(e.amount, inbound ? '+' : '−')}
                            </Text>
                            <View className="flex-row items-center" style={{ gap: 4 }}>
                                <Ionicons name={meta.icon} size={15} color={e.status === 'FAILED' ? theme.danger : theme.textDark} />
                                <Text style={{ color: e.status === 'FAILED' ? theme.danger : theme.textDark, fontFamily: theme.font.medium, fontSize: 15 }}>{tt(meta.label)}</Text>
                            </View>
                        </View>
                    </View>
                );
            })}

            {total > pageSize ? (
                <PaginationBar
                    page={page}
                    pageSize={pageSize}
                    totalItems={total}
                    totalPages={totalPages}
                    pageStart={(page - 1) * pageSize + 1}
                    pageEnd={Math.min(page * pageSize, total)}
                    onPrev={() => setPage((p) => Math.max(1, p - 1))}
                    onNext={() => setPage((p) => Math.min(totalPages, p + 1))}
                    onPageSizeChange={setPageSize}
                />
            ) : null}
        </Section>
    );
}
