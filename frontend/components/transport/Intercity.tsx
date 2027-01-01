// components/transport/Intercity.tsx
//
// Transport console -> Intercity (bus and shuttle companies, long-distance saccos):
//   Journeys          scheduled departures town -> town: vehicle, drivers, conductors, fare,
//                     reporting / departure time, pick-up point; seats sold
//   Bookings          passengers booked on journeys
//   Transfers         feeder shuttles inside a town between pick-up points
//   Transfer bookings passengers booked on transfers
//   Pick-up points    the operator's pick-up points per town
// Backend: transport_utils.create_journey / update_journey / create_transfer /
// update_transfer / create_transfer_point / update_transfer_point, bus_utils, transfers_utils.

import { C } from '@/utils/looks';
import transportApi, { isTrue, ksh, personName, type Booking, type Journey, type Personnel, type Transfer, type TransferPoint, type Vehicle } from '@/api/transportApi';
import { AdminFormSheet, ChoiceChips, EmptyState, FormRow, FormSection, SegmentedControl, SheetButton } from '@/components/common/listScreen';
import { CustomTextField } from '@/components/common/CustomTextField';
import { DateField } from '@/components/common/DateField';
import React, { useCallback, useState } from 'react';
import { View } from 'react-native';
import { Card, cleanTime, DateRange, daysAhead, hhmm, Muted, PickList, Pill, Row, Status, today, TownPicker, useFields, useLoad, useSubmit, when } from './ui';
import { t as tx } from '@/utils/i18n';

type Kind = 'journeys' | 'journeyBookings' | 'transfers' | 'transferBookings' | 'points';
const sold = (x: any) => (Array.isArray(x) ? x.filter((s) => s !== 'D').length : null);
const avail = (x: any) => (Array.isArray(x) ? x.length : typeof x === 'number' ? x : null);

export default function Intercity() {
    const [kind, setKind] = useState<Kind>('journeys');
    const [range, setRange] = useState({ from: today(), to: daysAhead(30) });
    const dated = kind !== 'points';
    const { data, error, loading, reload } = useLoad(async () => {
        const [vehicles, crew, points] = await Promise.all([transportApi.vehicles(), transportApi.crew(), transportApi.transferPoints()]);
        let rows: any[] = [];
        if (kind === 'journeys') rows = await transportApi.journeys(range.from, range.to);
        else if (kind === 'journeyBookings') rows = await transportApi.journeyBookings(range.from, range.to);
        else if (kind === 'transfers') rows = await transportApi.transfers(range.from, range.to);
        else if (kind === 'transferBookings') rows = await transportApi.transferBookings(range.from, range.to);
        return { vehicles: vehicles.filter((v) => isTrue(v.is_active)), crew: crew.filter((p) => isTrue(p.is_active)), points, rows };
    }, [kind, range.from, range.to]);
    const [journey, setJourney] = useState<Journey | 'new' | null>(null);
    const [transfer, setTransfer] = useState<Transfer | 'new' | null>(null);
    const [point, setPoint] = useState<TransferPoint | 'new' | null>(null);
    const done = () => {
        setJourney(null);
        setTransfer(null);
        setPoint(null);
        void reload();
    };
    const add = kind === 'journeys' ? () => setJourney('new') : kind === 'transfers' ? () => setTransfer('new') : kind === 'points' ? () => setPoint('new') : null;
    const rows = kind === 'points' ? data?.points ?? [] : data?.rows ?? [];

    return (
        <View style={{ gap: 12 }}>
            <SegmentedControl
                options={[
                    { key: 'journeys', label: tx('Journeys') },
                    { key: 'journeyBookings', label: tx('Bookings') },
                    { key: 'transfers', label: tx('Transfers') },
                    { key: 'transferBookings', label: tx('Transfer bookings') },
                    { key: 'points', label: tx('Pick-up points') },
                ]}
                value={kind}
                onChange={setKind}
                variant="mobile"
            />
            <View className="flex-row flex-wrap items-end" style={{ gap: 8 }}>
                <View style={{ flex: 1, minWidth: 280 }}>{dated ? <DateRange from={range.from} to={range.to} onChange={(from, to) => setRange({ from, to })} /> : null}</View>
                {add ? <SheetButton label={kind === 'journeys' ? tx('New journey') : kind === 'transfers' ? tx('New transfer') : tx('New pick-up point')} icon="add" onPress={add} /> : null}
            </View>
            {dated ? <Muted>{kind === 'journeys' ? tx('Journeys departing in this period.') : tx('Recorded in this period.')}</Muted> : null}
            <Status error={error} loading={loading && !data} />
            {data && !rows.length ? <EmptyState icon="bus-outline" title={tx('Nothing here yet')} actionLabel={add ? tx('Add one') : undefined} onAction={add ?? undefined} /> : null}
            {rows.length ? (
                <Card>
                    {kind === 'journeys' ? (
                        <>
                            <Row head cells={['Departure', tx("From → To"), 'Vehicle', 'Fare', tx("Seats sold"), 'Status']} flex={[1.4, 2, 1, 1, 1, 1]} />
                            {(rows as Journey[]).map((j) => (
                                <Row
                                    key={j.id}
                                    flex={[1.4, 2, 1, 1, 1, 1]}
                                    onPress={() => setJourney(j)}
                                    cells={[
                                        tx("{departure_date} {value}\nreport {value2}", { departure_date: j.departure_date, value: hhmm(j.departure_time), value2: hhmm(j.reporting_time) }),
                                        `${j.origin_town_title ?? '—'} → ${j.destination_town_title ?? '—'}`,
                                        j.vehicle_registration || '—',
                                        ksh(j.journey_fare),
                                        String(sold(j.sold_seats) ?? '—') + (avail(j.available_seats) !== null ? ` · ${avail(j.available_seats)} free` : ''),
                                        <Pill key="s" label={isTrue(j.is_active) ? tx('On') : tx('Cancelled')} color={isTrue(j.is_active) ? C.strong : C.quiet} />,
                                    ]}
                                />
                            ))}
                        </>
                    ) : kind === 'transfers' ? (
                        <>
                            <Row head cells={['Date', tx("Town: from → to"), tx("Vehicle / driver"), 'Fare', 'Status']} />
                            {(rows as Transfer[]).map((t) => (
                                <Row
                                    key={t.id}
                                    onPress={() => setTransfer(t)}
                                    cells={[
                                        `${t.transfer_date} ${hhmm(t.departure_time)}`,
                                        `${t.town_title ?? '—'}: ${t.origin_transfer_point_title ?? '—'} → ${t.destination_transfer_point_title ?? '—'}`,
                                        [t.vehicle_registration, t.driver_title].filter(Boolean).join(' · ') || '—',
                                        ksh(t.transfer_fare),
                                        <Pill key="s" label={isTrue(t.is_active) ? tx('On') : tx('Cancelled')} color={isTrue(t.is_active) ? C.strong : C.quiet} />,
                                    ]}
                                />
                            ))}
                        </>
                    ) : kind === 'points' ? (
                        <>
                            <Row head cells={['Pick-up point', 'Town', 'Short name', 'Status']} />
                            {(rows as TransferPoint[]).map((p) => (
                                <Row
                                    key={p.id}
                                    onPress={() => setPoint(p)}
                                    cells={[p.title, p.city_title || '—', p.abbreviation || '—', <Pill key="s" label={isTrue(p.is_active) ? tx('Active') : tx('Off')} color={isTrue(p.is_active) ? C.strong : C.quiet} />]}
                                />
                            ))}
                        </>
                    ) : (
                        <>
                            <Row head cells={['Booked', 'Passenger', tx("Seat / pick-up"), 'Amount', 'Paid']} />
                            {(rows as Booking[]).map((b) => (
                                <Row
                                    key={b.id}
                                    cells={[
                                        when(b.created),
                                        `${personName(b)}${b.passenger_phone ? `\n${b.passenger_phone}` : ''}`,
                                        [b.seat, b.preferred_pick_up_point].filter(Boolean).join(' · ') || '—',
                                        b.amount ? ksh(b.amount) : '—',
                                        <Pill key="p" label={isTrue(b.is_paid) ? tx('Paid') : (b.status || 'Unpaid').toLowerCase()} color={isTrue(b.is_paid) ? C.strong : C.quiet} />,
                                    ]}
                                />
                            ))}
                        </>
                    )}
                </Card>
            ) : null}
            {journey && data ? <JourneySheet key={journey === 'new' ? 'new' : journey.id} journey={journey === 'new' ? null : journey} vehicles={data.vehicles} crew={data.crew} onClose={() => setJourney(null)} onSaved={done} /> : null}
            {transfer && data ? <TransferSheet key={transfer === 'new' ? 'new' : transfer.id} transfer={transfer === 'new' ? null : transfer} vehicles={data.vehicles} crew={data.crew} points={data.points} onClose={() => setTransfer(null)} onSaved={done} /> : null}
            {point ? <PointSheet key={point === 'new' ? 'new' : point.id} point={point === 'new' ? null : point} onClose={() => setPoint(null)} onSaved={done} /> : null}
        </View>
    );
}

const vehicleOptions = (vs: Vehicle[]) => vs.map((v) => ({ id: v.id, title: v.registration, sub: tx("{seats} seats", { seats: v.seats }) }));
const crewOptions = (crew: Personnel[], type: string) => crew.filter((p) => p.personnel_type === type).map((p) => ({ id: p.id, title: personName(p) }));

function JourneySheet({ journey, vehicles, crew, onClose, onSaved }: { journey: Journey | null; vehicles: Vehicle[]; crew: Personnel[]; onClose: () => void; onSaved: () => void }) {
    const { v, set, bind } = useFields({
        origin_town: journey?.origin_town ?? '',
        origin_title: journey?.origin_town_title ?? '',
        destination_town: journey?.destination_town ?? '',
        destination_title: journey?.destination_town_title ?? '',
        vehicle: journey?.vehicle ?? '',
        drivers: (journey?.drivers ?? []) as string[],
        conductors: (journey?.conductors ?? []) as string[],
        journey_fare: journey ? String(Number(journey.journey_fare)) : '',
        departure_date: journey?.departure_date ?? today(),
        reporting_time: hhmm(journey?.reporting_time).replace('—', ''),
        departure_time: hhmm(journey?.departure_time).replace('—', ''),
        expected_arrival_date: journey?.expected_arrival_date ?? '',
        expected_arrival_time: hhmm(journey?.expected_arrival_time).replace('—', ''),
        official_pick_up_point: journey?.official_pick_up_point ?? '',
        is_active: journey ? isTrue(journey.is_active) : true,
    });
    const s = useSubmit();
    const search = useCallback((q: string) => transportApi.towns(q), []);
    const save = () => {
        if (!v.origin_town || !v.destination_town) return s.setError(tx("Pick the towns it leaves from and goes to."));
        if (v.origin_town === v.destination_town) return s.setError(tx("The two towns must differ."));
        if (!v.vehicle) return s.setError(tx("Pick the vehicle."));
        if (!(Number(v.journey_fare) > 0)) return s.setError(tx("Enter the fare."));
        const rep = cleanTime(v.reporting_time);
        const dep = cleanTime(v.departure_time);
        const arr = cleanTime(v.expected_arrival_time);
        if (!rep || !dep) return s.setError(tx("Enter reporting and departure times as HH:MM."));
        if (arr === null) return s.setError(tx("Enter the arrival time as HH:MM (or leave it blank)."));
        const details: Record<string, any> = {
            origin_town: v.origin_town,
            destination_town: v.destination_town,
            vehicle: v.vehicle,
            drivers: v.drivers,
            conductors: v.conductors,
            journey_fare: Number(v.journey_fare),
            departure_date: v.departure_date.slice(0, 10),
            reporting_time: rep,
            departure_time: dep,
            expected_arrival_date: v.expected_arrival_date ? v.expected_arrival_date.slice(0, 10) : '',
            expected_arrival_time: arr,
            official_pick_up_point: v.official_pick_up_point,
        };
        if (journey) {
            details.journey_id = journey.id;
            details.is_active = v.is_active ? 'true' : 'false';
        }
        void s.run(() => transportApi.saveJourney(details), onSaved);
    };
    return (
        <AdminFormSheet visible onClose={onClose} title={journey ? tx('Edit journey') : tx('New journey')} icon="bus-outline" submitting={s.saving} onSubmit={save} error={s.error} width={680}>
            <FormSection title={tx('Towns')}>
                <TownPicker label={tx('From')} value={v.origin_town} title={v.origin_title} search={search} onChange={(id, t) => { set('origin_town', id); set('origin_title', t); }} />
                <TownPicker label={tx('To')} value={v.destination_town} title={v.destination_title} search={search} onChange={(id, t) => { set('destination_town', id); set('destination_title', t); }} />
            </FormSection>
            <FormSection title={tx('When')}>
                <FormRow>
                    <DateField label={tx('Departure date')} value={v.departure_date} onChangeText={(x: string) => set('departure_date', x)} />
                    <CustomTextField label={tx('Report by')} placeholder="HH:MM" {...bind('reporting_time')} />
                    <CustomTextField label={tx('Departs')} placeholder="HH:MM" {...bind('departure_time')} />
                </FormRow>
                <FormRow>
                    <DateField label={tx('Arrives (date)')} value={v.expected_arrival_date} onChangeText={(x: string) => set('expected_arrival_date', x)} />
                    <CustomTextField label={tx('Arrives (time)')} placeholder="HH:MM" {...bind('expected_arrival_time')} />
                </FormRow>
            </FormSection>
            <FormSection title={tx('Bus and crew')}>
                <PickList label={tx('Vehicle')} options={vehicleOptions(vehicles)} value={v.vehicle} onChange={(x: string) => set('vehicle', x)} empty={tx("No active vehicles.")} />
                <PickList label={tx('Drivers')} multi options={crewOptions(crew, 'DRIVER')} value={v.drivers} onChange={(x: string[]) => set('drivers', x)} empty={tx("No drivers yet.")} />
                <PickList label={tx('Conductors')} multi options={crewOptions(crew, 'CONDUCTOR')} value={v.conductors} onChange={(x: string[]) => set('conductors', x)} empty={tx("No conductors yet.")} />
            </FormSection>
            <FormSection title={tx('Fare and pick-up')}>
                <FormRow>
                    <CustomTextField label={tx('Fare (KSh)')} required keyboardType="decimal-pad" {...bind('journey_fare')} />
                    <CustomTextField label={tx('Pick-up point')} placeholder={tx('e.g. Accra Road office')} {...bind('official_pick_up_point')} />
                </FormRow>
                {journey ? <ChoiceChips label={tx('Status')} options={[{ value: 'yes', label: tx('On') }, { value: 'no', label: tx('Cancelled') }]} value={v.is_active ? 'yes' : 'no'} onChange={(x) => set('is_active', x === 'yes')} /> : null}
            </FormSection>
        </AdminFormSheet>
    );
}

function TransferSheet({ transfer, vehicles, crew, points, onClose, onSaved }: { transfer: Transfer | null; vehicles: Vehicle[]; crew: Personnel[]; points: TransferPoint[]; onClose: () => void; onSaved: () => void }) {
    const { v, set, bind } = useFields({
        town: transfer?.town ?? '',
        origin_transfer_point: transfer?.origin_transfer_point ?? '',
        destination_transfer_point: transfer?.destination_transfer_point ?? '',
        vehicle: transfer?.vehicle ?? '',
        driver: transfer?.driver ?? '',
        transfer_fare: transfer ? String(Number(transfer.transfer_fare)) : '',
        transfer_date: transfer?.transfer_date ?? today(),
        reporting_time: hhmm(transfer?.reporting_time).replace('—', ''),
        departure_time: hhmm(transfer?.departure_time).replace('—', ''),
        official_pick_up_point: transfer?.official_pick_up_point ?? '',
        is_active: transfer ? isTrue(transfer.is_active) : true,
    });
    const s = useSubmit();
    const towns = [...new Map(points.filter((p) => isTrue(p.is_active)).map((p) => [p.city, { id: p.city, title: p.city_title ?? tx('Town') }])).values()];
    const townPoints = points.filter((p) => p.city === v.town && isTrue(p.is_active)).map((p) => ({ id: p.id, title: p.title }));
    const save = () => {
        if (!v.town) return s.setError(tx("Pick the town."));
        if (!v.origin_transfer_point || !v.destination_transfer_point) return s.setError(tx("Pick both pick-up points."));
        if (v.origin_transfer_point === v.destination_transfer_point) return s.setError(tx("The two points must differ."));
        if (!(Number(v.transfer_fare) > 0)) return s.setError(tx("Enter the fare."));
        const rep = cleanTime(v.reporting_time);
        const dep = cleanTime(v.departure_time);
        if (!rep || !dep) return s.setError(tx("Enter reporting and departure times as HH:MM."));
        const details: Record<string, any> = {
            town: v.town,
            origin_transfer_point: v.origin_transfer_point,
            destination_transfer_point: v.destination_transfer_point,
            transfer_fare: Number(v.transfer_fare),
            transfer_date: v.transfer_date.slice(0, 10),
            reporting_time: rep,
            departure_time: dep,
            official_pick_up_point: v.official_pick_up_point,
            ...(v.vehicle ? { vehicle: v.vehicle } : {}),
            ...(v.driver ? { driver: v.driver } : {}),
        };
        if (transfer) {
            details.transfer_id = transfer.id;
            details.is_active = v.is_active ? 'true' : 'false';
        }
        void s.run(() => transportApi.saveTransfer(details), onSaved);
    };
    return (
        <AdminFormSheet visible onClose={onClose} title={transfer ? tx('Edit transfer') : tx('New transfer')} subtitle={tx('A feeder run between two of your pick-up points in one town.')} icon="swap-horizontal-outline" submitting={s.saving} onSubmit={save} error={s.error} width={640}>
            <FormSection title={tx('Where')}>
                <PickList label={tx('Town')} options={towns} value={v.town} onChange={(x: string) => { set('town', x); set('origin_transfer_point', ''); set('destination_transfer_point', ''); }} empty={tx("Add pick-up points first.")} />
                {v.town ? (
                    <>
                        <PickList label={tx('From')} options={townPoints} value={v.origin_transfer_point} onChange={(x: string) => set('origin_transfer_point', x)} />
                        <PickList label={tx('To')} options={townPoints} value={v.destination_transfer_point} onChange={(x: string) => set('destination_transfer_point', x)} />
                    </>
                ) : null}
            </FormSection>
            <FormSection title={tx('When and fare')}>
                <FormRow>
                    <DateField label={tx('Date')} value={v.transfer_date} onChangeText={(x: string) => set('transfer_date', x)} />
                    <CustomTextField label={tx('Report by')} placeholder="HH:MM" {...bind('reporting_time')} />
                    <CustomTextField label={tx('Departs')} placeholder="HH:MM" {...bind('departure_time')} />
                </FormRow>
                <FormRow>
                    <CustomTextField label={tx('Fare (KSh)')} required keyboardType="decimal-pad" {...bind('transfer_fare')} />
                    <CustomTextField label={tx('Meeting point')} {...bind('official_pick_up_point')} />
                </FormRow>
            </FormSection>
            <FormSection title={tx('Vehicle and driver')}>
                <PickList label={tx('Vehicle')} options={vehicleOptions(vehicles)} value={v.vehicle} onChange={(x: string) => set('vehicle', x)} allowNone />
                <PickList label={tx('Driver')} options={crewOptions(crew, 'DRIVER')} value={v.driver} onChange={(x: string) => set('driver', x)} allowNone />
                {transfer ? <ChoiceChips label={tx('Status')} options={[{ value: 'yes', label: tx('On') }, { value: 'no', label: tx('Cancelled') }]} value={v.is_active ? 'yes' : 'no'} onChange={(x) => set('is_active', x === 'yes')} /> : null}
            </FormSection>
        </AdminFormSheet>
    );
}

function PointSheet({ point, onClose, onSaved }: { point: TransferPoint | null; onClose: () => void; onSaved: () => void }) {
    const { v, set, bind } = useFields({ town: point?.city ?? '', town_title: point?.city_title ?? '', title: point?.title ?? '', abbreviation: point?.abbreviation ?? '', is_active: point ? isTrue(point.is_active) : true });
    const s = useSubmit();
    const search = useCallback((q: string) => transportApi.towns(q), []);
    const save = () => {
        if (!v.town) return s.setError(tx("Pick the town."));
        if (!v.title.trim()) return s.setError(tx("Name the pick-up point."));
        void s.run(
            () =>
                transportApi.saveTransferPoint({
                    ...(point ? { transfer_point_id: point.id } : {}),
                    town: v.town,
                    title: v.title.trim(),
                    abbreviation: v.abbreviation.trim(),
                    is_active: v.is_active ? 'true' : 'false',
                }),
            onSaved,
        );
    };
    return (
        <AdminFormSheet visible onClose={onClose} title={point ? tx('Edit pick-up point') : tx('New pick-up point')} icon="location-outline" submitting={s.saving} onSubmit={save} error={s.error} width={520}>
            <FormSection title={tx('Pick-up point')}>
                <TownPicker label={tx('Town')} value={v.town} title={v.town_title} search={search} onChange={(id, t) => { set('town', id); set('town_title', t); }} />
                <CustomTextField label={tx('Name')} required placeholder={tx('e.g. Westlands stage')} {...bind('title')} />
                <CustomTextField label={tx('Short name')} placeholder={tx('e.g. WSTL')} {...bind('abbreviation')} />
                <ChoiceChips label={tx('Status')} options={[{ value: 'yes', label: tx('Active') }, { value: 'no', label: tx('Off') }]} value={v.is_active ? 'yes' : 'no'} onChange={(x) => set('is_active', x === 'yes')} />
                <Muted>{tx('Pick-up points are used by transfers.')}</Muted>
            </FormSection>
        </AdminFormSheet>
    );
}

