// components/farm/Store.tsx — the farm store and where its inputs come from.
//   Inputs      feed, fertiliser, seed, chemicals, vet drugs: receive (cost averages), issue to a
//               worker / plot, return, count; linked to the catalogue so withdrawal days follow
//   Agrovets    near the farm, which stock an input and at what price; shop there (the agrovet's
//               shop front, paid by mobile money, delivered), then book the order into the store
//   Equipment   issued to and returned by workers, repairs (an expense), retire

import farmsApi, { ksh, type Agrovet, type Equipment, type Input } from '@/api/farmsApi';
import { useAlert } from '@/components/common/AlertProvider';
import { CustomTextField } from '@/components/common/CustomTextField';
import { AdminFormSheet, ChoiceChips, FormRow, FormSection, SearchField, SegmentedControl, SheetButton, useListTokens } from '@/components/common/listScreen';
import { Card, IconButton, Muted, PickList, Pill, Row, Status, useFields, useLoad, useSubmit } from '@/components/transport/ui';
import { useRouter } from 'expo-router';
import React, { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { t } from '@/utils/i18n';

type View_ = 'INPUTS' | 'AGROVETS' | 'EQUIPMENT';
const INPUT_CATS = [
    { value: 'FEED', label: 'Feed' },
    { value: 'FERTILISER', label: 'Fertiliser' },
    { value: 'SEED', label: 'Seed' },
    { value: 'AGROCHEMICAL', label: 'Chemicals' },
    { value: 'VET', label: 'Vet / vaccines' },
    { value: 'FUEL', label: 'Fuel' },
    { value: 'PACKAGING', label: 'Packaging' },
    { value: 'OTHER', label: 'Other' },
];
const EQUIP_CATS = ['TRACTOR', 'IMPLEMENT', 'SPRAYER', 'PUMP', 'MILKING', 'VEHICLE', 'TOOL', 'PROTECTIVE', 'OTHER'].map((c) => ({ value: c, label: c.charAt(0) + c.slice(1).toLowerCase() }));

export default function Store() {
    const [view, setView] = useState<View_>('INPUTS');
    return (
        <View style={{ gap: 12 }}>
            <SegmentedControl<View_>
                value={view}
                onChange={setView}
                options={[
                    { key: 'INPUTS', label: t('Inputs') },
                    { key: 'AGROVETS', label: t('Agrovets') },
                    { key: 'EQUIPMENT', label: t('Equipment') },
                ]}
            />
            {view === 'INPUTS' ? <Inputs onBuy={() => setView('AGROVETS')} /> : null}
            {view === 'AGROVETS' ? <Agrovets /> : null}
            {view === 'EQUIPMENT' ? <EquipmentList /> : null}
        </View>
    );
}

/* ---------------------------------------------------------------- inputs */

function Inputs({ onBuy }: { onBuy: () => void }) {
    const list = useLoad(() => farmsApi.inputs());
    const [sheet, setSheet] = useState<{ kind: 'new' | 'receive' | 'issue' | 'count' | 'where'; item?: Input } | null>(null);
    const value = (list.data ?? []).reduce((s, i) => s + Number(i.value), 0);
    return (
        <View style={{ gap: 12 }}>
            <Card
                title={t('Inputs in the store')}
                sub={t('Worth {ksh} at cost', { ksh: ksh(value) })}
                right={
                    <View className="flex-row" style={{ gap: 6 }}>
                        <SheetButton label={t('Buy from agrovets')} variant="secondary" onPress={onBuy} />
                        <SheetButton label={t('Add input')} icon="add" onPress={() => setSheet({ kind: 'new' })} />
                    </View>
                }
            >
                <Status error={list.error} loading={list.loading && !list.data} />
                <Row head cells={['Input', t("In store"), 'Cost', '']} flex={[1.8, 1, 0.9, 2.2]} />
                {(list.data ?? []).map((i) => (
                    <Row
                        key={i.id}
                        flex={[1.8, 1, 0.9, 2.2]}
                        cells={[
                            <View key="t" style={{ gap: 2 }}>
                                <Text numberOfLines={1} style={{ fontWeight: '700' }}>{i.title}</Text>
                                {i.low ? <Pill label={t('Low')} color="#f59e0b" /> : null}
                            </View>,
                            `${Number(i.quantity).toLocaleString()} ${i.unit}`,
                            ksh(i.unit_cost),
                            <View key="a" className="flex-row flex-wrap" style={{ gap: 10 }}>
                                <IconButton icon="add-circle-outline" label={t('Receive')} onPress={() => setSheet({ kind: 'receive', item: i })} />
                                <IconButton icon="arrow-forward-circle-outline" label={t('Issue')} onPress={() => setSheet({ kind: 'issue', item: i })} />
                                <IconButton icon="calculator-outline" label={t('Count')} onPress={() => setSheet({ kind: 'count', item: i })} />
                                <IconButton icon="storefront-outline" label={t('Where to buy')} onPress={() => setSheet({ kind: 'where', item: i })} />
                            </View>,
                        ]}
                    />
                ))}
                {list.data && !list.data.length ? <Muted>{t('Add the feed, fertiliser, seed, chemicals and drugs you keep.')}</Muted> : null}
            </Card>
            {sheet?.kind === 'new' ? <InputSheet onClose={() => setSheet(null)} onSaved={() => { setSheet(null); void list.reload(); }} /> : null}
            {sheet?.kind === 'receive' && sheet.item ? <MoveSheet item={sheet.item} kind="receive" onClose={() => setSheet(null)} onSaved={() => { setSheet(null); void list.reload(); }} /> : null}
            {sheet?.kind === 'issue' && sheet.item ? <MoveSheet item={sheet.item} kind="issue" onClose={() => setSheet(null)} onSaved={() => { setSheet(null); void list.reload(); }} /> : null}
            {sheet?.kind === 'count' && sheet.item ? <MoveSheet item={sheet.item} kind="count" onClose={() => setSheet(null)} onSaved={() => { setSheet(null); void list.reload(); }} /> : null}
            {sheet?.kind === 'where' && sheet.item ? <WhereSheet item={sheet.item} onClose={() => setSheet(null)} /> : null}
        </View>
    );
}

function InputSheet({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
    const { v, set, bind } = useFields({ title: '', category: 'FEED', unit: 'kg', reorder_level: '', unit_cost: '', product: '' });
    const [q, setQ] = useState('');
    const [found, setFound] = useState<any[]>([]);
    const s = useSubmit();
    useEffect(() => {
        if (q.trim().length < 2) return setFound([]);
        const h = setTimeout(() => void farmsApi.searchInputProducts(q.trim()).then(setFound).catch(() => setFound([])), 300);
        return () => clearTimeout(h);
    }, [q]);
    const save = () =>
        void s.run(async () => {
            const i = await farmsApi.saveInput(v);
            if (v.product) await farmsApi.linkInputProduct(i.id, v.product);
            return i;
        }, onSaved);
    return (
        <AdminFormSheet visible onClose={onClose} title={t('Add input')} icon="cube-outline" submitting={s.saving} error={s.error} onSubmit={save}>
            <FormSection title={t('From the catalogue')} hint={t('Pick the product so its drug withdrawal days and agrovet prices follow.')}>
                <SearchField value={q} onChangeText={setQ} placeholder={t('Search: DAP, dairy meal, Newcastle vaccine…')} variant="mobile" />
                <PickList
                    label={t('Products')}
                    options={found.map((p) => ({ id: p.id, title: p.title, sub: p.category ?? undefined }))}
                    value={v.product}
                    onChange={(id: string) => {
                        const p = found.find((x) => x.id === id);
                        set('product', id);
                        if (p) {
                            set('title', p.title);
                            set('category', p.suggested_category);
                        }
                    }}
                    allowNone
                    empty={t("Type to search the catalogue (optional).")}
                />
            </FormSection>
            <FormSection title={t('Input')}>
                <CustomTextField label={t('Name')} required placeholder={t('Dairy meal 70kg')} {...bind('title')} />
                <ChoiceChips label={t('Kind')} options={INPUT_CATS} value={v.category} onChange={(x) => set('category', x)} />
                <FormRow>
                    <CustomTextField label={t('Counted in')} placeholder={t('kg, bag, litre, dose')} {...bind('unit')} />
                    <CustomTextField label={t('Reorder at')} keyboardType="decimal-pad" {...bind('reorder_level')} />
                    <CustomTextField label={t('Cost per unit (KES)')} keyboardType="decimal-pad" {...bind('unit_cost')} />
                </FormRow>
            </FormSection>
        </AdminFormSheet>
    );
}

function MoveSheet({ item, kind, onClose, onSaved }: { item: Input; kind: 'receive' | 'issue' | 'count'; onClose: () => void; onSaved: () => void }) {
    const team = useLoad(() => farmsApi.team());
    const plots = useLoad(() => farmsApi.plots());
    const { v, set, bind } = useFields({ quantity: '', unit_cost: item.unit_cost, supplier: '', receipt_number: '', employee: '', plot: '', note: '' });
    const s = useSubmit();
    const save = () =>
        void s.run(
            () =>
                kind === 'receive'
                    ? farmsApi.receiveInput({ item: item.id, ...v })
                    : kind === 'issue'
                      ? farmsApi.issueInput({ item: item.id, quantity: v.quantity, employee: v.employee, plot: v.plot, note: v.note })
                      : farmsApi.countInput(item.id, v.quantity, v.note),
            onSaved,
        );
    const title = kind === 'receive' ? t('Receive {title}', { title: item.title }) : kind === 'issue' ? t('Issue {title}', { title: item.title }) : t('Count {title}', { title: item.title });
    return (
        <AdminFormSheet visible onClose={onClose} title={title} subtitle={t('{quantity} {unit} in store', { quantity: item.quantity, unit: item.unit })} icon="cube-outline" submitting={s.saving} error={s.error} onSubmit={save}>
            <CustomTextField label={kind === 'count' ? t('Counted ({unit})', { unit: item.unit }) : t('Quantity ({unit})', { unit: item.unit })} required keyboardType="decimal-pad" {...bind('quantity')} />
            {kind === 'receive' ? (
                <>
                    <FormRow>
                        <CustomTextField label={t('Cost per unit (KES)')} keyboardType="decimal-pad" {...bind('unit_cost')} />
                        <CustomTextField label={t('Supplier')} {...bind('supplier')} />
                        <CustomTextField label={t('Receipt no.')} {...bind('receipt_number')} />
                    </FormRow>
                    <Muted>{t('The purchase is recorded as an expense automatically.')}</Muted>
                </>
            ) : null}
            {kind === 'issue' ? (
                <>
                    <PickList label={t('To')} options={(team.data ?? []).map((p) => ({ id: p.id, title: p.name }))} value={v.employee} onChange={(x: string) => set('employee', x)} allowNone />
                    <PickList label={t('For')} options={(plots.data ?? []).map((p) => ({ id: p.id, title: p.title }))} value={v.plot} onChange={(x: string) => set('plot', x)} allowNone />
                </>
            ) : null}
            <CustomTextField label={t('Note')} {...bind('note')} />
        </AdminFormSheet>
    );
}

/* ---------------------------------------------------------------- agrovets */

function useOpenShop() {
    const router = useRouter();
    return (a: Agrovet) =>
        router.push({ pathname: '/shopFront/[id]', params: { id: a.id, name: a.title, type: 'AgrovetRetailer', location: [a.distance_km != null ? `${a.distance_km} km away` : null, a.town].filter(Boolean).join(' · ') } } as any);
}

function AgrovetCard({ a }: { a: Agrovet }) {
    const { theme } = useListTokens();
    const open = useOpenShop();
    return (
        <View className="rounded-xl p-3" style={{ gap: 6, borderWidth: 1, borderColor: '#cbd5e155' }}>
            <View className="flex-row items-center" style={{ gap: 8 }}>
                <View style={{ flex: 1 }}>
                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{a.title}</Text>
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12 }}>{[a.distance_km != null ? `${a.distance_km} km` : null, a.town].filter(Boolean).join(' · ')}</Text>
                </View>
                <SheetButton label={t('Shop here')} icon="cart-outline" onPress={() => open(a)} />
            </View>
            {a.matches.items.map((m) => (
                <View key={m.id} className="flex-row" style={{ gap: 8 }}>
                    <Text style={{ flex: 1, color: theme.text, fontFamily: theme.font.medium, fontSize: 12.5 }} numberOfLines={1}>{m.title}</Text>
                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 12.5 }}>{ksh(m.price)}</Text>
                </View>
            ))}
        </View>
    );
}

function WhereSheet({ item, onClose }: { item: Input; onClose: () => void }) {
    const { data, error, loading } = useLoad(() => farmsApi.whereToBuy(item.id), [item.id]);
    return (
        <AdminFormSheet visible onClose={onClose} title={t('Where to buy {title}', { title: item.title })} icon="storefront-outline" submitLabel={t('Done')} onSubmit={onClose}>
            <Status error={error} loading={loading} />
            {data && !data.located ? <Muted>{t('Set the farm’s location (My businesses) to see the nearest agrovets first.')}</Muted> : null}
            {(data?.agrovets ?? []).map((a) => (
                <AgrovetCard key={a.id} a={a} />
            ))}
            {data && !data.agrovets.length ? <Muted>{t('No agrovet near you lists it yet.')}</Muted> : null}
        </AdminFormSheet>
    );
}

function Agrovets() {
    const alert = useAlert();
    const [q, setQ] = useState('');
    const [term, setTerm] = useState('');
    useEffect(() => {
        const h = setTimeout(() => setTerm(q.trim()), 400);
        return () => clearTimeout(h);
    }, [q]);
    const near = useLoad(() => farmsApi.nearbyAgrovets(term || undefined), [term]);
    const restock = useLoad(() => farmsApi.restockList());
    const orders = useLoad(() => farmsApi.agrovetOrders());
    const [booking, setBooking] = useState<string | null>(null);
    const book = async (id: string) => {
        setBooking(id);
        try {
            const r: any = await farmsApi.receiveAgrovetOrder(id);
            alert(t('In the store'), t("{length} item(s) from {order} added; the purchase is in expenses.", { length: r.booked.length, order: r.order }), undefined, 'success');
            void orders.reload();
        } catch (e: any) {
            alert(t('Not booked'), e?.message, undefined, 'danger');
        }
        setBooking(null);
    };
    return (
        <View style={{ gap: 12 }}>
            {restock.data?.items.length ? (
                <Card title={t('Restock')} sub={t('Inputs at or below their reorder level, with the agrovets that have them.')} tint="#f59e0b">
                    {restock.data.items.map((r) => (
                        <View key={r.input.id} style={{ gap: 6 }}>
                            <Text style={{ fontWeight: '700' }}>{t('{title}: {quantity} {unit} left', { title: r.input.title, quantity: r.input.quantity, unit: r.input.unit })}
                            </Text>
                            {r.offers.map((a) => (
                                <AgrovetCard key={a.id} a={a} />
                            ))}
                            {!r.offers.length ? <Muted>{t('No agrovet near you lists it yet.')}</Muted> : null}
                        </View>
                    ))}
                </Card>
            ) : null}
            <Card title={t('Agrovets near the farm')} sub={t('Search a product to see who stocks it and the price.')}>
                <SearchField value={q} onChangeText={setQ} placeholder={t('DAP, dairy meal, Gumboro vaccine, knapsack…')} variant="mobile" />
                <Status error={near.error} loading={near.loading} />
                {near.data?.note ? <Muted>{near.data.note}</Muted> : null}
                {(near.data?.agrovets ?? []).map((a) => (
                    <AgrovetCard key={a.id} a={a} />
                ))}
                {near.data && !near.data.agrovets.length ? <Muted>{t('No agrovets found')}{term ? t(' with “{term}”', { term }) : ''} {t('yet.')}</Muted> : null}
            </Card>
            <Card title={t('My agrovet orders')} sub={t('When an order arrives, book it into the store: quantities, cost paid and the expense in one tap.')}>
                {(orders.data ?? []).map((o) => (
                    <View key={o.id} className="flex-row items-center" style={{ gap: 8, paddingVertical: 6 }}>
                        <View style={{ flex: 1 }}>
                            <Text style={{ fontWeight: '700' }}>
                                {o.agrovet} · {o.reference}
                            </Text>
                            <Muted>
                                {ksh(o.total)} · {o.status.toLowerCase()} · {o.items.map((i: any) => `${i.quantity} × ${i.title}`).join(', ')}
                            </Muted>
                        </View>
                        {o.booked_into_store ? <Pill label={t('In the store')} color="#10b981" /> : null}
                        {o.can_book ? <SheetButton label={t('Book into store')} loading={booking === o.id} loadingLabel={t('Booking…')} onPress={() => void book(o.id)} /> : null}
                    </View>
                ))}
                {orders.data && !orders.data.length ? <Muted>{t('No agrovet orders yet: tap Shop here on an agrovet.')}</Muted> : null}
            </Card>
        </View>
    );
}

/* ---------------------------------------------------------------- equipment */

function EquipmentList() {
    const alert = useAlert();
    const list = useLoad(() => farmsApi.equipment());
    const team = useLoad(() => farmsApi.team());
    const [sheet, setSheet] = useState<{ kind: 'new' | 'issue' | 'repair'; x?: Equipment } | null>(null);
    const act = async (fn: () => Promise<any>) => {
        try {
            await fn();
            void list.reload();
        } catch (e: any) {
            alert(t('Not done'), e?.message, undefined, 'danger');
        }
    };
    return (
        <View style={{ gap: 12 }}>
            <Card title={t('Equipment')} sub={t('Who has what, its condition, and repairs.')} right={<SheetButton label={t('Add')} icon="add" onPress={() => setSheet({ kind: 'new' })} />}>
                <Row head cells={['Item', 'Status', 'With', '']} flex={[1.6, 1, 1.2, 1.8]} />
                {(list.data ?? []).map((x) => (
                    <Row
                        key={x.id}
                        flex={[1.6, 1, 1.2, 1.8]}
                        cells={[
                            `${x.title}${x.serial_number ? ` (${x.serial_number})` : ''}`,
                            <Pill key="s" label={x.status_label} color={x.status === 'AVAILABLE' ? '#10b981' : x.status === 'ISSUED' ? '#0ea5e9' : x.status === 'REPAIR' ? '#f59e0b' : '#64748b'} />,
                            x.holder?.name ?? '—',
                            <View key="a" className="flex-row flex-wrap" style={{ gap: 10 }}>
                                {x.status === 'AVAILABLE' ? <IconButton icon="person-add-outline" label={t('Issue')} onPress={() => setSheet({ kind: 'issue', x })} /> : null}
                                {x.status === 'ISSUED' ? <IconButton icon="return-down-back-outline" label={t('Return')} onPress={() => void act(() => farmsApi.returnEquipment(x.id))} /> : null}
                                {x.status === 'REPAIR' ? (
                                    <IconButton icon="checkmark-done-outline" label={t('Back')} onPress={() => void act(() => farmsApi.repairEquipment({ equipment: x.id, back: true }))} />
                                ) : x.status !== 'RETIRED' ? (
                                    <IconButton icon="construct-outline" label={t('Repair')} onPress={() => setSheet({ kind: 'repair', x })} />
                                ) : null}
                            </View>,
                        ]}
                    />
                ))}
                {list.data && !list.data.length ? <Muted>{t('Add tractors, sprayers, pumps, milking machines and tools.')}</Muted> : null}
            </Card>
            {sheet?.kind === 'new' ? <EquipmentSheet onClose={() => setSheet(null)} onSaved={() => { setSheet(null); void list.reload(); }} /> : null}
            {sheet?.kind === 'issue' && sheet.x ? (
                <IssueSheet x={sheet.x} team={team.data ?? []} onClose={() => setSheet(null)} onSaved={() => { setSheet(null); void list.reload(); }} />
            ) : null}
            {sheet?.kind === 'repair' && sheet.x ? <RepairSheet x={sheet.x} onClose={() => setSheet(null)} onSaved={() => { setSheet(null); void list.reload(); }} /> : null}
        </View>
    );
}

function EquipmentSheet({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
    const { v, set, bind } = useFields({ title: '', category: 'TOOL', serial_number: '', purchase_cost: '', purchase_date: '', supplier: '', record_expense: true });
    const s = useSubmit();
    return (
        <AdminFormSheet visible onClose={onClose} title={t('Add equipment')} icon="construct-outline" submitting={s.saving} error={s.error} onSubmit={() => void s.run(() => farmsApi.saveEquipment(v), onSaved)}>
            <CustomTextField label={t('Name')} required placeholder={t('Knapsack sprayer 16L')} {...bind('title')} />
            <ChoiceChips label={t('Kind')} options={EQUIP_CATS} value={v.category} onChange={(x) => set('category', x)} />
            <FormRow>
                <CustomTextField label={t('Serial no.')} {...bind('serial_number')} />
                <CustomTextField label={t('Cost (KES)')} keyboardType="decimal-pad" {...bind('purchase_cost')} />
                <CustomTextField label={t('Bought on')} placeholder="YYYY-MM-DD" {...bind('purchase_date')} />
            </FormRow>
            <ChoiceChips label={t('Record the purchase as an expense')} options={[{ value: 'yes', label: t('Yes') }, { value: 'no', label: t('No (bought before)') }]} value={v.record_expense ? 'yes' : 'no'} onChange={(x) => set('record_expense', x === 'yes')} />
        </AdminFormSheet>
    );
}

function IssueSheet({ x, team, onClose, onSaved }: { x: Equipment; team: { id: string; name: string }[]; onClose: () => void; onSaved: () => void }) {
    const [emp, setEmp] = useState('');
    const s = useSubmit();
    return (
        <AdminFormSheet visible onClose={onClose} title={t('Issue {title}', { title: x.title })} icon="person-add-outline" submitting={s.saving} error={s.error} onSubmit={() => void s.run(() => farmsApi.issueEquipment(x.id, emp), onSaved)}>
            <PickList label={t('To')} options={team.map((p) => ({ id: p.id, title: p.name }))} value={emp} onChange={setEmp} empty={t("Add staff under Team → Add a person.")} />
        </AdminFormSheet>
    );
}

function RepairSheet({ x, onClose, onSaved }: { x: Equipment; onClose: () => void; onSaved: () => void }) {
    const { v, bind } = useFields({ cost: '', payee: '', note: '' });
    const s = useSubmit();
    return (
        <AdminFormSheet visible onClose={onClose} title={t('Repair {title}', { title: x.title })} icon="construct-outline" submitting={s.saving} error={s.error} onSubmit={() => void s.run(() => farmsApi.repairEquipment({ equipment: x.id, ...v }), onSaved)}>
            <FormRow>
                <CustomTextField label={t('Repair cost (KES)')} keyboardType="decimal-pad" {...bind('cost')} />
                <CustomTextField label={t('Mechanic / fundi')} {...bind('payee')} />
            </FormRow>
            <CustomTextField label={t('What’s wrong')} {...bind('note')} />
        </AdminFormSheet>
    );
}

