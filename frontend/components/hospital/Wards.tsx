// components/hospital/Wards.tsx
//
// Inpatients (POST /hospitals/inpatient, plus /hospitals/staff for ward medication
// and orders):
//   Wards           admitted patients by ward; discharged ones on their own tab
//   AdmissionFile   one admission:
//     Overview      ward, bed, diagnosis; update; discharge
//     BP chart      blood pressure entries (with a simple trend)
//     Notes         nursing cardex entries and the continuation sheet
//     Treatment     treatment sheet (drug, frequency, route, duration, time, DDA)
//     Medication    prescription items for the admission; record each administration
//     Care plans    nursing care plans (assessment → evaluation)
//     Assessments   admission nursing cardex, first comprehensive exam, maternity chart
//     Theatre       operation notes (start / stop)
//     Orders        lab / radiology / physiotherapy for the admission
//     Discharge     discharge summary

import { C } from '@/utils/looks';
import hospitalApi, { errorOf, isOk, rows, type Admission, type OrderKind, type ServiceOrder } from '@/api/hospitalApi';
import { useAlert } from '@/components/common/AlertProvider';
import { SearchField, SheetButton, useListTokens, useTextFilter } from '@/components/common/listScreen';
import { Pressable } from '@/components/common/StablePressable';
import { Banner, Card, dateTime, day, Empty, Hero, HeroAction, KV, Loading, Pill, Row, Screen, Section, Tabs, type IconName } from '@/components/ui/mobileKit';
import { useAuth } from '@/context/AuthContext';
import { Ionicons } from '@expo/vector-icons';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Text, View } from 'react-native';

import { FormSheet, GenderAge, submitWith, useLookups, type Field, type Lookups } from './hospitalShared';
import { NewOrderSheet, OrderDetail, OrderRow } from './Orders';
import { PrescriptionSheet } from './Pharmacy';
import { t as tx } from '@/utils/i18n';

/* ------------------------------------------------------------------ ward list */

export function Wards({ onOpen }: { onOpen: (a: Admission) => void }) {
    const { theme } = useListTokens();
    const [list, setList] = useState<Admission[] | null>(null);
    const [view, setView] = useState<'IN' | 'OUT'>('IN');
    const [ward, setWard] = useState('');
    const [q, setQ] = useState('');

    const load = useCallback(async () => {
        const res: any = await hospitalApi.admissions().catch(() => null);
        setList(rows<Admission>(res));
    }, []);
    useEffect(() => {
        void load();
    }, [load]);

    const shown = (list ?? []).filter((a) => (view === 'IN' ? !a.discharge_date : !!a.discharge_date));
    const wards = useMemo(() => Array.from(new Map(shown.map((a) => [a.destination_department, a.destination_department_title])).entries()), [shown]);
    const inWard = ward ? shown.filter((a) => a.destination_department === ward) : shown;
    const filtered = useTextFilter(inWard, q, (a) => [a.dependant_name, a.inpatient_number, a.bed_number, a.destination_department_title]);

    return (
        <>
            <Tabs<'IN' | 'OUT'>
                value={view}
                onChange={(v) => {
                    setView(v);
                    setWard('');
                }}
                options={[
                    { value: 'IN', label: tx('Admitted'), icon: 'bed-outline', badge: (list ?? []).filter((a) => !a.discharge_date).length || undefined },
                    { value: 'OUT', label: tx('Discharged'), icon: 'exit-outline' },
                ]}
            />
            {wards.length > 1 ? <Tabs<string> value={ward} onChange={setWard} options={[{ value: '', label: tx('All wards') }, ...wards.map(([id, title]) => ({ value: id, label: title }))]} /> : null}
            {!list ? <Loading /> : null}
            {inWard.length ? <SearchField variant="mobile" value={q} onChangeText={setQ} placeholder={tx('Patient, IP no. or bed')} /> : null}
            {inWard.length && q.trim() && !filtered.length ? <Empty icon="search-outline" title={tx('No patients match “{q}”', { q: q.trim() })} /> : null}
            {list && !inWard.length ? <Empty icon="bed-outline" title={view === 'IN' ? tx('No one admitted') : tx('No discharges yet')} text={tx('Admit patients from their patient file.')} /> : null}
            {filtered.map((a) => (
                <Card key={a.id} onPress={() => onOpen(a)}>
                    <View className="flex-row items-center" style={{ gap: 10 }}>
                        <View className="w-11 h-11 rounded-2xl items-center justify-center" style={{ backgroundColor: `${theme.primary}14` }}>
                            <Text style={{ color: theme.primary, fontFamily: theme.font.bold, fontSize: 14 }}>{a.bed_number || '—'}</Text>
                        </View>
                        <View style={{ flex: 1, minWidth: 0 }}>
                            <Text numberOfLines={1} style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14.5 }}>{a.dependant_name}</Text>
                            <Text numberOfLines={1} style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>{tx('{destination_department_title} · since {day}', { destination_department_title: a.destination_department_title, day: day(a.admission_date) })}
                            </Text>
                        </View>
                        <GenderAge gender={a.dependant_gender} age={a.dependant_age} />
                    </View>
                    {a.diagnosis ? <Text style={{ color: theme.text, fontFamily: theme.font.medium, fontSize: 13.5 }}>{a.diagnosis}</Text> : null}
                    <View className="flex-row flex-wrap" style={{ gap: 6 }}>
                        {a.admission_type !== 'OTHER' ? <Pill label={a.admission_type.charAt(0) + a.admission_type.slice(1).toLowerCase()} tone={a.admission_type === 'MATERNITY' ? 'brand' : 'danger'} /> : null}
                        {a.inpatient_number ? <Pill label={`IP ${a.inpatient_number}`} /> : null}
                    </View>
                </Card>
            ))}
        </>
    );
}

/* ------------------------------------------------------------------ one admission */

type Tab = 'OVERVIEW' | 'BP' | 'NOTES' | 'TREATMENT' | 'MEDS' | 'CARE' | 'ASSESS' | 'THEATRE' | 'ORDERS' | 'DISCHARGE';

const yesNo = [
    { value: 'true', label: 'Yes' },
    { value: 'false', label: 'No' },
];

export function AdmissionFile({ admission: initial, onBack }: { admission: Admission; onBack: () => void }) {
    const alert = useAlert();
    const lookups = useLookups(['departments', 'drugs', 'stores']);
    const [a, setA] = useState<Admission>(initial);
    const [tab, setTab] = useState<Tab>('OVERVIEW');
    const [editing, setEditing] = useState<'update' | 'discharge' | null>(null);

    const reload = useCallback(async () => {
        const res: any = await hospitalApi.patientAdmission(a.dependant).catch(() => null);
        if (isOk(res) && res.data.admission) setA(res.data.admission);
    }, [a.dependant]);

    const discharged = !!a.discharge_date;
    return (
        <Screen onBack={onBack} title={a.dependant_name} subtitle={`${a.destination_department_title}${a.bed_number ? ` · bed ${a.bed_number}` : ''}`} maxWidth={860} onRefresh={reload}>
            <Hero eyebrow={discharged ? tx('Discharged {day}', { day: day(a.discharge_date) }) : tx('Admitted {day}', { day: day(a.admission_date) })} title={a.dependant_name} subtitle={a.diagnosis || tx('No diagnosis recorded')} colors={discharged ? [C.quiet, C.quiet] : undefined}>
                <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                    <HeroAction label={tx('Update')} icon="create-outline" onPress={() => setEditing('update')} />
                    {!discharged ? <HeroAction label={tx('Discharge')} icon="exit-outline" onPress={() => setTab('DISCHARGE')} /> : null}
                </View>
            </Hero>
            <Tabs<Tab>
                value={tab}
                onChange={setTab}
                options={[
                    { value: 'OVERVIEW', label: tx('Overview'), icon: 'grid-outline' },
                    { value: 'BP', label: tx('BP chart'), icon: 'heart-outline' },
                    { value: 'NOTES', label: tx('Notes'), icon: 'document-text-outline' },
                    { value: 'TREATMENT', label: tx('Treatment'), icon: 'clipboard-outline' },
                    { value: 'MEDS', label: tx('Medication'), icon: 'medkit-outline' },
                    { value: 'CARE', label: tx('Care plans'), icon: 'heart-half-outline' },
                    { value: 'ASSESS', label: tx('Assessments'), icon: 'reader-outline' },
                    { value: 'THEATRE', label: tx('Theatre'), icon: 'cut-outline' },
                    { value: 'ORDERS', label: tx('Orders'), icon: 'flask-outline' },
                    { value: 'DISCHARGE', label: tx('Discharge'), icon: 'exit-outline' },
                ]}
            />

            {tab === 'OVERVIEW' ? (
                <Card>
                    <KV label={tx('Ward')} value={a.destination_department_title} strong />
                    <KV label={tx('Admitted from')} value={a.origin_department_title} />
                    <KV label={tx('Bed')} value={a.bed_number || '—'} />
                    <KV label={tx('Inpatient no.')} value={a.inpatient_number || '—'} />
                    <KV label={tx('Type')} value={a.admission_type} />
                    <KV label={tx('Admitted')} value={dateTime(a.admission_date)} />
                    {a.discharge_date ? <KV label={tx('Discharged')} value={dateTime(a.discharge_time || a.discharge_date)} /> : null}
                    <View className="flex-row" style={{ gap: 6 }}>
                        <GenderAge gender={a.dependant_gender} age={a.dependant_age} />
                    </View>
                </Card>
            ) : null}
            {tab === 'BP' ? <BpChart admission={a} /> : null}
            {tab === 'NOTES' ? (
                <>
                    <EntryLog admission={a} title={tx('Nursing notes (cardex)')} listAction="GetPatientNursingCadexEntries" createAction="CreatePatientNursingCadexEntry" />
                    <EntryLog admission={a} title={tx('Continuation sheet')} listAction="GetContinuationSheetEntries" createAction="CreateContinuationSheetEntry" />
                </>
            ) : null}
            {tab === 'TREATMENT' ? <TreatmentSheet admission={a} lookups={lookups} /> : null}
            {tab === 'MEDS' ? <Medication admission={a} lookups={lookups} /> : null}
            {tab === 'CARE' ? <CarePlans admission={a} /> : null}
            {tab === 'ASSESS' ? <Assessments admission={a} onChanged={reload} /> : null}
            {tab === 'THEATRE' ? <Theatre admission={a} onChanged={reload} /> : null}
            {tab === 'ORDERS' ? <AdmissionOrders admission={a} lookups={lookups} /> : null}
            {tab === 'DISCHARGE' ? <Discharge admission={a} onChanged={reload} /> : null}

            <FormSheet
                visible={editing === 'update'}
                onClose={() => setEditing(null)}
                title={tx('Update admission')}
                initial={a}
                fields={[
                    { key: 'bed_number', label: tx('Bed'), half: true },
                    { key: 'inpatient_number', label: tx('Inpatient no.'), half: true },
                    { key: 'diagnosis', label: tx('Diagnosis'), type: 'multiline' },
                ]}
                onSubmit={(v) =>
                    submitWith(hospitalApi.updateAdmission(a.id, v), 'Not saved.', (res) => {
                        setEditing(null);
                        if (res.data.admission) setA(res.data.admission);
                        alert(tx('Saved'), tx('Admission updated.'), undefined, 'success');
                    })
                }
            />
        </Screen>
    );
}

/* ------------------------------------------------------------------ BP chart */

function BpChart({ admission }: { admission: Admission }) {
    const t = useListTokens();
    const [list, setList] = useState<any[] | null>(null);
    const [adding, setAdding] = useState(false);
    const load = useCallback(async () => {
        const res: any = await hospitalApi.ward('GetAdmissionBloodPressureEntries', { admission: admission.id }).catch(() => null);
        setList(rows(res));
    }, [admission.id]);
    useEffect(() => {
        void load();
    }, [load]);
    const recent = (list ?? []).slice(0, 12).reverse();
    const max = Math.max(160, ...recent.map((x) => Number(x.systolic_pressure) || 0));
    return (
        <Section title={tx('Blood pressure')} action={{ label: tx('Record'), icon: 'add', onPress: () => setAdding(true) }}>
            {!list ? <Loading /> : null}
            {list && !list.length ? <Empty icon="heart-outline" title={tx('No readings yet')} /> : null}
            {recent.length ? (
                <Card>
                    <View className="flex-row items-end" style={{ gap: 6, height: 120 }}>
                        {recent.map((x) => {
                            const s = Number(x.systolic_pressure) || 0;
                            const d = Number(x.diastolic_pressure) || 0;
                            const high = s >= 140 || d >= 90;
                            return (
                                <View key={x.id} style={{ flex: 1, alignItems: 'center', justifyContent: 'flex-end', height: '100%' }}>
                                    <View style={{ width: '70%', height: `${(s / max) * 100}%`, borderRadius: 6, backgroundColor: high ? C.a(C.danger, 0.33) : `${t.theme.primary}40`, justifyContent: 'flex-end' }}>
                                        <View style={{ height: `${s ? (d / s) * 100 : 0}%`, borderRadius: 6, backgroundColor: high ? C.dangerFill : t.theme.primary }} />
                                    </View>
                                </View>
                            );
                        })}
                    </View>
                    <Text style={{ color: t.theme.textDark, fontFamily: t.theme.font.medium, fontSize: 12.5 }}>{tx('Last {count} readings · light bar systolic, dark bar diastolic', { count: recent.length })}</Text>
                </Card>
            ) : null}
            {list?.length ? (
                <Card padded={false}>
                    {list.map((x, i) => {
                        const high = Number(x.systolic_pressure) >= 140 || Number(x.diastolic_pressure) >= 90;
                        return <Row key={x.id} first={i === 0} icon="heart-outline" color={high ? C.danger : t.theme.primary} title={tx("{systolic_pressure}/{diastolic_pressure} mmHg", { systolic_pressure: x.systolic_pressure, diastolic_pressure: x.diastolic_pressure })} subtitle={dateTime(x.created)} right={high ? <Pill label={tx('High')} tone="danger" /> : undefined} />;
                    })}
                </Card>
            ) : null}
            <FormSheet
                visible={adding}
                onClose={() => setAdding(false)}
                title={tx('Blood pressure')}
                fields={[
                    { key: 'systolic_pressure', label: tx('Systolic'), type: 'number', required: true, half: true },
                    { key: 'diastolic_pressure', label: tx('Diastolic'), type: 'number', required: true, half: true },
                ]}
                onSubmit={(v) => submitWith(hospitalApi.ward('CreateBloodPressureChartEntry', { ...v, admission: admission.id }), 'Not saved.', () => { setAdding(false); void load(); })}
            />
        </Section>
    );
}

/* ------------------------------------------------------------------ notes */

function EntryLog({ admission, title, listAction, createAction }: { admission: Admission; title: string; listAction: string; createAction: string }) {
    const { theme } = useListTokens();
    const [list, setList] = useState<any[] | null>(null);
    const [adding, setAdding] = useState(false);
    const load = useCallback(async () => {
        const res: any = await hospitalApi.ward(listAction, { admission: admission.id }).catch(() => null);
        setList(rows(res));
    }, [admission.id, listAction]);
    useEffect(() => {
        void load();
    }, [load]);
    return (
        <Section title={title} action={{ label: tx('Add entry'), icon: 'add', onPress: () => setAdding(true) }}>
            {!list ? <Loading /> : null}
            {list && !list.length ? <Empty icon="document-text-outline" title={tx('No entries yet')} /> : null}
            {list?.map((e) => (
                <Card key={e.id}>
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.semibold, fontSize: 13 }}>{dateTime(e.created)}</Text>
                    <Text style={{ color: theme.text, fontFamily: theme.font.medium, fontSize: 14.5, lineHeight: 20 }}>{e.entry}</Text>
                </Card>
            ))}
            <FormSheet visible={adding} onClose={() => setAdding(false)} title={title} fields={[{ key: 'entry', label: tx('Entry'), type: 'multiline', required: true }]} onSubmit={(v) => submitWith(hospitalApi.ward(createAction, { ...v, admission: admission.id }), 'Not saved.', () => { setAdding(false); void load(); })} />
        </Section>
    );
}

/* ------------------------------------------------------------------ treatment sheet */

function TreatmentSheet({ admission, lookups }: { admission: Admission; lookups: Lookups }) {
    const [list, setList] = useState<any[] | null>(null);
    const [adding, setAdding] = useState(false);
    const load = useCallback(async () => {
        const res: any = await hospitalApi.ward('GetTreatmentSheetEntries', { admission: admission.id }).catch(() => null);
        setList(rows(res));
    }, [admission.id]);
    useEffect(() => {
        void load();
    }, [load]);
    const titleOf = (opts: { id: string; title: string }[], id: string) => opts.find((o) => o.id === String(id))?.title ?? '';
    return (
        <Section title={tx('Treatment sheet')} action={{ label: tx('Add'), icon: 'add', onPress: () => setAdding(true) }}>
            {!list ? <Loading /> : null}
            {list && !list.length ? <Empty icon="clipboard-outline" title={tx('No treatment entries yet')} /> : null}
            {list?.length ? (
                <Card padded={false}>
                    {list.map((e, i) => (
                        <Row
                            key={e.id}
                            first={i === 0}
                            icon="medical-outline"
                            color={C.quiet}
                            title={titleOf(lookups.preparations, e.preparation) || tx('Drug')}
                            subtitle={[titleOf(lookups.frequencies, e.frequency), titleOf(lookups.routes, e.route), e.duration ? `${e.duration}` : null, e.entry_time, dateTime(e.created)].filter(Boolean).join(' · ')}
                            right={String(e.is_dda) === 'true' ? <Pill label="DDA" tone="danger" /> : undefined}
                        />
                    ))}
                </Card>
            ) : null}
            <FormSheet
                visible={adding}
                onClose={() => setAdding(false)}
                title={tx('Treatment sheet entry')}
                fields={[
                    { key: 'preparation', label: tx('Drug'), type: 'pick', required: true, options: lookups.preparations.slice(0, 40) },
                    { key: 'frequency', label: tx('Frequency'), type: 'pick', required: true, options: lookups.frequencies },
                    { key: 'route', label: tx('Route'), type: 'pick', required: true, options: lookups.routes },
                    { key: 'duration', label: tx('Duration'), required: true, placeholder: tx('e.g. 5 days') },
                    { key: 'entry_time', label: tx('Time'), type: 'choice', required: true, options: ['Morning', 'Afternoon', 'Evening', 'Night'].map((v) => ({ value: v, label: v })) },
                    { key: 'is_dda', label: tx('Dangerous drug (DDA)'), type: 'bool' },
                ]}
                onSubmit={(v) => submitWith(hospitalApi.ward('CreateTreatmentSheetEntry', { ...v, is_dda: v.is_dda ? 'true' : 'false', admission: admission.id }), 'Not saved.', () => { setAdding(false); void load(); })}
            />
        </Section>
    );
}

/* ------------------------------------------------------------------ medication rounds */

function Medication({ admission, lookups }: { admission: Admission; lookups: Lookups }) {
    const { theme } = useListTokens();
    const alert = useAlert();
    const [items, setItems] = useState<any[] | null>(null);
    const [prescribing, setPrescribing] = useState(false);
    const load = useCallback(async () => {
        const res: any = await hospitalApi.admissionMedication(admission.id).catch(() => null);
        setItems(rows(res));
    }, [admission.id]);
    useEffect(() => {
        void load();
    }, [load]);
    const give = async (adm: any, given: boolean) => {
        const res: any = await hospitalApi.recordAdministration(adm.id, given);
        if (isOk(res)) void load();
        else alert(tx('Not saved'), errorOf(res, 'Try again.'));
    };
    return (
        <Section title={tx('Medication')} action={{ label: tx('Prescribe'), icon: 'add', onPress: () => setPrescribing(true) }}>
            {!items ? <Loading /> : null}
            {items && !items.length ? <Empty icon="medkit-outline" title={tx('No ward medication')} text={tx('Prescriptions for this admission show here with each dose to give.')} /> : null}
            {items?.map((it) => {
                const doses: any[] = Array.isArray(it.administrations) ? it.administrations : [];
                const done = doses.filter((d) => String(d.is_administered) === 'true' || d.is_administered === true).length;
                return (
                    <Card key={it.id}>
                        <View className="flex-row items-center" style={{ gap: 10 }}>
                            <Ionicons name="medkit-outline" size={18} color={C.quiet} />
                            <Text style={{ flex: 1, color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{it.title || it.product_title}</Text>
                            <Pill label={tx("{done}/{length} given", { done, length: doses.length })} tone={doses.length && done === doses.length ? 'success' : 'warning'} />
                        </View>
                        <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>{[it.dose, it.frequency_title, it.route_title, it.days ? `${it.days} days` : null].filter(Boolean).join(' · ')}</Text>
                        <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                            {doses.slice(0, 24).map((d, i) => {
                                const given = String(d.is_administered) === 'true' || d.is_administered === true;
                                return (
                                    <Pressable key={d.id ?? i} onPress={() => give(d, !given)} className="rounded-xl px-2.5 py-1.5" style={{ backgroundColor: given ? C.a(C.strong, 0.09) : C.a(C.quiet, 0.08), minWidth: 70 }}>
                                        <Text style={{ color: given ? C.strong : C.quiet, fontFamily: theme.font.bold, fontSize: 12.5 }}>{given ? tx('✓ Given') : tx('Due')}</Text>
                                        <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12.5 }}>{d.scheduled_time ? dateTime(d.scheduled_time) : d.due_time ? dateTime(d.due_time) : tx('Dose {value}', { value: i + 1 })}</Text>
                                    </Pressable>
                                );
                            })}
                        </View>
                    </Card>
                );
            })}
            <PrescriptionSheet visible={prescribing} onClose={() => { setPrescribing(false); void load(); }} dependant={admission.dependant} patientName={admission.dependant_name} admission={admission.id} lookups={lookups} onChanged={() => undefined} />
        </Section>
    );
}

/* ------------------------------------------------------------------ care plans */

const CARE_FIELDS: Field[] = [
    { key: 'assessment', label: 'Assessment', type: 'multiline', required: true },
    { key: 'nursing_diagnosis', label: 'Nursing diagnosis', type: 'multiline', required: true },
    { key: 'goals_and_expected_outcome', label: 'Goals / expected outcome', type: 'multiline', required: true },
    { key: 'nursing_intervention', label: 'Intervention', type: 'multiline', required: true },
    { key: 'rationale', label: 'Rationale', type: 'multiline', required: true },
    { key: 'evaluation', label: 'Evaluation', type: 'multiline', required: true },
];

function CarePlans({ admission }: { admission: Admission }) {
    const { theme } = useListTokens();
    const [list, setList] = useState<any[] | null>(null);
    const [editing, setEditing] = useState<any | 'new' | null>(null);
    const load = useCallback(async () => {
        const res: any = await hospitalApi.ward('GetAdmissionNursingCarePlans', { admission: admission.id }).catch(() => null);
        setList(rows(res));
    }, [admission.id]);
    useEffect(() => {
        void load();
    }, [load]);
    return (
        <Section title={tx('Nursing care plans')} action={{ label: tx('New plan'), icon: 'add', onPress: () => setEditing('new') }}>
            {!list ? <Loading /> : null}
            {list && !list.length ? <Empty icon="heart-half-outline" title={tx('No care plans yet')} /> : null}
            {list?.map((p) => (
                <Card key={p.id} onPress={() => setEditing(p)}>
                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{p.nursing_diagnosis}</Text>
                    <KV label={tx('Goal')} value={p.goals_and_expected_outcome} />
                    <KV label={tx('Intervention')} value={p.nursing_intervention} />
                    <KV label={tx('Evaluation')} value={p.evaluation} />
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>{dateTime(p.created)}</Text>
                </Card>
            ))}
            <FormSheet
                visible={!!editing}
                onClose={() => setEditing(null)}
                title={editing === 'new' ? tx('New care plan') : tx('Care plan')}
                initial={editing === 'new' ? null : editing}
                fields={CARE_FIELDS}
                onSubmit={(v) =>
                    submitWith(
                        editing === 'new' ? hospitalApi.ward('CreateNursingCarePlan', { ...v, admission: admission.id }) : hospitalApi.ward('UpdateNursingCarePlan', { ...v, nursing_care_plan: editing.id }),
                        'Not saved.',
                        () => {
                            setEditing(null);
                            void load();
                        },
                    )
                }
            />
        </Section>
    );
}

/* ------------------------------------------------------------------ single-record forms */

function RecordCard({ title, icon, record, fields, onOpen }: { title: string; icon: IconName; record: any; fields: Field[]; onOpen: () => void }) {
    const { theme } = useListTokens();
    const shown = fields.filter((f) => !('section' in f) && record?.[(f as any).key]).slice(0, 4) as any[];
    return (
        <Card onPress={onOpen}>
            <View className="flex-row items-center" style={{ gap: 10 }}>
                <Ionicons name={icon} size={18} color={theme.primary} />
                <Text style={{ flex: 1, color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{title}</Text>
                <Pill label={record ? tx('Recorded') : tx('Not done')} tone={record ? 'success' : 'neutral'} />
            </View>
            {shown.map((f) => (
                <KV key={f.key} label={f.label} value={String(record[f.key])} />
            ))}
            <Text style={{ color: theme.primary, fontFamily: theme.font.bold, fontSize: 13.5 }}>{record ? tx('View / edit') : tx('Fill in')}</Text>
        </Card>
    );
}

const NURSING_CADEX_FIELDS: Field[] = [
    { key: 'diagnosis', label: 'Diagnosis', type: 'multiline', required: true },
    { key: 'current_disease_history', label: 'History of present illness', type: 'multiline', required: true },
    { key: 'past_medical_surgical_history', label: 'Past medical / surgical history', type: 'multiline', required: true },
    { key: 'socio_economic_history', label: 'Socio-economic history', type: 'multiline', required: true },
    { key: 'past_obstetric_history', label: 'Past obstetric history', type: 'multiline', required: true },
    { key: 'development_history', label: 'Developmental history', type: 'multiline', required: true },
    { key: 'physical_examination', label: 'Physical examination', type: 'multiline', required: true },
];

const FIRST_EXAM_FIELDS: Field[] = [
    { section: 'Vitals' },
    { key: 'temparature', label: 'Temperature', type: 'number', required: true, half: true },
    { key: 'pulse', label: 'Pulse', type: 'number', required: true, half: true },
    { key: 'respiration', label: 'Respiration', type: 'number', required: true, half: true },
    { key: 'systolic_pressure', label: 'Systolic', type: 'number', required: true, half: true },
    { key: 'diastolic_pressure', label: 'Diastolic', type: 'number', required: true },
    { section: 'Head to toe' },
    { key: 'head', label: 'Head', type: 'multiline', required: true },
    { key: 'neck', label: 'Neck', type: 'multiline', required: true },
    { key: 'chest', label: 'Chest', type: 'multiline', required: true },
    { key: 'upper_extremities', label: 'Upper extremities', type: 'multiline', required: true },
    { key: 'abdomen', label: 'Abdomen', type: 'multiline', required: true },
    { key: 'inspection', label: 'Inspection', type: 'multiline', required: true },
    { key: 'palpation', label: 'Palpation', type: 'multiline', required: true },
    { key: 'ausculation', label: 'Auscultation', type: 'multiline', required: true },
    { key: 'lower_extremities', label: 'Lower extremities', type: 'multiline', required: true },
];

const MATERNITY_FIELDS: Field[] = [
    { section: 'Obstetric history' },
    { key: 'gravida', label: 'Gravida', type: 'choice', required: true, options: ['Primigravida', 'Multigravida', 'Nulligravida'].map((v) => ({ value: v, label: v })) },
    { key: 'parity', label: 'Parity', type: 'number', required: true, half: true },
    { key: 'alive', label: 'Alive', type: 'number', required: true, half: true },
    { key: 'dead', label: 'Dead', type: 'number', required: true, half: true },
    { key: 'stillbirths', label: 'Stillbirths', type: 'number', required: true, half: true },
    { key: 'caesarean', label: 'Caesarean', type: 'number', required: true, half: true },
    { key: 'vacuum', label: 'Vacuum', type: 'number', required: true, half: true },
    { key: 'hospital_deliveries', label: 'Hospital deliveries', type: 'number', required: true, half: true },
    { key: 'abortions', label: 'Abortions', type: 'number', required: true, half: true },
    { key: 'tetanus_vaccine_given', label: 'Tetanus vaccine', type: 'choice', required: true, options: ['No', 'Once', 'Twice'].map((v) => ({ value: v, label: v })) },
    { section: 'This pregnancy' },
    { key: 'last_menstrual_period', label: 'LMP', type: 'date', required: true, half: true },
    { key: 'estimated_delivery_date', label: 'EDD', type: 'date', required: true, half: true },
    { key: 'gestation_in_weeks', label: 'Gestation (weeks)', type: 'number', required: true },
    { section: 'Abdominal examination' },
    { key: 'fundal_height', label: 'Fundal height', required: true, half: true },
    { key: 'fetal_heart_rate', label: 'Fetal heart rate', required: true, half: true },
    { key: 'abdominal_engagement', label: 'Engagement', required: true, half: true },
    { key: 'presentation', label: 'Presentation', required: true, half: true },
    { key: 'abdominal_position', label: 'Position', required: true, half: true },
    { key: 'abdominal_contraction', label: 'Contractions', required: true, half: true },
    { section: 'Vaginal examination' },
    { key: 'vaginal_examination_reason', label: 'Reason', required: true },
    { key: 'cervical_condition', label: 'Cervix', required: true, half: true },
    { key: 'vaginal_membranes', label: 'Membranes', required: true, half: true },
    { key: 'vaginal_draining', label: 'Draining', required: true, half: true },
    { key: 'vaginal_level', label: 'Level', required: true, half: true },
    { key: 'presenting_part', label: 'Presenting part', required: true, half: true },
    { key: 'pelvis', label: 'Pelvis', required: true, half: true },
    { key: 'msu', label: 'MSU', required: true },
    { section: 'Risk factors' },
    { key: 'dead_before_arrival', label: 'Fetal death before arrival', type: 'choice', required: true, options: yesNo },
    { key: 'height_below_150_cm', label: 'Height below 150 cm', type: 'choice', required: true, options: yesNo },
    { key: 'periods_regular', label: 'Regular periods', type: 'choice', required: true, options: yesNo },
    { key: 'is_attending_anc', label: 'Attending ANC', type: 'choice', required: true, options: yesNo },
    { key: 'is_anaemic', label: 'Anaemic', type: 'choice', required: true, options: yesNo },
    { key: 'has_oedema', label: 'Oedema', type: 'choice', required: true, options: yesNo },
    { key: 'enema_given', label: 'Enema given', type: 'choice', required: true, options: yesNo },
    { key: 'prolonged_labour', label: 'Prolonged labour', type: 'choice', required: true, options: yesNo },
    { key: 'ante_partum_haemorrhage', label: 'Ante-partum haemorrhage', type: 'choice', required: true, options: yesNo },
    { key: 'post_partum_haemorrhage', label: 'Post-partum haemorrhage', type: 'choice', required: true, options: yesNo },
    { section: 'Summary' },
    { key: 'general_condition', label: 'General condition', type: 'multiline', required: true },
    { key: 'recommendations', label: 'Recommendations', type: 'multiline', required: true },
];

function Assessments({ admission, onChanged }: { admission: Admission; onChanged: () => void }) {
    const [cadex, setCadex] = useState<any>(admission.admission_nursing_cadex || null);
    const [exam, setExam] = useState<any>(admission.comprehension_first_cadex || null);
    const [open, setOpen] = useState<'cadex' | 'exam' | 'maternity' | null>(null);
    const [maternityDone, setMaternityDone] = useState(false);

    useEffect(() => {
        hospitalApi.ward('GetAdmissionNursingCadexEntry', { admission: admission.id }).then((r: any) => isOk(r) && r.data.admission_nursing_cadex && setCadex(r.data.admission_nursing_cadex)).catch(() => null);
        hospitalApi.ward('GetComprehensionFirstCadexEntry', { admission: admission.id }).then((r: any) => isOk(r) && r.data.comprehension_first_cadex && setExam(r.data.comprehension_first_cadex)).catch(() => null);
    }, [admission.id]);

    return (
        <>
            <RecordCard title={tx('Admission nursing cardex')} icon="reader-outline" record={cadex} fields={NURSING_CADEX_FIELDS} onOpen={() => setOpen('cadex')} />
            <RecordCard title={tx('First comprehensive examination')} icon="body-outline" record={exam} fields={FIRST_EXAM_FIELDS} onOpen={() => setOpen('exam')} />
            {admission.admission_type === 'MATERNITY' ? (
                <Card onPress={() => setOpen('maternity')}>
                    <KV label={tx('Maternity admission chart')} value={maternityDone ? 'Recorded' : 'Fill in'} strong />
                </Card>
            ) : null}
            <FormSheet
                visible={open === 'cadex'}
                onClose={() => setOpen(null)}
                title={tx('Admission nursing cardex')}
                initial={cadex}
                fields={NURSING_CADEX_FIELDS}
                onSubmit={(v) =>
                    submitWith(cadex ? hospitalApi.ward('UpdateAdmissionNursingCadex', { ...v, admission_nursing_cadex: cadex.id }) : hospitalApi.ward('CreateAdmissionNursingCadex', { ...v, admission: admission.id }), 'Not saved.', (res) => {
                        setCadex(res.data.admission_nursing_cadex ?? v);
                        setOpen(null);
                        onChanged();
                    })
                }
            />
            <FormSheet
                visible={open === 'exam'}
                onClose={() => setOpen(null)}
                title={tx('First comprehensive examination')}
                initial={exam}
                fields={FIRST_EXAM_FIELDS}
                onSubmit={(v) =>
                    submitWith(exam ? hospitalApi.ward('UpdateComprehensionFirstCadex', { ...v, comprehension_first_cadex: exam.id }) : hospitalApi.ward('CreateComprehensionFirstCadex', { ...v, admission: admission.id }), 'Not saved.', (res) => {
                        setExam(res.data.comprehension_first_cadex ?? v);
                        setOpen(null);
                        onChanged();
                    })
                }
            />
            <FormSheet
                visible={open === 'maternity'}
                onClose={() => setOpen(null)}
                title={tx('Maternity admission chart')}
                fields={MATERNITY_FIELDS}
                onSubmit={(v) =>
                    submitWith(hospitalApi.ward('CreateMaternityAdmissionChart', { ...v, admission: admission.id }), 'Not saved.', () => {
                        setMaternityDone(true);
                        setOpen(null);
                    })
                }
            />
        </>
    );
}

/* ------------------------------------------------------------------ theatre */

const THEATRE_FIELDS: Field[] = [
    { key: 'surgeon', label: 'Surgeon', required: true, half: true },
    { key: 'surgeon_assistant', label: 'Assistant', required: true, half: true },
    { key: 'scrub_nurse', label: 'Scrub nurse', required: true, half: true },
    { key: 'anaesthetist', label: 'Anaesthetist', required: true, half: true },
    { key: 'surgery_type', label: 'Type', type: 'choice', required: true, options: [{ value: 'Elective', label: 'Elective' }, { value: 'Emergency', label: 'Emergency' }] },
    { key: 'surgery_size', label: 'Size', type: 'choice', required: true, options: [{ value: 'Minor', label: 'Minor' }, { value: 'Major', label: 'Major' }] },
    { key: 'intra_operation_diagnosis', label: 'Intra-operative diagnosis', type: 'multiline', required: true },
    { key: 'procedure', label: 'Procedure', type: 'multiline', required: true },
    { key: 'start_date', label: 'Start date', type: 'date', required: true, half: true },
    { key: 'start_time', label: 'Start time', type: 'time', required: true, half: true },
];

function Theatre({ admission, onChanged }: { admission: Admission; onChanged: () => void }) {
    const notes: any[] = Array.isArray(admission.theatre_operation_notes) ? admission.theatre_operation_notes : admission.theatre_operation_notes ? [admission.theatre_operation_notes] : [];
    const [adding, setAdding] = useState(false);
    const [stopping, setStopping] = useState<any | null>(null);
    const { theme } = useListTokens();
    const today = new Date().toISOString().slice(0, 10);
    const now = new Date().toTimeString().slice(0, 5);
    return (
        <Section title={tx('Theatre')} action={{ label: tx('New operation'), icon: 'add', onPress: () => setAdding(true) }}>
            {!notes.length ? <Empty icon="cut-outline" title={tx('No operations recorded')} /> : null}
            {notes.map((n) => (
                <Card key={n.id}>
                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{n.procedure}</Text>
                    <KV label={tx('Surgeon')} value={n.surgeon} />
                    <KV label={tx('Type')} value={`${n.surgery_type ?? ''} · ${n.surgery_size ?? ''}`} />
                    <KV label={tx('Started')} value={`${n.start_date ?? ''} ${n.start_time ?? ''}`} />
                    <KV label={tx('Ended')} value={n.stop_date ? `${n.stop_date} ${n.stop_time ?? ''}` : 'In progress'} />
                    {!n.stop_date ? <SheetButton label={tx('Record end of operation')} variant="secondary" onPress={() => setStopping(n)} /> : null}
                </Card>
            ))}
            <FormSheet visible={adding} onClose={() => setAdding(false)} title={tx('Operation notes')} initial={{ start_date: today, start_time: now }} fields={THEATRE_FIELDS} onSubmit={(v) => submitWith(hospitalApi.ward('CreateTheatreOperationNotes', { ...v, admission: admission.id }), 'Not saved.', () => { setAdding(false); onChanged(); })} />
            <FormSheet
                visible={!!stopping}
                onClose={() => setStopping(null)}
                title={tx('End of operation')}
                initial={{ stop_date: today, stop_time: now }}
                fields={[
                    { key: 'stop_date', label: tx('End date'), type: 'date', required: true, half: true },
                    { key: 'stop_time', label: tx('End time'), type: 'time', required: true, half: true },
                ]}
                onSubmit={(v) => submitWith(hospitalApi.ward('UpdateTheatreOperationNotes', { ...v, theatre_operation_notes: stopping?.id }), 'Not saved.', () => { setStopping(null); onChanged(); })}
            />
        </Section>
    );
}

/* ------------------------------------------------------------------ orders */

function AdmissionOrders({ admission, lookups }: { admission: Admission; lookups: Lookups }) {
    const [list, setList] = useState<{ kind: OrderKind; order: ServiceOrder }[] | null>(null);
    const [creating, setCreating] = useState(false);
    const [open, setOpen] = useState<{ kind: OrderKind; order: ServiceOrder } | null>(null);
    const load = useCallback(async () => {
        const all = await Promise.all((['LABORATORY', 'RADIOLOGY', 'PHYSIOTHERAPY'] as OrderKind[]).map(async (k) => rows<ServiceOrder>(await hospitalApi.orders(k).forAdmission(admission.id).catch(() => null)).map((order) => ({ kind: k, order }))));
        setList(all.flat());
    }, [admission.id]);
    useEffect(() => {
        void load();
    }, [load]);
    return (
        <Section title={tx('Orders')} action={{ label: tx('New order'), icon: 'add', onPress: () => setCreating(true) }}>
            {!list ? <Loading /> : null}
            {list && !list.length ? <Empty icon="flask-outline" title={tx('No orders for this admission')} /> : null}
            {list?.length ? (
                <Card padded={false}>
                    {list.map((o, i) => (
                        <OrderRow key={o.order.id} order={o.order} kind={o.kind} first={i === 0} showPatient={false} onPress={() => setOpen(o)} />
                    ))}
                </Card>
            ) : null}
            <NewOrderSheet visible={creating} onClose={() => setCreating(false)} dependant={admission.dependant} patientName={admission.dependant_name} admission={admission.id} lookups={lookups} onCreated={(kind, order) => { setCreating(false); setOpen({ kind, order }); void load(); }} />
            <OrderDetail kind={open?.kind ?? 'LABORATORY'} order={open?.order ?? null} onClose={() => setOpen(null)} onChanged={(o) => { setOpen((c) => (c ? { ...c, order: o } : c)); void load(); }} />
        </Section>
    );
}

/* ------------------------------------------------------------------ discharge */

const DISCHARGE_FIELDS: Field[] = [
    { key: 'admission_diagnosis', label: 'Diagnosis on admission', type: 'multiline', required: true },
    { key: 'final_diagnosis', label: 'Final diagnosis', type: 'multiline', required: true },
    { key: 'other_illnesses', label: 'Other illnesses', type: 'multiline' },
    { key: 'clinical_summary', label: 'Clinical summary', type: 'multiline', required: true },
    { key: 'investigations', label: 'Investigations', type: 'multiline', required: true },
    { key: 'operations', label: 'Operations', type: 'multiline' },
    { key: 'treatment', label: 'Treatment', type: 'multiline', required: true },
    { key: 'recommendations', label: 'Recommendations / follow-up', type: 'multiline', required: true },
];

function Discharge({ admission, onChanged }: { admission: Admission; onChanged: () => void }) {
    const alert = useAlert();
    const { theme } = useListTokens();
    const [summary, setSummary] = useState<any>(admission.discharge_summary || null);
    const [open, setOpen] = useState(false);
    useEffect(() => {
        hospitalApi.ward('GetAdmissionDischargeSummary', { admission: admission.id }).then((r: any) => isOk(r) && r.data.discharge_summary && setSummary(r.data.discharge_summary)).catch(() => null);
    }, [admission.id]);
    const discharge = async () => {
        const now = new Date().toISOString();
        const res: any = await hospitalApi.updateAdmission(admission.id, { discharge_date: now, discharge_time: now });
        if (isOk(res)) {
            alert(tx('Discharged'), tx('{dependant_name} was discharged.', { dependant_name: admission.dependant_name }), undefined, 'success');
            onChanged();
        } else alert(tx('Not discharged'), errorOf(res, 'Try again.'));
    };
    return (
        <>
            <RecordCard title={tx('Discharge summary')} icon="document-text-outline" record={summary} fields={DISCHARGE_FIELDS} onOpen={() => setOpen(true)} />
            {!admission.discharge_date ? (
                summary ? (
                    <SheetButton label={tx('Discharge now')} icon="exit-outline" onPress={discharge} />
                ) : (
                    <Banner text={tx('Write the discharge summary first, then discharge.')} tone="info" />
                )
            ) : (
                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5 }}>{tx('Discharged {dateTime}.', { dateTime: dateTime(admission.discharge_time || admission.discharge_date) })}</Text>
            )}
            <FormSheet
                visible={open}
                onClose={() => setOpen(false)}
                title={tx('Discharge summary')}
                initial={summary ?? { admission_diagnosis: admission.diagnosis }}
                fields={DISCHARGE_FIELDS}
                onSubmit={(v) =>
                    submitWith(summary ? hospitalApi.ward('UpdateDischargeSummary', { ...v, discharge_summary: summary.id }) : hospitalApi.ward('CreateDischargeSummary', { ...v, admission: admission.id }), 'Not saved.', (res) => {
                        setSummary(res.data.discharge_summary ?? v);
                        setOpen(false);
                    })
                }
            />
        </>
    );
}

export function useCurrentUserId() {
    const { user } = useAuth() as any;
    return user?.id as string | undefined;
}
