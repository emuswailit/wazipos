// components/transport/Takings.tsx
//
// Transport console -> Takings, for a date range:
//   By vehicle   what each vehicle took, paybill, prompts and cash (SaccoTakings.tsx)
//   Payments     every fare payment (cash, M-Pesa / Airtel, wallet), its status and vehicle
//   Tickets      every ticket sold (passenger, route, destination, fare, seller)
//   Settlements  money moved on from vehicles' collections
//   Dues paid    sacco subscription payments by vehicles / riders
// Backend: transport_utils.get_entity_ticket_payments / get_entity_tickets /
// get_entity_ticket_payment_settlements, get_vehicle_subscription_payments.

import { C } from '@/utils/looks';
import transportApi, { ksh, personName } from '@/api/transportApi';
// REPLACED 2026-12-31 (matatu flow): earlier code, kept for reference
// import { EmptyState, SegmentedControl, StatChip } from '@/components/common/listScreen';
// import React, { useMemo, useState } from 'react';
// import { View } from 'react-native';
import { ChoiceChips, EmptyState, StatChip } from '@/components/common/listScreen';
import React, { useMemo, useState } from 'react';
import { View } from 'react-native';
import SaccoTakings from './SaccoTakings';
import { Card, DateRange, Pill, Row, Status, today, useLoad, when } from './ui';
import { t as tx } from '@/utils/i18n';

// REPLACED 2026-12-31 (matatu flow): earlier code, kept for reference
// type Kind = 'payments' | 'tickets' | 'settlements' | 'dues';
type Kind = 'vehicles' | 'payments' | 'tickets' | 'settlements' | 'dues';
const STATUS_COLOR: Record<string, string> = { get SUCCESS() { return C.strong; }, get SETTLED() { return C.strong; }, get PENDING() { return C.quiet; }, get INITIATED() { return C.quiet; }, get FAILED() { return C.danger; } };

export default function Takings() {
    // REPLACED 2026-12-31 (matatu flow): earlier code, kept for reference
    // const [kind, setKind] = useState<Kind>('payments');
    // const [range, setRange] = useState({ from: today(), to: today() });
    // const { data, error, loading } = useLoad<any[]>(() => {
    const [kind, setKind] = useState<Kind>('vehicles');
    const [range, setRange] = useState({ from: today(), to: today() });
    const { data, error, loading } = useLoad<any[]>(() => {
        if (kind === 'vehicles') return Promise.resolve([]); // SaccoTakings loads its own
        if (kind === 'payments') return transportApi.payments(range.from, range.to);
        if (kind === 'tickets') return transportApi.tickets(range.from, range.to);
        if (kind === 'settlements') return transportApi.settlements(range.from, range.to);
        return transportApi.subscriptionPayments();
    }, [kind, range.from, range.to]);

    const rows = useMemo(() => {
        if (kind !== 'dues') return data ?? [];
        // Dues come back for all time: keep the chosen period.
        return (data ?? []).filter((p: any) => String(p.created).slice(0, 10) >= range.from && String(p.created).slice(0, 10) <= range.to);
    }, [data, kind, range]);

    const totals = useMemo(() => {
        const ok = kind === 'payments' || kind === 'dues' ? rows.filter((p: any) => ['SUCCESS', 'SETTLED'].includes(String(p.status))) : rows;
        const sum = ok.reduce((s: number, p: any) => s + Number(p.amount ?? p.fare ?? 0), 0);
        return { n: rows.length, okN: ok.length, sum };
    }, [rows, kind]);

    return (
        <View style={{ gap: 12 }}>
            {
            // REPLACED 2026-12-31 (matatu flow): earlier code, kept for reference
            // <SegmentedControl
            //     options={[
            //         { key: 'payments', label: tx('Payments') },
            //         { key: 'tickets', label: tx('Tickets') },
            //         { key: 'settlements', label: tx('Settlements') },
            //         { key: 'dues', label: tx('Dues paid') },
            // END REPLACED
            }
            <ChoiceChips<Kind>
                options={[
                    { value: 'vehicles', label: tx('By vehicle') },
                    { value: 'payments', label: tx('Payments') },
                    { value: 'tickets', label: tx('Tickets') },
                    { value: 'settlements', label: tx('Settlements') },
                    { value: 'dues', label: tx('Dues paid') },
                ]}
                value={kind}
                onChange={setKind}
            // REPLACED 2026-12-31 (matatu flow): earlier code, kept for reference
            //     variant="mobile"
            // />
            // <DateRange from={range.from} to={range.to} onChange={(from, to) => setRange({ from, to })} />
            />
            <DateRange from={range.from} to={range.to} onChange={(from, to) => setRange({ from, to })} />
            {kind === 'vehicles' ? <SaccoTakings from={range.from} to={range.to} /> : (
            <>
            <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                <StatChip label={kind === 'tickets' ? tx('Tickets') : tx('Records')} value={String(totals.n)} />
                {kind === 'payments' || kind === 'dues' ? <StatChip label={tx('Successful')} value={String(totals.okN)} color={C.strong} /> : null}
                <StatChip label={kind === 'tickets' ? tx('Fares') : tx('Total')} value={ksh(totals.sum)} />
            </View>
            <Status error={error} loading={loading && !data} />
            {data && !rows.length ? <EmptyState icon="cash-outline" title={tx('Nothing in this period')} /> : null}
            {rows.length ? (
                <Card>
                    {kind === 'payments' ? (
                        <>
                            <Row head cells={['When', 'Vehicle', 'Method', 'Amount', 'Status']} />
                            {rows.map((p: any) => (
                                <Row
                                    key={p.id}
                                    cells={[
                                        `${when(p.created)}${p.reference_number ? `\n${p.reference_number}` : ''}`,
                                        p.vehicle_title || '—',
                                        [p.payment_method_title, p.telco].filter(Boolean).join(' · ') || '—',
                                        ksh(p.amount),
                                        <Pill key="s" label={String(p.status || '—').toLowerCase()} color={STATUS_COLOR[p.status] ?? C.quiet} />,
                                    ]}
                                />
                            ))}
                        </>
                    ) : kind === 'tickets' ? (
                        <>
                            <Row head cells={['When', 'Passenger', 'Vehicle', tx("Route → stop"), 'Fare', 'Sold by']} />
                            {rows.map((t: any) => (
                                <Row
                                    key={t.id}
                                    cells={[
                                        when(t.created),
                                        personName(t) === 'Unnamed' ? t.reference_number || '—' : personName(t),
                                        t.vehicle_registration || '—',
                                        [t.route_title, t.destination_title].filter(Boolean).join(' → ') || '—',
                                        ksh(t.fare),
                                        t.owner_title || '—',
                                    ]}
                                />
                            ))}
                        </>
                    ) : kind === 'settlements' ? (
                        <>
                            <Row head cells={['When', 'Vehicle', tx("From → To"), 'Amount']} />
                            {rows.map((s: any) => (
                                <Row key={s.id} cells={[when(s.created), s.vehicle_title || '—', `${s.account_from || '—'} → ${s.account_to || '—'}`, ksh(s.amount)]} />
                            ))}
                        </>
                    ) : (
                        <>
                            <Row head cells={['When', 'Subscription', 'Covers', 'Amount', 'Status']} />
                            {rows.map((p: any) => (
                                <Row
                                    key={p.id}
                                    cells={[
                                        when(p.created),
                                        p.sacco_subscription_title || '—',
                                        p.valid_from ? `${p.valid_from} → ${p.valid_to ?? ''}` : '—',
                                        ksh(p.amount),
                                        <Pill key="s" label={String(p.status || '—').toLowerCase()} color={STATUS_COLOR[p.status] ?? C.quiet} />,
                                    ]}
                                />
                            ))}
                        </>
                    )}
                </Card>
            ) : null}
            </>
            )}
        </View>
    );
}
