// components/salons/SalonSetup.tsx
//
// Set up a barbershop / salon: the service menu (price and roughly how long each
// takes — this is what sizes the bookable slots), opening hours and days, how
// many clients can be served at once, how far apart start times are, and the
// stylists clients can ask for.

import salonsApi, { DAY_NAMES, errorText, isOk, kes, minutesLabel, type SalonServiceItem, type SalonSettings, type Stylist, type TeamMember, salonTerms } from '@/api/salonsApi';
import { CustomTextField } from '@/components/common/CustomTextField';
import { AdminBadgePill, AdminSheet, SearchField, SegmentedControl, SheetButton, useListTokens, useTextFilter } from '@/components/common/listScreen';
import { Pressable } from '@/components/common/StablePressable';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from 'expo-router';
import React, { useCallback, useState } from 'react';
import { ActivityIndicator, ScrollView, Switch, Text, View } from 'react-native';

import { Chip, Notice } from './shared';
import { t as tx, tr } from '@/utils/i18n';

type Seg = 'SERVICES' | 'HOURS' | 'STYLISTS';

export default function SalonSetup() {
    const { theme, border } = useListTokens();
    const [seg, setSeg] = useState<Seg>('SERVICES');
    const [settings, setSettings] = useState<SalonSettings | null>(null);
    const [services, setServices] = useState<SalonServiceItem[]>([]);
    const [stylists, setStylists] = useState<Stylist[]>([]);
    const [team, setTeam] = useState<TeamMember[]>([]);
    const [q, setQ] = useState('');
    const shownServices = useTextFilter(services, q, (s) => [s.title, s.category]);
    const shownStylists = useTextFilter(stylists, q, (s) => [s.name, s.phone]);
    const [kind, setKind] = useState('');
    const [error, setError] = useState<string | null>(null);
    const [editService, setEditService] = useState<SalonServiceItem | 'new' | null>(null);
    const [editStylist, setEditStylist] = useState<Stylist | 'new' | null>(null);

    const load = useCallback(async () => {
        const res: any = await salonsApi.setup().catch(() => null);
        if (isOk(res)) {
            const s = res.data.setup;
            setSettings(s.settings);
            setServices(s.services);
            setStylists(s.stylists);
            setTeam(s.team ?? []);
            setKind(s.salon.entity_type);
            setError(null);
        } else setError(errorText(res, tx("Could not load your set-up.")));
    }, []);
    useFocusEffect(
        useCallback(() => {
            void load();
        }, [load]),
    );

    return (
        <>
            <ScrollView style={{ flex: 1, backgroundColor: theme.background }} contentContainerStyle={{ padding: 14, gap: 12, maxWidth: 900, width: '100%', alignSelf: 'center' }}>
                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 22 }}>{tx('{business} set-up', { business: salonTerms(kind).business })}</Text>
                <SegmentedControl<Seg>
                    variant="mobile"
                    value={seg}
                    onChange={setSeg}
                    options={[
                        { key: 'SERVICES', label: tx('Services{value}', { value: services.length ? ` · ${services.length}` : '' }) },
                        { key: 'HOURS', label: tx('{value} & hours', { value: salonTerms(kind).seats.split(' ')[0] }) },
                        { key: 'STYLISTS', label: `${salonTerms(kind).attendants}${stylists.length ? ` · ${stylists.length}` : ''}` },
                    ]}
                />
                {error ? <Notice text={error} /> : null}
                {!settings && !error ? <ActivityIndicator color={theme.primary} /> : null}

                {seg === 'SERVICES' ? (
                    <View style={{ gap: 10 }}>
                        <SheetButton label={tx('Add a service')} icon="add" onPress={() => setEditService('new')} />
                        {services.length === 0 ? <Notice text={tx('List what you offer and how long each takes — clients book slots from it.')} tone="info" /> : null}
                        {services.length ? <SearchField variant="mobile" value={q} onChangeText={setQ} placeholder={tx('Search services…')} /> : null}
                        {q.trim() && !shownServices.length ? <Notice text={tx('No services match “{q}”.', { q: q.trim() })} tone="info" /> : null}
                        {shownServices.map((s) => (
                            <Pressable key={s.id} onPress={() => setEditService(s)} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12, borderRadius: 14, borderWidth: 1, borderColor: border, backgroundColor: theme.panel }}>
                                <Ionicons name="cut-outline" size={18} color={theme.primary} />
                                <View style={{ flex: 1 }}>
                                    <Text style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 14 }}>{s.title}</Text>
                                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12 }}>{[s.category, `about ${minutesLabel(s.duration_minutes)}`].filter(Boolean).join(' · ')}</Text>
                                </View>
                                {!s.is_available ? <AdminBadgePill badge={{ label: tx('Off'), tone: 'neutral' }} /> : null}
                                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{kes(s.price)}</Text>
                            </Pressable>
                        ))}
                    </View>
                ) : null}

                {seg === 'HOURS' && settings ? <HoursForm key={stylists.length} settings={settings} stylists={stylists} kind={kind} onSaved={setSettings} /> : null}

                {seg === 'STYLISTS' ? (
                    <View style={{ gap: 10 }}>
                        <SheetButton label={tx('Add a {attendant}', { attendant: salonTerms(kind).attendant.toLowerCase() })} icon="person-add-outline" onPress={() => setEditStylist('new')} />
                        <Notice text={tx('Optional. With {attendants} listed, every booking gets a free one who works then and does the service (the one the client picks, or the least busy), and a {seat} — their own when free.', { attendants: salonTerms(kind).attendants.toLowerCase(), seat: salonTerms(kind).seat.toLowerCase() })} tone="info" />
                        {stylists.length ? <SearchField variant="mobile" value={q} onChangeText={setQ} placeholder={tx('Search by name or phone…')} /> : null}
                        {q.trim() && !shownStylists.length ? <Notice text={tx('Nobody matches “{q}”.', { q: q.trim() })} tone="info" /> : null}
                        {shownStylists.map((s) => (
                            <Pressable key={s.id} onPress={() => setEditStylist(s)} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12, borderRadius: 14, borderWidth: 1, borderColor: border, backgroundColor: theme.panel }}>
                                <Ionicons name="person-circle-outline" size={22} color={theme.primary} />
                                <View style={{ flex: 1 }}>
                                    <Text style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 14 }}>{s.name}</Text>
                                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12 }}>
                                        {[s.chair ? `Chair ${s.chair}` : null, s.work_days && s.work_days.length < 7 ? s.work_days.map((d) => DAY_NAMES[d]).join(' ') : null, s.shift_starts && s.shift_ends ? `${s.shift_starts}–${s.shift_ends}` : null, s.services?.length ? `${s.services.length} service${s.services.length === 1 ? '' : 's'}` : null, s.specialties].filter(Boolean).join(' · ') || tx('All days, all services')}
                                    </Text>
                                </View>
                                {!s.is_active ? <AdminBadgePill badge={{ label: tx('Off'), tone: 'neutral' }} /> : null}
                            </Pressable>
                        ))}
                    </View>
                ) : null}
            </ScrollView>
            {editService ? (
                <ServiceSheet
                    service={editService === 'new' ? null : editService}
                    onClose={() => setEditService(null)}
                    onSaved={(s) => {
                        setServices((p) => (p.some((x) => x.id === s.id) ? p.map((x) => (x.id === s.id ? s : x)) : [...p, s]));
                        setEditService(null);
                    }}
                />
            ) : null}
            {editStylist ? (
                <StylistSheet
                    stylist={editStylist === 'new' ? null : editStylist}
                    chairs={settings?.chairs ?? 1}
                    services={services}
                    kind={kind}
                    team={team}
                    onClose={() => setEditStylist(null)}
                    onSaved={(s) => {
                        setStylists((p) => (p.some((x) => x.id === s.id) ? p.map((x) => (x.id === s.id ? s : x)) : [...p, s]));
                        setEditStylist(null);
                    }}
                />
            ) : null}
        </>
    );
}

function Toggle({ label, value, onChange, hint }: { label: string; value: boolean; onChange: (v: boolean) => void; hint?: string }) {
    const { theme } = useListTokens();
    return (
        <View className="flex-row items-center" style={{ gap: 10 }}>
            <View style={{ flex: 1 }}>
                <Text style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 14 }}>{label}</Text>
                {hint ? <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12 }}>{hint}</Text> : null}
            </View>
            <Switch value={value} onValueChange={onChange} />
        </View>
    );
}

function HoursForm({ settings, stylists, kind, onSaved }: { settings: SalonSettings; stylists: Stylist[]; kind: string; onSaved: (s: SalonSettings) => void }) {
    const { theme, border } = useListTokens();
    const terms = salonTerms(kind);
    const [v, setV] = useState({
        opens_at: settings.opens_at,
        closes_at: settings.closes_at,
        open_days: settings.open_days,
        chairs: String(settings.chairs),
        attendants: String(settings.attendants ?? settings.chairs),
        buffer_minutes: String(settings.buffer_minutes ?? 0),
        break_starts: settings.break_starts ?? '',
        break_ends: settings.break_ends ?? '',
        day_hours: settings.day_hours ?? {},
        slot_minutes: String(settings.slot_minutes),
        min_notice_minutes: String(settings.min_notice_minutes),
        max_days_ahead: String(settings.max_days_ahead),
        accepts_online_booking: settings.accepts_online_booking,
        about: settings.about ?? '',
    });
    const [busy, setBusy] = useState(false);
    const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null);
    const set = (k: keyof typeof v, x: any) => setV((p) => ({ ...p, [k]: x }));
    const active = stylists.filter((x) => x.is_active);
    const named = active.length > 0;
    const chairs = Math.max(1, Number(v.chairs) || 1);
    const people = named ? active.length : Math.max(1, Number(v.attendants) || 1);
    const atOnce = Math.min(chairs, people);
    const setDay = (i: number, key: 'opens' | 'closes' | 'off', val?: string) => {
        const dh = { ...v.day_hours };
        if (key === 'off') delete dh[String(i)];
        else dh[String(i)] = { opens: dh[String(i)]?.opens ?? v.opens_at, closes: dh[String(i)]?.closes ?? v.closes_at, [key]: val ?? '' };
        set('day_hours', dh);
    };
    const save = async () => {
        setBusy(true);
        setMsg(null);
        try {
            const dayHours = Object.fromEntries(Object.entries(v.day_hours).filter(([k]) => v.open_days.includes(Number(k))));
            const res: any = await salonsApi.saveSettings({
                ...v,
                day_hours: dayHours,
                chairs: Number(v.chairs),
                attendants: Number(v.attendants),
                buffer_minutes: Number(v.buffer_minutes || 0),
                slot_minutes: Number(v.slot_minutes),
                min_notice_minutes: Number(v.min_notice_minutes),
                max_days_ahead: Number(v.max_days_ahead),
            } as any);
            if (isOk(res)) {
                onSaved(res.data.settings);
                setMsg({ text: tx('Saved.'), ok: true });
            } else setMsg({ text: errorText(res, 'Not saved.'), ok: false });
        } catch {
            setMsg({ text: tx('Could not reach the server.'), ok: false });
        } finally {
            setBusy(false);
        }
    };
    return (
        <View style={{ gap: 12 }}>
            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15 }}>{tx('{seats} and people', { seats: terms.seats })}</Text>
            <View className="flex-row" style={{ gap: 10 }}>
                <View style={{ flex: 1 }}>
                    <CustomTextField label={terms.seats} hint={terms.seatsHint} value={v.chairs} onChangeText={(t) => set('chairs', t)} keyboardType="number-pad" />
                </View>
                <View style={{ flex: 1 }}>
                    {named ? (
                        <View style={{ gap: 4, paddingTop: 4 }}>
                            <Text style={{ color: theme.textDark, fontFamily: theme.font.semibold, fontSize: 12.5 }}>{terms.attendants}</Text>
                            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 18 }}>{tx('{count} listed', { count: active.length })}</Text>
                            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 11.5 }}>{tx('Who\'s on duty comes from each one\'s days and shift.')}</Text>
                        </View>
                    ) : (
                        <CustomTextField label={tx('{attendants} on duty', { attendants: terms.attendants })} hint={tx('People working at a time')} value={v.attendants} onChangeText={(t) => set('attendants', t)} keyboardType="number-pad" />
                    )}
                </View>
            </View>
            <Notice
                tone="info"
                text={tx('Up to {atOnce} {value}{value2} at a time — the smaller of {chairs} {seat}{value3} and {people} {value4}{value5}.{value6}', { atOnce, value: terms.vehicle ? tx('vehicle') : tx('client'), value2: atOnce === 1 ? '' : 's', chairs, seat: terms.seat.toLowerCase(), value3: chairs === 1 ? '' : 's', people, value4: (people === 1 ? terms.attendant : terms.attendants).toLowerCase(), value5: named ? tx(' (when all are on duty)') : '', value6: chairs > people ? ` Extra ${terms.seat.toLowerCase()}s stay empty unless more people work.` : people > chairs ? ` Extra people wait for a free ${terms.seat.toLowerCase()}.` : '' })}
            />
            <View className="flex-row" style={{ gap: 10 }}>
                <View style={{ flex: 1 }}>
                    <CustomTextField label={terms.vehicle ? tx('Gap between vehicles (min)') : tx('Clean-up after each client (min)')} value={v.buffer_minutes} onChangeText={(t) => set('buffer_minutes', t)} keyboardType="number-pad" />
                </View>
                <View style={{ flex: 1 }}>
                    <CustomTextField label={tx('Start times every (min)')} value={v.slot_minutes} onChangeText={(t) => set('slot_minutes', t)} keyboardType="number-pad" />
                </View>
            </View>

            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15, marginTop: 6 }}>{tx('Opening hours')}</Text>
            <View className="flex-row" style={{ gap: 10 }}>
                <View style={{ flex: 1 }}>
                    <CustomTextField label={tx('Opens (HH:MM)')} value={v.opens_at} onChangeText={(t) => set('opens_at', t)} placeholder="08:00" />
                </View>
                <View style={{ flex: 1 }}>
                    <CustomTextField label={tx('Closes (HH:MM)')} value={v.closes_at} onChangeText={(t) => set('closes_at', t)} placeholder="20:00" />
                </View>
            </View>
            <Text style={{ color: theme.textDark, fontFamily: theme.font.semibold, fontSize: 12.5 }}>{tx('Days open')}</Text>
            <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                {DAY_NAMES.map((d, i) => (
                    <Chip key={d} label={d} active={v.open_days.includes(i)} onPress={() => set('open_days', v.open_days.includes(i) ? v.open_days.filter((x) => x !== i) : [...v.open_days, i].sort())} />
                ))}
            </View>
            <Text style={{ color: theme.textDark, fontFamily: theme.font.semibold, fontSize: 12.5 }}>{tx('Different hours on some days (e.g. Sunday)')}</Text>
            {v.open_days.map((i) => {
                const special = v.day_hours[String(i)];
                return (
                    <View key={i} className="flex-row items-center" style={{ gap: 8, paddingVertical: 4, borderBottomWidth: 1, borderColor: border }}>
                        <Text style={{ width: 44, color: theme.text, fontFamily: theme.font.semibold, fontSize: 13 }}>{tr(DAY_NAMES[i])}</Text>
                        {special ? (
                            <>
                                <View style={{ flex: 1 }}>
                                    <CustomTextField value={special.opens} onChangeText={(t) => setDay(i, 'opens', t)} placeholder="09:00" />
                                </View>
                                <Text style={{ color: theme.textDark }}>–</Text>
                                <View style={{ flex: 1 }}>
                                    <CustomTextField value={special.closes} onChangeText={(t) => setDay(i, 'closes', t)} placeholder="16:00" />
                                </View>
                                <Text onPress={() => setDay(i, 'off')} style={{ color: theme.primary, fontFamily: theme.font.semibold, fontSize: 12 }}>{tx('Usual')}</Text>
                            </>
                        ) : (
                            <>
                                <Text style={{ flex: 1, color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>{v.opens_at} – {v.closes_at}</Text>
                                <Text onPress={() => setDay(i, 'opens', v.opens_at)} style={{ color: theme.primary, fontFamily: theme.font.semibold, fontSize: 12 }}>{tx('Change')}</Text>
                            </>
                        )}
                    </View>
                );
            })}
            <Text style={{ color: theme.textDark, fontFamily: theme.font.semibold, fontSize: 12.5 }}>{tx('Daily break — nobody is booked then (optional)')}</Text>
            <View className="flex-row" style={{ gap: 10 }}>
                <View style={{ flex: 1 }}>
                    <CustomTextField label={tx('From')} value={v.break_starts} onChangeText={(t) => set('break_starts', t)} placeholder="13:00" />
                </View>
                <View style={{ flex: 1 }}>
                    <CustomTextField label={tx('To')} value={v.break_ends} onChangeText={(t) => set('break_ends', t)} placeholder="14:00" />
                </View>
            </View>

            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15, marginTop: 6 }}>{tx('Bookings')}</Text>
            <View className="flex-row" style={{ gap: 10 }}>
                <View style={{ flex: 1 }}>
                    <CustomTextField label={tx('Book at least (min) ahead')} value={v.min_notice_minutes} onChangeText={(t) => set('min_notice_minutes', t)} keyboardType="number-pad" />
                </View>
                <View style={{ flex: 1 }}>
                    <CustomTextField label={tx('Book up to (days) ahead')} value={v.max_days_ahead} onChangeText={(t) => set('max_days_ahead', t)} keyboardType="number-pad" />
                </View>
            </View>
            <Toggle label={tx('Take bookings in the app')} hint={tx('Off: clients see your services and call you.')} value={v.accepts_online_booking} onChange={(x) => set('accepts_online_booking', x)} />
            <CustomTextField label={tx('About (shown to clients)')} value={v.about} onChangeText={(t) => set('about', t)} multiline placeholder={tx('e.g. Fades, beard trims and kids\' cuts. Walk-ins welcome.')} />
            {msg ? <Notice text={msg.text} tone={msg.ok ? 'success' : 'danger'} /> : null}
            <SheetButton label={tx('Save')} icon="checkmark" loading={busy} onPress={() => void save()} />
        </View>
    );
}

function ServiceSheet({ service, onClose, onSaved }: { service: SalonServiceItem | null; onClose: () => void; onSaved: (s: SalonServiceItem) => void }) {
    const [v, setV] = useState({
        title: service?.title ?? '',
        category: service?.category ?? '',
        price: service?.price ? String(Number(service.price)) : '',
        duration_minutes: String(service?.duration_minutes ?? 30),
        description: service?.description ?? '',
        is_available: service?.is_available ?? true,
    });
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const set = (k: keyof typeof v, x: any) => setV((p) => ({ ...p, [k]: x }));
    const save = async () => {
        setBusy(true);
        setError(null);
        try {
            const res: any = await salonsApi.saveService({ ...(service ? { id: service.id } : {}), ...v });
            if (isOk(res)) onSaved(res.data.service);
            else setError(errorText(res, 'Not saved.'));
        } catch {
            setError(tx('Could not reach the server.'));
        } finally {
            setBusy(false);
        }
    };
    return (
        <AdminSheet visible onClose={onClose} title={service ? tx('Edit service') : tx('Add a service')} icon="cut-outline" width={520}>
            <View style={{ gap: 12 }}>
                <CustomTextField label={tx('Service')} required value={v.title} onChangeText={(t) => set('title', t)} placeholder={tx('e.g. Haircut — fade')} />
                <CustomTextField label={tx('Category (optional)')} value={v.category} onChangeText={(t) => set('category', t)} placeholder={tx('e.g. Haircuts, Braids, Nails')} />
                <View className="flex-row" style={{ gap: 10 }}>
                    <View style={{ flex: 1 }}>
                        <CustomTextField label={tx('Price (KES)')} required value={v.price} onChangeText={(t) => set('price', t)} keyboardType="decimal-pad" />
                    </View>
                    <View style={{ flex: 1 }}>
                        <CustomTextField label={tx('Takes about (min)')} required value={v.duration_minutes} onChangeText={(t) => set('duration_minutes', t)} keyboardType="number-pad" />
                    </View>
                </View>
                <CustomTextField label={tx('Description (optional)')} value={v.description} onChangeText={(t) => set('description', t)} multiline />
                <Toggle label={tx('Clients can book it')} value={v.is_available} onChange={(x) => set('is_available', x)} />
                {error ? <Notice text={error} /> : null}
                <SheetButton label={tx('Save')} icon="checkmark" loading={busy} onPress={() => void save()} />
            </View>
        </AdminSheet>
    );
}

function StylistSheet({ stylist, chairs, services, kind, team, onClose, onSaved }: { stylist: Stylist | null; chairs: number; services: SalonServiceItem[]; kind: string; team: TeamMember[]; onClose: () => void; onSaved: (s: Stylist) => void }) {
    const { theme } = useListTokens();
    const terms = salonTerms(kind);
    const [v, setV] = useState({
        name: stylist?.name ?? '',
        phone: stylist?.phone ?? '',
        specialties: stylist?.specialties ?? '',
        is_active: stylist?.is_active ?? true,
        chair: stylist?.chair ?? null as number | null,
        work_days: stylist?.work_days ?? [0, 1, 2, 3, 4, 5, 6],
        shift_starts: stylist?.shift_starts ?? '',
        shift_ends: stylist?.shift_ends ?? '',
        services: stylist?.services ?? ([] as string[]),
        user: stylist?.user ?? (null as string | null),
        commission_pct: stylist?.commission_pct ? String(Number(stylist.commission_pct)) : '0',
    });
    const linked = team.find((m) => m.user === v.user) ?? null;
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const set = (k: keyof typeof v, x: any) => setV((p) => ({ ...p, [k]: x }));
    const save = async () => {
        setBusy(true);
        setError(null);
        try {
            const res: any = await salonsApi.saveStylist({ ...(stylist ? { id: stylist.id } : {}), ...v, chair: v.chair ?? '', user: v.user ?? '', commission_pct: v.commission_pct || '0' });
            if (isOk(res)) onSaved(res.data.stylist);
            else setError(errorText(res, 'Not saved.'));
        } catch {
            setError(tx('Could not reach the server.'));
        } finally {
            setBusy(false);
        }
    };
    const label = (t: string) => <Text style={{ color: theme.textDark, fontFamily: theme.font.semibold, fontSize: 12.5 }}>{t}</Text>;
    return (
        <AdminSheet visible onClose={onClose} title={`${stylist ? 'Edit' : tx("Add a")} ${terms.attendant.toLowerCase()}`} icon="person-outline" width={520}>
            <View style={{ gap: 12 }}>
                {team.length ? (
                    <>
                        {label(tx("Which employee is this? (to pay them commission)"))}
                        <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                            <Chip label={tx('Not linked')} active={!v.user} onPress={() => setV((p) => ({ ...p, user: null, commission_pct: '0' }))} />
                            {team.map((m) => (
                                <Chip key={m.user} label={m.name} icon="person-outline" active={v.user === m.user} onPress={() => setV((p) => ({ ...p, user: m.user, name: p.name || m.name, phone: p.phone || m.phone || '' }))} />
                            ))}
                        </View>
                    </>
                ) : (
                    <Notice tone="info" text={tx('To pay commission, add them as an employee first (Team → Add a person — tick \'Takes bookings\').')} />
                )}
                <CustomTextField label={tx('Name')} required value={v.name} onChangeText={(t) => set('name', t)} />
                <CustomTextField label={tx('Phone (optional)')} value={v.phone} onChangeText={(t) => set('phone', t)} keyboardType="phone-pad" />
                <CustomTextField label={tx('Good at (shown to clients, optional)')} value={v.specialties} onChangeText={(t) => set('specialties', t)} placeholder={terms.vehicle ? tx('e.g. Engines, electrics, detailing') : tx('e.g. Fades, dreadlocks')} />
                {label(tx("Their {value} (optional) — their bookings go here when it is free", { value: terms.seat.toLowerCase() }))}
                <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                    <Chip label={tx('Any')} active={!v.chair} onPress={() => set('chair', null)} />
                    {Array.from({ length: Math.max(1, chairs) }, (_, i) => i + 1).map((n) => (
                        <Chip key={n} label={`${terms.seat} ${n}`} active={v.chair === n} onPress={() => set('chair', n)} />
                    ))}
                </View>
                {label(tx("Days they work"))}
                <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                    {DAY_NAMES.map((d, i) => (
                        <Chip key={d} label={d} active={v.work_days.includes(i)} onPress={() => set('work_days', v.work_days.includes(i) ? v.work_days.filter((x) => x !== i) : [...v.work_days, i].sort())} />
                    ))}
                </View>
                {label(tx("Shift (blank = your opening hours)"))}
                <View className="flex-row" style={{ gap: 10 }}>
                    <View style={{ flex: 1 }}>
                        <CustomTextField value={v.shift_starts} onChangeText={(t) => set('shift_starts', t)} placeholder={tx('From 10:00')} />
                    </View>
                    <View style={{ flex: 1 }}>
                        <CustomTextField value={v.shift_ends} onChangeText={(t) => set('shift_ends', t)} placeholder={tx('To 18:00')} />
                    </View>
                </View>
                {services.length ? (
                    <>
                        {label(tx("Services they do (none picked = all)"))}
                        <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                            {services.map((x) => (
                                <Chip key={x.id} label={x.title} active={v.services.includes(x.id)} onPress={() => set('services', v.services.includes(x.id) ? v.services.filter((y) => y !== x.id) : [...v.services, x.id])} />
                            ))}
                        </View>
                    </>
                ) : null}
                {v.user ? (
                    <>
                        <CustomTextField
                            label={tx('Commission on services (%)')}
                            hint={tx('Paid from each bill they attend to, straight to their own payout account once the visit is done. 0 = you pay them yourself.')}
                            value={v.commission_pct}
                            onChangeText={(t) => set('commission_pct', t.replace(/[^0-9.]/g, ''))}
                            keyboardType="decimal-pad"
                        />
                        {linked && !linked.has_payout_account && Number(v.commission_pct) > 0 ? (
                            <Notice text={tx('{name} has no payout account yet — their commission waits until they add one (they\'re told by SMS).', { name: linked.name })} />
                        ) : null}
                    </>
                ) : null}
                <Toggle label={tx('Taking clients')} value={v.is_active} onChange={(x) => set('is_active', x)} />
                {error ? <Notice text={error} /> : null}
                <SheetButton label={tx('Save')} icon="checkmark" loading={busy} onPress={() => void save()} />
            </View>
        </AdminSheet>
    );
}
