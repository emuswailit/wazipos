// components/events/EventsConsole.tsx
//
// Events organisers (entity type EventOrganizer): their events, each event's participants
// (added one by one or imported from Excel / CSV), check-in progress and stipends.
// Backend: events/services.py via api/eventsApi.ts. The check-in desk is components/events/CheckInDesk.tsx.

import { C } from '@/utils/looks';
import { SearchBar } from '@/components/common/SearchBar';
import { useAlert } from '@/components/common/AlertProvider';
import { CustomTextField } from '@/components/common/CustomTextField';
import { DateField } from '@/components/common/DateField';
import LocationPinPicker from '@/components/common/LocationPinPicker';
import type { LatLng } from '@/components/common/locationPinShared';
import { deviceFix } from '@/components/events/deviceFix';
import { ChoiceChips, FormRow, SheetButton, useListTokens } from '@/components/common/listScreen';
import { Pressable } from '@/components/common/StablePressable';
import { Banner, Card, Empty, Hero, HeroAction, Loading, Pill, Progress, Row, Screen, Section, Sheet, Stat, StatGrid, Tabs, dateTime, gradient, money, type IconName, type Tone } from '@/components/ui/mobileKit';
import eventsApi, { errorOf, isOk, type EventDetail, type ImportResult, type OrgEvent, type Participant, type ParticipantInput } from '@/api/eventsApi';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Platform, Switch, Text, View } from 'react-native';
import * as XLSX from 'xlsx';
import { t as tx } from '@/utils/i18n';

const isWeb = Platform.OS === 'web';

/* ------------------------------------------------------------------ helpers */

const STATUS: Record<OrgEvent['status'], { label: string; tone: Tone; icon: IconName }> = {
    LIVE: { label: 'Live now', tone: 'success', icon: 'radio-outline' },
    UPCOMING: { label: 'Upcoming', tone: 'info', icon: 'time-outline' },
    ENDED: { label: 'Ended', tone: 'neutral', icon: 'checkmark-done-outline' },
    CANCELLED: { label: 'Cancelled', tone: 'danger', icon: 'close-circle-outline' },
};

const STIPEND_TONE: Record<Participant['stipend_status'], Tone> = {
    NONE: 'neutral',
    REQUESTED: 'info',
    PAID: 'success',
    FAILED: 'danger',
    INSUFFICIENT_FUNDS: 'warning',
    NO_WALLET: 'warning',
    NO_PHONE: 'warning',
};

const pad = (n: number) => String(n).padStart(2, '0');
/** ISO -> local {date: YYYY-MM-DD, time: HH:MM}. */
const splitLocal = (iso?: string | null) => {
    if (!iso) return { date: '', time: '' };
    const d = new Date(iso);
    return { date: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, time: `${pad(d.getHours())}:${pad(d.getMinutes())}` };
};
const cleanTime = (v: string) => {
    const digits = v.replace(/[^\d]/g, '').slice(0, 4);
    return digits.length > 2 ? `${digits.slice(0, 2)}:${digits.slice(2)}` : digits;
};
const okTime = (v: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(v);

const span = (ev: OrgEvent) => {
    const a = new Date(ev.starts_at);
    const b = new Date(ev.ends_at);
    const t = (d: Date) => d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
    const sameDay = a.toDateString() === b.toDateString();
    return sameDay
        ? `${a.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })} · ${t(a)} – ${t(b)}`
        : `${dateTime(ev.starts_at)} → ${dateTime(ev.ends_at)}`;
};

/* ------------------------------------------------------------------ console */

export default function EventsConsole() {
    const [open, setOpen] = useState<string | null>(null);
    return open ? <EventScreen id={open} onBack={() => setOpen(null)} /> : <EventsList onOpen={setOpen} />;
}

/* ------------------------------------------------------------------ list */

function EventsList({ onOpen }: { onOpen: (id: string) => void }) {
    const router = useRouter();
    const alert = useAlert();
    const [when, setWhen] = useState<'UPCOMING' | 'PAST' | 'ALL'>('UPCOMING');
    const [rows, setRows] = useState<OrgEvent[] | null>(null);
    const [org, setOrg] = useState<{ title: string; is_admin: boolean } | null>(null);
    const [busy, setBusy] = useState(false);
    const [editing, setEditing] = useState<OrgEvent | 'new' | null>(null);

    const load = useCallback(async () => {
        setBusy(true);
        const res = await eventsApi.list(when === 'ALL' ? undefined : when);
        setBusy(false);
        if (isOk(res)) {
            const r = (res.data as any)?.result;
            setRows(r?.events ?? []);
            setOrg(r?.organiser ?? null);
        } else {
            setRows([]);
            alert(tx('Events not loaded'), errorOf(res, 'Try again.'));
        }
    }, [when, alert]);

    useEffect(() => {
        void load();
    }, [load]);

    const live = (rows ?? []).filter((e) => e.status === 'LIVE');
    const totals = (rows ?? []).reduce((a, e) => ({ people: a.people + e.participants, inside: a.inside + e.checked_in - e.checked_out, paid: a.paid + e.stipends_paid }), { people: 0, inside: 0, paid: 0 });

    return (
        <Screen refreshing={busy} onRefresh={load}>
            <Hero eyebrow={org?.title ?? tx('Events')} title={tx('Your events')} subtitle={tx('Register participants, check them in with a QR coupon and pay stipends at check-out.')} colors={[C.primary, C.primary]}>
                <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                    {org?.is_admin ? <HeroAction label={tx('New event')} icon="add" onPress={() => setEditing('new')} /> : null}
                    <HeroAction label={tx('Check-in desk')} icon="qr-code-outline" onPress={() => router.push('/checkIn' as any)} />
                </View>
            </Hero>

            {live.length ? (
                <Banner tone="success" icon="radio-outline" text={tx('{value} running now.', { value: live.length === 1 ? live[0].title + ' is' : live.length + ' events are' })} action={{ label: tx('Open desk'), onPress: () => router.push('/checkIn' as any) }} />
            ) : null}

            <StatGrid>
                <Stat label={tx('Events')} value={String(rows?.length ?? 0)} icon="calendar-outline" tone="brand" />
                <Stat label={tx('Registered')} value={totals.people.toLocaleString()} icon="people-outline" tone="info" />
                <Stat label={tx('Inside now')} value={Math.max(totals.inside, 0).toLocaleString()} icon="enter-outline" tone="success" />
                <Stat label={tx('Stipends paid')} value={totals.paid.toLocaleString()} icon="cash-outline" tone="warning" />
            </StatGrid>

            <Tabs
                value={when}
                onChange={setWhen}
                options={[
                    { value: 'UPCOMING', label: tx('Upcoming & live'), icon: 'flash-outline' },
                    { value: 'PAST', label: tx('Past'), icon: 'archive-outline' },
                    { value: 'ALL', label: tx('All'), icon: 'list-outline' },
                ]}
            />

            {rows === null ? (
                <Loading />
            ) : rows.length === 0 ? (
                <Empty
                    icon="calendar-clear-outline"
                    title={when === 'PAST' ? tx('No past events') : tx('No events yet')}
                    text={org?.is_admin ? tx('Create your first event, then add or import its participants.') : tx('Your organiser has not created any events yet.')}
                    action={org?.is_admin && when !== 'PAST' ? <SheetButton label={tx('New event')} icon="add" onPress={() => setEditing('new')} /> : undefined}
                />
            ) : (
                <View style={{ gap: 12 }}>
                    {rows.map((ev) => (
                        <EventCard key={ev.id} ev={ev} onPress={() => onOpen(ev.id)} />
                    ))}
                </View>
            )}

            <EventSheet
                visible={!!editing}
                event={editing === 'new' ? null : editing}
                onClose={() => setEditing(null)}
                onSaved={(ev) => {
                    setEditing(null);
                    void load();
                    if (!editing || editing === 'new') onOpen(ev.id);
                }}
            />
        </Screen>
    );
}

function EventCard({ ev, onPress }: { ev: OrgEvent; onPress: () => void }) {
    const { theme, divider } = useListTokens();
    const s = STATUS[ev.status] ?? STATUS.UPCOMING;
    const start = new Date(ev.starts_at);
    const pct = ev.participants ? Math.round((ev.checked_in / ev.participants) * 100) : 0;
    return (
        <Card onPress={onPress} padded={false}>
            <View className="flex-row" style={{ gap: 14, padding: 14 }}>
                <View className="rounded-2xl items-center justify-center" style={[{ width: 58, height: 64 }, gradient(C.primary, C.primary, 160)]}>
                    <Text style={{ color: 'rgba(255,255,255,0.85)', fontFamily: theme.font.bold, fontSize: 12.5, letterSpacing: 0.8, textTransform: 'uppercase' }}>
                        {start.toLocaleDateString(undefined, { month: 'short' })}
                    </Text>
                    <Text style={{ color: '#fff', fontFamily: theme.font.bold, fontSize: 24, lineHeight: 28 }}>{start.getDate()}</Text>
                </View>
                <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
                    <View className="flex-row items-center" style={{ gap: 8 }}>
                        <Text numberOfLines={1} style={{ flex: 1, color: theme.text, fontFamily: theme.font.bold, fontSize: 15.5 }}>{ev.title}</Text>
                        <Pill label={s.label} tone={s.tone} icon={s.icon} />
                    </View>
                    <Text numberOfLines={1} style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>{span(ev)}</Text>
                    {ev.venue ? (
                        <View className="flex-row items-center" style={{ gap: 4 }}>
                            <Ionicons name="location-outline" size={12} color={theme.textDark} />
                            <Text numberOfLines={1} style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>{ev.venue}</Text>
                        </View>
                    ) : null}
                </View>
            </View>
            <View style={{ borderTopWidth: 1, borderColor: divider, paddingHorizontal: 14, paddingVertical: 10, gap: 8 }}>
                <View className="flex-row items-center" style={{ gap: 14 }}>
                    <Mini icon="people-outline" text={tx("{participants} registered", { participants: ev.participants })} />
                    <Mini icon="enter-outline" text={tx("{checked_in} in", { checked_in: ev.checked_in })} />
                    <Mini icon="exit-outline" text={tx("{checked_out} out", { checked_out: ev.checked_out })} />
                    {Number(ev.stipend_amount) > 0 ? <Mini icon="cash-outline" text={money(ev.stipend_amount)} /> : null}
                </View>
                {ev.participants ? <Progress value={pct} tone={ev.status === 'LIVE' ? 'success' : 'brand'} /> : null}
            </View>
        </Card>
    );
}

function Mini({ icon, text }: { icon: IconName; text: string }) {
    const { theme } = useListTokens();
    return (
        <View className="flex-row items-center" style={{ gap: 4 }}>
            <Ionicons name={icon} size={13} color={theme.textDark} />
            <Text style={{ color: theme.textDark, fontFamily: theme.font.semibold, fontSize: 13 }}>{text}</Text>
        </View>
    );
}

/* ------------------------------------------------------------------ event form */

function EventSheet({ visible, event, onClose, onSaved }: { visible: boolean; event: OrgEvent | null; onClose: () => void; onSaved: (ev: OrgEvent) => void }) {
    const alert = useAlert();
    const { theme } = useListTokens();
    const [f, setF] = useState({ title: '', venue: '', description: '', sd: '', st: '09:00', ed: '', et: '17:00', stipend: '', active: true });
    const [pin, setPin] = useState<LatLng | null>(null);
    const [fence, setFence] = useState(300);
    const [locating, setLocating] = useState(false);
    const [err, setErr] = useState<string | null>(null);
    const [saving, setSaving] = useState(false);

    useEffect(() => {
        if (!visible) return;
        setErr(null);
        if (event) {
            const s = splitLocal(event.starts_at);
            const e = splitLocal(event.ends_at);
            setF({ title: event.title, venue: event.venue ?? '', description: event.description ?? '', sd: s.date, st: s.time, ed: e.date, et: e.time, stipend: Number(event.stipend_amount) ? String(Number(event.stipend_amount)) : '', active: event.is_active });
            setPin(event.latitude != null && event.longitude != null ? { latitude: event.latitude, longitude: event.longitude } : null);
            setFence(event.geofence_m || 300);
        } else {
            setPin(null);
            setFence(300);
            const today = splitLocal(new Date().toISOString()).date;
            setF({ title: '', venue: '', description: '', sd: today, st: '09:00', ed: today, et: '17:00', stipend: '', active: true });
        }
    }, [visible, event]);

    const set = (k: keyof typeof f) => (v: any) => setF((x) => ({ ...x, [k]: v, ...(k === 'sd' && (!x.ed || x.ed < v) ? { ed: v } : {}) }));

    const save = async () => {
        if (!f.title.trim()) return setErr(tx('Enter the event title.'));
        if (!f.sd || !f.ed) return setErr(tx('Pick the start and end dates.'));
        if (!okTime(f.st) || !okTime(f.et)) return setErr(tx('Enter times as HH:MM (24-hour), e.g. 09:00.'));
        if (`${f.ed} ${f.et}` <= `${f.sd} ${f.st}`) return setErr(tx('The event must end after it starts.'));
        setErr(null);
        setSaving(true);
        const res = await eventsApi.saveEvent({
            ...(event ? { event: event.id, is_active: f.active } : {}),
            title: f.title.trim(),
            venue: f.venue.trim(),
            description: f.description.trim(),
            starts_at: `${f.sd} ${f.st}`,
            ends_at: `${f.ed} ${f.et}`,
            stipend_amount: f.stipend || '0',
            geofence_m: fence,
            ...(pin ? { latitude: pin.latitude, longitude: pin.longitude } : event?.has_location ? { clear_location: true } : {}),
        });
        setSaving(false);
        if (isOk(res)) onSaved((res.data as any).event);
        else alert(tx('Not saved'), errorOf(res, 'Try again.'));
    };

    const here = async () => {
        setLocating(true);
        const r = await deviceFix(true);
        setLocating(false);
        if (r.ok) setPin({ latitude: r.fix.latitude, longitude: r.fix.longitude });
        else alert(tx('Location not read'), r.message);
    };

    return (
        <Sheet
            visible={visible}
            onClose={onClose}
            title={event ? tx('Edit event') : tx('New event')}
            subtitle={tx('Participants can check in from 3 hours before the start until the end.')}
            footer={<SheetButton label={event ? tx('Save changes') : tx('Create event')} icon="checkmark" loading={saving} loadingLabel={tx('Saving…')} onPress={save} />}
        >
            <CustomTextField label={tx('Title')} required value={f.title} onChangeText={set('title')} placeholder={tx('e.g. County health workers\' training')} />
            <CustomTextField label={tx('Venue (optional)')} value={f.venue} onChangeText={set('venue')} placeholder={tx('e.g. KICC, Nairobi')} />
            <FormRow>
                <DateField label={tx('Starts on')} required value={f.sd} onChangeText={set('sd')} />
                <CustomTextField label={tx('Start time')} value={f.st} onChangeText={(v) => set('st')(cleanTime(v))} placeholder="09:00" keyboardType="number-pad" maxLength={5} />
            </FormRow>
            <FormRow>
                <DateField label={tx('Ends on')} required value={f.ed} onChangeText={set('ed')} />
                <CustomTextField label={tx('End time')} value={f.et} onChangeText={(v) => set('et')(cleanTime(v))} placeholder="17:00" keyboardType="number-pad" maxLength={5} />
            </FormRow>
            <CustomTextField
                label={tx('Stipend per participant (KES, optional)')}
                value={f.stipend}
                onChangeText={(v) => set('stipend')(v.replace(/[^\d.]/g, ''))}
                keyboardType="decimal-pad"
                placeholder={tx('0 = no stipend')}
                hint={tx('Paid to each participant\'s phone from your business wallet when they check out.')}
            />
            <VenuePin pin={pin} onPin={setPin} fence={fence} onFence={setFence} locating={locating} onHere={here} />
            <CustomTextField label={tx('Description (optional)')} value={f.description} onChangeText={set('description')} multiline placeholder={tx('Agenda, notes for the desk')} />
            {event ? (
                <View className="flex-row items-center rounded-xl p-3" style={{ gap: 12, backgroundColor: `${theme.primary}0d` }}>
                    <View style={{ flex: 1 }}>
                        <Text style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 14.5 }}>{tx('Event is on')}</Text>
                        <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>{tx('Switch off to cancel it: nobody can check in.')}</Text>
                    </View>
                    <Switch value={f.active} onValueChange={set('active')} trackColor={{ true: theme.primary, false: undefined }} />
                </View>
            ) : null}
            {err ? <Banner tone="danger" icon="alert-circle-outline" text={err} /> : null}
        </Sheet>
    );
}

const FENCES = [100, 300, 500, 1000];

/** The venue on the map: check-ins and check-outs must be within `fence` metres of it. */
function VenuePin({ pin, onPin, fence, onFence, locating, onHere }: { pin: LatLng | null; onPin: (v: LatLng | null) => void; fence: number; onFence: (m: number) => void; locating: boolean; onHere: () => void }) {
    const { theme } = useListTokens();
    return (
        <View className="rounded-2xl p-3" style={{ gap: 10, borderWidth: 1, borderColor: pin ? C.a(C.strong, 0.33) : `${theme.primary}22`, backgroundColor: pin ? C.a(C.strong, 0.04) : `${theme.primary}08` }}>
            <View className="flex-row items-center" style={{ gap: 10 }}>
                <View className="w-9 h-9 rounded-xl items-center justify-center" style={gradient(pin ? C.primary : C.primary, C.primary)}>
                    <Ionicons name={pin ? 'location' : 'location-outline'} size={18} color="#fff" />
                </View>
                <View style={{ flex: 1 }}>
                    <Text style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 14.5 }}>{tx('Venue on the map')} {pin ? '' : tx('(recommended)')}</Text>
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13, lineHeight: 17 }}>
                        {pin
                            ? tx('Check-in and check-out only work within {fence} m of this pin.', { fence })
                            : tx('Pin the venue so participants can only be checked in and out there. You can also set it later.')}
                    </Text>
                </View>
            </View>
            <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                <SheetButton label={pin ? tx('Use where I am now') : tx('I\'m at the venue: use my location')} icon="navigate-outline" variant="secondary" loading={locating} loadingLabel={tx('Locating…')} onPress={onHere} />
                {pin ? <SheetButton label={tx('Remove pin')} icon="close" variant="ghost" onPress={() => onPin(null)} /> : null}
            </View>
            <LocationPinPicker value={pin} onChange={(v) => onPin(v)} height={200} />
            {pin ? (
                <ChoiceChips
                    label={tx('Check-in radius')}
                    value={String(fence)}
                    onChange={(v) => onFence(Number(v))}
                    options={FENCES.map((m) => ({ value: String(m), label: m >= 1000 ? tx("{value} km", { value: m / 1000 }) : `${m} m` }))}
                />
            ) : null}
        </View>
    );
}

/* ------------------------------------------------------------------ event detail */

type StateFilter = 'ALL' | 'IN' | 'OUT' | 'NOT_IN' | 'STIPEND_WAITING';

function EventScreen({ id, onBack }: { id: string; onBack: () => void }) {
    const router = useRouter();
    const alert = useAlert();
    const { theme } = useListTokens();
    const [data, setData] = useState<EventDetail | null>(null);
    const [q, setQ] = useState('');
    const [state, setState] = useState<StateFilter>('ALL');
    const [busy, setBusy] = useState(false);
    const [retrying, setRetrying] = useState(false);
    const [editEvent, setEditEvent] = useState(false);
    const [person, setPerson] = useState<Participant | 'new' | null>(null);
    const [importing, setImporting] = useState(false);

    const load = useCallback(async () => {
        setBusy(true);
        const res = await eventsApi.detail(id, q.trim() || undefined, state === 'ALL' ? undefined : state);
        setBusy(false);
        if (isOk(res)) setData((res.data as any).result);
        else alert(tx('Event not loaded'), errorOf(res, 'Try again.'));
    }, [id, q, state, alert]);

    useEffect(() => {
        const t = setTimeout(() => void load(), q ? 350 : 0);
        return () => clearTimeout(t);
    }, [load, q]);

    if (!data) {
        return (
            <Screen title={tx('Event')} onBack={onBack}>
                <Loading />
            </Screen>
        );
    }

    const ev = data.event;
    const s = STATUS[ev.status] ?? STATUS.UPCOMING;
    const stipend = Number(ev.stipend_amount) > 0;
    const inside = Math.max(ev.checked_in - ev.checked_out, 0);
    const owed = stipend ? Number(ev.stipend_amount) * Math.max(ev.participants - ev.stipends_paid, 0) : 0;

    const retry = async () => {
        setRetrying(true);
        const res = await eventsApi.retryStipends(ev.id);
        setRetrying(false);
        if (isOk(res)) {
            const r = (res.data as any).result;
            setData(r);
            alert(tx('Stipends'), r?.filed ? tx('{filed} stipend payout{value} sent for approval. Release them on Profile → Business wallet with the OTP.', { filed: r.filed, value: r.filed === 1 ? '' : 's' }) : tx('Nothing could be filed yet. Check the wallet balance.'), undefined, r?.filed ? 'success' : 'warning');
        } else alert(tx('Not retried'), errorOf(res, 'Try again.'));
    };

    return (
        <Screen onBack={onBack} title={ev.title} subtitle={span(ev)} refreshing={busy} onRefresh={load}>
            <Hero eyebrow={s.label} title={tx("{checked_in}/{participants} checked in", { checked_in: ev.checked_in, participants: ev.participants })} subtitle={[ev.venue, stipend ? `Stipend ${money(ev.stipend_amount)} each` : null].filter(Boolean).join(' · ') || undefined} colors={ev.status === 'LIVE' ? [C.strong, C.strong] : [C.strong, C.strong]}>
                <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                    <HeroAction label={tx('Check-in desk')} icon="qr-code-outline" onPress={() => router.push({ pathname: '/checkIn', params: { event: ev.id } } as any)} />
                    {data.is_admin ? <HeroAction label={tx('Add')} icon="person-add-outline" onPress={() => setPerson('new')} /> : null}
                    {data.is_admin ? <HeroAction label={tx('Import')} icon="cloud-upload-outline" onPress={() => setImporting(true)} /> : null}
                    {data.is_admin ? <HeroAction label={tx('Edit')} icon="create-outline" onPress={() => setEditEvent(true)} /> : null}
                </View>
            </Hero>

            <StatGrid>
                <Stat label={tx('Registered')} value={String(ev.participants)} icon="people-outline" tone="brand" />
                <Stat label={tx('Inside now')} value={String(inside)} icon="enter-outline" tone="success" />
                <Stat label={tx('Checked out')} value={String(ev.checked_out)} icon="exit-outline" tone="info" />
                {stipend ? <Stat label={tx('Stipends paid')} value={`${ev.stipends_paid}/${ev.participants}`} icon="cash-outline" tone="warning" hint={ev.stipends_waiting ? tx("{stipends_waiting} waiting", { stipends_waiting: ev.stipends_waiting }) : undefined} /> : null}
            </StatGrid>

            {!ev.has_location && data.is_admin ? (
                <Banner tone="warning" icon="location-outline" text={tx('The venue isn\'t pinned, so check-ins and check-outs can be done from anywhere. Pin it so they only work at the venue.')} action={{ label: tx('Pin venue'), onPress: () => setEditEvent(true) }} />
            ) : ev.has_location ? (
                <Banner tone="success" icon="location" text={tx('Check-in and check-out only work within {geofence_m} m of the venue pin.', { geofence_m: ev.geofence_m })} />
            ) : null}

            {stipend ? <WalletStrip wallet={data.wallet} owed={owed} waiting={ev.stipends_waiting} isAdmin={data.is_admin} retrying={retrying} onRetry={retry} /> : null}

            <Section title={tx('Participants')} hint={tx("{length} shown", { length: data.participants.length })}>
                <SearchBar value={q} onChangeText={setQ} placeholder={tx('Name, ID or phone')} grow={false} />
                <Tabs
                    value={state}
                    onChange={setState}
                    options={[
                        { value: 'ALL', label: tx('All'), icon: 'people-outline' },
                        { value: 'IN', label: tx('Inside'), icon: 'enter-outline' },
                        { value: 'OUT', label: tx('Checked out'), icon: 'exit-outline' },
                        { value: 'NOT_IN', label: tx('Not arrived'), icon: 'hourglass-outline' },
                        ...(stipend ? [{ value: 'STIPEND_WAITING' as StateFilter, label: tx('Stipend waiting'), icon: 'alert-circle-outline' as IconName, badge: ev.stipends_waiting || undefined }] : []),
                    ]}
                />
                {data.participants.length === 0 ? (
                    <Empty
                        icon="people-outline"
                        title={q || state !== 'ALL' ? tx('Nobody matches') : tx('No participants yet')}
                        text={q || state !== 'ALL' ? tx('Try another search or filter.') : tx('Add participants one by one, or import an Excel or CSV list.')}
                        action={
                            data.is_admin && !q && state === 'ALL' ? (
                                <View className="flex-row" style={{ gap: 8 }}>
                                    <SheetButton label={tx('Add')} icon="person-add-outline" variant="secondary" onPress={() => setPerson('new')} />
                                    <SheetButton label={tx('Import list')} icon="cloud-upload-outline" onPress={() => setImporting(true)} />
                                </View>
                            ) : undefined
                        }
                    />
                ) : (
                    <Card padded={false}>
                        {data.participants.map((p, i) => (
                            <Row
                                key={p.id}
                                first={i === 0}
                                avatar={p.name}
                                color={p.checked_out_at ? TONE_COLOR.info : p.checked_in_at ? TONE_COLOR.success : theme.textDark}
                                title={p.name}
                                subtitle={participantLine(p)}
                                onPress={data.is_admin ? () => setPerson(p) : undefined}
                                right={<PersonState p={p} stipend={stipend} />}
                            />
                        ))}
                    </Card>
                )}
            </Section>

            <EventSheet
                visible={editEvent}
                event={ev}
                onClose={() => setEditEvent(false)}
                onSaved={() => {
                    setEditEvent(false);
                    void load();
                }}
            />
            <ParticipantSheet
                eventId={ev.id}
                person={person}
                onClose={() => setPerson(null)}
                onDone={() => {
                    setPerson(null);
                    void load();
                }}
            />
            <ImportSheet
                visible={importing}
                eventId={ev.id}
                onClose={() => setImporting(false)}
                onDone={() => void load()}
            />
        </Screen>
    );
}

const TONE_COLOR = { get success() { return C.strong; }, get info() { return C.strong; } };

const participantLine = (p: Participant) =>
    [p.id_number ? `${p.id_type === 'Passport' ? 'Passport' : 'ID'} ${p.id_number}` : null, p.phone, p.checked_in_at ? `In ${dateTime(p.checked_in_at)}${p.check_in_distance_m != null ? ` (${p.check_in_distance_m} m)` : ''}` : null, p.checked_out_at ? `Out ${dateTime(p.checked_out_at)}${p.check_out_distance_m != null ? ` (${p.check_out_distance_m} m)` : ''}` : null]
        .filter(Boolean)
        .join(' · ') || tx("No ID or phone");

function PersonState({ p, stipend }: { p: Participant; stipend: boolean }) {
    if (stipend && p.checked_out_at && p.stipend_status !== 'NONE') return <Pill label={p.stipend_label} tone={STIPEND_TONE[p.stipend_status]} />;
    if (p.checked_out_at) return <Pill label={tx('Out')} tone="info" icon="exit-outline" />;
    if (p.checked_in_at) return <Pill label={tx('Inside')} tone="success" icon="enter-outline" />;
    return <Pill label={tx('Not in')} tone="neutral" />;
}

function WalletStrip({ wallet, owed, waiting, isAdmin, retrying, onRetry }: { wallet: EventDetail['wallet']; owed: number; waiting: number; isAdmin: boolean; retrying: boolean; onRetry: () => void }) {
    const { theme } = useListTokens();
    if (!wallet.open) {
        return <Banner tone="warning" icon="wallet-outline" text={tx('Stipends are paid from your business wallet, and you have not opened one. Open it on Profile → Business wallet.')} />;
    }
    const available = wallet.available === null ? null : Number(wallet.available);
    const short = available !== null && available < owed;
    return (
        <Card>
            <View className="flex-row items-center" style={{ gap: 12 }}>
                <View className="w-11 h-11 rounded-2xl items-center justify-center" style={gradient(C.quietFill, C.dangerFill)}>
                    <Ionicons name="wallet-outline" size={20} color="#fff" />
                </View>
                <View style={{ flex: 1 }}>
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.bold, fontSize: 12.5, letterSpacing: 0.6, textTransform: 'uppercase' }}>{tx('Business wallet · available')}</Text>
                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 20 }}>{available === null ? tx('Balance unavailable') : money(available)}</Text>
                    <Text style={{ color: short ? C.quiet : theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>
                        {owed ? tx('{owed} still to pay if everyone attends', { owed: money(owed) }) : tx('Every stipend is paid')}
                    </Text>
                </View>
            </View>
            {waiting ? (
                <View style={{ gap: 8 }}>
                    <Banner tone="warning" icon="alert-circle-outline" text={tx('{waiting} stipend{value} waiting (funds, wallet, phone or a failed payout). Top up the wallet, then retry.', { waiting, value: waiting === 1 ? tx(' is') : tx('s are') })} />
                    {isAdmin ? <SheetButton label={tx('Retry stipends')} icon="refresh" variant="secondary" loading={retrying} loadingLabel={tx('Retrying…')} onPress={onRetry} /> : null}
                </View>
            ) : null}
            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13, lineHeight: 16 }}>
                {tx('Each stipend becomes a wallet payout: after maker / checker consent (if set), the administrator releases it with the OTP on Profile → Business wallet.')}
            </Text>
        </Card>
    );
}



/* ------------------------------------------------------------------ participant form */

const EMPTY_P: ParticipantInput = { first_name: '', middle_name: '', last_name: '', gender: '', id_type: 'NationalId', id_number: '', phone: '', email: '' };

function ParticipantSheet({ eventId, person, onClose, onDone }: { eventId: string; person: Participant | 'new' | null; onClose: () => void; onDone: () => void }) {
    const alert = useAlert();
    const [f, setF] = useState<ParticipantInput>(EMPTY_P);
    const [saving, setSaving] = useState(false);
    const editing = person && person !== 'new' ? person : null;

    useEffect(() => {
        if (!person) return;
        setF(
            editing
                ? {
                      participant: editing.id,
                      first_name: editing.first_name,
                      middle_name: editing.middle_name ?? '',
                      last_name: editing.last_name,
                      gender: editing.gender ?? '',
                      id_type: editing.id_type ?? 'NationalId',
                      id_number: editing.id_number ?? '',
                      phone: editing.phone ?? '',
                      email: editing.email ?? '',
                  }
                : EMPTY_P,
        );
    }, [person]); // eslint-disable-line react-hooks/exhaustive-deps

    const set = (k: keyof ParticipantInput) => (v: string) => setF((x) => ({ ...x, [k]: v }));

    const save = async () => {
        if (!f.first_name.trim() || !f.last_name.trim()) return alert(tx('Missing name'), tx('Enter the first and last name.'));
        setSaving(true);
        const res = await eventsApi.saveParticipant(eventId, { ...f, id_type: f.id_number ? f.id_type : '' });
        setSaving(false);
        if (isOk(res)) onDone();
        else alert(tx('Not saved'), errorOf(res, 'Try again.'));
    };

    const remove = () =>
        editing &&
        alert(tx('Remove participant?'), tx('{name} will be taken off this event.', { name: editing.name }), [
            { text: tx('Cancel'), style: 'cancel' },
            {
                text: tx('Remove'),
                style: 'destructive',
                onPress: async () => {
                    const res = await eventsApi.removeParticipant(eventId, editing.id);
                    if (isOk(res)) onDone();
                    else alert(tx('Not removed'), errorOf(res, 'Try again.'));
                },
            },
        ]);

    return (
        <Sheet
            visible={!!person}
            onClose={onClose}
            title={editing ? editing.name : tx('Add participant')}
            subtitle={tx('The desk finds them by ID / passport or phone at check-in. Stipends go to the phone.')}
            footer={
                <View className="flex-row" style={{ gap: 8 }}>
                    {editing && !editing.checked_in_at ? <SheetButton label={tx('Remove')} icon="trash-outline" variant="danger" onPress={remove} /> : null}
                    <SheetButton grow label={editing ? tx('Save') : tx('Add participant')} icon="checkmark" loading={saving} loadingLabel={tx('Saving…')} onPress={save} />
                </View>
            }
        >
            <FormRow>
                <CustomTextField label={tx('First name')} required value={f.first_name} onChangeText={set('first_name')} />
                <CustomTextField label={tx('Middle name')} value={f.middle_name} onChangeText={set('middle_name')} />
            </FormRow>
            <CustomTextField label={tx('Last name')} required value={f.last_name} onChangeText={set('last_name')} />
            <ChoiceChips
                label={tx('Gender')}
                value={f.gender || null}
                onChange={(v) => set('gender')(f.gender === v ? '' : v)}
                options={[
                    { value: 'Female', label: tx('Female'), icon: 'female-outline' },
                    { value: 'Male', label: tx('Male'), icon: 'male-outline' },
                    { value: 'Other', label: tx('Other') },
                ]}
            />
            <ChoiceChips
                label={tx('Identification (optional)')}
                value={f.id_type || 'NationalId'}
                onChange={(v) => set('id_type')(v)}
                options={[
                    { value: 'NationalId', label: tx('National ID'), icon: 'card-outline' },
                    { value: 'Passport', label: tx('Passport'), icon: 'airplane-outline' },
                ]}
            />
            <CustomTextField label={f.id_type === 'Passport' ? tx('Passport number') : tx('National ID number')} value={f.id_number} onChangeText={set('id_number')} autoCapitalize="characters" />
            <FormRow>
                <CustomTextField label={tx('Phone')} value={f.phone} onChangeText={set('phone')} keyboardType="phone-pad" placeholder="0712345678" />
                <CustomTextField label={tx('Email')} value={f.email} onChangeText={set('email')} keyboardType="email-address" autoCapitalize="none" />
            </FormRow>
        </Sheet>
    );
}

/* ------------------------------------------------------------------ import */

const TEMPLATE_HEADINGS = ['First name', 'Middle name', 'Last name', 'Gender', 'National ID', 'Passport', 'Phone', 'Email'];

function readSheet(wb: XLSX.WorkBook): Record<string, any>[] {
    const ws = wb.Sheets[wb.SheetNames[0]];
    if (!ws) return [];
    return (XLSX.utils.sheet_to_json(ws, { defval: '', raw: false }) as Record<string, any>[]).filter((r) => Object.values(r).some((v) => String(v ?? '').trim()));
}

function ImportSheet({ visible, eventId, onClose, onDone }: { visible: boolean; eventId: string; onClose: () => void; onDone: () => void }) {
    const alert = useAlert();
    const { theme, cardBorder, chipBg } = useListTokens();
    const [rows, setRows] = useState<Record<string, any>[]>([]);
    const [fileName, setFileName] = useState('');
    const [paste, setPaste] = useState('');
    const [sending, setSending] = useState(false);
    const [result, setResult] = useState<ImportResult | null>(null);

    useEffect(() => {
        if (visible) {
            setRows([]);
            setFileName('');
            setPaste('');
            setResult(null);
        }
    }, [visible]);

    const headings = useMemo(() => (rows[0] ? Object.keys(rows[0]) : []), [rows]);

    const pickFile = () => {
        if (!isWeb || typeof document === 'undefined') return;
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = '.xlsx,.xls,.csv,text/csv,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
        input.onchange = async () => {
            const file = input.files?.[0];
            if (!file) return;
            try {
                const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
                const r = readSheet(wb);
                setRows(r);
                setFileName(file.name);
                setResult(null);
                if (!r.length) alert(tx('Empty file'), tx('The first sheet has no rows under its headings.'));
            } catch {
                alert(tx('Could not read the file'), tx('Use an Excel (.xlsx / .xls) or CSV file with a heading row.'));
            }
        };
        input.click();
    };

    const usePaste = (text: string) => {
        setPaste(text);
        setResult(null);
        if (!text.trim()) return setRows([]);
        try {
            const sep = text.includes('\t') ? '\t' : ',';
            const wb = XLSX.read(sep === '\t' ? text.replace(/\t/g, ',') : text, { type: 'string' });
            setRows(readSheet(wb));
            setFileName(tx("Pasted list"));
        } catch {
            setRows([]);
        }
    };

    const template = () => {
        if (!isWeb) return;
        const ws = XLSX.utils.aoa_to_sheet([TEMPLATE_HEADINGS, ['Jane', 'Wanjiru', 'Kamau', 'Female', '12345678', '', '0712345678', 'jane@example.com']]);
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, ws, 'Participants');
        XLSX.writeFile(wb, 'participants-template.xlsx');
    };

    const send = async () => {
        setSending(true);
        const res = await eventsApi.importParticipants(eventId, rows);
        setSending(false);
        if (isOk(res)) {
            setResult((res.data as any).result);
            onDone();
        } else alert(tx('Not imported'), errorOf(res, 'Try again.'));
    };

    return (
        <Sheet
            visible={visible}
            onClose={onClose}
            title={tx('Import participants')}
            subtitle={tx('Excel or CSV with a heading row. Existing participants (same ID or phone) are updated.')}
            footer={
                result ? (
                    <SheetButton label={tx('Done')} icon="checkmark" onPress={onClose} />
                ) : (
                    <SheetButton label={rows.length ? tx('Import {count} participant{value}', { count: rows.length, value: rows.length === 1 ? '' : 's' }) : tx('Choose a file first')} icon="cloud-upload-outline" disabled={!rows.length} loading={sending} loadingLabel={tx('Importing…')} onPress={send} />
                )
            }
        >
            {result ? (
                <View style={{ gap: 12 }}>
                    <StatGrid>
                        <Stat label={tx('Added')} value={String(result.created)} icon="person-add-outline" tone="success" />
                        <Stat label={tx('Updated')} value={String(result.updated)} icon="sync-outline" tone="info" />
                        <Stat label={tx('Skipped')} value={String(result.skipped)} icon="alert-circle-outline" tone={result.skipped ? 'warning' : 'neutral'} />
                    </StatGrid>
                    {result.problems.length ? (
                        <Card padded={false}>
                            {result.problems.map((p, i) => (
                                <Row key={`${p.row}-${i}`} first={i === 0} icon="warning-outline" color={C.quiet} title={tx('Row {row}', { row: p.row })} subtitle={p.error} />
                            ))}
                        </Card>
                    ) : (
                        <Banner tone="success" icon="checkmark-circle-outline" text={tx('Every row was imported.')} />
                    )}
                </View>
            ) : (
                <>
                    {isWeb ? (
                        <Pressable onPress={pickFile}>
                            <View className="rounded-2xl items-center justify-center" style={{ borderWidth: 1.5, borderStyle: 'dashed', borderColor: rows.length ? C.strong : cardBorder, paddingVertical: 26, gap: 8, backgroundColor: rows.length ? C.a(C.strong, 0.05) : chipBg }}>
                                <View className="w-12 h-12 rounded-2xl items-center justify-center" style={gradient(C.primary, C.primary)}>
                                    <Ionicons name={rows.length ? 'document-text-outline' : 'cloud-upload-outline'} size={22} color="#fff" />
                                </View>
                                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{rows.length ? fileName : tx('Choose Excel or CSV file')}</Text>
                                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>
                                    {rows.length ? tx('{count} rows read · tap to choose another', { count: rows.length }) : tx('.xlsx, .xls or .csv · up to 5,000 rows')}
                                </Text>
                            </View>
                        </Pressable>
                    ) : null}
                    <CustomTextField
                        label={isWeb ? tx('Or paste rows') : tx('Paste rows from Excel or CSV')}
                        value={paste}
                        onChangeText={usePaste}
                        multiline
                        numberOfLines={5}
                        placeholder={tx('First name,Last name,Gender,National ID,Phone\nJane,Kamau,F,12345678,0712345678')}
                        autoCapitalize="none"
                    />
                    <View className="rounded-xl p-3" style={{ gap: 6, backgroundColor: `${theme.primary}0d` }}>
                        <Text style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 13.5 }}>{tx('Columns we read')}</Text>
                        <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13, lineHeight: 17 }}>
                            {tx('First name, Middle name, Last name (or one "Name" column), Gender (M/F), National ID or Passport, Phone, Email. First and last name are required; ID and phone are optional.')}
                        </Text>
                        {isWeb ? (
                            <Pressable onPress={template}>
                                <Text style={{ color: theme.primary, fontFamily: theme.font.bold, fontSize: 13.5 }}>{tx('Download the template ↓')}</Text>
                            </Pressable>
                        ) : null}
                    </View>
                    {rows.length ? (
                        <Card padded={false}>
                            <View style={{ paddingHorizontal: 14, paddingTop: 12 }}>
                                <Text style={{ color: theme.textDark, fontFamily: theme.font.bold, fontSize: 12.5, letterSpacing: 0.6, textTransform: 'uppercase' }}>{tx('Preview · {headings}', { headings: headings.join(' · ') })}</Text>
                            </View>
                            {rows.slice(0, 4).map((r, i) => (
                                <Row key={i} first={i === 0} avatar={String(Object.values(r)[0] ?? '?')} title={Object.values(r).slice(0, 3).join(' ')} subtitle={Object.values(r).slice(3).filter(Boolean).join(' · ')} />
                            ))}
                            {rows.length > 4 ? <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13, padding: 12, textAlign: 'center' }}>{tx('…and {value} more', { value: rows.length - 4 })}</Text> : null}
                        </Card>
                    ) : null}
                </>
            )}
        </Sheet>
    );
}
