// components/transport/TransportConsole.tsx
//
// Transport console for saccos and transport companies' own admins (/transport, tabs by
// ?tab=): Overview, Routes & fares, Offices & fares (every office pair), Vehicles, Crew, Trips,
// Takings, Dues, Intercity.
// The server decides who may do what (backend transport/access.py): the business's
// owner / administrator or its {type}SuperAdmin; drivers and conductors use the crew desk.

import { C } from '@/utils/looks';
import transportApi, { ksh } from '@/api/transportApi';
import { useAlert } from '@/components/common/AlertProvider';
import { SheetButton, StatChip, useListTokens } from '@/components/common/listScreen';
import { Pressable } from '@/components/common/StablePressable';
import { useAuth } from '@/context/AuthContext';
import { doesAny, saccoActivitiesOf, type SaccoActivity } from '@/utils/saccoActivities';
import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useEffect, useState } from 'react';
import { RefreshControl, ScrollView, Text, useWindowDimensions, View } from 'react-native';
import Crew from './Crew';
import Fleet from './Fleet';
import Intercity from './Intercity';
import OfficeFares from './OfficeFares';
import RoutesFares from './RoutesFares';
import Subscriptions from './Subscriptions';
import Takings from './Takings';
import Trips from './Trips';
import { Card, Muted, Status, useLoad } from './ui';
import { t as tx } from '@/utils/i18n';

type Tab = 'overview' | 'routes' | 'offices' | 'fleet' | 'crew' | 'trips' | 'takings' | 'dues' | 'intercity';
const TABS: [Tab, string][] = [
    ['overview', 'Overview'],
    ['routes', 'Routes & fares'],
    ['offices', 'Offices & fares'],
    ['fleet', 'Vehicles'],
    ['crew', 'Crew'],
    ['trips', 'Trips'],
    ['takings', 'Takings'],
    ['dues', 'Dues'],
    ['intercity', 'Intercity'],
];
// Tabs only a matatu sacco needs; hidden for saccos that don't run any (utils/saccoActivities).
const TAB_NEEDS: Partial<Record<Tab, SaccoActivity[]>> = { routes: ['MATATU'], offices: ['MATATU'], trips: ['MATATU'], intercity: ['MATATU'] };
const isTab = (x: any): x is Tab => TABS.some(([k]) => k === x);

export default function TransportConsole() {
    const { theme } = useListTokens();
    const { width } = useWindowDimensions();
    const params = useLocalSearchParams<{ tab?: string }>();
    const router = useRouter();
    const does = saccoActivitiesOf(useAuth().user);
    const [tab, setTab] = useState<Tab>(isTab(params.tab) ? params.tab : 'overview');
    // The menu links straight to a tab (/transport?tab=fleet) while this screen is open.
    useEffect(() => {
        if (isTab(params.tab)) setTab(params.tab);
    }, [params.tab]);
    const go = (t: Tab) => {
        setTab(t);
        router.setParams({ tab: t } as any);
    };

    return (
        <ScrollView style={{ flex: 1, backgroundColor: theme.background }} contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: 48, maxWidth: 1200, width: '100%', alignSelf: 'center' }}>
            <View style={{ gap: 4 }}>
                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 22 }}>{tx('Transport')}</Text>
                <Muted>{tx('Routes and fares, vehicles and crew, trips and takings.')}</Muted>
            </View>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
                {TABS.filter(([k]) => doesAny(does, TAB_NEEDS[k])).map(([k, label]) => {
                    const on = tab === k;
                    return (
                        <Pressable
                            key={k}
                            onPress={() => go(k)}
                            className="rounded-full px-3.5 py-2"
                            style={{ borderWidth: 1, borderColor: on ? theme.primary : C.line, backgroundColor: on ? `${theme.primary}18` : 'transparent' }}
                        >
                            <Text style={{ color: on ? theme.primary : theme.textDark, fontFamily: theme.font.bold, fontSize: width < 500 ? 12 : 13 }}>{label}</Text>
                        </Pressable>
                    );
                })}
            </ScrollView>
            {tab === 'overview' ? <Overview go={go} /> : null}
            {tab === 'routes' ? <RoutesFares /> : null}
            {tab === 'offices' ? <OfficeFares /> : null}
            {tab === 'fleet' ? <Fleet /> : null}
            {tab === 'crew' ? <Crew /> : null}
            {tab === 'trips' ? <Trips /> : null}
            {tab === 'takings' ? <Takings /> : null}
            {tab === 'dues' ? <Subscriptions /> : null}
            {tab === 'intercity' ? <Intercity /> : null}
        </ScrollView>
    );
}

function Overview({ go }: { go: (t: Tab) => void }) {
    const does = saccoActivitiesOf(useAuth().user);
    const matatus = doesAny(does, ['MATATU']);
    const bodas = !!does?.includes('BODABODA');
    const router = useRouter();
    const alert = useAlert();
    const { data, error, loading, reload } = useLoad(() => transportApi.overview());
    const [opening, setOpening] = useState(false);
    const openWallet = async () => {
        setOpening(true);
        try {
            const out = await transportApi.openSaccoWallet();
            alert(tx('Collection wallet'), tx('Open: {value}', { value: out?.account_number ?? '' }), undefined, 'success');
        } catch (e: any) {
            alert(tx('Not opened'), e?.message, undefined, 'danger');
        }
        setOpening(false);
        void reload();
    };
    if (!data) return <Status error={error} loading={loading} />;
    const c = data.counts;
    return (
        <View style={{ gap: 12 }}>
            <RefreshControl refreshing={false} />
            <Card title={tx('Today · {title}', { title: data.entity.title })} sub={data.today.date} right={<SheetButton label={tx('Refresh')} variant="ghost" onPress={() => void reload()} />}>
                <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                    <StatChip label={tx('Takings')} value={ksh(data.today.takings)} color={C.strong} />
                    <StatChip label={tx('Paid fares')} value={String(data.today.payments)} />
                    <StatChip label={tx('Pending')} value={String(data.today.pending)} color={data.today.pending ? C.quiet : undefined} />
                    <StatChip label={tx('Tickets')} value={String(data.today.tickets)} />
                    <StatChip label={tx('Trips')} value={String(data.today.trips)} />
                    <StatChip label={tx('Open trips')} value={String(c.open_trips)} />
                </View>
                <SheetButton label={tx('See takings')} variant="secondary" onPress={() => go('takings')} />
            </Card>
            <View className="flex-row flex-wrap" style={{ gap: 12 }}>
                {matatus ? <Tile title={tx('Routes & fares')} value={tx("{routes} routes · {fares} fares", { routes: c.routes, fares: c.fares })} onPress={() => go('routes')} /> : null}
                <Tile title={tx('Vehicles')} value={tx("{active_vehicles} active of {vehicles}", { active_vehicles: c.active_vehicles, vehicles: c.vehicles })} onPress={() => go('fleet')} />
                <Tile title={tx('Crew')} value={tx("{crew} active", { crew: c.crew })} onPress={() => go('crew')} />
                {matatus ? <Tile title={tx('Intercity')} value={tx("{journeys_ahead} journeys ahead", { journeys_ahead: c.journeys_ahead })} onPress={() => go('intercity')} /> : null}
                {bodas ? <Tile title={tx('Bodaboda riders')} value={tx('Add a rider')} onPress={() => router.push('/addStaff?category=BODABODA' as any)} /> : null}
            </View>
            {
            // REPLACED 2026-12-31 (matatu flow): earlier code, kept for reference
            // {!c.routes ? (
            //     <Card title={tx('Start here')} tint="#f59e0b" sub={tx('Passengers and crew need your fare chart.')}>
            //         <Muted>{tx('1. Add your routes and fares. 2. Add crew through Team → Add a person. 3. Add vehicles with their owner and routes.')}</Muted>
            //         <SheetButton label={tx('Add routes and fares')} onPress={() => go('routes')} />
            // END REPLACED
            }
            {!c.vehicles && matatus ? (
                <Card title={tx('Start here')} tint={C.quiet} sub={tx('Four steps to paybill fares.')}>
                    <Muted>{tx('1. Add crew through Team → Add a person. 2. Add each vehicle with its logbook and wallet holder: it gets its own wallet. 3. Put the conductor on the vehicle. 4. The conductor sets the trip and fare on their crew desk, and passengers pay. Saved routes are optional.')}</Muted>
                    <SheetButton label={tx('Add vehicles')} onPress={() => go('fleet')} />
                </Card>
            ) : null}
            <Card title={tx('Collection wallet')} sub={tx('Intercity fares without a vehicle wallet, and every due, are paid into it.')}>
                {data.sacco_wallet ? (
                    <Muted>
                        {data.sacco_wallet.account_name} · {data.sacco_wallet.account_number}
                    </Muted>
                ) : (
                    <>
                        <Muted>{tx('Not open yet. Only the business’s owner can open it.')}</Muted>
                        <SheetButton label={tx('Open collection wallet')} icon="wallet-outline" loading={opening} loadingLabel={tx('Opening…')} onPress={() => void openWallet()} />
                    </>
                )}
            </Card>
            {data.vehicles_without_wallet ? (
                <Card title={tx('Vehicles without a wallet')} tint={C.danger} sub={tx('{vehicles_without_wallet} active vehicle(s) have no open wallet: their fares can\'t go straight to them.', { vehicles_without_wallet: data.vehicles_without_wallet })}>
                    <SheetButton label={tx('Open their wallets')} variant="secondary" onPress={() => go('fleet')} />
                </Card>
            ) : null}
        </View>
    );
}

function Tile({ title, value, onPress }: { title: string; value: string; onPress: () => void }) {
    const t = useListTokens();
    return (
        <Pressable onPress={onPress} className="rounded-2xl p-4" style={[{ flexGrow: 1, flexBasis: 220, backgroundColor: t.theme.panel, borderWidth: 1, borderColor: t.cardBorder, gap: 4 }, t.cardShadow]}>
            <Text style={{ color: t.theme.textDark, fontFamily: t.theme.font.bold, fontSize: 13 }}>{title}</Text>
            <Text style={{ color: t.theme.text, fontFamily: t.theme.font.bold, fontSize: 16 }}>{value}</Text>
        </Pressable>
    );
}
