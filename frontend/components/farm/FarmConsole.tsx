// components/farm/FarmConsole.tsx
//
// The farm console (/farm, tabs by ?tab=) for a farm's admins, and "My farm work" for its staff.
//   Today     what to do now (alerts: vaccinations due, house temperature, egg / milk drops, drug
//             withdrawals, restocking), this month's money, quick records
//   Projects  each batch / herd / season with its profit and loss; close → frozen statement
//   Poultry · Dairy · Crops · Store (inputs, agrovets, equipment) · Produce · Tasks & plots ·
//   Money & books (sales, expenses, balance sheet)
// Backend: farms app (api/farmsApi.ts). Selling and buying reuse the shops: listed produce sells
// through shop orders / the point of sale; inputs come from agrovet shop fronts.

import { C } from '@/utils/looks';
import farmsApi, { ksh, type Alert } from '@/api/farmsApi';
import { SheetButton, StatChip, useListTokens } from '@/components/common/listScreen';
import { Pressable } from '@/components/common/StablePressable';
import { Card, Muted, Pill, Status, useLoad } from '@/components/transport/ui';
import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useEffect, useState } from 'react';
import { ScrollView, Text, useWindowDimensions, View } from 'react-native';
import Books from './Books';
import Customers from './Customers';
import Crops from './Crops';
import Dairy from './Dairy';
import Poultry from './Poultry';
import Produce from './Produce';
import Projects from './Projects';
import Store from './Store';
import Tasks from './Tasks';
import { t as tx } from '@/utils/i18n';

type Tab = 'today' | 'projects' | 'poultry' | 'dairy' | 'crops' | 'store' | 'produce' | 'customers' | 'tasks' | 'books';
const TABS: [Tab, string][] = [
    ['today', 'Today'],
    ['projects', 'Projects'],
    ['poultry', 'Poultry'],
    ['dairy', 'Dairy'],
    ['crops', 'Crops'],
    ['store', 'Store & agrovets'],
    ['produce', 'Produce & sales'],
    ['tasks', 'Tasks & plots'],
    ['customers', 'Monthly customers'],
    ['books', 'Money & books'],
];
const isTab = (x: any): x is Tab => TABS.some(([k]) => k === x);

export const LEVEL_COLOR: Record<Alert['level'], string> = { get URGENT() { return C.danger; }, get WARN() { return C.quiet; }, get INFO() { return C.strong; } };

export default function FarmConsole() {
    const { theme } = useListTokens();
    const { width } = useWindowDimensions();
    const params = useLocalSearchParams<{ tab?: string }>();
    const router = useRouter();
    const [tab, setTab] = useState<Tab>(isTab(params.tab) ? params.tab : 'today');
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
                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 22 }}>{tx('Farm')}</Text>
                <Muted>{tx('Poultry, dairy and crops; inputs from agrovets; produce on the market; each project’s profit.')}</Muted>
            </View>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
                {TABS.map(([k, label]) => {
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
            {tab === 'today' ? <Today go={go} /> : null}
            {tab === 'projects' ? <Projects /> : null}
            {tab === 'poultry' ? <Poultry /> : null}
            {tab === 'dairy' ? <Dairy /> : null}
            {tab === 'crops' ? <Crops /> : null}
            {tab === 'store' ? <Store /> : null}
            {tab === 'produce' ? <Produce /> : null}
            {tab === 'customers' ? <Customers /> : null}
            {tab === 'tasks' ? <Tasks /> : null}
            {tab === 'books' ? <Books /> : null}
        </ScrollView>
    );
}

export function AlertList({ alerts, empty }: { alerts: Alert[]; empty?: string }) {
    const { theme } = useListTokens();
    if (!alerts.length) return <Muted>{empty ?? tx('Nothing needs you right now.')}</Muted>;
    return (
        <View style={{ gap: 8 }}>
            {alerts.map((a, i) => (
                <View key={`${a.kind}-${i}`} className="flex-row rounded-xl p-3" style={{ gap: 10, backgroundColor: `${LEVEL_COLOR[a.level]}12`, borderWidth: 1, borderColor: `${LEVEL_COLOR[a.level]}40` }}>
                    <Ionicons name={a.level === 'URGENT' ? 'alert-circle' : a.level === 'WARN' ? 'warning-outline' : 'information-circle-outline'} size={18} color={LEVEL_COLOR[a.level]} />
                    <View style={{ flex: 1, gap: 2 }}>
                        <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14.5 }}>{a.title}</Text>
                        <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5 }}>{a.text}</Text>
                    </View>
                </View>
            ))}
        </View>
    );
}

function Today({ go }: { go: (t: Tab) => void }) {
    const ov = useLoad(() => farmsApi.overview());
    const al = useLoad(() => farmsApi.alerts());
    const d: any = ov.data;
    if (!d) return <Status error={ov.error} loading={ov.loading} />;
    const urgent = (al.data ?? []).filter((a) => a.level === 'URGENT').length;
    return (
        <View style={{ gap: 12 }}>
            <Card
                title={tx('Today on {title}', { title: d.farm.title })}
                sub={urgent ? tx("{urgent} urgent", { urgent }) : tx('Your morning brief is also emailed at 06:00.')}
                tint={urgent ? C.danger : undefined}
                right={<SheetButton label={tx('Refresh')} variant="ghost" onPress={() => { void ov.reload(); void al.reload(); }} />}
            >
                {al.data ? <AlertList alerts={al.data} /> : <Status error={al.error} loading={al.loading} />}
            </Card>
            <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                <StatChip label={tx('Tasks due')} value={String(d.tasks_due_today)} color={d.tasks_overdue ? C.danger : undefined} />
                <StatChip label={tx('Overdue')} value={String(d.tasks_overdue)} color={d.tasks_overdue ? C.danger : undefined} />
                <StatChip label={tx('Plots')} value={tx("{plots} · {acres} acres", { plots: d.plots, acres: d.acres })} />
                <StatChip label={tx('Equipment out')} value={String(d.equipment_out)} />
                <StatChip label={tx('Open orders')} value={String(d.orders_waiting)} color={d.orders_waiting ? C.quiet : undefined} />
            </View>
            {d.month ? (
                <Card title={tx('This month')} sub={tx('From {from}', { from: d.month.from })} right={<SheetButton label={tx('Books')} variant="secondary" onPress={() => go('books')} />}>
                    <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                        <StatChip label={tx('Sales')} value={ksh(d.month.income)} color={C.strong} />
                        <StatChip label={tx('Expenses')} value={ksh(d.month.expenses)} color={C.danger} />
                        <StatChip label={tx('Labour (tasks)')} value={ksh(d.month.labour_from_tasks)} />
                        <StatChip label={tx('Profit')} value={ksh(d.month.profit)} color={Number(d.month.profit) >= 0 ? C.strong : C.danger} />
                    </View>
                    {d.stock_value ? (
                        <Muted>
                            {tx('In store: inputs {inputs} · produce {produce} · equipment {equipment}', { inputs: ksh(d.stock_value.inputs), produce: ksh(d.stock_value.produce), equipment: ksh(d.stock_value.equipment) })}
                        </Muted>
                    ) : null}
                </Card>
            ) : null}
            <View className="flex-row flex-wrap" style={{ gap: 12 }}>
                <Tile icon="egg-outline" title={tx('Record the flock’s day')} sub={tx('Eggs, deaths, feed, temperature')} onPress={() => go('poultry')} />
                <Tile icon="water-outline" title={tx('Record milking')} sub={tx('Litres per cow, AM / PM')} onPress={() => go('dairy')} />
                <Tile icon="leaf-outline" title={tx('Crops')} sub={tx('Sprays, safe-harvest dates, harvests')} onPress={() => go('crops')} />
                <Tile icon="storefront-outline" title={tx('Buy inputs')} sub={tx('Agrovets near you, restock')} onPress={() => go('store')} />
                <Tile icon="pricetags-outline" title={tx('Sell produce')} sub={tx('List on the market, sell at the gate')} onPress={() => go('produce')} />
                <Tile icon="pie-chart-outline" title={tx('Project profit')} sub={tx('Each batch, herd and season')} onPress={() => go('projects')} />
            </View>
            {d.low_inputs?.length ? (
                <Card title={tx('Running low')} sub={tx('Buy from an agrovet near you (Store & agrovets).')} tint={C.quiet}>
                    <View className="flex-row flex-wrap" style={{ gap: 6 }}>
                        {d.low_inputs.map((i: any) => (
                            <Pill key={i.id} label={`${i.title}: ${i.quantity} ${i.unit}`} color={C.quiet} />
                        ))}
                    </View>
                </Card>
            ) : null}
        </View>
    );
}

export function Tile({ icon, title, sub, onPress }: { icon: React.ComponentProps<typeof Ionicons>['name']; title: string; sub?: string; onPress: () => void }) {
    const t = useListTokens();
    return (
        <Pressable onPress={onPress} className="rounded-2xl p-4" style={[{ flexGrow: 1, flexBasis: 220, gap: 6, backgroundColor: t.theme.panel, borderWidth: 1, borderColor: t.cardBorder }, t.cardShadow]}>
            <Ionicons name={icon} size={20} color={t.theme.primary} />
            <Text style={{ color: t.theme.text, fontFamily: t.theme.font.bold, fontSize: 14 }}>{title}</Text>
            {sub ? <Text style={{ color: t.theme.textDark, fontFamily: t.theme.font.medium, fontSize: 13 }}>{sub}</Text> : null}
        </Pressable>
    );
}
