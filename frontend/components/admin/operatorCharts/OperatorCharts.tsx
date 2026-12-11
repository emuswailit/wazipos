// components/admin/operatorCharts/OperatorCharts.tsx
//
// Admin Panel → Operator charts: WaziPOS system admins (is_staff / is_superuser) see,
// READ ONLY, what operators charge and who carries:
//   - Long-distance couriers: their rate charts (from → to, weight bands, price, extra per
//     kg, days) and office charges
//   - Intracity couriers (delivery companies, bodaboda saccos): platform status, rating,
//     rates per mode, and their riders with status (on a delivery / on duty / off duty /
//     inactive), last seen, ID and phone verification
//   - Transport operators: fare charts per route (from → to, fare, peak fare, charges)
// Backend: logistics/admin_charts.py. Operators edit their own charts; nothing here edits.

import operatorChartsApi, {
    errorOf,
    isOk,
    type ChartOperator,
    type FareRoute,
    type IntracityDetail,
    type OperatorKind,
    type RateCard,
    type RiderStatus,
} from '@/api/operatorChartsApi';
import { EmptyState, SearchField, SegmentedControl, StatChip, useListTokens } from '@/components/common/listScreen';
import { Ionicons } from '@expo/vector-icons';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, Text, useWindowDimensions, View } from 'react-native';

const KINDS: { key: OperatorKind; label: string }[] = [
    { key: 'courier', label: 'Long-distance couriers' },
    { key: 'intracity', label: 'Intracity couriers' },
    { key: 'transport', label: 'Transport fares' },
];

const RIDER_META: Record<RiderStatus, { color: string }> = {
    ON_DELIVERY: { color: '#8b5cf6' },
    ON_DUTY: { color: '#10b981' },
    ON_DUTY_UNAVAILABLE: { color: '#f59e0b' },
    OFF_DUTY: { color: '#64748b' },
    INACTIVE: { color: '#f43f5e' },
};

const PLATFORM_COLOR: Record<string, string> = { WHITELISTED: '#10b981', PENDING: '#f59e0b', SUSPENDED: '#f43f5e' };

const ksh = (v: string | number | null | undefined) =>
    v === null || v === undefined || v === '' ? '—' : `KSh ${Number(v).toLocaleString('en-KE', { maximumFractionDigits: 2 })}`;
const ago = (iso: string | null) => {
    if (!iso) return 'never';
    const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
    if (mins < 1) return 'just now';
    if (mins < 60) return `${mins} min ago`;
    if (mins < 60 * 24) return `${Math.round(mins / 60)} h ago`;
    return new Date(iso).toLocaleDateString();
};
const place = (office: string | null, county: string | null) => office || (county ? `${county} (county)` : 'Anywhere');

export default function OperatorCharts() {
    const t = useListTokens();
    const { theme } = t;
    const { width } = useWindowDimensions();
    const wide = width >= 900;
    const [kind, setKind] = useState<OperatorKind>('courier');
    const [q, setQ] = useState('');
    const [ops, setOps] = useState<ChartOperator[] | null>(null);
    const [err, setErr] = useState<string | null>(null);
    const [loading, setLoading] = useState(false);
    const [picked, setPicked] = useState<ChartOperator | null>(null);

    const load = useCallback(async () => {
        setLoading(true);
        try {
            const res: any = await operatorChartsApi.operators(kind);
            if (isOk(res)) {
                setOps(res.data.charts.operators);
                setErr(null);
            } else setErr(errorOf(res, 'Could not load operators.'));
        } catch (e: any) {
            setErr(e?.message || 'Could not reach the server.');
        } finally {
            setLoading(false);
        }
    }, [kind]);

    useEffect(() => {
        setOps(null);
        setPicked(null);
        void load();
    }, [load]);

    const shown = useMemo(() => {
        const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
        return (ops ?? []).filter((o) => words.every((w) => `${o.title} ${o.town ?? ''} ${o.entity_type}`.toLowerCase().includes(w)));
    }, [ops, q]);

    const list = (
        <View style={{ gap: 8 }}>
            <SearchField value={q} onChangeText={setQ} placeholder="Search operators" variant={wide ? 'web' : 'mobile'} />
            {err ? <Text style={{ color: '#f43f5e', fontFamily: theme.font.medium, fontSize: 12.5 }}>{err}</Text> : null}
            {!ops && loading ? <ActivityIndicator color={theme.primary} style={{ marginTop: 20 }} /> : null}
            {ops && !shown.length ? (
                <EmptyState icon="document-text-outline" title="No operators" message={q ? 'Nothing matches your search.' : 'No operator has published a chart yet.'} />
            ) : null}
            {shown.map((o) => (
                <Pressable
                    key={o.id}
                    onPress={() => setPicked(o)}
                    className="rounded-xl px-3 py-2.5"
                    style={{ borderWidth: picked?.id === o.id ? 2 : 1, borderColor: picked?.id === o.id ? theme.primary : t.cardBorder, backgroundColor: theme.panel, gap: 2 }}
                >
                    <View className="flex-row items-center" style={{ gap: 8 }}>
                        <Text numberOfLines={1} style={{ flex: 1, color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{o.title}</Text>
                        {o.platform_status ? (
                            <Text style={{ color: PLATFORM_COLOR[o.platform_status] ?? theme.textDark, fontFamily: theme.font.bold, fontSize: 11 }}>{o.platform_status_label}</Text>
                        ) : null}
                    </View>
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12 }}>
                        {kind === 'courier'
                            ? `${o.cards} chart${o.cards === 1 ? '' : 's'} · ${o.active_cards} active`
                            : kind === 'transport'
                              ? `${o.routes} route${o.routes === 1 ? '' : 's'} · ${o.fares} fare${o.fares === 1 ? '' : 's'}`
                              : `${o.riders} rider${o.riders === 1 ? '' : 's'} · ${o.active_riders} active · ${o.on_duty} on duty · rating ${o.rating}`}
                        {o.town ? ` · ${o.town}` : ''}
                    </Text>
                </Pressable>
            ))}
        </View>
    );

    const detail = picked ? (
        <View style={{ gap: 12 }}>
            <View className="flex-row items-center" style={{ gap: 8 }}>
                {!wide ? (
                    <Pressable onPress={() => setPicked(null)} hitSlop={8} accessibilityLabel="Back to operators">
                        <Ionicons name="arrow-back" size={20} color={theme.text} />
                    </Pressable>
                ) : null}
                <Text style={{ flex: 1, color: theme.text, fontFamily: theme.font.bold, fontSize: 17 }}>{picked.title}</Text>
                <Text style={{ color: theme.textDark, fontFamily: theme.font.bold, fontSize: 11 }}>READ ONLY</Text>
            </View>
            {kind === 'courier' ? <CourierDetail entity={picked.id} /> : kind === 'intracity' ? <IntracityView entity={picked.id} /> : <FareDetail entity={picked.id} />}
        </View>
    ) : wide ? (
        <EmptyState icon="eye-outline" title="Pick an operator" message="Their charts show here. You can view them, not change them." />
    ) : null;

    return (
        <ScrollView
            style={{ flex: 1, backgroundColor: theme.background }}
            contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: 48, maxWidth: 1300, width: '100%', alignSelf: 'center' }}
            refreshControl={<RefreshControl refreshing={loading && !!ops} onRefresh={load} />}
        >
            <View style={{ gap: 4 }}>
                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 22 }}>Operator charts</Text>
                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>
                    What couriers and transport operators charge, and intracity riders’ status. Read only: operators edit their own charts.
                </Text>
            </View>
            <SegmentedControl options={KINDS} value={kind} onChange={setKind} variant={wide ? 'web' : 'mobile'} />
            {wide ? (
                <View className="flex-row" style={{ gap: 16, alignItems: 'flex-start' }}>
                    <View style={{ width: 360 }}>{list}</View>
                    <View style={{ flex: 1, minWidth: 0 }}>{detail}</View>
                </View>
            ) : picked ? (
                detail
            ) : (
                list
            )}
        </ScrollView>
    );
}

/* ---------------------------------------------------------------- shared */

function useDetail<T>(fetch: () => Promise<any>, pick: (d: any) => T, deps: any[]) {
    const [data, setData] = useState<T | null>(null);
    const [err, setErr] = useState<string | null>(null);
    useEffect(() => {
        let live = true;
        setData(null);
        setErr(null);
        fetch()
            .then((res: any) => {
                if (!live) return;
                if (isOk(res)) setData(pick(res.data.charts));
                else setErr(errorOf(res, 'Could not load this chart.'));
            })
            .catch((e: any) => live && setErr(e?.message || 'Could not reach the server.'));
        return () => {
            live = false;
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, deps);
    return { data, err };
}

function Card({ title, sub, children }: { title: string; sub?: string; children: React.ReactNode }) {
    const t = useListTokens();
    return (
        <View className="rounded-2xl p-4" style={[{ backgroundColor: t.theme.panel, borderWidth: 1, borderColor: t.cardBorder, gap: 10 }, t.cardShadow]}>
            <View style={{ gap: 2 }}>
                <Text style={{ color: t.theme.text, fontFamily: t.theme.font.bold, fontSize: 15 }}>{title}</Text>
                {sub ? <Text style={{ color: t.theme.textDark, fontFamily: t.theme.font.medium, fontSize: 12 }}>{sub}</Text> : null}
            </View>
            {children}
        </View>
    );
}

function Row({ cells, head }: { cells: (string | React.ReactNode)[]; head?: boolean }) {
    const t = useListTokens();
    return (
        <View className="flex-row" style={{ gap: 8, paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: t.cardBorder }}>
            {cells.map((c, i) => (
                <View key={i} style={{ flex: i === 0 ? 2 : 1, minWidth: 0 }}>
                    {typeof c === 'string' ? (
                        <Text style={{ color: head ? t.theme.textDark : t.theme.text, fontFamily: head ? t.theme.font.bold : t.theme.font.medium, fontSize: head ? 11 : 12.5 }}>{c}</Text>
                    ) : (
                        c
                    )}
                </View>
            ))}
        </View>
    );
}

function Loading({ err }: { err: string | null }) {
    const { theme } = useListTokens();
    return err ? <Text style={{ color: '#f43f5e', fontFamily: theme.font.medium, fontSize: 12.5 }}>{err}</Text> : <ActivityIndicator color={theme.primary} />;
}

/* ---------------------------------------------------------------- long-distance couriers */

function CourierDetail({ entity }: { entity: string }) {
    const { theme } = useListTokens();
    const { data, err } = useDetail<RateCard[]>(() => operatorChartsApi.courierCharts(entity), (d) => d.cards, [entity]);
    if (!data) return <Loading err={err} />;
    if (!data.length) return <EmptyState icon="document-text-outline" title="No rate charts" />;
    return (
        <View style={{ gap: 12 }}>
            {data.map((c) => (
                <Card
                    key={c.id}
                    title={`${c.title}${c.is_active ? '' : ' (inactive)'}`}
                    sub={[c.effective_from ? `From ${c.effective_from}` : null, Number(c.value_percent) ? `+${c.value_percent}% of cargo value` : null, c.notes || null].filter(Boolean).join(' · ')}
                >
                    <Row head cells={['From → To', 'Weight', 'Price', 'Extra / kg', 'Days']} />
                    {c.lines.map((l) => (
                        <Row
                            key={l.id}
                            cells={[
                                `${place(l.origin_office_title, l.origin_county_title)} → ${place(l.destination_office_title, l.destination_county_title)}`,
                                `${Number(l.min_kg)}–${l.max_kg !== null ? Number(l.max_kg) : '+'} kg`,
                                ksh(l.price),
                                Number(l.extra_per_kg) ? ksh(l.extra_per_kg) : '—',
                                l.lead_time_days !== null ? String(l.lead_time_days) : '—',
                            ]}
                        />
                    ))}
                    {c.office_charges.length ? (
                        <>
                            <Text style={{ color: theme.textDark, fontFamily: theme.font.bold, fontSize: 11, marginTop: 6 }}>OFFICE CHARGES</Text>
                            <Row head cells={['Office', 'Dispatch fee', 'Pickup fee']} />
                            {c.office_charges.map((x: any) => (
                                <Row key={x.id} cells={[x.office_title, ksh(x.dispatch_fee), ksh(x.pickup_fee)]} />
                            ))}
                        </>
                    ) : null}
                </Card>
            ))}
        </View>
    );
}

/* ---------------------------------------------------------------- intracity couriers */

function IntracityView({ entity }: { entity: string }) {
    const { theme } = useListTokens();
    const { data, err } = useDetail<IntracityDetail>(() => operatorChartsApi.intracity(entity), (d) => d, [entity]);
    const [filter, setFilter] = useState<'ALL' | RiderStatus>('ALL');
    if (!data) return <Loading err={err} />;
    const o = data.operator;
    const riders = filter === 'ALL' ? data.riders : data.riders.filter((r) => r.status === filter);
    const chips: ('ALL' | RiderStatus)[] = ['ALL', 'ON_DELIVERY', 'ON_DUTY', 'ON_DUTY_UNAVAILABLE', 'OFF_DUTY', 'INACTIVE'];
    const labelOf = (k: 'ALL' | RiderStatus) => (k === 'ALL' ? 'All' : data.riders.find((r) => r.status === k)?.status_label ?? k.replace(/_/g, ' ').toLowerCase());
    return (
        <View style={{ gap: 12 }}>
            <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                <StatChip label="Platform" value={o.platform_status_label || '—'} color={PLATFORM_COLOR[o.platform_status || ''] } />
                <StatChip label="Rating" value={o.rating ?? '—'} />
                <StatChip label="Service radius" value={o.service_radius_km ? `${Number(o.service_radius_km)} km` : '—'} />
                <StatChip label="Riders" value={String(data.riders.length)} />
                <StatChip label="On a delivery" value={String(data.rider_counts.ON_DELIVERY ?? 0)} color={RIDER_META.ON_DELIVERY.color} />
                <StatChip label="On duty" value={String((data.rider_counts.ON_DUTY ?? 0) + (data.rider_counts.ON_DUTY_UNAVAILABLE ?? 0))} color={RIDER_META.ON_DUTY.color} />
            </View>

            <Card title="Delivery rates" sub="Price = the greater of the minimum fee and base + per km + per kg (+ % of cargo value)">
                {data.rates.length ? (
                    <>
                        <Row head cells={['Mode', 'Base', 'Per km', 'Per kg', 'Minimum', 'Limits']} />
                        {data.rates.map((r) => (
                            <Row
                                key={r.mode}
                                cells={[
                                    `${r.mode_label}${r.is_active ? '' : ' (off)'}${Number(r.value_percent) ? ` · +${r.value_percent}%` : ''}`,
                                    ksh(r.base_fee),
                                    ksh(r.rate_per_km),
                                    Number(r.rate_per_kg) ? ksh(r.rate_per_kg) : '—',
                                    ksh(r.min_fee),
                                    [r.max_distance_km ? `${Number(r.max_distance_km)} km` : null, r.max_weight_kg ? `${Number(r.max_weight_kg)} kg` : null].filter(Boolean).join(' · ') || '—',
                                ]}
                            />
                        ))}
                    </>
                ) : (
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12.5 }}>No rates set yet.</Text>
                )}
            </Card>

            <Card title="Riders" sub="Status now: on a delivery, on duty (checked in today), off duty, or inactive">
                <View className="flex-row flex-wrap" style={{ gap: 6 }}>
                    {chips.map((k) => {
                        const on = filter === k;
                        const n = k === 'ALL' ? data.riders.length : data.rider_counts[k] ?? 0;
                        if (k !== 'ALL' && !n) return null;
                        return (
                            <Pressable
                                key={k}
                                onPress={() => setFilter(k)}
                                className="rounded-full px-3 py-1"
                                style={{ borderWidth: 1, borderColor: on ? theme.primary : '#cbd5e1', backgroundColor: on ? `${theme.primary}15` : 'transparent' }}
                            >
                                <Text style={{ color: on ? theme.primary : theme.textDark, fontFamily: theme.font.bold, fontSize: 11.5 }}>
                                    {labelOf(k)} · {n}
                                </Text>
                            </Pressable>
                        );
                    })}
                </View>
                {riders.length ? (
                    <>
                        <Row head cells={['Rider', 'Status', 'Vehicle', 'Last seen', 'Verified']} />
                        {riders.map((r) => (
                            <Row
                                key={r.id}
                                cells={[
                                    <View key="n">
                                        <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 12.5 }}>{r.name}</Text>
                                        {r.phone ? <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 11 }}>{r.phone}</Text> : null}
                                    </View>,
                                    <Text key="s" style={{ color: RIDER_META[r.status]?.color ?? theme.text, fontFamily: theme.font.bold, fontSize: 12 }}>
                                        {r.status_label}
                                    </Text>,
                                    `${r.mode_label}${r.vehicle_registration ? ` · ${r.vehicle_registration}` : ''}`,
                                    r.checked_in_at ? `In since ${new Date(r.checked_in_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} · ${ago(r.last_seen_at)}` : ago(r.last_seen_at),
                                    [r.id_verified ? 'ID' : null, r.phone_verified ? 'Phone' : null].filter(Boolean).join(' + ') || 'Not verified',
                                ]}
                            />
                        ))}
                    </>
                ) : (
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12.5 }}>No riders{filter !== 'ALL' ? ' with this status' : ''}.</Text>
                )}
            </Card>
        </View>
    );
}

/* ---------------------------------------------------------------- transport fares */

function FareDetail({ entity }: { entity: string }) {
    const { theme } = useListTokens();
    const { data, err } = useDetail<FareRoute[]>(() => operatorChartsApi.fareChart(entity), (d) => d.routes, [entity]);
    if (!data) return <Loading err={err} />;
    if (!data.length) return <EmptyState icon="bus-outline" title="No fares" />;
    const hours = (p: (string | null)[]) => (p[0] && p[1] ? `${p[0].slice(0, 5)}–${p[1].slice(0, 5)}` : null);
    return (
        <View style={{ gap: 12 }}>
            {data.map((r) => {
                const peak = r.peak_hours ? [hours(r.peak_hours.morning), hours(r.peak_hours.evening)].filter(Boolean).join(', ') : '';
                return (
                    <Card key={r.id ?? 'none'} title={r.title} sub={[r.description, peak ? `Peak: ${peak}` : null, `${r.fares.length} fare${r.fares.length === 1 ? '' : 's'}`].filter(Boolean).join(' · ')}>
                        <Row head cells={['From → To', 'Fare', 'Peak fare', 'Extra charges']} />
                        {r.fares.map((f) => (
                            <Row
                                key={f.id}
                                cells={[
                                    `${f.from} → ${f.to}`,
                                    ksh(f.fare),
                                    Number(f.fare_peak) ? ksh(f.fare_peak) : '—',
                                    f.charges.length ? f.charges.map((c) => `${c.title} ${ksh(c.price)}`).join(', ') : '—',
                                ]}
                            />
                        ))}
                        {!r.fares.length ? <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12.5 }}>No fares on this route.</Text> : null}
                    </Card>
                );
            })}
        </View>
    );
}
