// components/transport/Trips.tsx
//
// Transport console -> Trips: trips by departure window, each with the origin, destination and fare its
// crew set (or a saved route).
// Starting a trip closes the vehicle's open one; tickets are sold against the open trip
// (crew desk, USSD, passengers' Pay fare). Tap a trip for its tickets.
// Backend: transport/utils/trip_utils.py (CreateTrip / UpdateTrip / GetEntityTrips),
// vehicle_utils.get_trip_details.

// REPLACED 2026-12-31 (matatu flow): earlier code, kept for reference
// import transportApi, { isTrue, ksh, personName, type Route, type Trip, type Vehicle } from '@/api/transportApi';
// import { AdminFormSheet, AdminSheet, EmptyState, FormRow, FormSection, SheetButton } from '@/components/common/listScreen';
// import { CustomTextField } from '@/components/common/CustomTextField';
// import { DateField } from '@/components/common/DateField';
// import React, { useState } from 'react';
// import { View } from 'react-native';
// import { Card, cleanTime, DateRange, daysAgo, hhmm, IconButton, Muted, PickList, Pill, Row, Status, today, useFields, useLoad, useSubmit } from './ui';
// END REPLACED
import { C } from '@/utils/looks';
import transportApi, { isTrue, ksh, personName, type Trip } from '@/api/transportApi';
import { AdminSheet, EmptyState, SheetButton, StatChip } from '@/components/common/listScreen';
import React, { useState } from 'react';
import { View } from 'react-native';
import { FareList, TripTermsSheet } from './matatu';
import { Card, DateRange, daysAgo, hhmm, IconButton, Muted, Pill, Row, Status, today, useLoad } from './ui';
import { t as tx } from '@/utils/i18n';

// sold_seats always starts with "D" (the driver's seat): count passengers only.
const seatsCount = (x: any) => (Array.isArray(x) ? x.filter((s) => s !== 'D').length : typeof x === 'number' ? x : null);

export default function Trips() {
    const [range, setRange] = useState({ from: daysAgo(6), to: today() });
    const { data, error, loading, reload } = useLoad(async () => {
        // REPLACED 2026-12-31 (matatu flow): earlier code, kept for reference
        // const [trips, vehicles, routes] = await Promise.all([transportApi.trips(range.from, range.to), transportApi.vehicles(), transportApi.routes()]);
        // return { trips, vehicles, routes };
        const [trips, vehicles] = await Promise.all([transportApi.trips(range.from, range.to), transportApi.vehicles()]);
        return { trips, vehicles };
    }, [range.from, range.to]);
    const [starting, setStarting] = useState(false);
    const [open, setOpen] = useState<string | null>(null);
    const [busy, setBusy] = useState<string | null>(null);

    const close = async (t: Trip) => {
        setBusy(t.id);
        try {
            await transportApi.saveTrip({ trip_id: t.id, is_active: 'false' });
        } catch {
            /* the list shows it is still open */
        }
        setBusy(null);
        void reload();
    };

    return (
        <View style={{ gap: 12 }}>
            <View className="flex-row flex-wrap items-end" style={{ gap: 8 }}>
                <View style={{ flex: 1, minWidth: 280 }}>
                    <DateRange from={range.from} to={range.to} onChange={(from, to) => setRange({ from, to })} />
                </View>
                <SheetButton label={tx('Start a trip')} icon="play-outline" onPress={() => setStarting(true)} />
            </View>
            <Muted>{tx('Trips recorded in this period (by the day they were set up).')}</Muted>
            <Status error={error} loading={loading && !data} />
            {data && !data.trips.length ? <EmptyState icon="navigate-outline" title={tx('No trips in this period')} message={tx('Crew start trips from their desk; you can start one here too.')} /> : null}
            {data?.trips.length ? (
                <Card>
                    {
                    // REPLACED 2026-12-31 (matatu flow): earlier code, kept for reference
                    // <Row head cells={['Departure', 'Vehicle', 'Route', tx("Seats sold"), 'Status', '']} flex={[1.4, 1, 2, 1, 1, 1]} />
                    }
                    <Row head cells={[tx('Departure'), tx('Vehicle'), tx('Trip'), tx('Fare'), tx('Status'), '']} flex={[1.4, 1, 2, 1, 1, 1]} />
                    {data.trips.map((t) => {
                        const sold = seatsCount(t.sold_seats);
                        return (
                            <Row
                                key={t.id}
                                flex={[1.4, 1, 2, 1, 1, 1]}
                                onPress={() => setOpen(t.id)}
                                cells={[
                                    `${t.departure_date} ${hhmm(t.departure_time)}`,
                                    t.vehicle_registration || '—',
                                    t.route_title || '—',
                                    // REPLACED 2026-12-31 (matatu flow): earlier code, kept for reference
                                    // sold !== null ? `${sold}${t.vehicle_seats ? ` / ${t.vehicle_seats}` : ''}` : '—',
                                    t.fare ? ksh(t.fare) : sold ? tx('{n} seats sold', { n: sold }) : '—',
                                    <Pill key="s" label={isTrue(t.is_active) ? tx('Open') : tx('Closed')} color={isTrue(t.is_active) ? C.strong : C.quiet} />,
                                    isTrue(t.is_active) ? (
                                        <IconButton key="c" icon="stop-circle-outline" label={busy === t.id ? tx('Closing…') : tx('Close')} color={C.danger} onPress={() => void close(t)} />
                                    ) : (
                                        ''
                                    ),
                                ]}
                            />
                        );
                    })}
                </Card>
            ) : null}
            {starting ? (
                // REPLACED 2026-12-31 (matatu flow): earlier code, kept for reference
                // <StartTripSheet
                //     vehicles={(data?.vehicles ?? []).filter((v) => isTrue(v.is_active))}
                //     routes={data?.routes ?? []}
                <TripTermsSheet
                    vehicles={(data?.vehicles ?? [])
                        .filter((v) => isTrue(v.is_active) && !['Bodaboda', 'Tuktuk'].includes(v.vehicle_type ?? ''))
                        .map((v) => ({ id: v.id, title: v.registration, sub: v.driver_title ?? undefined, routes: (v.routes ?? []).map((r: any) => ({ id: r.id, title: r.title })) }))}
                    onClose={() => setStarting(false)}
                    onSaved={() => {
                        setStarting(false);
                        void reload();
                    }}
                />
            ) : null}
            {open ? <TripSheet trip={open} onClose={() => setOpen(null)} /> : null}
        </View>
    );
}

// REPLACED 2026-12-31 (matatu flow): earlier code, kept for reference
// export function StartTripSheet({ vehicles, routes, fixedVehicle, onClose, onSaved }: { vehicles: Vehicle[]; routes: Route[] | { id: string; title: string }[]; fixedVehicle?: string; onClose: () => void; onSaved: () => void }) {
//     const now = new Date();
//     const later = new Date(now.getTime() + 5 * 60000);
//     const { v, set, bind } = useFields({
//         vehicle: fixedVehicle ?? '',
//         route: '',
//         departure_date: today(),
//         departure_time: `${String(later.getHours()).padStart(2, '0')}:${String(later.getMinutes()).padStart(2, '0')}`,
//     });
//     const s = useSubmit();
//     const vehicle = vehicles.find((x) => x.id === v.vehicle);
//     const vehicleRoutes = vehicle ? (vehicle.routes ?? []).map((r: any) => ({ id: r.id, title: r.title })) : (routes as any[]).map((r) => ({ id: r.id, title: r.title }));
//     const save = () => {
//         if (!v.vehicle) return s.setError(tx("Pick the vehicle."));
//         if (!v.route) return s.setError(tx("Pick the route."));
//         const time = cleanTime(v.departure_time);
//         if (!time) return s.setError(tx("Enter the departure time as HH:MM."));
//         void s.run(() => transportApi.saveTrip({ vehicle: v.vehicle, route: v.route, departure_date: v.departure_date.slice(0, 10), departure_time: time }), onSaved);
//     };
//     return (
//         <AdminFormSheet visible onClose={onClose} title={tx('Start a trip')} subtitle={tx('The vehicle’s open trip, if any, is closed.')} icon="play-outline" submitLabel={tx('Start')} submitting={s.saving} onSubmit={save} error={s.error} width={560}>
//             {!fixedVehicle ? (
//                 <FormSection title={tx('Vehicle')}>
//                     <PickList label={tx('Vehicle')} options={vehicles.map((x) => ({ id: x.id, title: x.registration, sub: x.driver_title ?? undefined }))} value={v.vehicle} onChange={(x: string) => { set('vehicle', x); set('route', ''); }} empty={tx("No active vehicles.")} />
//                 </FormSection>
//             ) : null}
//             <FormSection title={tx('Route')}>
//                 <PickList label={tx('Route')} options={vehicleRoutes} value={v.route} onChange={(x: string) => set('route', x)} empty={tx("This vehicle has no routes: add them in Vehicles.")} />
//             </FormSection>
//             <FormSection title={tx('Departure')} hint={tx('Not in the past.')}>
//                 <FormRow>
//                     <DateField label={tx('Date')} value={v.departure_date} onChangeText={(x: string) => set('departure_date', x)} />
//                     <CustomTextField label={tx('Time')} placeholder="HH:MM" {...bind('departure_time')} />
//                 </FormRow>
//             </FormSection>
//         </AdminFormSheet>
//     );
// }
// END REPLACED

// REPLACED 2026-12-31 (matatu flow): earlier code, kept for reference
// function TripSheet({ trip, onClose }: { trip: string; onClose: () => void }) {
//     const { data, error, loading } = useLoad(() => transportApi.trip(trip), [trip]);
//     const tickets = data?.trip_tickets ?? [];
//     const total = tickets.reduce((s, t) => s + Number(t.fare || 0), 0);
//     return (
//         <AdminSheet visible onClose={onClose} title={data ? `${data.vehicle_registration ?? ''} · ${data.route_title ?? ''}` : tx('Trip')} subtitle={data ? `${data.departure_date} ${hhmm(data.departure_time)}` : undefined} icon="navigate-outline" width={720}>
//             <Status error={error} loading={loading && !data} />
//             {data ? (
//                 <View style={{ gap: 8 }}>
//                     <Muted>{tx('{count} ticket{value} · {total}', { count: tickets.length, value: tickets.length === 1 ? '' : 's', total: ksh(total) })}
//                     </Muted>
//                     {tickets.length ? <Row head cells={['Passenger', 'Seat', 'To', 'Fare', 'Paid by']} /> : <Muted>{tx('No tickets on this trip.')}</Muted>}
//                     {tickets.map((t) => (
//                         <Row key={t.id} cells={[personName(t) === 'Unnamed' ? t.reference_number || '—' : personName(t), t.seat || '—', t.destination_title || '—', ksh(t.fare), t.payment_method_title || '—']} />
//                     ))}
//                 </View>
//             ) : null}
//         </AdminSheet>
//     );
// }
// END REPLACED

/** One trip: every fare paid on it (paybill, prompt, wallet, cash), and the tickets sold on a saved route. */
function TripSheet({ trip, onClose }: { trip: string; onClose: () => void }) {
    const { data, error, loading } = useLoad(async () => {
        const row = await transportApi.trip(trip);
        return { row, takings: await transportApi.vehicleTakings(row.vehicle, { trip }) };
    }, [trip]);
    const row = data?.row;
    const tickets = row?.trip_tickets ?? [];
    return (
        <AdminSheet visible onClose={onClose} title={row ? `${row.vehicle_registration ?? ''} · ${row.route_title ?? ''}` : tx('Trip')} subtitle={row ? `${row.departure_date} ${hhmm(row.departure_time)}` : undefined} icon="navigate-outline" width={720}>
            <Status error={error} loading={loading && !data} />
            {data && row ? (
                <View style={{ gap: 10 }}>
                    <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                        {row.fare ? <StatChip label={tx('Fare')} value={ksh(row.fare)} /> : null}
                        <StatChip label={tx('In the wallet')} value={ksh(data.takings.totals.cashless)} color={C.strong} />
                        <StatChip label={tx('Cash')} value={ksh(data.takings.totals.cash)} />
                    </View>
                    {data.takings.payments.length ? <FareList rows={data.takings.payments} /> : <Muted>{tx('No fares paid on this trip.')}</Muted>}
                    {tickets.length ? <Row head cells={[tx('Passenger'), tx('Seat'), tx('To'), tx('Fare'), tx('Paid by')]} /> : null}
                    {tickets.map((t) => (
                        <Row key={t.id} cells={[personName(t) === 'Unnamed' ? t.reference_number || '—' : personName(t), t.seat || '—', t.destination_title || '—', ksh(t.fare), t.payment_method_title || '—']} />
                    ))}
                </View>
            ) : null}
        </AdminSheet>
    );
}
