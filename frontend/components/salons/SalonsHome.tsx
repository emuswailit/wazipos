// components/salons/SalonsHome.tsx
//
// Clients: barbershops, salons, garages and car washes near you → pick services,
// (a stylist / mechanic) and a free time → booked. Garages and car washes also ask
// for the vehicle. /salons?kind=MOTOR opens on garages and car washes. Pay now by mobile money or at the visit (one bill for the
// services and anything you buy there). Your visits: /myAppointments.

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
    const title = motor ? 'Garages & car washes' : beauty ? 'Barbers & salons' : 'Book a service';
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
            } else setError(errorText(res, 'Could not load the list.'));
        } catch {
            setError('Could not reach the server.');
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
            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5 }}>Book a free slot, move it if plans change, and pay once for everything.</Text>
            <SearchField value={q} onChangeText={setQ} placeholder="Search by name…" />
            <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                <Chip label="All" active={kind === 'ALL' || kind === 'BEAUTY' || kind === 'MOTOR'} onPress={() => setKind(motor ? 'MOTOR' : beauty ? 'BEAUTY' : 'ALL')} />
                {!motor ? (
                    <>
                        <Chip label="Barbershops" icon="cut-outline" active={kind === 'BARBERSHOP'} onPress={() => setKind('BARBERSHOP')} />
                        <Chip label="Salons" icon="sparkles-outline" active={kind === 'SALON'} onPress={() => setKind('SALON')} />
                    </>
                ) : null}
                {!beauty ? (
                    <>
                        <Chip label="Garages" icon="construct-outline" active={kind === 'GARAGE'} onPress={() => setKind('GARAGE')} />
                        <Chip label="Car washes" icon="car-outline" active={kind === 'CARWASH'} onPress={() => setKind('CARWASH')} />
                    </>
                ) : null}
            </View>
            {error ? <Notice text={error} /> : null}
            {loading ? <ActivityIndicator color={theme.primary} style={{ marginTop: 20 }} /> : null}
            {!loading && !rows.length && !error ? <Notice text="None found yet. Try another name." tone="info" /> : null}
            {rows.map((r) => (
                <Pressable key={r.id} onPress={() => setOpen(r.id)} style={[{ padding: 14, borderRadius: 18, borderWidth: 1, borderColor: border, backgroundColor: theme.panel, gap: 6 }, cardShadow]}>
                    <View className="flex-row items-center" style={{ gap: 10 }}>
                        <View style={{ width: 42, height: 42, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: `${theme.primary}14` }}>
                            <Ionicons name={salonTerms(r.entity_type).icon} size={20} color={theme.primary} />
                        </View>
                        <View style={{ flex: 1 }}>
                            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15.5 }}>{r.title}</Text>
                            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12.5 }} numberOfLines={1}>
                                {[salonTerms(r.entity_type).business, [r.building, r.road, r.town].filter(Boolean).join(', '), r.distance_km != null ? `${r.distance_km.toFixed(1)} km` : null].filter(Boolean).join(' · ')}
                            </Text>
                        </View>
                        <Ionicons name="chevron-forward" size={18} color={theme.textDark} />
                    </View>
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.semibold, fontSize: 12.5 }}>
                        {r.services ? `${r.services} services · from ${kes(r.price_from)}` : 'No services listed yet'}
                        {r.books_online ? '' : ' · call to book'}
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
            .then((res: any) => (isOk(res) ? setPage(res.data.salon) : setError(errorText(res, 'Could not open this business.'))))
            .catch(() => setError('Could not reach the server.'));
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
            else setError(errorText(res, 'Could not book.'));
        } catch {
            setError('Could not reach the server.');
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
                <View className="items-center" style={{ gap: 6, padding: 18, borderRadius: 20, backgroundColor: 'rgba(16,185,129,0.1)' }}>
                    <Ionicons name="checkmark-circle" size={40} color="#10b981" />
                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 18 }}>You're booked</Text>
                    <Text className="text-center" style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5 }}>
                        {booked.salon_title} · {dayLabel(booked.starts_at)} at {timeLabel(booked.starts_at)}
                        {booked.stylist ? ` with ${booked.stylist.name}` : ''}
                        {booked.vehicle_reg ? ` · ${booked.vehicle_reg}` : ''}
                    </Text>
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12.5 }}>Ref {booked.reference} · the {terms.business.toLowerCase()} confirms it shortly.</Text>
                </View>
                {booked.invoice ? <InvoiceView invoice={booked.invoice} /> : null}
                {booked.invoice && !booked.invoice.is_paid ? (
                    <View style={{ gap: 8 }}>
                        <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>Pay now (optional)</Text>
                        <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12.5 }}>Or pay at the visit — anything you buy there goes on the same bill.</Text>
                        <InvoicePayment invoice={booked.invoice} defaultPhone={user?.phone} onPaid={(inv) => setBooked({ ...booked, invoice: inv })} />
                    </View>
                ) : null}
                <SheetButton label="See my appointments" icon="calendar-outline" variant="secondary" onPress={() => router.push('/myAppointments' as any)} />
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
                        <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>
                            {[page.salon.building, page.salon.road, page.salon.town].filter(Boolean).join(', ')} · open {page.settings.opens_at}–{page.settings.closes_at}
                        </Text>
                        {page.settings.about ? <Text style={{ color: theme.text, fontFamily: theme.font.regular, fontSize: 13.5, marginTop: 4 }}>{page.settings.about}</Text> : null}
                    </View>
                    {!page.settings.accepts_online_booking ? (
                        <Notice text={`Not taking bookings in the app right now${page.salon.phone ? ` — call ${page.salon.phone}` : ''}.`} tone="info" />
                    ) : page.services.length === 0 ? (
                        // Free times depend on the services picked: with none listed there is nothing to book.
                        <Notice
                            text={`${page.salon.title} hasn't listed its services and prices yet, so it can't take bookings in the app${page.salon.phone ? ` — call ${page.salon.phone}` : ''}.`}
                            tone="info"
                        />
                    ) : (
                        <>
                            <SlotPicker salon={page.salon.id} services={page.services} stylists={page.stylists} settings={page.settings} value={choice} onChange={setChoice} />
                            {needsVehicle ? (
                                <View className="flex-row" style={{ gap: 10 }}>
                                    <View style={{ flex: 1 }}>
                                        <CustomTextField label="Vehicle registration" required value={reg} onChangeText={(t) => setReg(t.toUpperCase())} autoCapitalize="characters" placeholder="KDA 123A" />
                                    </View>
                                    <View style={{ flex: 1.3 }}>
                                        <CustomTextField label="Make & model (optional)" value={vehicle} onChangeText={setVehicle} placeholder="e.g. Toyota Axio, silver" />
                                    </View>
                                </View>
                            ) : null}
                            <CustomTextField
                                label={`Anything the ${terms.attendant.toLowerCase()} should know? (optional)`}
                                value={notes}
                                onChangeText={setNotes}
                                placeholder={terms.business === 'Garage' ? 'e.g. Squeaking brakes, service due at 60,000 km' : needsVehicle ? 'e.g. Interior too, no wax' : 'e.g. Short on the sides'}
                            />
                            {error ? <Notice text={error} /> : null}
                            <View style={{ padding: 12, borderRadius: 16, borderWidth: 1, borderColor: border, gap: 10 }}>
                                <Text style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 13.5 }}>
                                    {choice ? `${dayLabel(choice.starts_at)} at ${timeLabel(choice.starts_at)} · ${kes(choice.price)}` : 'Pick services and a time'}
                                </Text>
                                <SheetButton label="Book" icon="calendar" loading={busy} loadingLabel="Booking…" disabled={!choice || (needsVehicle && reg.trim().length < 4)} onPress={() => void book()} />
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
