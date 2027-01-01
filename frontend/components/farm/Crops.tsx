// components/farm/Crops.tsx — plantings with their crop calendar (tasks), sprays that set the
// safe-harvest date, harvests into the produce store, and each planting's money.

import { C } from '@/utils/looks';
import farmsApi, { ksh, type Input, type Planting, type Plot } from '@/api/farmsApi';
import { useAlert } from '@/components/common/AlertProvider';
import { CustomTextField } from '@/components/common/CustomTextField';
import { AdminFormSheet, EmptyState, FormRow, FormSection, SheetButton, StatChip } from '@/components/common/listScreen';
import { Card, Muted, PickList, Pill, Status, today, useFields, useLoad, useSubmit } from '@/components/transport/ui';
import React, { useState } from 'react';
import { View } from 'react-native';
import { TaskList } from './Tasks';
import { t } from '@/utils/i18n';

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
                    <Muted>{t('A planting gets its crop calendar as tasks and its own project. Sprays set when it’s safe to harvest.')}</Muted>
                </View>
                <SheetButton label={t('New planting')} icon="add" onPress={() => setAdding(true)} />
            </View>
            <Status error={list.error} loading={list.loading && !list.data} />
            {list.data && !list.data.length ? <EmptyState icon="leaf-outline" title={t('Nothing planted yet')} message={t('Record what you planted, where and when.')} actionLabel={t('New planting')} onAction={() => setAdding(true)} /> : null}
            <View className="flex-row flex-wrap" style={{ gap: 12 }}>
                {(list.data ?? []).map((x) => (
                    <View key={x.id} style={{ flexGrow: 1, flexBasis: 300 }}>
                        <Card title={`${x.crop} ${x.variety}`.trim()} sub={`${x.plot.title}${x.area_acres ? ` · ${x.area_acres} acres` : ''}${x.planted_on ? ` · planted ${x.planted_on}` : ''}`} right={<SheetButton label={t('Open')} variant="secondary" onPress={() => setOpen(x.id)} />}>
                            <View className="flex-row flex-wrap" style={{ gap: 6 }}>
                                <Pill label={x.status_label} color={C.strong} />
                                {x.days_since_planting != null ? <Pill label={t('Day {days_since_planting}', { days_since_planting: x.days_since_planting })} color={C.strong} /> : null}
                                {x.safe_harvest_from ? <Pill label={t('Safe to harvest from {safe_harvest_from}', { safe_harvest_from: x.safe_harvest_from })} color={C.danger} /> : null}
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
                <SheetButton label={t('All crops')} icon="arrow-back" variant="ghost" onPress={onBack} />
                <View style={{ flex: 1 }} />
                <SheetButton label={t('Record spray')} variant="secondary" onPress={() => setSheet('spray')} />
                <SheetButton label={t('Record harvest')} icon="basket-outline" onPress={() => setSheet('harvest')} />
            </View>
            <Card title={`${x.crop} ${x.variety}`.trim()} sub={`${x.plot.title} · ${x.season || 'season not set'}${x.project ? ` · project: ${x.project.title}` : ''}`}>
                <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                    <StatChip label={t('Harvested')} value={x.harvested ?? '0'} />
                    {x.yield_per_acre ? <StatChip label={t('Per acre')} value={x.yield_per_acre} /> : null}
                    {x.money ? <StatChip label={t('Inputs')} value={ksh(x.money.inputs)} /> : null}
                    {x.money ? <StatChip label={t('Labour')} value={ksh(x.money.labour)} /> : null}
                    {x.money ? <StatChip label={t('Harvest value')} value={ksh(x.money.harvest_value)} color={C.strong} /> : null}
                    {x.money ? <StatChip label={t('Margin')} value={ksh(x.money.margin)} color={Number(x.money.margin) >= 0 ? C.strong : C.danger} /> : null}
                </View>
                {x.safe_harvest_from ? <Pill label={t('Don’t harvest before {safe_harvest_from} (last spray)', { safe_harvest_from: x.safe_harvest_from })} color={C.danger} /> : null}
            </Card>
            <Card title={t('Crop calendar')} sub={t('Planting, top-dressing, sprays, weeding, harvest.')}>
                <TaskList tasks={x.tasks ?? []} onChanged={reload} />
            </Card>
            {sheet === 'spray' ? (
                <SpraySheet planting={x} onClose={() => setSheet(null)} onSaved={(note) => { setSheet(null); void reload(); alert(t('Spray recorded'), note, undefined, 'success'); }} />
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
        <AdminFormSheet visible onClose={onClose} title={t('New planting')} icon="leaf-outline" submitting={s.saving} error={s.error} onSubmit={() => void s.run(() => farmsApi.savePlanting(v), onSaved)}>
            <FormSection title={t('Crop')} hint={t('Maize, beans, tomatoes, kale, potatoes and napier come with a full calendar.')}>
                <PickList label={t('Common crops')} options={CROPS.map((c) => ({ id: c, title: c }))} value={v.crop} onChange={(x: string) => set('crop', x)} />
                <FormRow>
                    <CustomTextField label={t('Crop')} required {...bind('crop')} />
                    <CustomTextField label={t('Variety')} placeholder={t('H614, Rosecoco, Anna F1…')} {...bind('variety')} />
                </FormRow>
                <PickList label={t('Where')} options={fields.map((p) => ({ id: p.id, title: p.title, sub: p.size_acres ? t("{size_acres} acres", { size_acres: p.size_acres }) : undefined }))} value={v.plot} onChange={(x: string) => set('plot', x)} empty={t("Add a field under Tasks & plots first.")} />
                <FormRow>
                    <CustomTextField label={t('Acres')} keyboardType="decimal-pad" {...bind('area_acres')} />
                    <CustomTextField label={t('Planted on')} placeholder="YYYY-MM-DD" {...bind('planted_on')} />
                    <CustomTextField label={t('Expected harvest')} placeholder="YYYY-MM-DD" {...bind('expected_harvest_on')} />
                </FormRow>
                <FormRow>
                    <CustomTextField label={t('Season')} placeholder={t('Long rains 2026')} {...bind('season')} />
                    <CustomTextField label={t('Expected yield')} keyboardType="decimal-pad" {...bind('expected_yield')} />
                    <CustomTextField label={t('Yield unit')} placeholder={t('kg, bag (90 kg), crate')} {...bind('yield_unit')} />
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
        <AdminFormSheet visible onClose={onClose} title={t('Spray · {crop}', { crop: planting.crop })} icon="flask-outline" submitting={s.saving} error={s.error} onSubmit={() => void s.run(() => farmsApi.recordSpray({ planting: planting.id, ...v }), (r) => onSaved(r.note))}>
            <FormSection title={t('What was sprayed')} hint={t('The chemical’s pre-harvest interval sets the safe-harvest date.')}>
                <PickList label={t('From the store')} options={chems.map((i) => ({ id: i.id, title: i.title, sub: `${i.quantity} ${i.unit}` }))} value={v.input} onChange={(x: string) => set('input', x)} empty={t("Add chemicals under Store & agrovets.")} />
                <FormRow>
                    <CustomTextField label={t('Quantity used')} required keyboardType="decimal-pad" {...bind('quantity')} />
                    <CustomTextField label={t('Sprayed on')} {...bind('sprayed_on')} />
                </FormRow>
                <CustomTextField label={t('Note')} placeholder={t('Pest / disease, weather')} {...bind('note')} />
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
            title={planting ? t('Harvest · {crop}', { crop: planting.crop }) : t('Record harvest')}
            icon="basket-outline"
            submitting={s.saving}
            error={s.error}
            onSubmit={() => void s.run(() => farmsApi.recordHarvest({ ...v, ...(planting ? { planting: planting.id } : {}) }), onSaved)}
        >
            <PickList label={t('Into')} options={(produce.data ?? []).map((p) => ({ id: p.id, title: p.title, sub: t('{quantity} {unit} in store', { quantity: p.quantity, unit: p.unit }) }))} value={v.produce} onChange={(x: string) => set('produce', x)} />
            <FormRow>
                <CustomTextField label={t('Quantity')} required keyboardType="decimal-pad" {...bind('quantity')} />
                <CustomTextField label={t('Grade')} placeholder={t('Grade 1, rejects…')} {...bind('grade')} />
                <CustomTextField label={t('Date')} {...bind('harvested_on')} />
            </FormRow>
        </AdminFormSheet>
    );
}
