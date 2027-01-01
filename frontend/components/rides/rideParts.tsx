// components/rides/rideParts.tsx: pieces shared by the passenger's and the rider's ride screens.

import { C } from '@/utils/looks';
import { fileUrl, passenger, rider, type LatLng, type Place, type ReportKind, type Ride, type RideMethod, type RideStatus, type TripRow } from '@/api/ridesApi';
import { CustomTextField } from '@/components/common/CustomTextField';
import { ChoiceChips, SheetButton, useListTokens } from '@/components/common/listScreen';
import { Pressable } from '@/components/common/StablePressable';
import { Banner, Card, dateTime, Empty, initials, KV, Loading, money, Pill, Row, Sheet, type IconName, type Tone } from '@/components/ui/mobileKit';
import { getDeviceLocation } from '@/utils/deviceLocation';
import { t } from '@/utils/i18n';
import { Ionicons } from '@expo/vector-icons';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Image, Linking, Platform, Text, useWindowDimensions, View } from 'react-native';

import RideMap from './RideMap';

export const STATUS: Record<RideStatus, { label: string; tone: Tone }> = {
    SEARCHING: { label: 'Finding a rider', tone: 'info' },
    ACCEPTED: { label: 'Rider on the way', tone: 'info' },
    ARRIVED: { label: 'Rider at pickup', tone: 'warning' },
    ONGOING: { label: 'On trip', tone: 'brand' },
    ENDED: { label: 'Payment due', tone: 'warning' },
    COMPLETED: { label: 'Completed', tone: 'success' },
    CANCELLED: { label: 'Cancelled', tone: 'danger' },
    NO_RIDER: { label: 'No rider found', tone: 'neutral' },
};
export const METHOD: Record<RideMethod, string> = { WALLET: 'WaziPOS wallet', MOBILE: 'M-Pesa / Airtel', CASH: 'Cash' };
export const KINDS: { value: ReportKind; label: string }[] = [
    { value: 'SAFETY', label: 'Safety or riding' },
    { value: 'BEHAVIOUR', label: 'Behaviour' },
    { value: 'FARE', label: 'Fare' },
    { value: 'PAYMENT', label: 'Payment' },
    { value: 'LOST_ITEM', label: 'Lost item' },
    { value: 'OTHER', label: 'Something else' },
];

export const callNumber = (phone?: string | null) => {
    if (phone) void Linking.openURL(`tel:${phone.startsWith('254') ? `+${phone}` : phone}`).catch(() => undefined);
};

/** The map on top (beside, on wide screens) and what to do below it. */
export function RideLayout({ map, children }: { map: React.ReactNode; children: React.ReactNode }) {
    const { width, height } = useWindowDimensions();
    const { cardBorder } = useListTokens();
    const wide = width >= 900;
    return (
        <View style={{ flexDirection: wide ? 'row' : 'column', gap: 14 }}>
            <View style={{ flex: wide ? 1.3 : undefined, height: wide ? Math.max(420, height - 230) : Math.min(340, Math.max(220, height * 0.36)), borderRadius: 20, overflow: 'hidden', borderWidth: 1, borderColor: cardBorder }}>{map}</View>
            <View style={{ flex: wide ? 1 : undefined, gap: 12 }}>{children}</View>
        </View>
    );
}

export function Muted({ children, center }: { children: React.ReactNode; center?: boolean }) {
    const { theme } = useListTokens();
    return <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5, lineHeight: 18, textAlign: center ? 'center' : 'left' }}>{children}</Text>;
}

export function Heading({ children, size = 19 }: { children: React.ReactNode; size?: number }) {
    const { theme } = useListTokens();
    return <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: size, letterSpacing: -0.3 }}>{children}</Text>;
}

/** Two lines: from here, to there. */
export function FromTo({ from, to, onFrom, onTo }: { from: string; to: string; onFrom?: () => void; onTo?: () => void }) {
    return (
        <Card padded={false}>
            <Row first icon="ellipse" color={C.strong} title={t(from)} subtitle={t('Pickup')} onPress={onFrom} />
            <Row icon="flag" color={C.danger} title={t(to)} subtitle={t('Destination')} onPress={onTo} />
        </Card>
    );
}

export function RoundAction({ icon, label, onPress, color }: { icon: IconName; label: string; onPress: () => void; color?: string }) {
    const { theme } = useListTokens();
    const c = color ?? theme.primary;
    return (
        <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} className="items-center" style={{ gap: 5, flex: 1, minWidth: 64 }}>
            <View className="w-12 h-12 rounded-full items-center justify-center" style={{ backgroundColor: `${c}18` }}>
                <Ionicons name={icon} size={21} color={c} />
            </View>
            <Text numberOfLines={1} style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 13 }}>{label}</Text>
        </Pressable>
    );
}

export function Face({ name, photo, size = 52 }: { name: string; photo?: string | null; size?: number }) {
    const { theme } = useListTokens();
    const uri = fileUrl(photo);
    if (uri) return <Image source={{ uri }} accessibilityLabel={name} style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: `${theme.primary}14` }} />;
    return (
        <View className="items-center justify-center" style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: `${theme.primary}18` }}>
            <Text style={{ color: theme.primary, fontFamily: theme.font.bold, fontSize: size / 3 }}>{initials(name)}</Text>
        </View>
    );
}

export function Stars({ value, onChange, size = 34 }: { value: number; onChange?: (n: number) => void; size?: number }) {
    return (
        <View className="flex-row justify-center" style={{ gap: 6 }}>
            {[1, 2, 3, 4, 5].map((n) => (
                <Pressable key={n} disabled={!onChange} onPress={() => onChange?.(n)} hitSlop={4} accessibilityRole="button" accessibilityLabel={t('{n} stars', { n })}>
                    <Ionicons name={n <= value ? 'star' : 'star-outline'} size={size} color={C.quiet} />
                </Pressable>
            ))}
        </View>
    );
}

/* ---------------------------------------------------------------- choosing a place */

type Suggestion = { id: string; title: string; subtitle: string };

/** Search for a place, or tap the map. */
export function PlaceSheet({ visible, title, value, near, canSearch, onClose, onChoose }: { visible: boolean; title: string; value: Place | null; near: LatLng | null; canSearch: boolean; onClose: () => void; onChoose: (p: Place) => void }) {
    const { theme, border } = useListTokens();
    const [q, setQ] = useState('');
    const [found, setFound] = useState<Suggestion[] | null>(null);
    const [pin, setPin] = useState<LatLng | null>(null);
    const [name, setName] = useState('');
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState('');
    const session = useRef('');

    useEffect(() => {
        if (!visible) return;
        session.current = Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16)).join('');
        setQ('');
        setFound(null);
        setPin(value ? { latitude: value.latitude, longitude: value.longitude } : null);
        setName(value && !['Pinned place', 'Pickup point'].includes(value.name) ? value.name : '');
        setErr('');
    }, [visible]); // eslint-disable-line react-hooks/exhaustive-deps

    useEffect(() => {
        if (!visible || q.trim().length < 3) {
            setFound(null);
            return;
        }
        let live = true;
        const timer = setTimeout(async () => {
            const r = await passenger<{ available: boolean; places: Suggestion[] }>('PlaceSearch', { q: q.trim(), session: session.current, ...(near ?? {}) });
            if (!live) return;
            setFound(r.ok ? r.data.places : []);
            setErr(r.ok && r.data.available ? '' : t('Search is not available right now. Tap the place on the map.'));
        }, 350);
        return () => {
            live = false;
            clearTimeout(timer);
        };
    }, [q, visible]); // eslint-disable-line react-hooks/exhaustive-deps

    const choose = async (s: Suggestion) => {
        setBusy(true);
        setErr('');
        const r = await passenger<LatLng>('PlacePoint', { place: s.id, session: session.current });
        setBusy(false);
        if (r.ok) onChoose({ ...r.data, name: s.title });
        else setErr(t(r.error));
    };
    const here = async () => {
        setBusy(true);
        const r = await getDeviceLocation({ purpose: 'set the place', accuracy: 'high' });
        setBusy(false);
        if (r.ok) setPin({ latitude: r.coords.latitude, longitude: r.coords.longitude });
        else setErr(r.message);
    };

    return (
        <Sheet
            visible={visible}
            onClose={onClose}
            title={title}
            footer={<SheetButton grow label={t('Use this place')} icon="checkmark" disabled={!pin || busy} onPress={() => pin && onChoose({ ...pin, name: name.trim() || 'Pinned place' })} />}
        >
            {canSearch ? <CustomTextField placeholder={t('Search a place, building or road')} value={q} onChangeText={setQ} autoFocus={Platform.OS !== 'web'} /> : null}
            {busy ? <ActivityIndicator color={theme.primary} /> : null}
            {found?.length ? (
                <Card padded={false}>
                    {found.map((s, i) => (
                        <Row key={s.id} first={!i} icon="location-outline" title={s.title} subtitle={s.subtitle} onPress={() => void choose(s)} />
                    ))}
                </Card>
            ) : null}
            {found && !found.length && !err ? <Muted>{t('Nothing found. Tap the place on the map.')}</Muted> : null}
            {err ? <Banner tone="warning" text={err} /> : null}
            <View style={{ height: 260, borderRadius: 16, overflow: 'hidden', borderWidth: 1, borderColor: border }}>
                <RideMap pins={pin ? [{ id: 'pin', kind: 'destination', ...pin }] : []} center={pin ?? near} onPick={setPin} fitKey={visible ? 'open' : ''} />
            </View>
            <Muted>{t('Tap the map to move the pin.')}</Muted>
            <SheetButton label={t('Use where I am now')} icon="locate" variant="secondary" onPress={() => void here()} />
            <CustomTextField label={t('What is this place called?')} placeholder={t('e.g. Gate B, Kenyatta Market')} value={name} onChangeText={setName} maxLength={120} />
        </Sheet>
    );
}

/* ---------------------------------------------------------------- after the ride */

type Side = 'PASSENGER' | 'RIDER';
const door = (side: Side) => (side === 'PASSENGER' ? passenger : rider);

export function RateBox({ ride, side, who, onDone }: { ride: string; side: Side; who: string; onDone: () => void }) {
    const [stars, setStars] = useState(0);
    const [comment, setComment] = useState('');
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState('');
    const send = async () => {
        setBusy(true);
        const r = await door(side)<{ rated: boolean }>('RateRide', { ride, stars, comment });
        setBusy(false);
        if (r.ok) onDone();
        else setErr(t(r.error));
    };
    return (
        <Card>
            <Heading size={16}>{t('How was your trip with {who}?', { who })}</Heading>
            <Stars value={stars} onChange={setStars} />
            {stars ? (
                <>
                    <CustomTextField placeholder={t('Say more (optional)')} value={comment} onChangeText={setComment} multiline maxLength={500} />
                    {err ? <Banner tone="danger" text={err} /> : null}
                    <SheetButton label={t('Send rating')} icon="star" loading={busy} loadingLabel={t('Sending…')} onPress={() => void send()} />
                </>
            ) : null}
        </Card>
    );
}

export function ReportSheet({ ride, side, onClose }: { ride: string | null; side: Side; onClose: () => void }) {
    const [kind, setKind] = useState<ReportKind | null>(null);
    const [details, setDetails] = useState('');
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState('');
    const [sent, setSent] = useState(false);
    useEffect(() => {
        setKind(null);
        setDetails('');
        setErr('');
        setSent(false);
    }, [ride]);
    const send = async () => {
        setBusy(true);
        const r = await door(side)<any>('ReportProblem', { ride, kind, details });
        setBusy(false);
        if (r.ok) setSent(true);
        else setErr(t(r.error));
    };
    return (
        <Sheet
            visible={!!ride}
            onClose={onClose}
            title={t('Report a problem')}
            footer={sent ? <SheetButton grow label={t('Close')} onPress={onClose} /> : <SheetButton grow label={t('Send report')} icon="send" loading={busy} loadingLabel={t('Sending…')} disabled={!kind || details.trim().length < 5} onPress={() => void send()} />}
        >
            {sent ? (
                <Banner tone="success" text={t('Thank you. The WaziPOS team will look into it and contact you if they need more.')} />
            ) : (
                <>
                    <ChoiceChips label={t('What went wrong?')} options={KINDS.map((k) => ({ ...k, label: t(k.label) }))} value={kind} onChange={setKind} />
                    <CustomTextField label={t('What happened?')} value={details} onChangeText={setDetails} multiline maxLength={2000} />
                    {err ? <Banner tone="danger" text={err} /> : null}
                </>
            )}
        </Sheet>
    );
}

/** Calls the emergency number, and alerts WaziPOS admins. It never says that WaziPOS sends help. */
export function EmergencySheet({ ride, side, number, onClose }: { ride: string | null; side: Side; number: string; onClose: () => void }) {
    const [told, setTold] = useState<'' | 'yes' | 'no'>('');
    useEffect(() => setTold(''), [ride]);
    const call = async () => {
        callNumber(number);
        const send = (at: object) => door(side)<any>('Emergency', { ride, ...at });
        // Tell WaziPOS at once; the exact place follows when the phone has it.
        const first = await send({});
        setTold(first.ok ? 'yes' : 'no');
        const r = await getDeviceLocation({ accuracy: 'high', maxAgeMs: 30_000 });
        if (r.ok) void send({ latitude: r.coords.latitude, longitude: r.coords.longitude });
    };
    return (
        <Sheet visible={!!ride} onClose={onClose} title={t('Emergency')}>
            <Banner tone="danger" text={t('This calls {number}, the emergency number. WaziPOS admins are also told where you are, but WaziPOS does not send help.', { number })} />
            {told === 'yes' ? <Banner tone="success" text={t('WaziPOS admins have been told.')} /> : null}
            {told === 'no' ? <Banner tone="warning" text={t("We couldn't tell WaziPOS. Call {number} directly.", { number })} /> : null}
            <SheetButton label={t('Call {number} now', { number })} icon="call" variant="danger" onPress={() => void call()} />
        </Sheet>
    );
}

export function CancelSheet({ visible, side, busy, error, onClose, onCancel }: { visible: boolean; side: Side; busy: boolean; error?: string; onClose: () => void; onCancel: (reason: string) => void }) {
    const reasons = side === 'PASSENGER' ? ['Changed my plans', 'The rider is taking too long', 'The rider asked me to cancel', 'Wrong pickup or destination', 'Something else'] : ['Problem with my boda', "I can't reach the pickup", 'The passenger is not there', 'I feel unsafe', 'Something else'];
    const [reason, setReason] = useState<string | null>(null);
    useEffect(() => setReason(null), [visible]);
    return (
        <Sheet
            visible={visible}
            onClose={onClose}
            title={t('Cancel this ride?')}
            subtitle={side === 'PASSENGER' ? t('Cancelling is free until the trip starts.') : reason === 'The passenger is not there' ? t('Call them and wait 5 minutes at the pickup first. The ride then closes.') : t('We will look for another rider for this passenger.')}
            footer={<SheetButton grow label={t('Cancel the ride')} variant="danger" loading={busy} loadingLabel={t('Cancelling…')} disabled={!reason} onPress={() => reason && onCancel(reason)} />}
        >
            <ChoiceChips label={t('Why?')} options={reasons.map((r) => ({ value: r, label: t(r) }))} value={reason} onChange={setReason} />
            {error ? <Banner tone="danger" text={error} /> : null}
        </Sheet>
    );
}

export function Receipt({ ride }: { ride: Ride }) {
    const paid = ride.payment?.status === 'SUCCESS' ? ride.payment : null;
    return (
        <Card>
            <KV label={t('Ride')} value={ride.code} />
            <KV label={t('Date')} value={dateTime(ride.created)} />
            <KV label={t('From')} value={t(ride.pickup.name)} />
            <KV label={t('To')} value={t(ride.destination.name)} />
            <KV label={t('Distance')} value={`${ride.km} km${ride.is_estimate ? ` (${t('estimate')})` : ''}`} />
            {ride.plate ? <KV label={t('Boda')} value={ride.plate} /> : null}
            {ride.sacco ? <KV label={t('Sacco')} value={ride.sacco} /> : null}
            {paid ? <KV label={t('Paid by')} value={t(METHOD[paid.method])} /> : null}
            {paid && 'reference' in paid && paid.reference && paid.method !== 'CASH' ? <KV label={t('Reference')} value={paid.reference} /> : null}
            {ride.cancel_reason ? <KV label={t('Cancelled')} value={t(ride.cancel_reason)} /> : null}
            <KV label={ride.status === 'COMPLETED' && !ride.cleared ? t('Paid') : t('Fare')} value={money(ride.fare)} strong />
        </Card>
    );
}

/** Past trips, for either side. */
export function Trips({ side }: { side: Side }) {
    const [rows, setRows] = useState<TripRow[] | null>(null);
    const [page, setPage] = useState(1);
    const [more, setMore] = useState(false);
    const [err, setErr] = useState('');
    const [open, setOpen] = useState<Ride | null>(null);
    const [report, setReport] = useState<string | null>(null);

    const load = useCallback(async (n: number) => {
        const r = await door(side)<{ rides: TripRow[]; more: boolean }>('MyRides', { page: n });
        if (!r.ok) {
            setErr(t(r.error));
            setRows((x) => x ?? []);
            return;
        }
        setErr('');
        setRows((x) => (n === 1 ? r.data.rides : [...(x ?? []), ...r.data.rides]));
        setMore(r.data.more);
        setPage(n);
    }, [side]);
    useEffect(() => void load(1), [load]);

    const show = async (id: string) => {
        const r = await door(side)<Ride>('GetRide', { ride: id });
        if (r.ok) setOpen(r.data);
        else setErr(t(r.error));
    };
    const canRate = open && ['ENDED', 'COMPLETED'].includes(open.status) && !open.my_rating && open.ended_at && Date.now() - new Date(open.ended_at).getTime() < 7 * 86400_000;

    if (!rows) return <Loading />;
    return (
        <View style={{ gap: 12 }}>
            {err ? <Banner tone="danger" text={err} action={{ label: t('Try again'), onPress: () => void load(1) }} /> : null}
            {rows.length ? (
                <Card padded={false}>
                    {rows.map((r, i) => (
                        <Row
                            key={r.id}
                            first={!i}
                            icon="bicycle"
                            title={t(r.destination)}
                            subtitle={`${dateTime(r.created)} · ${t('from {place}', { place: t(r.pickup) })}`}
                            onPress={() => void show(r.id)}
                            right={
                                <View style={{ alignItems: 'flex-end', gap: 4 }}>
                                    <Heading size={13.5}>{money(r.fare)}</Heading>
                                    <Pill label={t(STATUS[r.status].label)} tone={STATUS[r.status].tone} />
                                </View>
                            }
                        />
                    ))}
                </Card>
            ) : !err ? (
                <Empty icon="bicycle-outline" title={t('No trips yet')} text={side === 'PASSENGER' ? t('Your boda rides and receipts will be here.') : t('Rides you give will be here.')} />
            ) : null}
            {more ? <SheetButton label={t('Show more')} variant="secondary" onPress={() => void load(page + 1)} /> : null}
            <Sheet visible={!!open && !report} onClose={() => setOpen(null)} title={t('Your trip')}>
                {open ? (
                    <>
                        <Receipt ride={open} />
                        {canRate ? (
                            <RateBox
                                ride={open.id}
                                side={side}
                                who={(side === 'PASSENGER' ? open.rider?.name : open.passenger?.name) ?? ''}
                                onDone={() => {
                                    setOpen(null);
                                    void load(1);
                                }}
                            />
                        ) : null}
                        <SheetButton label={t('Report a problem')} icon="flag-outline" variant="secondary" onPress={() => setReport(open.id)} />
                    </>
                ) : null}
            </Sheet>
            <ReportSheet
                ride={report}
                side={side}
                onClose={() => {
                    setReport(null);
                    setOpen(null);
                }}
            />
        </View>
    );
}
