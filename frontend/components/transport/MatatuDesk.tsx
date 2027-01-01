// components/transport/MatatuDesk.tsx
//
// One matatu on the crew desk (/crewDesk): the open trip with its origin, destination and fare,
// the paybill and account passengers pay to, and the fares coming in, refreshed every 10 seconds
// while the screen is open. The vehicle's owner also gets its wallet, payouts and sacco dues.
// Wide screens put the trip and the pay numbers beside the fares; phones stack them.

import { C } from '@/utils/looks';
import transportApi, { ksh, SLOT_LABEL, type BodaDue, type DeskVehicle } from '@/api/transportApi';
import { useAlert } from '@/components/common/AlertProvider';
import { SheetButton, StatChip, useListTokens } from '@/components/common/listScreen';
import { useFocusEffect } from 'expo-router';
import React, { useCallback, useRef, useState } from 'react';
import { AppState, Text, useWindowDimensions, View } from 'react-native';
import { CollectFareSheet, FareList, PayPanel, tripTitle, TripTermsSheet } from './matatu';
import { tokensFrom, TripTokens } from './TripTokens';
import { Card, Muted, Pill, Status, useLoad } from './ui';
import { t } from '@/utils/i18n';

const DRIVING = ['driver', 'standby_driver', 'conductor', 'standby_conductor'];
const REFRESH_MS = 10000;
const SHOWN = 8;

export default function MatatuDesk({
    vehicle: v,
    sacco,
    office,
    onChanged,
    onPayout,
    onDue,
    onSell,
}: {
    vehicle: DeskVehicle;
    sacco: string;
    /** Sells for the whole business, not only this vehicle's crew. */
    office?: boolean;
    onChanged: () => void;
    onPayout: () => void;
    onDue: (d: BodaDue) => void;
    /** A trip on a saved route sells tickets to its stops instead. */
    onSell: () => void;
}) {
    const { theme, cardBorder } = useListTokens();
    const alert = useAlert();
    const wide = useWindowDimensions().width >= 900;
    const crewed = office || v.my_roles.some((r) => DRIVING.includes(r));
    const owner = v.my_roles.includes('administrator');
    const trip = v.current_trip;

    const { data, error, loading, reload } = useLoad(() => transportApi.vehicleTakings(v.id), [v.id, trip?.id, trip?.fare]);
    const dues = useLoad(() => (owner ? transportApi.vehicleDues(v.id) : Promise.resolve([] as BodaDue[])), [v.id, owner]);
    const busy = useRef(false);
    useFocusEffect(
        useCallback(() => {
            const timer = setInterval(() => {
                if (busy.current || AppState.currentState === 'background') return;
                busy.current = true;
                void reload().finally(() => (busy.current = false));
            }, REFRESH_MS);
            return () => clearInterval(timer);
        }, [reload]),
    );

    const [sheet, setSheet] = useState<'new' | 'back' | 'edit' | 'fare' | null>(null);
    const [all, setAll] = useState(false);
    const [balance, setBalance] = useState<string | null>(null);

    const act = async (title: string, fn: () => Promise<unknown>, then: () => void) => {
        try {
            await fn();
            then();
        } catch (e: any) {
            alert(title, e?.message, undefined, 'danger');
        }
    };
    const saved = () => {
        setSheet(null);
        onChanged();
    };
    const last = v.last_trip;
    const back = last?.origin && last.destination ? { origin: last.destination, destination: last.origin, fare: last.fare } : null;
    const now = data?.trip;
    const rows = data?.payments ?? [];

    // On a phone it comes after the fares: the conductor needs those first.
    const ownerPart = owner ? (
        <View style={{ gap: 8, borderTopWidth: 1, borderTopColor: cardBorder, paddingTop: 10 }}>
            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{t('Owner')}</Text>
            {v.wallet.status === 'ACTIVE' ? (
                <>
                    {balance !== null ? <StatChip label={t('Wallet balance')} value={ksh(balance)} color={C.strong} /> : null}
                    <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                        <SheetButton label={t('Check balance')} variant="secondary" onPress={() => void act(t('Balance'), async () => setBalance((await transportApi.walletBalance(v.registration)).balance), () => undefined)} />
                        <SheetButton label={t('Pay out')} icon="arrow-up-outline" onPress={onPayout} />
                    </View>
                </>
            ) : v.approved === false ? (
                <Muted>{t('The matatu’s wallet opens once WaziPOS approves it.')}</Muted>
            ) : (
                <View style={{ gap: 8 }}>
                    <Muted>{v.wallet.note || t('The vehicle’s wallet isn’t open yet.')}</Muted>
                    <SheetButton label={t('Open wallet')} icon="wallet-outline" onPress={() => void act(t('Wallet not opened'), () => transportApi.openVehicleWallet(v.id), onChanged)} />
                </View>
            )}
            {(dues.data ?? []).map((d) => (
                <View key={d.subscription} className="flex-row flex-wrap items-center" style={{ gap: 8 }}>
                    <View style={{ flex: 1, minWidth: 160 }}>
                        <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{d.title}</Text>
                        <Muted>
                            {ksh(d.amount)} {String(d.schedule || '').toLowerCase()} · {d.paid_to ? t('paid to {paid_to}', { paid_to: d.paid_to }) : t('never paid')}
                        </Muted>
                    </View>
                    {d.due ? <Pill label={t('Due')} color={C.quiet} /> : <Pill label={t('Paid up')} color={C.strong} />}
                    <SheetButton label={t('Pay')} variant={d.due ? 'primary' : 'ghost'} onPress={() => onDue(d)} />
                </View>
            ))}
        </View>
    ) : null;

    const left = (
        <View style={{ gap: 12, flex: wide ? 1 : undefined, minWidth: 0 }}>
            {trip ? (
                <View style={{ gap: 8 }}>
                    <View className="flex-row flex-wrap items-center" style={{ gap: 8 }}>
                        <Pill label={t('Trip open')} color={C.strong} />
                        <Muted>{t('left {departure_date} {departure_time}', { departure_date: trip.departure_date, departure_time: trip.departure_time })}</Muted>
                    </View>
                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 19 }}>{tripTitle(trip)}</Text>
                    <Text style={{ color: trip.fare ? theme.text : theme.textDark, fontFamily: theme.font.bold, fontSize: 14 }}>
                        {trip.fare ? t('{fare} each', { fare: ksh(trip.fare) }) : t('Fares from the saved route')}
                    </Text>
                    {crewed ? (
                        <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                            <SheetButton label={trip.fare ? t('Take a fare') : t('Sell tickets')} icon="cash-outline" onPress={() => (trip.fare ? setSheet('fare') : onSell())} />
                            {back ? <SheetButton label={t('Return trip')} icon="swap-horizontal-outline" variant="secondary" onPress={() => setSheet('back')} /> : null}
                            <SheetButton label={t('New trip')} variant="secondary" onPress={() => setSheet('new')} />
                            <SheetButton label={t('Change fare')} variant="ghost" onPress={() => setSheet('edit')} />
                            {trip.can_cancel ? <SheetButton label={t('Started by mistake')} variant="ghost" onPress={() => void act(t('Trip not cancelled'), () => transportApi.saveTrip({ trip_id: trip.id, cancel: true }), onChanged)} /> : null}
                            <SheetButton label={t('Close trip')} variant="ghost" onPress={() => void act(t('Trip not closed'), () => transportApi.saveTrip({ trip_id: trip.id, is_active: 'false' }), onChanged)} />
                        </View>
                    ) : null}
                </View>
            ) : (
                <View style={{ gap: 8 }}>
                    <Muted>{crewed ? t('No open trip. Set where you are going and the fare, and passengers can start paying.') : t('No open trip.')}</Muted>
                    {crewed ? (
                        <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                            <SheetButton label={t('Start a trip')} icon="play-outline" onPress={() => setSheet('new')} />
                            {back ? <SheetButton label={`${back.origin} → ${back.destination}`} icon="swap-horizontal-outline" variant="secondary" onPress={() => setSheet('back')} /> : null}
                        </View>
                    ) : null}
                </View>
            )}
            {
            // REPLACED 2026-12-31 (independent matatus and trip tokens): earlier code, kept for reference
            // <PayPanel pay={v.pay} registration={v.registration} fare={trip?.fare} sacco={sacco} />
            }
            <TripTokens vehicle={v} onChanged={onChanged} />
            <PayPanel note={v.approved === false ? t('Passengers can pay by phone once WaziPOS approves {registration}. Trips and cash work already.', { registration: v.registration }) : undefined} pay={v.pay} registration={v.registration} fare={trip?.fare} sacco={sacco} />
            {wide ? ownerPart : null}
        </View>
    );

    const right = (
        <View style={{ gap: 10, flex: wide ? 1 : undefined, minWidth: 0 }}>
            <Status error={error} loading={loading && !data} />
            {data ? (
                <>
                    {now ? (
                        <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                            {now.fare ? <StatChip label={t('Passengers paid')} value={now.seats ? `${now.passengers} / ${now.seats}` : String(now.passengers)} /> : null}
                            <StatChip label={t('This trip')} value={ksh(now.total)} color={C.strong} />
                            {now.pending ? <StatChip label={t('Waiting')} value={String(now.pending)} color={C.quiet} /> : null}
                            {now.to_check ? <StatChip label={t('Not the exact fare')} value={String(now.to_check)} color={C.danger} /> : null}
                        </View>
                    ) : null}
                    <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                        <StatChip label={t('Today in the wallet')} value={ksh(data.totals.cashless)} />
                        <StatChip label={t('Today in cash')} value={ksh(data.totals.cash)} />
                    </View>
                    {rows.length ? <FareList rows={all ? rows : rows.slice(0, SHOWN)} /> : <Muted>{t('No fares today. Payments show here within seconds of being confirmed.')}</Muted>}
                    {rows.length > SHOWN ? <SheetButton label={all ? t('Show fewer') : t('Show all {n}', { n: rows.length })} variant="ghost" onPress={() => setAll((x) => !x)} /> : null}
                </>
            ) : null}
        </View>
    );

    return (
        // REPLACED 2026-12-31 (independent matatus and trip tokens): earlier code, kept for reference
        // <Card title={`${v.registration}${v.title ? ` · ${v.title}` : ''}`} sub={[v.vehicle_type, v.my_roles.map((r) => SLOT_LABEL[r]).join(', ')].filter(Boolean).join(' · ')}>
        <Card title={`${v.registration}${v.title ? ` · ${v.title}` : ''}`} sub={[v.vehicle_type, v.freelance ? v.run_by : null, v.my_roles.map((r) => SLOT_LABEL[r]).join(', ')].filter(Boolean).join(' · ')}>
            <View style={{ flexDirection: wide ? 'row' : 'column', gap: wide ? 24 : 16 }}>
                {left}
                {right}
                {wide ? null : ownerPart}
            </View>
            {
            // REPLACED 2026-12-31 (independent matatus and trip tokens): earlier code, kept for reference
            // {sheet === 'new' || sheet === 'back' ? <TripTermsSheet vehicle={v} routes={v.routes} from={sheet === 'back' ? back : last} onClose={() => setSheet(null)} onSaved={saved} /> : null}
            }
            {sheet === 'new' || sheet === 'back' ? <TripTermsSheet vehicle={v} routes={v.routes} tokensFromMe={tokensFrom(v.tokens) === 'ME'} from={sheet === 'back' ? back : last} onClose={() => setSheet(null)} onSaved={saved} /> : null}
            {sheet === 'edit' && trip ? <TripTermsSheet vehicle={v} from={trip} edit={trip.id} onClose={() => setSheet(null)} onSaved={saved} /> : null}
            {sheet === 'fare' && trip ? (
                <CollectFareSheet
                    vehicle={v}
                    trip={trip}
                    canPrompt={!!v.pay.account}
                    onClose={() => setSheet(null)}
                    onDone={(msg) => {
                        setSheet(null);
                        alert(t('Fare'), msg, undefined, 'success');
                        void reload();
                    }}
                />
            ) : null}
        </Card>
    );
}
