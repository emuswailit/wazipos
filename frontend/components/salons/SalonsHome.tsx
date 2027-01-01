// components/salons/SalonsHome.tsx
//
// Clients: barbershops, salons, garages and car washes near you → pick services,
// (a stylist / mechanic) and a free time → booked. Garages and car washes also ask
// for the vehicle. /salons?kind=MOTOR opens on garages and car washes. Pay now by mobile money or at the visit (one bill for the
// services and anything you buy there). Your visits: /myAppointments.

import { C } from '@/utils/looks';
import FollowButton from '@/components/broadcasts/FollowButton';
import salonsApi, { dayLabel, draftId, errorText, isOk, isVehicleType, kes, salonTerms, timeLabel, type Appointment, type SalonKind, type SalonPage, type SalonSummaryRow } from '@/api/salonsApi';
import { CustomTextField } from '@/components/common/CustomTextField';
import { SearchField, SheetButton, useListTokens } from '@/components/common/listScreen';
import { Pressable } from '@/components/common/StablePressable';
import { useAuth } from '@/context/AuthContext';
import { Ionicons } from '@expo/vector-icons';
import * as Location from 'expo-location';
import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, ScrollView, Text, View } from 'react-native';

import { Chip, InvoicePayment, InvoiceView, Notice } from './shared';
import SlotPicker, { type SlotChoice } from './SlotPicker';
import { t as tx } from '@/utils/i18n';

type Kind = 'ALL' | SalonKind;
const KINDS: Kind[] = ['ALL', 'BEAUTY', 'MOTOR', 'BARBERSHOP', 'SALON', 'GARAGE', 'CARWASH'];

export default function SalonsHome() {
    const { theme, border, cardShadow } = useListTokens();
    // ?salon=<id>: opened from the home page search ("shave") straight onto that business.
    const params = useLocalSearchParams<{ kind?: string; salon?: string }>();
    const initial = String(params.kind ?? '').toUpperCase() as Kind;
    const [kind, setKind] = useState<Kind>(KINDS.includes(initial) ? initial : 'ALL');
    const motor = kind === 'MOTOR' || kind === 'GARAGE' || kind === 'CARWASH';
    const beauty = kind === 'BEAUTY' || kind === 'BARBERSHOP' || kind === 'SALON';
    const title = motor ? tx('Garages & car washes') : beauty ? tx('Barbers & salons') : tx('Book a service');
    const [q, setQ] = useState('');
    const [rows, setRows] = useState<SalonSummaryRow[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [here, setHere] = useState<{ lat: number; lng: number } | null>(null);
    const [open, setOpen] = useState<string | null>(params.salon ? String(params.salon) : null);

    useEffect(() => {
        (async () => {
            try {
                const { status } = await Location.getForegroundPermissionsAsync();
                if (status === 'granted') {
                    const p = await Location.getLastKnownPositionAsync();
                    if (p) setHere({ lat: p.coords.latitude, lng: p.coords.longitude });
                }
            } catch {
                /* distance is optional */
            }
        })();
    }, []);

    const load = useCallback(async () => {
        setLoading(true);
        try {
            const res: any = await salonsApi.find(kind === 'ALL' ? undefined : kind, q.trim() || undefined, here?.lat, here?.lng);
            if (isOk(res)) {
                setRows(res.data.salons ?? []);
                setError(null);
            } else setError(errorText(res, tx("Could not load the list.")));
        } catch {
            setError(tx('Could not reach the server.'));
        } finally {
            setLoading(false);
        }
    }, [kind, q, here]);
    useEffect(() => {
        const t = setTimeout(load, 300);
        return () => clearTimeout(t);
    }, [load]);

    if (open) return <SalonBooking salonId={open} backLabel={title} onBack={() => setOpen(null)} />;

    return (
        <ScrollView style={{ flex: 1, backgroundColor: theme.background }} contentContainerStyle={{ padding: 14, gap: 12, maxWidth: 900, width: '100%', alignSelf: 'center' }}>
            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 22 }}>{title}</Text>
            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 14.5 }}>{tx('Book a free slot, move it if plans change, and pay once for everything.')}</Text>
            <SearchField value={q} onChangeText={setQ} placeholder={tx('Search by name…')} />
            <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                <Chip label={tx('All')} active={kind === 'ALL' || kind === 'BEAUTY' || kind === 'MOTOR'} onPress={() => setKind(motor ? 'MOTOR' : beauty ? 'BEAUTY' : 'ALL')} />
                {!motor ? (
                    <>
                        <Chip label={tx('Barbershops')} icon="cut-outline" active={kind === 'BARBERSHOP'} onPress={() => setKind('BARBERSHOP')} />
                        <Chip label={tx('Salons')} icon="sparkles-outline" active={kind === 'SALON'} onPress={() => setKind('SALON')} />
                    </>
                ) : null}
                {!beauty ? (
                    <>
                        <Chip label={tx('Garages')} icon="construct-outline" active={kind === 'GARAGE'} onPress={() => setKind('GARAGE')} />
                        <Chip label={tx('Car washes')} icon="car-outline" active={kind === 'CARWASH'} onPress={() => setKind('CARWASH')} />
                    </>
                ) : null}
            </View>
            {error ? <Notice text={error} /> : null}
            {loading ? <ActivityIndicator color={theme.primary} style={{ marginTop: 20 }} /> : null}
            {!loading && !rows.length && !error ? <Notice text={tx('None found yet. Try another name.')} tone="info" /> : null}
            {rows.map((r) => (
                <Pressable key={r.id} onPress={() => setOpen(r.id)} style={[{ padding: 14, borderRadius: 18, borderWidth: 1, borderColor: border, backgroundColor: theme.panel, gap: 6 }, cardShadow]}>
                    <View className="flex-row items-center" style={{ gap: 10 }}>
                        <View style={{ width: 42, height: 42, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: `${theme.primary}14` }}>
                            <Ionicons name={salonTerms(r.entity_type).icon} size={20} color={theme.primary} />
                        </View>
                        <View style={{ flex: 1 }}>
                            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15.5 }}>{r.title}</Text>
                            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5 }} numberOfLines={1}>
                                {[salonTerms(r.entity_type).business, [r.building, r.road, r.town].filter(Boolean).join(', '), r.distance_km != null ? `${r.distance_km.toFixed(1)} km` : null].filter(Boolean).join(' · ')}
                            </Text>
                        </View>
                        <Ionicons name="chevron-forward" size={18} color={theme.textDark} />
                    </View>
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.semibold, fontSize: 13.5 }}>
                        {r.services ? tx('{services} services · from {price_from}', { services: r.services, price_from: kes(r.price_from) }) : tx('No services listed yet')}
                        {r.books_online ? '' : tx(' · call to book')}
                    </Text>
                </Pressable>
            ))}
        </ScrollView>
    );
}

/** One salon: pick services + time, book, optionally pay now. */
export function SalonBooking({ salonId, onBack, backLabel = 'Back' }: { salonId: string; onBack: () => void; backLabel?: string }) {
    const { theme, border } = useListTokens();
    const { user } = useAuth() as any;
    const router = useRouter();
    const [page, setPage] = useState<SalonPage | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [choice, setChoice] = useState<SlotChoice | null>(null);
    const [notes, setNotes] = useState('');
    const [reg, setReg] = useState('');
    const [vehicle, setVehicle] = useState('');
    const [busy, setBusy] = useState(false);
    const [booked, setBooked] = useState<Appointment | null>(null);
    const [draft] = useState(draftId);

    useEffect(() => {
        salonsApi
            .page(salonId)
            .then((res: any) => (isOk(res) ? setPage(res.data.salon) : setError(errorText(res, tx("Could not open this business.")))))
            .catch(() => setError(tx('Could not reach the server.')));
    }, [salonId]);

    const book = async () => {
        if (!choice) return;
        setBusy(true);
        setError(null);
        try {
            const res: any = await salonsApi.book({
                salon: salonId, services: choice.services, starts_at: choice.starts_at, stylist: choice.stylist, notes: notes.trim() || undefined,
                vehicle_reg: needsVehicle ? reg.trim() : undefined, vehicle_desc: needsVehicle ? vehicle.trim() || undefined : undefined, draft_id: draft,
            });
            if (isOk(res)) setBooked(res.data.appointment);
            else setError(errorText(res, tx("Could not book.")));
        } catch {
            setError(tx('Could not reach the server.'));
        } finally {
            setBusy(false);
        }
    };

    const terms = salonTerms(page?.salon.entity_type);
    const needsVehicle = isVehicleType(page?.salon.entity_type);

    const header = (
        <Pressable onPress={onBack} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Ionicons name="chevron-back" size={18} color={theme.primary} />
            <Text style={{ color: theme.primary, fontFamily: theme.font.semibold, fontSize: 14 }}>{backLabel}</Text>
        </Pressable>
    );

    if (booked) {
        return (
            <ScrollView style={{ flex: 1, backgroundColor: theme.background }} contentContainerStyle={{ padding: 14, gap: 14, maxWidth: 640, width: '100%', alignSelf: 'center' }}>
                {header}
                <View className="items-center" style={{ gap: 6, padding: 18, borderRadius: 20, backgroundColor: C.a(C.strong, 0.1) }}>
                    <Ionicons name="checkmark-circle" size={40} color={C.strong} />
                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 18 }}>{tx('You\'re booked')}</Text>
                    <Text className="text-center" style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 14.5 }}>{tx('{salon_title} · {dayLabel} at {timeLabel}', { salon_title: booked.salon_title, dayLabel: dayLabel(booked.starts_at), timeLabel: timeLabel(booked.starts_at) })}
                        {booked.stylist ? tx(' with {name}', { name: booked.stylist.name }) : ''}
                        {booked.vehicle_reg ? ` · ${booked.vehicle_reg}` : ''}
                    </Text>
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5 }}>{tx('Ref {reference} · the {business} confirms it shortly.', { reference: booked.reference, business: terms.business.toLowerCase() })}</Text>
                </View>
                {booked.invoice ? <InvoiceView invoice={booked.invoice} /> : null}
                {booked.invoice && !booked.invoice.is_paid ? (
                    <View style={{ gap: 8 }}>
                        <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{tx('Pay now (optional)')}</Text>
                        <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5 }}>{tx('Or pay at the visit — anything you buy there goes on the same bill.')}</Text>
                        <InvoicePayment invoice={booked.invoice} defaultPhone={user?.phone} onPaid={(inv) => setBooked({ ...booked, invoice: inv })} />
                    </View>
                ) : null}
                <SheetButton label={tx('See my appointments')} icon="calendar-outline" variant="secondary" onPress={() => router.push('/myAppointments' as any)} />
            </ScrollView>
        );
    }

    return (
        <ScrollView style={{ flex: 1, backgroundColor: theme.background }} contentContainerStyle={{ padding: 14, gap: 14, maxWidth: 640, width: '100%', alignSelf: 'center' }}>
            {header}
            {!page && !error ? <ActivityIndicator color={theme.primary} /> : null}
            {page ? (
                <>
                    <View style={{ gap: 4 }}>
                        <View className="flex-row items-center" style={{ gap: 10 }}>
                            <Text style={{ flex: 1, color: theme.text, fontFamily: theme.font.bold, fontSize: 22 }}>{page.salon.title}</Text>
                            <FollowButton entityId={String(page.salon.id)} entityTitle={page.salon.title} source="salon_page" compact />
                        </View>
                        <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 14 }}>{tx('{filter} · open {opens_at}–{closes_at}', { filter: [page.salon.building, page.salon.road, page.salon.town].filter(Boolean).join(', '), opens_at: page.settings.opens_at, closes_at: page.settings.closes_at })}
                        </Text>
                        {page.settings.about ? <Text style={{ color: theme.text, fontFamily: theme.font.regular, fontSize: 14.5, marginTop: 4 }}>{page.settings.about}</Text> : null}
                    </View>
                    {!page.settings.accepts_online_booking ? (
                        <Notice text={tx('Not taking bookings in the app right now{value}.', { value: page.salon.phone ? ` — call ${page.salon.phone}` : '' })} tone="info" />
                    ) : page.services.length === 0 ? (
                        // Free times depend on the services picked: with none listed there is nothing to book.
                        <Notice
                            text={tx('{title} hasn\'t listed its services and prices yet, so it can\'t take bookings in the app{value}.', { title: page.salon.title, value: page.salon.phone ? ` — call ${page.salon.phone}` : '' })}
                            tone="info"
                        />
                    ) : (
                        <>
                            <SlotPicker salon={page.salon.id} services={page.services} stylists={page.stylists} settings={page.settings} value={choice} onChange={setChoice} />
                            {needsVehicle ? (
                                <View className="flex-row" style={{ gap: 10 }}>
                                    <View style={{ flex: 1 }}>
                                        <CustomTextField label={tx('Vehicle registration')} required value={reg} onChangeText={(t) => setReg(t.toUpperCase())} autoCapitalize="characters" placeholder={tx('KDA 123A')} />
                                    </View>
                                    <View style={{ flex: 1.3 }}>
                                        <CustomTextField label={tx('Make & model (optional)')} value={vehicle} onChangeText={setVehicle} placeholder={tx('e.g. Toyota Axio, silver')} />
                                    </View>
                                </View>
                            ) : null}
                            <CustomTextField
                                label={tx('Anything the {attendant} should know? (optional)', { attendant: terms.attendant.toLowerCase() })}
                                value={notes}
                                onChangeText={setNotes}
                                placeholder={terms.business === 'Garage' ? tx('e.g. Squeaking brakes, service due at 60,000 km') : needsVehicle ? tx('e.g. Interior too, no wax') : tx('e.g. Short on the sides')}
                            />
                            {error ? <Notice text={error} /> : null}
                            <View style={{ padding: 12, borderRadius: 16, borderWidth: 1, borderColor: border, gap: 10 }}>
                                <Text style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 14.5 }}>
                                    {choice ? tx('{dayLabel} at {timeLabel} · {price}', { dayLabel: dayLabel(choice.starts_at), timeLabel: timeLabel(choice.starts_at), price: kes(choice.price) }) : tx('Pick services and a time')}
                                </Text>
                                <SheetButton label={tx('Book')} icon="calendar" loading={busy} loadingLabel={tx('Booking…')} disabled={!choice || (needsVehicle && reg.trim().length < 4)} onPress={() => void book()} />
                            </View>
                        </>
                    )}
                </>
            ) : error ? (
                <Notice text={error} />
            ) : null}
        </ScrollView>
    );
}
