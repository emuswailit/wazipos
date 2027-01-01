// components/rides/HailBoda.tsx: Shopping, Hail a boda. Bodabodas only.
//
//   choose    pickup (where the phone is, or a pin), destination, the fare, how to pay
//   ride      finding a rider, the rider coming (name, photo, plate, start code), the trip, arriving
//   pay       wallet with an OTP, an M-Pesa / Airtel prompt, or cash the rider confirms; then rate
// The server decides everything (backend rides/); this screen shows it and asks again every few
// seconds, sooner when the live link says something changed (hooks/useRidesLink).

import { C } from '@/utils/looks';
import { passenger, shareUrl, type HailConfig, type LatLng, type Place, type Quote, type Ride, type RideMethod, type RidePayment } from '@/api/ridesApi';
import { CustomTextField } from '@/components/common/CustomTextField';
import { ChoiceChips, SheetButton, useListTokens } from '@/components/common/listScreen';
import LocationNotice from '@/components/common/LocationNotice';
import { Banner, Card, Empty, KV, Loading, money, Pill, Progress, Screen, Sheet, Tabs } from '@/components/ui/mobileKit';
import { useRidesLink } from '@/hooks/useRidesLink';
import { getDeviceLocation, type LocationResult } from '@/utils/deviceLocation';
import { t } from '@/utils/i18n';
import { useFocusEffect, useRouter } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Platform, Share, Text, View } from 'react-native';

import RideMap from './RideMap';
import { decodeRoute, type Pin } from './rideMapShared';
import { callNumber, CancelSheet, EmergencySheet, Face, FromTo, Heading, METHOD, Muted, PlaceSheet, RateBox, Receipt, ReportSheet, RideLayout, RoundAction, STATUS, Trips } from './rideParts';

const POLL_MS: Partial<Record<Ride['status'], number>> = { SEARCHING: 4000, ACCEPTED: 8000, ARRIVED: 8000, ONGOING: 12000, ENDED: 5000 };
const METHODS: RideMethod[] = ['WALLET', 'MOBILE', 'CASH'];

export default function HailBoda() {
    const router = useRouter();
    const [tab, setTab] = useState<'ride' | 'trips'>('ride');
    const [config, setConfig] = useState<HailConfig | null>(null);
    const [ride, setRide] = useState<Ride | null>(null);
    const [err, setErr] = useState('');

    const load = useCallback(async () => {
        const r = await passenger<HailConfig>('Config');
        if (!r.ok) return setErr(t(r.error));
        setErr('');
        setConfig(r.data);
        // A ride that just ended stays on screen until the person is done with it.
        setRide((old) => r.data.ride ?? old);
    }, []);
    useFocusEffect(useCallback(() => void load(), [load]));

    const id = ride?.id;
    const refresh = useCallback(async () => {
        if (!id) return;
        const r = await passenger<Ride>('GetRide', { ride: id });
        if (r.ok) setRide(r.data);
    }, [id]);

    const every = ride ? POLL_MS[ride.status] : undefined;
    useFocusEffect(
        useCallback(() => {
            if (!every) return;
            const timer = setInterval(() => void refresh(), every);
            return () => clearInterval(timer);
        }, [every, refresh]),
    );
    useRidesLink((e) => {
        if (e.event === 'changed' && e.ride === id) void refresh();
        else if (e.event === 'position' && e.ride === id) setRide((r) => (r ? { ...r, position: e.position, km_left: e.km_left, minutes_left: e.minutes_left, seen_seconds: e.seen_seconds } : r));
    }, !!every);

    const content = () => {
        if (!config) return err ? <Banner tone="danger" text={err} action={{ label: t('Try again'), onPress: () => void load() }} /> : <Loading />;
        if (tab === 'trips') return <Trips side="PASSENGER" />;
        if (ride) return <LiveRide ride={ride} config={config} onRide={setRide} onDone={() => { setRide(null); void load(); }} />;
        if (!config.open) return <Empty icon="bicycle-outline" title={t("Boda rides aren't open yet")} text={t('You will be able to hail a boda here soon.')} />;
        return <Choose config={config} onRide={setRide} />;
    };

    return (
        <Screen title={t('Hail a boda')} onBack={router.canGoBack() ? () => router.back() : undefined} maxWidth={1180}>
            <Tabs value={tab} onChange={setTab} options={[{ value: 'ride', label: t('Ride'), icon: 'bicycle' }, { value: 'trips', label: t('My trips'), icon: 'receipt-outline' }]} />
            {config?.testing ? <Banner tone="warning" text={t('Testing: boda rides are switched off for everyone except WaziPOS admins.')} /> : null}
            {config?.is_rider && !ride ? <Banner tone="info" icon="bicycle" text={t('You are a boda rider.')} action={{ label: t('Open my ride desk'), onPress: () => router.push('/rideDesk' as any) }} /> : null}
            {content()}
        </Screen>
    );
}

/* ---------------------------------------------------------------- choosing */

function Choose({ config, onRide }: { config: HailConfig; onRide: (r: Ride) => void }) {
    const { theme } = useListTokens();
    const [pickup, setPickup] = useState<Place | null>(null);
    const [destination, setDestination] = useState<Place | null>(null);
    const [picking, setPicking] = useState<'pickup' | 'destination' | null>(null);
    const [problem, setProblem] = useState<Extract<LocationResult, { ok: false }> | null>(null);
    const [quote, setQuote] = useState<Quote | null>(null);
    const [method, setMethod] = useState<RideMethod>(config.demo ? 'CASH' : config.has_wallet ? 'WALLET' : 'MOBILE');
    const [bikes, setBikes] = useState<{ bikes: LatLng[]; minutes: number | null } | null>(null);
    const [busy, setBusy] = useState('');
    const [err, setErr] = useState('');

    const locate = useCallback(async () => {
        const r = await getDeviceLocation({ purpose: 'pick you up where you are', accuracy: 'high', maxAgeMs: 60_000 });
        if (!r.ok) return setProblem(r);
        setProblem(null);
        setPickup((p) => p ?? { latitude: r.coords.latitude, longitude: r.coords.longitude, name: 'Pickup point' });
    }, []);
    useEffect(() => void locate(), [locate]);

    const spot = pickup ? `${pickup.latitude.toFixed(3)},${pickup.longitude.toFixed(3)}` : '';
    useEffect(() => {
        if (!pickup) return;
        const look = async () => {
            const r = await passenger<{ bikes: LatLng[]; minutes: number | null }>('Nearby', pickup);
            if (r.ok) setBikes(r.data);
        };
        void look();
        const timer = setInterval(() => void look(), 20_000);
        return () => clearInterval(timer);
    }, [spot]); // eslint-disable-line react-hooks/exhaustive-deps

    const price = useCallback(async () => {
        if (!pickup || !destination) return;
        setQuote(null);
        setErr('');
        setBusy('quote');
        const r = await passenger<Quote>('Quote', { pickup, destination });
        setBusy('');
        if (r.ok) setQuote(r.data);
        else setErr(t(r.error));
    }, [pickup, destination]);
    useEffect(() => void price(), [price]);

    const hail = async () => {
        if (!quote) return;
        setErr('');
        setBusy('hail');
        const r = await passenger<Ride>('RequestRide', { quote: quote.quote, method });
        setBusy('');
        if (r.ok) return onRide(r.data);
        setErr(t(r.error));
        if (r.code === 'QUOTE_EXPIRED') void price();
    };

    const pins = useMemo<Pin[]>(() => {
        const out: Pin[] = (bikes?.bikes ?? []).map((b, i) => ({ id: `b${i}`, kind: 'boda', ...b }));
        if (pickup) out.unshift({ id: 'a', kind: 'pickup', title: pickup.name, latitude: pickup.latitude, longitude: pickup.longitude });
        if (destination) out.unshift({ id: 'z', kind: 'destination', title: destination.name, latitude: destination.latitude, longitude: destination.longitude });
        return out;
    }, [bikes, pickup, destination]);
    const line = useMemo(() => (quote ? (quote.route ? decodeRoute(quote.route) : pickup && destination ? [pickup, destination] : []) : []), [quote, pickup, destination]);

    return (
        <RideLayout map={<RideMap pins={pins} paths={line.length ? [{ points: line, dashed: !quote?.route }] : []} fitKey={`${spot}|${destination?.latitude ?? ''}|${!!quote}`} />}>
            {problem && !pickup ? <LocationNotice compact failure={problem} onRetry={() => void locate()} /> : null}
            <FromTo from={pickup ? (pickup.name === 'Pickup point' ? t('My location') : pickup.name) : t('Set your pickup')} to={destination?.name ?? t('Where to?')} onFrom={() => setPicking('pickup')} onTo={() => setPicking('destination')} />
            {bikes && !destination ? <Muted>{bikes.bikes.length ? t('Bodas near you: {n}. The nearest is about {m} min away.', { n: bikes.bikes.length, m: bikes.minutes ?? 1 }) : t('No bodas are online near you right now. You can still ask.')}</Muted> : null}
            {busy === 'quote' ? <Loading /> : null}
            {quote ? (
                <Card>
                    <View className="flex-row items-end justify-between">
                        <View style={{ gap: 2 }}>
                            <Muted>{t('Fare')}</Muted>
                            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 30, letterSpacing: -0.6 }}>{money(quote.fare)}</Text>
                        </View>
                        <Muted>{t('{km} km, about {m} min', { km: quote.km, m: quote.minutes })}</Muted>
                    </View>
                    <Muted>
                        {t('This is what you pay. It changes only if you change the destination.')}
                        {quote.is_estimate ? ` ${t('The distance is an estimate.')}` : ''}
                    </Muted>
                    <ChoiceChips label={t('Pay with')} options={(config.demo ? (['CASH'] as RideMethod[]) : METHODS).map((m) => ({ value: m, label: t(METHOD[m]) }))} value={method} onChange={setMethod} hint={method === 'WALLET' && !config.has_wallet ? t('Open your WaziPOS wallet first (My Wallet), or choose another way.') : t('You pay when you arrive.')} />
                    <SheetButton label={t('Hail a boda')} icon="bicycle" loading={busy === 'hail'} loadingLabel={t('Asking riders…')} onPress={() => void hail()} />
                </Card>
            ) : null}
            {err ? <Banner tone="danger" text={err} /> : null}
            <PlaceSheet
                visible={!!picking}
                title={picking === 'pickup' ? t('Where should the rider pick you up?') : t('Where to?')}
                value={picking === 'pickup' ? pickup : destination}
                near={pickup}
                canSearch={config.search}
                onClose={() => setPicking(null)}
                onChoose={(p) => {
                    if (picking === 'pickup') setPickup(p);
                    else setDestination(p);
                    setPicking(null);
                }}
            />
        </RideLayout>
    );
}

/* ---------------------------------------------------------------- the ride */

function LiveRide({ ride, config, onRide, onDone }: { ride: Ride; config: HailConfig; onRide: (r: Ride) => void; onDone: () => void }) {
    const { theme } = useListTokens();
    const [sheet, setSheet] = useState<'' | 'cancel' | 'emergency' | 'report' | 'destination'>('');
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState('');
    const [change, setChange] = useState<Quote | null>(null);
    const [rated, setRated] = useState(false);
    const s = ride.status;
    const live = s === 'ACCEPTED' || s === 'ARRIVED' || s === 'ONGOING';

    // While the rider is coming and this screen is open, they see where the passenger stands.
    const meeting = s === 'ACCEPTED' || s === 'ARRIVED';
    useFocusEffect(
        useCallback(() => {
            if (!meeting) return;
            const tell = async () => {
                const r = await getDeviceLocation({ accuracy: 'high', maxAgeMs: 15_000 });
                if (r.ok) void passenger<any>('MyPosition', { latitude: r.coords.latitude, longitude: r.coords.longitude });
            };
            void tell();
            const timer = setInterval(() => void tell(), 20_000);
            return () => clearInterval(timer);
        }, [meeting]),
    );

    const act = async (action: string, data: Record<string, any> = {}) => {
        setBusy(true);
        setErr('');
        const r = await passenger<Ride>(action, { ride: ride.id, ...data });
        setBusy(false);
        if (r.ok) onRide(r.data);
        else setErr(t(r.error));
        return r.ok;
    };
    const share = async () => {
        const r = await passenger<{ token: string }>('ShareTrip', { ride: ride.id });
        if (!r.ok) return setErr(t(r.error));
        const url = shareUrl(r.data.token);
        const message = t('Follow my boda ride live. Boda {plate}: {url}', { plate: ride.plate, url });
        try {
            if (Platform.OS === 'web' && !(navigator as any).share) {
                await navigator.clipboard.writeText(message);
                setErr('');
                setCopied(true);
            } else await Share.share({ message });
        } catch {
            /* closed without sharing */
        }
    };
    const [copied, setCopied] = useState(false);

    const quoteChange = async (destination: Place) => {
        setSheet('');
        setErr('');
        const r = await passenger<Quote>('QuoteChange', { ride: ride.id, destination });
        if (r.ok) setChange(r.data);
        else setErr(t(r.error));
    };

    const line = useMemo(() => (ride.route ? decodeRoute(ride.route) : [ride.pickup, ride.destination]), [ride.route, ride.pickup.latitude, ride.destination.latitude]); // eslint-disable-line react-hooks/exhaustive-deps
    const pins: Pin[] = [
        { id: 'a', kind: 'pickup', ...ride.pickup, title: ride.pickup.name },
        { id: 'z', kind: 'destination', ...ride.destination, title: ride.destination.name },
        ...(ride.position ? [{ id: 'r', kind: 'boda' as const, latitude: ride.position.latitude, longitude: ride.position.longitude, title: ride.plate }] : []),
    ];
    const headline = {
        SEARCHING: t('Finding you a rider'),
        ACCEPTED: t('Your rider is {m} min away', { m: ride.minutes_left ?? '…' }),
        ARRIVED: t('Your rider is here'),
        ONGOING: t('About {m} min to go', { m: ride.minutes_left ?? ride.minutes }),
        ENDED: t('You have arrived'),
        COMPLETED: ride.cleared ? t('Trip closed') : t('Paid. Thank you!'),
        CANCELLED: t('Ride cancelled'),
        NO_RIDER: t('No rider took your trip'),
    }[s];

    return (
        <RideLayout map={<RideMap pins={pins} paths={[{ points: line, dashed: !ride.route }]} fitKey={`${s}|${ride.destination.latitude}|${!!ride.position}`} />}>
            <View className="flex-row items-center justify-between" style={{ gap: 10 }}>
                <View style={{ flex: 1 }}>
                    <Heading>{headline}</Heading>
                </View>
                <Pill label={t(STATUS[s].label)} tone={STATUS[s].tone} />
            </View>

            {s === 'SEARCHING' ? (
                <Card>
                    <Progress value={1 - (ride.search_seconds_left ?? 0) / 180} tone="info" />
                    <Muted>{ride.asked ? t('Riders near you are asked one at a time. Asked so far: {n}.', { n: ride.asked }) : t('Looking for riders near you.')}</Muted>
                </Card>
            ) : null}

            {ride.rider && s !== 'CANCELLED' && s !== 'NO_RIDER' ? (
                <Card>
                    <View className="flex-row items-center" style={{ gap: 12 }}>
                        <Face name={ride.rider.name} photo={ride.rider.photo} />
                        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                            <Heading size={16}>{ride.rider.name}</Heading>
                            <Muted>{[ride.rider.rating ? `★ ${ride.rider.rating}` : t('New rider'), t('Trips: {n}', { n: ride.rider.trips }), ride.sacco].filter(Boolean).join(' · ')}</Muted>
                        </View>
                        <View className="rounded-lg px-2.5 py-1" style={{ backgroundColor: C.quietFill }}>
                            <Text style={{ color: C.ink, fontFamily: theme.font.bold, fontSize: 14 }}>{ride.plate}</Text>
                        </View>
                    </View>
                    {ride.start_code ? (
                        <View className="rounded-2xl items-center py-3" style={{ backgroundColor: `${theme.primary}12`, gap: 2 }}>
                            <Muted>{t('Your start code')}</Muted>
                            <Text accessibilityLabel={ride.start_code.split('').join(' ')} style={{ color: theme.primary, fontFamily: theme.font.bold, fontSize: 34, letterSpacing: 8 }}>{ride.start_code}</Text>
                            <Muted center>{t('Check the number plate, then read this code to the rider to start.')}</Muted>
                        </View>
                    ) : null}
                    {live && (ride.seen_seconds ?? 0) > 60 ? <Muted>{t("The rider's position is {m} min old.", { m: Math.round((ride.seen_seconds ?? 0) / 60) })}</Muted> : null}
                    {live ? (
                        <View className="flex-row" style={{ gap: 6 }}>
                            <RoundAction icon="call" label={t('Call')} onPress={() => callNumber(ride.rider?.phone)} />
                            <RoundAction icon="share-social" label={t('Share trip')} onPress={() => void share()} />
                            <RoundAction icon="flag" label={t('Destination')} onPress={() => setSheet('destination')} />
                            <RoundAction icon="warning" label={t('Emergency')} color={C.danger} onPress={() => setSheet('emergency')} />
                        </View>
                    ) : null}
                    {copied ? <Muted>{t('Link copied. Send it to someone you trust.')}</Muted> : null}
                </Card>
            ) : null}

            {s === 'ENDED' ? <Pay ride={ride} config={config} onRide={onRide} /> : null}
            {s === 'COMPLETED' ? <Receipt ride={ride} /> : null}
            {(s === 'COMPLETED' || s === 'ENDED') && !ride.my_rating && !rated ? <RateBox ride={ride.id} side="PASSENGER" who={ride.rider?.name ?? ''} onDone={() => setRated(true)} /> : null}
            {s === 'SEARCHING' || live ? (
                <>
                    <FromTo from={ride.pickup.name} to={ride.destination.name} />
                    <Card>
                        <KV label={t('Fare')} value={money(ride.fare)} strong />
                        <KV label={t('Pay with')} value={t(METHOD[ride.method])} />
                    </Card>
                </>
            ) : null}
            {s === 'NO_RIDER' ? <Banner tone="warning" text={t('Every rider near you was busy or did not answer. Try again in a few minutes.')} /> : null}
            {s === 'CANCELLED' && ride.cancelled_by === 'RIDER' ? <Banner tone="info" text={t("Your rider waited at the pickup and couldn't find you. Hail again when you're ready.")} /> : null}
            {s === 'CANCELLED' && ride.cancelled_by === 'ADMIN' ? <Banner tone="info" text={t('WaziPOS closed this ride. You owe nothing for it.')} /> : null}
            {err ? <Banner tone="danger" text={err} /> : null}
            {s === 'SEARCHING' || meeting ? <SheetButton label={t('Cancel ride')} variant="ghost" icon="close" onPress={() => setSheet('cancel')} /> : null}
            {s === 'ONGOING' || s === 'ENDED' || s === 'COMPLETED' ? <SheetButton label={t('Report a problem')} variant="ghost" icon="flag-outline" onPress={() => setSheet('report')} /> : null}
            {s === 'COMPLETED' || s === 'CANCELLED' || s === 'NO_RIDER' ? <SheetButton label={s === 'COMPLETED' ? t('Done') : t('Try again')} icon={s === 'COMPLETED' ? 'checkmark' : 'refresh'} onPress={onDone} /> : null}

            <CancelSheet visible={sheet === 'cancel'} side="PASSENGER" busy={busy} error={err} onClose={() => setSheet('')} onCancel={(reason) => void act('CancelRide', { reason }).then((ok) => ok && setSheet(''))} />
            <EmergencySheet ride={sheet === 'emergency' ? ride.id : null} side="PASSENGER" number={config.emergency_number} onClose={() => setSheet('')} />
            <ReportSheet ride={sheet === 'report' ? ride.id : null} side="PASSENGER" onClose={() => setSheet('')} />
            <PlaceSheet visible={sheet === 'destination'} title={t('New destination')} value={ride.destination} near={ride.position ?? ride.pickup} canSearch={config.search} onClose={() => setSheet('')} onChoose={(p) => void quoteChange(p)} />
            <Sheet
                visible={!!change}
                onClose={() => setChange(null)}
                title={t('Change the destination?')}
                footer={
                    <SheetButton
                        grow
                        label={t('Yes, for {fare}', { fare: money(change?.fare) })}
                        loading={busy}
                        onPress={() => void act('ChangeDestination', { quote: change?.quote }).then(() => setChange(null))}
                    />
                }
            >
                <KV label={t('New destination')} value={change?.destination.name ?? ''} />
                <KV label={t('Fare now')} value={money(change?.old_fare)} />
                <KV label={t('New fare')} value={money(change?.fare)} strong />
            </Sheet>
        </RideLayout>
    );
}

/* ---------------------------------------------------------------- paying */

function Pay({ ride, config, onRide }: { ride: Ride; config: HailConfig; onRide: (r: Ride) => void }) {
    const [method, setMethod] = useState<RideMethod>(ride.is_demo ? 'CASH' : ride.method);
    const [phone, setPhone] = useState(config.phone ?? '');
    const [otp, setOtp] = useState('');
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState('');
    const [told, setTold] = useState(false);
    const sent = useRef(false); // no second tap while the first is on its way
    const p = ride.payment;
    const waiting = p?.status === 'PENDING';
    const awaitingOtp = p?.method === 'WALLET' && p.status === 'AWAITING_OTP';

    const run = async <T,>(action: string, data: Record<string, any>, then: (x: T) => void) => {
        if (sent.current) return;
        sent.current = true;
        setBusy(true);
        setErr('');
        const r = await passenger<T>(action, { ride: ride.id, ...data });
        sent.current = false;
        setBusy(false);
        if (r.ok) return then(r.data);
        setErr(t(r.error));
        if (r.code === 'CASH_ONLY') setMethod('CASH');
        if (r.code === 'PAID' || r.code === 'GONE' || r.code === 'CHECKING') {
            const again = await passenger<Ride>('GetRide', { ride: ride.id });
            if (again.ok) onRide(again.data);
        }
    };
    const withPayment = (payment: RidePayment) => onRide({ ...ride, payment, method: 'WALLET' });

    return (
        <Card>
            <KV label={t('To pay')} value={money(ride.fare)} strong />
            {waiting ? (
                <Banner tone="info" icon="time-outline" text={p?.method === 'MOBILE' ? t('Check your phone and enter your M-Pesa / Airtel PIN. This page updates by itself.') : t('Confirming your payment. This page updates by itself.')} />
            ) : (
                <>
                    {p?.status === 'FAILED' && p.message && !err ? <Banner tone="warning" text={t('The last payment did not go through: {why}', { why: p.message })} /> : null}
                    <ChoiceChips label={t('Pay with')} options={(ride.is_demo ? (['CASH'] as RideMethod[]) : METHODS).map((m) => ({ value: m, label: t(METHOD[m]) }))} value={method} onChange={setMethod} />
                    {method === 'WALLET' && awaitingOtp ? (
                        <>
                            <CustomTextField label={t('OTP sent to your phone')} value={otp} onChangeText={setOtp} keyboardType="number-pad" maxLength={8} autoComplete="sms-otp" />
                            <SheetButton label={t('Pay {fare}', { fare: money(ride.fare) })} icon="lock-closed" loading={busy} loadingLabel={t('Paying…')} disabled={otp.trim().length < 4} onPress={() => void run<Ride>('ConfirmWallet', { payment: p?.id, otp: otp.trim() }, onRide)} />
                            <SheetButton label={t('Send the OTP again')} variant="ghost" disabled={busy} onPress={() => void run<RidePayment>('ResendOtp', { payment: p?.id }, withPayment)} />
                        </>
                    ) : method === 'WALLET' ? (
                        <SheetButton label={t('Get OTP to pay {fare}', { fare: money(ride.fare) })} icon="wallet-outline" loading={busy} loadingLabel={t('Sending…')} onPress={() => void run<RidePayment>('PayWallet', {}, withPayment)} />
                    ) : method === 'MOBILE' ? (
                        <>
                            <CustomTextField label={t('M-Pesa / Airtel number')} value={phone} onChangeText={setPhone} keyboardType="phone-pad" />
                            <SheetButton label={t('Pay {fare}', { fare: money(ride.fare) })} icon="phone-portrait-outline" loading={busy} loadingLabel={t('Sending…')} disabled={phone.trim().length < 9} onPress={() => void run<Ride>('PayMobile', { phone: phone.replace(/\s+/g, '') }, onRide)} />
                        </>
                    ) : told ? (
                        <Banner tone="info" text={t('Give the rider {fare}. The ride closes when they confirm they have it.', { fare: money(ride.fare) })} />
                    ) : (
                        <SheetButton label={t("I'm paying in cash")} icon="cash-outline" loading={busy} loadingLabel={t('Sending…')} onPress={() => void run<Ride>('PayCash', {}, (r) => { setTold(true); onRide(r); })} />
                    )}
                </>
            )}
            {err ? <Banner tone="danger" text={err} /> : null}
            {method === 'CASH' ? null : <Muted>{t("The money goes to your rider's own wallet.")}</Muted>}
        </Card>
    );
}
