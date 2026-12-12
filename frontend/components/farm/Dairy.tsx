// components/farm/Dairy.tsx — the herd (cows, goats, pigs…), breeding (heat → service → pregnancy
// check → calving, with the tasks each step sets), treatments with milk / meat withdrawal, and
// milking: one sheet for the whole session, litres per cow, drops flagged.

import farmsApi, { num, type Animal, type Input } from '@/api/farmsApi';
import { CustomTextField } from '@/components/common/CustomTextField';
import { AdminFormSheet, ChoiceChips, EmptyState, FormRow, FormSection, SheetButton, StatChip, useListTokens } from '@/components/common/listScreen';
import { Card, Muted, PickList, Pill, Row, Status, today, useFields, useLoad, useSubmit } from '@/components/transport/ui';
import React, { useState } from 'react';
import { Text, View } from 'react-native';
import { TaskList } from './Tasks';

const SPECIES = ['CATTLE', 'GOAT', 'SHEEP', 'PIG', 'RABBIT'].map((s) => ({ value: s, label: s.charAt(0) + s.slice(1).toLowerCase() }));
const PURPOSE = [
    { value: 'DAIRY', label: 'Dairy' },
    { value: 'BEEF', label: 'Beef / fattening' },
    { value: 'BREEDING', label: 'Breeding' },
    { value: 'DUAL', label: 'Dual purpose' },
];
const EVENTS = [
    { value: 'HEAT', label: 'On heat' },
    { value: 'SERVICE', label: 'Served / AI' },
    { value: 'PREG_CHECK', label: 'Pregnancy check' },
    { value: 'CALVING', label: 'Gave birth' },
    { value: 'DRY_OFF', label: 'Dried off' },
    { value: 'TREATMENT', label: 'Treatment' },
    { value: 'VACCINATION', label: 'Vaccination' },
    { value: 'DEWORMING', label: 'Deworming' },
    { value: 'TICK_CONTROL', label: 'Spray / dip' },
    { value: 'WEIGHT', label: 'Weighed' },
    { value: 'SALE', label: 'Sold' },
    { value: 'DEATH', label: 'Died' },
];

export default function Dairy() {
    const herd = useLoad(() => farmsApi.animals());
    const milk = useLoad<any>(() => farmsApi.milkSummary(14));
    const [open, setOpen] = useState<string | null>(null);
    const [sheet, setSheet] = useState<'animal' | 'milk' | null>(null);
    if (open) return <AnimalView id={open} onBack={() => { setOpen(null); void herd.reload(); }} />;
    const animals = herd.data ?? [];
    const m = milk.data;
    return (
        <View style={{ gap: 12 }}>
            <View className="flex-row flex-wrap items-center" style={{ gap: 8 }}>
                <View style={{ flex: 1, minWidth: 200 }}>
                    <Muted>Breeding steps set the next tasks: pregnancy check, dry-off, steam-up, calving. Treated cows’ milk stays out of stock.</Muted>
                </View>
                <SheetButton label="Record milking" icon="water-outline" onPress={() => setSheet('milk')} />
                <SheetButton label="Add animal" icon="add" variant="secondary" onPress={() => setSheet('animal')} />
            </View>
            {m ? (
                <Card title="Milk, last 14 days" sub={`${m.cows_in_milk} in milk`}>
                    <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                        <StatChip label="Total" value={`${num(m.total_litres, 0)} L`} color="#0ea5e9" />
                        <StatChip label="Per cow per day" value={m.litres_per_cow_day ? `${m.litres_per_cow_day} L` : '—'} />
                        {m.per_day.length ? <StatChip label="Yesterday / today" value={`${num(m.per_day[m.per_day.length - 1].litres, 0)} L`} /> : null}
                    </View>
                    <Bars rows={m.per_day.map((d: any) => ({ label: d.day.slice(5), value: Number(d.litres) }))} />
                    {m.cows.filter((c: any) => c.drop).map((c: any) => (
                        <Pill key={c.animal.id} label={`${c.animal.tag}: ${c.advice}`} color="#f59e0b" />
                    ))}
                </Card>
            ) : null}
            <Status error={herd.error} loading={herd.loading && !herd.data} />
            {herd.data && !animals.length ? <EmptyState icon="paw-outline" title="No animals yet" message="Add your cows, goats or pigs with their ear tags." actionLabel="Add animal" onAction={() => setSheet('animal')} /> : null}
            {animals.length ? (
                <Card title="Herd">
                    <Row head cells={['Tag', 'Kind', 'Breeding', 'Milk', 'Holds']} flex={[1.3, 1, 1.2, 1, 1.3]} />
                    {animals.map((a) => (
                        <Row
                            key={a.id}
                            onPress={() => setOpen(a.id)}
                            flex={[1.3, 1, 1.2, 1, 1.3]}
                            cells={[
                                `${a.tag}${a.name ? ` · ${a.name}` : ''}`,
                                `${a.breed || a.species.toLowerCase()}${a.age_months != null ? `, ${a.age_months} mo` : ''}`,
                                a.expected_calving_on ? `Due ${a.expected_calving_on}` : a.breeding_label,
                                a.in_milk ? `In milk${a.days_in_milk != null ? ` · ${a.days_in_milk} d` : ''}` : '—',
                                a.milk_withdrawal_until ? <Pill label={`Milk held to ${a.milk_withdrawal_until}`} color="#ef4444" /> : '',
                            ]}
                        />
                    ))}
                </Card>
            ) : null}
            {sheet === 'animal' ? <AnimalSheet onClose={() => setSheet(null)} onSaved={() => { setSheet(null); void herd.reload(); }} /> : null}
            {sheet === 'milk' ? <MilkSheet cows={animals.filter((a) => a.in_milk)} onClose={() => setSheet(null)} onSaved={() => { setSheet(null); void milk.reload(); }} /> : null}
        </View>
    );
}

/** Simple bar chart (no chart library): one bar per day. */
export function Bars({ rows, color = '#0ea5e9' }: { rows: { label: string; value: number }[]; color?: string }) {
    const { theme } = useListTokens();
    const max = Math.max(1, ...rows.map((r) => r.value));
    if (!rows.length) return null;
    return (
        <View className="flex-row items-end" style={{ gap: 4, height: 90 }}>
            {rows.map((r) => (
                <View key={r.label} style={{ flex: 1, alignItems: 'center', gap: 3 }}>
                    <View style={{ width: '100%', height: Math.max(2, (r.value / max) * 70), backgroundColor: color, borderRadius: 4 }} />
                    <Text style={{ color: theme.textDark, fontSize: 9, fontFamily: theme.font.medium }}>{r.label}</Text>
                </View>
            ))}
        </View>
    );
}

function AnimalView({ id, onBack }: { id: string; onBack: () => void }) {
    const { data: a, error, loading, reload } = useLoad(() => farmsApi.animal(id), [id]);
    const [event, setEvent] = useState(false);
    if (!a) return <Status error={error} loading={loading} />;
    return (
        <View style={{ gap: 12 }}>
            <View className="flex-row items-center" style={{ gap: 8 }}>
                <SheetButton label="Herd" icon="arrow-back" variant="ghost" onPress={onBack} />
                <View style={{ flex: 1 }} />
                <SheetButton label="Record event" icon="add" onPress={() => setEvent(true)} />
            </View>
            <Card title={`${a.tag}${a.name ? ` · ${a.name}` : ''}`} sub={`${a.breed || a.species} · ${a.purpose.toLowerCase()} · ${a.sex === 'F' ? 'female' : 'male'}${a.age_months != null ? ` · ${a.age_months} months` : ''}`}>
                <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                    <StatChip label="Breeding" value={a.breeding_label} />
                    {a.expected_calving_on ? <StatChip label="Due" value={a.expected_calving_on} color="#8b5cf6" /> : null}
                    <StatChip label="Lactation" value={String(a.lactation_number)} />
                    {a.milk_avg_per_day ? <StatChip label="Milk / day (30 d)" value={`${a.milk_avg_per_day} L`} color="#0ea5e9" /> : null}
                    {a.weight_kg ? <StatChip label="Weight" value={`${a.weight_kg} kg`} /> : null}
                </View>
                {a.milk_withdrawal_until ? <Pill label={`Milk not for sale until ${a.milk_withdrawal_until}`} color="#ef4444" /> : null}
                {a.meat_withdrawal_until ? <Pill label={`No slaughter until ${a.meat_withdrawal_until}`} color="#ef4444" /> : null}
                {a.milk_30_days?.length ? <Bars rows={a.milk_30_days.map((d) => ({ label: d.day.slice(8), value: Number(d.litres) }))} /> : null}
            </Card>
            <Card title="Coming up">
                <TaskList tasks={a.tasks ?? []} onChanged={reload} compact />
            </Card>
            <Card title="History">
                {(a.events ?? []).map((e) => (
                    <Row key={e.id} cells={[e.happened_on, e.kind_label, e.input ?? (e.details?.result || e.details?.calf_tag || ''), e.note]} flex={[1, 1.1, 1.2, 1.6]} />
                ))}
                {!a.events?.length ? <Muted>Nothing recorded yet.</Muted> : null}
            </Card>
            {event ? <EventSheet animal={a} onClose={() => setEvent(false)} onSaved={() => { setEvent(false); void reload(); }} /> : null}
        </View>
    );
}

function AnimalSheet({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
    const { v, set, bind } = useFields({ tag: '', name: '', species: 'CATTLE', purpose: 'DAIRY', breed: '', sex: 'F', born_on: '', purchase_cost: '', in_milk: false, lactation_number: '' });
    const s = useSubmit();
    return (
        <AdminFormSheet visible onClose={onClose} title="Add animal" icon="paw-outline" submitting={s.saving} error={s.error} onSubmit={() => void s.run(() => farmsApi.saveAnimal(v), onSaved)}>
            <FormSection title="Animal">
                <FormRow>
                    <CustomTextField label="Ear tag / number" required {...bind('tag')} />
                    <CustomTextField label="Name" placeholder="optional" {...bind('name')} />
                    <CustomTextField label="Breed" placeholder="Friesian, Ayrshire, Jersey, Galla…" {...bind('breed')} />
                </FormRow>
                <ChoiceChips label="Species" options={SPECIES} value={v.species} onChange={(x) => set('species', x)} />
                <ChoiceChips label="Kept for" options={PURPOSE} value={v.purpose} onChange={(x) => set('purpose', x)} />
                <ChoiceChips label="Sex" options={[{ value: 'F', label: 'Female' }, { value: 'M', label: 'Male' }]} value={v.sex} onChange={(x) => set('sex', x)} />
                <FormRow>
                    <CustomTextField label="Born on" placeholder="YYYY-MM-DD" {...bind('born_on')} />
                    <CustomTextField label="Bought for (KES)" keyboardType="decimal-pad" {...bind('purchase_cost')} />
                </FormRow>
                {v.sex === 'F' ? (
                    <ChoiceChips label="Milking now" options={[{ value: 'no', label: 'No' }, { value: 'yes', label: 'Yes' }]} value={v.in_milk ? 'yes' : 'no'} onChange={(x) => set('in_milk', x === 'yes')} />
                ) : null}
            </FormSection>
        </AdminFormSheet>
    );
}

function EventSheet({ animal, onClose, onSaved }: { animal: Animal; onClose: () => void; onSaved: () => void }) {
    const inputs = useLoad(() => farmsApi.inputs());
    const { v, set, bind } = useFields({ kind: 'HEAT', happened_on: today(), result: 'POSITIVE', calf_tag: '', calf_sex: 'F', kg: '', input: '', quantity: '1', cost: '', note: '' });
    const s = useSubmit();
    const vet = (inputs.data ?? []).filter((i: Input) => i.category === 'VET');
    const drug = ['TREATMENT', 'VACCINATION', 'DEWORMING', 'TICK_CONTROL'].includes(v.kind);
    const save = () => {
        const details: Record<string, any> = {};
        if (v.kind === 'PREG_CHECK') details.result = v.result;
        if (v.kind === 'CALVING') Object.assign(details, { calf_tag: v.calf_tag, calf_sex: v.calf_sex });
        if (v.kind === 'WEIGHT') details.kg = v.kg;
        void s.run(
            () => farmsApi.animalEvent({ animal: animal.id, kind: v.kind, happened_on: v.happened_on, details, note: v.note, cost: v.cost, ...(drug && v.input ? { input: v.input, quantity: v.quantity } : {}) }),
            onSaved,
        );
    };
    return (
        <AdminFormSheet visible onClose={onClose} title={`${animal.tag}: what happened`} icon="clipboard-outline" submitting={s.saving} error={s.error} onSubmit={save}>
            <ChoiceChips label="Event" options={EVENTS} value={v.kind} onChange={(x) => set('kind', x)} />
            <CustomTextField label="Date" placeholder="YYYY-MM-DD" {...bind('happened_on')} />
            {v.kind === 'PREG_CHECK' ? <ChoiceChips label="Result" options={[{ value: 'POSITIVE', label: 'Pregnant' }, { value: 'NEGATIVE', label: 'Not pregnant' }]} value={v.result} onChange={(x) => set('result', x)} /> : null}
            {v.kind === 'CALVING' ? (
                <FormRow>
                    <CustomTextField label="Calf’s tag (adds it to the herd)" {...bind('calf_tag')} />
                    <ChoiceChips label="Calf" options={[{ value: 'F', label: 'Heifer' }, { value: 'M', label: 'Bull' }]} value={v.calf_sex} onChange={(x) => set('calf_sex', x)} />
                </FormRow>
            ) : null}
            {v.kind === 'WEIGHT' ? <CustomTextField label="Weight (kg)" keyboardType="decimal-pad" {...bind('kg')} /> : null}
            {drug ? (
                <FormSection title="Drug used" hint="Its withdrawal days hold the milk and meat automatically.">
                    <PickList label="From the store" options={vet.map((i) => ({ id: i.id, title: i.title, sub: `${i.quantity} ${i.unit}` }))} value={v.input} onChange={(x: string) => set('input', x)} allowNone />
                    <CustomTextField label="Quantity" keyboardType="decimal-pad" {...bind('quantity')} />
                </FormSection>
            ) : null}
            <FormRow>
                <CustomTextField label="Vet / AI cost (KES)" keyboardType="decimal-pad" {...bind('cost')} />
                <CustomTextField label="Note" placeholder="Bull / straw, diagnosis…" {...bind('note')} />
            </FormRow>
        </AdminFormSheet>
    );
}

function MilkSheet({ cows, onClose, onSaved }: { cows: Animal[]; onClose: () => void; onSaved: () => void }) {
    const { theme } = useListTokens();
    const hour = new Date().getHours();
    const [session, setSession] = useState(hour < 11 ? 'AM' : hour < 15 ? 'MIDDAY' : 'PM');
    const [day, setDay] = useState(today());
    const [litres, setLitres] = useState<Record<string, string>>({});
    const s = useSubmit();
    const save = () => {
        const records = cows.filter((c) => litres[c.id]).map((c) => ({ animal: c.id, litres: litres[c.id] }));
        void s.run(() => farmsApi.recordMilk({ milked_on: day, session, records }), onSaved);
    };
    return (
        <AdminFormSheet visible onClose={onClose} title="Milking" icon="water-outline" submitting={s.saving} error={s.error} onSubmit={save}>
            <ChoiceChips label="Session" options={[{ value: 'AM', label: 'Morning' }, { value: 'MIDDAY', label: 'Midday' }, { value: 'PM', label: 'Evening' }]} value={session} onChange={setSession} />
            <CustomTextField label="Date" value={day} onChangeText={setDay} />
            {!cows.length ? <Muted>No cows in milk. Mark a cow as milking (Add animal) or record a calving.</Muted> : null}
            {cows.map((c) => (
                <View key={c.id} className="flex-row items-center" style={{ gap: 10 }}>
                    <Text style={{ flex: 1, color: theme.text, fontFamily: theme.font.bold }}>
                        {c.tag}
                        {c.name ? ` · ${c.name}` : ''}
                        {c.milk_withdrawal_until ? '  (held: treatment)' : ''}
                    </Text>
                    <View style={{ width: 120 }}>
                        <CustomTextField placeholder="Litres" keyboardType="decimal-pad" value={litres[c.id] ?? ''} onChangeText={(x: string) => setLitres((p) => ({ ...p, [c.id]: x }))} />
                    </View>
                </View>
            ))}
        </AdminFormSheet>
    );
}
