// components/transport/CrewDesk.tsx
//
// Crew desk (/crewDesk): for drivers, conductors, boda riders and vehicle owners of the
// sacco / transport company they are signed in to (backend GetCrewDesk):
//   - each vehicle they drive, conduct or own: its routes and open trip
//   - start / close a trip; sell tickets on the open trip (cash, or an M-Pesa prompt to the
//     passenger's phone: the fare goes straight into the vehicle's wallet)
//   - owners: the vehicle wallet's balance and payouts (M-Pesa, Airtel, bank, till, paybill),
//     each released with the OTP JamboPay SMSes to the wallet holder
//   - boda riders: sacco dues, paid from their own WaziPOS wallet with an OTP
// Backend: transport/utils/console.crew_desk, trip_utils, transport_utils.create_batched_tickets,
// vehicle_money.py.

import transportApi, { errorOf, isOk, ksh, personnelLabel, SLOT_LABEL, type BodaDue, type DeskVehicle, type Fare, type PayoutChannel } from '@/api/transportApi';
import { AdminFormSheet, ChoiceChips, EmptyState, FormRow, FormSection, SheetButton, StatChip, useListTokens } from '@/components/common/listScreen';
import { CustomTextField } from '@/components/common/CustomTextField';
import { useAlert } from '@/components/common/AlertProvider';
import { useRouter } from 'expo-router';
import React, { useState } from 'react';
import { RefreshControl, ScrollView, Text, View } from 'react-native';
import { StartTripSheet } from './Trips';
import { Card, Muted, PickList, Pill, Status, useFields, useLoad, useSubmit } from './ui';

const DRIVING = ['driver', 'standby_driver', 'conductor', 'standby_conductor'];
const TOWN = ['Bodaboda', 'Tuktuk'];

export default function CrewDesk() {
    const { theme } = useListTokens();
    const router = useRouter();
    const alert = useAlert();
    const { data, error, loading, reload } = useLoad(async () => {
        const desk = await transportApi.crewDesk();
        const boda = desk.vehicles.some((v) => v.vehicle_type === 'Bodaboda') ? await transportApi.bodaDues().catch(() => null) : null;
        return { desk, boda };
    });
    const [trip, setTrip] = useState<DeskVehicle | null>(null);
    const [sell, setSell] = useState<DeskVehicle | null>(null);
    const [payout, setPayout] = useState<DeskVehicle | null>(null);
    const [due, setDue] = useState<BodaDue | null>(null);
    const [balances, setBalances] = useState<Record<string, string>>({});

    const closeTrip = async (v: DeskVehicle) => {
        if (!v.current_trip) return;
        try {
            await transportApi.saveTrip({ trip_id: v.current_trip.id, is_active: 'false' });
        } catch (e: any) {
            alert('Trip not closed', e?.message, undefined, 'danger');
        }
        void reload();
    };
    const balance = async (v: DeskVehicle) => {
        try {
            const b = await transportApi.walletBalance(v.registration);
            setBalances((x) => ({ ...x, [v.id]: b.balance }));
        } catch (e: any) {
            alert('Balance', e?.message, undefined, 'danger');
        }
    };
    const openWallet = async (v: DeskVehicle) => {
        try {
            await transportApi.openVehicleWallet(v.id);
        } catch (e: any) {
            alert('Wallet not opened', e?.message, undefined, 'danger');
        }
        void reload();
    };

    const desk = data?.desk;
    return (
        <ScrollView
            style={{ flex: 1, backgroundColor: theme.background }}
            contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: 48, maxWidth: 900, width: '100%', alignSelf: 'center' }}
            refreshControl={<RefreshControl refreshing={loading && !!data} onRefresh={reload} />}
        >
            <View style={{ gap: 4 }}>
                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 22 }}>Crew desk</Text>
                <Muted>
                    {desk?.entity ? `${desk.entity.title}${desk.personnel ? ` · ${personnelLabel(desk.personnel.personnel_type)}` : ''}` : 'Your vehicles, trips, tickets and wallet.'}
                </Muted>
            </View>
            <Status error={error} loading={loading && !data} />
            {desk && !desk.entity ? <EmptyState icon="bus-outline" title="Sign in to your sacco" message="Switch to the sacco or transport company you work for (My businesses)." /> : null}
            {desk?.entity && !desk.personnel ? (
                <EmptyState
                    icon="person-outline"
                    title="You’re not on the crew list"
                    message={desk.is_operator ? 'You run this business: manage it from the Transport console.' : `Ask ${desk.entity.title}’s admin to add you (Team → Add a person).`}
                    actionLabel={desk.is_operator ? 'Open Transport console' : undefined}
                    onAction={desk.is_operator ? () => router.push('/transport' as any) : undefined}
                />
            ) : null}
            {desk?.personnel && !desk.personnel.is_active ? <Card tint="#f59e0b" title="Your crew record is inactive" sub="Ask your admin to make it active before you sell tickets." /> : null}
            {desk?.personnel && !desk.vehicles.length ? <EmptyState icon="car-outline" title="No vehicle yet" message="Your admin puts you on a vehicle (Vehicles → Crew)." /> : null}

            {desk?.vehicles.map((v) => {
                const crewed = v.my_roles.some((r) => DRIVING.includes(r));
                const owner = v.my_roles.includes('administrator');
                const town = TOWN.includes(v.vehicle_type ?? '');
                return (
                    <Card key={v.id} title={`${v.registration}${v.title ? ` · ${v.title}` : ''}`} sub={[v.vehicle_type, v.my_roles.map((r) => SLOT_LABEL[r]).join(', ')].filter(Boolean).join(' · ')}>
                        {!town ? (
                            v.current_trip ? (
                                <View style={{ gap: 8 }}>
                                    <View className="flex-row flex-wrap items-center" style={{ gap: 8 }}>
                                        <Pill label="Trip open" color="#10b981" />
                                        <Muted>
                                            {v.current_trip.route_title} · left {v.current_trip.departure_date} {v.current_trip.departure_time}
                                        </Muted>
                                    </View>
                                    {crewed ? (
                                        <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                                            <SheetButton label="Sell tickets" icon="ticket-outline" onPress={() => setSell(v)} />
                                            <SheetButton label="New trip" variant="secondary" onPress={() => setTrip(v)} />
                                            <SheetButton label="Close trip" variant="ghost" onPress={() => void closeTrip(v)} />
                                        </View>
                                    ) : null}
                                </View>
                            ) : (
                                <View className="flex-row flex-wrap items-center" style={{ gap: 8 }}>
                                    <Muted>No open trip.</Muted>
                                    {crewed ? <SheetButton label="Start a trip" icon="play-outline" onPress={() => setTrip(v)} /> : null}
                                </View>
                            )
                        ) : (
                            <Muted>Passengers pay you straight from Pay fare; the money goes to your own WaziPOS wallet.</Muted>
                        )}
                        {owner && !town ? (
                            <View style={{ gap: 8, borderTopWidth: 1, borderTopColor: '#e2e8f0', paddingTop: 8 }}>
                                {v.wallet.status === 'ACTIVE' ? (
                                    <>
                                        <View className="flex-row flex-wrap items-center" style={{ gap: 8 }}>
                                            <StatChip label="Wallet" value={v.wallet.account_number ?? ''} />
                                            {balances[v.id] !== undefined ? <StatChip label="Balance" value={ksh(balances[v.id])} color="#10b981" /> : null}
                                        </View>
                                        <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                                            <SheetButton label="Check balance" variant="secondary" onPress={() => void balance(v)} />
                                            <SheetButton label="Pay out" icon="arrow-up-outline" onPress={() => setPayout(v)} />
                                        </View>
                                    </>
                                ) : v.service_scope === 'INTERCITY' && v.wallet.status === 'NONE' ? (
                                    <Muted>This vehicle’s fares go to {desk.entity?.title}’s collection wallet; the business pays you out.</Muted>
                                ) : (
                                    <View className="flex-row flex-wrap items-center" style={{ gap: 8 }}>
                                        <Muted>{v.wallet.note || 'The vehicle’s wallet isn’t open yet.'}</Muted>
                                        <SheetButton label="Open wallet" variant="secondary" onPress={() => void openWallet(v)} />
                                    </View>
                                )}
                            </View>
                        ) : null}
                    </Card>
                );
            })}

            {data?.boda?.dues.length ? (
                <Card title="Sacco dues" sub={data.boda.wallet ? `Paid from your WaziPOS wallet ${data.boda.wallet}` : 'Open your WaziPOS wallet first (My Wallet).'}>
                    {data.boda.dues.map((d) => (
                        <View key={`${d.vehicle}-${d.subscription}`} className="flex-row flex-wrap items-center" style={{ gap: 8, paddingVertical: 6 }}>
                            <View style={{ flex: 1, minWidth: 180 }}>
                                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 13 }}>
                                    {d.title} · {d.registration}
                                </Text>
                                <Muted>
                                    {ksh(d.amount)} {String(d.schedule || '').toLowerCase()} · {d.paid_to ? `paid to ${d.paid_to}` : 'never paid'}
                                </Muted>
                            </View>
                            {d.due ? <Pill label="Due" color="#f59e0b" /> : <Pill label="Paid up" color="#10b981" />}
                            {data.boda?.wallet ? <SheetButton label="Pay" onPress={() => setDue(d)} /> : null}
                        </View>
                    ))}
                </Card>
            ) : null}

            {trip ? (
                <StartTripSheet
                    vehicles={[{ id: trip.id, registration: trip.registration, routes: trip.routes } as any]}
                    routes={trip.routes}
                    fixedVehicle={trip.id}
                    onClose={() => setTrip(null)}
                    onSaved={() => {
                        setTrip(null);
                        void reload();
                    }}
                />
            ) : null}
            {sell ? (
                <SellSheet
                    vehicle={sell}
                    onClose={() => setSell(null)}
                    onDone={(msg) => {
                        setSell(null);
                        alert('Tickets', msg, undefined, 'success');
                    }}
                />
            ) : null}
            {payout ? <PayoutSheet vehicle={payout} onClose={() => setPayout(null)} onDone={(msg) => { setPayout(null); alert('Payout', msg, undefined, 'success'); }} /> : null}
            {due ? (
                <DueSheet
                    due={due}
                    onClose={() => setDue(null)}
                    onDone={(msg) => {
                        setDue(null);
                        alert('Dues', msg, undefined, 'success');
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
    const { v, set, bind } = useFields({ fare: '', count: '1', method: 'CASH', phone: '', name: '', seat: '' });
    const s = useSubmit();
    const fare = data?.fares.find((f) => f.id === v.fare);
    const each = fare ? Number(fare.fare_now ?? fare.fare) : 0;
    const n = Math.max(1, Math.min(60, Number(v.count) || 1));
    const save = () => {
        if (!fare) return s.setError('Pick where the passengers are going.');
        const method = data?.methods.find((m) => m.title === (v.method === 'CASH' ? 'CASH' : 'MOBILE MONEY'));
        if (!method) return s.setError('That payment method isn’t set up on WaziPOS.');
        if (v.method === 'MOBILE' && !/^(\+?254|0)?[17]\d{8}$/.test(v.phone.replace(/\s+/g, ''))) return s.setError('Enter the passenger’s M-Pesa number.');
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
            if (!isOk(res)) throw new Error(errorOf(res, 'The tickets were not sold.'));
            return v.method === 'MOBILE' ? `${n} ticket(s): an M-Pesa prompt for ${ksh(each * n)} went to ${v.phone}.` : `${n} ticket(s) sold: collect ${ksh(each * n)} cash.`;
        }, onDone);
    };
    return (
        <AdminFormSheet visible onClose={onClose} title={`Sell tickets · ${vehicle.registration}`} subtitle={trip.route_title ?? undefined} icon="ticket-outline" submitLabel={each ? `Sell · ${ksh(each * n)}` : 'Sell'} submitting={s.saving} onSubmit={save} error={s.error} width={560}>
            <FormSection title="Where to">
                <PickList
                    label="Stop"
                    options={(data?.fares ?? []).map((f) => ({ id: f.id, title: `${f.destination_from} → ${f.destination_to}`, sub: ksh(f.fare_now ?? f.fare) }))}
                    value={v.fare}
                    onChange={(x: string) => set('fare', x)}
                    empty="This route has no fares yet: ask your admin."
                />
            </FormSection>
            <FormSection title="Passengers">
                <FormRow>
                    <CustomTextField label="How many" keyboardType="number-pad" {...bind('count')} />
                    {n === 1 ? <CustomTextField label="Seat" placeholder="optional" {...bind('seat')} /> : null}
                </FormRow>
                <CustomTextField label="Passenger name" placeholder="optional" {...bind('name')} />
            </FormSection>
            <FormSection title="Payment">
                <ChoiceChips options={[{ value: 'CASH', label: 'Cash' }, { value: 'MOBILE', label: 'M-Pesa prompt' }]} value={v.method} onChange={(x) => set('method', x)} />
                {v.method === 'MOBILE' ? <CustomTextField label="Passenger’s M-Pesa number" keyboardType="phone-pad" placeholder="07XX XXX XXX" {...bind('phone')} /> : <Muted>Record cash only once you have it.</Muted>}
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
function PayoutSheet({ vehicle, onClose, onDone }: { vehicle: DeskVehicle; onClose: () => void; onDone: (msg: string) => void }) {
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
            if (!v.otp.trim()) return s.setError('Enter the OTP sent to your phone.');
            return void s.run(async () => {
                const res: any = await transportApi.payout(v.channel, { otp_ref: otpRef, otp: v.otp.trim() });
                if (!isOk(res)) throw new Error(errorOf(res, 'The payout was not released.'));
                const out = res.data?.[ch.key] ?? {};
                return `${ksh(out.amount)} is on its way (ref ${out.reference_number ?? ''}).`;
            }, onDone);
        }
        if (!(Number(v.amount) >= 10)) return s.setError('Enter at least KSh 10.');
        if (!v.number.trim()) return s.setError('Enter where to send it.');
        if ((v.channel === 'Bank' || v.channel === 'Paybill') && !v.extra.trim()) return s.setError(v.channel === 'Bank' ? 'Enter the bank code.' : 'Enter the paybill number.');
        void s.run(async () => {
            const res: any = await transportApi.payout(v.channel, { vehicle_registration: vehicle.registration, amount: Number(v.amount), narration: v.narration, ...fields[v.channel] });
            if (!isOk(res)) throw new Error(errorOf(res, 'The payout was not started.'));
            const out = res.data?.[ch.key] ?? {};
            if (!out.otp_ref) throw new Error('JamboPay did not ask for an OTP. Try again.');
            setOtpRef(out.otp_ref);
        });
    };
    return (
        <AdminFormSheet visible onClose={onClose} title={`Pay out · ${vehicle.registration}`} subtitle={`From wallet ${vehicle.wallet.account_number ?? ''}`} icon="arrow-up-outline" submitLabel={otpRef ? 'Release' : 'Continue'} submitting={s.saving} onSubmit={save} error={s.error} width={540}>
            {otpRef ? (
                <FormSection title="OTP" hint="JamboPay sent an OTP to the wallet holder’s phone.">
                    <CustomTextField label="OTP" keyboardType="number-pad" {...bind('otp')} />
                </FormSection>
            ) : (
                <>
                    <FormSection title="Send to">
                        <ChoiceChips options={CHANNELS.map((c) => ({ value: c.value, label: c.label }))} value={v.channel} onChange={(x) => set('channel', x)} />
                        <FormRow>
                            <CustomTextField
                                label={{ Mpesa: 'M-Pesa number', Airtel: 'Airtel Money number', Bank: 'Bank account', Till: 'Till number', Paybill: 'Account at the paybill' }[v.channel]}
                                keyboardType={v.channel === 'Mpesa' || v.channel === 'Airtel' ? 'phone-pad' : 'default'}
                                {...bind('number')}
                            />
                            {v.channel === 'Bank' || v.channel === 'Paybill' ? <CustomTextField label={v.channel === 'Bank' ? 'Bank code' : 'Paybill number'} keyboardType="number-pad" {...bind('extra')} /> : null}
                        </FormRow>
                    </FormSection>
                    <FormSection title="Amount">
                        <FormRow>
                            <CustomTextField label="Amount (KSh)" keyboardType="decimal-pad" {...bind('amount')} />
                            <CustomTextField label="Note" placeholder="optional" {...bind('narration')} />
                        </FormRow>
                    </FormSection>
                </>
            )}
        </AdminFormSheet>
    );
}

/** A boda rider's sacco due from their own wallet, in the same two steps. */
function DueSheet({ due, onClose, onDone }: { due: BodaDue; onClose: () => void; onDone: (msg: string) => void }) {
    const [otpRef, setOtpRef] = useState<string | null>(null);
    const [otp, setOtp] = useState('');
    const s = useSubmit();
    const save = () =>
        void s.run(async () => {
            const res: any = await transportApi.payDue(otpRef ? { otp_ref: otpRef, otp: otp.trim() } : { vehicle: due.vehicle, subscription: due.subscription });
            if (!isOk(res)) throw new Error(errorOf(res, 'The due was not paid.'));
            if (!otpRef) {
                const ref = res.data?.otp?.otp_ref;
                if (!ref) throw new Error('JamboPay did not ask for an OTP. Try again.');
                setOtpRef(ref);
                return null;
            }
            return `${due.title} paid for ${due.registration}.`;
        }, (msg) => msg && onDone(msg));
    return (
        <AdminFormSheet visible onClose={onClose} title={`Pay ${due.title}`} subtitle={`${due.registration} · ${ksh(due.amount)} to ${due.sacco}`} icon="wallet-outline" submitLabel={otpRef ? 'Pay' : 'Continue'} submitting={s.saving} onSubmit={save} error={s.error} width={480}>
            {otpRef ? (
                <FormSection title="OTP" hint="JamboPay sent an OTP to your phone.">
                    <CustomTextField label="OTP" keyboardType="number-pad" value={otp} onChangeText={setOtp} />
                </FormSection>
            ) : (
                <Muted>Pays one period from your WaziPOS wallet into the sacco’s collection wallet. You’ll get an OTP next.</Muted>
            )}
        </AdminFormSheet>
    );
}
