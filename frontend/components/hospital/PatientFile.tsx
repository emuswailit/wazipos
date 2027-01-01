// components/hospital/PatientFile.tsx
//
// One patient's file (outpatient): who they are, today's visit, and tabs for
//   Vitals          history + record (needs today's departmental visit)
//   Consultations   history + new consultation (history, allergies, diagnosis)
//   Orders          lab / radiology / physiotherapy: new order, open to add tests / report
//   Prescriptions   write one, see past ones
//   Admission       the open admission (open in Wards) or admit the patient

import { C } from '@/utils/looks';
import hospitalApi, { errorOf, isOk, ORDER_META, rows, type Admission, type Consultation, type DepartmentalVisit, type OrderKind, type Patient, type Prescription, type ServiceOrder, type Vitals } from '@/api/hospitalApi';
import { useAlert } from '@/components/common/AlertProvider';
import { ChoiceChips, SheetButton, useListTokens } from '@/components/common/listScreen';
import { Banner, Card, dateTime, day, Empty, Hero, HeroAction, KV, Loading, Pill, Screen, Section, Sheet, Tabs, type IconName } from '@/components/ui/mobileKit';
import React, { useCallback, useEffect, useState } from 'react';
import { Text, View } from 'react-native';

import { ageText, FormSheet, patientName, submitWith, useLookups, type Field } from './hospitalShared';
import { NewOrderSheet, OrderDetail, OrderRow } from './Orders';
import { PrescriptionCard, PrescriptionSheet } from './Pharmacy';
import { t as tx } from '@/utils/i18n';

type Tab = 'VITALS' | 'CONSULT' | 'ORDERS' | 'RX' | 'ADMISSION';

export const CONSULTATION_FIELDS: Field[] = [
    { section: 'Presenting complaint' },
    { key: 'current_complaint', label: 'Complaint', type: 'multiline', required: true },
    { key: 'complaint_duration_length', label: 'For how long', type: 'number', required: true, half: true },
    { key: 'complaint_duration_unit', label: 'Unit', type: 'choice', required: true, options: ['DAYS', 'WEEKS', 'MONTHS', 'YEARS'].map((v) => ({ value: v, label: v.charAt(0) + v.slice(1).toLowerCase() })) },
    { key: 'location', label: 'Site / location', required: true, half: true },
    { key: 'onset', label: 'Onset', required: true, half: true },
    { key: 'course', label: 'Course', required: true },
    { key: 'aggravating_factors', label: 'Aggravating / relieving factors', type: 'multiline', required: true },
    { section: 'Treatment' },
    { key: 'previous_treatment', label: 'Previous treatment', type: 'multiline' },
    { key: 'current_treatment', label: 'Current treatment / medication', type: 'multiline' },
    { section: 'Allergies' },
    { key: 'medication_allergies', label: 'Medication', half: true },
    { key: 'food_allergies', label: 'Food', half: true },
    { key: 'environmental_allergies', label: 'Environmental' },
    { section: 'Social history' },
    { key: 'uses_tobacco', label: 'Tobacco', type: 'choice', required: true, options: [{ value: 'NO', label: 'No' }, { value: 'YES', label: 'Yes' }, { value: 'QUIT', label: 'Quit' }] },
    { key: 'cigarettes_per_day', label: 'Cigarettes a day', type: 'number', half: true },
    { key: 'years_of_smoking', label: 'Years of smoking', type: 'number', half: true },
    { key: 'uses_alcohol', label: 'Alcohol', type: 'choice', required: true, options: [{ value: 'NO', label: 'No' }, { value: 'YES', label: 'Yes' }, { value: 'QUIT', label: 'Quit' }] },
    { key: 'is_married', label: 'Marital status', type: 'choice', required: true, options: ['SINGLE', 'MARRIED', 'DIVORCED', 'UNDERAGE'].map((v) => ({ value: v, label: v.charAt(0) + v.slice(1).toLowerCase() })) },
    { key: 'current_occupation', label: 'Occupation', required: true },
    { section: 'Assessment' },
    { key: 'current_diagnosis', label: 'Diagnosis', type: 'multiline', required: true },
];

const VITALS_FIELDS: Field[] = [
    { key: 'temparature', label: 'Temperature (°C)', type: 'number', required: true, half: true },
    { key: 'pulse', label: 'Pulse (bpm)', type: 'number', half: true },
    { key: 'systolic', label: 'BP systolic', type: 'number', half: true },
    { key: 'diastolic', label: 'BP diastolic', type: 'number', half: true },
    { key: 'respiration', label: 'Respiration (/min)', type: 'number', half: true },
    { key: 'oxygen_saturation', label: 'SpO₂ (%)', type: 'number', half: true },
    { key: 'weight', label: 'Weight (kg)', type: 'number', required: true, half: true },
    { key: 'height', label: 'Height (cm)', type: 'number', required: true, half: true },
];

export default function PatientFile({ patient, onBack, onOpenAdmission }: { patient: Patient; onBack: () => void; onOpenAdmission: (a: Admission) => void }) {
    const { theme } = useListTokens();
    const alert = useAlert();
    const lookups = useLookups(['departments', 'drugs', 'stores']);
    const [tab, setTab] = useState<Tab>('VITALS');
    const [visits, setVisits] = useState<DepartmentalVisit[]>([]);
    const [vitals, setVitals] = useState<Vitals[] | null>(null);
    const [consults, setConsults] = useState<Consultation[] | null>(null);
    const [orders, setOrders] = useState<{ kind: OrderKind; order: ServiceOrder }[] | null>(null);
    const [rxs, setRxs] = useState<Prescription[] | null>(null);
    const [admission, setAdmission] = useState<Admission | null | undefined>(undefined);
    const [sheet, setSheet] = useState<'vitals' | 'consult' | 'order' | 'rx' | 'admit' | 'send' | null>(null);
    const [openOrder, setOpenOrder] = useState<{ kind: OrderKind; order: ServiceOrder } | null>(null);
    const [openRx, setOpenRx] = useState<Prescription | null>(null);
    const name = patientName(patient);

    const loadVisits = useCallback(async () => {
        const res: any = await hospitalApi.departmentalVisits().catch(() => null);
        setVisits(rows<DepartmentalVisit>(res).filter((v) => String(v.dependant) === String(patient.id) && !v.checkout_time));
    }, [patient.id]);
    const loadTab = useCallback(async () => {
        if (tab === 'VITALS') setVitals(rows<Vitals>(await hospitalApi.vitals(patient.id).catch(() => null)));
        if (tab === 'CONSULT') setConsults(rows<Consultation>(await hospitalApi.consultations(patient.id).catch(() => null)));
        if (tab === 'ORDERS') {
            const all = await Promise.all((['LABORATORY', 'RADIOLOGY', 'PHYSIOTHERAPY'] as OrderKind[]).map(async (k) => rows<ServiceOrder>(await hospitalApi.orders(k).forPatient(patient.id).catch(() => null)).map((order) => ({ kind: k, order }))));
            setOrders(all.flat().sort((a, b) => String(b.order.created).localeCompare(String(a.order.created))));
        }
        if (tab === 'RX') setRxs(rows<Prescription>(await hospitalApi.prescriptions(patient.id).catch(() => null)));
        if (tab === 'ADMISSION') {
            const res: any = await hospitalApi.patientAdmission(patient.id).catch(() => null);
            setAdmission(isOk(res) ? res.data.admission ?? null : null);
        }
    }, [tab, patient.id]);
    useEffect(() => {
        void loadVisits();
    }, [loadVisits]);
    useEffect(() => {
        void loadTab();
    }, [loadTab]);

    const currentVisit = visits[0];
    const checkIn = async () => {
        const res: any = await hospitalApi.checkIn(patient.id);
        if (isOk(res)) alert(tx('Checked in'), tx('{name} is in today\'s queue.', { name }), undefined, 'success');
        else alert(tx('Not checked in'), errorOf(res, 'Try again.'));
    };

    return (
        <Screen onBack={onBack} title={name} subtitle={[patient.gender, ageText(patient.age), patient.identifier_number, patient.user_phone].filter(Boolean).join(' · ')} onRefresh={() => { void loadVisits(); void loadTab(); }}>
            <Hero eyebrow={currentVisit ? tx('In {department_title}', { department_title: currentVisit.department_title }) : tx('Not in a department today')} title={name} subtitle={currentVisit ? tx('Since {dateTime}{value}', { dateTime: dateTime(currentVisit.checkin_time), value: currentVisit.running_number ? ` · no. ${currentVisit.running_number}` : '' }) : tx('Check in, then send to a department')}>
                <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                    <HeroAction label={tx('Check in')} icon="log-in-outline" onPress={checkIn} />
                    <HeroAction label={tx('Send to department')} icon="arrow-redo-outline" onPress={() => setSheet('send')} />
                </View>
            </Hero>

            <Tabs<Tab>
                value={tab}
                onChange={setTab}
                options={[
                    { value: 'VITALS', label: tx('Vitals'), icon: 'pulse-outline' },
                    { value: 'CONSULT', label: tx('Consultations'), icon: 'chatbubbles-outline' },
                    { value: 'ORDERS', label: tx('Orders'), icon: 'flask-outline' },
                    { value: 'RX', label: tx('Prescriptions'), icon: 'medkit-outline' },
                    { value: 'ADMISSION', label: tx('Admission'), icon: 'bed-outline' },
                ]}
            />

            {tab === 'VITALS' ? (
                <Section title={tx('Vitals')} action={{ label: tx('Record'), icon: 'add', onPress: () => setSheet('vitals') }}>
                    {!currentVisit ? <Banner text={tx('Send the patient to a department first: vitals are recorded against today\'s departmental visit.')} tone="info" /> : null}
                    {!vitals ? <Loading /> : null}
                    {vitals && !vitals.length ? <Empty icon="pulse-outline" title={tx('No vitals yet')} /> : null}
                    {vitals?.map((v) => (
                        <Card key={v.id}>
                            <Text style={{ color: theme.textDark, fontFamily: theme.font.semibold, fontSize: 13 }}>{dateTime(v.created)}</Text>
                            <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                                <Vital label={tx('Temp')} value={`${Number(v.temparature)}°C`} warn={Number(v.temparature) >= 37.5} />
                                {v.systolic ? <Vital label="BP" value={`${v.systolic}/${v.diastolic ?? '—'}`} warn={v.systolic >= 140 || (v.diastolic ?? 0) >= 90} /> : null}
                                {v.pulse ? <Vital label={tx('Pulse')} value={`${v.pulse}`} warn={v.pulse > 100} /> : null}
                                {v.oxygen_saturation ? <Vital label={tx('SpO₂')} value={`${v.oxygen_saturation}%`} warn={v.oxygen_saturation < 94} /> : null}
                                {v.respiration ? <Vital label={tx('Resp')} value={`${v.respiration}`} /> : null}
                                {v.weight ? <Vital label={tx('Weight')} value={tx("{weight} kg", { weight: v.weight })} /> : null}
                                {v.height ? <Vital label={tx('Height')} value={tx("{height} cm", { height: v.height })} /> : null}
                                {v.weight && v.height ? <Vital label="BMI" value={(v.weight / Math.pow(v.height / 100, 2)).toFixed(1)} /> : null}
                            </View>
                        </Card>
                    ))}
                </Section>
            ) : null}

            {tab === 'CONSULT' ? (
                <Section title={tx('Consultations')} action={{ label: tx('New'), icon: 'add', onPress: () => setSheet('consult') }}>
                    {!consults ? <Loading /> : null}
                    {consults && !consults.length ? <Empty icon="chatbubbles-outline" title={tx('No consultations yet')} /> : null}
                    {consults?.map((c) => (
                        <Card key={c.id}>
                            <View className="flex-row items-center" style={{ gap: 8 }}>
                                <Text style={{ flex: 1, color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{c.current_diagnosis}</Text>
                                <Pill label={c.department_name} tone="info" />
                            </View>
                            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>
                                {c.doctor_name} · {dateTime(c.created)}
                            </Text>
                            <KV label={tx('Complaint')} value={`${c.current_complaint} (${c.complaint_duration_length} ${String(c.complaint_duration_unit).toLowerCase()})`} />
                            {[c.medication_allergies, c.food_allergies, c.environmental_allergies].some(Boolean) ? (
                                <Banner text={tx('Allergies: {filter}', { filter: [c.medication_allergies, c.food_allergies, c.environmental_allergies].filter(Boolean).join(', ') })} tone="warning" />
                            ) : null}
                        </Card>
                    ))}
                </Section>
            ) : null}

            {tab === 'ORDERS' ? (
                <Section title={tx('Orders')} action={{ label: tx('New order'), icon: 'add', onPress: () => setSheet('order') }}>
                    {!orders ? <Loading /> : null}
                    {orders && !orders.length ? <Empty icon="flask-outline" title={tx('No orders yet')} /> : null}
                    {orders?.length ? (
                        <Card padded={false}>
                            {orders.map((o, i) => (
                                <OrderRow key={o.order.id} order={o.order} kind={o.kind} first={i === 0} showPatient={false} onPress={() => setOpenOrder(o)} />
                            ))}
                        </Card>
                    ) : null}
                </Section>
            ) : null}

            {tab === 'RX' ? (
                <Section title={tx('Prescriptions')} action={{ label: tx('Prescribe'), icon: 'add', onPress: () => { setOpenRx(null); setSheet('rx'); } }}>
                    {!rxs ? <Loading /> : null}
                    {rxs && !rxs.length ? <Empty icon="medkit-outline" title={tx('No prescriptions yet')} /> : null}
                    {rxs?.map((rx) => (
                        <PrescriptionCard key={rx.id} rx={rx} onPress={rx.is_closed ? undefined : () => { setOpenRx(rx); setSheet('rx'); }} />
                    ))}
                </Section>
            ) : null}

            {tab === 'ADMISSION' ? (
                <Section title={tx('Admission')}>
                    {admission === undefined ? <Loading /> : null}
                    {admission ? (
                        <Card onPress={() => onOpenAdmission(admission)}>
                            <KV label={tx('Ward')} value={admission.destination_department_title} strong />
                            <KV label={tx('Bed')} value={admission.bed_number || '—'} />
                            <KV label={tx('Admitted')} value={day(admission.admission_date)} />
                            <KV label={tx('Diagnosis')} value={admission.diagnosis || '—'} />
                            <SheetButton label={tx('Open ward chart')} icon="bed-outline" onPress={() => onOpenAdmission(admission)} />
                        </Card>
                    ) : null}
                    {admission === null ? <Empty icon="bed-outline" title={tx('Not admitted')} text={tx('Admit the patient to a ward.')} action={<SheetButton label={tx('Admit')} icon="bed-outline" onPress={() => setSheet('admit')} />} /> : null}
                </Section>
            ) : null}

            {/* sheets */}
            <SendToDepartment visible={sheet === 'send'} onClose={() => setSheet(null)} patient={patient} departments={lookups.departments} onDone={() => { setSheet(null); void loadVisits(); }} />
            <FormSheet
                visible={sheet === 'vitals'}
                onClose={() => setSheet(null)}
                title={tx('Record vitals')}
                subtitle={currentVisit ? `${name} · ${currentVisit.department_title}` : name}
                fields={VITALS_FIELDS}
                onSubmit={async (v) => {
                    if (!currentVisit) return tx("Send the patient to a department first.");
                    return submitWith(hospitalApi.recordVitals({ ...v, dependant: patient.id, departmental_visit: currentVisit.id }), tx("Vitals not saved."), () => {
                        setSheet(null);
                        void loadTab();
                    });
                }}
            />
            <FormSheet
                visible={sheet === 'consult'}
                onClose={() => setSheet(null)}
                title={tx('New consultation')}
                subtitle={name}
                fields={[{ key: 'department', label: tx('Department'), type: 'pick', required: true, options: lookups.departments.map((d) => ({ id: d.id, title: d.title })) }, ...CONSULTATION_FIELDS]}
                initial={{ department: currentVisit?.department, is_married: patient.marital_status, uses_tobacco: 'NO', uses_alcohol: 'NO' }}
                submitLabel={tx('Save consultation')}
                onSubmit={(v) =>
                    submitWith(hospitalApi.createConsultation({ ...v, dependant: patient.id, cigarettes_per_day: v.cigarettes_per_day || 0, years_of_smoking: v.years_of_smoking || 0 }), tx("Consultation not saved."), () => {
                        setSheet(null);
                        void loadTab();
                    })
                }
            />
            <NewOrderSheet
                visible={sheet === 'order'}
                onClose={() => setSheet(null)}
                dependant={patient.id}
                patientName={name}
                lookups={lookups}
                onCreated={(kind, order) => {
                    setSheet(null);
                    setOpenOrder({ kind, order });
                    void loadTab();
                }}
            />
            <OrderDetail kind={openOrder?.kind ?? 'LABORATORY'} order={openOrder?.order ?? null} onClose={() => setOpenOrder(null)} onChanged={(o) => { setOpenOrder((cur) => (cur ? { ...cur, order: o } : cur)); void loadTab(); }} />
            <PrescriptionSheet visible={sheet === 'rx'} onClose={() => { setSheet(null); void loadTab(); }} dependant={patient.id} patientName={name} lookups={lookups} existing={openRx} onChanged={() => undefined} />
            <AdmitSheet visible={sheet === 'admit'} onClose={() => setSheet(null)} patient={patient} lookups={lookups} originDefault={currentVisit?.department} onAdmitted={(a) => { setSheet(null); setAdmission(a); onOpenAdmission(a); }} />
        </Screen>
    );
}

function Vital({ label, value, warn }: { label: string; value: string; warn?: boolean }) {
    const t = useListTokens();
    return (
        <View className="rounded-xl px-3 py-2" style={{ backgroundColor: warn ? C.a(C.danger, 0.08) : t.chipBg, minWidth: 74 }}>
            <Text style={{ color: t.theme.textDark, fontFamily: t.theme.font.medium, fontSize: 12.5 }}>{label}</Text>
            <Text style={{ color: warn ? C.danger : t.theme.text, fontFamily: t.theme.font.bold, fontSize: 14 }}>{value}</Text>
        </View>
    );
}

export function SendToDepartment({ visible, onClose, patient, departments, onDone }: { visible: boolean; onClose: () => void; patient: Patient; departments: { id: string; title: string; department_type?: any }[]; onDone: () => void }) {
    const alert = useAlert();
    const [dept, setDept] = useState('');
    const [busy, setBusy] = useState(false);
    const go = async () => {
        setBusy(true);
        try {
            const res: any = await hospitalApi.sendToDepartment(patient.id, dept);
            if (isOk(res)) {
                alert(tx('Sent'), tx('{patientName} is in the department\'s queue.', { patientName: patientName(patient) }), undefined, 'success');
                onDone();
            } else alert(tx('Not sent'), errorOf(res, 'Try again.'));
        } finally {
            setBusy(false);
        }
    };
    return (
        <Sheet visible={visible} onClose={onClose} title={tx('Send to a department')} subtitle={patientName(patient)} footer={<SheetButton label={tx('Send')} icon="arrow-redo-outline" loading={busy} disabled={!dept} onPress={go} />}>
            <ChoiceChips<string> options={departments.map((d) => ({ value: d.id, label: d.title }))} value={dept} onChange={setDept} />
        </Sheet>
    );
}

export function AdmitSheet({ visible, onClose, patient, lookups, originDefault, onAdmitted }: { visible: boolean; onClose: () => void; patient: Patient; lookups: ReturnType<typeof useLookups>; originDefault?: string; onAdmitted: (a: Admission) => void }) {
    const wards = lookups.deptOf('WARD');
    return (
        <FormSheet
            visible={visible}
            onClose={onClose}
            title={tx('Admit patient')}
            subtitle={patientName(patient)}
            submitLabel={tx('Admit')}
            initial={{ origin_department: originDefault, admission_type: 'OTHER' }}
            fields={[
                { key: 'destination_department', label: tx('Ward'), type: 'pick', required: true, options: wards.map((d) => ({ id: d.id, title: d.title })), empty: tx("No ward yet: add a department of type WARD.") },
                { key: 'origin_department', label: tx('Admitted from'), type: 'pick', required: true, options: lookups.departments.map((d) => ({ id: d.id, title: d.title })) },
                { key: 'admission_type', label: tx('Type'), type: 'choice', required: true, options: [{ value: 'OTHER', label: tx('General') }, { value: 'TRAUMA', label: tx('Trauma') }, { value: 'MATERNITY', label: tx('Maternity') }] },
                { key: 'diagnosis', label: tx('Diagnosis on admission'), type: 'multiline' },
                { key: 'bed_number', label: tx('Bed'), half: true },
                { key: 'inpatient_number', label: tx('Inpatient no.'), half: true },
                { key: 'referral_comment', label: tx('Note'), type: 'multiline' },
            ]}
            onSubmit={(v) => submitWith(hospitalApi.admit({ ...v, dependant: patient.id }), tx("The patient could not be admitted."), (res) => onAdmitted(res.data.admission))}
        />
    );
}

export { ORDER_META };
export type { IconName };
