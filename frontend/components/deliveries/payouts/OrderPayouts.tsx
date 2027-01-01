// components/deliveries/payouts/OrderPayouts.tsx
//
// Payouts: what orders owe onward (backend payments/utils/order_payouts.py).
// Since 2026-12-30 buyers pay the seller directly, goods + delivery, and the seller pays:
//   delivery persons each delivery's pay into their WaziPOS wallet;
//   couriers         their charge into their business wallet
// ("Owed by the seller" until paid; the seller pays under Delivery team -> Pay riders).
// Vendor rows are older payments WaziPOS collected before that date.
// Everyone sees what they are owed; WaziPOS admin can see everything and retry failures.

import { C } from '@/utils/looks';
import deliveriesApi, { apiError, isOk, type OrderPayout } from '@/api/deliveriesApi';
import { SegmentedControl, SheetButton, useListTokens } from '@/components/admin/kit';
import { CellText, ResponsiveRecords } from '@/components/common/listScreen';
import { formatKES } from '@/components/admin/subscriptionPayments/subscriptionPaymentsConfig';
import { useAlert } from '@/components/common/AlertProvider';
import { useAuth } from '@/context/AuthContext';
import { isPlatformAdmin } from '@/utils/platformAdmin';
import { router, useFocusEffect } from 'expo-router';
import React, { useCallback, useMemo, useState } from 'react';
import { ActivityIndicator, RefreshControl, ScrollView, Text, View } from 'react-native';
import { t } from '@/utils/i18n';

type Filter = 'OPEN' | 'PAID' | 'PROBLEMS' | 'ALL';
const COLORS: Record<OrderPayout['status'], string> = {
    get DUE() { return C.quiet; },
    get PROCESSING() { return C.strong; },
    get PAID() { return C.strong; },
    get FAILED() { return C.danger; },
    get NO_ACCOUNT() { return C.quiet; },
    get SELLER_PAYS() { return C.quiet; },
};

/** Still owed, whoever pays it (SELLER_PAYS: the seller, from its own wallet). */
const OWED: OrderPayout['status'][] = ['DUE', 'PROCESSING', 'NO_ACCOUNT', 'SELLER_PAYS'];

export default function OrderPayouts() {
    const { theme, border } = useListTokens();
    const { user } = useAuth() as any;
    const admin = isPlatformAdmin(user);
    const alert = useAlert();
    const [everyone, setEveryone] = useState(admin);
    const [filter, setFilter] = useState<Filter>('OPEN');
    const [rows, setRows] = useState<OrderPayout[] | null>(null);
    const [refreshing, setRefreshing] = useState(false);

    const load = useCallback(async () => {
        setRefreshing(true);
        try {
            const res: any = await deliveriesApi.getOrderPayouts(everyone ? { scope: 'ALL' } : {});
            setRows(isOk(res) ? res.data.payouts ?? [] : []);
        } finally {
            setRefreshing(false);
        }
    }, [everyone]);
    useFocusEffect(useCallback(() => { void load(); }, [load]));

    const shown = useMemo(
        () =>
            (rows ?? []).filter((r) =>
                filter === 'ALL' ? true : filter === 'PAID' ? r.status === 'PAID' : filter === 'PROBLEMS' ? ['FAILED', 'NO_ACCOUNT'].includes(r.status) : OWED.includes(r.status),
            ),
        [rows, filter],
    );
    const owed = (rows ?? []).filter((r) => OWED.includes(r.status)).reduce((s, r) => s + Number(r.amount), 0);
    const paid = (rows ?? []).filter((r) => r.status === 'PAID').reduce((s, r) => s + Number(r.amount), 0);
    const noAccount = (rows ?? []).some((r) => r.status === 'NO_ACCOUNT');

    const retry = async (r: OrderPayout) => {
        const res: any = await deliveriesApi.retryOrderPayout(r.id);
        if (isOk(res)) void load();
        else alert(t('Not retried'), apiError(res, t("Could not retry this payout.")), undefined, 'danger');
    };

    const statusPill = (r: OrderPayout) => (
        <View style={{ alignSelf: 'flex-start', paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999, backgroundColor: `${COLORS[r.status]}22` }}>
            <Text style={{ color: COLORS[r.status], fontFamily: theme.font.bold, fontSize: 12.5 }}>{r.status === 'SELLER_PAYS' && r.being_paid ? t('Being paid') : t(r.status_label)}</Text>
        </View>
    );
    const detailLine = (r: OrderPayout) =>
        [
            r.seller && r.payee_kind !== 'VENDOR' ? `sold by ${r.seller}` : '',
            Number(r.commission_amount) ? `${formatKES(r.gross_amount)} less ${formatKES(r.commission_amount)} commission` : '',
            r.account ? `to ${r.account}` : '',
            r.paid_at ? `paid ${new Date(r.paid_at).toLocaleString()}` : r.due_at ? `due since ${new Date(r.due_at).toLocaleString()}` : '',
            r.psp_reference ? `ref ${r.psp_reference}` : '',
            r.note,
        ]
            .filter(Boolean)
            .join(' · ');

    return (
        <ScrollView
            style={{ flex: 1, backgroundColor: theme.background }}
            contentContainerStyle={{ padding: 16, gap: 10, maxWidth: 1400, width: '100%', alignSelf: 'center' }}
            refreshControl={<RefreshControl refreshing={refreshing} onRefresh={load} tintColor={theme.primary} />}
        >
            <View style={{ gap: 2 }}>
                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 24 }}>{t('Payouts')}</Text>
                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5 }}>
                    {t('Buyers pay the seller for the goods and the delivery together. The seller then pays the riders and couriers into their WaziPOS wallets.')}
                </Text>
            </View>
            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>
                {t('Owed {owed} · Paid {paid}', { owed: formatKES(String(owed)), paid: formatKES(String(paid)) })}
            </Text>
            {noAccount ? (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, padding: 10, borderRadius: 12, backgroundColor: C.a(C.quiet, 0.08), borderWidth: 1, borderColor: C.a(C.quiet, 0.33) }}>
                    <Text style={{ flex: 1, color: theme.text, fontFamily: theme.font.medium, fontSize: 13.5 }}>
                        {t('Some payouts wait for a payout account. Add one so they can be paid.')}
                    </Text>
                    <SheetButton label={t('Personal')} variant="ghost" onPress={() => router.push('/myPayoutAccounts' as any)} />
                    <SheetButton label={t('Business')} variant="ghost" onPress={() => router.push('/payoutAccounts?tab=payoutAccounts' as any)} />
                </View>
            ) : null}
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                <SegmentedControl<Filter>
                    options={[{ key: 'OPEN', label: t('Owed') }, { key: 'PAID', label: t('Paid') }, { key: 'PROBLEMS', label: t('Problems') }, { key: 'ALL', label: t('All') }]}
                    value={filter}
                    onChange={setFilter}
                />
                {admin ? (
                    <SegmentedControl<'ME' | 'ALL'> options={[{ key: 'ALL', label: t('Everyone') }, { key: 'ME', label: t('Mine') }]} value={everyone ? 'ALL' : 'ME'} onChange={(k) => setEveryone(k === 'ALL')} />
                ) : null}
            </View>
            {rows === null ? <ActivityIndicator color={theme.primary} /> : null}
            {rows && shown.length === 0 ? <Text style={{ color: theme.textDark, fontFamily: theme.font.medium }}>{t('Nothing here.')}</Text> : null}
            <ResponsiveRecords
                rows={shown}
                keyOf={(r) => r.id}
                columns={[
                    { key: 'status', label: t('Status'), flex: 0.9, render: (r) => statusPill(r) },
                    { key: 'payee', label: t('Payee'), flex: 1.4, render: (r) => [r.payee_kind_label, everyone ? r.payee : null].filter(Boolean).join(' · ') },
                    { key: 'order', label: t('Order'), flex: 1, render: (r) => r.order_reference },
                    { key: 'detail', label: t('Details'), flex: 2.2, render: (r) => detailLine(r) || '—' },
                    { key: 'amount', label: t('Amount'), flex: 0.9, align: 'right', render: (r) => <CellText strong align="right">{formatKES(r.amount)}</CellText> },
                    ...(admin
                        ? [{ key: 'act', label: '', flex: 0.7, align: 'right' as const, render: (r: OrderPayout) => (r.status === 'FAILED' ? <SheetButton label={t('Retry')} icon="refresh" variant="secondary" onPress={() => void retry(r)} /> : null) }]
                        : []),
                ]}
                renderCard={(r) => (
                    <View style={{ padding: 12, gap: 4, borderRadius: 14, borderWidth: 1, borderColor: border, backgroundColor: theme.panel }}>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                            {statusPill(r)}
                            <Text style={{ flex: 1, color: theme.text, fontFamily: theme.font.bold, fontSize: 14.5 }} numberOfLines={1}>{t('{payee_kind_label}{value} · order {order_reference}', { payee_kind_label: r.payee_kind_label, value: everyone && r.payee ? ` · ${r.payee}` : '', order_reference: r.order_reference })}
                            </Text>
                            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{formatKES(r.amount)}</Text>
                        </View>
                        <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>
                            {detailLine(r)}
                        </Text>
                        {admin && r.status === 'FAILED' ? (
                            <View style={{ flexDirection: 'row' }}>
                                <SheetButton label={t('Retry')} icon="refresh" variant="secondary" onPress={() => void retry(r)} />
                            </View>
                        ) : null}
                    </View>
                )}
            />
        </ScrollView>
    );
}
