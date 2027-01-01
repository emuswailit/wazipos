// components/haulage/HireLorry.tsx: Shopping, Hire a pickup or lorry.
//
//   list      what the person asked for, and what is under way
//   new       what to carry, from where to where, when, how big: then owners nearby send prices
//   ?shipment=  a business asks for one of its orders, filled in from it (backend services/orders.py)
//   request   HireRequest: compare quotes, pick one, follow the vehicle, pay, rate
// The guide price is only a guide. Backend: haulage/services/requests.py.

import { C } from '@/utils/looks';
import { addLoadPhoto, hire, isMaterial, type CustomerJob, type HaulKind, type HaulSize, type HireHome, type OrderLoad } from '@/api/haulageApi';
import type { Place } from '@/api/ridesApi';
import { useAlert } from '@/components/common/AlertProvider';
import { CustomTextField } from '@/components/common/CustomTextField';
import { DateField } from '@/components/common/DateField';
import { ChoiceChips, SheetButton, useListTokens } from '@/components/common/listScreen';
import { pickImage, type PickedImage } from '@/components/common/imagePicker';
import { Pressable } from '@/components/common/StablePressable';
import { FromTo, Muted, PlaceSheet } from '@/components/rides/rideParts';
import { Banner, Card, Empty, Hero, HeroAction, KV, Loading, money, Row, Screen, Section } from '@/components/ui/mobileKit';
import { getDeviceLocation } from '@/utils/deviceLocation';
import { t, tr } from '@/utils/i18n';
import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useCallback, useEffect, useState } from 'react';
import { Image, Text, View } from 'react-native';

import { HireRequest } from './HireRequest';
import { JobRow, KIND, KindTiles, SIZE, Stepper, usePoll } from './hireParts';
import { Lead, tonnes } from './parts';

export default function HireLorry() {
    const router = useRouter();
    const params = useLocalSearchParams<{ request?: string; shipment?: string }>();
    const [home, setHome] = useState<HireHome | null>(null);
    const [err, setErr] = useState('');
    const [open, setOpen] = useState<string | 'new' | null>(params.request ? String(params.request) : null);
    const [order, setOrder] = useState<OrderLoad | null>(null);
    const shipment = params.shipment ? String(params.shipment) : '';
    const loadOrder = useCallback(async () => {
        if (!shipment) return;
        setErr('');
        const r = await hire<OrderLoad>('OrderLoad', { shipment });
        if (r.ok) setOrder(r.data);
        else setErr(tr(r.error));
    }, [shipment]);
    useEffect(() => void loadOrder(), [loadOrder]);
    useEffect(() => {
        if (params.request) setOpen(String(params.request));
    }, [params.request]);

    const load = useCallback(async () => {
        const r = await hire<HireHome>('Home');
        if (r.ok) setHome(r.data);
        if (!shipment || !r.ok) setErr(r.ok ? '' : tr(r.error));
    }, [shipment]);
    usePoll(load, open || shipment ? null : 15_000);
    const leave = () => (router.canGoBack() ? router.back() : router.replace('/deliveryTeam' as any));
    const back = () => {
        if (shipment) return leave();
        setOpen(null);
        void load();
    };

    if (!home)
        return (
            <Screen title={t('Hire a pickup or lorry')} onBack={router.canGoBack() ? () => router.back() : undefined}>
                {err ? <Banner tone="danger" text={err} action={{ label: t('Try again'), onPress: () => void load() }} /> : <Loading />}
            </Screen>
        );
    if (shipment && !open)
        return order ? (
            <NewRequest key={order.shipment} home={home} order={order} onBack={leave} onPosted={(r) => setOpen(r.id)} />
        ) : (
            <Screen title={t('Hire a pickup or lorry')} onBack={leave}>
                {err ? <Banner tone="warning" text={err} action={{ label: t('Back to the delivery team'), onPress: leave }} /> : <Loading />}
            </Screen>
        );
    if (open === 'new') return <NewRequest home={home} onBack={back} onPosted={(r) => setOpen(r.id)} />;
    if (open) return <HireRequest key={open} id={open} home={home} onBack={back} />;
    return (
        <Screen title={t('Hire a pickup or lorry')} onBack={router.canGoBack() ? () => router.back() : undefined} onRefresh={() => void load()}>
            {home.testing && home.open ? <Banner tone="warning" text={t('Testing: this is switched off for everyone except WaziPOS admins.')} /> : null}
            <Hero title={t('Moving house? Need sand or stones?')} subtitle={t('Say what to carry. Owners near you send their prices and you pick one.')} colors={[C.primary, C.primary]}>
                {home.open ? <HeroAction label={t('Ask for prices')} icon="add" onPress={() => setOpen('new')} /> : null}
            </Hero>
            {err ? <Banner tone="danger" text={err} /> : null}
            {!home.open ? <Empty icon="time-outline" title={t('Not open yet')} text={t('You will be able to hire a pickup or lorry here soon.')} /> : null}
            {home.live.length ? (
                <Section title={t('Now')}>
                    <Card padded={false}>
                        {home.live.map((r, i) => (
                            <JobRow key={r.id} r={r} first={!i} note={r.status === 'OPEN' ? (r.quotes ? t('Quotes: {n}', { n: r.quotes }) : t('No quotes yet')) : undefined} onPress={() => setOpen(r.id)} />
                        ))}
                    </Card>
                </Section>
            ) : home.open ? (
                <Card>
                    <HowItWorks />
                </Card>
            ) : null}
            {home.past.length ? (
                <Section title={t('Before')}>
                    <Card padded={false}>
                        {home.past.map((r, i) => (
                            <JobRow key={r.id} r={r} first={!i} onPress={() => setOpen(r.id)} />
                        ))}
                    </Card>
                </Section>
            ) : null}
            <Card padded={false}>
                <Row first icon="car-outline" title={t('Have a pickup or lorry?')} subtitle={t('Register it and get hired')} onPress={() => router.push('/haulage' as any)} />
            </Card>
        </Screen>
    );
}

function HowItWorks() {
    const { theme } = useListTokens();
    return (
        <View style={{ gap: 12 }}>
            {[
                ['chatbox-ellipses-outline', 'Say what to carry, from where to where'],
                ['pricetags-outline', 'Compare prices, ratings and vehicles'],
                ['call-outline', 'Pick one, call them and agree the details'],
                ['cash-outline', 'Pay when it is delivered'],
            ].map(([icon, text]) => (
                <View key={text} style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                    <View style={{ width: 38, height: 38, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: `${theme.primary}14` }}>
                        <Ionicons name={icon as any} size={19} color={theme.primary} />
                    </View>
                    <Text style={{ flex: 1, color: theme.text, fontFamily: theme.font.medium, fontSize: 14.5, lineHeight: 19 }}>{tr(text)}</Text>
                </View>
            ))}
        </View>
    );
}

/* ---------------------------------------------------------------- asking */

type When = 'NOW' | 'TODAY' | 'TOMORROW' | 'DAY';
const iso = (ahead: number) => {
    const d = new Date();
    d.setDate(d.getDate() + ahead);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const SUGGESTED: Record<HaulKind, HaulSize> = { MOVE: 'LIGHT', GOODS: 'SMALL', SAND: 'MEDIUM', STONES: 'MEDIUM', OTHER: 'SMALL' };

function NewRequest({ home, order, onBack, onPosted }: { home: HireHome; order?: OrderLoad; onBack: () => void; onPosted: (r: CustomerJob) => void }) {
    const { theme } = useListTokens();
    const alert = useAlert();
    const [kind, setKind] = useState<HaulKind | null>(order ? 'GOODS' : null);
    const [what, setWhat] = useState(order?.weight_kg ? t('Shop goods, about {kg} kg', { kg: order.weight_kg.toLocaleString() }) : '');
    const [size, setSize] = useState<HaulSize | null>(order?.size ?? null);
    const [origin, setOrigin] = useState<Place | null>(order?.origin ?? null);
    const [destination, setDestination] = useState<Place | null>(order?.destination ?? null);
    const [picking, setPicking] = useState<'origin' | 'destination' | null>(null);
    const [near, setNear] = useState<Place | null>(null);
    const [when, setWhen] = useState<When>('NOW');
    const [date, setDate] = useState('');
    const [trips, setTrips] = useState(1);
    const [helpers, setHelpers] = useState(0);
    const [floors, setFloors] = useState(0);
    const [photos, setPhotos] = useState<PickedImage[]>([]);
    const [guide, setGuide] = useState<{ guide: number | null; km: number | null; is_estimate: boolean } | null>(null);
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState('');
    const material = isMaterial(kind);

    // Only so that the map and the search open near them; asked when they first touch a place.
    const choosePlace = async (which: 'origin' | 'destination') => {
        setPicking(which);
        if (near) return;
        const r = await getDeviceLocation({ purpose: 'show places near you', maxAgeMs: 300_000 });
        if (r.ok) setNear({ latitude: r.coords.latitude, longitude: r.coords.longitude, name: '' });
    };
    const fields = () => ({ kind, what: what.trim(), size, origin, destination, trips, helpers: material ? 0 : helpers, floors: material ? 0 : floors });
    const priced = !!kind && !!size && !!destination && (material || !!origin);
    useEffect(() => {
        setGuide(null);
        if (!priced) return;
        let live = true;
        const timer = setTimeout(async () => {
            const r = await hire<any>('Guide', fields());
            if (live && r.ok) setGuide(r.data);
        }, 500);
        return () => {
            live = false;
            clearTimeout(timer);
        };
    }, [priced, kind, size, origin, destination, trips, helpers, floors]); // eslint-disable-line react-hooks/exhaustive-deps

    const missing = !kind ? t('Choose what you need carried') : what.trim().length < 5 ? t('Say what you need carried') : !material && !origin ? t('Choose where to pick up') : !destination ? t('Choose where to deliver') : !size ? t('Choose the vehicle size') : when === 'DAY' && !date ? t('Choose the day') : '';
    const post = async () => {
        if (missing) return setErr(missing);
        setErr('');
        setBusy(true);
        const r = await hire('PostRequest', { ...fields(), shipment: order?.shipment, date: when === 'NOW' ? null : when === 'TODAY' ? iso(0) : when === 'TOMORROW' ? iso(1) : date });
        if (!r.ok) {
            setBusy(false);
            return setErr(tr(r.error));
        }
        let lost = 0;
        for (const p of photos) if (!(await addLoadPhoto(r.data.id, p)).ok) lost += 1;
        setBusy(false);
        if (lost) alert(t('Your request is posted'), t('Some photos were not saved. Add them again on the next page.'));
        onPosted(r.data);
    };
    const addPhoto = async () => {
        const p = await pickImage({ quality: 0.7 }).catch(() => null);
        if (p) setPhotos((x) => [...x, p].slice(0, 5));
    };

    return (
        <Screen
            title={order ? t('Prices for this order') : t('What do you need carried?')}
            onBack={onBack}
            maxWidth={680}
            footer={
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
                    <View style={{ flex: 1 }}>
                        {guide?.guide ? (
                            <>
                                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 17 }}>{t('About {price}', { price: money(guide.guide) })}</Text>
                                <Muted>{t('A guide. Owners set their own price.')}</Muted>
                            </>
                        ) : (
                            <Muted>{t('Asking is free')}</Muted>
                        )}
                    </View>
                    <SheetButton label={t('Ask for prices')} icon="paper-plane-outline" loading={busy} loadingLabel={t('Sending…')} onPress={() => void post()} />
                </View>
            }
        >
            {order ? (
                <Card>
                    <KV label={t('Order')} value={order.reference} strong />
                    <KV label={t('Weight')} value={order.weight_kg ? `${order.weight_kg.toLocaleString()} kg` : t('Not known')} />
                    {order.delivery_fee ? <KV label={t('The buyer paid for delivery')} value={money(order.delivery_fee)} /> : null}
                    <Muted>{t('When you pick a price, the buyer is told and gets their delivery code. You pay the owner after delivery.')}</Muted>
                </Card>
            ) : (
                <KindTiles value={kind} onChange={(k) => { setKind(k); setSize((s) => s ?? SUGGESTED[k]); }} />
            )}
            {kind ? (
                <>
                    <Card>
                        <CustomTextField label={t('Describe the load')} required value={what} onChangeText={setWhat} multiline maxLength={1000} placeholder={tr(KIND[kind].say)} />
                        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                            {photos.map((p, i) => (
                                <Pressable key={p.uri} onPress={() => setPhotos((x) => x.filter((_, n) => n !== i))} accessibilityLabel={t('Remove photo {n}', { n: i + 1 })}>
                                    <Image source={{ uri: p.uri }} style={{ width: 76, height: 76, borderRadius: 12 }} />
                                    <View style={{ position: 'absolute', right: 4, top: 4, borderRadius: 11, backgroundColor: 'rgba(15,23,42,0.7)' }}>
                                        <Ionicons name="close" size={20} color="#fff" />
                                    </View>
                                </Pressable>
                            ))}
                            {photos.length < 5 ? <SheetButton label={photos.length ? t('Add another photo') : t('Add photos (optional)')} icon="camera-outline" variant="ghost" onPress={() => void addPhoto()} /> : null}
                        </View>
                    </Card>
                    <FromTo from={origin?.name ?? (material ? t('Where to load (optional)') : t('Where to pick up?'))} to={destination?.name ?? t('Where to deliver?')} onFrom={() => void choosePlace('origin')} onTo={() => void choosePlace('destination')} />
                    {material && !origin ? <Muted>{t('Leave the pickup empty if the owner should bring it from where they buy.')}</Muted> : null}
                    <Card>
                        <ChoiceChips
                            label={t('When?')}
                            options={[{ value: 'NOW', label: t('Now') }, { value: 'TODAY', label: t('Later today') }, { value: 'TOMORROW', label: t('Tomorrow') }, { value: 'DAY', label: t('Another day') }]}
                            value={when}
                            onChange={(v) => setWhen(v as When)}
                        />
                        {when === 'DAY' ? <DateField label={t('Day')} value={date} onChangeText={setDate} /> : null}
                        <ChoiceChips label={t('Vehicle size')} options={home.sizes.map((s) => ({ value: s.key, label: tr(SIZE[s.key]) }))} value={size} onChange={(v) => setSize(v as HaulSize)} hint={size ? t('Up to {load}. A bigger vehicle can also answer.', { load: tonnes(home.sizes.find((s) => s.key === size)?.up_to) }) : undefined} />
                    </Card>
                    <Card>
                        <Stepper label={t('Trips')} hint={t('Your best guess')} value={trips} least={1} most={50} onChange={setTrips} />
                        {!material ? (
                            <>
                                <Stepper label={t('People to help load')} value={helpers} most={20} onChange={setHelpers} />
                                <Stepper label={t('Floors without a lift')} hint={t('Both houses together')} value={floors} most={40} onChange={setFloors} />
                            </>
                        ) : null}
                    </Card>
                    {guide?.km ? <Muted>{guide.is_estimate ? t('{km} km by road, estimated.', { km: guide.km }) : t('{km} km by road.', { km: guide.km })}</Muted> : null}
                    <Banner tone="info" icon="lock-closed-outline" text={t('Owners see the area, not the exact place or your number. The one you pick sees both.')} />
                </>
            ) : (
                <Lead title={t('Start here')} text={t('Choose one above. It takes about a minute.')} />
            )}
            {err ? <Banner tone="danger" text={err} /> : null}
            <PlaceSheet
                visible={!!picking}
                title={picking === 'origin' ? t('Where to pick up?') : t('Where to deliver?')}
                value={picking === 'origin' ? origin : destination}
                near={origin ?? near}
                canSearch={home.search}
                onClose={() => setPicking(null)}
                onChoose={(p) => {
                    if (picking === 'origin') setOrigin(p);
                    else setDestination(p);
                    setPicking(null);
                }}
            />
        </Screen>
    );
}
