// components/transport/CrewDesk.tsx
//
// Crew desk (/crewDesk): for drivers, conductors, boda riders and vehicle owners of the
// sacco / transport company they are signed in to (backend GetCrewDesk):
//   - each matatu they drive, conduct or own (MatatuDesk.tsx): the trip with its origin,
//     destination and fare, the paybill passengers pay to, and the fares coming in
//   - a trip on a saved route sells tickets to its stops (SellSheet: cash or an M-Pesa prompt)
//   - owners: the vehicle wallet's balance and payouts (M-Pesa, Airtel, bank, till, paybill),
//     each released with the OTP JamboPay SMSes to the wallet holder
//   - boda riders: sacco dues, paid from their own WaziPOS wallet with an OTP
// Backend: transport/utils/console.crew_desk, trip_utils, transport_utils.create_batched_tickets,
// vehicle_money.py.

import { C } from '@/utils/looks';
import transportApi, { errorOf, isOk, ksh, personnelLabel, SLOT_LABEL, type BodaDue, type DeskVehicle, type Fare, type PayoutChannel } from '@/api/transportApi';
// REPLACED 2026-12-31 (matatu flow): earlier code, kept for reference
// import { AdminFormSheet, ChoiceChips, EmptyState, FormRow, FormSection, SheetButton, StatChip, useListTokens } from '@/components/common/listScreen';
import { AdminFormSheet, ChoiceChips, EmptyState, FormRow, FormSection, SheetButton, useListTokens } from '@/components/common/listScreen';
import { CustomTextField } from '@/components/common/CustomTextField';
import { useAlert } from '@/components/common/AlertProvider';
import { useTakesMobileMoney } from '@/hooks/useStaffPaymentMethods';
import { useRouter } from 'expo-router';
import React, { useState } from 'react';
import { RefreshControl, ScrollView, Text, View } from 'react-native';
// REPLACED 2026-12-31 (matatu flow): earlier code, kept for reference
// import { StartTripSheet } from './Trips';
import MatatuDesk from './MatatuDesk';
import { Card, Muted, PickList, Pill, Status, useFields, useLoad, useSubmit } from './ui';
import { t } from '@/utils/i18n';

// REPLACED 2026-12-31 (matatu flow): earlier code, kept for reference
// const DRIVING = ['driver', 'standby_driver', 'conductor', 'standby_conductor'];
const TOWN = ['Bodaboda', 'Tuktuk'];

// REPLACED 2026-12-31 (matatu flow): earlier code, kept for reference
// export default function CrewDesk() {
//     const { theme } = useListTokens();
//     const router = useRouter();
//     const alert = useAlert();
//     const { data, error, loading, reload } = useLoad(async () => {
//         const desk = await transportApi.crewDesk();
//         const boda = desk.vehicles.some((v) => v.vehicle_type === 'Bodaboda') ? await transportApi.bodaDues().catch(() => null) : null;
//         return { desk, boda };
//     });
//     const [trip, setTrip] = useState<DeskVehicle | null>(null);
//     const [sell, setSell] = useState<DeskVehicle | null>(null);
//     const [payout, setPayout] = useState<DeskVehicle | null>(null);
//     const [due, setDue] = useState<BodaDue | null>(null);
//     const [balances, setBalances] = useState<Record<string, string>>({});
//
//     const closeTrip = async (v: DeskVehicle) => {
//         if (!v.current_trip) return;
//         try {
//             await transportApi.saveTrip({ trip_id: v.current_trip.id, is_active: 'false' });
//         } catch (e: any) {
//             alert(t('Trip not closed'), e?.message, undefined, 'danger');
//         }
//         void reload();
//     };
//     const balance = async (v: DeskVehicle) => {
//         try {
//             const b = await transportApi.walletBalance(v.registration);
//             setBalances((x) => ({ ...x, [v.id]: b.balance }));
//         } catch (e: any) {
//             alert(t('Balance'), e?.message, undefined, 'danger');
//         }
//     };
//     const openWallet = async (v: DeskVehicle) => {
//         try {
//             await transportApi.openVehicleWallet(v.id);
//         } catch (e: any) {
//             alert(t('Wallet not opened'), e?.message, undefined, 'danger');
//         }
//         void reload();
//     };
//
//     const desk = data?.desk;
//     return (
//         <ScrollView
//             style={{ flex: 1, backgroundColor: theme.background }}
//             contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: 48, maxWidth: 900, width: '100%', alignSelf: 'center' }}
//             refreshControl={<RefreshControl refreshing={loading && !!data} onRefresh={reload} />}
//         >
//             <View style={{ gap: 4 }}>
//                 <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 22 }}>{t('Crew desk')}</Text>
//                 <Muted>
//                     {desk?.entity ? `${desk.entity.title}${desk.personnel ? ` · ${personnelLabel(desk.personnel.personnel_type)}` : ''}` : t('Your vehicles, trips, tickets and wallet.')}
//                 </Muted>
//             </View>
//             <Status error={error} loading={loading && !data} />
//             {desk && !desk.entity ? <EmptyState icon="bus-outline" title={t('Sign in to your sacco')} message={t('Switch to the sacco or transport company you work for (My businesses).')} /> : null}
//             {desk?.entity && !desk.personnel ? (
//                 <EmptyState
//                     icon="person-outline"
//                     title={t('You’re not on the crew list')}
//                     message={desk.is_operator ? t('You run this business: manage it from the Transport console.') : t('Ask {title}’s admin to add you (Team → Add a person).', { title: desk.entity.title })}
//                     actionLabel={desk.is_operator ? t('Open Transport console') : undefined}
//                     onAction={desk.is_operator ? () => router.push('/transport' as any) : undefined}
//                 />
//             ) : null}
//             {desk?.personnel && !desk.personnel.is_active ? <Card tint="#f59e0b" title={t('Your crew record is inactive')} sub={t('Ask your admin to make it active before you sell tickets.')} /> : null}
//             {desk?.personnel && !desk.vehicles.length ? <EmptyState icon="car-outline" title={t('No vehicle yet')} message={t('Your admin puts you on a vehicle (Vehicles → Crew).')} /> : null}
//
//             {desk?.vehicles.map((v) => {
//                 const crewed = v.my_roles.some((r) => DRIVING.includes(r));
//                 const owner = v.my_roles.includes('administrator');
//                 const town = TOWN.includes(v.vehicle_type ?? '');
//                 return (
//                     <Card key={v.id} title={`${v.registration}${v.title ? ` · ${v.title}` : ''}`} sub={[v.vehicle_type, v.my_roles.map((r) => SLOT_LABEL[r]).join(', ')].filter(Boolean).join(' · ')}>
//                         {!town ? (
//                             v.current_trip ? (
//                                 <View style={{ gap: 8 }}>
//                                     <View className="flex-row flex-wrap items-center" style={{ gap: 8 }}>
//                                         <Pill label={t('Trip open')} color="#10b981" />
//                                         <Muted>{t('{route_title} · left {departure_date} {departure_time}', { route_title: v.current_trip.route_title, departure_date: v.current_trip.departure_date, departure_time: v.current_trip.departure_time })}
//                                         </Muted>
//                                     </View>
//                                     {crewed ? (
//                                         <View className="flex-row flex-wrap" style={{ gap: 8 }}>
//                                             <SheetButton label={t('Sell tickets')} icon="ticket-outline" onPress={() => setSell(v)} />
//                                             <SheetButton label={t('New trip')} variant="secondary" onPress={() => setTrip(v)} />
//                                             <SheetButton label={t('Close trip')} variant="ghost" onPress={() => void closeTrip(v)} />
//                                         </View>
//                                     ) : null}
//                                 </View>
//                             ) : (
//                                 <View className="flex-row flex-wrap items-center" style={{ gap: 8 }}>
//                                     <Muted>{t('No open trip.')}</Muted>
//                                     {crewed ? <SheetButton label={t('Start a trip')} icon="play-outline" onPress={() => setTrip(v)} /> : null}
//                                 </View>
//                             )
//                         ) : (
//                             <Muted>{t('Passengers pay you straight from Pay fare; the money goes to your own WaziPOS wallet.')}</Muted>
//                         )}
//                         {owner && !town ? (
//                             <View style={{ gap: 8, borderTopWidth: 1, borderTopColor: '#e2e8f0', paddingTop: 8 }}>
//                                 {v.wallet.status === 'ACTIVE' ? (
//                                     <>
//                                         <View className="flex-row flex-wrap items-center" style={{ gap: 8 }}>
//                                             <StatChip label={t('Wallet')} value={v.wallet.account_number ?? ''} />
//                                             {balances[v.id] !== undefined ? <StatChip label={t('Balance')} value={ksh(balances[v.id])} color="#10b981" /> : null}
//                                         </View>
//                                         <View className="flex-row flex-wrap" style={{ gap: 8 }}>
//                                             <SheetButton label={t('Check balance')} variant="secondary" onPress={() => void balance(v)} />
//                                             <SheetButton label={t('Pay out')} icon="arrow-up-outline" onPress={() => setPayout(v)} />
//                                         </View>
//                                     </>
//                                 ) : v.service_scope === 'INTERCITY' && v.wallet.status === 'NONE' ? (
//                                     <Muted>{t('This vehicle’s fares go to {title}’s collection wallet; the business pays you out.', { title: desk.entity?.title })}</Muted>
//                                 ) : (
//                                     <View className="flex-row flex-wrap items-center" style={{ gap: 8 }}>
//                                         <Muted>{v.wallet.note || t('The vehicle’s wallet isn’t open yet.')}</Muted>
//                                         <SheetButton label={t('Open wallet')} variant="secondary" onPress={() => void openWallet(v)} />
//                                     </View>
//                                 )}
//                             </View>
//                         ) : null}
//                     </Card>
//                 );
//             })}
//
//             {data?.boda?.dues.length ? (
//                 <Card title={t('Sacco dues')} sub={data.boda.wallet ? t('Paid from your WaziPOS wallet {wallet}', { wallet: data.boda.wallet }) : t('Open your WaziPOS wallet first (My Wallet).')}>
//                     {data.boda.dues.map((d) => (
//                         <View key={`${d.vehicle}-${d.subscription}`} className="flex-row flex-wrap items-center" style={{ gap: 8, paddingVertical: 6 }}>
//                             <View style={{ flex: 1, minWidth: 180 }}>
//                                 <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 13 }}>
//                                     {d.title} · {d.registration}
//                                 </Text>
//                                 <Muted>
//                                     {ksh(d.amount)} {String(d.schedule || '').toLowerCase()} · {d.paid_to ? t('paid to {paid_to}', { paid_to: d.paid_to }) : t('never paid')}
//                                 </Muted>
//                             </View>
//                             {d.due ? <Pill label={t('Due')} color="#f59e0b" /> : <Pill label={t('Paid up')} color="#10b981" />}
//                             {data.boda?.wallet ? <SheetButton label={t('Pay')} onPress={() => setDue(d)} /> : null}
//                         </View>
//                     ))}
//                 </Card>
//             ) : null}
//
//             {trip ? (
//                 <StartTripSheet
//                     vehicles={[{ id: trip.id, registration: trip.registration, routes: trip.routes } as any]}
//                     routes={trip.routes}
//                     fixedVehicle={trip.id}
//                     onClose={() => setTrip(null)}
//                     onSaved={() => {
//                         setTrip(null);
//                         void reload();
//                     }}
//                 />
//             ) : null}
//             {sell ? (
//                 <SellSheet
//                     vehicle={sell}
//                     onClose={() => setSell(null)}
//                     onDone={(msg) => {
//                         setSell(null);
//                         alert(t('Tickets'), msg, undefined, 'success');
//                     }}
//                 />
//             ) : null}
//             {payout ? <PayoutSheet vehicle={payout} onClose={() => setPayout(null)} onDone={(msg) => { setPayout(null); alert(t('Payout'), msg, undefined, 'success'); }} /> : null}
//             {due ? (
//                 <DueSheet
//                     due={due}
//                     onClose={() => setDue(null)}
//                     onDone={(msg) => {
//                         setDue(null);
//                         alert(t('Dues'), msg, undefined, 'success');
//                         void reload();
//                     }}
//                 />
//             ) : null}
//         </ScrollView>
//     );
// }
// END REPLACED

export default function CrewDesk() {
    const { theme } = useListTokens();
    const router = useRouter();
    const alert = useAlert();
    const { data, error, loading, reload } = useLoad(async () => {
        const desk = await transportApi.crewDesk();
        const boda = desk.vehicles.some((v) => v.vehicle_type === 'Bodaboda') ? await transportApi.bodaDues().catch(() => null) : null;
        return { desk, boda };
    });
    const [sell, setSell] = useState<DeskVehicle | null>(null);
    const [payout, setPayout] = useState<DeskVehicle | null>(null);
    const [due, setDue] = useState<BodaDue | null>(null);

    const desk = data?.desk;
    return (
        <ScrollView
            style={{ flex: 1, backgroundColor: theme.background }}
            contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: 48, maxWidth: 1200, width: '100%', alignSelf: 'center' }}
            refreshControl={<RefreshControl refreshing={loading && !!data} onRefresh={reload} />}
        >
            <View style={{ gap: 4 }}>
                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 22 }}>{t('Crew desk')}</Text>
                <Muted>
                    {desk?.entity ? `${desk.entity.title}${desk.personnel ? ` · ${personnelLabel(desk.personnel.personnel_type)}` : ''}` : t('Your vehicles, trips, tickets and wallet.')}
                </Muted>
            </View>
            <Status error={error} loading={loading && !data} />
            {
            // REPLACED 2026-12-31 (independent matatus and trip tokens): earlier code, kept for reference
            // {desk && !desk.entity ? <EmptyState icon="bus-outline" title={t('Sign in to your sacco')} message={t('Switch to the sacco or transport company you work for (My businesses).')} /> : null}
            // {desk?.entity && !desk.personnel ? (
            }
            {desk && !desk.entity && !desk.vehicles.length ? (
                <EmptyState
                    icon="bus-outline"
                    title={t('Sign in to your sacco')}
                    message={t('Switch to the sacco or transport company you work for (My businesses). Have your own matatu? Register it and run it on your own.')}
                    actionLabel={t('My matatus')}
                    onAction={() => router.push('/myMatatu' as any)}
                />
            ) : null}
            {desk?.entity && !desk.personnel && !desk.vehicles.length ? (
                <EmptyState
                    icon="person-outline"
                    title={t('You’re not on the crew list')}
                    message={desk.is_operator ? t('You run this business: manage it from the Transport console.') : t('Ask {title}’s admin to add you (Team → Add a person).', { title: desk.entity.title })}
                    actionLabel={desk.is_operator ? t('Open Transport console') : undefined}
                    onAction={desk.is_operator ? () => router.push('/transport' as any) : undefined}
                />
            ) : null}
            {desk?.personnel && !desk.personnel.is_active ? <Card tint={C.quiet} title={t('Your crew record is inactive')} sub={t('Ask your admin to make it active before you sell tickets.')} /> : null}
            {desk?.personnel && !desk.vehicles.length ? <EmptyState icon="car-outline" title={t('No vehicle yet')} message={t('Your admin puts you on a vehicle (Vehicles → Crew).')} /> : null}

            {desk?.vehicles.map((v) =>
                TOWN.includes(v.vehicle_type ?? '') ? (
                    <Card key={v.id} title={`${v.registration}${v.title ? ` · ${v.title}` : ''}`} sub={[v.vehicle_type, v.my_roles.map((r) => SLOT_LABEL[r]).join(', ')].filter(Boolean).join(' · ')}>
                        <Muted>{t('Passengers pay you straight from Pay fare; the money goes to your own WaziPOS wallet.')}</Muted>
                    </Card>
                ) : (
                    <MatatuDesk
                        key={v.id}
                        vehicle={v}
                        // REPLACED 2026-12-31 (independent matatus and trip tokens): earlier code, kept for reference
                        // sacco={desk.entity?.title ?? ''}
                        // office={desk.is_operator}
                        sacco={v.run_by ?? desk.entity?.title ?? ''}
                        office={desk.is_operator && !v.freelance}
                        onChanged={() => void reload()}
                        onPayout={() => setPayout(v)}
                        onDue={setDue}
                        onSell={() => setSell(v)}
                    />
                ),
            )}

            {data?.boda?.dues.length ? (
                <Card title={t('Sacco dues')} sub={data.boda.wallet ? t('Paid from your WaziPOS wallet {wallet}', { wallet: data.boda.wallet }) : t('Open your WaziPOS wallet first (My Wallet).')}>
                    {data.boda.dues.map((d) => (
                        <View key={`${d.vehicle}-${d.subscription}`} className="flex-row flex-wrap items-center" style={{ gap: 8, paddingVertical: 6 }}>
                            <View style={{ flex: 1, minWidth: 180 }}>
                                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>
                                    {d.title} · {d.registration}
                                </Text>
                                <Muted>
                                    {ksh(d.amount)} {String(d.schedule || '').toLowerCase()} · {d.paid_to ? t('paid to {paid_to}', { paid_to: d.paid_to }) : t('never paid')}
                                </Muted>
                            </View>
                            {d.due ? <Pill label={t('Due')} color={C.quiet} /> : <Pill label={t('Paid up')} color={C.strong} />}
                            {data.boda?.wallet ? <SheetButton label={t('Pay')} onPress={() => setDue(d)} /> : null}
                        </View>
                    ))}
                </Card>
            ) : null}

            {sell ? (
                <SellSheet
                    vehicle={sell}
                    onClose={() => setSell(null)}
                    onDone={(msg) => {
                        setSell(null);
                        alert(t('Tickets'), msg, undefined, 'success');
                    }}
                />
            ) : null}
            {payout ? <PayoutSheet vehicle={payout} onClose={() => setPayout(null)} onDone={(msg) => { setPayout(null); alert(t('Payout'), msg, undefined, 'success'); }} /> : null}
            {due ? (
                <DueSheet
                    due={due}
                    onClose={() => setDue(null)}
                    onDone={(msg) => {
                        setDue(null);
                        alert(t('Dues'), msg, undefined, 'success');
                        void reload();
                    }}
                />
            ) : null}
        </ScrollView>
    );
}

/** Sell tickets on the open trip: one stop, n passengers, cash or an M-Pesa prompt. */
function SellSheet({ vehicle, onClose, onDone }: { vehicle: DeskVehicle; onClose: () => void; onDone: (msg: string) => void }) {
    const trip = vehicle.current_trip!;
    const { data } = useLoad(async () => {
        const [fares, methods] = await Promise.all([transportApi.fares(), transportApi.paymentMethods()]);
        return { fares: fares.filter((f: Fare) => f.route === trip.route), methods };
    }, [trip.route]);
    // M-Pesa needs the vehicle's own wallet, or its company's.
    const companyTakes = useTakesMobileMoney();
    const canPrompt = !!vehicle.wallet?.account_number || companyTakes;
    const { v, set, bind } = useFields({ fare: '', count: '1', method: 'CASH', phone: '', name: '', seat: '' });
    const s = useSubmit();
    const fare = data?.fares.find((f) => f.id === v.fare);
    const each = fare ? Number(fare.fare_now ?? fare.fare) : 0;
    const n = Math.max(1, Math.min(60, Number(v.count) || 1));
    const save = () => {
        if (!fare) return s.setError(t("Pick where the passengers are going."));
        const method = data?.methods.find((m) => m.title === (v.method === 'CASH' ? 'CASH' : 'MOBILE MONEY'));
        if (!method) return s.setError(t("That payment method isn’t set up on WaziPOS."));
        if (v.method === 'MOBILE' && !/^(\+?254|0)?[17]\d{8}$/.test(v.phone.replace(/\s+/g, ''))) return s.setError(t("Enter the passenger’s M-Pesa number."));
        const [first, ...rest] = v.name.trim().split(/\s+/);
        const tickets = Array.from({ length: n }, (_, i) => ({
            destination: fare.id,
            route: trip.route,
            trip: trip.id,
            vehicle: vehicle.id,
            seat: n === 1 ? v.seat.trim() : '',
            origin: 'WEB',
            first_name: i === 0 ? first ?? '' : '',
            last_name: i === 0 ? rest.join(' ') : '',
            passenger_phone: v.method === 'MOBILE' ? v.phone.trim() : '',
            identifier_type: '',
            identifier_number: '',
        }));
        void s.run(async () => {
            const res: any = await transportApi.sellTickets({ payment_method: method.id, mobile_money_phone: v.method === 'MOBILE' ? v.phone.trim() : '', tickets });
            if (!isOk(res)) throw new Error(errorOf(res, t("The tickets were not sold.")));
            return v.method === 'MOBILE' ? t("{n} ticket(s): an M-Pesa prompt for {value} went to {phone}.", { n, value: ksh(each * n), phone: v.phone }) : t("{n} ticket(s) sold: collect {value} cash.", { n, value: ksh(each * n) });
        }, onDone);
    };
    return (
        <AdminFormSheet visible onClose={onClose} title={t('Sell tickets · {registration}', { registration: vehicle.registration })} subtitle={trip.route_title ?? undefined} icon="ticket-outline" submitLabel={each ? t('Sell · {ksh}', { ksh: ksh(each * n) }) : t('Sell')} submitting={s.saving} onSubmit={save} error={s.error} width={560}>
            <FormSection title={t('Where to')}>
                <PickList
                    label={t('Stop')}
                    options={(data?.fares ?? []).map((f) => ({ id: f.id, title: `${f.destination_from} → ${f.destination_to}`, sub: ksh(f.fare_now ?? f.fare) }))}
                    value={v.fare}
                    onChange={(x: string) => set('fare', x)}
                    empty={t("This route has no fares yet: ask your admin.")}
                />
            </FormSection>
            <FormSection title={t('Passengers')}>
                <FormRow>
                    <CustomTextField label={t('How many')} keyboardType="number-pad" {...bind('count')} />
                    {n === 1 ? <CustomTextField label={t('Seat')} placeholder="optional" {...bind('seat')} /> : null}
                </FormRow>
                <CustomTextField label={t('Passenger name')} placeholder="optional" {...bind('name')} />
            </FormSection>
            <FormSection title={t('Payment')}>
                <ChoiceChips options={[{ value: 'CASH', label: t('Cash') }, ...(canPrompt ? [{ value: 'MOBILE', label: t('M-Pesa prompt') }] : [])]} value={v.method} onChange={(x) => set('method', x)} />
                {v.method === 'MOBILE' ? <CustomTextField label={t('Passenger’s M-Pesa number')} keyboardType="phone-pad" placeholder={t('07XX XXX XXX')} {...bind('phone')} /> : <Muted>{t('Record cash only once you have it.')}</Muted>}
            </FormSection>
        </AdminFormSheet>
    );
}

const CHANNELS: { value: PayoutChannel; label: string; key: string }[] = [
    { value: 'Mpesa', label: 'M-Pesa', key: 'collection_to_mpesa' },
    { value: 'Airtel', label: 'Airtel Money', key: 'collection_to_airtel' },
    { value: 'Bank', label: 'Bank', key: 'collection_to_bank' },
    { value: 'Till', label: 'Till', key: 'collection_to_till' },
    { value: 'Paybill', label: 'Paybill', key: 'collection_to_paybill' },
];

/** Pay out of the vehicle's wallet: step 1 asks JamboPay (OTP SMSed to the holder), step 2 sends the OTP. */
// REPLACED 2026-12-31 (My sacco opens it too): earlier code, kept for reference
// function PayoutSheet({ vehicle, onClose, onDone }: { vehicle: DeskVehicle; onClose: () => void; onDone: (msg: string) => void }) {
// END REPLACED
export function PayoutSheet({ vehicle, onClose, onDone }: { vehicle: { registration: string; wallet: { account_number: string | null } }; onClose: () => void; onDone: (msg: string) => void }) {
    const { v, set, bind } = useFields({ channel: 'Mpesa' as PayoutChannel, amount: '', number: '', extra: '', narration: '', otp: '' });
    const [otpRef, setOtpRef] = useState<string | null>(null);
    const s = useSubmit();
    const ch = CHANNELS.find((c) => c.value === v.channel)!;
    const fields: Record<PayoutChannel, Record<string, string>> = {
        Mpesa: { mpesa_account_number: v.number },
        Airtel: { airtel_account_number: v.number },
        Bank: { bank_account: v.number, bank_code: v.extra },
        Till: { till_number: v.number },
        Paybill: { paybill_number: v.extra, account_number: v.number },
    };
    const save = () => {
        if (otpRef) {
            if (!v.otp.trim()) return s.setError(t("Enter the OTP sent to your phone."));
            return void s.run(async () => {
                const res: any = await transportApi.payout(v.channel, { otp_ref: otpRef, otp: v.otp.trim() });
                if (!isOk(res)) throw new Error(errorOf(res, t("The payout was not released.")));
                const out = res.data?.[ch.key] ?? {};
                return t("{value} is on its way (ref {value2}).", { value: ksh(out.amount), value2: out.reference_number ?? '' });
            }, onDone);
        }
        if (!(Number(v.amount) >= 10)) return s.setError(t("Enter at least KSh 10."));
        if (!v.number.trim()) return s.setError(t("Enter where to send it."));
        if ((v.channel === 'Bank' || v.channel === 'Paybill') && !v.extra.trim()) return s.setError(v.channel === 'Bank' ? t("Enter the bank code.") : t("Enter the paybill number."));
        void s.run(async () => {
            const res: any = await transportApi.payout(v.channel, { vehicle_registration: vehicle.registration, amount: Number(v.amount), narration: v.narration, ...fields[v.channel] });
            if (!isOk(res)) throw new Error(errorOf(res, t("The payout was not started.")));
            const out = res.data?.[ch.key] ?? {};
            if (!out.otp_ref) throw new Error(t('JamboPay did not ask for an OTP. Try again.'));
            setOtpRef(out.otp_ref);
        });
    };
    return (
        <AdminFormSheet visible onClose={onClose} title={t('Pay out · {registration}', { registration: vehicle.registration })} subtitle={t('From wallet {value}', { value: vehicle.wallet.account_number ?? '' })} icon="arrow-up-outline" submitLabel={otpRef ? t('Release') : t('Continue')} submitting={s.saving} onSubmit={save} error={s.error} width={540}>
            {otpRef ? (
                <FormSection title="OTP" hint={t('JamboPay sent an OTP to the wallet holder’s phone.')}>
                    <CustomTextField label="OTP" keyboardType="number-pad" {...bind('otp')} />
                </FormSection>
            ) : (
                <>
                    <FormSection title={t('Send to')}>
                        <ChoiceChips options={CHANNELS.map((c) => ({ value: c.value, label: c.label }))} value={v.channel} onChange={(x) => set('channel', x)} />
                        <FormRow>
                            <CustomTextField
                                label={{ Mpesa: 'M-Pesa number', Airtel: 'Airtel Money number', Bank: 'Bank account', Till: 'Till number', Paybill: 'Account at the paybill' }[v.channel]}
                                keyboardType={v.channel === 'Mpesa' || v.channel === 'Airtel' ? 'phone-pad' : 'default'}
                                {...bind('number')}
                            />
                            {v.channel === 'Bank' || v.channel === 'Paybill' ? <CustomTextField label={v.channel === 'Bank' ? t('Bank code') : t('Paybill number')} keyboardType="number-pad" {...bind('extra')} /> : null}
                        </FormRow>
                    </FormSection>
                    <FormSection title={t('Amount')}>
                        <FormRow>
                            <CustomTextField label={t('Amount (KSh)')} keyboardType="decimal-pad" {...bind('amount')} />
                            <CustomTextField label={t('Note')} placeholder="optional" {...bind('narration')} />
                        </FormRow>
                    </FormSection>
                </>
            )}
        </AdminFormSheet>
    );
}

// REPLACED 2026-12-31 (matatu flow): earlier code, kept for reference
// function DueSheet({ due, onClose, onDone }: { due: BodaDue; onClose: () => void; onDone: (msg: string) => void }) {
//     const [otpRef, setOtpRef] = useState<string | null>(null);
//     const [otp, setOtp] = useState('');
//     const s = useSubmit();
//     const save = () =>
//         void s.run(async () => {
//             const res: any = await transportApi.payDue(otpRef ? { otp_ref: otpRef, otp: otp.trim() } : { vehicle: due.vehicle, subscription: due.subscription });
//             if (!isOk(res)) throw new Error(errorOf(res, t("The due was not paid.")));
//             if (!otpRef) {
//                 const ref = res.data?.otp?.otp_ref;
//                 if (!ref) throw new Error(t('JamboPay did not ask for an OTP. Try again.'));
//                 setOtpRef(ref);
//                 return null;
//             }
//             return t("{title} paid for {registration}.", { title: due.title, registration: due.registration });
//         }, (msg) => msg && onDone(msg));
//     return (
//         <AdminFormSheet visible onClose={onClose} title={t('Pay {title}', { title: due.title })} subtitle={t('{registration} · {amount} to {sacco}', { registration: due.registration, amount: ksh(due.amount), sacco: due.sacco })} icon="wallet-outline" submitLabel={otpRef ? t('Pay') : t('Continue')} submitting={s.saving} onSubmit={save} error={s.error} width={480}>
//             {otpRef ? (
//                 <FormSection title="OTP" hint={t('JamboPay sent an OTP to your phone.')}>
//                     <CustomTextField label="OTP" keyboardType="number-pad" value={otp} onChangeText={setOtp} />
//                 </FormSection>
//             ) : (
//                 <Muted>{t('Pays one period from your WaziPOS wallet into the sacco’s collection wallet. You’ll get an OTP next.')}</Muted>
//             )}
//         </AdminFormSheet>
//     );
// }
// END REPLACED

/** A sacco due: from the wallet behind the vehicle (rider's own, or the vehicle's) with an OTP, or by an M-Pesa prompt. */
// REPLACED 2026-12-31 (My sacco opens it too): earlier code, kept for reference
// function DueSheet({ due, onClose, onDone }: { due: BodaDue; onClose: () => void; onDone: (msg: string) => void }) {
// END REPLACED
export function DueSheet({ due, onClose, onDone }: { due: BodaDue; onClose: () => void; onDone: (msg: string) => void }) {
    const { v, set, bind } = useFields({ how: 'WALLET' as 'WALLET' | 'MOBILE', otp: '', phone: '' });
    const [otpRef, setOtpRef] = useState<string | null>(null);
    const s = useSubmit();
    const save = () => {
        if (v.how === 'MOBILE') {
            if (!/^(\+?254|0)?[17]\d{8}$/.test(v.phone.replace(/\s+/g, ''))) return s.setError(t('Enter the M-Pesa number to pay from.'));
            return void s.run(async () => {
                await transportApi.promptDue(due.vehicle, due.subscription, v.phone.replace(/\s+/g, ''));
                return t('Enter your M-Pesa PIN when prompted. The due shows as paid once M-Pesa confirms it.');
            }, onDone);
        }
        void s.run(async () => {
            const res: any = await transportApi.payDue(otpRef ? { otp_ref: otpRef, otp: v.otp.trim() } : { vehicle: due.vehicle, subscription: due.subscription });
            if (!isOk(res)) throw new Error(errorOf(res, t("The due was not paid.")));
            if (!otpRef) {
                const ref = res.data?.otp?.otp_ref;
                if (!ref) throw new Error(t('JamboPay did not ask for an OTP. Try again.'));
                setOtpRef(ref);
                return null;
            }
            return t("{title} paid for {registration}.", { title: due.title, registration: due.registration });
        }, (msg) => msg && onDone(msg));
    };
    return (
        <AdminFormSheet visible onClose={onClose} title={t('Pay {title}', { title: due.title })} subtitle={t('{registration} · {amount} to {sacco}', { registration: due.registration, amount: ksh(due.amount), sacco: due.sacco })} icon="wallet-outline" submitLabel={otpRef || v.how === 'MOBILE' ? t('Pay') : t('Continue')} submitting={s.saving} onSubmit={save} error={s.error} width={480}>
            {otpRef ? (
                <FormSection title="OTP" hint={t('JamboPay sent an OTP to your phone.')}>
                    <CustomTextField label="OTP" keyboardType="number-pad" {...bind('otp')} />
                </FormSection>
            ) : (
                <FormSection title={t('Pay from')}>
                    <ChoiceChips<'WALLET' | 'MOBILE'> options={[{ value: 'WALLET', label: t('Wallet') }, { value: 'MOBILE', label: t('M-Pesa / Airtel') }]} value={v.how} onChange={(x) => set('how', x)} />
                    {v.how === 'MOBILE' ? (
                        <CustomTextField label={t('Phone to pay from')} keyboardType="phone-pad" placeholder={t('07XX XXX XXX')} {...bind('phone')} />
                    ) : (
                        <Muted>{t('Pays one period from the vehicle’s wallet (a boda: the rider’s own) into the sacco’s collection wallet. You’ll get an OTP next.')}</Muted>
                    )}
                </FormSection>
            )}
        </AdminFormSheet>
    );
}
