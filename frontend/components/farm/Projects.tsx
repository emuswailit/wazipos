// components/farm/Projects.tsx — each batch, herd year or season as a project: from buying the
// day-old chicks to the last sale. Its profit and loss runs live; closing it freezes the statement.

import farmsApi, { ksh, num, type Project, type Statement } from '@/api/farmsApi';
import { useAlert } from '@/components/common/AlertProvider';
import { CustomTextField } from '@/components/common/CustomTextField';
import { AdminFormSheet, ChoiceChips, EmptyState, FormRow, FormSection, SheetButton, StatChip, useListTokens } from '@/components/common/listScreen';
import { Card, Muted, Pill, Row, Status, today, useFields, useLoad, useSubmit } from '@/components/transport/ui';
import React, { useState } from 'react';
import { Text, View } from 'react-native';

const KINDS = ['BROILERS', 'LAYERS', 'KIENYEJI', 'DAIRY', 'BEEF', 'PIGS', 'GOATS', 'CROP', 'HORTICULTURE', 'FISH', 'BEES', 'OTHER'].map((k) => ({ value: k, label: k.charAt(0) + k.slice(1).toLowerCase() }));
const STATUS_COLOR: Record<string, string> = { ACTIVE: '#10b981', PLANNED: '#0ea5e9', CLOSED: '#64748b' };

export default function Projects() {
    const list = useLoad(() => farmsApi.projects());
    const [open, setOpen] = useState<string | null>(null);
    const [adding, setAdding] = useState(false);
    if (open) return <ProjectView id={open} onBack={() => { setOpen(null); void list.reload(); }} />;
    return (
        <View style={{ gap: 12 }}>
            <View className="flex-row items-center" style={{ gap: 8 }}>
                <View style={{ flex: 1 }}>
                    <Muted>Flocks and plantings start their own project. Close a project at the end to keep its profit and loss.</Muted>
                </View>
                <SheetButton label="New project" icon="add" onPress={() => setAdding(true)} />
            </View>
            <Status error={list.error} loading={list.loading && !list.data} />
            {list.data && !list.data.length ? <EmptyState icon="pie-chart-outline" title="No projects yet" message="A broiler batch, a layer cycle, a dairy year or a maize season." actionLabel="New project" onAction={() => setAdding(true)} /> : null}
            {list.data?.length ? (
                <Card title="Projects">
                    <Row head cells={['Project', 'Status', 'Sales', 'Costs', 'Profit']} flex={[2, 0.9, 1, 1, 1]} />
                    {list.data.map((p) => (
                        <Row
                            key={p.id}
                            onPress={() => setOpen(p.id)}
                            flex={[2, 0.9, 1, 1, 1]}
                            cells={[
                                `${p.title} · ${p.kind_label}`,
                                <Pill key="s" label={p.status.toLowerCase()} color={STATUS_COLOR[p.status]} />,
                                ksh(p.revenue),
                                ksh(p.costs),
                                <Text key="p" style={{ fontWeight: '700', color: Number(p.net_profit) >= 0 ? '#10b981' : '#ef4444' }}>{ksh(p.net_profit)}</Text>,
                            ]}
                        />
                    ))}
                </Card>
            ) : null}
            {adding ? <ProjectSheet onClose={() => setAdding(false)} onSaved={(p) => { setAdding(false); setOpen(p.id); }} /> : null}
        </View>
    );
}

function ProjectView({ id, onBack }: { id: string; onBack: () => void }) {
    const alert = useAlert();
    const { data: st, error, loading, reload } = useLoad(() => farmsApi.project(id), [id]);
    const [closing, setClosing] = useState(false);
    const [editing, setEditing] = useState(false);
    if (!st) return <Status error={error} loading={loading} />;
    const p = st.project;
    const close = async () => {
        setClosing(true);
        try {
            await farmsApi.closeProject(id);
            void reload();
        } catch (e: any) {
            alert('Not closed', e?.message, undefined, 'danger');
        }
        setClosing(false);
    };
    const reopen = async () => {
        try {
            await farmsApi.reopenProject(id);
            void reload();
        } catch (e: any) {
            alert('Not reopened', e?.message, undefined, 'danger');
        }
    };
    return (
        <View style={{ gap: 12 }}>
            <View className="flex-row flex-wrap items-center" style={{ gap: 8 }}>
                <SheetButton label="All projects" icon="arrow-back" variant="ghost" onPress={onBack} />
                <View style={{ flex: 1 }} />
                {p.status !== 'CLOSED' ? <SheetButton label="Edit" variant="secondary" onPress={() => setEditing(true)} /> : null}
                {p.status !== 'CLOSED' ? (
                    <SheetButton
                        label="Close project"
                        icon="lock-closed-outline"
                        loading={closing}
                        loadingLabel="Closing…"
                        onPress={() =>
                            alert('Close this project?', 'Its profit and loss is frozen as it is today. Sell the last stock first.', [
                                { text: 'Not yet', style: 'cancel' },
                                { text: 'Close', onPress: () => void close() },
                            ])
                        }
                    />
                ) : (
                    <SheetButton label="Reopen" variant="secondary" onPress={() => void reopen()} />
                )}
            </View>
            <StatementView st={st} />
            {editing ? <ProjectSheet project={p} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); void reload(); }} /> : null}
        </View>
    );
}

export function StatementView({ st }: { st: Statement }) {
    const { theme } = useListTokens();
    const p = st.project;
    const line = (label: string, value: string, strong?: boolean, color?: string) => (
        <View key={label} className="flex-row" style={{ paddingVertical: 5, borderBottomWidth: 1, borderBottomColor: '#cbd5e133' }}>
            <Text style={{ flex: 1, color: theme.text, fontFamily: strong ? theme.font.bold : theme.font.medium, fontSize: 13 }}>{label}</Text>
            <Text style={{ color: color ?? theme.text, fontFamily: strong ? theme.font.bold : theme.font.medium, fontSize: 13 }}>{value}</Text>
        </View>
    );
    const c = st.costs;
    const pr = st.produced ?? {};
    return (
        <>
            <Card title={`${p.title}`} sub={`${p.kind_label} · ${st.period.from} → ${st.period.to} (${st.period.days} days)${st.frozen ? ' · closed: statement frozen' : ''}`}>
                <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                    <StatChip label="Sales" value={ksh(st.revenue.total)} color="#10b981" />
                    <StatChip label="Costs" value={ksh(c.total)} color="#f43f5e" />
                    <StatChip label="Net profit" value={ksh(st.net_profit)} color={Number(st.net_profit) >= 0 ? '#10b981' : '#ef4444'} />
                    {st.margin_pct ? <StatChip label="Margin" value={`${st.margin_pct}%`} /> : null}
                    {st.return_on_cost_pct ? <StatChip label="Return on cost" value={`${st.return_on_cost_pct}%`} /> : null}
                </View>
                {Number(st.budget.budget) ? <Muted>Budget {ksh(st.budget.budget)}: {st.budget.spent_pct}% used.</Muted> : null}
                {Number(st.unsold_produce_value) ? <Muted>Unsold produce still in store: {ksh(st.unsold_produce_value)} (not in the profit until sold).</Muted> : null}
            </Card>
            <Card title="Profit and loss">
                {line('Sales', ksh(st.revenue.total), true, '#10b981')}
                {st.revenue.by_produce.map((r) => line(`   ${r.produce} (${r.quantity} ${r.unit})`, ksh(r.amount)))}
                {Number(c.chicks) ? line('Day-old chicks', `− ${ksh(c.chicks)}`) : null}
                {Number(c.animals_bought) ? line('Animals bought', `− ${ksh(c.animals_bought)}`) : null}
                {line('Inputs used (feed, drugs, fertiliser…)', `− ${ksh(c.inputs_used)}`)}
                {Object.entries(c.inputs_by_category).map(([k, v]) => line(`   ${k.toLowerCase()}`, `− ${ksh(v)}`))}
                {line('Gross profit', ksh(st.gross_profit), true)}
                {line('Labour', `− ${ksh(c.labour)}`)}
                {line('Other expenses', `− ${ksh(c.expenses)}`)}
                {Object.entries(c.expenses_by_category).map(([k, v]) => line(`   ${k.toLowerCase()}`, `− ${ksh(v)}`))}
                {line('Net profit', ksh(st.net_profit), true, Number(st.net_profit) >= 0 ? '#10b981' : '#ef4444')}
            </Card>
            {Object.keys(pr).length ? (
                <Card title="What it produced">
                    <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                        {pr.birds ? <StatChip label="Birds placed" value={num(pr.birds.placed, 0)} /> : null}
                        {pr.birds ? <StatChip label="Mortality" value={`${pr.birds.mortality_pct}%`} /> : null}
                        {pr.birds ? <StatChip label="Feed / bird" value={`${pr.birds.feed_kg_per_bird} kg`} /> : null}
                        {pr.birds?.cost_per_bird_placed ? <StatChip label="Cost / bird" value={ksh(pr.birds.cost_per_bird_placed)} /> : null}
                        {pr.eggs ? <StatChip label="Eggs" value={`${num(pr.eggs.total, 0)} (${num(pr.eggs.trays, 0)} trays)`} /> : null}
                        {pr.eggs ? <StatChip label="Cost / tray" value={ksh(pr.eggs.cost_per_tray)} /> : null}
                        {pr.milk ? <StatChip label="Milk" value={`${num(pr.milk.litres, 0)} L`} /> : null}
                        {pr.milk ? <StatChip label="Cost / litre" value={ksh(pr.milk.cost_per_litre)} /> : null}
                        {pr.cost_per_unit_harvested ? <StatChip label={`Cost / ${pr.cost_per_unit_harvested.unit}`} value={ksh(pr.cost_per_unit_harvested.cost)} /> : null}
                    </View>
                    {(pr.harvest ?? []).map((h: any) => (
                        <Muted key={h.produce}>
                            Harvested {h.quantity} {h.unit} of {h.produce}
                        </Muted>
                    ))}
                </Card>
            ) : null}
        </>
    );
}

function ProjectSheet({ project, onClose, onSaved }: { project?: Project; onClose: () => void; onSaved: (p: Project) => void }) {
    const { v, set, bind } = useFields({ project: project?.id ?? '', title: project?.title ?? '', kind: project?.kind ?? 'BROILERS', started_on: project?.started_on ?? today(), planned_end_on: project?.planned_end_on ?? '', budget: project?.budget ?? '', target_revenue: project?.target_revenue ?? '', notes: project?.notes ?? '' });
    const s = useSubmit();
    return (
        <AdminFormSheet visible onClose={onClose} title={project ? 'Edit project' : 'New project'} icon="pie-chart-outline" submitting={s.saving} error={s.error} onSubmit={() => void s.run(() => farmsApi.saveProject(v), onSaved)}>
            <FormSection title="Project" hint="Link flocks, plantings and animals from their own screens (they pick the project).">
                <CustomTextField label="Name" required placeholder="Broilers batch 4 (500 Kenbro)" {...bind('title')} />
                <ChoiceChips label="Kind" options={KINDS} value={v.kind} onChange={(x) => set('kind', x)} />
                <FormRow>
                    <CustomTextField label="Started" placeholder="YYYY-MM-DD" {...bind('started_on')} />
                    <CustomTextField label="Planned end" placeholder="YYYY-MM-DD" {...bind('planned_end_on')} />
                </FormRow>
                <FormRow>
                    <CustomTextField label="Budget (KES)" keyboardType="decimal-pad" {...bind('budget')} />
                    <CustomTextField label="Target sales (KES)" keyboardType="decimal-pad" {...bind('target_revenue')} />
                </FormRow>
                <CustomTextField label="Notes" multiline {...bind('notes')} />
            </FormSection>
        </AdminFormSheet>
    );
}

