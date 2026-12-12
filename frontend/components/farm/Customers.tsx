// components/farm/Customers.tsx — monthly customers (backend farms/accounts.py).
//
//   Round      today's drops from the standing orders: what to load, each stop ticked off
//              (quantities editable); customers on hold or over their limit are flagged.
//   Customers  who takes what, what each owes, overdue days; open one for its bills, drops and
//              payments, record a payment, bill now, edit the standing order.
//   Bills      open / overdue / paid bills with a "remind now" button. Bills go out on each
//              customer's bill day and reminders before / on / after the due date by themselves.

import farmsApi, { ksh, num, type FarmBill, type FarmCustomer, type RoundStop } from '@/api/farmsApi';
import { useAlert } from '@/components/common/AlertProvider';
import { CustomTextField } from '@/components/common/CustomTextField';
import { AdminFormSheet, ChoiceChips, FormRow, FormSection, SegmentedControl, SheetButton, StatChip, useListTokens } from '@/components/common/listScreen';
import { Card, IconButton, Muted, PickList, Pill, Row, Status, today, useFields, useLoad, useSubmit } from '@/components/transport/ui';
import React, { useMemo, useState } from 'react';
import { Text, View } from 'react-native';

type Seg = 'ROUND' | 'CUSTOMERS' | 'BILLS';
const DAYS: [string, string][] = [['1', 'Mon'], ['2', 'Tue'], ['3', 'Wed'], ['4', 'Thu'], ['5', 'Fri'], ['6', 'Sat'], ['7', 'Sun']];
const daysLabel = (d: string) => (d === '1234567' ? 'every day' : d === '123456' ? 'Mon–Sat' : d === '12345' ? 'weekdays' : DAYS.filter(([k]) => d.includes(k)).map(([, l]) => l).join(', '));
const RED = '#ef4444';
const AMBER = '#f59e0b';
const GREEN = '#10b981';

export default function Customers() {
    const [seg, setSeg] = useState<Seg>('ROUND');
    return (
        <View style={{ gap: 12 }}>
            <SegmentedControl<Seg>
                value={seg}
                onChange={setSeg}
                options={[
                    { key: 'ROUND', label: 'Today’s round' },
                    { key: 'CUSTOMERS', label: 'Customers' },
                    { key: 'BILLS', label: 'Bills' },
                ]}
            />
            {seg === 'ROUND' ? <Round /> : seg === 'CUSTOMERS' ? <CustomerList /> : <Bills />}
        </View>
    );
}

/* ------------------------------------------------------------------ round */

export function Round() {
    const [day, setDay] = useState(today());
    const r = useLoad(() => farmsApi.round(day), [day]);
    const [route, setRoute] = useState('');
    const d = r.data;
    const stops = (d?.stops ?? []).filter((s) => !route || s.customer.route === route);
    const left = stops.filter((s) => !s.done && s.customer.status === 'ACTIVE' && !s.customer.held).length;
    const missed = stops.filter((s) => s.state === 'MISSED').length;
    return (
        <View style={{ gap: 12 }}>
            <Card title="Delivery round" sub="From the standing orders: each stop shows the subscription plus anything owed from a missed day. Mark it delivered (quantities editable) or not delivered with the reason.">
                <View className="flex-row flex-wrap items-end" style={{ gap: 8 }}>
                    <View style={{ width: 160 }}>
                        <CustomTextField label="Day" value={day} onChangeText={setDay} />
                    </View>
                    {d?.routes.length ? (
                        <ChoiceChips label="Route" options={[{ value: '', label: 'All' }, ...d.routes.map((x) => ({ value: x, label: x }))]} value={route} onChange={setRoute} />
                    ) : null}
                </View>
                {d ? (
                    <>
                        <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                            <StatChip label="Stops left" value={String(left)} color={left ? AMBER : GREEN} />
                            {missed ? <StatChip label="Not delivered" value={String(missed)} color={RED} /> : null}
                            {d.to_load.map((x) => (
                                <StatChip key={x.produce} label={`Load ${x.produce}`} value={`${num(x.quantity)} ${x.unit} (store ${num(x.in_store)})`} color={Number(x.in_store) < Number(x.quantity) ? RED : undefined} />
                            ))}
                        </View>
                        {!d.stops.length ? <Muted>No standing deliveries on this day. Add customers and their standing orders under Customers.</Muted> : null}
                    </>
                ) : (
                    <Status error={r.error} loading={r.loading} />
                )}
            </Card>
            {stops.map((s) => (
                <Stop key={s.customer.id} stop={s} day={day} reasons={d?.reasons ?? []} onDone={() => void r.reload()} />
            ))}
        </View>
    );
}

function Stop({ stop, day, reasons, onDone }: { stop: RoundStop; day: string; reasons: { key: string; label: string }[]; onDone: () => void }) {
    const alert = useAlert();
    const { theme } = useListTokens();
    const c = stop.customer;
    const open = stop.items.filter((i) => !i.records.length);
    // Suggested = this day's subscription + any make-up owed from a missed / short drop.
    const [qty, setQty] = useState<Record<string, string>>(() => Object.fromEntries(stop.items.map((i) => [i.produce.id, i.quantity])));
    const [note, setNote] = useState('');
    const [saving, setSaving] = useState(false);
    const [missing, setMissing] = useState(false);
    const paused = c.status !== 'ACTIVE';
    const send = async (despite_hold = false) => {
        setSaving(true);
        try {
            const items = open.map((i) => ({ produce: i.produce.id, quantity: qty[i.produce.id] || '0' }));
            const res = await farmsApi.deliver({ customer: c.id, day, items, despite_hold, note });
            if (res.warnings?.length) alert('Delivered', res.warnings.join('\n'), undefined, 'warning');
            onDone();
        } catch (e: any) {
            alert('Not recorded', e?.message, undefined, 'danger');
        } finally {
            setSaving(false);
        }
    };
    const undo = (id: string) =>
        alert('Undo this?', undefined, [
            { text: 'Keep', style: 'cancel' },
            {
                text: 'Undo',
                style: 'destructive',
                onPress: async () => {
                    try {
                        await farmsApi.removeDelivery(id);
                        onDone();
                    } catch (e: any) {
                        alert('Not undone', e?.message, undefined, 'danger');
                    }
                },
            },
        ]);
    const tint = stop.state === 'DELIVERED' ? GREEN : stop.state === 'MISSED' ? RED : c.held ? RED : c.days_overdue ? AMBER : undefined;
    const badge =
        stop.state === 'DELIVERED' ? <Pill label="Delivered" color={GREEN} /> : stop.state === 'MISSED' ? <Pill label="Not delivered" color={RED} /> : paused ? <Pill label="Paused" color="#64748b" /> : null;
    return (
        <Card tint={tint} title={c.name} sub={[c.route, c.address, c.phone].filter(Boolean).join(' · ')} right={badge}>
            {c.held ? <Text style={{ color: RED, fontSize: 12.5 }}>On hold: owes {ksh(c.owes)}, {c.days_overdue} days overdue.</Text> : c.days_overdue ? <Text style={{ color: AMBER, fontSize: 12.5 }}>Owes {ksh(c.owes)}, {c.days_overdue} days overdue.</Text> : null}
            {c.over_limit ? <Text style={{ color: AMBER, fontSize: 12.5 }}>Over the credit limit.</Text> : null}
            {stop.items.map((i) => {
                const carried = Number(i.carried_in) > 0;
                return (
                    <View key={i.produce.id} style={{ gap: 4 }}>
                        <View className="flex-row items-center" style={{ gap: 8 }}>
                            <View style={{ flex: 1 }}>
                                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 13 }}>{i.produce.title}</Text>
                                <Text style={{ color: carried ? AMBER : theme.textDark, fontFamily: theme.font.medium, fontSize: 12 }}>
                                    Subscription {num(i.ordered)} {i.produce.unit}
                                    {carried ? ` + ${num(i.carried_in)} owed from a missed day = ${num(i.quantity)} ${i.produce.unit}` : ''} · {ksh(i.unit_price)}/{i.produce.unit}
                                </Text>
                            </View>
                            {!i.records.length && !paused ? (
                                <View style={{ width: 110 }}>
                                    <CustomTextField label={`${i.produce.unit} given`} keyboardType="decimal-pad" value={qty[i.produce.id] ?? ''} onChangeText={(x) => setQty((p) => ({ ...p, [i.produce.id]: x }))} />
                                </View>
                            ) : null}
                        </View>
                        {i.records.map((r: any) => (
                            <View key={r.id} className="flex-row items-center" style={{ gap: 8 }}>
                                <Text style={{ flex: 1, color: r.status === 'MISSED' ? RED : GREEN, fontFamily: theme.font.medium, fontSize: 12.5 }}>
                                    {r.status === 'MISSED'
                                        ? `Not delivered: ${r.reason_label}${r.note ? ` (“${r.note}”)` : ''}${Number(r.carry_forward) ? ` · ${num(r.carry_forward)} ${i.produce.unit} carried to the next round` : ' · not carried'}`
                                        : `Delivered ${num(r.quantity)} ${i.produce.unit}${Number(r.carry_forward) ? ` · ${num(r.carry_forward)} still owed` : ''}${r.note ? ` (“${r.note}”)` : ''}`}
                                </Text>
                                {r.status === 'MISSED' || !r.billed ? <IconButton icon="arrow-undo-outline" label="Undo" onPress={() => undo(r.id)} /> : null}
                            </View>
                        ))}
                    </View>
                );
            })}
            {open.length && !paused ? (
                <>
                    <CustomTextField label="Note (optional)" placeholder="Left with the watchman, brought double…" value={note} onChangeText={setNote} />
                    <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                        {c.held ? (
                            <SheetButton label="Deliver anyway" variant="danger" loading={saving} onPress={() => void send(true)} />
                        ) : (
                            <SheetButton label="Delivered" icon="checkmark" loading={saving} onPress={() => void send()} />
                        )}
                        <SheetButton label="Not delivered" icon="close" variant="secondary" onPress={() => setMissing(true)} />
                    </View>
                </>
            ) : null}
            {missing ? (
                <MissSheet
                    customer={c.name}
                    reasons={reasons}
                    items={open}
                    onClose={() => setMissing(false)}
                    onSave={(d) => farmsApi.missed({ customer: c.id, day, ...d })}
                    onSaved={(msg) => {
                        setMissing(false);
                        if (msg) alert('Marked not delivered', msg, undefined, 'info');
                        onDone();
                    }}
                />
            ) : null}
        </Card>
    );
}

function MissSheet({
    customer,
    reasons,
    items,
    onClose,
    onSave,
    onSaved,
}: {
    customer: string;
    reasons: { key: string; label: string }[];
    items: RoundStop['items'];
    onClose: () => void;
    onSave: (d: { reason: string; note: string; carry: boolean }) => Promise<any>;
    onSaved: (note?: string) => void;
}) {
    const { v, set, bind } = useFields({ reason: reasons[0]?.key ?? 'CUSTOMER_AWAY', note: '', carry: true });
    const s = useSubmit();
    const owed = items.map((i) => `${num(i.quantity)} ${i.produce.unit} ${i.produce.title}`).join(', ');
    return (
        <AdminFormSheet visible onClose={onClose} title={`Not delivered to ${customer}`} icon="close-circle-outline" submitting={s.saving} error={s.error} onSubmit={() => void s.run(() => onSave(v), (r) => onSaved(r?.note))}>
            <ChoiceChips
                label="Why"
                options={reasons.map((r) => ({ value: r.key, label: r.label }))}
                value={v.reason}
                onChange={(x) => {
                    set('reason', x);
                    if (x === 'REFUSED') set('carry', false);
                }}
            />
            <CustomTextField label={v.reason === 'OTHER' ? 'What happened (required)' : 'Note'} placeholder="Gate locked, called twice, no answer…" {...bind('note')} />
            <ChoiceChips
                label={`Bring it next time? (${owed})`}
                options={[
                    { value: 'yes', label: 'Yes, add it to the next round' },
                    { value: 'no', label: 'No, they don’t want it' },
                ]}
                value={v.carry ? 'yes' : 'no'}
                onChange={(x) => set('carry', x === 'yes')}
            />
            <Muted>Nothing is billed for a missed drop. With “yes”, the next round asks for the usual quantity plus this (e.g. double milk tomorrow).</Muted>
        </AdminFormSheet>
    );
}

/* ------------------------------------------------------------------ customers */

function CustomerList() {
    const [q, setQ] = useState('');
    const [owing, setOwing] = useState(false);
    const list = useLoad(() => farmsApi.customers({ q, owing }), [q, owing]);
    const [open, setOpen] = useState<string | null>(null);
    const [editing, setEditing] = useState<FarmCustomer | 'new' | null>(null);
    const [settings, setSettings] = useState(false);
    const d = list.data;
    if (open) return <CustomerView id={open} onBack={() => { setOpen(null); void list.reload(); }} />;
    return (
        <Card
            title="Monthly customers"
            sub="They take produce on a standing order and pay once a month. Bills and reminders go out by themselves."
            right={
                <View className="flex-row" style={{ gap: 6 }}>
                    <SheetButton label="How they pay" variant="ghost" onPress={() => setSettings(true)} />
                    <SheetButton label="Add customer" icon="add" onPress={() => setEditing('new')} />
                </View>
            }
        >
            <View className="flex-row flex-wrap items-end" style={{ gap: 8 }}>
                <View style={{ flex: 1, minWidth: 200 }}>
                    <CustomTextField label="Search" placeholder="Name, phone, route" value={q} onChangeText={setQ} />
                </View>
                <ChoiceChips label="Show" options={[{ value: 'all', label: 'All' }, { value: 'owing', label: 'Owing' }]} value={owing ? 'owing' : 'all'} onChange={(x) => setOwing(x === 'owing')} />
            </View>
            {d ? (
                <>
                    <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                        <StatChip label="Customers" value={String(d.customers.length)} />
                        <StatChip label="Owed to the farm" value={ksh(d.total_owed)} />
                        <StatChip label="Overdue" value={ksh(d.total_overdue)} color={Number(d.total_overdue) ? RED : GREEN} />
                        <StatChip label="Defaulters" value={String(d.defaulters)} color={d.defaulters ? RED : GREEN} />
                    </View>
                    <Row head cells={['Customer', 'Standing order', 'Owes', 'Status']} flex={[1.4, 1.8, 0.9, 0.9]} />
                    {d.customers.map((c) => (
                        <Row
                            key={c.id}
                            flex={[1.4, 1.8, 0.9, 0.9]}
                            onPress={() => setOpen(c.id)}
                            cells={[
                                `${c.name}${c.route ? ` · ${c.route}` : ''}`,
                                c.lines.map((l) => `${num(l.quantity)} ${l.produce.unit} ${l.produce.title} ${daysLabel(l.days)}`).join('; ') || '—',
                                ksh(c.owes),
                                c.held ? (
                                    <Pill key="s" label="On hold" color={RED} />
                                ) : c.days_overdue ? (
                                    <Pill key="s" label={`${c.days_overdue}d overdue`} color={AMBER} />
                                ) : c.status !== 'ACTIVE' ? (
                                    <Pill key="s" label={c.status_label} color="#64748b" />
                                ) : (
                                    <Pill key="s" label="Good" color={GREEN} />
                                ),
                            ]}
                        />
                    ))}
                    {!d.customers.length ? <Muted>No customers yet. Add the households, hotels and schools you deliver to.</Muted> : null}
                </>
            ) : (
                <Status error={list.error} loading={list.loading} />
            )}
            {editing ? (
                <CustomerSheet
                    customer={editing === 'new' ? null : editing}
                    kinds={d?.kinds ?? []}
                    onClose={() => setEditing(null)}
                    onSaved={() => {
                        setEditing(null);
                        void list.reload();
                    }}
                />
            ) : null}
            {settings && d ? <SettingsSheet initial={d.settings} onClose={() => setSettings(false)} onSaved={() => { setSettings(false); void list.reload(); }} /> : null}
        </Card>
    );
}

function CustomerView({ id, onBack }: { id: string; onBack: () => void }) {
    const alert = useAlert();
    const c = useLoad(() => farmsApi.customer(id), [id]);
    const [editing, setEditing] = useState(false);
    const [paying, setPaying] = useState(false);
    const x = c.data;
    const billNow = async () => {
        try {
            const res = await farmsApi.billNow(id);
            alert('Bill made', `${res.bill.number}: ${ksh(res.bill.balance)} due ${res.bill.due_on}. The customer was sent it.`, undefined, 'success');
            void c.reload();
        } catch (e: any) {
            alert('No bill', e?.message, undefined, 'danger');
        }
    };
    if (!x) return <Status error={c.error} loading={c.loading} />;
    return (
        <View style={{ gap: 12 }}>
            <Card
                title={x.name}
                sub={[x.kind.toLowerCase(), x.route, x.address, x.phone].filter(Boolean).join(' · ')}
                right={<IconButton icon="arrow-back" label="All customers" onPress={onBack} />}
            >
                <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                    <StatChip label="Owes" value={ksh(x.owes)} color={Number(x.overdue) ? RED : undefined} />
                    <StatChip label="Overdue" value={x.days_overdue ? `${ksh(x.overdue)} · ${x.days_overdue}d` : '—'} color={x.days_overdue ? RED : GREEN} />
                    <StatChip label="Not billed yet" value={ksh(x.unbilled)} />
                    {Number(x.credit) ? <StatChip label="Credit" value={ksh(x.credit)} color={GREEN} /> : null}
                    <StatChip label="Next bill" value={x.next_bill_on} />
                </View>
                <Muted>
                    Billed on day {x.bill_day} of each month, pay within {x.pay_within_days} days
                    {Number(x.credit_limit) ? ` · limit ${ksh(x.credit_limit)}` : ''}
                    {x.hold_after_days ? ` · deliveries pause after ${x.hold_after_days} days overdue` : ''}
                    {x.reminders_on ? '' : ' · reminders OFF'}
                    {x.is_user ? ' · also emailed (WaziPOS user)' : ''}
                </Muted>
                <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                    <SheetButton label="Record payment" icon="cash-outline" onPress={() => setPaying(true)} />
                    <SheetButton label="Bill now" variant="secondary" onPress={() => void billNow()} />
                    <SheetButton label="Edit" variant="ghost" onPress={() => setEditing(true)} />
                </View>
            </Card>
            <Card title="Standing order">
                {x.lines.map((l) => (
                    <Row key={l.id} cells={[l.produce.title, `${num(l.quantity)} ${l.produce.unit}`, daysLabel(l.days), `${ksh(l.unit_price)}/${l.produce.unit}${l.agreed_price ? ' (agreed)' : ''}`]} />
                ))}
                {!x.lines.length ? <Muted>No standing order: deliveries can still be recorded from the round.</Muted> : null}
            </Card>
            <Card title="Bills">
                {(x.bills ?? []).map((b) => <BillRow key={b.id} b={b} onChanged={() => void c.reload()} />)}
                {!x.bills?.length ? <Muted>No bills yet.</Muted> : null}
            </Card>
            <Card title="Payments">
                {(x.payments ?? []).map((p) => (
                    <Row key={p.id} cells={[p.paid_on, p.method_label, p.reference || '—', ksh(p.amount)]} />
                ))}
                {!x.payments?.length ? <Muted>No payments yet.</Muted> : null}
            </Card>
            <Card title="Deliveries" sub="Latest first: given of owed (subscription + make-up), and every missed day with the reason. A drop not billed yet can be removed if entered by mistake.">
                {(x.deliveries ?? []).slice(0, 60).map((dl) => (
                    <Row
                        key={dl.id}
                        flex={[0.9, 1.4, 1.6, 0.8, 0.5]}
                        cells={[
                            dl.delivered_on,
                            dl.produce.title,
                            dl.status === 'MISSED'
                                ? `Not delivered: ${dl.reason_label}${dl.note ? ` (“${dl.note}”)` : ''}`
                                : `${num(dl.quantity)} of ${num(Number(dl.ordered) + Number(dl.carried_in))} ${dl.produce.unit}${dl.note ? ` (“${dl.note}”)` : ''}`,
                            dl.status === 'MISSED' ? '—' : ksh(dl.amount),
                            dl.billed ? (
                                <Pill key="b" label="billed" color="#64748b" />
                            ) : (
                                <IconButton
                                    key="r"
                                    icon="trash-outline"
                                    label=""
                                    color={RED}
                                    onPress={() =>
                                        alert('Remove this delivery?', 'The produce goes back to the store.', [
                                            { text: 'Keep', style: 'cancel' },
                                            {
                                                text: 'Remove',
                                                style: 'destructive',
                                                onPress: async () => {
                                                    try {
                                                        await farmsApi.removeDelivery(dl.id);
                                                        void c.reload();
                                                    } catch (e: any) {
                                                        alert('Not removed', e?.message, undefined, 'danger');
                                                    }
                                                },
                                            },
                                        ])
                                    }
                                />
                            ),
                        ]}
                    />
                ))}
            </Card>
            {editing ? <CustomerSheet customer={x} kinds={[]} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); void c.reload(); }} /> : null}
            {paying ? <PaySheet customer={x} onClose={() => setPaying(false)} onSaved={() => { setPaying(false); void c.reload(); }} /> : null}
        </View>
    );
}

const KIND_DEFAULT = ['HOUSEHOLD', 'HOTEL', 'RESTAURANT', 'SCHOOL', 'HOSPITAL', 'SHOP', 'OFFICE', 'OTHER'];

function CustomerSheet({ customer, kinds, onClose, onSaved }: { customer: FarmCustomer | null; kinds: string[]; onClose: () => void; onSaved: () => void }) {
    const produce = useLoad(() => farmsApi.produce());
    const { v, set, bind } = useFields({
        name: customer?.name ?? '',
        phone: customer?.phone ?? '',
        kind: customer?.kind ?? 'HOUSEHOLD',
        route: customer?.route ?? '',
        address: customer?.address ?? '',
        bill_day: String(customer?.bill_day ?? 1),
        pay_within_days: String(customer?.pay_within_days ?? 7),
        credit_limit: customer && Number(customer.credit_limit) ? customer.credit_limit : '',
        hold_after_days: customer?.hold_after_days ? String(customer.hold_after_days) : '',
        status: customer?.status ?? 'ACTIVE',
        reminders_on: customer?.reminders_on ?? true,
        notes: customer?.notes ?? '',
    });
    const [lines, setLines] = useState<{ id?: string; produce: string; quantity: string; days: string; unit_price: string }[]>(
        () => (customer?.lines ?? []).map((l) => ({ id: l.id, produce: l.produce.id, quantity: l.quantity, days: l.days, unit_price: l.agreed_price ?? '' })),
    );
    const setLine = (i: number, k: string, x: string) => setLines((p) => p.map((l, j) => (j === i ? { ...l, [k]: x } : l)));
    const s = useSubmit();
    const options = useMemo(() => (produce.data ?? []).map((p) => ({ id: p.id, title: `${p.title} (${ksh(p.unit_price)}/${p.unit})` })), [produce.data]);
    const save = () =>
        void s.run(
            () =>
                farmsApi.saveCustomer({
                    ...(customer ? { customer: customer.id } : {}),
                    ...v,
                    lines: lines.filter((l) => l.produce || l.quantity),
                }),
            onSaved,
        );
    return (
        <AdminFormSheet visible onClose={onClose} title={customer ? `Edit ${customer.name}` : 'New monthly customer'} icon="people-outline" submitting={s.saving} error={s.error} onSubmit={save}>
            <FormRow>
                <CustomTextField label="Name" required {...bind('name')} />
                <CustomTextField label="Phone (bills and reminders)" required keyboardType="phone-pad" {...bind('phone')} />
            </FormRow>
            <ChoiceChips label="Kind" options={(kinds.length ? kinds : KIND_DEFAULT).map((k) => ({ value: k, label: k.charAt(0) + k.slice(1).toLowerCase() }))} value={v.kind} onChange={(x) => set('kind', x)} />
            <FormRow>
                <CustomTextField label="Route / round" placeholder="Morning round" {...bind('route')} />
                <CustomTextField label="Address / landmark" {...bind('address')} />
            </FormRow>
            <FormSection title="Standing order" hint="What they take and on which days. Leave the price empty to use the produce’s price.">
                {lines.map((l, i) => (
                    <View key={i} style={{ gap: 6, paddingBottom: 8, borderBottomWidth: 1, borderBottomColor: '#cbd5e133' }}>
                        <PickList label="Produce" options={options} value={l.produce} onChange={(x: string) => setLine(i, 'produce', x)} />
                        <FormRow>
                            <CustomTextField label="Quantity each time" keyboardType="decimal-pad" value={l.quantity} onChangeText={(x) => setLine(i, 'quantity', x)} />
                            <CustomTextField label="Agreed price (optional)" keyboardType="decimal-pad" value={l.unit_price} onChangeText={(x) => setLine(i, 'unit_price', x)} />
                        </FormRow>
                        <View className="flex-row flex-wrap items-center" style={{ gap: 6 }}>
                            {DAYS.map(([k, label]) => {
                                const on = l.days.includes(k);
                                return (
                                    <SheetButton
                                        key={k}
                                        label={label}
                                        variant={on ? 'primary' : 'ghost'}
                                        onPress={() => setLine(i, 'days', on ? l.days.replace(k, '') : [...l.days, k].sort().join(''))}
                                    />
                                );
                            })}
                            <IconButton icon="trash-outline" label="Remove" color={RED} onPress={() => setLines((p) => p.filter((_, j) => j !== i))} />
                        </View>
                    </View>
                ))}
                <SheetButton label="Add produce" icon="add" variant="secondary" onPress={() => setLines((p) => [...p, { produce: '', quantity: '', days: '1234567', unit_price: '' }])} />
            </FormSection>
            <FormSection title="Billing and reminders" hint="A bill goes out on the bill day; reminders 3 days before the due date, on it, and 1, 3, 7, 14, 21, 30 days overdue.">
                <FormRow>
                    <CustomTextField label="Bill day (1–28)" keyboardType="number-pad" {...bind('bill_day')} />
                    <CustomTextField label="Days to pay" keyboardType="number-pad" {...bind('pay_within_days')} />
                </FormRow>
                <FormRow>
                    <CustomTextField label="Credit limit (KES, optional)" keyboardType="decimal-pad" {...bind('credit_limit')} />
                    <CustomTextField label="Pause deliveries after … days overdue" keyboardType="number-pad" placeholder="never" {...bind('hold_after_days')} />
                </FormRow>
                <ChoiceChips label="Reminders" options={[{ value: 'on', label: 'Send' }, { value: 'off', label: 'Don’t send' }]} value={v.reminders_on ? 'on' : 'off'} onChange={(x) => set('reminders_on', x === 'on')} />
                {customer ? (
                    <ChoiceChips label="Account" options={[{ value: 'ACTIVE', label: 'Active' }, { value: 'PAUSED', label: 'Paused' }, { value: 'STOPPED', label: 'Stopped' }]} value={v.status} onChange={(x) => set('status', x)} />
                ) : null}
            </FormSection>
            <CustomTextField label="Notes" {...bind('notes')} />
        </AdminFormSheet>
    );
}

function PaySheet({ customer, onClose, onSaved }: { customer: FarmCustomer; onClose: () => void; onSaved: () => void }) {
    const { v, set, bind } = useFields({ customer: customer.id, amount: Number(customer.owes) > 0 ? customer.owes : '', method: 'MOBILE_MONEY', reference: '', paid_on: today(), note: '' });
    const s = useSubmit();
    return (
        <AdminFormSheet visible onClose={onClose} title={`Payment from ${customer.name}`} icon="cash-outline" submitting={s.saving} error={s.error} onSubmit={() => void s.run(() => farmsApi.pay(v), onSaved)}>
            <Muted>Pays the oldest bill first; anything over is kept as credit for the next bill. The customer gets an SMS receipt.</Muted>
            <ChoiceChips
                label="How"
                options={[
                    { value: 'MOBILE_MONEY', label: 'M-Pesa' },
                    { value: 'CASH', label: 'Cash' },
                    { value: 'BANK', label: 'Bank' },
                    { value: 'OTHER', label: 'Other' },
                ]}
                value={v.method}
                onChange={(x) => set('method', x)}
            />
            <FormRow>
                <CustomTextField label="Amount (KES)" required keyboardType="decimal-pad" {...bind('amount')} />
                <CustomTextField label="Date" {...bind('paid_on')} />
            </FormRow>
            <CustomTextField label={v.method === 'MOBILE_MONEY' ? 'M-Pesa code' : 'Reference (optional)'} {...bind('reference')} />
            <CustomTextField label="Note" {...bind('note')} />
        </AdminFormSheet>
    );
}

function SettingsSheet({ initial, onClose, onSaved }: { initial: { pay_instructions: string; sms_bills: boolean; sms_reminders: boolean }; onClose: () => void; onSaved: () => void }) {
    const { v, set, bind } = useFields(initial);
    const s = useSubmit();
    return (
        <AdminFormSheet visible onClose={onClose} title="How customers pay" icon="settings-outline" submitting={s.saving} error={s.error} onSubmit={() => void s.run(() => farmsApi.saveBillingSettings(v), onSaved)}>
            <CustomTextField label="Payment instructions (added to every bill and reminder)" placeholder="Pay to M-Pesa till 123456, account: your phone" {...bind('pay_instructions')} />
            <ChoiceChips label="SMS each bill" options={[{ value: 'on', label: 'Yes' }, { value: 'off', label: 'No' }]} value={v.sms_bills ? 'on' : 'off'} onChange={(x) => set('sms_bills', x === 'on')} />
            <ChoiceChips label="SMS reminders" options={[{ value: 'on', label: 'Yes' }, { value: 'off', label: 'No' }]} value={v.sms_reminders ? 'on' : 'off'} onChange={(x) => set('sms_reminders', x === 'on')} />
        </AdminFormSheet>
    );
}

/* ------------------------------------------------------------------ bills */

function BillRow({ b, onChanged }: { b: FarmBill; onChanged: () => void }) {
    const alert = useAlert();
    const { theme } = useListTokens();
    const remind = async () => {
        try {
            await farmsApi.remind(b.id);
            alert('Reminder sent', `${b.customer.name} was reminded of ${ksh(b.balance)}.`, undefined, 'success');
            onChanged();
        } catch (e: any) {
            alert('Not sent', e?.message, undefined, 'danger');
        }
    };
    const cancel = () =>
        alert('Cancel this bill?', 'Its deliveries go back to unbilled and anything paid on it becomes credit.', [
            { text: 'Keep', style: 'cancel' },
            {
                text: 'Cancel bill',
                style: 'destructive',
                onPress: async () => {
                    try {
                        await farmsApi.voidBill(b.id);
                        onChanged();
                    } catch (e: any) {
                        alert('Not cancelled', e?.message, undefined, 'danger');
                    }
                },
            },
        ]);
    const color = b.status === 'PAID' ? GREEN : b.status === 'VOID' ? '#64748b' : b.days_overdue ? RED : AMBER;
    return (
        <View style={{ paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: '#cbd5e133', gap: 4 }}>
            <View className="flex-row items-center" style={{ gap: 8 }}>
                <Text style={{ flex: 1, color: theme.text, fontFamily: theme.font.bold, fontSize: 13 }}>
                    {b.number} · {b.customer.name}
                </Text>
                <Pill label={b.days_overdue ? `${b.days_overdue}d overdue` : b.status_label} color={color} />
            </View>
            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12 }}>
                {b.period_from} → {b.period_to} · {ksh(b.amount)}
                {Number(b.paid) ? ` · paid ${ksh(b.paid)}` : ''} · due {b.due_on}
                {b.reminders_sent ? ` · ${b.reminders_sent} reminder${b.reminders_sent > 1 ? 's' : ''}` : ''}
            </Text>
            {b.status === 'OPEN' ? (
                <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                    {Number(b.balance) > 0 && (b.days_overdue || b.due_on <= today()) ? <SheetButton label="Remind now" variant="secondary" onPress={() => void remind()} /> : null}
                    <SheetButton label="Cancel bill" variant="ghost" onPress={cancel} />
                </View>
            ) : null}
        </View>
    );
}

function Bills() {
    const [status, setStatus] = useState('OVERDUE');
    const list = useLoad(() => farmsApi.bills({ status }), [status]);
    const d = list.data;
    return (
        <Card title="Bills" sub="Made on each customer’s bill day. Reminders go out by SMS (and email to WaziPOS users) before, on and after the due date.">
            <ChoiceChips
                label="Show"
                options={[
                    { value: 'OVERDUE', label: 'Overdue' },
                    { value: 'OPEN', label: 'Open' },
                    { value: 'PAID', label: 'Paid' },
                    { value: '', label: 'All' },
                ]}
                value={status}
                onChange={setStatus}
            />
            {d ? (
                <>
                    {status !== 'PAID' ? <StatChip label="Still to collect" value={ksh(d.total_open)} color={Number(d.total_open) ? RED : GREEN} /> : null}
                    {d.bills.map((b) => <BillRow key={b.id} b={b} onChanged={() => void list.reload()} />)}
                    {!d.bills.length ? <Muted>{status === 'OVERDUE' ? 'Nobody is overdue. 🎉' : 'No bills here.'}</Muted> : null}
                </>
            ) : (
                <Status error={list.error} loading={list.loading} />
            )}
        </Card>
    );
}
