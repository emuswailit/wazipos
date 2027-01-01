// components/admin/offlinePayments/OfflinePayments.tsx
//
// Admin Panel → Offline payments: every offline fare payment (Lipa na M-Pesa paybill,
// cash, other offline methods) and the vehicle it maps to: registration, sacco, wallet
// account and trip. Unmatched paybill payments (the account number was no vehicle
// wallet) can be mapped to a vehicle by registration. api/offlinePaymentsApi.ts.

import { C } from '@/utils/looks';
import { SearchBar } from '@/components/common/SearchBar';
import offlineApi, { errorOf, isOk, type OfflineFilters, type OfflinePage, type OfflinePayment } from '@/api/offlinePaymentsApi';
import { useAlert } from '@/components/common/AlertProvider';
import { CustomTextField } from '@/components/common/CustomTextField';
import { FormRow, SheetButton, useListTokens } from '@/components/common/listScreen';
import { Banner, Card, dateTime, Empty, KV, Loading, money, Pill, Row, Screen, Sheet, Stat, StatGrid, Tabs, type IconName } from '@/components/ui/mobileKit';
import React, { useCallback, useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { t } from '@/utils/i18n';

const KIND_META: Record<OfflinePayment['kind'], { label: string; icon: IconName; color: string }> = {
    PAYBILL: { label: 'Paybill', icon: 'phone-portrait-outline', get color() { return C.strong; } },
    CASH: { label: 'Cash', icon: 'cash-outline', get color() { return C.quiet; } },
    OTHER: { label: 'Other', icon: 'ellipsis-horizontal-circle-outline', get color() { return C.quiet; } },
};

export default function OfflinePayments() {
    const { theme } = useListTokens();
    const [method, setMethod] = useState<NonNullable<OfflineFilters['method']>>('ALL');
    const [match, setMatch] = useState<NonNullable<OfflineFilters['match']>>('ALL');
    const [q, setQ] = useState('');
    const [from, setFrom] = useState('');
    const [to, setTo] = useState('');
    const [page, setPage] = useState(1);
    const [data, setData] = useState<OfflinePage | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [loading, setLoading] = useState(false);
    const [open, setOpen] = useState<OfflinePayment | null>(null);

    const load = useCallback(async () => {
        setLoading(true);
        try {
            const res: any = await offlineApi.list({ method, match, q: q.trim() || undefined, date_from: from || undefined, date_to: to || undefined, page });
            if (isOk(res)) {
                setData(res.data.result);
                setError(null);
            } else setError(errorOf(res, t("Could not load offline payments.")));
        } catch (e: any) {
            setError(e?.message || t('Could not reach the server.'));
        } finally {
            setLoading(false);
        }
    }, [method, match, q, from, to, page]);
    useEffect(() => {
        const h = setTimeout(() => void load(), 250);
        return () => clearTimeout(h);
    }, [load]);
    useEffect(() => setPage(1), [method, match, q, from, to]);

    return (
        <Screen title={t('Offline payments')} subtitle={t('Paybill, cash and other offline fares, and the vehicle each maps to')} refreshing={loading && !!data} onRefresh={load} maxWidth={980}>
            {data ? (
                <StatGrid>
                    <Stat label={t('Payments (filtered)')} value={String(data.count)} icon="receipt-outline" tone="brand" />
                    <Stat label={t('Amount')} value={money(data.total, { compact: true })} icon="cash-outline" tone="success" />
                    <Stat label={t('Unmatched')} value={String(data.unmatched_count)} icon="help-circle-outline" tone={data.unmatched_count ? 'warning' : 'neutral'} hint={data.unmatched_count ? money(data.unmatched_total) : t('All mapped')} />
                </StatGrid>
            ) : null}
            <Tabs<NonNullable<OfflineFilters['method']>>
                value={method}
                onChange={setMethod}
                options={[
                    { value: 'ALL', label: t('All methods') },
                    { value: 'PAYBILL', label: t('Paybill'), icon: 'phone-portrait-outline' },
                    { value: 'CASH', label: t('Cash'), icon: 'cash-outline' },
                    { value: 'OTHER', label: t('Other') },
                ]}
            />
            <Tabs<NonNullable<OfflineFilters['match']>>
                value={match}
                onChange={setMatch}
                options={[
                    { value: 'ALL', label: t('All') },
                    { value: 'MATCHED', label: t('Mapped to a vehicle'), icon: 'checkmark-circle-outline' },
                    { value: 'UNMATCHED', label: t('Unmatched'), icon: 'help-circle-outline', badge: data?.unmatched_count || undefined },
                ]}
            />
            <SearchBar value={q} onChangeText={setQ} placeholder={t('M-Pesa code or phone')} grow={false} />
            <FormRow>
                <CustomTextField label={t('From')} value={from} onChangeText={setFrom} placeholder="YYYY-MM-DD" />
                <CustomTextField label={t('To')} value={to} onChangeText={setTo} placeholder="YYYY-MM-DD" />
            </FormRow>
            {error ? <Banner text={error} tone="danger" /> : null}
            {data?.unverified?.count ? (
                <Banner
                    tone="warning"
                    text={t('{count} JamboPay notice(s) could not be verified and are not counted. Check them in JamboPay: {list}', {
                        count: data.unverified.count,
                        list: data.unverified.results.slice(0, 5).map((u) => `${u.ref} (${money(u.amount)}, ${u.account})`).join('; '),
                    })}
                />
            ) : null}
            {!data && loading ? <Loading /> : null}
            {data && !data.results.length ? <Empty icon="receipt-outline" title={t('No offline payments')} text={t('Paybill payments appear here as M-Pesa confirms them.')} /> : null}
            {data?.results.length ? (
                <Card padded={false}>
                    {data.results.map((p, i) => {
                        const m = KIND_META[p.kind];
                        return (
                            <Row
                                key={p.id}
                                first={i === 0}
                                icon={m.icon}
                                color={p.matched ? m.color : C.quiet}
                                title={p.vehicle ? `${p.vehicle.registration ?? 'Vehicle'} · ${p.vehicle.sacco ?? ''}` : p.sacco_wallet ? t('{value} · sacco wallet', { value: p.sacco_wallet.sacco ?? t('Sacco') }) : t('Unmatched — no vehicle')}
                                subtitle={[p.reference, p.msisdn, p.collection_account ? `wallet ${p.collection_account}` : p.sacco_wallet ? `sacco wallet ${p.sacco_wallet.account_number}` : null, dateTime(p.created)].filter(Boolean).join(' · ')}
                                onPress={() => setOpen(p)}
                                right={
                                    <View style={{ alignItems: 'flex-end', gap: 3 }}>
                                        <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{money(p.amount)}</Text>
                                        <Pill label={p.matched ? m.label : t('Map it')} tone={p.matched ? 'success' : 'warning'} />
                                    </View>
                                }
                            />
                        );
                    })}
                </Card>
            ) : null}
            {data && data.pages > 1 ? (
                <View className="flex-row items-center" style={{ gap: 10 }}>
                    <SheetButton label={t('Previous')} variant="secondary" grow disabled={page <= 1} onPress={() => setPage((x) => Math.max(1, x - 1))} />
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5 }}>
                        {data.page} / {data.pages}
                    </Text>
                    <SheetButton label={t('Next')} variant="secondary" grow disabled={page >= data.pages} onPress={() => setPage((x) => Math.min(data.pages, x + 1))} />
                </View>
            ) : null}
            <PaymentSheet payment={open} onClose={() => setOpen(null)} onMapped={() => { setOpen(null); void load(); }} />
        </Screen>
    );
}

function PaymentSheet({ payment: p, onClose, onMapped }: { payment: OfflinePayment | null; onClose: () => void; onMapped: () => void }) {
    const { theme } = useListTokens();
    const alert = useAlert();
    const [reg, setReg] = useState('');
    const [busy, setBusy] = useState(false);
    useEffect(() => setReg(''), [p?.id]);
    if (!p) return null;
    const map = async () => {
        setBusy(true);
        try {
            const res: any = await offlineApi.map(p.id, reg.trim());
            if (isOk(res)) {
                alert(t('Mapped'), t('{reference} now belongs to {value}.', { reference: p.reference, value: res.data.payment?.vehicle?.registration ?? reg }), undefined, 'success');
                onMapped();
            } else alert(t('Not mapped'), errorOf(res, 'Try again.'));
        } finally {
            setBusy(false);
        }
    };
    return (
        <Sheet visible={!!p} onClose={onClose} title={money(p.amount)} subtitle={`${p.method} · ${p.reference}`}>
            <Card>
                <KV label={t('Vehicle')} value={p.vehicle?.registration ?? 'Unmatched'} strong />
                {p.vehicle ? <KV label={t('Sacco')} value={p.vehicle.sacco ?? '—'} /> : null}
                {p.vehicle?.service_scope ? <KV label={t('Service')} value={p.vehicle.service_scope === 'INTERCITY' ? 'Intercity' : 'Intracity'} /> : null}
                <KV label={t('Vehicle wallet')} value={p.collection_account ?? '—'} />
                {p.sacco_wallet ? <KV label={t('Sacco wallet')} value={`${p.sacco_wallet.account_number} · ${p.sacco_wallet.sacco ?? ''}`} /> : null}
                <KV label={t('Paid from')} value={p.msisdn ?? '—'} />
                <KV label={t('When')} value={dateTime(p.created)} />
                <KV label={t('Status')} value={p.status} />
                {p.trip ? <KV label={t('Trip')} value={p.trip.slice(0, 8)} /> : null}
                {p.recorded_by ? <KV label={t('Recorded by')} value={p.recorded_by} /> : null}
                {p.description ? <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>{p.description}</Text> : null}
            </Card>
            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14.5 }}>{p.matched ? t('Correct the vehicle') : t('Map to a vehicle')}</Text>
            <CustomTextField label={t('Vehicle registration')} value={reg} onChangeText={setReg} autoCapitalize="characters" placeholder={t('e.g. KDA123A')} />
            <SheetButton label={p.matched ? t('Move to this vehicle') : t('Map payment')} icon="git-merge-outline" loading={busy} disabled={!reg.trim()} onPress={map} />
            <Banner text={t('Mapping only corrects the record. If the money went to the wrong wallet, move it in JamboPay too.')} tone="info" />
        </Sheet>
    );
}
