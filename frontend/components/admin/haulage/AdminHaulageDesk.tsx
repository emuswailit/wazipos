// components/admin/haulage/AdminHaulageDesk.tsx: Admin, Pickup & lorry hire.
//   Now        who is checked in, what is waiting and running      Jobs       every request, its quotes, steps and payment
//   Problems   complaints, each closed with what was done          Settings   on / off, tokens and guide prices by size
// New owners and vehicles are approved in Sign-ups & approvals (components/haulage/AdminHaulage).

import { haulAdmin } from '@/api/haulageApi';
import { TokenFiguresView } from '@/components/admin/jobTokens/JobTokensAdmin';
import RideMap from '@/components/rides/RideMap';
import type { Pin } from '@/components/rides/rideMapShared';
import { Banner, Card, Loading, money, Row, Screen, Section, Stat, StatGrid, Tabs } from '@/components/ui/mobileKit';
import { t, tr } from '@/utils/i18n';
import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useCallback, useState } from 'react';
import { View } from 'react-native';

import { usePoll } from '../../haulage/hireParts';
import { JobsTab, ProblemsTab } from './JobsTab';
import { SettingsTab } from './SettingsTab';

type Tab = 'now' | 'jobs' | 'problems' | 'settings';
interface Overview {
    enabled: boolean;
    tokens_on: boolean;
    on_duty: number;
    waiting: number;
    running: number;
    unpaid: number;
    problems: number;
    week: { requests: number; picked: number; done: number; value: number };
    owners: { id: string; name: string; busy: boolean; latitude: number; longitude: number }[];
}
const ahead = (n: number) => {
    const d = new Date();
    d.setDate(d.getDate() + n);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export default function AdminHaulageDesk() {
    const router = useRouter();
    const params = useLocalSearchParams<{ tab?: string }>();
    const [tab, setTab] = useState<Tab>((['now', 'jobs', 'problems', 'settings'].includes(String(params.tab)) ? params.tab : 'now') as Tab);
    const [o, setO] = useState<Overview | null>(null);
    const [err, setErr] = useState('');
    const load = useCallback(async () => {
        const r = await haulAdmin<Overview>('Overview');
        if (r.ok) setO(r.data);
        setErr(r.ok ? '' : tr(r.error));
    }, []);
    usePoll(load, 30_000);
    const pins: Pin[] = (o?.owners ?? []).map((x) => ({ id: x.id, kind: x.busy ? 'busy' : 'boda', title: x.name, latitude: x.latitude, longitude: x.longitude }));

    return (
        <Screen title={t('Pickup & lorry hire')} onBack={router.canGoBack() ? () => router.back() : undefined} onRefresh={() => void load()} maxWidth={1100}>
            <Tabs
                value={tab}
                onChange={setTab}
                options={[
                    { value: 'now', label: t('Now'), icon: 'pulse-outline' },
                    { value: 'jobs', label: t('Jobs'), icon: 'list-outline' },
                    { value: 'problems', label: t('Problems'), icon: 'flag-outline', badge: o?.problems },
                    { value: 'settings', label: t('Settings'), icon: 'options-outline' },
                ]}
            />
            {err ? <Banner tone="danger" text={err} action={{ label: t('Try again'), onPress: () => void load() }} /> : null}
            {tab === 'jobs' ? <JobsTab /> : tab === 'problems' ? <ProblemsTab onChanged={() => void load()} /> : tab === 'settings' ? <SettingsTab onSaved={() => void load()} /> : !o ? (
                err ? null : <Loading />
            ) : (
                <>
                    {!o.enabled ? <Banner tone="warning" text={t('Hiring is switched off. Only WaziPOS admins can post a request, to try it.')} action={{ label: t('Open settings'), onPress: () => setTab('settings') }} /> : null}
                    <StatGrid>
                        <Stat label={t('Owners at work')} value={String(o.on_duty)} icon="car-outline" tone="info" />
                        <Stat label={t('Waiting for quotes')} value={String(o.waiting)} icon="hourglass-outline" tone="warning" />
                        <Stat label={t('Jobs under way')} value={String(o.running)} icon="navigate-outline" tone="brand" />
                        <Stat label={t('Payment due')} value={String(o.unpaid)} icon="time-outline" tone="warning" />
                    </StatGrid>
                    <View style={{ height: 320, borderRadius: 20, overflow: 'hidden' }}>
                        <RideMap pins={pins} fitKey={String(pins.length > 0)} />
                    </View>
                    <Section title={t('Last 7 days')}>
                        <StatGrid>
                            <Stat label={t('Requests')} value={String(o.week.requests)} icon="chatbox-ellipses-outline" />
                            <Stat label={t('Picked an owner')} value={String(o.week.picked)} hint={o.week.requests ? t('{n}% of all', { n: Math.round((o.week.picked / o.week.requests) * 100) }) : undefined} icon="checkmark-outline" tone="info" />
                            <Stat label={t('Delivered')} value={String(o.week.done)} icon="checkmark-done-outline" tone="success" />
                            <Stat label={t('Value of the work')} value={money(o.week.value)} hint={t('All of it is the owners\' money')} icon="cash-outline" tone="success" />
                        </StatGrid>
                    </Section>
                    <TokenFiguresView service="HAUL" from={ahead(-6)} to={ahead(0)} />
                    <Card padded={false}>
                        <Row first icon="shield-checkmark-outline" title={t('Approve owners and vehicles')} subtitle={t('Sign-ups & approvals')} onPress={() => router.push('/signups?tab=haulage' as any)} />
                    </Card>
                </>
            )}
        </Screen>
    );
}
