// components/transport/Crew.tsx
//
// Transport console -> Crew: everyone on the operator's books as SaccoPersonnel — staff
// (drivers, conductors, mechanics, booking assistants, ticket inspectors, loaders,
// administrators), boda riders, members and investors — with their job, terms and the
// vehicle they drive, conduct or own. People are added through Team -> Add a person
// (ID check, photos, phone code); here an admin changes their job, terms or active state.
// Backend: transport/utils/sacco_personnel_utils.py (UpdateSaccoPersonnel).

import { C } from '@/utils/looks';
import transportApi, { isTrue, ksh, PERSONNEL_TYPES, personName, personnelLabel, TENURES, type Personnel } from '@/api/transportApi';
import { ChoiceChips, AdminFormSheet, EmptyState, FormRow, FormSection, SearchField, SheetButton } from '@/components/common/listScreen';
import { CustomTextField } from '@/components/common/CustomTextField';
import { DateField } from '@/components/common/DateField';
import { useAuth } from '@/context/AuthContext';
import { saccoActivitiesOf } from '@/utils/saccoActivities';
import { useRouter } from 'expo-router';
import React, { useMemo, useState } from 'react';
import { View } from 'react-native';
import { Card, Pill, Row, Status, useFields, useLoad, useSubmit } from './ui';
import { t as tx } from '@/utils/i18n';

const reg = (v: any) => (v && v.registration ? String(v.registration) : null);

export default function Crew() {
    const router = useRouter();
    const bodas = !!saccoActivitiesOf(useAuth().user)?.includes('BODABODA');
    const { data, error, loading, reload } = useLoad(() => transportApi.crew());
    const [q, setQ] = useState('');
    const [type, setType] = useState('ALL');
    const [editing, setEditing] = useState<Personnel | null>(null);

    const counts = useMemo(() => {
        const c: Record<string, number> = {};
        (data ?? []).forEach((p) => (c[p.personnel_type] = (c[p.personnel_type] ?? 0) + 1));
        return c;
    }, [data]);
    const shown = useMemo(() => {
        const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
        return (data ?? []).filter((p) => (type === 'ALL' || p.personnel_type === type) && words.every((w) => `${personName(p)} ${p.phone ?? ''} ${p.personnel_type}`.toLowerCase().includes(w)));
    }, [data, q, type]);

    const vehiclesOf = (p: Personnel) => {
        const owned = Array.isArray(p.administered_vehicles) ? p.administered_vehicles.map(reg).filter(Boolean) : [];
        return [reg(p.driven_vehicle) ? `drives ${reg(p.driven_vehicle)}` : null, reg(p.conducted_vehicle) ? `conducts ${reg(p.conducted_vehicle)}` : null, owned.length ? `owns ${owned.join(', ')}` : null]
            .filter(Boolean)
            .join(' · ');
    };

    return (
        <View style={{ gap: 12 }}>
            <View className="flex-row flex-wrap items-center" style={{ gap: 8 }}>
                <View style={{ flexGrow: 1, flexBasis: 220 }}>
                    <SearchField value={q} onChangeText={setQ} placeholder={tx('Name, phone or job')} variant="mobile" />
                </View>
                {bodas ? <SheetButton label={tx('Add a rider')} icon="bicycle-outline" onPress={() => router.push('/addStaff?category=BODABODA' as any)} /> : null}
                <SheetButton label={tx('Add a person')} icon="person-add-outline" variant={bodas ? 'secondary' : 'primary'} onPress={() => router.push('/addStaff' as any)} />
            </View>
            {data?.length ? (
                <ChoiceChips
                    options={[{ value: 'ALL', label: tx('All · {count}', { count: data.length }) }, ...PERSONNEL_TYPES.filter((t) => counts[t.value]).map((t) => ({ value: t.value, label: `${t.label} · ${counts[t.value]}` }))]}
                    value={type}
                    onChange={setType}
                />
            ) : null}
            <Status error={error} loading={loading && !data} />
            {data && !data.length ? (
                <EmptyState icon="people-outline" title={tx('No crew yet')} message={tx('Add drivers, conductors, riders and members through Team → Add a person.')} actionLabel={tx('Add a person')} onAction={() => router.push('/addStaff' as any)} />
            ) : null}
            {shown.length ? (
                <Card>
                    <Row head cells={['Name', 'Job', 'Terms', 'Vehicle', 'Status']} flex={[2, 1, 1, 2, 1]} />
                    {shown.map((p) => (
                        <Row
                            key={p.id}
                            flex={[2, 1, 1, 2, 1]}
                            onPress={() => setEditing(p)}
                            cells={[
                                `${personName(p)}${p.phone ? `\n${p.phone}` : ''}`,
                                personnelLabel(p.personnel_type),
                                (p.tenure || '—').toLowerCase(),
                                vehiclesOf(p) || '—',
                                <Pill key="s" label={isTrue(p.is_active) ? tx('Active') : tx('Inactive')} color={isTrue(p.is_active) ? C.strong : C.quiet} />,
                            ]}
                        />
                    ))}
                </Card>
            ) : null}
            {editing ? (
                <CrewSheet
                    key={editing.id}
                    person={editing}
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

function CrewSheet({ person, onClose, onSaved }: { person: Personnel; onClose: () => void; onSaved: () => void }) {
    const { v, set, bind } = useFields({
        personnel_type: person.personnel_type,
        tenure: person.tenure || 'PERMANENT',
        is_active: isTrue(person.is_active),
        basic_salary: String(Number(person.basic_salary || 0)),
        house_allowance: String(Number(person.house_allowance || 0)),
        hire_date: person.hire_date ?? '',
        retire_date: person.retire_date ?? '',
    });
    const s = useSubmit();
    const save = () =>
        void s.run(
            () =>
                transportApi.saveCrew({
                    sacco_personnel: person.id,
                    personnel_type: v.personnel_type,
                    tenure: v.tenure,
                    is_active: v.is_active ? 'true' : 'false',
                    basic_salary: Number(v.basic_salary) || 0,
                    house_allowance: Number(v.house_allowance) || 0,
                    ...(v.hire_date ? { hire_date: v.hire_date.slice(0, 10) } : {}),
                    ...(v.retire_date ? { retire_date: v.retire_date.slice(0, 10) } : {}),
                }),
            onSaved,
        );
    return (
        <AdminFormSheet visible onClose={onClose} title={personName(person)} subtitle={person.phone ?? undefined} icon="person-outline" submitting={s.saving} onSubmit={save} error={s.error} width={600}>
            <FormSection title={tx('Job')}>
                <ChoiceChips options={PERSONNEL_TYPES.map((t) => ({ value: t.value, label: t.label }))} value={v.personnel_type} onChange={(x) => set('personnel_type', x)} />
                <ChoiceChips label={tx('Terms')} options={TENURES.map((t) => ({ value: t, label: t.charAt(0) + t.slice(1).toLowerCase() }))} value={v.tenure} onChange={(x) => set('tenure', x)} />
                <ChoiceChips
                    label={tx('Status')}
                    options={[{ value: 'yes', label: tx('Active') }, { value: 'no', label: tx('Inactive') }]}
                    value={v.is_active ? 'yes' : 'no'}
                    onChange={(x) => set('is_active', x === 'yes')}
                    hint={tx('Inactive crew can\'t be put on a vehicle and can\'t sell tickets.')}
                />
            </FormSection>
            <FormSection title={tx('Pay and dates')} hint={tx('Now: basic {basic_salary}, house {house_allowance}', { basic_salary: ksh(person.basic_salary), house_allowance: ksh(person.house_allowance) })}>
                <FormRow>
                    <CustomTextField label={tx('Basic pay (KSh)')} keyboardType="decimal-pad" {...bind('basic_salary')} />
                    <CustomTextField label={tx('House allowance (KSh)')} keyboardType="decimal-pad" {...bind('house_allowance')} />
                </FormRow>
                <FormRow>
                    <DateField label={tx('Hired')} value={v.hire_date} onChangeText={(x: string) => set('hire_date', x)} />
                    <DateField label={tx('Contract ends')} value={v.retire_date} onChangeText={(x: string) => set('retire_date', x)} />
                </FormRow>
            </FormSection>
        </AdminFormSheet>
    );
}
