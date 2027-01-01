// components/fares/PayFare.tsx
//
// Shopping → Pay fare. A passenger types the pay number shown in the matatu / boda (or
// its registration), then:
//   matatu on a trip    the conductor set the fare: pick how many seats
//   matatu on a route   pick where they're going and how many seats (fares come from the route)
//   boda / tuktuk       enter the amount agreed with the rider
// and pays from their WaziPOS wallet (two steps: JamboPay SMSes an OTP, they enter it) or by
// an M-Pesa / Airtel prompt. The
// money goes straight into the vehicle's wallet. Recent fares below; tap one to pay that
// vehicle again.

import { C } from '@/utils/looks';
import faresApi, { errorOf, isOk, type FareMethod, type FarePayment, type FareVehicle } from '@/api/faresApi';
import { CustomTextField } from '@/components/common/CustomTextField';
import { ChoiceChips, SheetButton, useListTokens } from '@/components/common/listScreen';
import { Pressable } from '@/components/common/StablePressable';
import { Banner, Card, Empty, Hero, Loading, money, Pill, Row, Screen, Section } from '@/components/ui/mobileKit';
import { useRouter } from 'expo-router';
import React, { useCallback, useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { t } from '@/utils/i18n';

const BODA_AMOUNTS = [50, 100, 150, 200, 300];
const SEATS = [1, 2, 3, 4, 5];

const STATUS: Record<string, { label: string; tone: 'success' | 'warning' | 'danger' | 'neutral' }> = {
    SUCCESS: { label: 'Paid', tone: 'success' },
    PENDING: { label: 'Pending', tone: 'warning' },
    FAILED: { label: 'Failed', tone: 'danger' },
};

export default function PayFare() {
    const { theme } = useListTokens();
    const router = useRouter();

    const [code, setCode] = useState('');
    const [vehicle, setVehicle] = useState<FareVehicle | null>(null);
    const [finding, setFinding] = useState(false);
    const [destination, setDestination] = useState<string | null>(null);
    const [seats, setSeats] = useState(1);
    const [amount, setAmount] = useState('');
    const [method, setMethod] = useState<FareMethod>('WALLET');
    // Wallet fares: step 1 returns the transaction waiting for the OTP JamboPay SMSed.
    const [walletTx, setWalletTx] = useState<string | null>(null);
    const [otp, setOtp] = useState('');
    const [phone, setPhone] = useState('');
    const [paying, setPaying] = useState(false);
    const [err, setErr] = useState<string | null>(null);
    const [done, setDone] = useState<FarePayment | null>(null);

    const [fares, setFares] = useState<FarePayment[] | null>(null);
    const [loadingFares, setLoadingFares] = useState(false);

    const loadFares = useCallback(async () => {
        setLoadingFares(true);
        try {
            const res: any = await faresApi.myFares();
            setFares(isOk(res) ? res.data.fares ?? [] : []);
        } finally {
            setLoadingFares(false);
        }
    }, []);
    useEffect(() => {
        void loadFares();
    }, [loadFares]);

    const find = async (value = code) => {
        const c = value.replace(/\s+/g, '').toUpperCase();
        if (!c) return setErr(t('Enter the pay number shown in the vehicle, or its registration.'));
        setErr(null);
        setDone(null);
        setFinding(true);
        try {
            const res: any = await faresApi.lookup(c);
            if (!isOk(res)) {
                setVehicle(null);
                return setErr(errorOf(res, t("Vehicle not found.")));
            }
            const v: FareVehicle = res.data.fare;
            setVehicle(v);
            setDestination(null);
            setSeats(1);
            setAmount('');
            setWalletTx(null);
            setOtp('');
            setMethod(v.has_wallet ? 'WALLET' : 'MOBILE');
            setPhone((p) => p || v.phone || '');
        } finally {
            setFinding(false);
        }
    };

    const fareEach = vehicle?.mode === 'ROUTE' ? Number(vehicle.destinations.find((d) => d.id === destination)?.fare ?? 0) : 0;
    // REPLACED 2026-12-31 (matatu flow): earlier code, kept for reference
    // const total = vehicle?.mode === 'ROUTE' ? fareEach * seats : Number(amount) || 0;
    // const ready = !!vehicle && total > 0 && (method === 'WALLET' ? !walletTx || otp.trim().length >= 4 : phone.trim().length >= 9);
    const total = vehicle?.mode === 'TRIP' ? Number(vehicle.fare ?? 0) * seats : vehicle?.mode === 'ROUTE' ? fareEach * seats : Number(amount) || 0;
    const ready = !!vehicle?.takes_payments && total > 0 && (method === 'WALLET' ? !walletTx || otp.trim().length >= 4 : phone.trim().length >= 9);
    // A different fare needs a fresh OTP.
    useEffect(() => {
        setWalletTx(null);
        setOtp('');
    }, [total, method, vehicle?.code]);

    const pay = async () => {
        if (!vehicle) return;
        setErr(null);
        setPaying(true);
        try {
            const res: any = await faresApi.pay({
                code: vehicle.code,
                method,
                ...(method === 'WALLET' && walletTx ? { wallet_transaction: walletTx, otp: otp.trim() } : {}),
                phone: method === 'MOBILE' ? phone.replace(/\s+/g, '') : undefined,
                // REPLACED 2026-12-31 (matatu flow): earlier code, kept for reference
                // ...(vehicle.mode === 'ROUTE' ? { destination: destination ?? undefined, seats } : { amount: total }),
                ...(vehicle.mode === 'ROUTE' ? { destination: destination ?? undefined, seats } : vehicle.mode === 'TRIP' ? { seats, fare: vehicle.fare ?? undefined } : { amount: total }),
            });
            if (isOk(res) && res.data.payment?.status === 'AWAITING_OTP') {
                // Step 1 done: JamboPay SMSed an OTP; the same button sends it.
                setWalletTx(res.data.payment.wallet_transaction ?? null);
                setOtp('');
            } else if (isOk(res)) {
                setDone({ ...res.data.payment, message: res.data.response_message });
                setVehicle(null);
                setCode('');
                setWalletTx(null);
                setOtp('');
                void loadFares();
            } else setErr(errorOf(res, t("The fare was not paid.")));
        } finally {
            setPaying(false);
        }
    };

    const chip = (selected: boolean) => ({ backgroundColor: selected ? theme.primary : `${theme.primary}12` });
    const chipText = (selected: boolean) => ({ color: selected ? '#fff' : theme.text, fontFamily: theme.font.bold, fontSize: 14 });

    return (
        <Screen title={t('Pay fare')} subtitle={t('Matatu, boda and tuktuk')} onBack={router.canGoBack() ? () => router.back() : undefined} refreshing={loadingFares && !!fares} onRefresh={loadFares}>
            <Hero eyebrow={t('Matatu · Boda · Tuktuk')} title={t('Pay your fare')} subtitle={t('Type the pay number shown in the vehicle. The money goes straight to the vehicle\'s wallet.')} colors={[C.primary, C.primary]} />

            {done ? (
                <Banner
                    tone={done.method === 'MOBILE' ? 'info' : 'success'}
                    icon={done.method === 'MOBILE' ? 'phone-portrait-outline' : 'checkmark-circle-outline'}
                    text={`${done.amount ? `${money(done.amount)} · ` : ''}${done.message ?? t("Fare sent.")}`}
                />
            ) : null}

            <Card>
                <CustomTextField
                    label={t('Vehicle pay number or registration')}
                    value={code}
                    onChangeText={(v: string) => setCode(v.toUpperCase())}
                    placeholder={t('e.g. 1002345 or KDA 123A')}
                    autoCapitalize="characters"
                    returnKeyType="search"
                    onSubmitEditing={() => void find()}
                />
                <SheetButton label={vehicle ? t('Find another vehicle') : t('Find vehicle')} icon="search" variant={vehicle ? 'secondary' : 'primary'} loading={finding} loadingLabel={t('Finding…')} disabled={!code.trim()} onPress={() => void find()} />
            </Card>

            {vehicle ? (
                <Card>
                    {
                    // REPLACED 2026-12-31 (matatu flow): earlier code, kept for reference
                    // <Row first icon={vehicle.mode === 'ROUTE' ? 'bus-outline' : 'bicycle-outline'} title={vehicle.vehicle.registration} subtitle={[vehicle.vehicle.sacco, vehicle.route].filter(Boolean).join(' · ') || null} color="#10b981" />
                    //
                    // {vehicle.mode === 'ROUTE' ? (
                    //     <>
                    //         <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 13.5 }}>{t('Where are you going?')}</Text>
                    // END REPLACED
                    }
                    <Row first icon={vehicle.mode !== 'AMOUNT' ? 'bus-outline' : 'bicycle-outline'} title={vehicle.vehicle.registration} subtitle={[vehicle.vehicle.sacco, vehicle.route].filter(Boolean).join(' · ') || null} color={C.strong} />

                    {!vehicle.takes_payments ? (
                        <Banner tone="warning" text={t('This vehicle has no wallet yet, so it can\'t be paid by phone. Pay the conductor or rider in cash.')} />
                    ) : null}
                    {vehicle.mode === 'TRIP' ? <Banner tone="info" text={t('{fare} for each passenger', { fare: money(vehicle.fare ?? 0) })} /> : null}
                    {vehicle.mode !== 'AMOUNT' ? (
                        <>
                            {vehicle.mode === 'ROUTE' ? <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14.5 }}>{t('Where are you going?')}</Text> : null}
                            <View style={{ gap: 8 }}>
                                {vehicle.destinations.map((d) => (
                                    <Pressable key={d.id} onPress={() => setDestination(d.id)} className="flex-row items-center rounded-2xl px-4 py-3" style={chip(destination === d.id)}>
                                        <Text style={[chipText(destination === d.id), { flex: 1 }]}>{d.title}</Text>
                                        <Text style={chipText(destination === d.id)}>{money(d.fare)}</Text>
                                    </Pressable>
                                ))}
                            </View>
                            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14.5 }}>{t('Seats')}</Text>
                            <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                                {SEATS.map((n) => (
                                    <Pressable key={n} onPress={() => setSeats(n)} className="rounded-2xl px-5 py-2.5" style={chip(seats === n)}>
                                        <Text style={chipText(seats === n)}>{n}</Text>
                                    </Pressable>
                                ))}
                            </View>
                        </>
                    ) : (
                        <>
                            <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                                {BODA_AMOUNTS.map((q) => (
                                    <Pressable key={q} onPress={() => setAmount(String(q))} className="rounded-2xl px-4 py-2.5" style={chip(Number(amount) === q)}>
                                        <Text style={chipText(Number(amount) === q)}>{money(q)}</Text>
                                    </Pressable>
                                ))}
                            </View>
                            <CustomTextField label={t('Amount (KES)')} value={amount} onChangeText={(v: string) => setAmount(v.replace(/[^\d]/g, ''))} keyboardType="number-pad" hint={t('The fare agreed with the rider')} />
                        </>
                    )}

                    <ChoiceChips<FareMethod>
                        label={t('Pay with')}
                        options={[
                            { value: 'WALLET', label: t('My WaziPOS wallet'), icon: 'wallet-outline' },
                            { value: 'MOBILE', label: t('M-Pesa / Airtel'), icon: 'phone-portrait-outline' },
                        ]}
                        value={method}
                        onChange={setMethod}
                    />
                    {method === 'WALLET' ? (
                        vehicle.has_wallet ? (
                            walletTx ? (
                                <CustomTextField label="OTP" value={otp} onChangeText={setOtp} keyboardType="number-pad" maxLength={8} hint={t('Enter the OTP we sent to your phone by SMS')} />
                            ) : (
                                <Banner tone="info" text={t('We\'ll send an OTP to your phone by SMS to confirm the payment.')} />
                            )
                        ) : (
                            <Banner tone="warning" text={t('You don\'t have a WaziPOS wallet yet. Open one (it\'s free), or pay with M-Pesa / Airtel.')} action={{ label: t('Open My Wallet'), onPress: () => router.push('/myWallet' as any) }} />
                        )
                    ) : (
                        <CustomTextField label={t('Phone to pay from')} value={phone} onChangeText={setPhone} keyboardType="phone-pad" placeholder="0712345678" hint={t('You\'ll get a prompt: enter your M-Pesa / Airtel PIN')} />
                    )}

                    {vehicle.pay.paybill && vehicle.pay.account ? (
                        <Banner tone="info" icon="keypad-outline" text={t('Or from any phone: Lipa na M-Pesa, Pay Bill {paybill}, account {account}.', { paybill: vehicle.pay.paybill, account: vehicle.pay.account })} />
                    ) : null}
                    {err ? <Banner tone="danger" text={err} /> : null}
                    <SheetButton
                        label={total > 0 ? (method === 'WALLET' && !walletTx ? t('Get OTP to pay {total}', { total: money(total) }) : t('Pay {total}', { total: money(total) })) : vehicle.mode === 'ROUTE' ? t('Choose where you are going') : t('Enter the amount')}
                        icon="checkmark-circle"
                        loading={paying}
                        loadingLabel={method === 'MOBILE' ? t('Sending prompt…') : t('Paying…')}
                        disabled={!ready}
                        onPress={pay}
                    />
                </Card>
            ) : err ? (
                <Banner tone="danger" text={err} />
            ) : null}

            <Section title={t('Recent fares')} hint={t('Tap one to pay that vehicle again')}>
                {fares === null ? (
                    <Loading />
                ) : fares.length === 0 ? (
                    <Empty icon="bus-outline" title={t('No fares yet')} text={t('Fares you pay in the app or by USSD from your phone show here.')} />
                ) : (
                    <Card padded={false}>
                        {fares.map((f, i) => {
                            const s = STATUS[f.status] ?? { label: f.status, tone: 'neutral' as const };
                            return (
                                <Row
                                    key={f.id ?? i}
                                    first={i === 0}
                                    icon={f.seats ? 'bus-outline' : 'bicycle-outline'}
                                    color={C.strong}
                                    title={`${f.registration ?? 'Vehicle'} · ${money(f.amount)}`}
                                    subtitle={[f.sacco, f.seats ? `${f.seats} seat${f.seats > 1 ? 's' : ''}` : null, f.method === 'WALLET' ? 'Wallet' : 'Mobile money', f.created ? new Date(f.created).toLocaleString() : null].filter(Boolean).join(' · ')}
                                    right={<Pill label={s.label} tone={s.tone} />}
                                    onPress={f.registration ? () => { setCode(f.registration!); void find(f.registration!); } : undefined}
                                />
                            );
                        })}
                    </Card>
                )}
            </Section>
        </Screen>
    );
}
