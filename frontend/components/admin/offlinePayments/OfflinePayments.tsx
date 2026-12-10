// components/admin/offlinePayments/OfflinePayments.tsx
//
// Admin Panel → Offline payments: every offline fare payment (Lipa na M-Pesa paybill,
// cash, other offline methods) and the vehicle it maps to: registration, sacco, wallet
// account and trip. Unmatched paybill payments (the account number was no vehicle
// wallet) can be mapped to a vehicle by registration. api/offlinePaymentsApi.ts.

import { SearchBar } from '@/components/common/SearchBar';
import offlineApi, { errorOf, isOk, type OfflineFilters, type OfflinePage, type OfflinePayment } from '@/api/offlinePaymentsApi';
import { useAlert } from '@/components/common/AlertProvider';
import { CustomTextField } from '@/components/common/CustomTextField';
import { FormRow, SheetButton, useListTokens } from '@/components/common/listScreen';
import { Banner, Card, dateTime, Empty, KV, Loading, money, Pill, Row, Screen, Sheet, Stat, StatGrid, Tabs, type IconName } from '@/components/ui/mobileKit';
import React, { useCallback, useEffect, useState } from 'react';
import { Text, View } from 'react-native';

const KIND_META: Record<OfflinePayment['kind'], { label: string; icon: IconName; color: string }> = {
    PAYBILL: { label: 'Paybill', icon: 'phone-portrait-outline', color: '#10b981' },
    CASH: { label: 'Cash', icon: 'cash-outline', color: '#f59e0b' },
    OTHER: { label: 'Other', icon: 'ellipsis-horizontal-circle-outline', color: '#64748b' },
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
            } else setError(errorOf(res, 'Could not load offline payments.'));
        } catch (e: any) {
            setError(e?.message || 'Could not reach the server.');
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
        <Screen title="Offline payments" subtitle="Paybill, cash and other offline fares, and the vehicle each maps to" refreshing={loading && !!data} onRefresh={load} maxWidth={980}>
            {data ? (
                <StatGrid>
                    <Stat label="Payments (filtered)" value={String(data.count)} icon="receipt-outline" tone="brand" />
                    <Stat label="Amount" value={money(data.total, { compact: true })} icon="cash-outline" tone="success" />
                    <Stat label="Unmatched" value={String(data.unmatched_count)} icon="help-circle-outline" tone={data.unmatched_count ? 'warning' : 'neutral'} hint={data.unmatched_count ? money(data.unmatched_total) : 'All mapped'} />
                </StatGrid>
            ) : null}
            <Tabs<NonNullable<OfflineFilters['method']>>
                value={method}
                onChange={setMethod}
                options={[
                    { value: 'ALL', label: 'All methods' },
                    { value: 'PAYBILL', label: 'Paybill', icon: 'phone-portrait-outline' },
                    { value: 'CASH', label: 'Cash', icon: 'cash-outline' },
                    { value: 'OTHER', label: 'Other' },
                ]}
            />
            <Tabs<NonNullable<OfflineFilters['match']>>
                value={match}
                onChange={setMatch}
                options={[
                    { value: 'ALL', label: 'All' },
                    { value: 'MATCHED', label: 'Mapped to a vehicle', icon: 'checkmark-circle-outline' },
                    { value: 'UNMATCHED', label: 'Unmatched', icon: 'help-circle-outline', badge: data?.unmatched_count || undefined },
                ]}
            />
            <SearchBar value={q} onChangeText={setQ} placeholder="Search M-Pesa code, phone, registration or wallet number" grow={false} />
            <FormRow>
                <CustomTextField label="From" value={from} onChangeText={setFrom} placeholder="YYYY-MM-DD" />
                <CustomTextField label="To" value={to} onChangeText={setTo} placeholder="YYYY-MM-DD" />
            </FormRow>
            {error ? <Banner text={error} tone="danger" /> : null}
            {!data && loading ? <Loading /> : null}
            {data && !data.results.length ? <Empty icon="receipt-outline" title="No offline payments" text="Paybill payments appear here as M-Pesa confirms them." /> : null}
            {data?.results.length ? (
                <Card padded={false}>
                    {data.results.map((p, i) => {
                        const m = KIND_META[p.kind];
                        return (
                            <Row
                                key={p.id}
                                first={i === 0}
                                icon={m.icon}
                                color={p.matched ? m.color : '#f59e0b'}
                                title={p.vehicle ? `${p.vehicle.registration ?? 'Vehicle'} · ${p.vehicle.sacco ?? ''}` : p.sacco_wallet ? `${p.sacco_wallet.sacco ?? 'Sacco'} · sacco wallet` : 'Unmatched — no vehicle'}
                                subtitle={[p.reference, p.msisdn, p.collection_account ? `wallet ${p.collection_account}` : p.sacco_wallet ? `sacco wallet ${p.sacco_wallet.account_number}` : null, dateTime(p.created)].filter(Boolean).join(' · ')}
                                onPress={() => setOpen(p)}
                                right={
                                    <View style={{ alignItems: 'flex-end', gap: 3 }}>
                                        <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 13 }}>{money(p.amount)}</Text>
                                        <Pill label={p.matched ? m.label : 'Map it'} tone={p.matched ? 'success' : 'warning'} />
                                    </View>
                                }
                            />
                        );
                    })}
                </Card>
            ) : null}
            {data && data.pages > 1 ? (
                <View className="flex-row items-center" style={{ gap: 10 }}>
                    <SheetButton label="Previous" variant="secondary" grow disabled={page <= 1} onPress={() => setPage((x) => Math.max(1, x - 1))} />
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12.5 }}>
                        {data.page} / {data.pages}
                    </Text>
                    <SheetButton label="Next" variant="secondary" grow disabled={page >= data.pages} onPress={() => setPage((x) => Math.min(data.pages, x + 1))} />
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
                alert('Mapped', `${p.reference} now belongs to ${res.data.payment?.vehicle?.registration ?? reg}.`, undefined, 'success');
                onMapped();
            } else alert('Not mapped', errorOf(res, 'Try again.'));
        } finally {
            setBusy(false);
        }
    };
    return (
        <Sheet visible={!!p} onClose={onClose} title={money(p.amount)} subtitle={`${p.method} · ${p.reference}`}>
            <Card>
                <KV label="Vehicle" value={p.vehicle?.registration ?? 'Unmatched'} strong />
                {p.vehicle ? <KV label="Sacco" value={p.vehicle.sacco ?? '—'} /> : null}
                {p.vehicle?.service_scope ? <KV label="Service" value={p.vehicle.service_scope === 'INTERCITY' ? 'Intercity' : 'Intracity'} /> : null}
                <KV label="Vehicle wallet" value={p.collection_account ?? '—'} />
                {p.sacco_wallet ? <KV label="Sacco wallet" value={`${p.sacco_wallet.account_number} · ${p.sacco_wallet.sacco ?? ''}`} /> : null}
                <KV label="Paid from" value={p.msisdn ?? '—'} />
                <KV label="When" value={dateTime(p.created)} />
                <KV label="Status" value={p.status} />
                {p.trip ? <KV label="Trip" value={p.trip.slice(0, 8)} /> : null}
                {p.recorded_by ? <KV label="Recorded by" value={p.recorded_by} /> : null}
                {p.description ? <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12 }}>{p.description}</Text> : null}
            </Card>
            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 13.5 }}>{p.matched ? 'Correct the vehicle' : 'Map to a vehicle'}</Text>
            <CustomTextField label="Vehicle registration" value={reg} onChangeText={setReg} autoCapitalize="characters" placeholder="e.g. KDA123A" />
            <SheetButton label={p.matched ? 'Move to this vehicle' : 'Map payment'} icon="git-merge-outline" loading={busy} disabled={!reg.trim()} onPress={map} />
            <Banner text="Mapping only corrects the record. If the money went to the wrong wallet, move it in JamboPay too." tone="info" />
        </Sheet>
    );
}
