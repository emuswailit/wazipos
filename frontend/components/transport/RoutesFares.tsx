// components/transport/RoutesFares.tsx
//
// Transport console -> Routes & fares: the operator's fare chart, route by route, e.g.
//   Nairobi - Western   Nairobi -> Kisumu  KSh 1,300 (peak KSh 1,500) + Luggage KSh 200
// Routes carry their peak hours (peak fares apply then); each fare is from -> to on a
// route; each fare can have extra charges (luggage, parcels…). Passengers' fares, crew
// ticket sales and WaziPOS admins' read-only Operator charts all read these.
// Backend: transport/utils/route_utils.py, destination_utils.py, charges_utils.py.

import transportApi, { ksh, type Charge, type Fare, type Route } from '@/api/transportApi';
import { CustomTextField } from '@/components/common/CustomTextField';
import { AdminFormSheet, EmptyState, FormRow, FormSection, SheetButton } from '@/components/common/listScreen';
import React, { useMemo, useState } from 'react';
import { View } from 'react-native';
import { Card, cleanTime, hhmm, IconButton, Muted, PickList, Row, Status, useFields, useLoad, useSubmit } from './ui';
import { t as tx } from '@/utils/i18n';

export default function RoutesFares() {
    const { data, error, loading, reload } = useLoad(async () => {
        const [routes, fares, charges] = await Promise.all([transportApi.routes(), transportApi.fares(), transportApi.charges()]);
        return { routes, fares, charges };
    });
    const [route, setRoute] = useState<Route | 'new' | null>(null);
    const [fare, setFare] = useState<{ fare: Fare | null; route?: string } | null>(null);
    const [charge, setCharge] = useState<{ fare: Fare; charge: Charge | null } | null>(null);
    const done = () => {
        setRoute(null);
        setFare(null);
        setCharge(null);
        void reload();
    };

    const chargesOf = (f: Fare) => (data?.charges ?? []).filter((c) => c.destination === f.id);
    const peak = (r: Route) =>
        [r.morning_peak_start && r.morning_peak_end ? `${hhmm(r.morning_peak_start)}–${hhmm(r.morning_peak_end)}` : null, r.evening_peak_start && r.evening_peak_end ? `${hhmm(r.evening_peak_start)}–${hhmm(r.evening_peak_end)}` : null]
            .filter(Boolean)
            .join(', ');

    return (
        <View style={{ gap: 12 }}>
            <View className="flex-row items-center" style={{ gap: 8 }}>
                <View style={{ flex: 1 }}>
                    <Muted>{tx('Every route you run and what each stop costs. Peak fares apply during a route’s peak hours.')}</Muted>
                </View>
                <SheetButton label={tx('New route')} icon="add" onPress={() => setRoute('new')} />
            </View>
            <Status error={error} loading={loading && !data} />
            {data && !data.routes.length ? (
                <EmptyState icon="git-branch-outline" title={tx('No routes yet')} message={tx('Add a route (e.g. Nairobi – Western), then its fares from one town to another.')} actionLabel={tx('New route')} onAction={() => setRoute('new')} />
            ) : null}
            {(data?.routes ?? []).map((r) => {
                const fares = (data?.fares ?? []).filter((f) => f.route === r.id);
                return (
                    <Card
                        key={r.id}
                        title={r.title}
                        sub={[r.description, peak(r) ? `Peak: ${peak(r)}` : 'No peak hours', `${fares.length} fare${fares.length === 1 ? '' : 's'}`].filter(Boolean).join(' · ')}
                        right={
                            <View className="flex-row" style={{ gap: 14 }}>
                                <IconButton icon="create-outline" label={tx('Edit')} onPress={() => setRoute(r)} />
                                <IconButton icon="add" label={tx('Fare')} onPress={() => setFare({ fare: null, route: r.id })} />
                            </View>
                        }
                    >
                        {fares.length ? <Row head cells={[tx("From → To"), 'Fare', tx("Peak fare"), tx("Extra charges"), '']} flex={[2, 1, 1, 2, 1]} /> : <Muted>{tx('No fares on this route yet.')}</Muted>}
                        {fares.map((f) => {
                            const extras = chargesOf(f);
                            return (
                                <Row
                                    key={f.id}
                                    flex={[2, 1, 1, 2, 1]}
                                    cells={[
                                        `${f.destination_from} → ${f.destination_to}`,
                                        ksh(f.fare),
                                        Number(f.fare_peak) ? ksh(f.fare_peak) : '—',
                                        <View key="c" style={{ gap: 4 }}>
                                            {extras.map((c) => (
                                                <IconButton key={c.id} icon="pricetag-outline" label={`${c.title} ${ksh(c.price)}`} onPress={() => setCharge({ fare: f, charge: c })} />
                                            ))}
                                            <IconButton icon="add" label={tx('Charge')} onPress={() => setCharge({ fare: f, charge: null })} />
                                        </View>,
                                        <IconButton key="e" icon="create-outline" label={tx('Edit')} onPress={() => setFare({ fare: f })} />,
                                    ]}
                                />
                            );
                        })}
                    </Card>
                );
            })}
            {route ? <RouteSheet key={route === 'new' ? 'new' : route.id} route={route === 'new' ? null : route} onClose={() => setRoute(null)} onSaved={done} /> : null}
            {fare ? <FareSheet key={fare.fare?.id ?? `new-${fare.route}`} fare={fare.fare} route={fare.route} routes={data?.routes ?? []} onClose={() => setFare(null)} onSaved={done} /> : null}
            {charge ? <ChargeSheet key={charge.charge?.id ?? `new-${charge.fare.id}`} target={charge} onClose={() => setCharge(null)} onSaved={done} /> : null}
        </View>
    );
}

function RouteSheet({ route, onClose, onSaved }: { route: Route | null; onClose: () => void; onSaved: () => void }) {
    const { v, bind } = useFields({
        title: route?.title ?? '',
        description: route?.description ?? '',
        morning_peak_start: hhmm(route?.morning_peak_start).replace('—', ''),
        morning_peak_end: hhmm(route?.morning_peak_end).replace('—', ''),
        evening_peak_start: hhmm(route?.evening_peak_start).replace('—', ''),
        evening_peak_end: hhmm(route?.evening_peak_end).replace('—', ''),
    });
    const s = useSubmit();
    const save = () => {
        if (!v.title.trim()) return s.setError(tx("Give the route a name, e.g. Nairobi – Western."));
        const times: Record<string, string> = {};
        for (const k of ['morning_peak_start', 'morning_peak_end', 'evening_peak_start', 'evening_peak_end'] as const) {
            const t = cleanTime(v[k]);
            if (t === null) return s.setError(tx("Enter peak times as HH:MM, e.g. 06:30."));
            times[k] = t;
        }
        void s.run(() => transportApi.saveRoute({ ...(route ? { route_id: route.id } : {}), title: v.title.trim(), description: v.description, ...times }), onSaved);
    };
    return (
        <AdminFormSheet visible onClose={onClose} title={route ? tx('Edit route') : tx('New route')} icon="git-branch-outline" submitting={s.saving} onSubmit={save} error={s.error} width={560}>
            <FormSection title={tx('Route')}>
                <CustomTextField label={tx('Name')} required placeholder={tx('e.g. Nairobi – Western')} {...bind('title')} />
                <CustomTextField label={tx('Description')} {...bind('description')} />
            </FormSection>
            <FormSection title={tx('Peak hours')} hint={tx('Peak fares apply between these times. Leave blank if the route has no peak.')}>
                <FormRow>
                    <CustomTextField label={tx('Morning from')} placeholder="06:00" {...bind('morning_peak_start')} />
                    <CustomTextField label={tx('Morning to')} placeholder="09:00" {...bind('morning_peak_end')} />
                </FormRow>
                <FormRow>
                    <CustomTextField label={tx('Evening from')} placeholder="17:00" {...bind('evening_peak_start')} />
                    <CustomTextField label={tx('Evening to')} placeholder="20:00" {...bind('evening_peak_end')} />
                </FormRow>
            </FormSection>
        </AdminFormSheet>
    );
}

function FareSheet({ fare, route, routes, onClose, onSaved }: { fare: Fare | null; route?: string; routes: Route[]; onClose: () => void; onSaved: () => void }) {
    const { v, bind, set } = useFields({
        route_id: fare?.route ?? route ?? '',
        destination_from: fare?.destination_from ?? '',
        destination_to: fare?.destination_to ?? '',
        fare: fare ? String(Number(fare.fare)) : '',
        fare_peak: fare && Number(fare.fare_peak) ? String(Number(fare.fare_peak)) : '',
        description: fare?.description ?? '',
    });
    const s = useSubmit();
    const options = useMemo(() => routes.map((r) => ({ id: r.id, title: r.title })), [routes]);
    const save = () => {
        if (!v.route_id) return s.setError(tx("Pick the route."));
        if (!v.destination_from.trim() || !v.destination_to.trim()) return s.setError(tx("Enter where the fare is from and to."));
        if (!(Number(v.fare) > 0)) return s.setError(tx("Enter the fare."));
        const peak = v.fare_peak.trim() ? Number(v.fare_peak) : Number(v.fare);
        if (!(peak > 0)) return s.setError(tx("Enter the peak fare, or leave it blank to use the normal fare."));
        void s.run(
            () =>
                transportApi.saveFare({
                    ...(fare ? { destination_id: fare.id } : {}),
                    route_id: v.route_id,
                    destination_from: v.destination_from.trim(),
                    destination_to: v.destination_to.trim(),
                    fare: Number(v.fare),
                    fare_peak: peak,
                    description: v.description,
                }),
            onSaved,
        );
    };
    return (
        <AdminFormSheet visible onClose={onClose} title={fare ? tx('Edit fare') : tx('New fare')} icon="cash-outline" submitting={s.saving} onSubmit={save} error={s.error} width={560}>
            <FormSection title={tx('Route')}>
                <PickList label={tx('Route')} options={options} value={v.route_id} onChange={(x: string) => set('route_id', x)} empty={tx("Add a route first.")} />
            </FormSection>
            <FormSection title={tx('Trip')}>
                <FormRow>
                    <CustomTextField label={tx('From')} required placeholder={tx('e.g. Nairobi')} {...bind('destination_from')} />
                    <CustomTextField label={tx('To')} required placeholder={tx('e.g. Kisumu')} {...bind('destination_to')} />
                </FormRow>
            </FormSection>
            <FormSection title={tx('Price')} hint={tx('Leave the peak fare blank to charge the same at peak hours.')}>
                <FormRow>
                    <CustomTextField label={tx('Fare (KSh)')} required keyboardType="decimal-pad" {...bind('fare')} />
                    <CustomTextField label={tx('Peak fare (KSh)')} keyboardType="decimal-pad" {...bind('fare_peak')} />
                </FormRow>
                <CustomTextField label={tx('Note')} maxLength={48} {...bind('description')} />
            </FormSection>
        </AdminFormSheet>
    );
}

function ChargeSheet({ target, onClose, onSaved }: { target: { fare: Fare; charge: Charge | null }; onClose: () => void; onSaved: () => void }) {
    const c = target.charge;
    const { v, bind } = useFields({ title: c?.title ?? '', price: c ? String(Number(c.price)) : '', description: c?.description ?? '' });
    const s = useSubmit();
    const save = () => {
        if (!v.title.trim()) return s.setError(tx("Name the charge, e.g. Luggage."));
        if (!(Number(v.price) >= 0) || v.price.trim() === '') return s.setError(tx("Enter the price."));
        void s.run(
            () => transportApi.saveCharge({ ...(c ? { charge_id: c.id } : {}), destination_id: target.fare.id, title: v.title.trim(), price: Number(v.price), description: v.description }),
            onSaved,
        );
    };
    return (
        <AdminFormSheet
            visible
            onClose={onClose}
            title={c ? tx('Edit extra charge') : tx('Extra charge')}
            subtitle={`${target.fare.destination_from} → ${target.fare.destination_to}`}
            icon="pricetag-outline"
            submitting={s.saving}
            onSubmit={save}
            error={s.error}
            width={480}
        >
            <FormSection title={tx('Charge')} hint={tx('Added on top of the fare when a passenger takes it, e.g. luggage or a parcel.')}>
                <CustomTextField label={tx('Name')} required placeholder={tx('e.g. Luggage')} {...bind('title')} />
                <CustomTextField label={tx('Price (KSh)')} required keyboardType="decimal-pad" {...bind('price')} />
                <CustomTextField label={tx('Note')} maxLength={48} {...bind('description')} />
            </FormSection>
        </AdminFormSheet>
    );
}
