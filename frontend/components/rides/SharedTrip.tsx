// components/rides/SharedTrip.tsx: public. What someone sees from a "share my trip" link
// (/trip/<token>): first names, the plate and the boda on the map. No phone numbers, no fare.

import { sharedTrip, type LatLng, type Place, type RideStatus } from '@/api/ridesApi';
import { Banner, Card, Empty, KV, Loading, Pill, Screen } from '@/components/ui/mobileKit';
import { t } from '@/utils/i18n';
import { useFocusEffect } from 'expo-router';
import React, { useCallback, useState } from 'react';
import { View } from 'react-native';

import RideMap from './RideMap';
import { decodeRoute, type Pin } from './rideMapShared';
import { FromTo, Heading, Muted, RideLayout, STATUS } from './rideParts';

interface Shared {
    status: RideStatus;
    passenger: string;
    rider: string | null;
    plate: string;
    sacco: string | null;
    pickup: Place;
    destination: Place;
    route: string;
    position?: LatLng | null;
    minutes_left?: number;
    seen_seconds?: number | null;
}
const OVER: RideStatus[] = ['ENDED', 'COMPLETED', 'CANCELLED', 'NO_RIDER'];

export default function SharedTrip({ token }: { token: string }) {
    const [trip, setTrip] = useState<Shared | null>(null);
    const [gone, setGone] = useState('');
    const [err, setErr] = useState('');
    useFocusEffect(
        useCallback(() => {
            let live = true;
            let timer: ReturnType<typeof setTimeout>;
            const look = async () => {
                const r = await sharedTrip<Shared>(token);
                if (!live) return;
                if (r.ok) {
                    setTrip(r.data);
                    setErr('');
                    if (OVER.includes(r.data.status)) return;
                } else if (r.code === 'GONE') return setGone(t(r.error));
                else setErr(t(r.error));
                timer = setTimeout(() => void look(), 10_000);
            };
            void look();
            return () => {
                live = false;
                clearTimeout(timer);
            };
        }, [token]),
    );

    const body = () => {
        if (gone) return <Empty icon="link-outline" title={t('Trip closed')} text={gone} />;
        if (!trip) return err ? <Banner tone="warning" text={err} /> : <Loading />;
        const s = trip.status;
        const pins: Pin[] = [
            { id: 'a', kind: 'pickup', ...trip.pickup, title: trip.pickup.name },
            { id: 'z', kind: 'destination', ...trip.destination, title: trip.destination.name },
            ...(trip.position ? [{ id: 'r', kind: 'boda' as const, latitude: trip.position.latitude, longitude: trip.position.longitude, title: trip.plate }] : []),
        ];
        const who = trip.passenger;
        return (
            <RideLayout map={<RideMap pins={pins} paths={[{ points: trip.route ? decodeRoute(trip.route) : [trip.pickup, trip.destination], dashed: !trip.route }]} fitKey={`${s}|${trip.destination.latitude}|${!!trip.position}`} />}>
                <Heading>
                    {s === 'ONGOING' ? t('{who} is on the way, about {m} min to go', { who, m: trip.minutes_left ?? '…' }) : s === 'ENDED' || s === 'COMPLETED' ? t('{who} has arrived', { who }) : s === 'CANCELLED' || s === 'NO_RIDER' ? t('This ride was cancelled') : s === 'SEARCHING' ? t('{who} is waiting for a boda', { who }) : t("{who}'s boda is coming", { who })}
                </Heading>
                <View style={{ flexDirection: 'row' }}>
                    <Pill label={t(STATUS[s].label)} tone={STATUS[s].tone} />
                </View>
                <Card>
                    {trip.plate ? <KV label={t('Boda')} value={trip.plate} strong /> : null}
                    {trip.rider ? <KV label={t('Rider')} value={trip.rider} /> : null}
                    {trip.sacco ? <KV label={t('Sacco')} value={trip.sacco} /> : null}
                </Card>
                <FromTo from={trip.pickup.name} to={trip.destination.name} />
                {err ? <Banner tone="warning" text={err} /> : null}
                {!OVER.includes(s) && (trip.seen_seconds ?? 0) > 60 ? <Muted>{t("The rider's position is {m} min old.", { m: Math.round((trip.seen_seconds ?? 0) / 60) })}</Muted> : null}
                <Muted>{t('This page updates by itself. The link closes soon after the trip.')}</Muted>
            </RideLayout>
        );
    };
    return (
        <Screen title={t('Live boda trip')} subtitle="WaziPOS" maxWidth={1100}>
            {body()}
        </Screen>
    );
}
