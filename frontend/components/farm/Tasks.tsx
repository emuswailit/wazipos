// components/farm/Tasks.tsx — the farm's work (tasks from schedules or added by hand, assigned to
// staff, labour cost counted in projects) and its plots / houses / units.

import farmsApi, { type Plot, type Task } from '@/api/farmsApi';
import { CustomTextField } from '@/components/common/CustomTextField';
import { AdminFormSheet, ChoiceChips, FormRow, FormSection, SheetButton, useListTokens } from '@/components/common/listScreen';
import { Card, IconButton, Muted, PickList, Pill, Row, Status, today, useFields, useLoad, useSubmit } from '@/components/transport/ui';
import React, { useState } from 'react';
import { Text, View } from 'react-native';

const TASK_KINDS = ['PLANT', 'FERTILISE', 'SPRAY', 'WEED', 'IRRIGATE', 'HARVEST', 'FEED', 'MILK', 'VACCINATE', 'CLEAN', 'REPAIR', 'DELIVER', 'OTHER'];
const PLOT_KINDS = [
    { value: 'FIELD', label: 'Field' },
    { value: 'GREENHOUSE', label: 'Greenhouse' },
    { value: 'POULTRY', label: 'Poultry house' },
    { value: 'DAIRY', label: 'Dairy unit' },
    { value: 'PADDOCK', label: 'Paddock' },
    { value: 'PIGGERY', label: 'Piggery' },
    { value: 'POND', label: 'Fish pond' },
    { value: 'ORCHARD', label: 'Orchard' },
    { value: 'APIARY', label: 'Apiary' },
    { value: 'OTHER', label: 'Other' },
];

export default function Tasks() {
    const [status, setStatus] = useState<'OPEN' | 'DONE'>('OPEN');
    const tasks = useLoad(() => farmsApi.tasks({ status }), [status]);
    const plots = useLoad(() => farmsApi.plots());
    const [taskSheet, setTaskSheet] = useState<Task | 'new' | null>(null);
    const [plotSheet, setPlotSheet] = useState<Plot | 'new' | null>(null);
    return (
        <View style={{ gap: 12 }}>
            <Card
                title="Tasks"
                sub="Vaccinations, sprays and feed changes come from schedules; add anything else here."
                right={
                    <View className="flex-row" style={{ gap: 6 }}>
                        <SheetButton label={status === 'OPEN' ? 'Done ones' : 'Open ones'} variant="ghost" onPress={() => setStatus(status === 'OPEN' ? 'DONE' : 'OPEN')} />
                        <SheetButton label="Add task" icon="add" onPress={() => setTaskSheet('new')} />
                    </View>
                }
            >
                {tasks.data ? <TaskList tasks={tasks.data} onChanged={tasks.reload} onEdit={(t) => setTaskSheet(t)} /> : <Status error={tasks.error} loading={tasks.loading} />}
            </Card>
            <Card title="Plots, houses and units" right={<SheetButton label="Add" icon="add" variant="secondary" onPress={() => setPlotSheet('new')} />}>
                <Row head cells={['Name', 'Kind', 'Acres', 'Now']} />
                {(plots.data ?? []).map((p) => (
                    <Row key={p.id} onPress={() => setPlotSheet(p)} cells={[p.title, p.kind_label, p.size_acres ?? '—', p.current_use || '—']} />
                ))}
                {plots.data && !plots.data.length ? <Muted>Add your fields, greenhouses, poultry houses and dairy units.</Muted> : null}
            </Card>
            {taskSheet ? <TaskSheet task={taskSheet === 'new' ? null : taskSheet} plots={plots.data ?? []} onClose={() => setTaskSheet(null)} onSaved={() => { setTaskSheet(null); void tasks.reload(); }} /> : null}
            {plotSheet ? <PlotSheet plot={plotSheet === 'new' ? null : plotSheet} onClose={() => setPlotSheet(null)} onSaved={() => { setPlotSheet(null); void plots.reload(); }} /> : null}
        </View>
    );
}

/** Tasks with Start / Done buttons (staff and admins). */
export function TaskList({ tasks, onChanged, onEdit, compact }: { tasks: Task[]; onChanged: () => void; onEdit?: (t: Task) => void; compact?: boolean }) {
    const { theme } = useListTokens();
    const [busy, setBusy] = useState<string | null>(null);
    const move = async (t: Task, status: string) => {
        setBusy(t.id);
        try {
            await farmsApi.setTaskStatus(t.id, status);
            onChanged();
        } catch {
            /* the list stays as it was */
        }
        setBusy(null);
    };
    if (!tasks.length) return <Muted>Nothing to do here.</Muted>;
    return (
        <View style={{ gap: 8 }}>
            {tasks.slice(0, compact ? 8 : 200).map((t) => (
                <View key={t.id} className="flex-row items-center rounded-xl p-3" style={{ gap: 10, borderWidth: 1, borderColor: t.overdue ? '#ef444455' : '#cbd5e155' }}>
                    <View style={{ flex: 1, gap: 2 }}>
                        <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 13.5 }}>{t.title}</Text>
                        <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12 }}>
                            {[t.due_on ? `Due ${t.due_on}` : null, t.subject?.title, t.plot?.title, t.assignee?.name, t.suggested_input ? `Use: ${t.suggested_input}` : null].filter(Boolean).join(' · ')}
                        </Text>
                    </View>
                    {t.overdue ? <Pill label="Late" color="#ef4444" /> : null}
                    {t.status === 'DONE' ? <Pill label="Done" color="#10b981" /> : null}
                    {t.status === 'TODO' ? <IconButton icon="play-outline" label="Start" onPress={() => void move(t, 'DOING')} /> : null}
                    {t.status !== 'DONE' && busy !== t.id ? <IconButton icon="checkmark-circle-outline" label="Done" color="#10b981" onPress={() => void move(t, 'DONE')} /> : null}
                    {onEdit && t.status !== 'DONE' ? <IconButton icon="create-outline" label="Edit" onPress={() => onEdit(t)} /> : null}
                </View>
            ))}
        </View>
    );
}

function TaskSheet({ task, plots, onClose, onSaved }: { task: Task | null; plots: Plot[]; onClose: () => void; onSaved: () => void }) {
    const team = useLoad(() => farmsApi.team());
    const { v, set, bind } = useFields({
        task: task?.id ?? '', title: task?.title ?? '', kind: task?.kind ?? 'OTHER', plot: task?.plot?.id ?? '', assignee: task?.assignee?.id ?? '',
        due_on: task?.due_on ?? today(), labour_cost: task?.labour_cost ?? '', notes: task?.notes ?? '',
    });
    const s = useSubmit();
    return (
        <AdminFormSheet visible onClose={onClose} title={task ? 'Edit task' : 'Add task'} icon="checkbox-outline" submitting={s.saving} error={s.error} onSubmit={() => void s.run(() => farmsApi.saveTask(v), onSaved)}>
            <FormSection title="Work">
                <CustomTextField label="What needs doing" required {...bind('title')} />
                <ChoiceChips label="Kind" options={TASK_KINDS.map((k) => ({ value: k, label: k.charAt(0) + k.slice(1).toLowerCase() }))} value={v.kind} onChange={(x) => set('kind', x)} />
                <FormRow>
                    <CustomTextField label="Due" placeholder="YYYY-MM-DD" {...bind('due_on')} />
                    <CustomTextField label="Labour cost (KES)" keyboardType="decimal-pad" {...bind('labour_cost')} />
                </FormRow>
                <PickList label="Who" options={(team.data ?? []).map((p) => ({ id: p.id, title: p.name }))} value={v.assignee} onChange={(x: string) => set('assignee', x)} allowNone empty="Add staff under Team → Add a person." />
                <PickList label="Where" options={plots.map((p) => ({ id: p.id, title: p.title }))} value={v.plot} onChange={(x: string) => set('plot', x)} allowNone />
                <CustomTextField label="Notes" multiline {...bind('notes')} />
            </FormSection>
        </AdminFormSheet>
    );
}

function PlotSheet({ plot, onClose, onSaved }: { plot: Plot | null; onClose: () => void; onSaved: () => void }) {
    const { v, set, bind } = useFields({ plot: plot?.id ?? '', title: plot?.title ?? '', kind: plot?.kind ?? 'FIELD', size_acres: plot?.size_acres ?? '', current_use: plot?.current_use ?? '', season: plot?.season ?? '', notes: plot?.notes ?? '' });
    const s = useSubmit();
    return (
        <AdminFormSheet visible onClose={onClose} title={plot ? `Edit ${plot.title}` : 'Add plot / house / unit'} icon="map-outline" submitting={s.saving} error={s.error} onSubmit={() => void s.run(() => farmsApi.savePlot(v), onSaved)}>
            <FormSection title="Place">
                <CustomTextField label="Name" required placeholder="Block A, Greenhouse 1, Layers house" {...bind('title')} />
                <ChoiceChips label="Kind" options={PLOT_KINDS} value={v.kind} onChange={(x) => set('kind', x)} />
                <FormRow>
                    <CustomTextField label="Acres" keyboardType="decimal-pad" {...bind('size_acres')} />
                    <CustomTextField label="Used for now" placeholder="Maize H614, 40 cows…" {...bind('current_use')} />
                    <CustomTextField label="Season" placeholder="Long rains 2026" {...bind('season')} />
                </FormRow>
                <CustomTextField label="Notes" multiline {...bind('notes')} />
            </FormSection>
        </AdminFormSheet>
    );
}
