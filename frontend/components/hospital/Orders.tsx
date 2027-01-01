// components/hospital/Orders.tsx
//
// Laboratory, radiology and physiotherapy orders (api/hospitalApi.ts `orders(kind)`):
//   OrdersDesk      a department's work list: open orders, add tests, write the report, close
//   OrderDetail     one order: its tests / procedures with charges, report, close
//   NewOrderSheet   order tests for a patient (from the patient file or a ward)
//   ServicesCatalogue  the hospital's own price list per department (from the master list)

import { C } from '@/utils/looks';
import hospitalApi, { errorOf, isOk, ORDER_META, rows, type EntityService, type OrderKind, type ServiceOrder } from '@/api/hospitalApi';
import { useAlert } from '@/components/common/AlertProvider';
import { CustomTextField } from '@/components/common/CustomTextField';
import { ChoiceChips, SearchField, SheetButton, useListTokens, useTextFilter } from '@/components/common/listScreen';
import { Pressable } from '@/components/common/StablePressable';
import { Banner, Card, dateTime, Empty, KV, Loading, money, Pill, Row, Section, Sheet, Tabs, type IconName } from '@/components/ui/mobileKit';
import { useAuth } from '@/context/AuthContext';
import { Ionicons } from '@expo/vector-icons';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Text, View } from 'react-native';

import { useLookups, type Lookups } from './hospitalShared';
import { t } from '@/utils/i18n';

const KINDS: OrderKind[] = ['LABORATORY', 'RADIOLOGY', 'PHYSIOTHERAPY'];

const linesOf = (o: ServiceOrder) => (o.examinations ?? o.procedures ?? []) as any[];
const lineName = (l: any) => l.examination_name ?? l.procedure_name ?? l.title ?? 'Item';
const lineCharge = (l: any) => l.examination_charge ?? l.procedure_charge ?? null;
const serviceTitle = (s: EntityService) => s.laboratory_service_title ?? s.radiology_service_title ?? s.physiotherapy_service_title ?? 'Service';

export function orderStatus(o: ServiceOrder): { label: string; tone: 'success' | 'warning' | 'info' | 'neutral' } {
    if (o.is_closed) return { label: t('Done'), tone: 'success' };
    if (o.is_paid) return { label: t('Paid'), tone: 'info' };
    return { label: o.status ? o.status.charAt(0) + o.status.slice(1).toLowerCase() : t('Open'), tone: 'warning' };
}

/* ------------------------------------------------------------------ desk */

export function OrdersDesk() {
    const [kind, setKind] = useState<OrderKind>('LABORATORY');
    const [view, setView] = useState<'OPEN' | 'DONE' | 'CATALOGUE'>('OPEN');
    const [list, setList] = useState<ServiceOrder[] | null>(null);
    const [openOrder, setOpenOrder] = useState<ServiceOrder | null>(null);
    const [q, setQ] = useState('');
    const lookups = useLookups(['departments']);

    const load = useCallback(async () => {
        setList(null);
        const res: any = await hospitalApi.orders(kind).list().catch(() => null);
        setList(rows<ServiceOrder>(res));
    }, [kind]);
    useEffect(() => {
        if (view !== 'CATALOGUE') void load();
    }, [load, view]);

    const inView = (list ?? []).filter((o) => (view === 'DONE' ? o.is_closed : !o.is_closed));
    const shown = useTextFilter(inView, q, (o) => [o.dependant_name, o.reference_number, o.origin_department_title, o.destination_department_title]);
    return (
        <>
            <Tabs<OrderKind> value={kind} onChange={setKind} options={KINDS.map((k) => ({ value: k, label: ORDER_META[k].label, icon: ORDER_META[k].icon as IconName }))} />
            <Tabs<'OPEN' | 'DONE' | 'CATALOGUE'>
                value={view}
                onChange={setView}
                options={[
                    { value: 'OPEN', label: t('Work list'), badge: (list ?? []).filter((o) => !o.is_closed).length || undefined },
                    { value: 'DONE', label: t('Done') },
                    { value: 'CATALOGUE', label: t('Price list'), icon: 'pricetags-outline' },
                ]}
            />
            {view === 'CATALOGUE' ? (
                <ServicesCatalogue kind={kind} lookups={lookups} />
            ) : (
                <>
                    {!list ? <Loading /> : null}
                    {inView.length ? <SearchField variant="mobile" value={q} onChangeText={setQ} placeholder={t('Patient or reference')} /> : null}
                    {inView.length && q.trim() && !shown.length ? <Empty icon="search-outline" title={t('No orders match “{q}”', { q: q.trim() })} /> : null}
                    {list && !inView.length ? <Empty icon={ORDER_META[kind].icon as IconName} title={view === 'DONE' ? t('Nothing done yet') : t('No open orders')} text={t('Orders made from patient files and wards land here.')} /> : null}
                    {shown.length ? (
                        <Card padded={false}>
                            {shown.map((o, i) => (
                                <OrderRow key={o.id} order={o} kind={kind} first={i === 0} onPress={() => setOpenOrder(o)} />
                            ))}
                        </Card>
                    ) : null}
                </>
            )}
            <OrderDetail kind={kind} order={openOrder} onClose={() => setOpenOrder(null)} onChanged={(o) => { setOpenOrder(o); void load(); }} />
        </>
    );
}

export function OrderRow({ order: o, kind, first, onPress, showPatient = true }: { order: ServiceOrder; kind: OrderKind; first?: boolean; onPress: () => void; showPatient?: boolean }) {
    const { theme } = useListTokens();
    const st = orderStatus(o);
    const n = linesOf(o).length;
    return (
        <Row
            first={first}
            icon={ORDER_META[kind].icon as IconName}
            color={ORDER_META[kind].color}
            title={showPatient ? o.dependant_name : `${ORDER_META[kind].label} · ${o.destination_department_title}`}
            subtitle={t('{n} {line}{value} · from {origin_department_title} · {dateTime}', { n, line: ORDER_META[kind].line, value: n === 1 ? '' : 's', origin_department_title: o.origin_department_title, dateTime: dateTime(o.created) })}
            onPress={onPress}
            right={
                <View style={{ alignItems: 'flex-end', gap: 3 }}>
                    <Pill label={st.label} tone={st.tone} />
                    {o.order_total_price ? <Text style={{ color: theme.textDark, fontFamily: theme.font.semibold, fontSize: 13 }}>{money(o.order_total_price)}</Text> : null}
                </View>
            }
        />
    );
}

/* ------------------------------------------------------------------ one order */

export function OrderDetail({ kind, order, onClose, onChanged }: { kind: OrderKind; order: ServiceOrder | null; onClose: () => void; onChanged: (o: ServiceOrder) => void }) {
    const { theme } = useListTokens();
    const { user } = useAuth() as any;
    const alert = useAlert();
    const api = hospitalApi.orders(kind);
    const [services, setServices] = useState<EntityService[]>([]);
    const [report, setReport] = useState('');
    const [busy, setBusy] = useState<string | null>(null);

    useEffect(() => {
        if (!order) return;
        setReport('');
        api.services(order.destination_department)
            .then((res: any) => setServices(rows<EntityService>(res)))
            .catch(() => setServices([]));
    }, [order?.id]); // eslint-disable-line react-hooks/exhaustive-deps

    if (!order) return null;
    const lines = linesOf(order);
    const picked = new Set(lines.map((l) => String(l.examination ?? l.procedure)));

    const run = async (label: string, call: Promise<any>, ok: string) => {
        setBusy(label);
        try {
            const res: any = await call;
            if (isOk(res)) {
                const next = res.data?.[api.responseKey];
                if (next) onChanged(next);
                if (ok) alert(t('Done'), ok, undefined, 'success');
            } else alert(t('Not done'), errorOf(res, 'Try again.'));
        } finally {
            setBusy(null);
        }
    };

    const total = lines.reduce((s, l) => s + Number(lineCharge(l) || 0), 0);
    return (
        <Sheet visible={!!order} onClose={onClose} title={order.dependant_name} subtitle={t('{label} · {value} · from {origin_department_title}', { label: ORDER_META[kind].label, value: order.reference_number ?? '', origin_department_title: order.origin_department_title })}>
            <View className="flex-row flex-wrap" style={{ gap: 6 }}>
                <Pill label={orderStatus(order).label} tone={orderStatus(order).tone} />
                <Pill label={order.is_paid ? t('Paid') : t('Not paid')} tone={order.is_paid ? 'success' : 'warning'} icon={order.is_paid ? 'checkmark' : 'time-outline'} />
            </View>
            <Section title={`${ORDER_META[kind].label} ${ORDER_META[kind].line}s`}>
                {lines.length ? (
                    <Card padded={false}>
                        {lines.map((l, i) => (
                            <Row
                                key={l.id}
                                first={i === 0}
                                icon="ellipse-outline"
                                color={ORDER_META[kind].color}
                                title={lineName(l)}
                                subtitle={l.report ? t('Result: {report}', { report: l.report }) : undefined}
                                right={
                                    <View className="flex-row items-center" style={{ gap: 10 }}>
                                        <Text style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 13.5 }}>{money(lineCharge(l))}</Text>
                                        {!order.is_closed ? (
                                            <Pressable onPress={() => run('remove', api.removeLine(l.id), '')} hitSlop={8}>
                                                <Ionicons name="close-circle" size={18} color={C.danger} />
                                            </Pressable>
                                        ) : null}
                                    </View>
                                }
                            />
                        ))}
                    </Card>
                ) : (
                    <Banner text={t('No {line}s yet. Add them below.', { line: ORDER_META[kind].line })} tone="info" />
                )}
                <KV label={t('Total')} value={money(total || order.order_total_price)} strong />
            </Section>
            {!order.is_closed ? (
                <>
                    <Section title={t('Add {line}s', { line: ORDER_META[kind].line })} hint={services.length ? undefined : t('No {label} price list for {destination_department_title}. Add services under Orders → Price list.', { label: ORDER_META[kind].label.toLowerCase(), destination_department_title: order.destination_department_title })}>
                        <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                            {services
                                .filter((s) => !picked.has(String(s.id)))
                                .map((s) => (
                                    <Pressable key={s.id} onPress={() => run(`add-${s.id}`, api.addLine(order.id, s.id), '')} className="flex-row items-center rounded-full px-3 py-1.5" style={{ gap: 6, backgroundColor: `${ORDER_META[kind].color}14` }}>
                                        <Ionicons name="add" size={14} color={ORDER_META[kind].color} />
                                        <Text style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 13 }}>
                                            {serviceTitle(s)} · {money(s.charge)}
                                        </Text>
                                    </Pressable>
                                ))}
                        </View>
                    </Section>
                    <Section title={t('Report')}>
                        <CustomTextField value={report} onChangeText={setReport} multiline placeholder={t('Findings / results')} />
                        <View className="flex-row" style={{ gap: 8 }}>
                            <SheetButton label={t('Save report')} variant="secondary" grow loading={busy === 'report'} disabled={!report.trim()} onPress={() => run('report', api.update(order.id, { report: report.trim(), processed_by: user?.id, reported_by: user?.id }), t("Report saved."))} />
                            <SheetButton label={t('Close order')} icon="checkmark-done-outline" grow loading={busy === 'close'} onPress={() => run('close', api.update(order.id, { ...(report.trim() ? { report: report.trim() } : {}), reported_by: user?.id, is_closed: true }), 'Order closed.')} />
                        </View>
                    </Section>
                </>
            ) : null}
        </Sheet>
    );
}

/* ------------------------------------------------------------------ new order */

export function NewOrderSheet({
    visible,
    onClose,
    dependant,
    patientName,
    admission,
    lookups,
    onCreated,
}: {
    visible: boolean;
    onClose: () => void;
    dependant: string;
    patientName: string;
    admission?: string;
    lookups: Lookups;
    onCreated: (kind: OrderKind, order: ServiceOrder) => void;
}) {
    const [kind, setKind] = useState<OrderKind>('LABORATORY');
    const [origin, setOrigin] = useState('');
    const [dest, setDest] = useState('');
    const [comment, setComment] = useState('');
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState<string | null>(null);
    const destinations = lookups.deptOf(ORDER_META[kind].dept);
    const origins = lookups.departments.filter((d) => !['LABORATORY', 'RADIOLOGY', 'PHYSIOTHERAPY', 'PHARMACY'].includes(String(d.department_type)));

    useEffect(() => {
        setDest(destinations[0]?.id ?? '');
    }, [kind, destinations.length]); // eslint-disable-line react-hooks/exhaustive-deps
    useEffect(() => {
        if (!origin && origins[0]) setOrigin(origins[0].id);
    }, [origins.length]); // eslint-disable-line react-hooks/exhaustive-deps

    const create = async () => {
        setErr(null);
        setBusy(true);
        try {
            const res: any = await hospitalApi.orders(kind).create({ dependant, origin_department: origin, destination_department: dest, referral_comment: comment.trim() || undefined, ...(admission ? { admission } : {}) });
            if (isOk(res)) {
                setComment('');
                onCreated(kind, res.data[hospitalApi.orders(kind).responseKey]);
            } else setErr(errorOf(res, t("The order could not be made.")));
        } finally {
            setBusy(false);
        }
    };

    return (
        <Sheet visible={visible} onClose={onClose} title={t('New order')} subtitle={t('For {patientName}. Add the tests next.', { patientName })} footer={<SheetButton label={t('Create order')} icon="arrow-forward" loading={busy} disabled={!origin || !dest} onPress={create} />}>
            <ChoiceChips<OrderKind> label={t('Order')} options={KINDS.map((k) => ({ value: k, label: ORDER_META[k].label }))} value={kind} onChange={setKind} />
            {destinations.length ? (
                <ChoiceChips<string> label={t('To department')} options={destinations.map((d) => ({ value: d.id, label: d.title }))} value={dest} onChange={setDest} />
            ) : (
                <Banner text={t('No {label} department yet. Add one with type {dept} under Departments.', { label: ORDER_META[kind].label.toLowerCase(), dept: ORDER_META[kind].dept })} tone="warning" />
            )}
            <ChoiceChips<string> label={t('Requested from')} options={origins.map((d) => ({ value: d.id, label: d.title }))} value={origin} onChange={setOrigin} />
            <CustomTextField label={t('Clinical note (optional)')} value={comment} onChangeText={setComment} multiline placeholder={t('Why the test is needed')} />
            {err ? <Banner text={err} tone="danger" /> : null}
        </Sheet>
    );
}

/* ------------------------------------------------------------------ price list */

export function ServicesCatalogue({ kind, lookups }: { kind: OrderKind; lookups: Lookups }) {
    const { theme } = useListTokens();
    const alert = useAlert();
    const api = hospitalApi.orders(kind);
    const depts = lookups.deptOf(ORDER_META[kind].dept);
    const [dept, setDept] = useState('');
    const [list, setList] = useState<EntityService[] | null>(null);
    const [adding, setAdding] = useState(false);
    const [q, setQ] = useState('');
    const [found, setFound] = useState<{ id: string; title: string }[]>([]);
    const [pick, setPick] = useState<{ id: string; title: string } | null>(null);
    const [charge, setCharge] = useState('');
    const [editing, setEditing] = useState<EntityService | null>(null);

    useEffect(() => {
        if (!dept && depts[0]) setDept(depts[0].id);
    }, [depts.length]); // eslint-disable-line react-hooks/exhaustive-deps
    const load = useCallback(async () => {
        setList(null);
        const res: any = await api.services(dept || undefined).catch(() => null);
        setList(rows<EntityService>(res));
    }, [kind, dept]); // eslint-disable-line react-hooks/exhaustive-deps
    useEffect(() => {
        void load();
    }, [load]);
    useEffect(() => {
        if (q.trim().length < 2) return setFound([]);
        const h = setTimeout(async () => {
            const res: any = await api.searchMaster(q.trim()).catch(() => null);
            setFound(rows(res).map((x: any) => ({ id: String(x.id), title: x.title ?? x.name })));
        }, 300);
        return () => clearTimeout(h);
    }, [q, kind]); // eslint-disable-line react-hooks/exhaustive-deps

    const save = async () => {
        const res: any = editing ? await api.updateService(editing.id, charge) : pick ? await api.addService(pick.id, dept, charge) : null;
        if (isOk(res)) {
            setAdding(false);
            setEditing(null);
            setPick(null);
            setQ('');
            setCharge('');
            void load();
        } else alert(t('Not saved'), errorOf(res, 'Try again.'));
    };

    const filtered = useMemo(() => (list ?? []).filter((s) => !dept || !s.department || s.department === dept), [list, dept]);
    return (
        <>
            {depts.length > 1 ? <ChoiceChips<string> options={depts.map((d) => ({ value: d.id, label: d.title }))} value={dept} onChange={setDept} /> : null}
            {!depts.length ? <Banner text={t('Add a department of type {dept} first.', { dept: ORDER_META[kind].dept })} tone="warning" /> : <SheetButton label={t('Add a {line}', { line: ORDER_META[kind].line })} icon="add-circle-outline" onPress={() => setAdding(true)} />}
            {!list ? <Loading /> : null}
            {list && !filtered.length ? <Empty icon="pricetags-outline" title={t('No services priced yet')} text={t('Pick services from the master list and set your charge.')} /> : null}
            {filtered.length ? (
                <Card padded={false}>
                    {filtered.map((s, i) => (
                        <Row key={s.id} first={i === 0} icon={ORDER_META[kind].icon as IconName} color={ORDER_META[kind].color} title={serviceTitle(s)} subtitle={s.department_title ?? undefined} onPress={() => { setEditing(s); setCharge(String(Number(s.charge))); }} right={<Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{money(s.charge)}</Text>} />
                    ))}
                </Card>
            ) : null}
            <Sheet visible={adding || !!editing} onClose={() => { setAdding(false); setEditing(null); setPick(null); }} title={editing ? serviceTitle(editing) : t('Add a {line}', { line: ORDER_META[kind].line })} subtitle={editing ? t('Change the charge') : t('Search the master list, then set your charge')} footer={<SheetButton label={t('Save')} icon="save-outline" disabled={!Number(charge) || (!editing && !pick)} onPress={save} />}>
                {!editing ? (
                    <>
                        <CustomTextField label={t('Search')} value={q} onChangeText={setQ} placeholder={t('e.g. Full haemogram')} />
                        <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                            {found.map((f) => (
                                <Pressable key={f.id} onPress={() => setPick(f)} className="rounded-full px-3 py-1.5" style={{ backgroundColor: pick?.id === f.id ? theme.primary : `${theme.primary}12` }}>
                                    <Text style={{ color: pick?.id === f.id ? '#fff' : theme.text, fontFamily: theme.font.semibold, fontSize: 13 }}>{f.title}</Text>
                                </Pressable>
                            ))}
                        </View>
                    </>
                ) : null}
                <CustomTextField label={t('Charge (KES)')} value={charge} onChangeText={(v) => setCharge(v.replace(/[^\d.]/g, ''))} keyboardType="decimal-pad" />
            </Sheet>
        </>
    );
}
