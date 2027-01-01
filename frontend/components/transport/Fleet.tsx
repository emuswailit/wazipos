// components/transport/Fleet.tsx
//
// Transport console -> Vehicles: the operator's fleet.
//   - each vehicle: type, intracity / intercity, seats, routes, owner (its administrator),
//     driver / conductor, and its own wallet (Vehicle Collection Account): intracity
//     matatus, buses and shuttles must have one; intercity ones may; boda / tuktuk fares go
//     to the rider's own WaziPOS wallet
//   - add / edit a vehicle, put crew on it (driver, standby driver, conductor, standby
//     conductor) or take them off, open a vehicle's wallet
//   - registration flags: a registration another business already holds
// Backend: transport/utils/vehicle_utils.py, collection_accounts.py, vehicle_registry.py.

import { C } from '@/utils/looks';
import transportApi, {
    isTrue,
    personName,
    SLOT_LABEL,
    VEHICLE_TYPES,
    type Personnel,
    type Route,
    type Vehicle,
    type VehicleWallet,
} from '@/api/transportApi';
import { useAlert } from '@/components/common/AlertProvider';
import { CustomTextField } from '@/components/common/CustomTextField';
import { AdminFormSheet, ChoiceChips, EmptyState, FormRow, FormSection, SearchField, SheetButton } from '@/components/common/listScreen';
import { isGoodsType, loadProblem } from '@/api/haulageApi';
import { makeModel, tonnes, typeName } from '@/components/haulage/parts';
import type { PickedImage } from '@/components/common/imagePicker';
import React, { useMemo, useState } from 'react';
import { View } from 'react-native';
import { Card, IconButton, Muted, PickList, Pill, Row, Status, when, useFields, useLoad, useSubmit } from './ui';
import { JoinRequests } from './JoinRequests';
import { LOGBOOK_FILE_NEEDED, LOGBOOK_NAME_NEEDED, LogbookFields, openLogbook } from './LogbookFields';
import { t as tx, tr } from '@/utils/i18n';

const TOWN_VEHICLES = ['Bodaboda', 'Tuktuk'];
/** Matatus, buses, shuttles, taxis: routes and a conductor. Not bodas, tuktuks or vehicles for goods. */
const hasConductor = (type?: string | null) => !TOWN_VEHICLES.includes(type ?? '') && !isGoodsType(type);
const WALLET_META: Record<string, { label: string; color: string }> = {
    ACTIVE: { label: 'Wallet open', get color() { return C.strong; } },
    FAILED: { label: 'Wallet not opened', get color() { return C.danger; } },
    NONE: { label: 'No wallet', get color() { return C.quiet; } },
    RIDER: { label: 'Rider’s wallet', get color() { return C.strong; } },
    GOODS: { label: 'Carries goods', get color() { return C.strong; } },
};

export default function Fleet() {
    const alert = useAlert();
    const { data, error, loading, reload } = useLoad(async () => {
        const [vehicles, crew, routes, wallets, flags] = await Promise.all([
            transportApi.vehicles(),
            transportApi.crew(),
            transportApi.routes(),
            transportApi.vehicleWallets(),
            transportApi.registrationFlags().catch(() => []),
        ]);
        return { vehicles, crew, routes, wallets, flags };
    });
    const [q, setQ] = useState('');
    const [editing, setEditing] = useState<Vehicle | 'new' | null>(null);
    const [crewOf, setCrewOf] = useState<Vehicle | null>(null);

    const walletOf = (v: Vehicle) => data?.wallets.find((w) => w.vehicle === v.id);
    const shown = useMemo(() => {
        const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
        return (data?.vehicles ?? []).filter((v) => words.every((w) => `${v.registration} ${v.title ?? ''} ${makeModel(v)} ${v.vehicle_type ?? ''} ${v.driver_title ?? ''}`.toLowerCase().includes(w)));
    }, [data, q]);

    const openWallet = async (v: Vehicle) => {
        try {
            const out = await transportApi.openVehicleWallet(v.id);
            alert(tx('Wallet'), out?.status === 'ACTIVE' ? tx('{registration}’s wallet is open: {account_number}', { registration: v.registration, account_number: out.account_number }) : out?.note || tx('Requested. Check again shortly.'), undefined, out?.status === 'ACTIVE' ? 'success' : 'warning');
        } catch (e: any) {
            alert(tx('Wallet not opened'), e?.message, undefined, 'danger');
        }
        void reload();
    };

    return (
        <View style={{ gap: 12 }}>
            <View className="flex-row items-center" style={{ gap: 8 }}>
                <View style={{ flex: 1 }}>
                    <SearchField value={q} onChangeText={setQ} placeholder={tx('Registration or driver')} variant="mobile" />
                </View>
                <SheetButton label={tx('Add vehicle')} icon="add" onPress={() => setEditing('new')} />
            </View>
            <Status error={error} loading={loading && !data} />
            <JoinRequests onAccepted={() => void reload()} />
            {data && !data.vehicles.length ? (
                <EmptyState icon="bus-outline" title={tx('No vehicles yet')} message={tx('Add your crew first (Team → Add a person), then each vehicle with its logbook and routes.')} actionLabel={tx('Add vehicle')} onAction={() => setEditing('new')} />
            ) : null}
            {shown.map((v) => {
                const w = walletOf(v);
                const meta = WALLET_META[w?.status ?? 'NONE'];
                const routes = (v.routes ?? []).map((r: any) => r?.title ?? r).filter(Boolean);
                return (
                    <Card
                        key={v.id}
                        title={`${v.registration}${v.title ? ` · ${v.title}` : ''}`}
                        // REPLACED 2026-12-31 (pickups and lorries): earlier code, kept for reference
                        // sub={[v.vehicle_type, v.service_scope === 'INTERCITY' ? 'Intercity' : 'Intracity', `${v.seats} seats`, isTrue(v.is_active) ? null : 'Inactive'].filter(Boolean).join(' · ')}
                        sub={(isGoodsType(v.vehicle_type)
                            ? [typeName(v.vehicle_type), makeModel(v), tonnes(v.tonnage), isTrue(v.is_active) ? null : tx('Off the road')]
                            : [v.vehicle_type, makeModel(v), v.service_scope === 'INTERCITY' ? 'Intercity' : 'Intracity', `${v.seats} seats`, isTrue(v.is_active) ? null : 'Inactive']).filter(Boolean).join(' · ')}
                        right={
                            <View className="flex-row" style={{ gap: 14 }}>
                                <IconButton icon="people-outline" label={tx('Crew')} onPress={() => setCrewOf(v)} />
                                <IconButton icon="create-outline" label={tx('Edit')} onPress={() => setEditing(v)} />
                            </View>
                        }
                    >
                        <View className="flex-row flex-wrap items-center" style={{ gap: 8 }}>
                            {v.logbook ? <IconButton icon="document-text-outline" label={tx('Open logbook')} onPress={() => openLogbook(v.logbook!)} /> : null}
                            <Pill label={meta.label} color={meta.color} />
                            {v.has_logbook === false ? <Pill label={tx('Logbook missing')} color={C.quiet} /> : null}
                            {w?.account_number ? <Muted>{w.account_number}</Muted> : null}
                            {w && (w.status === 'NONE' || w.status === 'FAILED') ? <IconButton icon="wallet-outline" label={tx('Open wallet')} onPress={() => void openWallet(v)} /> : null}
                        </View>
                        {w?.note && w.status === 'FAILED' ? <Muted>{w.note}</Muted> : null}
                        {v.has_logbook != null ? (
                            <Row cells={[tx('Logbook owner'), v.logbook_name || '—']} flex={[1, 3]} onPress={v.logbook ? () => openLogbook(v.logbook!) : undefined} />
                        ) : null}
                        <Row cells={[isGoodsType(v.vehicle_type) ? tx('In charge') : tx('Wallet holder'), v.administrator_title || '—']} flex={[1, 3]} />
                        <Row cells={['Driver', v.driver_title || '—']} flex={[1, 3]} />
                        {hasConductor(v.vehicle_type) ? <Row cells={['Conductor', v.conductor_title || '—']} flex={[1, 3]} /> : null}
                        {hasConductor(v.vehicle_type) ? <Row cells={['Routes', routes.join(', ') || '—']} flex={[1, 3]} /> : null}
                    </Card>
                );
            })}
            {data?.flags.length ? (
                <Card title={tx('Registration flags')} sub={tx('Registrations you tried to add that another business already holds, and moves between businesses.')}>
                    <Row head cells={['Registration', 'Status', tx("Held by"), 'When']} />
                    {data.flags.map((f) => (
                        <Row key={f.id} cells={[f.registration, f.status_title, f.holding_entity_title || '—', when(f.created)]} />
                    ))}
                </Card>
            ) : null}
            {editing ? (
                <VehicleSheet
                    key={editing === 'new' ? 'new' : editing.id}
                    vehicle={editing === 'new' ? null : editing}
                    crew={data?.crew ?? []}
                    routes={data?.routes ?? []}
                    wallet={editing === 'new' ? undefined : walletOf(editing)}
                    onClose={() => setEditing(null)}
                    onSaved={() => {
                        setEditing(null);
                        void reload();
                    }}
                />
            ) : null}
            {crewOf ? (
                <CrewSheet
                    key={crewOf.id}
                    vehicle={crewOf}
                    crew={data?.crew ?? []}
                    onClose={() => setCrewOf(null)}
                    onChanged={() => {
                        setCrewOf(null);
                        void reload();
                    }}
                />
            ) : null}
        </View>
    );
}

const crewOptions = (crew: Personnel[], types?: string[]) =>
    crew
        .filter((p) => isTrue(p.is_active) && (!types || types.includes(p.personnel_type)))
        .map((p) => ({ id: p.id, title: personName(p), sub: [p.personnel_type.replace(/_/g, ' ').toLowerCase(), p.phone].filter(Boolean).join(' · ') }));

function VehicleSheet({ vehicle, crew, routes, wallet, onClose, onSaved }: { vehicle: Vehicle | null; crew: Personnel[]; routes: Route[]; wallet?: VehicleWallet; onClose: () => void; onSaved: () => void }) {
    const { v, bind, set } = useFields({
        registration: vehicle?.registration ?? '',
        title: vehicle?.title ?? '',
        vehicle_type: vehicle?.vehicle_type ?? 'Matatu',
        vehicle_make: vehicle?.vehicle_make ?? '',
        vehicle_model: vehicle?.vehicle_model ?? '',
        tonnage: vehicle?.tonnage ?? '',
        service_scope: vehicle?.service_scope ?? 'INTRACITY',
        seats: vehicle ? String(vehicle.seats) : '14',
        administrator: vehicle?.administrator ?? '',
        driver: vehicle?.driver ?? '',
        collector: '',
        routes: (vehicle?.routes ?? []).map((r: any) => r?.id ?? r) as string[],
        wallet: false,
        is_active: vehicle ? isTrue(vehicle.is_active) : true,
    });
    const [logbookName, setLogbookName] = useState(vehicle?.logbook_name ?? '');
    const [logbook, setLogbook] = useState<PickedImage | null>(null);
    const s = useSubmit();
    const goods = isGoodsType(v.vehicle_type) ? v.vehicle_type : null;
    // REPLACED 2026-12-31 (pickups and lorries): earlier code, kept for reference
    // const town = TOWN_VEHICLES.includes(v.vehicle_type);
    const town = !hasConductor(v.vehicle_type); // no routes, conductor or fare collector
    // The fare collector is a person (user), picked from the crew.
    const collectors = crew.filter((p) => isTrue(p.is_active) && ['CONDUCTOR', 'DRIVER', 'ADMINISTRATOR', 'BOOKING_ASSISTANT'].includes(p.personnel_type)).map((p) => ({ id: p.user, title: personName(p), sub: p.personnel_type.toLowerCase() }));

    const save = () => {
        if (!vehicle && !v.registration.trim()) return s.setError(tx("Enter the registration, e.g. KDA 123A."));
        if (!vehicle && !logbookName.trim()) return s.setError(tr(LOGBOOK_NAME_NEEDED));
        if (!vehicle && !logbook) return s.setError(tr(LOGBOOK_FILE_NEEDED));
        if (goods) {
            if (!v.vehicle_make.trim() || !v.vehicle_model.trim()) return s.setError(tx('Enter its make and model, for example Isuzu NQR.'));
            const bad = loadProblem(goods, v.tonnage);
            if (bad === 'number') return s.setError(tx('Enter how many tonnes it carries, for example 1.5.'));
            if (bad === 'heavy') return s.setError(tx('That is more than a {type} carries. Enter tonnes, not kilograms.', { type: typeName(goods).toLowerCase() }));
        }
        if (!v.administrator) return s.setError(goods ? tx('Pick who is in charge of the vehicle.') : tx('Pick the wallet holder: the person the fares are paid to.'));
        // REPLACED 2026-12-31 (matatu flow): earlier code, kept for reference
        // if (!town && !v.routes.length) return s.setError(tx("Pick at least one route."));
        if (!vehicle && !town && !v.collector) return s.setError(tx("Pick who collects the fares."));
        if (!goods && !(Number(v.seats) > 0)) return s.setError(tx("Enter the number of seats."));
        const details: Record<string, any> = {
            title: v.title.trim(),
            ...(logbookName.trim() ? { logbook_name: logbookName.trim() } : {}),
            vehicle_type: v.vehicle_type,
            vehicle_make: v.vehicle_make.trim(),
            vehicle_model: v.vehicle_model.trim(),
            ...(goods ? { tonnage: v.tonnage.trim() } : {}),
            seats: goods ? 0 : Number(v.seats),
            administrator: v.administrator,
            routes: town ? [] : v.routes,
            ...(town ? {} : { service_scope: v.service_scope }),
            ...(v.driver ? { driver: v.driver } : {}),
            ...(v.collector && !goods ? { collector: v.collector } : {}),
            ...(v.wallet && !goods ? { collection_account: true } : {}),
        };
        if (vehicle) {
            details.id = vehicle.id;
            details.is_active = v.is_active ? 'true' : 'false';
            delete details.vehicle_type; // the type is set when the vehicle is added
        } else details.registration = v.registration.replace(/\s+/g, '').toUpperCase();
        void s.run(() => transportApi.saveVehicle(details, logbook), onSaved);
    };

    return (
        <AdminFormSheet visible onClose={onClose} title={vehicle ? tx('Edit {registration}', { registration: vehicle.registration }) : tx('Add vehicle')} icon="bus-outline" submitting={s.saving} onSubmit={save} error={s.error} width={640}>
            <FormSection title={tx('Vehicle')}>
                <FormRow>
                    {!vehicle ? <CustomTextField label={tx('Registration')} required placeholder={tx('KDA 123A')} autoCapitalize="characters" {...bind('registration')} /> : null}
                    <CustomTextField label={tx('Name / fleet no.')} placeholder="optional" {...bind('title')} />
                    {!goods ? <CustomTextField label={tx('Seats')} required keyboardType="number-pad" {...bind('seats')} /> : null}
                </FormRow>
                {!vehicle ? (
                    <ChoiceChips label={tx('Type')} options={VEHICLE_TYPES.map((t) => ({ value: t, label: typeName(t) }))} value={v.vehicle_type} onChange={(x) => set('vehicle_type', x)} />
                ) : null}
                <FormRow>
                    <CustomTextField label={tx('Vehicle make')} required={!!goods} placeholder={goods ? tx('e.g. Isuzu') : tx('optional')} autoCapitalize="words" maxLength={40} {...bind('vehicle_make')} />
                    <CustomTextField label={tx('Model')} required={!!goods} placeholder={goods ? tx('e.g. NQR') : tx('optional')} autoCapitalize="words" maxLength={40} {...bind('vehicle_model')} />
                    {goods ? <CustomTextField label={tx('How many tonnes it carries')} required placeholder={tx('e.g. 1.5')} keyboardType="decimal-pad" maxLength={6} {...bind('tonnage')} /> : null}
                </FormRow>
                {!town ? (
                    <ChoiceChips
                        label={tx('Where it runs')}
                        options={[
                            { value: 'INTRACITY', label: tx('Within a town') },
                            { value: 'INTERCITY', label: tx('Between towns') },
                        ]}
                        value={v.service_scope}
                        onChange={(x) => set('service_scope', x)}
                        hint={v.service_scope === 'INTRACITY' ? tx('Intracity vehicles get their own wallet: fares go straight in.') : tx('Intercity fares go to your collection wallet unless the vehicle has its own.')}
                    />
                ) : goods ? (
                    <Muted>{tx('For carrying goods: no routes, seats or fares.')}</Muted>
                ) : (
                    <Muted>{tx('Boda and tuktuk fares go straight to the rider’s own WaziPOS wallet.')}</Muted>
                )}
                {!town && v.service_scope === 'INTERCITY' && wallet?.status !== 'ACTIVE' ? (
                    <ChoiceChips label={tx('Own wallet')} options={[{ value: 'no', label: tx('Use the business wallet') }, { value: 'yes', label: tx('Open its own wallet') }]} value={v.wallet ? 'yes' : 'no'} onChange={(x) => set('wallet', x === 'yes')} />
                ) : null}
                {vehicle ? <ChoiceChips label={tx('In service')} options={[{ value: 'yes', label: tx('Active') }, { value: 'no', label: tx('Off the road') }]} value={v.is_active ? 'yes' : 'no'} onChange={(x) => set('is_active', x === 'yes')} /> : null}
            </FormSection>
            <FormSection title={tx('Logbook')}>
                <LogbookFields name={logbookName} onName={setLogbookName} file={logbook} onFile={setLogbook} existing={!!vehicle?.has_logbook} onFileUrl={vehicle?.logbook} required={!vehicle} />
            </FormSection>
            <FormSection title={tx('People')}>
                <PickList label={goods ? tx('In charge of the vehicle') : tx('Wallet holder (receives the fares)')} options={crewOptions(crew)} value={v.administrator} onChange={(x: string) => set('administrator', x)} empty={tx("Add people first: Team → Add a person.")} />
                <PickList label={town && !goods ? tx('Rider') : tx('Driver')} options={crewOptions(crew, ['DRIVER', 'BODABODA'])} value={v.driver} onChange={(x: string) => set('driver', x)} allowNone empty={tx("No drivers or riders yet.")} />
                {!town ? (
                    <PickList label={vehicle ? tx('Change fare collector (optional)') : tx('Fare collector')} options={collectors} value={v.collector} onChange={(x: string) => set('collector', x)} allowNone empty={tx("No conductors or drivers yet.")} />
                ) : null}
            </FormSection>
            {!town ? (
                <FormSection title={tx('Routes')}>
                    {
                    // REPLACED 2026-12-31 (matatu flow): earlier code, kept for reference
                    // <PickList label={tx('Routes it runs')} multi options={routes.map((r) => ({ id: r.id, title: r.title }))} value={v.routes} onChange={(x: string[]) => set('routes', x)} empty={tx("Add routes first (Routes & fares).")} />
                    }
                    <PickList label={tx('Saved routes (optional)')} multi options={routes.map((r) => ({ id: r.id, title: r.title }))} value={v.routes} onChange={(x: string[]) => set('routes', x)} empty={tx("No saved routes. The conductor can set each trip and fare without one.")} />
                </FormSection>
            ) : null}
        </AdminFormSheet>
    );
}

const SLOTS: { slot: string; types: string[]; town: boolean }[] = [
    { slot: 'driver', types: ['DRIVER', 'BODABODA'], town: true },
    { slot: 'standby_driver', types: ['DRIVER', 'BODABODA'], town: true },
    { slot: 'conductor', types: ['CONDUCTOR'], town: false },
    { slot: 'standby_conductor', types: ['CONDUCTOR'], town: false },
];

function CrewSheet({ vehicle, crew, onClose, onChanged }: { vehicle: Vehicle; crew: Personnel[]; onClose: () => void; onChanged: () => void }) {
    const town = !hasConductor(vehicle.vehicle_type);
    const [slot, setSlot] = useState(SLOTS[0].slot);
    const [person, setPerson] = useState('');
    const s = useSubmit();
    const types = SLOTS.find((x) => x.slot === slot)?.types ?? [];
    const current: Record<string, string | null | undefined> = { driver: vehicle.driver_title, conductor: vehicle.conductor_title };
    return (
        <AdminFormSheet
            visible
            onClose={onClose}
            title={tx('Crew · {registration}', { registration: vehicle.registration })}
            subtitle={tx('Someone already on another vehicle in that role must be taken off it first.')}
            icon="people-outline"
            submitLabel={tx('Put on vehicle')}
            submitting={s.saving}
            onSubmit={() => (person ? void s.run(() => transportApi.attach(vehicle.id, person, slot), onChanged) : s.setError(tx("Pick the person.")))}
            error={s.error}
            width={600}
        >
            <FormSection title={tx('On this vehicle now')}>
                {SLOTS.filter((x) => !town || x.town).map((x) => (
                    <Row
                        key={x.slot}
                        flex={[1, 2, 1]}
                        cells={[
                            SLOT_LABEL[x.slot],
                            current[x.slot] ?? (x.slot.startsWith('standby') ? 'see Crew tab' : '—'),
                            <IconButton key="d" icon="remove-circle-outline" label={tx('Take off')} color={C.danger} onPress={() => void s.run(() => transportApi.detach(vehicle.id, x.slot), onChanged)} />,
                        ]}
                    />
                ))}
            </FormSection>
            <FormSection title={tx('Put someone on')}>
                <ChoiceChips label={tx('As')} options={SLOTS.filter((x) => !town || x.town).map((x) => ({ value: x.slot, label: SLOT_LABEL[x.slot] }))} value={slot} onChange={(x) => { setSlot(x); setPerson(''); }} />
                <PickList label={tx('Person')} options={crewOptions(crew, types)} value={person} onChange={setPerson} empty={tx("No one with that job yet: add them through Team → Add a person.")} />
            </FormSection>
        </AdminFormSheet>
    );
}
