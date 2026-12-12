// components/farm/Poultry.tsx — flocks: the daily record (eggs, deaths, feed, temperature), the
// vaccination schedule as tasks, treatments with egg / meat withdrawal, house temperatures.

import farmsApi, { num, type Flock, type Input, type Plot } from '@/api/farmsApi';
import { useAlert } from '@/components/common/AlertProvider';
import { CustomTextField } from '@/components/common/CustomTextField';
import { AdminFormSheet, ChoiceChips, EmptyState, FormRow, FormSection, SheetButton, StatChip, useListTokens } from '@/components/common/listScreen';
import { Card, Muted, PickList, Pill, Row, Status, today, useFields, useLoad, useSubmit } from '@/components/transport/ui';
import React, { useState } from 'react';
import { Text, View } from 'react-native';
import { TaskList } from './Tasks';

const KINDS = [
    { value: 'LAYERS', label: 'Layers' },
    { value: 'BROILERS', label: 'Broilers' },
    { value: 'KIENYEJI', label: 'Improved kienyeji' },
    { value: 'BREEDERS', label: 'Breeders' },
    { value: 'DUCKS', label: 'Ducks' },
    { value: 'TURKEYS', label: 'Turkeys' },
    { value: 'QUAIL', label: 'Quail' },
];

export default function Poultry() {
    const list = useLoad(() => farmsApi.flocks());
    const [open, setOpen] = useState<string | null>(null);
    const [adding, setAdding] = useState(false);
    if (open) return <FlockView id={open} onBack={() => { setOpen(null); void list.reload(); }} />;
    return (
        <View style={{ gap: 12 }}>
            <View className="flex-row items-center" style={{ gap: 8 }}>
                <View style={{ flex: 1 }}>
                    <Muted>New flocks get their vaccination and feeding schedule as tasks, and their own project.</Muted>
                </View>
                <SheetButton label="New flock" icon="add" onPress={() => setAdding(true)} />
            </View>
            <Status error={list.error} loading={list.loading && !list.data} />
            {list.data && !list.data.length ? <EmptyState icon="egg-outline" title="No flocks yet" message="Add your day-old chicks: breed, number and cost per chick." actionLabel="New flock" onAction={() => setAdding(true)} /> : null}
            <View className="flex-row flex-wrap" style={{ gap: 12 }}>
                {(list.data ?? []).map((f) => (
                    <FlockCard key={f.id} f={f} onPress={() => setOpen(f.id)} />
                ))}
            </View>
            {adding ? <FlockForm onClose={() => setAdding(false)} onSaved={(f) => { setAdding(false); setOpen(f.id); }} /> : null}
        </View>
    );
}

function FlockCard({ f, onPress }: { f: Flock; onPress: () => void }) {
    const t = useListTokens();
    return (
        <View style={{ flexGrow: 1, flexBasis: 300 }}>
            <Card title={f.title} sub={`${f.kind_label} · ${f.breed || 'breed not set'} · week ${f.age_weeks + 1}`} right={<SheetButton label="Open" variant="secondary" onPress={onPress} />}>
                <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                    <StatChip label="Alive" value={`${num(f.alive, 0)} / ${num(f.placed, 0)}`} />
                    <StatChip label="Right temp." value={`${f.temp_band_c[0]}–${f.temp_band_c[1]} °C`} />
                </View>
                <View className="flex-row flex-wrap" style={{ gap: 6 }}>
                    {f.recorded_today ? <Pill label="Today recorded" color="#10b981" /> : <Pill label="Record today" color="#f59e0b" />}
                    {f.eggs_withdrawal_until ? <Pill label={`No egg sales until ${f.eggs_withdrawal_until}`} color="#ef4444" /> : null}
                    {f.house ? <Pill label={f.house.title} color={t.theme.primary} /> : null}
                </View>
            </Card>
        </View>
    );
}

function FlockView({ id, onBack }: { id: string; onBack: () => void }) {
    const alert = useAlert();
    const { data: f, error, loading, reload } = useLoad(() => farmsApi.flock(id), [id]);
    const [sheet, setSheet] = useState<'day' | 'treat' | 'reading' | null>(null);
    if (!f) return <Status error={error} loading={loading} />;
    const k = f.kpis!;
    const layers = ['LAYERS', 'BREEDERS', 'KIENYEJI'].includes(f.kind);
    return (
        <View style={{ gap: 12 }}>
            <View className="flex-row flex-wrap items-center" style={{ gap: 8 }}>
                <SheetButton label="All flocks" icon="arrow-back" variant="ghost" onPress={onBack} />
                <View style={{ flex: 1 }} />
                <SheetButton label="Record today" icon="create-outline" onPress={() => setSheet('day')} />
                <SheetButton label="Treat / vaccinate" variant="secondary" onPress={() => setSheet('treat')} />
                {f.house ? <SheetButton label="House reading" variant="secondary" onPress={() => setSheet('reading')} /> : null}
            </View>
            <Card title={f.title} sub={`${f.kind_label} · ${f.breed} · hatched ${f.hatched_on} · ${f.age_days} days old${f.project ? ` · project: ${f.project.title}` : ''}`}>
                <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                    <StatChip label="Alive" value={`${num(f.alive, 0)} of ${num(f.placed, 0)}`} />
                    <StatChip label="Mortality" value={`${k.mortality_pct}%`} color={Number(k.mortality_pct) > 5 ? '#ef4444' : undefined} />
                    <StatChip label="Feed so far" value={`${num(k.feed_kg_total, 0)} kg`} />
                    {k.feed_g_per_bird_day ? <StatChip label="Feed / bird / day" value={`${num(k.feed_g_per_bird_day, 0)} g`} /> : null}
                    {layers ? <StatChip label="Lay % (7 days)" value={k.lay_pct_7_days ? `${k.lay_pct_7_days}%` : '—'} /> : null}
                    {layers ? <StatChip label="Eggs total" value={num(k.eggs_total, 0)} /> : null}
                    {k.avg_weight_g ? <StatChip label="Avg weight" value={`${num(k.avg_weight_g, 0)} g`} /> : null}
                    <StatChip label="Right temp." value={`${f.temp_band_c[0]}–${f.temp_band_c[1]} °C`} />
                </View>
                {f.eggs_withdrawal_until || f.meat_withdrawal_until ? (
                    <Muted>
                        Drug withdrawal: {f.eggs_withdrawal_until ? `no egg sales until ${f.eggs_withdrawal_until}` : ''} {f.meat_withdrawal_until ? `· no slaughter until ${f.meat_withdrawal_until}` : ''}
                    </Muted>
                ) : null}
            </Card>
            <Card title="Coming up" sub="From the flock’s schedule: vaccinations, feed changes, deworming.">
                <TaskList tasks={f.tasks ?? []} onChanged={reload} compact />
            </Card>
            <Card title="Daily records" sub="Last 30 days">
                <Row head cells={['Day', 'Eggs', 'Dead', 'Feed kg', 'Temp °C', 'Note']} flex={[1.2, 0.8, 0.7, 0.8, 1, 1.6]} />
                {(f.days ?? []).map((d) => (
                    <Row
                        key={d.day}
                        flex={[1.2, 0.8, 0.7, 0.8, 1, 1.6]}
                        cells={[d.day, String(d.eggs), String(d.mortality + d.culls), num(d.feed_kg), d.temp_min_c || d.temp_max_c ? `${d.temp_min_c ?? '–'} / ${d.temp_max_c ?? '–'}` : '—', d.note || '']}
                    />
                ))}
                {!f.days?.length ? <Muted>No records yet: tap Record today.</Muted> : null}
            </Card>
            {sheet === 'day' ? (
                <DaySheet
                    flock={f}
                    onClose={() => setSheet(null)}
                    onSaved={(warnings) => {
                        setSheet(null);
                        void reload();
                        if (warnings.length) alert('Look at this', warnings.join('\n'), undefined, 'warning');
                    }}
                />
            ) : null}
            {sheet === 'treat' ? <TreatSheet flock={f} onClose={() => setSheet(null)} onSaved={() => { setSheet(null); void reload(); }} /> : null}
            {sheet === 'reading' && f.house ? (
                <ReadingSheet
                    house={f.house.id}
                    title={f.house.title}
                    onClose={() => setSheet(null)}
                    onSaved={(status, band) => {
                        setSheet(null);
                        if (status !== 'OK') alert(`Too ${status.toLowerCase()}`, `${band[0]}–${band[1]} °C is right for these birds. The farm’s admins were told.`, undefined, 'warning');
                    }}
                />
            ) : null}
        </View>
    );
}

function FlockForm({ onClose, onSaved }: { onClose: () => void; onSaved: (f: Flock) => void }) {
    const plots = useLoad(() => farmsApi.plots());
    const { v, set, bind } = useFields({ title: '', kind: 'LAYERS', breed: '', house: '', placed_count: '', chick_cost: '', hatched_on: today(), placed_on: today(), supplier: '' });
    const s = useSubmit();
    const houses = (plots.data ?? []).filter((p: Plot) => p.is_active);
    return (
        <AdminFormSheet visible onClose={onClose} title="New flock" icon="egg-outline" submitting={s.saving} error={s.error} onSubmit={() => void s.run(() => farmsApi.saveFlock(v), onSaved)}>
            <FormSection title="Birds" hint="The schedule counts from the hatch date.">
                <CustomTextField label="Name" required placeholder="Layers batch 3 (Mar 2026)" {...bind('title')} />
                <ChoiceChips label="Kind" options={KINDS} value={v.kind} onChange={(x) => set('kind', x)} />
                <FormRow>
                    <CustomTextField label="Breed" placeholder="Isa Brown, Kenbro, Kuroiler…" {...bind('breed')} />
                    <CustomTextField label="Birds placed" required keyboardType="number-pad" {...bind('placed_count')} />
                    <CustomTextField label="Cost per chick (KES)" keyboardType="decimal-pad" {...bind('chick_cost')} />
                </FormRow>
                <FormRow>
                    <CustomTextField label="Hatched on" placeholder="YYYY-MM-DD" {...bind('hatched_on')} />
                    <CustomTextField label="Placed on" placeholder="YYYY-MM-DD" {...bind('placed_on')} />
                    <CustomTextField label="Supplier (hatchery)" {...bind('supplier')} />
                </FormRow>
                <PickList label="House" options={houses.map((p) => ({ id: p.id, title: p.title, sub: p.kind_label }))} value={v.house} onChange={(x: string) => set('house', x)} allowNone empty="Add the poultry house under Tasks & plots (kind: Poultry house)." />
            </FormSection>
        </AdminFormSheet>
    );
}

function DaySheet({ flock, onClose, onSaved }: { flock: Flock; onClose: () => void; onSaved: (warnings: string[]) => void }) {
    const inputs = useLoad(() => farmsApi.inputs());
    const last = flock.days?.[0];
    const { v, set, bind } = useFields({
        day: today(), eggs: '', eggs_broken: '', mortality: '', culls: '', sold: '', feed_kg: '', feed_input: '', water_litres: '', temp_min_c: '', temp_max_c: '', avg_weight_g: '', note: '',
    });
    const s = useSubmit();
    const feeds = (inputs.data ?? []).filter((i: Input) => i.category === 'FEED');
    const layers = ['LAYERS', 'BREEDERS', 'KIENYEJI'].includes(flock.kind);
    return (
        <AdminFormSheet
            visible
            onClose={onClose}
            title={`Today · ${flock.title}`}
            subtitle={`Right temperature now: ${flock.temp_band_c[0]}–${flock.temp_band_c[1]} °C`}
            icon="create-outline"
            submitting={s.saving}
            error={s.error}
            onSubmit={() => void s.run(() => farmsApi.recordFlockDay({ flock: flock.id, ...v, feed_input: v.feed_input || (feeds[0]?.id ?? '') }), (r) => onSaved(r?.warnings ?? []))}
        >
            <FormSection title="Count" hint={last ? `Last record ${last.day}: ${last.eggs} eggs, ${last.mortality} dead, ${last.feed_kg} kg feed.` : undefined}>
                <FormRow>
                    {layers ? <CustomTextField label="Eggs collected" keyboardType="number-pad" {...bind('eggs')} /> : null}
                    {layers ? <CustomTextField label="Broken / cracked" keyboardType="number-pad" {...bind('eggs_broken')} /> : null}
                    <CustomTextField label="Died" keyboardType="number-pad" {...bind('mortality')} />
                    <CustomTextField label="Culled" keyboardType="number-pad" {...bind('culls')} />
                    <CustomTextField label="Sold (birds)" keyboardType="number-pad" {...bind('sold')} />
                </FormRow>
            </FormSection>
            <FormSection title="Feed & water" hint="The feed comes out of the store.">
                <FormRow>
                    <CustomTextField label="Feed given (kg)" keyboardType="decimal-pad" {...bind('feed_kg')} />
                    <CustomTextField label="Water (litres)" keyboardType="decimal-pad" {...bind('water_litres')} />
                    {!layers ? <CustomTextField label="Average weight (g)" keyboardType="number-pad" {...bind('avg_weight_g')} /> : null}
                </FormRow>
                <PickList label="Feed used" options={feeds.map((i) => ({ id: i.id, title: i.title, sub: `${i.quantity} ${i.unit} in store` }))} value={v.feed_input || feeds[0]?.id || ''} onChange={(x: string) => set('feed_input', x)} empty="Add feed under Store & agrovets." />
            </FormSection>
            <FormSection title="House">
                <FormRow>
                    <CustomTextField label="Lowest °C" keyboardType="decimal-pad" {...bind('temp_min_c')} />
                    <CustomTextField label="Highest °C" keyboardType="decimal-pad" {...bind('temp_max_c')} />
                </FormRow>
                <CustomTextField label="Note" placeholder="Sneezing, droppings, behaviour…" {...bind('note')} />
            </FormSection>
        </AdminFormSheet>
    );
}

export function TreatSheet({ flock, onClose, onSaved }: { flock: Flock; onClose: () => void; onSaved: () => void }) {
    const inputs = useLoad(() => farmsApi.inputs());
    const { v, set, bind } = useFields({ input: '', quantity: '1', note: '' });
    const s = useSubmit();
    const vet = (inputs.data ?? []).filter((i: Input) => i.category === 'VET');
    return (
        <AdminFormSheet visible onClose={onClose} title={`Treat ${flock.title}`} icon="medkit-outline" submitting={s.saving} error={s.error} onSubmit={() => void s.run(() => farmsApi.treatFlock({ flock: flock.id, ...v }), onSaved)}>
            <FormSection title="Drug or vaccine" hint="Its withdrawal days stop egg and meat sales until it’s safe.">
                <PickList label="From the store" options={vet.map((i) => ({ id: i.id, title: i.title, sub: `${i.quantity} ${i.unit}` }))} value={v.input} onChange={(x: string) => set('input', x)} empty="Add vet drugs and vaccines under Store & agrovets." />
                <FormRow>
                    <CustomTextField label="Quantity used" keyboardType="decimal-pad" {...bind('quantity')} />
                    <CustomTextField label="Note" placeholder="Disease, vet’s advice…" {...bind('note')} />
                </FormRow>
            </FormSection>
        </AdminFormSheet>
    );
}

export function ReadingSheet({ house, title, onClose, onSaved }: { house: string; title: string; onClose: () => void; onSaved: (status: string, band: [number, number]) => void }) {
    const { v, bind } = useFields({ temperature_c: '', humidity_pct: '' });
    const s = useSubmit();
    const { theme } = useListTokens();
    return (
        <AdminFormSheet visible onClose={onClose} title={`Reading · ${title}`} icon="thermometer-outline" submitting={s.saving} error={s.error} onSubmit={() => void s.run(() => farmsApi.houseReading({ house, ...v }), (r) => onSaved(r.status, r.band_c))}>
            <FormRow>
                <CustomTextField label="Temperature °C" keyboardType="decimal-pad" {...bind('temperature_c')} />
                <CustomTextField label="Humidity %" keyboardType="number-pad" {...bind('humidity_pct')} />
            </FormRow>
            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12 }}>Sensors can send readings to the same action (source SENSOR).</Text>
        </AdminFormSheet>
    );
}
