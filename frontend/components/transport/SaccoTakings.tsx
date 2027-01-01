// components/transport/SaccoTakings.tsx
//
// Transport console -> Takings -> By vehicle: what each of the sacco's vehicles took, by
// paybill, other cashless and cash, for a period. Each fare is one record that belongs to
// both the vehicle and the sacco, so the total counts it once; the money is in the vehicles'
// own wallets. Tap a vehicle for its payments. Fares paid to the sacco's own wallet without a
// vehicle are listed for an admin to assign.
// Backend: transport/utils/matatu.py (GetSaccoTakings, GetVehicleTakings, AssignFareVehicle).

import { C } from '@/utils/looks';
import transportApi, { ksh, type FareRow } from '@/api/transportApi';
import { AdminFormSheet, AdminSheet, EmptyState, StatChip } from '@/components/common/listScreen';
import React, { useState } from 'react';
import { useWindowDimensions, View } from 'react-native';
import { FareList } from './matatu';
import { Card, Muted, PickList, Pill, Row, Status, useLoad, useSubmit } from './ui';
import { t } from '@/utils/i18n';

export default function SaccoTakings({ from, to }: { from: string; to: string }) {
    const { data, error, loading, reload } = useLoad(() => transportApi.saccoTakings(from, to), [from, to]);
    const wide = useWindowDimensions().width >= 700;
    const [open, setOpen] = useState<{ id: string; registration: string } | null>(null);
    const [assign, setAssign] = useState<FareRow | null>(null);
    if (!data) return <Status error={error} loading={loading} />;
    const k = data.totals;
    const other = (Number(k.cashless) - Number(k.by_kind.PAYBILL.amount)).toFixed(2);
    return (
        <View style={{ gap: 12 }}>
            <Status error={error} />
            <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                <StatChip label={t('All fares')} value={ksh(k.total)} color={C.strong} />
                <StatChip label={t('Paybill')} value={ksh(k.by_kind.PAYBILL.amount)} />
                <StatChip label={t('Prompts and wallets')} value={ksh(other)} />
                <StatChip label={t('Cash')} value={ksh(k.cash)} />
                {k.pending ? <StatChip label={t('Waiting')} value={String(k.pending)} color={C.quiet} /> : null}
            </View>
            <Muted>{t('Each fare is counted once. Paybill, prompt and wallet fares are in the vehicles’ own wallets; cash is with their crews.')}</Muted>
            {data.unassigned.count ? (
                <Card tint={C.quiet} title={t('Paid to the sacco’s wallet')} sub={t('{total} without a vehicle. Assign each one so it shows in that vehicle’s records; the money stays in the sacco’s wallet.', { total: ksh(data.unassigned.total) })}>
                    <FareList rows={data.unassigned.payments} onPress={setAssign} />
                </Card>
            ) : null}
            {data.vehicles.length ? (
                <Card>
                    <Row head cells={wide ? [t('Vehicle'), t('Trips'), t('Paybill'), t('All cashless'), t('Cash'), t('Total')] : [t('Vehicle'), t('Cashless'), t('Cash'), t('Total')]} />
                    {data.vehicles.map((v) => {
                        const name = (
                            <View key="v" style={{ gap: 3 }}>
                                <Muted>{v.registration}</Muted>
                                {v.to_check ? <Pill label={t('{n} not the exact fare', { n: v.to_check })} color={C.quiet} /> : null}
                            </View>
                        );
                        return (
                            <Row
                                key={v.vehicle}
                                onPress={() => setOpen({ id: v.vehicle, registration: v.registration })}
                                cells={wide ? [name, String(v.trips), ksh(v.paybill), ksh(v.cashless), ksh(v.cash), ksh(v.total)] : [name, ksh(v.cashless), ksh(v.cash), ksh(v.total)]}
                            />
                        );
                    })}
                </Card>
            ) : (
                <EmptyState icon="bus-outline" title={t('No vehicles yet')} message={t('Add them in Vehicles.')} />
            )}
            {open ? <VehicleSheet vehicle={open} from={from} to={to} onClose={() => setOpen(null)} /> : null}
            {assign ? (
                <AssignSheet
                    payment={assign}
                    vehicles={data.vehicles.map((v) => ({ id: v.vehicle, title: v.registration }))}
                    onClose={() => setAssign(null)}
                    onDone={() => {
                        setAssign(null);
                        void reload();
                    }}
                />
            ) : null}
        </View>
    );
}

function VehicleSheet({ vehicle, from, to, onClose }: { vehicle: { id: string; registration: string }; from: string; to: string; onClose: () => void }) {
    const { data, error, loading } = useLoad(() => transportApi.vehicleTakings(vehicle.id, { from_date: from, to_date: to }), [vehicle.id, from, to]);
    return (
        <AdminSheet visible onClose={onClose} title={vehicle.registration} subtitle={from === to ? from : `${from} → ${to}`} icon="bus-outline" width={680}>
            <Status error={error} loading={loading && !data} />
            {data ? (
                <View style={{ gap: 10 }}>
                    <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                        <StatChip label={t('In the wallet')} value={ksh(data.totals.cashless)} color={C.strong} />
                        <StatChip label={t('Cash')} value={ksh(data.totals.cash)} />
                        <StatChip label={t('Account number')} value={data.pay.account ?? t('No wallet')} color={data.pay.account ? undefined : C.danger} />
                    </View>
                    {data.payments.length ? <FareList rows={data.payments} /> : <Muted>{t('No fares in this period.')}</Muted>}
                    {data.totals.count + data.totals.pending > data.payments.length && data.payments.length >= 200 ? <Muted>{t('Showing the latest 200. Pick a shorter period for the rest.')}</Muted> : null}
                </View>
            ) : null}
        </AdminSheet>
    );
}

function AssignSheet({ payment, vehicles, onClose, onDone }: { payment: FareRow; vehicles: { id: string; title: string }[]; onClose: () => void; onDone: () => void }) {
    const [vehicle, setVehicle] = useState('');
    const s = useSubmit();
    return (
        <AdminFormSheet visible onClose={onClose} title={t('Which vehicle?')} subtitle={[ksh(payment.amount), payment.reference].filter(Boolean).join(' · ')} icon="git-merge-outline" submitLabel={t('Assign')} submitting={s.saving} onSubmit={() => (vehicle ? void s.run(() => transportApi.assignFareVehicle(payment.id, vehicle), onDone) : s.setError(t('Pick the vehicle.')))} error={s.error} width={520}>
            <PickList label={t('Vehicle')} options={vehicles} value={vehicle} onChange={setVehicle} />
        </AdminFormSheet>
    );
}
