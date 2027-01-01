// components/haulage/OwnerDesk.tsx
//
// "Hire out my vehicle": someone with a pickup or lorry registers on their own.
//   You       phone code, national ID and photos of both sides (components/identity/IdentityVerify)
//   Vehicle   kind, make, model, tonnes, plate, photo and logbook (VehicleForm)
//   Parking   the market centre or stage where customers find them
//   Send      everything on one card, then WaziPOS checks it
// Afterwards the same page says where things stand, and once approved it is where they check in
// to work (WorkDesk) and do their jobs (WorkJob). Each step is saved on the server as it is
// done, so closing the app loses nothing. Backend: haulage/services/owners.py.

import { C } from '@/utils/looks';
import haulageApi, { type MyHaulage } from '@/api/haulageApi';
import { CustomTextField } from '@/components/common/CustomTextField';
import { SheetButton, useListTokens } from '@/components/common/listScreen';
import LocationNotice from '@/components/common/LocationNotice';
import { Pressable } from '@/components/common/StablePressable';
import IdentityVerify from '@/components/identity/IdentityVerify';
import { Banner, Card, dateTime, Hero, KV, Loading, Screen, Section, Tabs } from '@/components/ui/mobileKit';
import { getDeviceLocation, type LocationResult } from '@/utils/deviceLocation';
import { t as tx, tr } from '@/utils/i18n';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import React, { useCallback, useEffect, useState } from 'react';
import { Text, View } from 'react-native';

import { OwnerVehicles } from './OwnerVehicles';
// REPLACED 2026-12-31 (independent matatus and trip tokens): earlier code, kept for reference
// import { Lead, typeName } from './parts';
import { CrewOn } from './MatatuParts';
import { carries, Lead, typeName } from './parts';
import { VehicleForm } from './VehicleForm';
import { WorkDesk } from './WorkDesk';
import { WorkJob } from './WorkJob';

const STEPS = ['You', 'Vehicle', 'Parking', 'Send'] as const;
/** Matatus: nobody comes looking for them where they park, so the server doesn't ask (services/owners.checklist). */
const asksPlace = (s: MyHaulage, matatu: boolean) => !matatu || s.vehicles.some((v) => !v.passenger);
const NEEDED: { icon: keyof typeof Ionicons.glyphMap; text: string }[] = [
    { icon: 'call-outline', text: 'Your phone, for a code' },
    { icon: 'id-card-outline', text: 'Your national ID (both sides) or passport, to photograph' },
    { icon: 'document-text-outline', text: "The vehicle's logbook, even if a bank's name is on it" },
    { icon: 'camera-outline', text: 'The vehicle nearby, for a photo with its number plate' },
];

/** The first step still open. */
// REPLACED 2026-12-31 (independent matatus and trip tokens): earlier code, kept for reference
// const nextStep = (s: MyHaulage) => {
//     const done = (k: string) => s.steps.find((x) => x.key === k)?.done;
//     return !done('identity') ? 0 : !done('vehicle') || !done('logbook') ? 1 : !done('place') ? 2 : 3;
// };
//
// export default function OwnerDesk() {
// END REPLACED
const nextStep = (s: MyHaulage, matatu: boolean) => {
    const done = (k: string) => s.steps.find((x) => x.key === k)?.done;
    const mine = s.vehicles.some((v) => v.passenger === matatu);
    return !done('identity') ? 0 : !mine || !done('vehicle') || !done('logbook') ? 1 : asksPlace(s, matatu) && !done('place') ? 2 : 3;
};
const MATATU_NEEDED: typeof NEEDED = [
    NEEDED[0],
    NEEDED[1],
    { icon: 'document-text-outline', text: "The matatu's logbook, even if a bank's name is on it" },
    { icon: 'camera-outline', text: 'The matatu nearby, for a photo with its number plate' },
    { icon: 'people-outline', text: 'The name of the sacco or company it is licensed under' },
];

/** `matatu`: /myMatatu, someone with a matatu, on their own or under a sacco. Else /haulage, vehicles for goods. */
export default function OwnerDesk({ mode = 'goods' }: { mode?: 'goods' | 'matatu' }) {
    const matatu = mode === 'matatu';
    const title = matatu ? 'My matatus' : 'Hire out my vehicle';
    const [state, setState] = useState<MyHaulage | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [started, setStarted] = useState(false);
    const [step, setStep] = useState<number | null>(null);

    const load = useCallback(async () => {
        const res = await haulageApi.mine();
        if (res.ok) {
            setState(res.data);
            setError(null);
        } else setError(res.error);
    }, []);
    useFocusEffect(useCallback(() => void load(), [load]));

    /** A step was saved: go on to the next one that is still open. */
    const advance = (s: MyHaulage) => {
        setState(s);
        // REPLACED 2026-12-31 (independent matatus and trip tokens): earlier code, kept for reference
        // setStep(nextStep(s));
        setStep(nextStep(s, matatu));
    };

    if (!state) {
        return (
            // REPLACED 2026-12-31 (independent matatus and trip tokens): earlier code, kept for reference
            // <Screen title="Hire out my vehicle">
            <Screen title={title}>
                {error ? <Banner tone="danger" text={error} action={{ label: 'Try again', onPress: () => void load() }} /> : <Loading />}
            </Screen>
        );
    }
    // REPLACED 2026-12-31 (independent matatus and trip tokens): earlier code, kept for reference
    // if (state.status === 'PENDING' || state.status === 'APPROVED') return <Registered state={state} onChange={setState} onRefresh={load} />;
    // if (state.status === 'NEW' && !started) return <Welcome onStart={() => { setStarted(true); setStep(nextStep(state)); }} />;
    //
    // const open = nextStep(state);
    // const at = Math.min(step ?? open, open);
    // return (
    //     <Screen title="Hire out my vehicle" maxWidth={640}>
    //         <StepBar at={at} open={open} onGo={setStep} />
    // END REPLACED
    if (state.status === 'PENDING' || state.status === 'APPROVED') return <Registered state={state} matatu={matatu} onChange={setState} onRefresh={load} />;
    if (state.status === 'NEW' && !started) return <Welcome matatu={matatu} top={matatu ? <CrewOn state={state} onChange={setState} /> : null} onStart={() => { setStarted(true); setStep(nextStep(state, matatu)); }} />;

    const open = nextStep(state, matatu);
    const mine = state.vehicles.filter((v) => v.passenger === matatu);
    const at = Math.min(step ?? open, open);
    return (
        <Screen title={title} maxWidth={640}>
            <StepBar at={at} open={open} skip={asksPlace(state, matatu) ? null : 2} onGo={setStep} />
            {state.status === 'REJECTED' ? <Banner tone="warning" text={tx('WaziPOS asked for a change: {reason}', { reason: state.reason ?? '' })} /> : null}
            <Card>
                {at === 0 ? (
                    <IdentityVerify
                        // REPLACED 2026-12-31 (independent matatus and trip tokens): earlier code, kept for reference
                        // purpose={tx('so customers know who they are hiring')}
                        // continueLabel={tx('Continue to my vehicle')}
                        purpose={matatu ? tx('so passengers and saccos know who owns the matatu') : tx('so customers know who they are hiring')}
                        continueLabel={matatu ? tx('Continue to my matatu') : tx('Continue to my vehicle')}
                        onVerified={() => void haulageApi.mine().then((res) => (res.ok ? advance(res.data) : setError(res.error)))}
                    />
                ) : at === 1 ? (
                    // REPLACED 2026-12-31 (independent matatus and trip tokens): earlier code, kept for reference
                    // state.vehicles.length ? (
                    //     <View style={{ gap: 14 }}>
                    //         <Lead title={tx('Your vehicles')} text={tx('Add every pickup or lorry you hire out.')} />
                    //         <OwnerVehicles state={state} onChange={setState} />
                    // END REPLACED
                    mine.length ? (
                        <View style={{ gap: 14 }}>
                            <Lead title={matatu ? tx('Your matatus') : tx('Your vehicles')} text={matatu ? tx('Add every matatu, shuttle or bus you own.') : tx('Add every pickup or lorry you hire out.')} />
                            <OwnerVehicles matatu={matatu} state={state} onChange={setState} />
                            {open > 1 ? <SheetButton label={tx('Continue')} icon="arrow-forward" onPress={() => setStep(open)} /> : null}
                        </View>
                    ) : (
                        // REPLACED 2026-12-31 (independent matatus and trip tokens): earlier code, kept for reference
                        // <VehicleForm submitLabel={tx('Save and continue')} onSaved={advance} />
                        <VehicleForm matatu={matatu} submitLabel={tx('Save and continue')} onSaved={advance} />
                    )
                ) : at === 2 ? (
                    <Parking state={state} onSaved={advance} />
                ) : (
                    <Review state={state} onGo={setStep} onSent={setState} />
                )}
            </Card>
        </Screen>
    );
}

// REPLACED 2026-12-31 (independent matatus and trip tokens): earlier code, kept for reference
// function Welcome({ onStart }: { onStart: () => void }) {
//     const { theme } = useListTokens();
//     return (
//         <Screen maxWidth={640}>
//             <Hero title="Get hired with your pickup or lorry" subtitle="House moves, shop goods, sand and stones. Register once, then wait where you always park." colors={['#0f766e', '#0ea5e9']} />
//             <Section title="Have these ready">
//                 <Card>
//                     {NEEDED.map((n) => (
//                         <View key={n.text} style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
//                             <View style={{ width: 38, height: 38, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: `${theme.primary}14` }}>
//                                 <Ionicons name={n.icon} size={19} color={theme.primary} />
//                             </View>
//                             <Text style={{ flex: 1, color: theme.text, fontFamily: theme.font.medium, fontSize: 13.5, lineHeight: 19 }}>{tr(n.text)}</Text>
//                         </View>
//                     ))}
//                 </Card>
//             </Section>
//             <SheetButton label={tx('Register my vehicle')} icon="arrow-forward" onPress={onStart} />
//             <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12.5, textAlign: 'center' }}>{tx('Registering is free. WaziPOS checks your ID and logbook before customers see you.')}</Text>
//         </Screen>
//     );
// }
// END REPLACED

function Welcome({ matatu, top, onStart }: { matatu: boolean; top?: React.ReactNode; onStart: () => void }) {
    const { theme } = useListTokens();
    return (
        <Screen maxWidth={640}>
            {top}
            {matatu ? (
                <Hero title="Run your matatu on WaziPOS" subtitle="On your own or under a sacco. Passengers pay by phone into the matatu's own wallet, and you see every fare." colors={[C.primary, C.primary]} />
            ) : (
                <Hero title="Get hired with your pickup or lorry" subtitle="House moves, shop goods, sand and stones. Register once, then wait where you always park." colors={[C.primary, C.primary]} />
            )}
            <Section title="Have these ready">
                <Card>
                    {(matatu ? MATATU_NEEDED : NEEDED).map((n) => (
                        <View key={n.text} style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                            <View style={{ width: 38, height: 38, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: `${theme.primary}14` }}>
                                <Ionicons name={n.icon} size={19} color={theme.primary} />
                            </View>
                            <Text style={{ flex: 1, color: theme.text, fontFamily: theme.font.medium, fontSize: 14.5, lineHeight: 19 }}>{tr(n.text)}</Text>
                        </View>
                    ))}
                </Card>
            </Section>
            <SheetButton label={matatu ? tx('Register my matatu') : tx('Register my vehicle')} icon="arrow-forward" onPress={onStart} />
            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5, textAlign: 'center' }}>{matatu ? tx('Registering is free. WaziPOS checks your ID and logbook before the matatu takes payments by phone.') : tx('Registering is free. WaziPOS checks your ID and logbook before customers see you.')}</Text>
        </Screen>
    );
}

// REPLACED 2026-12-31 (independent matatus and trip tokens): earlier code, kept for reference
// function StepBar({ at, open, onGo }: { at: number; open: number; onGo: (n: number) => void }) {
function StepBar({ at, open, skip, onGo }: { at: number; open: number; skip: number | null; onGo: (n: number) => void }) {
    const { theme, border } = useListTokens();
    return (
        <View style={{ flexDirection: 'row', gap: 6 }}>
            {
            // REPLACED 2026-12-31 (independent matatus and trip tokens): earlier code, kept for reference
            // {STEPS.map((s, i) => (
            }
            {STEPS.map((s, i) => i === skip ? null : (
                <Pressable key={s} disabled={i > open} onPress={() => onGo(i)} style={{ flex: 1, gap: 6, paddingVertical: 4 }} accessibilityLabel={tx('Step {value} of {count}', { value: i + 1, count: STEPS.length })}>
                    <View style={{ height: 5, borderRadius: 3, backgroundColor: i <= at ? theme.primary : i < open ? `${theme.primary}66` : border }} />
                    <Text numberOfLines={1} style={{ color: i === at ? theme.primary : theme.textDark, fontFamily: theme.font.bold, fontSize: 13 }}>{tr(s)}</Text>
                </Pressable>
            ))}
        </View>
    );
}

function Parking({ state, onSaved }: { state: MyHaulage; onSaved: (s: MyHaulage) => void }) {
    const { theme } = useListTokens();
    const [place, setPlace] = useState(state.parks_at);
    const [at, setAt] = useState<{ latitude: number; longitude: number } | null>(null);
    const [failure, setFailure] = useState<Extract<LocationResult, { ok: false }> | null>(null);
    const [busy, setBusy] = useState<'find' | 'save' | null>(null);
    const [error, setError] = useState<string | null>(null);

    const find = async () => {
        setBusy('find');
        const r = await getDeviceLocation({ purpose: 'show where you park', accuracy: 'high' });
        setBusy(null);
        setFailure(r.ok ? null : r);
        if (r.ok) setAt({ latitude: r.coords.latitude, longitude: r.coords.longitude });
    };
    const save = async () => {
        if (place.trim().length < 3) return setError(tx('Say where you usually park, for example Gikomba market.'));
        setError(null);
        setBusy('save');
        const res = await haulageApi.savePlace(place.trim(), at);
        setBusy(null);
        if (res.ok) onSaved(res.data);
        else setError(tr(res.error));
    };
    return (
        <View style={{ gap: 14 }}>
            <Lead title={tx('Where do you usually park?')} text={tx('The market centre, stage or road where customers find you now.')} />
            <CustomTextField label={tx('Place')} required value={place} onChangeText={setPlace} autoCapitalize="words" maxLength={120} placeholder={tx('e.g. Gikomba market, Nairobi')} />
            <SheetButton label={at ? tx('Location added') : tx('I am there now: add my location')} icon={at ? 'checkmark-circle' : 'navigate-outline'} variant="secondary" loading={busy === 'find'} loadingLabel={tx('Locating…')} onPress={() => void find()} />
            {failure ? <LocationNotice compact failure={failure} onRetry={() => void find()} /> : null}
            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5 }}>{tx('Adding your location is optional.')}</Text>
            {error ? <Banner tone="danger" text={error} /> : null}
            <SheetButton label={tx('Save and continue')} icon="arrow-forward" loading={busy === 'save'} loadingLabel={tx('Saving…')} onPress={() => void save()} />
        </View>
    );
}

function Review({ state, onGo, onSent }: { state: MyHaulage; onGo: (n: number) => void; onSent: (s: MyHaulage) => void }) {
    const { theme } = useListTokens();
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const send = async () => {
        setBusy(true);
        setError(null);
        const res = await haulageApi.submit();
        setBusy(false);
        if (res.ok) onSent(res.data);
        else setError(tr(res.error));
    };
    const change = (n: number) => (
        <Pressable onPress={() => onGo(n)} hitSlop={10}>
            <Text style={{ color: theme.primary, fontFamily: theme.font.bold, fontSize: 14 }}>{tx('Change')}</Text>
        </Pressable>
    );
    const head = (label: string, n: number | null) => (
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{label}</Text>
            {n === null ? null : change(n)}
        </View>
    );
    return (
        <View style={{ gap: 16 }}>
            <Lead title={tx('Check and send')} text={tx('WaziPOS looks at your ID and logbook, then tells you by SMS.')} />
            <View style={{ gap: 6 }}>
                {head(tx('You'), null)}
                <KV label="Name" value={state.identity.names} />
                <KV label="Phone" value={state.identity.phone ?? '—'} />
            </View>
            {state.vehicles.map((v, i) => (
                <View key={v.id} style={{ gap: 6 }}>
                    {head(v.registration, i === 0 ? 1 : null)}
                    <KV label="Vehicle" value={[v.vehicle_make, v.vehicle_model].filter(Boolean).join(' ')} />
                    {
                    // REPLACED 2026-12-31 (independent matatus and trip tokens): earlier code, kept for reference
                    // <KV label="Kind and load" value={`${typeName(v.vehicle_type)} · ${tx('{n} tonnes', { n: Number(v.tonnage) })}`} />
                    }
                    <KV label={v.passenger ? 'Kind and seats' : 'Kind and load'} value={`${typeName(v.vehicle_type)} · ${carries(v)}`} />
                    {v.passenger ? <KV label="Licensed under" value={v.licensed_operator || '—'} /> : null}
                    {v.sacco_request ? <KV label="Sacco to join" value={v.sacco_request.sacco} /> : null}
                    <KV label="Logbook name" value={v.logbook_name || '—'} />
                </View>
            ))}
            {
            // REPLACED 2026-12-31 (independent matatus and trip tokens): earlier code, kept for reference
            // <View style={{ gap: 6 }}>
            //     {head(tx('Parking'), 2)}
            //     <KV label="Place" value={state.parks_at} />
            // </View>
            // END REPLACED
            }
            {state.steps.some((x) => x.key === 'place') ? (
                <View style={{ gap: 6 }}>
                    {head(tx('Parking'), 2)}
                    <KV label="Place" value={state.parks_at} />
                </View>
            ) : null}
            {error ? <Banner tone="danger" text={error} /> : null}
            <SheetButton label={tx('Send to WaziPOS')} icon="paper-plane-outline" loading={busy} loadingLabel={tx('Sending…')} disabled={!state.can_submit} onPress={() => void send()} />
        </View>
    );
}

// REPLACED 2026-12-31 (independent matatus and trip tokens): earlier code, kept for reference
// function Registered({ state, onChange, onRefresh }: { state: MyHaulage; onChange: (s: MyHaulage) => void; onRefresh: () => Promise<void> }) {
//     const [refreshing, setRefreshing] = useState(false);
//     const waiting = state.status === 'PENDING';
//     const wallet = state.wallet;
//     return (
//         <Screen title="Hire out my vehicle" refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await onRefresh(); setRefreshing(false); }}>
//             <Hero
//                 eyebrow={waiting ? tx('Sent {when}', { when: dateTime(state.submitted_at) }) : undefined}
//                 title={waiting ? 'WaziPOS is checking your details' : 'You are approved'}
//                 subtitle={waiting ? "We'll text you when it is done. You can close this page." : "Customers can't send requests yet. We'll tell you as soon as they can."}
//                 colors={waiting ? ['#0369a1', '#0ea5e9'] : ['#047857', '#10b981']}
//             />
//             <Section title="Your vehicles">
//                 <OwnerVehicles state={state} onChange={onChange} />
//             </Section>
//             {state.can_move_to ? <MoveToBusiness state={state} onChange={onChange} /> : null}
//             <Section title="Your details">
//                 <Card>
//                     <KV label="Name" value={state.identity.names} />
//                     <KV label="Phone" value={state.identity.phone ?? '—'} />
//                     <KV label="You park at" value={state.parks_at} />
//                     {state.business ? <KV label="Business" value={state.business.title} /> : null}
//                     {wallet ? <KV label="You are paid into your wallet" value={wallet.status === 'OPEN' ? wallet.account ?? '—' : wallet.status === 'SUSPENDED' ? tx('Suspended') : tx('Being opened')} /> : null}
//                     {wallet?.status === 'PENDING' && wallet.note ? <Banner tone="warning" text={wallet.note} /> : null}
//                 </Card>
//             </Section>
//         </Screen>
//     );
// }
// END REPLACED

function Registered({ state, matatu, onChange, onRefresh }: { state: MyHaulage; matatu: boolean; onChange: (s: MyHaulage) => void; onRefresh: () => Promise<void> }) {
    const [refreshing, setRefreshing] = useState(false);
    const [tab, setTab] = useState<'work' | 'vehicles'>('work');
    const params = useLocalSearchParams<{ request?: string }>();
    const [job, setJob] = useState<string | null>(params.request ? String(params.request) : null);
    useEffect(() => {
        if (params.request) setJob(String(params.request));
    }, [params.request]);
    const waiting = state.status === 'PENDING';
    const wallet = matatu ? null : state.wallet;  // each matatu has its own, on its card
    const goods = state.vehicles.filter((v) => !v.passenger);
    const works = !waiting && !matatu && goods.length > 0; // checks in to work here (WorkDesk)
    if (works && job) return <WorkJob key={job} id={job} onBack={() => setJob(null)} />;
    const tabs = <Tabs value={tab} onChange={setTab} options={[{ value: 'work', label: tx('Work'), icon: 'briefcase-outline' }, { value: 'vehicles', label: tx('My vehicles'), icon: 'car-outline' }]} />;
    if (works && tab === 'work')
        return (
            <Screen title="Hire out my vehicle">
                {tabs}
                <WorkDesk vehicles={goods} onOpen={setJob} />
            </Screen>
        );
    // REPLACED 2026-12-31 (hiring pickups and lorries): earlier code, kept for reference
    //         <Hero
    //             eyebrow={waiting ? tx('Sent {when}', { when: dateTime(state.submitted_at) }) : undefined}
    //             title={waiting ? 'WaziPOS is checking your details' : 'You are approved'}
    //             subtitle={waiting ? "We'll text you when it is done. You can close this page." : matatu ? 'Add your crew, start a trip, and passengers can pay by phone.' : "Customers can't send requests yet. We'll tell you as soon as they can."}
    //             colors={waiting ? ['#0369a1', '#0ea5e9'] : ['#047857', '#10b981']}
    //         />
    // END REPLACED
    return (
        <Screen title={matatu ? 'My matatus' : 'Hire out my vehicle'} refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await onRefresh(); setRefreshing(false); }}>
            {works ? (
                tabs
            ) : (
                <Hero
                    eyebrow={waiting ? tx('Sent {when}', { when: dateTime(state.submitted_at) }) : undefined}
                    title={waiting ? 'WaziPOS is checking your details' : 'You are approved'}
                    subtitle={waiting ? "We'll text you when it is done. You can close this page." : matatu ? 'Add your crew, start a trip, and passengers can pay by phone.' : 'Add your pickup or lorry with its logbook.'}
                    colors={waiting ? [C.strong, C.strong] : [C.strong, C.strong]}
                />
            )}
            {matatu ? <CrewOn state={state} onChange={onChange} /> : null}
            <Section title={matatu ? 'Your matatus' : 'Your vehicles'}>
                <OwnerVehicles matatu={matatu} state={state} onChange={onChange} />
            </Section>
            {state.can_move_to && !matatu ? <MoveToBusiness state={state} onChange={onChange} /> : null}
            <Section title="Your details">
                <Card>
                    <KV label="Name" value={state.identity.names} />
                    <KV label="Phone" value={state.identity.phone ?? '—'} />
                    {state.parks_at && !matatu ? <KV label="You park at" value={state.parks_at} /> : null}
                    {state.business && !matatu ? <KV label="Business" value={state.business.title} /> : null}
                    {wallet ? <KV label="You are paid into your wallet" value={wallet.status === 'OPEN' ? wallet.account ?? '—' : wallet.status === 'SUSPENDED' ? tx('Suspended') : tx('Being opened')} /> : null}
                    {wallet?.status === 'PENDING' && wallet.note ? <Banner tone="warning" text={wallet.note} /> : null}
                </Card>
            </Section>
        </Screen>
    );
}

/** Registered without a business and has one now: keep the vehicles there. Nothing is checked again. */
function MoveToBusiness({ state, onChange }: { state: MyHaulage; onChange: (s: MyHaulage) => void }) {
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const name = state.can_move_to!.title;
    const move = async () => {
        setBusy(true);
        const res = await haulageApi.useMyBusiness();
        setBusy(false);
        if (res.ok) onChange(res.data);
        else setError(tr(res.error));
    };
    return (
        <Card>
            <Lead title={tx('Keep them in {name}?', { name })} text={tx('Your vehicles move to your business with their approval and history. Customers then pay the business.')} />
            {error ? <Banner tone="danger" text={error} /> : null}
            <SheetButton label={tx('Move to {name}', { name })} icon="briefcase-outline" variant="secondary" loading={busy} loadingLabel={tx('Saving…')} onPress={() => void move()} />
        </Card>
    );
}
