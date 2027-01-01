// components/rides/RideDesk.tsx: Transport, Boda ride desk. A boda rider's own screen.
//
//   papers    licence, insurance and photo; a WaziPOS admin approves them
//   online    on / off, for rides, deliveries or both; the phone shares its place only while online
//   offer     one ride at a time, with a countdown
//   ride      go to the pickup, "I'm here", the passenger's code, the trip, "End trip", cash received
//   tokens    when an admin has switched them on: a few for each ride accepted, bought here
// Fares go to the rider's own wallet; cashing out is the wallet screen (My Wallet, OTP).

import { C } from '@/utils/looks';
import { passenger as askPassenger, rider, type Earnings, type HailConfig, type Place, type Ride, type RiderHome, type RideOffer, type Work } from '@/api/ridesApi';
import { CustomTextField } from '@/components/common/CustomTextField';
import { BuyJobTokens, TokenExpiryLine, TokenHistory } from '@/components/jobTokens/JobTokens';
import { useAlert } from '@/components/common/AlertProvider';
import { ChoiceChips, SheetButton, useListTokens } from '@/components/common/listScreen';
import { Banner, Card, day, Empty, Hero, KV, Loading, money, Pill, Screen, Section, Sheet, Stat, StatGrid, Tabs, type Tone } from '@/components/ui/mobileKit';
import { useRidesLink } from '@/hooks/useRidesLink';
import { getDeviceLocation } from '@/utils/deviceLocation';
import { t } from '@/utils/i18n';
import { startTracking, stopTracking, TRACKS_IN_BACKGROUND } from '@/utils/rideTracking';
import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useFocusEffect, useRouter } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Linking, Text, Vibration, View } from 'react-native';

import RideMap from './RideMap';
import { decodeRoute, type Pin } from './rideMapShared';
import { callNumber, CancelSheet, EmergencySheet, Face, FromTo, Heading, METHOD, Muted, RateBox, ReportSheet, RideLayout, RoundAction, STATUS, Trips } from './rideParts';
import RiderPapers from './RiderPapers';

const TOLD_KEY = 'wazipos.rides.locationExplained';
const WORK: { value: Work; label: string }[] = [
    { value: 'BOTH', label: 'Rides and deliveries' },
    { value: 'RIDES', label: 'Rides only' },
    { value: 'DELIVERIES', label: 'Deliveries only' },
];
const PROFILE_TONE: Record<string, Tone> = { DRAFT: 'neutral', PENDING: 'info', APPROVED: 'success', REJECTED: 'warning', SUSPENDED: 'danger' };

const navigateTo = (p: Place) => void Linking.openURL(`https://www.google.com/maps/dir/?api=1&destination=${p.latitude},${p.longitude}&travelmode=two-wheeler`).catch(() => undefined);

export default function RideDesk() {
    const router = useRouter();
    const [tab, setTab] = useState<'desk' | 'earnings' | 'trips'>('desk');
    const [home, setHome] = useState<RiderHome | null>(null);
    const [err, setErr] = useState('');
    const [number, setNumber] = useState('999');

    const load = useCallback(async () => {
        const r = await rider('Home');
        if (r.ok) {
            setHome(r.data);
            setErr('');
        } else setErr(t(r.error));
    }, []);
    useEffect(() => {
        void askPassenger<HailConfig>('Config').then((r) => r.ok && setNumber(r.data.emergency_number));
    }, []);

    const online = !!home?.profile?.online;
    const busy = !!home?.ride;
    const every = busy || home?.unpaid.length ? 8000 : online ? 12_000 : 30_000; // offline too: papers get approved
    useFocusEffect(
        useCallback(() => {
            void load();
            const timer = setInterval(() => void load(), every);
            return () => clearInterval(timer);
        }, [load, every]),
    );
    useRidesLink((e) => {
        if (['changed', 'offer', 'offer_gone'].includes(e.event)) void load();
        else if (e.event === 'passenger' && e.latitude !== undefined && e.longitude !== undefined) {
            const position = { latitude: e.latitude, longitude: e.longitude };
            setHome((h) => (h?.ride?.passenger ? { ...h, ride: { ...h.ride, passenger: { ...h.ride.passenger, position } } } : h));
        }
    }, !!home?.is_rider);

    // Share the position while online (more often on a ride); stop as soon as the server says offline.
    const known = home !== null;
    const [sharing, setSharing] = useState(true);
    useEffect(() => {
        if (!known) return;
        if (online || busy) void startTracking(busy ? 'RIDING' : 'WAITING').then(setSharing);
        else void stopTracking();
    }, [known, online, busy]);

    const offerId = home?.offer?.id;
    useEffect(() => {
        if (offerId) Vibration.vibrate([0, 400, 200, 400, 200, 400]);
    }, [offerId]);

    const content = () => {
        if (!home) return err ? <Banner tone="danger" text={err} action={{ label: t('Try again'), onPress: () => void load() }} /> : <Loading />;
        if (!home.is_rider) return <Empty icon="bicycle-outline" title={t('For bodaboda riders')} text={t('Ask your bodaboda sacco to add you and your boda on WaziPOS. Then you can take rides here.')} />;
        if (tab === 'earnings') return <EarningsView />;
        if (tab === 'trips') return <Trips side="RIDER" />;
        return (
            <>
                {err ? <Banner tone="warning" text={err} /> : null}
                {(online || busy) && !sharing ? <Banner tone="danger" text={t('Your phone is not sharing its location, so you will not be offered rides. Allow location for WaziPOS in your phone settings.')} /> : null}
                {home.offer && !home.ride ? <Offer key={home.offer.id} offer={home.offer} onHome={setHome} onGone={() => void load()} /> : null}
                {home.ride ? <OnRide ride={home.ride} number={number} onHome={setHome} /> : <Desk home={home} onHome={setHome} />}
            </>
        );
    };

    return (
        <Screen title={t('Boda ride desk')} subtitle={home?.plate ? [home.plate, home.sacco].filter(Boolean).join(' · ') : undefined} onBack={router.canGoBack() ? () => router.back() : undefined} maxWidth={1180}>
            {home?.is_rider ? <Tabs value={tab} onChange={setTab} options={[{ value: 'desk', label: t('Desk'), icon: 'bicycle' }, { value: 'earnings', label: t('Earnings'), icon: 'cash-outline' }, { value: 'trips', label: t('Trips'), icon: 'receipt-outline' }]} /> : null}
            {content()}
        </Screen>
    );
}

/* ---------------------------------------------------------------- not on a ride */

function Desk({ home, onHome }: { home: RiderHome; onHome: (h: RiderHome) => void }) {
    const router = useRouter();
    const [work, setWork] = useState<Work>(home.profile?.work ?? 'BOTH');
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState('');
    const [explain, setExplain] = useState(false);
    const [papers, setPapers] = useState(false);
    const [tokens, setTokens] = useState<'' | 'buy' | 'history'>('');
    const tk = home.tokens;
    const p = home.profile;
    const ready = p?.status === 'APPROVED' && !home.missing.length;
    const needsPapers = home.missing.some((m) => ['LICENCE', 'INSURANCE', 'PHOTO'].includes(m.code));

    const goOnline = async (chosen: Work) => {
        setExplain(false);
        setErr('');
        setBusy(true);
        const at = await getDeviceLocation({ purpose: 'offer you rides near you', accuracy: 'high' });
        if (!at.ok) {
            setBusy(false);
            return setErr(at.message);
        }
        const r = await rider('GoOnline', { latitude: at.coords.latitude, longitude: at.coords.longitude, work: chosen });
        setBusy(false);
        if (r.ok) return onHome(r.data);
        setErr(t(r.error));
        if (r.code === 'TOKENS') setTokens('buy');
    };
    const start = async () => {
        if (await AsyncStorage.getItem(TOLD_KEY).catch(() => null)) return goOnline(work);
        setExplain(true);
    };
    const stop = async () => {
        setBusy(true);
        const r = await rider('GoOffline');
        setBusy(false);
        if (r.ok) onHome(r.data);
        else setErr(t(r.error));
    };

    return (
        <>
            {p?.online ? (
                <Hero eyebrow={t('You are online')} title={t(WORK.find((w) => w.value === p.work)?.label ?? '')} subtitle={home.open ? t('We will tell you when someone near you needs a boda.') : t("Boda rides aren't open yet. Deliveries still reach you.")} />
            ) : (
                <Hero eyebrow={t('You are offline')} title={ready ? t('Ready when you are') : t('Not ready yet')} subtitle={t('Nobody sees where you are while you are offline.')} colors={[C.quietFill, C.ink]} />
            )}
            {err ? <Banner tone="danger" text={err} /> : null}
            {p && p.status !== 'APPROVED' ? <Banner tone={PROFILE_TONE[p.status] ?? 'info'} text={p.status === 'PENDING' ? t('WaziPOS is checking your papers. We will tell you when you can start.') : p.status_reason || t(p.status_label)} /> : null}
            {home.missing.length ? (
                <Section title={t('Before you can take rides')}>
                    <Card>
                        {home.missing.map((m) => (
                            <View key={m.code} className="flex-row items-center" style={{ gap: 10 }}>
                                <Ionicons name="alert-circle-outline" size={20} color={C.quiet} />
                                <View style={{ flex: 1 }}>
                                    <Muted>{t(m.text)}</Muted>
                                </View>
                            </View>
                        ))}
                    </Card>
                    {home.missing.some((m) => m.code === 'WALLET') ? <SheetButton label={t('Open my wallet')} variant="secondary" icon="wallet-outline" onPress={() => router.push('/myWallet' as any)} /> : null}
                    {needsPapers ? <SheetButton label={t('Add my papers')} icon="document-text-outline" onPress={() => setPapers(true)} /> : null}
                </Section>
            ) : null}
            {ready || p?.online ? (
                <Card>
                    <ChoiceChips label={t('I want')} options={WORK.map((w) => ({ ...w, label: t(w.label) }))} value={work} onChange={(w) => { setWork(w); if (p?.online) void goOnline(w); }} />
                    {p?.online ? <SheetButton label={t('Go offline')} variant="secondary" icon="moon-outline" loading={busy} onPress={() => void stop()} /> : <SheetButton label={t('Go online')} icon="power" loading={busy} loadingLabel={t('Finding where you are…')} onPress={() => void start()} />}
                </Card>
            ) : null}
            {tk && (ready || p?.online) ? (
                <Section title={t('My tokens')} hint={t('Each ride you accept takes {n} tokens. The whole fare is yours.', { n: tk.per_ride })} action={{ label: t('History'), onPress: () => setTokens('history') }}>
                    <Card>
                        <KV label={t('Balance')} value={t('{n} tokens', { n: tk.balance })} strong />
                        {tk.free ? <Banner tone="success" icon="gift-outline" text={t('Go online for rides to get your {n} free tokens. They last {days} days.', { n: tk.free, days: tk.expiry?.days ?? 30 })} /> : tk.enough ? <Muted>{t('Enough for {n} rides.', { n: tk.rides_left })}</Muted> : <Banner tone="warning" text={t('Buy tokens to get rides.')} />}
                        <TokenExpiryLine expiry={tk.expiry} />
                        <SheetButton label={t('Buy tokens')} variant={tk.enough || tk.free ? 'secondary' : 'primary'} icon="flash-outline" onPress={() => setTokens('buy')} />
                    </Card>
                </Section>
            ) : null}
            {home.today ? (
                <StatGrid>
                    <Stat label={t('Earned today')} value={money(home.today.total)} icon="cash-outline" tone="success" />
                    <Stat label={t('Trips today')} value={String(home.today.trips)} icon="bicycle-outline" />
                    <Stat label={t('Rating')} value={p?.rating ? `★ ${p.rating}` : '–'} hint={p?.rating_count ? t('{n} ratings', { n: p.rating_count }) : undefined} icon="star-outline" tone="warning" />
                </StatGrid>
            ) : null}
            {home.unpaid.map((r) => (
                <Unpaid key={r.id} ride={r} onHome={onHome} />
            ))}
            {p && !needsPapers ? <SheetButton label={t('My papers')} variant="ghost" icon="document-text-outline" onPress={() => setPapers(true)} /> : null}
            <BuyJobTokens
                visible={tokens === 'buy'}
                need={Math.max(100, tk?.per_ride ?? 0)}
                onClose={() => setTokens('')}
                onBought={() => {
                    setErr('');
                    void rider('Home').then((r) => r.ok && onHome(r.data));
                }}
            />
            <TokenHistory visible={tokens === 'history'} onClose={() => setTokens('')} />
            <RiderPapers visible={papers} profile={p} onClose={() => setPapers(false)} onSaved={(h) => { onHome(h); setPapers(false); }} />
            <Sheet
                visible={explain}
                onClose={() => setExplain(false)}
                title={t('Your location while you are online')}
                footer={
                    <SheetButton
                        grow
                        label={t('Continue')}
                        icon="locate"
                        onPress={() => {
                            void AsyncStorage.setItem(TOLD_KEY, '1').catch(() => undefined);
                            void goOnline(work);
                        }}
                    />
                }
            >
                <Banner
                    tone="info"
                    icon="location-outline"
                    text={
                        TRACKS_IN_BACKGROUND
                            ? t('WaziPOS collects your location while you are online, also when the app is closed from view or not in use, to offer you rides near you and to show your passenger where you are.')
                            : t('WaziPOS collects your location while you are online and this page is open, to offer you rides near you and to show your passenger where you are.')
                    }
                />
                <Muted>
                    {TRACKS_IN_BACKGROUND ? `${t('A notification stays on while it is shared.')} ` : ''}
                    {t('It stops when you go offline. Your passenger sees you only during their ride.')}
                </Muted>
            </Sheet>
        </>
    );
}

function Unpaid({ ride, onHome }: { ride: Ride; onHome: (h: RiderHome) => void }) {
    const ask = useAlert();
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState('');
    const [rated, setRated] = useState(false);
    const [report, setReport] = useState(false);
    const received = async () => {
        setBusy(true);
        const r = await rider('CashReceived', { ride: ride.id });
        setBusy(false);
        if (r.ok) onHome(r.data);
        else setErr(t(r.error));
    };
    const paying = ride.payment?.status === 'PENDING' && ride.payment.method !== 'CASH';
    return (
        <Section title={t('Waiting for payment')}>
            <Card>
                <KV label={ride.passenger?.name ?? t('Passenger')} value={money(ride.fare)} strong />
                <Muted>{paying ? t('The passenger is paying now. It will show here when it reaches your wallet.') : t('The passenger can pay in the app, or give you cash.')}</Muted>
                {err ? <Banner tone="danger" text={err} /> : null}
                <SheetButton
                    label={t('Cash received')}
                    icon="cash-outline"
                    loading={busy}
                    onPress={() => ask(t('Cash received?'), t('Confirm only when you have {fare} in your hand.', { fare: money(ride.fare) }), [{ text: t('Not yet'), style: 'cancel' }, { text: t('Yes, I have it'), onPress: () => void received() }])}
                />
                <SheetButton label={t('Report a problem')} variant="ghost" icon="flag-outline" onPress={() => setReport(true)} />
            </Card>
            {!ride.my_rating && !rated ? <RateBox ride={ride.id} side="RIDER" who={ride.passenger?.name ?? ''} onDone={() => setRated(true)} /> : null}
            <ReportSheet ride={report ? ride.id : null} side="RIDER" onClose={() => setReport(false)} />
        </Section>
    );
}

/* ---------------------------------------------------------------- a ride offered */

function Offer({ offer, onHome, onGone }: { offer: RideOffer; onHome: (h: RiderHome) => void; onGone: () => void }) {
    const { theme } = useListTokens();
    const [left, setLeft] = useState(offer.seconds_left);
    const [busy, setBusy] = useState('');
    const [err, setErr] = useState('');
    useEffect(() => {
        const end = Date.now() + offer.seconds_left * 1000;
        const timer = setInterval(() => {
            const s = Math.max(0, Math.round((end - Date.now()) / 1000));
            setLeft(s);
            if (!s) {
                clearInterval(timer);
                onGone();
            }
        }, 500);
        return () => clearInterval(timer);
    }, []); // eslint-disable-line react-hooks/exhaustive-deps
    const answer = async (accept: boolean) => {
        setBusy(accept ? 'yes' : 'no');
        const r = await rider('AnswerOffer', { offer: offer.id, accept });
        setBusy('');
        if (r.ok) return onHome(r.data);
        setErr(t(r.error));
        if (r.code === 'GONE') onGone();
    };
    return (
        <Card style={{ borderColor: theme.primary, borderWidth: 2 }}>
            <View className="flex-row items-center justify-between">
                <Heading>{t('New ride')}</Heading>
                <Pill label={t('{n} s', { n: left })} tone={left > 7 ? 'info' : 'danger'} icon="time-outline" />
            </View>
            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 32 }}>{money(offer.fare)}</Text>
            <Muted>{[t('{km} km away', { km: offer.km_away }), t('{km} km, about {m} min', { km: offer.km, m: offer.minutes }), t(METHOD[offer.method]), offer.passenger_rating ? `★ ${offer.passenger_rating}` : ''].filter(Boolean).join(' · ')}</Muted>
            <FromTo from={offer.pickup.name} to={offer.destination.name} />
            {err ? <Banner tone="danger" text={err} /> : null}
            <View className="flex-row" style={{ gap: 10 }}>
                <SheetButton grow label={t('Decline')} variant="secondary" loading={busy === 'no'} disabled={!!busy || !left} onPress={() => void answer(false)} />
                <SheetButton grow label={t('Accept')} icon="checkmark" loading={busy === 'yes'} disabled={!!busy || !left} onPress={() => void answer(true)} />
            </View>
        </Card>
    );
}

/* ---------------------------------------------------------------- on a ride */

function OnRide({ ride, number, onHome }: { ride: Ride; number: string; onHome: (h: RiderHome) => void }) {
    const ask = useAlert();
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState('');
    const [code, setCode] = useState('');
    const [sheet, setSheet] = useState<'' | 'cancel' | 'emergency' | 'report'>('');
    const s = ride.status;
    const target = s === 'ONGOING' ? ride.destination : ride.pickup;
    const who = ride.passenger?.name ?? '';

    const act = async (action: string, data: Record<string, any> = {}): Promise<void> => {
        setBusy(true);
        setErr('');
        const r = await rider(action, { ride: ride.id, ...data });
        setBusy(false);
        if (r.ok) {
            setSheet('');
            onHome(r.data);
        } else if (r.code === 'FAR') ask(t('Are you there?'), t(r.error), [{ text: t('Not yet'), style: 'cancel' }, { text: t("Yes, I'm there"), onPress: () => void act(action, { ...data, confirm: true }) }]);
        else setErr(t(r.error));
    };

    const line = useMemo(() => (ride.route ? decodeRoute(ride.route) : [ride.pickup, ride.destination]), [ride.route, ride.pickup.latitude, ride.destination.latitude]); // eslint-disable-line react-hooks/exhaustive-deps
    const pins: Pin[] = [
        { id: 'a', kind: 'pickup', ...ride.pickup, title: ride.pickup.name },
        { id: 'z', kind: 'destination', ...ride.destination, title: ride.destination.name },
        ...(ride.position ? [{ id: 'r', kind: 'boda' as const, latitude: ride.position.latitude, longitude: ride.position.longitude, title: t('You') }] : []),
        ...(ride.passenger?.position ? [{ id: 'p', kind: 'person' as const, ...ride.passenger.position, title: who }] : []),
    ];
    return (
        <RideLayout map={<RideMap pins={pins} paths={[{ points: line, dashed: !ride.route }]} fitKey={`${s}|${ride.destination.latitude}|${!!ride.position}`} />}>
            <View className="flex-row items-center justify-between" style={{ gap: 10 }}>
                <View style={{ flex: 1 }}>
                    <Heading>{s === 'ACCEPTED' ? t('Go to {who}', { who }) : s === 'ARRIVED' ? t('Ask {who} for the code', { who }) : t('Take {who} to {place}', { who, place: ride.destination.name })}</Heading>
                </View>
                <Pill label={t(STATUS[s].label)} tone={STATUS[s].tone} />
            </View>
            {ride.minutes_left !== undefined && s !== 'ARRIVED' ? <Muted>{t('{km} km, about {m} min', { km: ride.km_left ?? 0, m: ride.minutes_left })}</Muted> : null}
            <Card>
                <View className="flex-row items-center" style={{ gap: 12 }}>
                    <Face name={who} size={44} />
                    <View style={{ flex: 1, gap: 2 }}>
                        <Heading size={15.5}>{who}</Heading>
                        <Muted>{[ride.passenger?.rating ? `★ ${ride.passenger.rating}` : '', `${money(ride.fare)}`, t(METHOD[ride.method])].filter(Boolean).join(' · ')}</Muted>
                    </View>
                </View>
                <View className="flex-row" style={{ gap: 6 }}>
                    <RoundAction icon="navigate" label={t('Directions')} onPress={() => navigateTo(target)} />
                    <RoundAction icon="call" label={t('Call')} onPress={() => callNumber(ride.passenger?.phone)} />
                    <RoundAction icon="flag" label={t('Problem')} onPress={() => setSheet('report')} />
                    <RoundAction icon="warning" label={t('Emergency')} color={C.danger} onPress={() => setSheet('emergency')} />
                </View>
            </Card>
            <FromTo from={ride.pickup.name} to={ride.destination.name} />
            {s === 'ACCEPTED' ? <SheetButton label={t("I'm at the pickup")} icon="location" loading={busy} onPress={() => void act('Arrived')} /> : null}
            {s === 'ARRIVED' ? (
                <Card>
                    <CustomTextField label={t("Passenger's 4-digit code")} value={code} onChangeText={(v: string) => setCode(v.replace(/\D/g, '').slice(0, 4))} keyboardType="number-pad" maxLength={4} />
                    <SheetButton label={t('Start trip')} icon="play" loading={busy} disabled={code.length !== 4} onPress={() => void act('StartRide', { code })} />
                </Card>
            ) : null}
            {s === 'ONGOING' ? <SheetButton label={t('End trip')} icon="flag" loading={busy} onPress={() => void act('EndRide')} /> : null}
            {err ? <Banner tone="danger" text={err} /> : null}
            {s !== 'ONGOING' ? <SheetButton label={t('Cancel ride')} variant="ghost" icon="close" onPress={() => setSheet('cancel')} /> : null}
            <CancelSheet visible={sheet === 'cancel'} side="RIDER" busy={busy} error={err} onClose={() => setSheet('')} onCancel={(reason) => void act('CancelRide', { reason })} />
            <EmergencySheet ride={sheet === 'emergency' ? ride.id : null} side="RIDER" number={number} onClose={() => setSheet('')} />
            <ReportSheet ride={sheet === 'report' ? ride.id : null} side="RIDER" onClose={() => setSheet('')} />
        </RideLayout>
    );
}

/* ---------------------------------------------------------------- earnings */

function EarningsView() {
    const router = useRouter();
    const { theme } = useListTokens();
    const [week, setWeek] = useState(0);
    const [e, setE] = useState<Earnings | null>(null);
    const [err, setErr] = useState('');
    useEffect(() => {
        let live = true;
        void rider<Earnings>('Earnings', { week }).then((r) => {
            if (!live) return;
            if (r.ok) setE(r.data);
            setErr(r.ok ? '' : t(r.error));
        });
        return () => {
            live = false;
        };
    }, [week]);
    if (err) return <Banner tone="danger" text={err} />;
    if (!e) return <Loading />;
    const most = Math.max(1, ...e.days.map((d) => Number(d.total)));
    return (
        <>
            <View className="flex-row items-center justify-between" style={{ gap: 8 }}>
                <SheetButton label={t('Earlier')} variant="ghost" icon="chevron-back" disabled={week >= 52} onPress={() => setWeek(week + 1)} />
                <Heading size={14}>{week ? `${day(e.from)} – ${day(e.to)}` : t('This week')}</Heading>
                <SheetButton label={t('Later')} variant="ghost" icon="chevron-forward" disabled={!week} onPress={() => setWeek(week - 1)} />
            </View>
            <Hero eyebrow={t('Trips: {n}', { n: e.trips })} title={money(e.total)} subtitle={t('{wallet} to your wallet, {cash} in cash', { wallet: money(e.to_wallet), cash: money(e.cash) })} />
            <Card>
                {e.days.map((d) => (
                    <View key={d.date} className="flex-row items-center" style={{ gap: 10 }} accessible accessibilityLabel={`${day(d.date)}: ${money(d.total)}, ${t('Trips: {n}', { n: d.trips })}`}>
                        <Text style={{ width: 86, color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>{day(d.date)}</Text>
                        <View style={{ flex: 1, height: 10 }}>
                            <View style={{ width: `${(Number(d.total) / most) * 100}%`, height: 10, borderRadius: 4, backgroundColor: theme.primary }} />
                        </View>
                        <Text style={{ width: 96, textAlign: 'right', color: theme.text, fontFamily: theme.font.semibold, fontSize: 13.5 }}>{money(d.total)}</Text>
                    </View>
                ))}
            </Card>
            <StatGrid>
                <Stat label={t('Rides accepted (30 days)')} value={e.acceptance === null ? '–' : `${e.acceptance}%`} icon="checkmark-circle-outline" />
                <Stat label={t('Rating')} value={e.rating ? `★ ${e.rating}` : '–'} icon="star-outline" tone="warning" />
            </StatGrid>
            <SheetButton label={t('Open my wallet to cash out')} icon="wallet-outline" onPress={() => router.push('/myWallet' as any)} />
        </>
    );
}
