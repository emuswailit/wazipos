// components/admin/stockTakes/AdminStockTakes.tsx
//
// Admin -> Stock takes: every stock take booked by agents (fee, paid, status),
// and stocktakers' dues — days worked x daily rate — to pay to their payout
// accounts, then mark paid with the payment reference. Backend: stocktakes/ (admin).

import { C } from '@/utils/looks';
import { adminStockTakesApi, type StockTake, type StocktakerDue } from '@/api/stockTakesApi';
import { AdminListView, formatDate, SegmentedControl, SheetButton, textOr, useListTokens, type AdminListConfig } from '@/components/admin/kit';
import { stockTakesConfig } from '@/components/agents/AgentStockTakes';
import { formatKES } from '@/components/admin/subscriptionPayments/subscriptionPaymentsConfig';
import { useAlert } from '@/components/common/AlertProvider';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from 'expo-router';
import React, { useCallback, useMemo, useState } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';

import { useIsWide } from '@/components/common/listScreen/tokens';
import { t as tx } from '@/utils/i18n';
type Tab = 'TAKES' | 'DUES';
const ok = (res: any) => res?.ok && String(res.data?.response_code) === '0';

const takesConfig: AdminListConfig<StockTake> = {
    ...stockTakesConfig,
    addLabel: undefined,
    subtitleOf: (st) => tx("{value} – {value2} · agent {value3}", { value: formatDate(st.starts_on), value2: formatDate(st.ends_on), value3: st.agent_name || '—' }),
    columns: [{ key: 'agent', label: 'Agent', flex: 1.3, render: (st) => textOr(st.agent_name) }, ...stockTakesConfig.columns],
};

export default function AdminStockTakes() {
    const isLarge = useIsWide();
    const { theme, border, chipBg } = useListTokens();
    const alert = useAlert();
    const [tab, setTab] = useState<Tab>('DUES');
    const [takes, setTakes] = useState<StockTake[]>([]);
    const [dues, setDues] = useState<StocktakerDue[]>([]);
    const [refreshing, setRefreshing] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [query, setQuery] = useState('');
    const [picked, setPicked] = useState<Set<string>>(new Set());
    const [reference, setReference] = useState('');
    const [paying, setPaying] = useState(false);

    const load = useCallback(async () => {
        setRefreshing(true);
        try {
            const [a, b]: any[] = await Promise.all([adminStockTakesApi.list(), adminStockTakesApi.dues()]);
            if (ok(a)) setTakes(a.data.stock_takes ?? []);
            if (ok(b)) setDues(b.data.dues ?? []);
            setError(ok(a) && ok(b) ? null : tx('Could not load stock takes.'));
        } finally {
            setRefreshing(false);
        }
    }, []);
    useFocusEffect(useCallback(() => { void load(); }, [load]));

    const q = query.trim().toLowerCase();
    const takeRows = useMemo(() => (q ? takes.filter((t) => `${t.entity_title} ${t.agent_name}`.toLowerCase().includes(q)) : takes), [takes, q]);
    const dueRows = useMemo(() => (q ? dues.filter((d) => `${d.name} ${d.entity_title}`.toLowerCase().includes(q)) : dues), [dues, q]);
    const owed = dues.filter((d) => d.payout_status === 'PENDING');
    const pickedTotal = owed.filter((d) => picked.has(d.id)).reduce((s, d) => s + Number(d.amount_due), 0);

    const toggle = (id: string) => setPicked((p) => {
        const n = new Set(p);
        if (n.has(id)) n.delete(id);
        else n.add(id);
        return n;
    });

    const duesConfig: AdminListConfig<StocktakerDue> = {
        title: tx('Stocktaker dues'),
        noun: ['due', 'dues'],
        icon: 'wallet-outline',
        searchPlaceholder: tx('Stocktaker or business'),
        emptyMessage: tx('Dues appear when a stock take is submitted: days worked × the daily rate.'),
        keyOf: (d) => d.id,
        titleOf: (d) => d.name,
        subtitleOf: (d) => tx('{entity_title} · {starts_on} · {days_worked} day(s) × {daily_rate}', { entity_title: d.entity_title, starts_on: formatDate(d.starts_on), days_worked: d.days_worked, daily_rate: formatKES(d.daily_rate) }),
        avatarOf: (d) => ({ label: d.name }),
        badgesOf: (d) => [
            d.payout_status === 'PAID' ? { label: tx('Paid'), tone: 'success', icon: 'checkmark-circle' } : { label: tx('Owed'), tone: 'warning' },
            ...(d.payout_account ? [] : [{ label: tx('No payout account'), tone: 'danger' as const, icon: 'alert-circle' as const }]),
        ],
        metricOf: (d) => ({ value: formatKES(d.amount_due), label: 'due' }),
        primaryColumn: { label: tx('Stocktaker'), flex: 1.6 },
        columns: [
            { key: 'pick', label: '', flex: 0.4, render: (d) => (d.payout_status === 'PENDING' ? <Check on={picked.has(d.id)} onPress={() => toggle(d.id)} /> : null) },
            { key: 'biz', label: tx('Business'), flex: 1.5, render: (d) => d.entity_title },
            { key: 'days', label: tx('Days'), flex: 0.6, align: 'right', render: (d) => String(d.days_worked) },
            { key: 'due', label: tx('Due'), flex: 1, align: 'right', render: (d) => formatKES(d.amount_due) },
            { key: 'acct', label: tx('Pay to'), flex: 1.8, render: (d) => (d.payout_account ? `${d.payout_account.type} ${d.payout_account.number}${d.payout_account.verified ? '' : ' (unverified)'}` : '—') },
            { key: 'status', label: tx('Status'), flex: 0.9, render: (d) => (d.payout_status === 'PAID' ? tx("Paid {value}", { value: d.payout_reference || '' }) : 'Owed') },
        ],
    };

    const markPaid = async () => {
        const ids = owed.filter((d) => picked.has(d.id)).map((d) => d.id);
        if (!ids.length) return alert(tx('Pick dues'), tx('Tick the dues you have paid.'));
        setPaying(true);
        try {
            const res: any = await adminStockTakesApi.markPaid(ids, reference.trim() || undefined);
            if (ok(res)) {
                setPicked(new Set());
                setReference('');
                alert(tx('Marked paid'), tx('{count} due(s), {pickedTotal}.', { count: ids.length, pickedTotal: formatKES(pickedTotal) }), undefined, 'success');
                void load();
            } else alert(tx('Not marked paid'), res?.data?.errors?.join?.(' ') || tx('Try again.'), undefined, 'danger');
        } finally {
            setPaying(false);
        }
    };

    const header = (
        <View style={{ gap: 10, marginBottom: 8 }}>
            <SegmentedControl<Tab>
                value={tab}
                onChange={setTab}
                options={[
                    { key: 'DUES', label: tx('Stocktaker dues{value}', { value: owed.length ? ` (${owed.length})` : '' }) },
                    { key: 'TAKES', label: tx('Stock takes') },
                ]}
            />
            {tab === 'DUES' && picked.size ? (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, padding: 10, borderRadius: 12, backgroundColor: chipBg, flexWrap: 'wrap' }}>
                    <Text style={{ color: theme.text, fontFamily: theme.font.bold }}>{tx('{size} picked · {pickedTotal}', { size: picked.size, pickedTotal: formatKES(pickedTotal) })}</Text>
                    <TextInput
                        value={reference}
                        onChangeText={setReference}
                        placeholder={tx('Payment reference (optional)')}
                        placeholderTextColor={theme.textDark}
                        style={{ flex: 1, minWidth: 160, height: 36, paddingHorizontal: 10, borderRadius: 10, borderWidth: 1, borderColor: border, color: theme.text, fontFamily: theme.font.medium }}
                    />
                    <SheetButton label={tx('Mark paid')} icon="checkmark-done" loading={paying} onPress={() => void markPaid()} />
                </View>
            ) : null}
        </View>
    );

    const common = {
        variant: (isLarge ? 'web' : 'mobile') as 'web' | 'mobile',
        query,
        setQuery,
        onRefresh: load,
        refreshing,
        sourceLabel: error ? tx('Not loaded') : tx('Server'),
        sourceTone: (error ? 'none' : 'server') as 'none' | 'server',
        error,
        header,
        page: 1,
        pageSize: 100 as any,
        totalPages: 1,
        pageStart: 0,
        onPrev: () => {},
        onNext: () => {},
        onPageSizeChange: () => {},
    };

    return tab === 'DUES' ? (
        <AdminListView<StocktakerDue, string>
            {...common}
            config={duesConfig}
            items={dueRows}
            allItems={dueRows}
            totalItems={dueRows.length}
            pageEnd={dueRows.length}
            onPressItem={(d) => d.payout_status === 'PENDING' && toggle(d.id)}
            stats={[
                { label: tx('Owed'), value: formatKES(owed.reduce((s, d) => s + Number(d.amount_due), 0)), color: C.quiet },
                { label: tx('Stocktakers owed'), value: new Set(owed.map((d) => d.onboarder)).size.toLocaleString() },
                { label: tx('Paid out'), value: formatKES(dues.filter((d) => d.payout_status === 'PAID').reduce((s, d) => s + Number(d.amount_due), 0)), color: C.strong },
            ]}
        />
    ) : (
        <AdminListView<StockTake, string>
            {...common}
            config={takesConfig}
            items={takeRows}
            allItems={takeRows}
            totalItems={takeRows.length}
            pageEnd={takeRows.length}
            onPressItem={() => {}}
            stats={[
                { label: tx('Stock takes'), value: takes.length.toLocaleString() },
                { label: tx('Fees paid'), value: formatKES(takes.filter((t) => t.is_paid).reduce((s, t) => s + Number(t.fee || 0), 0)), color: C.strong },
                { label: tx('Unpaid'), value: takes.filter((t) => !t.is_paid && t.status !== 'CANCELLED').length.toLocaleString(), color: C.quiet },
            ]}
        />
    );
}

function Check({ on, onPress }: { on: boolean; onPress: () => void }) {
    const { theme } = useListTokens();
    return (
        <Pressable onPress={onPress} hitSlop={8}>
            <Ionicons name={on ? 'checkbox' : 'square-outline'} size={20} color={on ? theme.primary : theme.textDark} />
        </Pressable>
    );
}
