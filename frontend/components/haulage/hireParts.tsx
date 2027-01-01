// components/haulage/hireParts.tsx: pieces shared by the customer's and the owner's side of a hired pickup or lorry.

import { C } from '@/utils/looks';
import { hire, work, type Answer, type HaulJob, type HaulKind, type HaulMethod, type HaulRow, type HaulSize, type HaulStatus } from '@/api/haulageApi';
import { CustomTextField } from '@/components/common/CustomTextField';
import { ChoiceChips, SheetButton, useListTokens } from '@/components/common/listScreen';
import { webPointer } from '@/components/common/listScreen/tokens';
import { Pressable } from '@/components/common/StablePressable';
import { Heading, Muted, Stars } from '@/components/rides/rideParts';
import type { Pin } from '@/components/rides/rideMapShared';
import { Banner, Card, day, KV, money, Pill, Row, Sheet, type Tone } from '@/components/ui/mobileKit';
import { t, tr } from '@/utils/i18n';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { useFocusEffect } from 'expo-router';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Image, Linking, ScrollView, Text, View } from 'react-native';

export const KIND: Record<HaulKind, { label: string; icon: keyof typeof MaterialCommunityIcons.glyphMap; say: string }> = {
    MOVE: { label: 'Moving house or office', icon: 'sofa-outline', say: 'e.g. 2-bedroom house: 3 beds, fridge, sofa set, 10 boxes' },
    GOODS: { label: 'Goods or furniture', icon: 'package-variant-closed', say: 'e.g. 40 bags of maize flour, about 1 tonne' },
    SAND: { label: 'Sand', icon: 'dump-truck', say: 'e.g. River sand for plastering, 7 tonnes' },
    STONES: { label: 'Stones, ballast or bricks', icon: 'wall', say: 'e.g. 600 building stones, 9 by 9' },
    OTHER: { label: 'Something else', icon: 'dots-horizontal', say: 'Say what it is, how much and how heavy' },
};
export const STATUS: Record<HaulStatus, { label: string; tone: Tone }> = {
    OPEN: { label: 'Waiting for quotes', tone: 'info' },
    CONFIRMED: { label: 'Confirmed', tone: 'success' },
    ON_WAY: { label: 'On the way', tone: 'info' },
    ARRIVED: { label: 'Arrived', tone: 'warning' },
    LOADED: { label: 'Loaded, on the road', tone: 'brand' },
    DELIVERED: { label: 'Payment due', tone: 'warning' },
    COMPLETED: { label: 'Completed', tone: 'success' },
    CANCELLED: { label: 'Cancelled', tone: 'danger' },
    EXPIRED: { label: 'Closed', tone: 'neutral' },
};
export const PAY_WITH: Record<HaulMethod, string> = { WALLET: 'WaziPOS wallet', MOBILE: 'M-Pesa / Airtel', CASH: 'Cash' };
export const SIZE: Record<HaulSize, string> = { SMALL: 'Pickup or small van', LIGHT: 'Small lorry', MEDIUM: 'Medium lorry', HEAVY: 'Big lorry' };
const PROBLEMS = [
    { value: 'DAMAGE', label: 'Damaged or missing goods' },
    { value: 'PRICE', label: 'The price' },
    { value: 'PAYMENT', label: 'Payment' },
    { value: 'NO_SHOW', label: 'Did not show up' },
    { value: 'BEHAVIOUR', label: 'Behaviour' },
    { value: 'OTHER', label: 'Something else' },
];
export const NOT_THERE = 'The customer is not there'; // backend trip.NOT_THERE

export type HaulSide = 'customer' | 'work';
export const doorOf = (side: HaulSide) => (side === 'customer' ? hire : work) as <T>(action: string, data?: Record<string, any>) => Promise<Answer<T>>;
/** Now, or the day. Once it is over, "now" is the day it was asked. */
export const whenLabel = (r: { date: string | null; status: HaulStatus; created: string }) => (r.date ? day(r.date) : ['COMPLETED', 'CANCELLED', 'EXPIRED'].includes(r.status) ? day(r.created) : t('Now'));
const urgent = (r: { date: string | null; status: HaulStatus }) => !r.date && !['COMPLETED', 'CANCELLED', 'EXPIRED'].includes(r.status);

/** Run `tick` at once, whenever the page is opened again, and every `every` ms while it stays open. */
export function usePoll(tick: () => void | Promise<void>, every: number | null) {
    const latest = useRef(tick);
    latest.current = tick;
    useFocusEffect(
        useCallback(() => {
            void latest.current();
            if (!every) return;
            const timer = setInterval(() => void latest.current(), every);
            return () => clearInterval(timer);
        }, [every]),
    );
}

export function KindTiles({ value, onChange }: { value: HaulKind | null; onChange: (k: HaulKind) => void }) {
    const { theme, border } = useListTokens();
    return (
        <View accessibilityRole="radiogroup" style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
            {(Object.keys(KIND) as HaulKind[]).map((k) => {
                const on = k === value;
                return (
                    <Pressable
                        key={k}
                        onPress={() => onChange(k)}
                        accessibilityRole="radio"
                        accessibilityState={{ selected: on }}
                        style={{ flexGrow: 1, flexBasis: 136, minHeight: 88, padding: 12, gap: 6, borderRadius: 18, borderWidth: 1.5, borderColor: on ? theme.primary : border, backgroundColor: on ? `${theme.primary}12` : 'transparent', ...webPointer }}
                    >
                        <MaterialCommunityIcons name={KIND[k].icon} size={28} color={on ? theme.primary : theme.textDark} />
                        <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14.5 }}>{tr(KIND[k].label)}</Text>
                    </Pressable>
                );
            })}
        </View>
    );
}

export function Stepper({ label, hint, value, least = 0, most, onChange }: { label: string; hint?: string; value: number; least?: number; most: number; onChange: (n: number) => void }) {
    const { theme } = useListTokens();
    const key = (icon: 'add' | 'remove', to: number, name: string) => (
        <Pressable
            onPress={() => onChange(to)}
            disabled={to < least || to > most}
            accessibilityRole="button"
            accessibilityLabel={`${name}: ${label}`}
            style={{ width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: `${theme.primary}14`, opacity: to < least || to > most ? 0.4 : 1, ...webPointer }}
        >
            <Ionicons name={icon} size={20} color={theme.primary} />
        </Pressable>
    );
    return (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <View style={{ flex: 1, gap: 1 }}>
                <Text style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 14 }}>{label}</Text>
                {hint ? <Muted>{hint}</Muted> : null}
            </View>
            {key('remove', value - 1, t('Less'))}
            <Text style={{ minWidth: 26, textAlign: 'center', color: theme.text, fontFamily: theme.font.bold, fontSize: 17 }}>{value}</Text>
            {key('add', value + 1, t('More'))}
        </View>
    );
}

export function JobRow({ r, first, note, onPress }: { r: HaulRow; first: boolean; note?: string; onPress: () => void }) {
    const { theme } = useListTokens();
    return (
        <Pressable onPress={onPress} accessibilityRole="button" style={webPointer}>
            <View style={{ padding: 14, gap: 6, borderTopWidth: first ? 0 : 1, borderColor: `${theme.textDark}22` }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                    <MaterialCommunityIcons name={KIND[r.kind].icon} size={22} color={theme.primary} />
                    <Text numberOfLines={1} style={{ flex: 1, color: theme.text, fontFamily: theme.font.bold, fontSize: 14.5 }}>{tr(KIND[r.kind].label)}</Text>
                    {r.price ? <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14.5 }}>{money(r.price)}</Text> : null}
                </View>
                <Text numberOfLines={2} style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5, lineHeight: 18 }}>{[r.origin, r.destination].filter(Boolean).join('  →  ')}</Text>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                    <Pill label={STATUS[r.status].label} tone={STATUS[r.status].tone} />
                    <Pill label={whenLabel(r)} tone={urgent(r) ? 'warning' : 'neutral'} icon="time-outline" />
                    {note ? <Text style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 13 }}>{note}</Text> : null}
                </View>
            </View>
        </Pressable>
    );
}

/** What is carried, from where to where, and the photos. */
export function LoadCard({ r }: { r: HaulJob }) {
    const { theme } = useListTokens();
    return (
        <Card>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <MaterialCommunityIcons name={KIND[r.kind].icon} size={24} color={theme.primary} />
                <Text style={{ flex: 1, color: theme.text, fontFamily: theme.font.bold, fontSize: 15.5 }}>{tr(KIND[r.kind].label)}</Text>
                <Pill label={whenLabel(r)} tone={urgent(r) ? 'warning' : 'neutral'} icon="time-outline" />
            </View>
            <Text style={{ color: theme.text, fontFamily: theme.font.medium, fontSize: 14, lineHeight: 21 }}>{r.what}</Text>
            {r.photos.length ? <Photos urls={r.photos} /> : null}
            <Way icon="ellipse" color={C.strong} text={r.origin?.name ?? t('The owner chooses where to load')} />
            <Way icon="flag" color={C.danger} text={r.destination.name} />
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                <Pill label={SIZE[r.size]} tone="info" />
                {r.km ? <Pill label={t('{km} km', { km: r.km })} /> : null}
                <Pill label={r.trips === 1 ? t('1 trip') : t('{n} trips', { n: r.trips })} />
                {r.helpers ? <Pill label={t('Helpers: {n}', { n: r.helpers })} /> : null}
                {r.floors ? <Pill label={t('Floors without a lift: {n}', { n: r.floors })} /> : null}
            </View>
        </Card>
    );
}
function Way({ icon, color, text }: { icon: 'ellipse' | 'flag'; color: string; text: string }) {
    const { theme } = useListTokens();
    return (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <Ionicons name={icon} size={13} color={color} />
            <Text style={{ flex: 1, color: theme.text, fontFamily: theme.font.semibold, fontSize: 14.5 }}>{text}</Text>
        </View>
    );
}
export function Photos({ urls, children }: { urls: string[]; children?: React.ReactNode }) {
    return (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
            {urls.map((u, i) => (
                <Pressable key={u} onPress={() => void Linking.openURL(u)} accessibilityRole="imagebutton" accessibilityLabel={t('Photo {n}', { n: i + 1 })}>
                    <Image source={{ uri: u }} style={{ width: 112, height: 84, borderRadius: 12 }} />
                </Pressable>
            ))}
            {children}
        </ScrollView>
    );
}

/** The map of a request or job, or null when there is only an area to show. */
export function jobPins(r: HaulJob): Pin[] {
    return [
        ...(r.origin ? [{ id: 'a', kind: 'pickup' as const, latitude: r.origin.latitude, longitude: r.origin.longitude, title: r.origin.name }] : []),
        { id: 'z', kind: 'destination', latitude: r.destination.latitude, longitude: r.destination.longitude, title: r.destination.name },
        ...(r.position ? [{ id: 'v', kind: 'boda' as const, latitude: r.position.latitude, longitude: r.position.longitude, title: r.plate }] : []),
    ];
}

/* ---------------------------------------------------------------- after the job */

export function RateCard({ job, side, who, onDone }: { job: string; side: HaulSide; who: string; onDone: (r: any) => void }) {
    const [stars, setStars] = useState(0);
    const [comment, setComment] = useState('');
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState('');
    const send = async () => {
        setBusy(true);
        const r = await doorOf(side)<any>('Rate', { request: job, stars, comment });
        setBusy(false);
        if (r.ok) onDone(r.data);
        else setErr(tr(r.error));
    };
    return (
        <Card>
            <Heading size={16}>{t('How was {who}?', { who })}</Heading>
            <Stars value={stars} onChange={setStars} />
            {stars ? (
                <>
                    <CustomTextField placeholder={t('Say more (optional)')} value={comment} onChangeText={setComment} multiline maxLength={500} />
                    <SheetButton label={t('Send rating')} icon="star" loading={busy} loadingLabel={t('Sending…')} onPress={() => void send()} />
                </>
            ) : null}
            {err ? <Banner tone="danger" text={err} /> : null}
        </Card>
    );
}

export function ProblemSheet({ visible, job, side, onClose }: { visible: boolean; job: string; side: HaulSide; onClose: () => void }) {
    const [kind, setKind] = useState<string | null>(null);
    const [details, setDetails] = useState('');
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState('');
    const [sent, setSent] = useState(false);
    useEffect(() => {
        setKind(null);
        setDetails('');
        setErr('');
        setSent(false);
    }, [visible]);
    const send = async () => {
        setBusy(true);
        const r = await doorOf(side)<any>('Report', { request: job, kind, details });
        setBusy(false);
        if (r.ok) setSent(true);
        else setErr(tr(r.error));
    };
    return (
        <Sheet
            visible={visible}
            onClose={onClose}
            title={t('Report a problem')}
            footer={sent ? <SheetButton grow label={t('Close')} onPress={onClose} /> : <SheetButton grow label={t('Send report')} icon="send" loading={busy} loadingLabel={t('Sending…')} disabled={!kind || details.trim().length < 5} onPress={() => void send()} />}
        >
            {sent ? (
                <Banner tone="success" text={t('Thank you. The WaziPOS team will look into it and contact you if they need more.')} />
            ) : (
                <>
                    <ChoiceChips label={t('What went wrong?')} options={PROBLEMS.map((p) => ({ ...p, label: tr(p.label) }))} value={kind} onChange={setKind} />
                    <CustomTextField label={t('What happened?')} value={details} onChangeText={setDetails} multiline maxLength={2000} />
                    {err ? <Banner tone="danger" text={err} /> : null}
                </>
            )}
        </Sheet>
    );
}

export function ReasonSheet({ visible, title, note, reasons, label, busy, error, onClose, onSend }: { visible: boolean; title: string; note?: string; reasons: string[]; label: string; busy: boolean; error?: string; onClose: () => void; onSend: (reason: string) => void }) {
    const [reason, setReason] = useState<string | null>(null);
    useEffect(() => setReason(null), [visible]);
    return (
        <Sheet visible={visible} onClose={onClose} title={title} footer={<SheetButton grow label={label} variant="danger" loading={busy} loadingLabel={t('Sending…')} disabled={!reason} onPress={() => reason && onSend(reason)} />}>
            {note ? <Banner tone="warning" text={note} /> : null}
            <Card padded={false}>
                {reasons.map((r, i) => (
                    <Row key={r} first={!i} title={tr(r)} onPress={() => setReason(r)} right={<Ionicons name={reason === r ? 'radio-button-on' : 'radio-button-off'} size={20} color={reason === r ? C.danger : C.subtle} />} />
                ))}
            </Card>
            {error ? <Banner tone="danger" text={error} /> : null}
        </Sheet>
    );
}

export function PaidCard({ r }: { r: HaulJob }) {
    return (
        <Card>
            <KV label={t('Total')} value={money(r.price)} strong />
            {r.cleared ? <Banner tone="info" text={t('WaziPOS closed this job without a payment in the app.')} /> : r.method ? <KV label={t('Paid with')} value={tr(PAY_WITH[r.method])} /> : null}
            {r.payment?.reference && r.payment.method !== 'CASH' ? <KV label={t('Reference')} value={r.payment.reference} /> : null}
            <KV label={t('Job number')} value={r.code} />
        </Card>
    );
}
