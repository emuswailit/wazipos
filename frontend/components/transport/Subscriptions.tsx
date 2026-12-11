// components/transport/Subscriptions.tsx
//
// Transport console -> Dues: what each vehicle (or each crew member on it) pays the sacco
// per period — daily, weekly, monthly, yearly or once. Vehicle owners pay from the
// vehicle's wallet, boda riders from their own WaziPOS wallet (crew desk), straight into
// the sacco's collection wallet, each payment released with an OTP.
// Backend: vehicle_utils.create_vehicle_sacco_subscription / update_…, vehicle_money.py.

import transportApi, { isTrue, ksh, SCHEDULES, type Subscription } from '@/api/transportApi';
import { AdminFormSheet, ChoiceChips, EmptyState, FormRow, FormSection, SheetButton } from '@/components/common/listScreen';
import { CustomTextField } from '@/components/common/CustomTextField';
import React, { useState } from 'react';
import { View } from 'react-native';
import { Card, Muted, Pill, Row, Status, useFields, useLoad, useSubmit } from './ui';

const label = (s: string | null) => (s ? s.charAt(0) + s.slice(1).toLowerCase() : '—');
export const periodAmount = (s: Subscription) => (Number(s.repayment_amount) > 0 ? Number(s.repayment_amount) : Number(s.principal_amount) + Number(s.interest_amount));

export default function Subscriptions() {
    const { data, error, loading, reload } = useLoad(() => transportApi.subscriptions());
    const [editing, setEditing] = useState<Subscription | 'new' | null>(null);
    return (
        <View style={{ gap: 12 }}>
            <View className="flex-row items-center" style={{ gap: 8 }}>
                <View style={{ flex: 1 }}>
                    <Muted>Dues every vehicle pays you, e.g. KSh 200 a day. Paid into your collection wallet; see them under Takings → Dues paid.</Muted>
                </View>
                <SheetButton label="New due" icon="add" onPress={() => setEditing('new')} />
            </View>
            <Status error={error} loading={loading && !data} />
            {data && !data.length ? <EmptyState icon="calendar-outline" title="No dues yet" actionLabel="New due" onAction={() => setEditing('new')} /> : null}
            {data?.length ? (
                <Card>
                    <Row head cells={['Due', 'Amount', 'Every', 'Charged', 'Status', '']} />
                    {data.map((s) => (
                        <Row
                            key={s.id}
                            onPress={() => setEditing(s)}
                            cells={[
                                `${s.title}${s.description ? `\n${s.description}` : ''}`,
                                ksh(periodAmount(s)),
                                label(s.schedule),
                                isTrue(s.per_crew) ? 'per crew member' : 'per vehicle',
                                <Pill key="s" label={isTrue(s.is_active) ? 'Active' : 'Off'} color={isTrue(s.is_active) ? '#10b981' : '#64748b'} />,
                                'Edit',
                            ]}
                        />
                    ))}
                </Card>
            ) : null}
            {editing ? (
                <DueSheet
                    key={editing === 'new' ? 'new' : editing.id}
                    due={editing === 'new' ? null : editing}
                    onClose={() => setEditing(null)}
                    onSaved={() => {
                        setEditing(null);
                        void reload();
                    }}
                />
            ) : null}
        </View>
    );
}

function DueSheet({ due, onClose, onSaved }: { due: Subscription | null; onClose: () => void; onSaved: () => void }) {
    const { v, bind, set } = useFields({
        title: due?.title ?? '',
        amount: due ? String(periodAmount(due)) : '',
        schedule: due?.schedule ?? 'DAILY',
        per_crew: due ? isTrue(due.per_crew) : false,
        is_active: due ? isTrue(due.is_active) : true,
        description: due?.description ?? '',
    });
    const s = useSubmit();
    const save = () => {
        if (!v.title.trim()) return s.setError('Name the due, e.g. Daily sacco fee.');
        if (!(Number(v.amount) > 0)) return s.setError('Enter the amount per period.');
        void s.run(
            () =>
                transportApi.saveSubscription({
                    ...(due ? { subscription_id: due.id } : {}),
                    title: v.title.trim(),
                    amount: Number(v.amount),
                    schedule: v.schedule,
                    per_crew: v.per_crew ? 'true' : 'false',
                    is_active: v.is_active ? 'true' : 'false',
                    description: v.description,
                }),
            onSaved,
        );
    };
    return (
        <AdminFormSheet visible onClose={onClose} title={due ? 'Edit due' : 'New due'} icon="calendar-outline" submitting={s.saving} onSubmit={save} error={s.error} width={540}>
            <FormSection title="Due">
                <CustomTextField label="Name" required placeholder="e.g. Daily sacco fee" {...bind('title')} />
                <FormRow>
                    <CustomTextField label="Amount per period (KSh)" required keyboardType="decimal-pad" {...bind('amount')} />
                </FormRow>
                <ChoiceChips label="Every" options={SCHEDULES.map((x) => ({ value: x, label: label(x) }))} value={v.schedule} onChange={(x) => set('schedule', x)} />
                <ChoiceChips
                    label="Charged"
                    options={[{ value: 'vehicle', label: 'Per vehicle' }, { value: 'crew', label: 'Per crew member' }]}
                    value={v.per_crew ? 'crew' : 'vehicle'}
                    onChange={(x) => set('per_crew', x === 'crew')}
                />
                <ChoiceChips label="Status" options={[{ value: 'yes', label: 'Active' }, { value: 'no', label: 'Off' }]} value={v.is_active ? 'yes' : 'no'} onChange={(x) => set('is_active', x === 'yes')} />
                <CustomTextField label="Note" maxLength={48} {...bind('description')} />
            </FormSection>
        </AdminFormSheet>
    );
}
