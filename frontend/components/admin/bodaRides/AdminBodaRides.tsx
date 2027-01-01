// components/admin/bodaRides/AdminBodaRides.tsx: Admin, Boda rides. Everything about hailing bodabodas.
//   Live      riders online, trips running, passengers waiting      Trips     every trip, its timeline and payment
//   Riders    papers, approval, suspension                          Problems  emergencies first
//   Settings  on / off, fares, search, service areas                Figures   the day, or any dates

import { C } from '@/utils/looks';
import type { RideMethod } from '@/api/ridesApi';
import { TokenFiguresView, TokenPurchases } from '@/components/admin/jobTokens/JobTokensAdmin';
import { DateField } from '@/components/common/DateField';
import { SheetButton } from '@/components/common/listScreen';
import { METHOD } from '@/components/rides/rideParts';
import RideMap from '@/components/rides/RideMap';
import type { Pin } from '@/components/rides/rideMapShared';
import { Banner, Card, Empty, KV, Loading, money, Pill, Row, Screen, Section, Stat, StatGrid, Tabs } from '@/components/ui/mobileKit';
import { useRidesLink } from '@/hooks/useRidesLink';
import { t } from '@/utils/i18n';
import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useState } from 'react';
import { useWindowDimensions, View } from 'react-native';

import ProblemsTab from './ProblemsTab';
import RidersTab, { RiderSheet } from './RidersTab';
import SettingsTab from './SettingsTab';
import { Problem, useAsk, type LiveRider, type LiveTrip } from './shared';
import TripsTab, { TripSheet } from './TripsTab';

type Tab = 'live' | 'figures' | 'trips' | 'riders' | 'problems' | 'settings';
interface Figures {
    from: string;
    to: string;
    requests: number;
    completed: number;
    cancelled: number;
    cancelled_by_passenger: number;
    nobody_took: number;
    unpaid: number;
    km: number;
    wait_minutes: number | null;
    fares: { method: RideMethod; label: string; total: string; count: number }[];
    online: number;
    on_trip: number;
    waiting: number;
    riders_to_approve: number;
    open_reports: number;
    emergencies: number;
    enabled: boolean;
    cancellers: { name: string; phone: string; count: number; role: string }[];
}

export default function AdminBodaRides() {
    const router = useRouter();
    const params = useLocalSearchParams<{ tab?: string }>();
    const [tab, setTab] = useState<Tab>((['live', 'figures', 'trips', 'riders', 'problems', 'settings'].includes(String(params.tab)) ? params.tab : 'live') as Tab);
    const [bump, setBump] = useState(0);
    const now = useAsk<Figures>('Overview', {}, 30_000);
    useRidesLink((e) => {
        if (['rider', 'report', 'settings', 'changed'].includes(e.event)) {
            void now.reload();
            if (e.event !== 'changed') setBump((n) => n + 1);
        }
    });
    const n = now.value;
    return (
        <Screen title={t('Boda rides')} onBack={router.canGoBack() ? () => router.back() : undefined} maxWidth={1280}>
            <Tabs
                value={tab}
                onChange={setTab}
                options={[
                    { value: 'live', label: t('Live'), icon: 'map-outline' },
                    { value: 'figures', label: t('Figures'), icon: 'stats-chart-outline' },
                    { value: 'trips', label: t('Trips'), icon: 'bicycle-outline' },
                    { value: 'riders', label: t('Riders'), icon: 'people-outline', badge: n?.riders_to_approve || undefined },
                    { value: 'problems', label: t('Problems'), icon: 'flag-outline', badge: n?.open_reports || undefined },
                    { value: 'settings', label: t('Settings'), icon: 'settings-outline' },
                ]}
            />
            {n?.emergencies ? <Banner tone="danger" icon="warning" text={t('Emergencies that need you now: {n}', { n: n.emergencies })} action={{ label: t('Open'), onPress: () => setTab('problems') }} /> : null}
            {n && !n.enabled ? <Banner tone="warning" text={t('Boda rides are switched off. Only WaziPOS admins can hail, to test.')} action={tab !== 'settings' ? { label: t('Settings'), onPress: () => setTab('settings') } : undefined} /> : null}
            {tab === 'live' ? <Live /> : null}
            {tab === 'figures' ? <FiguresTab /> : null}
            {tab === 'trips' ? <TripsTab /> : null}
            {tab === 'riders' ? <RidersTab bump={bump} /> : null}
            {tab === 'problems' ? <ProblemsTab bump={bump} /> : null}
            {tab === 'settings' ? <SettingsTab onSaved={() => void now.reload()} /> : null}
        </Screen>
    );
}

function Live() {
    const { width, height } = useWindowDimensions();
    const { value, error, reload } = useAsk<{ riders: LiveRider[]; rides: LiveTrip[] }>('Live', {}, 8000);
    const [trip, setTrip] = useState<string | null>(null);
    const [rider, setRider] = useState<string | null>(null);
    const wide = width >= 1000;
    if (!value) return error ? <Problem text={error} retry={() => void reload()} /> : <Loading />;
    const waiting = value.rides.filter((r) => r.status === 'SEARCHING');
    const running = value.rides.filter((r) => r.status !== 'SEARCHING');
    const pins: Pin[] = [
        ...value.riders.map((r): Pin => ({ id: r.id, kind: r.ride ? 'busy' : 'boda', latitude: r.latitude, longitude: r.longitude, title: `${r.name}${r.plate ? ` · ${r.plate}` : ''}`, onPress: () => (r.ride ? setTrip(r.ride) : setRider(r.id)) })),
        ...waiting.map((r): Pin => ({ id: r.id, kind: 'person', latitude: r.pickup.latitude, longitude: r.pickup.longitude, title: `${r.passenger}: ${t('Waiting')}`, onPress: () => setTrip(r.id) })),
    ];
    return (
        <View style={{ gap: 14 }}>
            <Problem text={error} retry={() => void reload()} />
            <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                <Pill label={t('Riders free: {n}', { n: value.riders.filter((r) => !r.ride).length })} color={C.strong} icon="bicycle" />
                <Pill label={t('Trips running: {n}', { n: running.length })} color={C.quiet} icon="bicycle" />
                <Pill label={t('Passengers waiting: {n}', { n: waiting.length })} color={C.strong} icon="person" />
            </View>
            <View style={{ flexDirection: wide ? 'row' : 'column', gap: 14 }}>
                <View style={{ flex: wide ? 1.7 : undefined, height: wide ? Math.max(460, height - 260) : 360, borderRadius: 20, overflow: 'hidden' }}>
                    <RideMap pins={pins} fitKey={pins.length ? 'some' : 'none'} />
                </View>
                <View style={{ flex: wide ? 1 : undefined, gap: 12 }}>
                    <Section title={t('Trips now')}>
                        {value.rides.length ? (
                            <Card padded={false}>
                                {value.rides.map((r, i) => (
                                    <Row key={r.id} first={!i} icon={r.status === 'SEARCHING' ? 'person' : 'bicycle'} color={r.status === 'SEARCHING' ? C.strong : C.quiet} title={`${r.passenger}${r.rider ? ` · ${r.rider}` : ''}`} subtitle={`${r.pickup.name} → ${r.destination.name}`} right={<Pill label={t(STATUS_SHORT[r.status] ?? r.status)} tone={r.status === 'SEARCHING' ? 'info' : 'warning'} />} onPress={() => setTrip(r.id)} />
                                ))}
                            </Card>
                        ) : (
                            <Empty icon="bicycle-outline" title={t('No trips right now')} text={t('Trips show here the moment someone hails a boda.')} />
                        )}
                    </Section>
                </View>
            </View>
            <TripSheet id={trip} onClose={() => setTrip(null)} onChanged={() => void reload()} />
            <RiderSheet id={rider} onClose={() => setRider(null)} onChanged={() => void reload()} />
        </View>
    );
}
const STATUS_SHORT: Record<string, string> = { SEARCHING: 'Waiting', ACCEPTED: 'Rider on the way', ARRIVED: 'Rider at pickup', ONGOING: 'On trip' };

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
function FiguresTab() {
    const today = iso(new Date());
    const [from, setFrom] = useState(today);
    const [to, setTo] = useState(today);
    const { value: v, error, reload } = useAsk<Figures>(from && to ? 'Overview' : null, { from, to });
    const back = (days: number) => {
        const d = new Date();
        d.setDate(d.getDate() - days);
        setFrom(iso(d));
        setTo(today);
    };
    return (
        <View style={{ gap: 14 }}>
            <Card>
                <View className="flex-row flex-wrap" style={{ gap: 10 }}>
                    <View style={{ flex: 1, minWidth: 140 }}>
                        <DateField label={t('From')} value={from} onChangeText={setFrom} />
                    </View>
                    <View style={{ flex: 1, minWidth: 140 }}>
                        <DateField label={t('To')} value={to} onChangeText={setTo} />
                    </View>
                </View>
                <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                    <SheetButton label={t('Today')} variant="ghost" onPress={() => back(0)} />
                    <SheetButton label={t('Last 7 days')} variant="ghost" onPress={() => back(6)} />
                    <SheetButton label={t('Last 30 days')} variant="ghost" onPress={() => back(29)} />
                </View>
            </Card>
            <Problem text={error} retry={() => void reload()} />
            {!v && !error ? <Loading /> : null}
            {v ? (
                <>
                    <StatGrid>
                        <Stat label={t('Rides asked for')} value={String(v.requests)} icon="hand-left-outline" />
                        <Stat label={t('Completed')} value={String(v.completed)} hint={v.requests ? t('{n}% of all', { n: Math.round((v.completed / v.requests) * 100) }) : undefined} icon="checkmark-circle-outline" tone="success" />
                        <Stat label={t('Cancelled')} value={String(v.cancelled)} hint={t('{n} by the passenger', { n: v.cancelled_by_passenger })} icon="close-circle-outline" tone="danger" />
                        <Stat label={t('No rider found')} value={String(v.nobody_took)} icon="help-circle-outline" tone="warning" />
                        <Stat label={t('Payment due')} value={String(v.unpaid)} icon="time-outline" tone="warning" />
                        <Stat label={t('Average wait')} value={v.wait_minutes === null ? '–' : t('{n} min', { n: v.wait_minutes })} hint={t('from asking to pickup')} icon="hourglass-outline" />
                        <Stat label={t('Fares paid')} value={money(v.fares.reduce((s, f) => s + Number(f.total), 0))} icon="cash-outline" tone="success" />
                        <Stat label={t('Distance')} value={`${Math.round(v.km)} km`} icon="map-outline" />
                    </StatGrid>
                    <Section title={t('Fares by how they were paid')} hint={t("All of it went to the riders. WaziPOS takes nothing from fares.")}>
                        <Card>
                            {v.fares.map((f) => (
                                <KV key={f.method} label={`${t(METHOD[f.method])} (${f.count})`} value={money(f.total)} />
                            ))}
                        </Card>
                    </Section>
                    <TokenFiguresView service="BODA" from={from} to={to} />
                    <TokenPurchases />
                    {v.cancellers.length ? (
                        <Section title={t('Cancelling often')} hint={t('Three or more accepted rides cancelled in the last 7 days.')}>
                            <Card padded={false}>
                                {v.cancellers.map((c, i) => (
                                    <Row key={`${c.role}${c.phone}`} first={!i} avatar={c.name} title={c.name} subtitle={`${t(c.role)} · ${c.phone}`} right={<Pill label={t('{n} times', { n: c.count })} tone="warning" />} />
                                ))}
                            </Card>
                        </Section>
                    ) : null}
                </>
            ) : null}
        </View>
    );
}
