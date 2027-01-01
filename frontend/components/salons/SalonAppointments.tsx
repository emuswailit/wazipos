// components/salons/SalonAppointments.tsx
//
// The barbershop / salon book: today's (or any day's) visits in time order, what
// to confirm, who is in the chair, and today's takings. Book a walk-in or phone
// client into a free slot, move a visit, start and finish it, and settle the one
// bill (services + any products used or bought) before the client leaves.
// Refreshes every 30 s.

import { C } from '@/utils/looks';
import salonsApi, { APPOINTMENT_META, dayLabel, draftId, errorText, isoDay, isOk, kes, minutesLabel, timeLabel, type Appointment, type AppointmentStatus, type SalonDaySummary, type SalonPage, type SalonProduct, isVehicleType, salonTerms } from '@/api/salonsApi';
import { CustomTextField } from '@/components/common/CustomTextField';
import { AdminBadgePill, AdminSheet, SearchField, SegmentedControl, SheetButton, StatChip, useListTokens, useTextFilter } from '@/components/common/listScreen';
import { Pressable } from '@/components/common/StablePressable';
import { useAuth } from '@/context/AuthContext';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from 'expo-router';
import React, { useCallback, useState } from 'react';
import { ActivityIndicator, ScrollView, Text, View } from 'react-native';

import { Notice } from './shared';
import SlotPicker, { type SlotChoice } from './SlotPicker';
import StaffBill from './StaffBill';
import { t as tx } from '@/utils/i18n';

type Scope = 'day' | 'upcoming' | 'done';

const shift = (iso: string, days: number) => {
    const d = new Date(`${iso}T12:00:00`);
    d.setDate(d.getDate() + days);
    return isoDay(d);
};

export default function SalonAppointments() {
    const { theme, border, cardShadow } = useListTokens();
    const { user } = useAuth() as any;
    const salonId = String(user?.entity_id || user?.entity || '');
    const [scope, setScope] = useState<Scope>('day');
    const [day, setDay] = useState(isoDay(new Date()));
    const [rows, setRows] = useState<Appointment[]>([]);
    const [q, setQ] = useState('');
    const shown = useTextFilter(rows, q, (a) => [a.customer_name, a.customer_phone, a.reference, a.services.map((s) => s.title).join(' '), a.stylist?.name, a.vehicle_reg, a.status_label]);
    const [summary, setSummary] = useState<SalonDaySummary | null>(null);
    const [page, setPage] = useState<SalonPage | null>(null);
    const [products, setProducts] = useState<SalonProduct[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [openId, setOpenId] = useState<string | null>(null);
    const [booking, setBooking] = useState(false);
    const terms = salonTerms(page?.salon.entity_type ?? user?.entity_type ?? user?.entity?.entity_type);

    const load = useCallback(async () => {
        try {
            const [a, s, p, pr]: any[] = await Promise.all([
                salonsApi.appointments(scope, day),
                salonsApi.summary(),
                page ? Promise.resolve(null) : salonsApi.page(salonId),
                salonsApi.products(),
            ]);
            if (isOk(a)) {
                setRows(a.data.appointments ?? []);
                setError(null);
            } else setError(errorText(a, tx("Could not load the book.")));
            if (isOk(s)) setSummary(s.data.summary);
            if (p && isOk(p)) setPage(p.data.salon);
            if (isOk(pr)) setProducts(pr.data.products ?? []);
        } catch {
            setError(tx('Could not reach the server.'));
        } finally {
            setLoading(false);
        }
    }, [scope, day, page, salonId]);
    useFocusEffect(
        useCallback(() => {
            void load();
            const t = setInterval(load, 30000);
            return () => clearInterval(t);
        }, [load]),
    );

    const replace = (a: Appointment) => setRows((prev) => (prev.some((x) => x.id === a.id) ? prev.map((x) => (x.id === a.id ? a : x)) : [...prev, a].sort((x, y) => x.starts_at.localeCompare(y.starts_at))));
    const open = rows.find((a) => a.id === openId) ?? null;
    const today = isoDay(new Date());

    return (
        <>
            <ScrollView style={{ flex: 1, backgroundColor: theme.background }} contentContainerStyle={{ padding: 14, gap: 12, maxWidth: 1000, width: '100%', alignSelf: 'center' }}>
                <View className="flex-row items-center justify-between gap-3" style={{ gap: 8 }}>
                    <Text style={{ flexShrink: 1, color: theme.text, fontFamily: theme.font.bold, fontSize: 22 }}>{tx('Appointments')}</Text>
                    <SheetButton label={tx('Book a client')} icon="add" onPress={() => setBooking(true)} />
                </View>
                {summary ? (
                    <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                        <StatChip label={tx('Today')} value={String(summary.appointments_today)} />
                        <StatChip label={tx('Waiting')} value={String(summary.waiting)} />
                        <StatChip label={terms.inService} value={String(summary.in_service)} color={summary.in_service ? C.strong : undefined} />
                        <StatChip label={tx('To confirm')} value={String(summary.to_confirm)} color={summary.to_confirm ? C.strong : undefined} />
                        <StatChip label={tx('Taken today')} value={kes(summary.takings_today)} color={C.strong} />
                        {summary.low_stock ? <StatChip label={tx('Low stock')} value={String(summary.low_stock)} color={C.quiet} /> : null}
                    </View>
                ) : null}
                <SegmentedControl<Scope>
                    variant="mobile"
                    value={scope}
                    onChange={setScope}
                    options={[
                        { key: 'day', label: tx('Day') },
                        { key: 'upcoming', label: tx('Upcoming') },
                        { key: 'done', label: tx('Past') },
                    ]}
                />
                {scope === 'day' ? (
                    <View className="flex-row items-center justify-between gap-3" style={{ padding: 8, borderRadius: 14, borderWidth: 1, borderColor: border }}>
                        <Pressable onPress={() => setDay(shift(day, -1))} hitSlop={8}>
                            <Ionicons name="chevron-back" size={20} color={theme.text} />
                        </Pressable>
                        <Pressable onPress={() => setDay(today)}>
                            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14.5 }}>{day === today ? tx('Today') : dayLabel(`${day}T12:00:00`)}</Text>
                        </Pressable>
                        <Pressable onPress={() => setDay(shift(day, 1))} hitSlop={8}>
                            <Ionicons name="chevron-forward" size={20} color={theme.text} />
                        </Pressable>
                    </View>
                ) : null}
                {loading ? <ActivityIndicator color={theme.primary} /> : null}
                {error ? <Notice text={error} /> : null}
                {!loading && !rows.length && !error ? <Notice text={scope === 'day' ? tx('Nothing booked this day.') : tx('Nothing here.')} tone="info" /> : null}
                {rows.length ? <SearchField variant="mobile" value={q} onChangeText={setQ} placeholder={tx('Client, phone or service')} /> : null}
                {q.trim() && !shown.length ? <Notice text={tx('No bookings match “{q}”.', { q: q.trim() })} tone="info" /> : null}
                {shown.map((a) => (
                    <Pressable key={a.id} onPress={() => setOpenId(a.id)} style={[{ flexDirection: 'row', gap: 12, padding: 12, borderRadius: 16, borderWidth: 1, borderColor: border, backgroundColor: theme.panel }, cardShadow]}>
                        <View style={{ width: 62, alignItems: 'center' }}>
                            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15 }}>{timeLabel(a.starts_at)}</Text>
                            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>{minutesLabel(a.duration_minutes)}</Text>
                            {scope !== 'day' ? <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12.5 }}>{dayLabel(a.starts_at)}</Text> : null}
                        </View>
                        <View style={{ flex: 1, gap: 3 }}>
                            <View className="flex-row items-center justify-between gap-3" style={{ gap: 6 }}>
                                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14.5 }} numberOfLines={1}>{a.customer_name}</Text>
                                <AdminBadgePill badge={{ label: APPOINTMENT_META[a.status]?.label ?? a.status, tone: APPOINTMENT_META[a.status]?.tone ?? 'neutral' }} />
                            </View>
                            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5 }} numberOfLines={1}>
                                {a.services.map((s) => s.title).join(', ')}
                                {a.vehicle_reg ? ` · ${a.vehicle_reg}` : ''}{a.stylist ? ` · ${a.stylist.name}` : ''}{a.chair ? ` · ${terms.seat} ${a.chair}` : ''}
                            </Text>
                            {a.invoice && a.status !== 'CANCELLED' ? (
                                <Text style={{ color: a.invoice.is_paid ? C.strong : C.quiet, fontFamily: theme.font.semibold, fontSize: 13 }}>
                                    {a.invoice.is_paid ? tx('Paid {total}', { total: kes(a.invoice.total) }) : tx('Due {amount_due}', { amount_due: kes(a.invoice.amount_due) })}
                                </Text>
                            ) : null}
                        </View>
                    </Pressable>
                ))}
            </ScrollView>
            {open && page ? <AppointmentSheet appointment={open} page={page} products={products} onClose={() => setOpenId(null)} onChanged={replace} /> : null}
            {booking && page ? (
                <WalkInSheet
                    page={page}
                    onClose={() => setBooking(false)}
                    onBooked={(a) => {
                        setBooking(false);
                        if (scope === 'day' && a.starts_at.slice(0, 10) === day) replace(a);
                        else void load();
                        setOpenId(a.id);
                    }}
                />
            ) : null}
        </>
    );
}

function WalkInSheet({ page, onClose, onBooked }: { page: SalonPage; onClose: () => void; onBooked: (a: Appointment) => void }) {
    const [choice, setChoice] = useState<SlotChoice | null>(null);
    const [name, setName] = useState('');
    const [phone, setPhone] = useState('');
    const [reg, setReg] = useState('');
    const [vehicle, setVehicle] = useState('');
    const needsVehicle = isVehicleType(page.salon.entity_type);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [draft] = useState(draftId);
    const book = async () => {
        if (!choice) return;
        setBusy(true);
        setError(null);
        try {
            const res: any = await salonsApi.book({ services: choice.services, starts_at: choice.starts_at, stylist: choice.stylist, customer_name: name.trim(), customer_phone: phone.trim(), vehicle_reg: needsVehicle ? reg.trim() : undefined, vehicle_desc: needsVehicle ? vehicle.trim() || undefined : undefined, draft_id: draft });
            if (isOk(res)) onBooked(res.data.appointment);
            else setError(errorText(res, tx("Could not book.")));
        } catch {
            setError(tx('Could not reach the server.'));
        } finally {
            setBusy(false);
        }
    };
    return (
        <AdminSheet visible onClose={onClose} title={tx('Book a client')} subtitle={tx('Walk-in or phone booking')} icon="calendar-outline" width={600}>
            <View style={{ gap: 12 }}>
                <CustomTextField label={tx('Client\'s name')} value={name} onChangeText={setName} placeholder={tx('e.g. Brian')} />
                <CustomTextField label={tx('Phone (optional)')} value={phone} onChangeText={setPhone} placeholder="0712345678" keyboardType="phone-pad" />
                {needsVehicle ? (
                    <>
                        <CustomTextField label={tx('Vehicle registration')} required value={reg} onChangeText={(t) => setReg(t.toUpperCase())} autoCapitalize="characters" placeholder={tx('KDA 123A')} />
                        <CustomTextField label={tx('Make & model (optional)')} value={vehicle} onChangeText={setVehicle} placeholder={tx('e.g. Toyota Axio, silver')} />
                    </>
                ) : null}
                <SlotPicker salon={page.salon.id} services={page.services} stylists={page.stylists} settings={page.settings} staff value={choice} onChange={setChoice} />
                {error ? <Notice text={error} /> : null}
                <SheetButton
                    label={choice ? tx('Book {timeLabel} · {price}', { timeLabel: timeLabel(choice.starts_at), price: kes(choice.price) }) : tx('Pick services and a time')}
                    icon="checkmark"
                    disabled={!choice || name.trim().length < 2 || (needsVehicle && reg.trim().length < 4)}
                    loading={busy}
                    onPress={() => void book()}
                />
            </View>
        </AdminSheet>
    );
}

function AppointmentSheet({ appointment: a, page, products, onClose, onChanged }: { appointment: Appointment; page: SalonPage; products: SalonProduct[]; onClose: () => void; onChanged: (a: Appointment) => void }) {
    const { theme } = useListTokens();
    const [busy, setBusy] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [moving, setMoving] = useState(false);
    const [choice, setChoice] = useState<SlotChoice | null>(null);

    const act = async (key: string, fn: () => Promise<any>, after?: () => void) => {
        setBusy(key);
        setError(null);
        try {
            const res: any = await fn();
            if (isOk(res)) {
                onChanged(res.data.appointment);
                after?.();
            } else setError(errorText(res, tx("That did not work.")));
        } catch {
            setError(tx('Could not reach the server.'));
        } finally {
            setBusy(null);
        }
    };
    const move = (status: AppointmentStatus, label: string, icon: any, variant: 'primary' | 'secondary' | 'danger' = 'primary', disabled = false) => (
        <SheetButton key={status} label={label} icon={icon} variant={variant} loading={busy === status} disabled={disabled || (!!busy && busy !== status)} onPress={() => void act(status, () => salonsApi.updateAppointment(a.id, status))} />
    );
    const due = Number(a.invoice?.amount_due ?? 0);
    const live = ['BOOKED', 'CONFIRMED', 'IN_SERVICE'].includes(a.status);
    const terms = salonTerms(page.salon.entity_type);

    return (
        <AdminSheet visible onClose={onClose} title={a.customer_name} subtitle={`${dayLabel(a.starts_at)} · ${timeLabel(a.starts_at)}–${timeLabel(a.ends_at)} · ${a.reference}`} icon="cut-outline" width={600}>
            <View style={{ gap: 14 }}>
                <View className="flex-row flex-wrap" style={{ gap: 6 }}>
                    <AdminBadgePill badge={{ label: APPOINTMENT_META[a.status]?.label ?? a.status, tone: APPOINTMENT_META[a.status]?.tone ?? 'neutral' }} />
                    <AdminBadgePill badge={{ label: a.origin === 'STAFF' ? tx('Booked at the shop') : tx('Booked in the app'), tone: 'neutral' }} />
                    {a.stylist ? <AdminBadgePill badge={{ label: a.stylist.name, tone: 'neutral', icon: 'person-outline' }} /> : null}
                    {a.chair ? <AdminBadgePill badge={{ label: `${terms.seat} ${a.chair}`, tone: 'neutral', icon: 'easel-outline' }} /> : null}
                    {a.vehicle_reg ? <AdminBadgePill badge={{ label: [a.vehicle_reg, a.vehicle_desc].filter(Boolean).join(' · '), tone: 'info', icon: 'car-outline' }} /> : null}
                    {a.reschedule_count ? <AdminBadgePill badge={{ label: tx('Moved {reschedule_count}×', { reschedule_count: a.reschedule_count }), tone: 'warning' }} /> : null}
                </View>
                {a.customer_phone ? <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 14 }}>{tx('Phone: {customer_phone}', { customer_phone: a.customer_phone })}</Text> : null}
                {a.notes ? <Text style={{ color: theme.text, fontFamily: theme.font.medium, fontSize: 14 }}>{tx('Notes: {notes}', { notes: a.notes })}</Text> : null}

                {a.invoice ? <StaffBill invoice={a.invoice} products={products} services={page.services} canAdd={live} onChanged={(inv) => onChanged({ ...a, invoice: inv })} /> : null}

                {moving ? (
                    <View style={{ gap: 10 }}>
                        <SlotPicker
                            salon={page.salon.id}
                            services={page.services}
                            stylists={page.stylists}
                            settings={page.settings}
                            fixedServices={a.services.map((s) => s.id).filter(Boolean) as string[]}
                            initialStylist={a.stylist?.id ?? null}
                            appointment={a.id}
                            staff
                            value={choice}
                            onChange={setChoice}
                        />
                        <SheetButton
                            label={choice ? tx('Move to {dayLabel} {timeLabel}', { dayLabel: dayLabel(choice.starts_at), timeLabel: timeLabel(choice.starts_at) }) : tx('Pick a new time')}
                            icon="swap-horizontal"
                            disabled={!choice}
                            loading={busy === 'move'}
                            onPress={() => choice && void act('move', () => salonsApi.reschedule(a.id, choice.starts_at, choice.stylist), () => setMoving(false))}
                        />
                        <SheetButton label={tx('Keep the current time')} variant="ghost" onPress={() => setMoving(false)} />
                    </View>
                ) : null}

                {error ? <Notice text={error} /> : null}

                {!moving ? (
                    <View style={{ gap: 8 }}>
                        {a.status === 'BOOKED' ? move('CONFIRMED', 'Confirm', 'checkmark-done-outline') : null}
                        {a.status === 'BOOKED' || a.status === 'CONFIRMED' ? move('IN_SERVICE', terms.vehicle ? tx("Vehicle is {value}", { value: terms.inService.toLowerCase() }) : tx("Client is in the chair"), terms.vehicle ? 'car-outline' : 'cut-outline', a.status === 'BOOKED' ? 'secondary' : 'primary') : null}
                        {a.status === 'IN_SERVICE' ? move('COMPLETED', due > 0 ? tx("Take {value} to finish", { value: kes(due) }) : tx("Finish visit"), 'checkmark-circle-outline', 'primary', due > 0) : null}
                        {a.status === 'BOOKED' || a.status === 'CONFIRMED' ? <SheetButton label={tx('Move to another time')} icon="calendar-outline" variant="secondary" onPress={() => setMoving(true)} /> : null}
                        {a.status === 'BOOKED' || a.status === 'CONFIRMED' ? (
                            <View className="flex-row" style={{ gap: 8 }}>
                                <View style={{ flex: 1 }}>{move('NO_SHOW', tx("No show"), 'eye-off-outline', 'secondary')}</View>
                                <View style={{ flex: 1 }}>{move('CANCELLED', 'Cancel', 'close-circle-outline', 'danger')}</View>
                            </View>
                        ) : null}
                    </View>
                ) : null}
            </View>
        </AdminSheet>
    );
}
