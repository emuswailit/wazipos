// components/salons/MyAppointments.tsx
//
// A client's barbershop / salon visits: what's coming and what's past. Move a
// visit to another free time, cancel it (unpaid), or pay the bill by mobile money.

import { C } from '@/utils/looks';
import salonsApi, { APPOINTMENT_META, dayLabel, errorText, isOk, kes, minutesLabel, timeLabel, type Appointment, type SalonPage } from '@/api/salonsApi';
import { AdminBadgePill, AdminSheet, SearchField, SheetButton, useListTokens, useTextFilter } from '@/components/common/listScreen';
import { Pressable } from '@/components/common/StablePressable';
import { useAuth } from '@/context/AuthContext';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useRouter } from 'expo-router';
import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, ScrollView, Text, View } from 'react-native';

import { InvoicePayment, InvoiceView, Notice } from './shared';
import SlotPicker, { type SlotChoice } from './SlotPicker';
import { t } from '@/utils/i18n';

const LIVE = ['BOOKED', 'CONFIRMED', 'IN_SERVICE'];

export default function MyAppointments() {
    const { theme, border, cardShadow } = useListTokens();
    const router = useRouter();
    const [rows, setRows] = useState<Appointment[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [openId, setOpenId] = useState<string | null>(null);
    const [q, setQ] = useState('');

    const load = useCallback(async () => {
        try {
            const res: any = await salonsApi.mine();
            if (isOk(res)) {
                setRows(res.data.appointments ?? []);
                setError(null);
            } else setError(errorText(res, t("Could not load your visits.")));
        } catch {
            setError(t('Could not reach the server.'));
        } finally {
            setLoading(false);
        }
    }, []);
    useFocusEffect(
        useCallback(() => {
            void load();
        }, [load]),
    );

    const replace = (a: Appointment) => setRows((p) => p.map((x) => (x.id === a.id ? a : x)));
    const matching = useTextFilter(rows, q, (a) => [a.salon_title, a.services.map((s) => s.title).join(' '), a.stylist?.name, a.vehicle_reg, APPOINTMENT_META[a.status]?.label ?? a.status_label, dayLabel(a.starts_at)]);
    const upcoming = matching.filter((a) => LIVE.includes(a.status)).sort((a, b) => a.starts_at.localeCompare(b.starts_at));
    const past = matching.filter((a) => !LIVE.includes(a.status));
    const open = rows.find((a) => a.id === openId) ?? null;

    const card = (a: Appointment) => (
        <Pressable key={a.id} onPress={() => setOpenId(a.id)} style={[{ padding: 14, borderRadius: 18, borderWidth: 1, borderColor: border, backgroundColor: theme.panel, gap: 6 }, cardShadow]}>
            <View className="flex-row items-center justify-between gap-3" style={{ gap: 8 }}>
                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15 }} numberOfLines={1}>{a.salon_title}</Text>
                <AdminBadgePill badge={{ label: APPOINTMENT_META[a.status]?.label ?? a.status_label, tone: APPOINTMENT_META[a.status]?.tone ?? 'neutral' }} />
            </View>
            <Text style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 14.5 }}>
                {dayLabel(a.starts_at)} · {timeLabel(a.starts_at)}–{timeLabel(a.ends_at)}
            </Text>
            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5 }} numberOfLines={1}>
                {a.services.map((s) => s.title).join(', ')}
                {a.stylist ? ` · ${a.stylist.name}` : ''}
                {a.vehicle_reg ? ` · ${a.vehicle_reg}` : ''}
            </Text>
            {a.invoice && a.status !== 'CANCELLED' ? (
                <Text style={{ color: a.invoice.is_paid ? C.strong : C.quiet, fontFamily: theme.font.bold, fontSize: 13.5 }}>
                    {a.invoice.is_paid ? t('Paid {total}', { total: kes(a.invoice.total) }) : t('{amount_due} to pay', { amount_due: kes(a.invoice.amount_due) })}
                </Text>
            ) : null}
        </Pressable>
    );

    return (
        <>
            <ScrollView style={{ flex: 1, backgroundColor: theme.background }} contentContainerStyle={{ padding: 14, gap: 12, maxWidth: 760, width: '100%', alignSelf: 'center' }}>
                <View className="flex-row items-center justify-between gap-3">
                    <Text style={{ flexShrink: 1, color: theme.text, fontFamily: theme.font.bold, fontSize: 22 }}>{t('My appointments')}</Text>
                    <Pressable onPress={() => router.push('/salons' as any)} style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                        <Ionicons name="add-circle-outline" size={18} color={theme.primary} />
                        <Text style={{ color: theme.primary, fontFamily: theme.font.semibold, fontSize: 14 }}>{t('Book')}</Text>
                    </Pressable>
                </View>
                {loading ? <ActivityIndicator color={theme.primary} /> : null}
                {error ? <Notice text={error} /> : null}
                {!loading && !rows.length && !error ? <Notice text={t('No bookings yet. Book a barber, salon, garage or car wash near you.')} tone="info" /> : null}
                {rows.length ? <SearchField variant="mobile" value={q} onChangeText={setQ} placeholder={t('Place, service or day')} /> : null}
                {rows.length && q.trim() && !matching.length ? <Notice text={t('No bookings match “{q}”.', { q: q.trim() })} tone="info" /> : null}
                {upcoming.length ? <Text style={{ color: theme.textDark, fontFamily: theme.font.bold, fontSize: 13, letterSpacing: 0.6 }}>{t('COMING UP')}</Text> : null}
                {upcoming.map(card)}
                {past.length ? <Text style={{ color: theme.textDark, fontFamily: theme.font.bold, fontSize: 13, letterSpacing: 0.6, marginTop: 6 }}>{t('PAST')}</Text> : null}
                {past.map(card)}
            </ScrollView>
            {open ? <VisitSheet appointment={open} onClose={() => setOpenId(null)} onChanged={replace} /> : null}
        </>
    );
}

function VisitSheet({ appointment: a, onClose, onChanged }: { appointment: Appointment; onClose: () => void; onChanged: (a: Appointment) => void }) {
    const { theme } = useListTokens();
    const { user } = useAuth() as any;
    const [moving, setMoving] = useState(false);
    const [page, setPage] = useState<SalonPage | null>(null);
    const [choice, setChoice] = useState<SlotChoice | null>(null);
    const [busy, setBusy] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        if (moving && !page) {
            salonsApi.page(a.salon).then((res: any) => (isOk(res) ? setPage(res.data.salon) : setError(errorText(res, t("Could not load free times.")))));
        }
    }, [moving, page, a.salon]);

    const act = async (key: string, fn: () => Promise<any>, after?: () => void) => {
        setBusy(key);
        setError(null);
        try {
            const res: any = await fn();
            if (isOk(res)) {
                onChanged(res.data.appointment);
                after?.();
            } else setError(errorText(res, t("That did not work.")));
        } catch {
            setError(t('Could not reach the server.'));
        } finally {
            setBusy(null);
        }
    };
    const unpaid = !!a.invoice && Number(a.invoice.paid) <= 0;

    return (
        <AdminSheet visible onClose={onClose} title={a.salon_title || t('Visit')} subtitle={`${dayLabel(a.starts_at)} · ${timeLabel(a.starts_at)} · ${a.reference}`} icon="cut-outline" width={560}>
            <View style={{ gap: 14 }}>
                <View className="flex-row flex-wrap" style={{ gap: 6 }}>
                    <AdminBadgePill badge={{ label: APPOINTMENT_META[a.status]?.label ?? a.status_label, tone: APPOINTMENT_META[a.status]?.tone ?? 'neutral' }} />
                    {a.stylist ? <AdminBadgePill badge={{ label: a.stylist.name, tone: 'neutral', icon: 'person-outline' }} /> : null}
                    <AdminBadgePill badge={{ label: minutesLabel(a.duration_minutes), tone: 'neutral', icon: 'time-outline' }} />
                </View>
                {a.invoice ? <InvoiceView invoice={a.invoice} /> : null}
                {a.salon_phone ? <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5 }}>{t('Questions? Call {salon_phone}', { salon_phone: a.salon_phone })}</Text> : null}

                {moving ? (
                    page ? (
                        <View style={{ gap: 10 }}>
                            <SlotPicker
                                salon={a.salon}
                                services={page.services}
                                stylists={page.stylists}
                                settings={page.settings}
                                fixedServices={a.services.map((s) => s.id).filter(Boolean) as string[]}
                                initialStylist={a.stylist?.id ?? null}
                                appointment={a.id}
                                value={choice}
                                onChange={setChoice}
                            />
                            <SheetButton
                                label={choice ? t('Move to {dayLabel} {timeLabel}', { dayLabel: dayLabel(choice.starts_at), timeLabel: timeLabel(choice.starts_at) }) : t('Pick a new time')}
                                icon="swap-horizontal"
                                disabled={!choice}
                                loading={busy === 'move'}
                                onPress={() => choice && void act('move', () => salonsApi.reschedule(a.id, choice.starts_at, choice.stylist), () => setMoving(false))}
                            />
                            <SheetButton label={t('Keep the current time')} variant="ghost" onPress={() => setMoving(false)} />
                        </View>
                    ) : (
                        <ActivityIndicator color={theme.primary} />
                    )
                ) : null}

                {error ? <Notice text={error} /> : null}

                {!moving && a.invoice && !a.invoice.is_paid && a.status !== 'CANCELLED' && a.status !== 'NO_SHOW' ? (
                    <InvoicePayment invoice={a.invoice} defaultPhone={a.customer_phone || user?.phone} onPaid={(inv) => onChanged({ ...a, invoice: inv })} />
                ) : null}

                {!moving && a.can_reschedule ? <SheetButton label={t('Move to another time')} icon="calendar-outline" variant="secondary" onPress={() => setMoving(true)} /> : null}
                {!moving && ['BOOKED', 'CONFIRMED'].includes(a.status) && unpaid ? (
                    <SheetButton label={t('Cancel visit')} icon="close-circle-outline" variant="danger" loading={busy === 'cancel'} onPress={() => void act('cancel', () => salonsApi.cancel(a.id))} />
                ) : null}
            </View>
        </AdminSheet>
    );
}
