// components/stocktakes/VendorStockTakes.tsx
//
// A business's stock takes (its super admin): counts done by WaziPOS stocktakers,
// booked through the business's agent. Pay the agreed fee by mobile money (like
// the subscription), then review counted vs book stock and decide line by line
// — set stock to the count (a stock adjustment) or keep book stock. Nothing
// changes until you decide. Backend: stocktakes/ (vendor endpoint).

import { C } from '@/utils/looks';
import { vendorStockTakesApi, STATUS_META, type CountLine, type StockTake } from '@/api/stockTakesApi';
import { AdminListView, AdminSheet, DetailsDock, formatDate, SheetButton, useListTokens } from '@/components/admin/kit';
import { stockTakesConfig } from '@/components/agents/AgentStockTakes';
import { formatKES } from '@/components/admin/subscriptionPayments/subscriptionPaymentsConfig';
import { useAlert } from '@/components/common/AlertProvider';
import { useAuth } from '@/context/AuthContext';
import { useFocusEffect } from 'expo-router';
import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Text, TextInput, useWindowDimensions, View } from 'react-native';

import StockTakeReportView from './StockTakeReportView';
import { errorText } from '@/utils/apiFeedback';


import { useIsWide } from '@/components/common/listScreen/tokens';
import { t as tx } from '@/utils/i18n';
const ok = (res: any) => res?.ok && String(res.data?.response_code) === '0';

const config = {
    ...stockTakesConfig,
    addLabel: 'Request a stock take',
    emptyMessage: 'Request a stock take: a WaziPOS agent books the days and stocktakers, who count your stock independently against the system, with a report.',
    columns: stockTakesConfig.columns.filter((c) => c.key !== 'who'),
};
// This is the business's own screen: even if the owner is a WaziPOS agent, they only
// request here — an agent never books or earns on their own shop (conflict of interest).

export default function VendorStockTakes() {
    const { width } = useWindowDimensions();
    const isLarge = useIsWide();
    const [requesting, setRequesting] = useState(false);
    const [rows, setRows] = useState<StockTake[]>([]);
    const [refreshing, setRefreshing] = useState(false);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [query, setQuery] = useState('');
    const [viewing, setViewing] = useState<StockTake | null>(null);

    const load = useCallback(async () => {
        setRefreshing(true);
        try {
            const res: any = await vendorStockTakesApi.list();
            if (ok(res)) {
                setRows(res.data.stock_takes ?? []);
                setLoadError(null);
            } else setLoadError(errorText(res, 'Could not load stock takes.'));
        } catch (e: any) {
            setLoadError(e?.message || 'Could not reach the server.');
        } finally {
            setRefreshing(false);
        }
    }, []);
    useFocusEffect(useCallback(() => { void load(); }, [load]));

    const items = query.trim() ? rows.filter((r) => r.entity_title.toLowerCase().includes(query.trim().toLowerCase())) : rows;

    return (
        <DetailsDock
            placeholder={tx('Pick a stock take to see its report.')}
            pane={viewing ? <VendorStockTakeDetails stockTake={viewing} onClose={() => setViewing(null)} onChanged={() => void load()} /> : null}
        >
            <AdminListView<StockTake, string>
                variant={isLarge ? 'web' : 'mobile'}
                config={config}
                query={query}
                setQuery={setQuery}
                onRefresh={load}
                refreshing={refreshing}
                sourceLabel={loadError ? tx('Not loaded') : tx('Server')}
                sourceTone={loadError ? 'none' : 'server'}
                error={loadError}
                items={items}
                allItems={items}
                onOpenCreate={() => setRequesting(true)}
                onPressItem={setViewing}
                stats={[
                    { label: tx('Stock takes'), value: rows.length.toLocaleString() },
                    { label: tx('To review'), value: rows.filter((r) => r.status === 'SUBMITTED').length.toLocaleString(), color: C.strong },
                    { label: tx('Unpaid'), value: rows.filter((r) => !r.is_paid).length.toLocaleString(), color: C.quiet },
                ]}
                page={1}
                pageSize={100 as any}
                totalItems={items.length}
                totalPages={1}
                pageStart={0}
                pageEnd={items.length}
                onPrev={() => {}}
                onNext={() => {}}
                onPageSizeChange={() => {}}
            />
            <RequestSheet visible={requesting} onClose={() => setRequesting(false)} />
        </DetailsDock>
    );
}

/** The business asks its agent (or WaziPOS) for a stock take. */
function RequestSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
    const { theme, border } = useListTokens();
    const alert = useAlert();
    const [note, setNote] = useState('');
    const [date, setDate] = useState('');
    const [busy, setBusy] = useState(false);
    const send = async () => {
        setBusy(true);
        try {
            const res: any = await vendorStockTakesApi.request(note.trim() || undefined, /^\d{4}-\d{2}-\d{2}$/.test(date.trim()) ? date.trim() : undefined);
            if (ok(res)) {
                alert(tx('Request sent'), tx('We told {value}. They will book the days, the fee and the stocktakers with you.', { value: res.data.data?.sent_to ?? tx('your agent') }), undefined, 'success');
                setNote('');
                setDate('');
                onClose();
            } else alert(tx('Not sent'), errorText(res, tx("Could not send the request.")), undefined, 'danger');
        } finally {
            setBusy(false);
        }
    };
    const field = (value: string, onChange: (t: string) => void, placeholder: string, multiline = false) => (
        <TextInput
            value={value}
            onChangeText={onChange}
            placeholder={placeholder}
            placeholderTextColor={theme.textDark}
            multiline={multiline}
            style={{ minHeight: multiline ? 80 : 42, paddingHorizontal: 12, paddingTop: multiline ? 10 : 0, borderRadius: 10, borderWidth: 1, borderColor: border, color: theme.text, fontFamily: theme.font.medium, textAlignVertical: multiline ? 'top' : 'center' }}
        />
    );
    return (
        <AdminSheet
            visible={visible}
            onClose={() => !busy && onClose()}
            title={tx('Request a stock take')}
            subtitle={tx('Your WaziPOS agent books it and sends independent stocktakers')}
            icon="clipboard-outline"
            width={480}
            footer={
                <>
                    <SheetButton label={tx('Cancel')} variant="ghost" onPress={onClose} />
                    <SheetButton label={tx('Send request')} icon="paper-plane-outline" loading={busy} onPress={() => void send()} />
                </>
            }
        >
            <View style={{ gap: 10 }}>
                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 14, lineHeight: 19 }}>
                    {tx('Stocktakers count every item on your premises blind, against your system stock. You get a report of what\'s short, over or not on your books, pay the agreed fee by mobile money, and decide what updates your stock.')}
                </Text>
                {field(date, setDate, tx("Preferred start date (YYYY-MM-DD, optional)"))}
                {field(note, setNote, tx("Anything the agent should know (optional)"), true)}
            </View>
        </AdminSheet>
    );
}

function VendorStockTakeDetails({ stockTake, onClose, onChanged }: { stockTake: StockTake; onClose: () => void; onChanged: () => void }) {
    const { theme, border } = useListTokens();
    const { user } = useAuth() as any;
    const alert = useAlert();
    const [st, setSt] = useState<StockTake>(stockTake);
    const [loading, setLoading] = useState(true);
    const [busy, setBusy] = useState<string | null>(null);
    const [phone, setPhone] = useState(String(user?.phone && user.phone !== 'None' ? user.phone : ''));

    const reload = useCallback(async () => {
        const res: any = await vendorStockTakesApi.report(stockTake.id);
        if (ok(res)) setSt(res.data.stock_take);
        setLoading(false);
    }, [stockTake.id]);
    useEffect(() => { setLoading(true); void reload(); }, [reload]);

    const decide = async (key: string, fn: () => Promise<any>) => {
        setBusy(key);
        try {
            const res: any = await fn();
            if (ok(res)) {
                setSt(res.data.stock_take);
                const errs: string[] = res.data.stock_take?.errors ?? [];
                if (errs.length) alert(tx('Some lines not applied'), errs.join('\n'), undefined, 'danger');
                onChanged();
            } else alert(tx('Not applied'), errorText(res, tx("Could not apply.")), undefined, 'danger');
        } finally {
            setBusy(null);
        }
    };

    const pay = async () => {
        if (!phone.trim()) return alert(tx('Mobile money'), tx('Enter the number to pay from.'));
        setBusy('pay');
        try {
            const res: any = await vendorStockTakesApi.pay(st.id, phone.trim());
            if (ok(res)) alert(tx('Check your phone'), tx('Enter your PIN to pay {fee}. Refresh after paying.', { fee: formatKES(st.fee) }), undefined, 'success');
            else alert(tx('Payment not started'), errorText(res, tx("Could not start the payment.")), undefined, 'danger');
        } finally {
            setBusy(null);
        }
    };

    const payTokens = async () => {
        setBusy('tokens');
        try {
            const res: any = await vendorStockTakesApi.payWithTokens(st.id);
            if (ok(res)) {
                alert(tx('Paid'), tx('{fee} paid from your WaziPOS tokens.', { fee: formatKES(st.fee) }), undefined, 'success');
                onChanged();
                onClose();
            } else alert(tx('Not paid'), errorText(res, tx("Could not pay with tokens.")), undefined, 'danger');
        } finally {
            setBusy(null);
        }
    };

    const reviewable = (st.status === 'SUBMITTED' || st.status === 'APPLIED') && st.is_paid;
    const pending = st.report?.summary.pending ?? 0;

    return (
        <AdminSheet
            visible
            onClose={onClose}
            title={tx('Stock take · {starts_on}', { starts_on: formatDate(st.starts_on) })}
            subtitle={tx('{label} · fee {fee} · {value}', { label: STATUS_META[st.status].label, fee: formatKES(st.fee), value: st.is_paid ? tx('paid') : tx('not paid') })}
            icon="clipboard-outline"
            width={720}
            footer={
                reviewable && pending ? (
                    <>
                        <SheetButton label={tx('Keep book stock for all')} variant="ghost" loading={busy === 'keep'} onPress={() => void decide('keep', () => vendorStockTakesApi.decideAll(st.id, 'KEEP'))} />
                        <SheetButton label={tx('Apply all counts')} icon="checkmark-done" loading={busy === 'apply'} onPress={() => void decide('apply', () => vendorStockTakesApi.decideAll(st.id, 'APPLY'))} />
                    </>
                ) : (
                    <SheetButton label={tx('Close')} variant="ghost" onPress={onClose} />
                )
            }
        >
            <View style={{ gap: 14 }}>
                {!st.is_paid ? (
                    <View style={{ gap: 6 }}>
                        <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14.5 }}>{tx('Pay for this stock take')}</Text>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                            <TextInput
                                value={phone}
                                onChangeText={setPhone}
                                placeholder={tx('Mobile money number')}
                                placeholderTextColor={theme.textDark}
                                keyboardType="phone-pad"
                                style={{ flex: 1, height: 38, paddingHorizontal: 10, borderRadius: 10, borderWidth: 1, borderColor: border, color: theme.text, fontFamily: theme.font.medium }}
                            />
                            <SheetButton label={tx('Pay {fee}', { fee: formatKES(st.fee) })} icon="phone-portrait-outline" loading={busy === 'pay'} onPress={() => void pay()} />
                        </View>
                        <SheetButton label={tx('Pay {number} tokens instead', { number: Number(st.fee || 0).toLocaleString('en-KE') })} variant="secondary" icon="wallet-outline" loading={busy === 'tokens'} onPress={() => void payTokens()} />
                        <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>{tx('The count results can be applied to your stock once paid.')}</Text>
                    </View>
                ) : null}
                {st.status === 'SCHEDULED' || st.status === 'COUNTING' ? (
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 14 }}>
                        {tx('Counting runs {starts_on} – {ends_on}. The full report is ready once the agent submits the count.', { starts_on: formatDate(st.starts_on), ends_on: formatDate(st.ends_on) })}
                    </Text>
                ) : null}
                {loading ? <ActivityIndicator color={theme.primary} /> : null}
                {st.report ? (
                    <StockTakeReportView
                        report={st.report}
                        mode="vendor"
                        busyLine={busy}
                        onDecide={reviewable ? (l: CountLine, d) => void decide(l.id, () => vendorStockTakesApi.decideLines(st.id, [{ count: l.id, decision: d }])) : undefined}
                    />
                ) : null}
            </View>
        </AdminSheet>
    );
}
