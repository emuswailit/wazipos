// components/farm/Crops.tsx — plantings with their crop calendar (tasks), sprays that set the
// safe-harvest date, harvests into the produce store, and each planting's money.

import farmsApi, { ksh, type Input, type Planting, type Plot } from '@/api/farmsApi';
import { useAlert } from '@/components/common/AlertProvider';
import { CustomTextField } from '@/components/common/CustomTextField';
import { AdminFormSheet, EmptyState, FormRow, FormSection, SheetButton, StatChip } from '@/components/common/listScreen';
import { Card, Muted, PickList, Pill, Status, today, useFields, useLoad, useSubmit } from '@/components/transport/ui';
import React, { useState } from 'react';
import { View } from 'react-native';
import { TaskList } from './Tasks';

const CROPS = ['Maize', 'Beans', 'Tomatoes', 'Kale (sukuma)', 'Potatoes', 'Napier grass', 'Cabbage', 'Onions', 'Avocado'];

export default function Crops() {
    const list = useLoad(() => farmsApi.plantings());
    const [open, setOpen] = useState<string | null>(null);
    const [adding, setAdding] = useState(false);
    if (open) return <PlantingView id={open} onBack={() => { setOpen(null); void list.reload(); }} />;
    return (
        <View style={{ gap: 12 }}>
            <View className="flex-row items-center" style={{ gap: 8 }}>
                <View style={{ flex: 1 }}>
                    <Muted>A planting gets its crop calendar as tasks and its own project. Sprays set when it’s safe to harvest.</Muted>
                </View>
                <SheetButton label="New planting" icon="add" onPress={() => setAdding(true)} />
            </View>
            <Status error={list.error} loading={list.loading && !list.data} />
            {list.data && !list.data.length ? <EmptyState icon="leaf-outline" title="Nothing planted yet" message="Record what you planted, where and when." actionLabel="New planting" onAction={() => setAdding(true)} /> : null}
            <View className="flex-row flex-wrap" style={{ gap: 12 }}>
                {(list.data ?? []).map((x) => (
                    <View key={x.id} style={{ flexGrow: 1, flexBasis: 300 }}>
                        <Card title={`${x.crop} ${x.variety}`.trim()} sub={`${x.plot.title}${x.area_acres ? ` · ${x.area_acres} acres` : ''}${x.planted_on ? ` · planted ${x.planted_on}` : ''}`} right={<SheetButton label="Open" variant="secondary" onPress={() => setOpen(x.id)} />}>
                            <View className="flex-row flex-wrap" style={{ gap: 6 }}>
                                <Pill label={x.status_label} color="#10b981" />
                                {x.days_since_planting != null ? <Pill label={`Day ${x.days_since_planting}`} color="#0ea5e9" /> : null}
                                {x.safe_harvest_from ? <Pill label={`Safe to harvest from ${x.safe_harvest_from}`} color="#ef4444" /> : null}
                            </View>
                        </Card>
                    </View>
                ))}
            </View>
            {adding ? <PlantingSheet onClose={() => setAdding(false)} onSaved={(x) => { setAdding(false); setOpen(x.id); }} /> : null}
        </View>
    );
}

function PlantingView({ id, onBack }: { id: string; onBack: () => void }) {
    const alert = useAlert();
    const { data: x, error, loading, reload } = useLoad(() => farmsApi.planting(id), [id]);
    const [sheet, setSheet] = useState<'spray' | 'harvest' | null>(null);
    if (!x) return <Status error={error} loading={loading} />;
    return (
        <View style={{ gap: 12 }}>
            <View className="flex-row flex-wrap items-center" style={{ gap: 8 }}>
                <SheetButton label="All crops" icon="arrow-back" variant="ghost" onPress={onBack} />
                <View style={{ flex: 1 }} />
                <SheetButton label="Record spray" variant="secondary" onPress={() => setSheet('spray')} />
                <SheetButton label="Record harvest" icon="basket-outline" onPress={() => setSheet('harvest')} />
            </View>
            <Card title={`${x.crop} ${x.variety}`.trim()} sub={`${x.plot.title} · ${x.season || 'season not set'}${x.project ? ` · project: ${x.project.title}` : ''}`}>
                <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                    <StatChip label="Harvested" value={x.harvested ?? '0'} />
                    {x.yield_per_acre ? <StatChip label="Per acre" value={x.yield_per_acre} /> : null}
                    {x.money ? <StatChip label="Inputs" value={ksh(x.money.inputs)} /> : null}
                    {x.money ? <StatChip label="Labour" value={ksh(x.money.labour)} /> : null}
                    {x.money ? <StatChip label="Harvest value" value={ksh(x.money.harvest_value)} color="#10b981" /> : null}
                    {x.money ? <StatChip label="Margin" value={ksh(x.money.margin)} color={Number(x.money.margin) >= 0 ? '#10b981' : '#ef4444'} /> : null}
                </View>
                {x.safe_harvest_from ? <Pill label={`Don’t harvest before ${x.safe_harvest_from} (last spray)`} color="#ef4444" /> : null}
            </Card>
            <Card title="Crop calendar" sub="Planting, top-dressing, sprays, weeding, harvest.">
                <TaskList tasks={x.tasks ?? []} onChanged={reload} />
            </Card>
            {sheet === 'spray' ? (
                <SpraySheet planting={x} onClose={() => setSheet(null)} onSaved={(note) => { setSheet(null); void reload(); alert('Spray recorded', note, undefined, 'success'); }} />
            ) : null}
            {sheet === 'harvest' ? <HarvestSheet planting={x} onClose={() => setSheet(null)} onSaved={() => { setSheet(null); void reload(); }} /> : null}
        </View>
    );
}

function PlantingSheet({ onClose, onSaved }: { onClose: () => void; onSaved: (x: Planting) => void }) {
    const plots = useLoad(() => farmsApi.plots());
    const { v, set, bind } = useFields({ crop: '', variety: '', plot: '', area_acres: '', planted_on: today(), expected_harvest_on: '', season: '', expected_yield: '', yield_unit: 'kg' });
    const s = useSubmit();
    const fields = (plots.data ?? []).filter((p: Plot) => ['FIELD', 'GREENHOUSE', 'ORCHARD', 'PADDOCK'].includes(p.kind));
    return (
        <AdminFormSheet visible onClose={onClose} title="New planting" icon="leaf-outline" submitting={s.saving} error={s.error} onSubmit={() => void s.run(() => farmsApi.savePlanting(v), onSaved)}>
            <FormSection title="Crop" hint="Maize, beans, tomatoes, kale, potatoes and napier come with a full calendar.">
                <PickList label="Common crops" options={CROPS.map((c) => ({ id: c, title: c }))} value={v.crop} onChange={(x: string) => set('crop', x)} />
                <FormRow>
                    <CustomTextField label="Crop" required {...bind('crop')} />
                    <CustomTextField label="Variety" placeholder="H614, Rosecoco, Anna F1…" {...bind('variety')} />
                </FormRow>
                <PickList label="Where" options={fields.map((p) => ({ id: p.id, title: p.title, sub: p.size_acres ? `${p.size_acres} acres` : undefined }))} value={v.plot} onChange={(x: string) => set('plot', x)} empty="Add a field under Tasks & plots first." />
                <FormRow>
                    <CustomTextField label="Acres" keyboardType="decimal-pad" {...bind('area_acres')} />
                    <CustomTextField label="Planted on" placeholder="YYYY-MM-DD" {...bind('planted_on')} />
                    <CustomTextField label="Expected harvest" placeholder="YYYY-MM-DD" {...bind('expected_harvest_on')} />
                </FormRow>
                <FormRow>
                    <CustomTextField label="Season" placeholder="Long rains 2026" {...bind('season')} />
                    <CustomTextField label="Expected yield" keyboardType="decimal-pad" {...bind('expected_yield')} />
                    <CustomTextField label="Yield unit" placeholder="kg, bag (90 kg), crate" {...bind('yield_unit')} />
                </FormRow>
            </FormSection>
        </AdminFormSheet>
    );
}

function SpraySheet({ planting, onClose, onSaved }: { planting: Planting; onClose: () => void; onSaved: (note: string) => void }) {
    const inputs = useLoad(() => farmsApi.inputs());
    const { v, set, bind } = useFields({ input: '', quantity: '', sprayed_on: today(), note: '' });
    const s = useSubmit();
    const chems = (inputs.data ?? []).filter((i: Input) => ['AGROCHEMICAL', 'FERTILISER'].includes(i.category));
    return (
        <AdminFormSheet visible onClose={onClose} title={`Spray · ${planting.crop}`} icon="flask-outline" submitting={s.saving} error={s.error} onSubmit={() => void s.run(() => farmsApi.recordSpray({ planting: planting.id, ...v }), (r) => onSaved(r.note))}>
            <FormSection title="What was sprayed" hint="The chemical’s pre-harvest interval sets the safe-harvest date.">
                <PickList label="From the store" options={chems.map((i) => ({ id: i.id, title: i.title, sub: `${i.quantity} ${i.unit}` }))} value={v.input} onChange={(x: string) => set('input', x)} empty="Add chemicals under Store & agrovets." />
                <FormRow>
                    <CustomTextField label="Quantity used" required keyboardType="decimal-pad" {...bind('quantity')} />
                    <CustomTextField label="Sprayed on" {...bind('sprayed_on')} />
                </FormRow>
                <CustomTextField label="Note" placeholder="Pest / disease, weather" {...bind('note')} />
            </FormSection>
        </AdminFormSheet>
    );
}

export function HarvestSheet({ planting, onClose, onSaved }: { planting?: Planting; onClose: () => void; onSaved: () => void }) {
    const produce = useLoad(() => farmsApi.produce());
    const { v, set, bind } = useFields({ produce: planting?.produce?.id ?? '', quantity: '', grade: '', harvested_on: today(), note: '' });
    const s = useSubmit();
    return (
        <AdminFormSheet
            visible
            onClose={onClose}
            title={planting ? `Harvest · ${planting.crop}` : 'Record harvest'}
            icon="basket-outline"
            submitting={s.saving}
            error={s.error}
            onSubmit={() => void s.run(() => farmsApi.recordHarvest({ ...v, ...(planting ? { planting: planting.id } : {}) }), onSaved)}
        >
            <PickList label="Into" options={(produce.data ?? []).map((p) => ({ id: p.id, title: p.title, sub: `${p.quantity} ${p.unit} in store` }))} value={v.produce} onChange={(x: string) => set('produce', x)} />
            <FormRow>
                <CustomTextField label="Quantity" required keyboardType="decimal-pad" {...bind('quantity')} />
                <CustomTextField label="Grade" placeholder="Grade 1, rejects…" {...bind('grade')} />
                <CustomTextField label="Date" {...bind('harvested_on')} />
            </FormRow>
        </AdminFormSheet>
    );
}
