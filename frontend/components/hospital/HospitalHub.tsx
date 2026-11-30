// components/hospital/HospitalHub.tsx
//
// Hospital (mobile first) — one place for the hospital's day:
//   Reception  find or register a patient, check in, send to a department, and
//              today's visits; a patient opens their file (components/hospital/PatientFile)
//   Queue      departmental queues (who is waiting where, by running number)
//   Orders     lab / radiology / physiotherapy work lists and price lists
//   Pharmacy   prescriptions waiting to be dispensed, and payment
//   Wards      admitted patients and their charts (components/hospital/Wards)
//   Visitors   visitor tickets for today: sign in / sign out
// Route: /hospital (?tab=reception|queue|orders|pharmacy|wards|visitors).

import hospitalApi, { errorOf, isOk, rows, type Admission, type DepartmentalVisit, type Patient, type Visit, type VisitorTicket } from '@/api/hospitalApi';
import { useAlert } from '@/components/common/AlertProvider';
import { SheetButton, useListTokens } from '@/components/common/listScreen';
import { Pressable } from '@/components/common/StablePressable';
import { Card, dateTime, Empty, Hero, Loading, Pill, Row, Screen, Section, Stat, StatGrid, Tabs } from '@/components/ui/mobileKit';
import { useLocalSearchParams } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Text, View } from 'react-native';

import { FormSheet, genderTone, KENYA_COUNTRY_ID, PatientSearch, submitWith } from './hospitalShared';
import { OrdersDesk } from './Orders';
import PatientFile from './PatientFile';
import { PharmacyDesk } from './Pharmacy';
import { AdmissionFile, Wards } from './Wards';

type Tab = 'RECEPTION' | 'QUEUE' | 'ORDERS' | 'PHARMACY' | 'WARDS' | 'VISITORS';
const TAB_OF: Record<string, Tab> = { reception: 'RECEPTION', queue: 'QUEUE', orders: 'ORDERS', pharmacy: 'PHARMACY', wards: 'WARDS', visitors: 'VISITORS' };

/** A minimal patient from a visit / queue row, enough to open their file. */
const patientFrom = (id: string, name: string, gender?: string | null, age?: any): Patient => ({ id, user: '', first_name: name, last_name: '', gender: gender ?? '', date_of_birth: null, age });

export default function HospitalHub() {
    const params = useLocalSearchParams<{ tab?: string }>();
    const [tab, setTab] = useState<Tab>(TAB_OF[String(params.tab || '')] ?? 'RECEPTION');
    const [patient, setPatient] = useState<Patient | null>(null);
    const [admission, setAdmission] = useState<Admission | null>(null);

    useEffect(() => {
        const t = TAB_OF[String(params.tab || '')];
        if (t) setTab(t);
    }, [params.tab]);

    if (admission) return <AdmissionFile admission={admission} onBack={() => setAdmission(null)} />;
    if (patient) return <PatientFile patient={patient} onBack={() => setPatient(null)} onOpenAdmission={(a) => setAdmission(a)} />;

    return (
        <Screen title="Hospital" subtitle="Reception, clinics, labs, pharmacy and wards" maxWidth={900}>
            <Tabs<Tab>
                value={tab}
                onChange={setTab}
                options={[
                    { value: 'RECEPTION', label: 'Reception', icon: 'people-outline' },
                    { value: 'QUEUE', label: 'Queues', icon: 'list-outline' },
                    { value: 'ORDERS', label: 'Lab & imaging', icon: 'flask-outline' },
                    { value: 'PHARMACY', label: 'Pharmacy', icon: 'medkit-outline' },
                    { value: 'WARDS', label: 'Wards', icon: 'bed-outline' },
                    { value: 'VISITORS', label: 'Visitors', icon: 'id-card-outline' },
                ]}
            />
            {tab === 'RECEPTION' ? <Reception onOpen={setPatient} /> : null}
            {tab === 'QUEUE' ? <Queues onOpen={setPatient} /> : null}
            {tab === 'ORDERS' ? <OrdersDesk /> : null}
            {tab === 'PHARMACY' ? <PharmacyDesk /> : null}
            {tab === 'WARDS' ? <Wards onOpen={setAdmission} /> : null}
            {tab === 'VISITORS' ? <Visitors /> : null}
        </Screen>
    );
}

/* ------------------------------------------------------------------ reception */

function Reception({ onOpen }: { onOpen: (p: Patient) => void }) {
    const [visits, setVisits] = useState<Visit[] | null>(null);
    const [admitted, setAdmitted] = useState<number | null>(null);
    const load = useCallback(async () => {
        const [v, a]: any[] = await Promise.all([hospitalApi.vitalsQueue().catch(() => null), hospitalApi.admissions().catch(() => null)]);
        setVisits(rows<Visit>(v));
        setAdmitted(rows<Admission>(a).filter((x) => !x.discharge_date).length);
    }, []);
    useEffect(() => {
        void load();
    }, [load]);
    const waiting = (visits ?? []).filter((v) => v.is_active && !(v.departmental_visits ?? []).length).length;

    return (
        <>
            <Hero eyebrow="Today" title={`${visits?.length ?? '—'} patient${visits?.length === 1 ? '' : 's'}`} subtitle={`${waiting} waiting for a department · ${admitted ?? '—'} admitted`} />
            <Section title="Find a patient" hint="Search by name, the patient's ID number, or the account holder's phone.">
                <PatientSearch onPick={onOpen} />
            </Section>
            <Section title="Today's visits" action={{ label: 'Refresh', icon: 'refresh', onPress: load }}>
                {!visits ? <Loading /> : null}
                {visits && !visits.length ? <Empty icon="people-outline" title="No visits yet today" text="Check a patient in from their file." /> : null}
                {visits?.length ? (
                    <Card padded={false}>
                        {visits.map((v, i) => {
                            const where = (v.departmental_visits ?? []).map((d) => d.department_title).filter(Boolean).join(', ');
                            return (
                                <Row
                                    key={v.id}
                                    first={i === 0}
                                    avatar={v.dependant_title}
                                    color={genderTone(v.dependant_gender)}
                                    title={v.dependant_title}
                                    subtitle={`In ${dateTime(v.checkin_time)}${where ? ` · ${where}` : ''}`}
                                    onPress={() => onOpen(patientFrom(v.dependant, v.dependant_title, v.dependant_gender, v.dependant_age))}
                                    right={where ? <Pill label="Seen" tone="success" /> : <Pill label="Waiting" tone="warning" />}
                                />
                            );
                        })}
                    </Card>
                ) : null}
            </Section>
        </>
    );
}

/* ------------------------------------------------------------------ queues */

function Queues({ onOpen }: { onOpen: (p: Patient) => void }) {
    const [list, setList] = useState<DepartmentalVisit[] | null>(null);
    const [dept, setDept] = useState('');
    const load = useCallback(async () => {
        const res: any = await hospitalApi.departmentalVisits().catch(() => null);
        setList(rows<DepartmentalVisit>(res).filter((v) => !v.checkout_time));
    }, []);
    useEffect(() => {
        void load();
    }, [load]);
    const depts = useMemo(() => {
        const m = new Map<string, { title: string; n: number }>();
        for (const v of list ?? []) {
            const cur = m.get(v.department) ?? { title: v.department_title, n: 0 };
            cur.n += 1;
            m.set(v.department, cur);
        }
        return Array.from(m.entries());
    }, [list]);
    const shown = (list ?? []).filter((v) => !dept || v.department === dept).sort((a, b) => (a.running_number ?? 0) - (b.running_number ?? 0));
    return (
        <>
            {depts.length ? (
                <StatGrid>
                    {depts.slice(0, 4).map(([id, d]) => (
                        <Stat key={id} label={d.title} value={String(d.n)} icon="people-outline" tone="brand" hint="waiting" />
                    ))}
                </StatGrid>
            ) : null}
            {depts.length > 1 ? <Tabs<string> value={dept} onChange={setDept} options={[{ value: '', label: 'All' }, ...depts.map(([id, d]) => ({ value: id, label: d.title, badge: d.n }))]} /> : null}
            {!list ? <Loading /> : null}
            {list && !shown.length ? <Empty icon="list-outline" title="No one waiting" text="Patients sent to a department appear here." /> : null}
            {shown.length ? (
                <Card padded={false}>
                    {shown.map((v, i) => (
                        <Row
                            key={v.id}
                            first={i === 0}
                            avatar={v.dependant_title}
                            color={genderTone(v.dependant_gender)}
                            title={`${v.running_number ? `#${v.running_number}  ` : ''}${v.dependant_title}`}
                            subtitle={`${v.department_title} · since ${dateTime(v.checkin_time)}`}
                            onPress={() => onOpen(patientFrom(v.dependant, v.dependant_title, v.dependant_gender, v.dependant_age))}
                        />
                    ))}
                </Card>
            ) : null}
        </>
    );
}

/* ------------------------------------------------------------------ visitors */

function Visitors() {
    const { theme } = useListTokens();
    const alert = useAlert();
    const [list, setList] = useState<VisitorTicket[] | null>(null);
    const [adding, setAdding] = useState(false);
    const load = useCallback(async () => {
        const res: any = await hospitalApi.visitorTickets().catch(() => null);
        setList(rows<VisitorTicket>(res));
    }, []);
    useEffect(() => {
        void load();
    }, [load]);
    const inside = (list ?? []).filter((t) => !t.departure_time);
    const out = async (t: VisitorTicket) => {
        const res: any = await hospitalApi.checkOutVisitor(t.id);
        if (isOk(res)) void load();
        else alert('Not signed out', errorOf(res, 'Try again.'));
    };
    return (
        <>
            <Hero eyebrow="Visitors inside now" title={String(inside.length)} subtitle={`${list?.length ?? 0} signed in today`} colors={['#0f766e', '#14b8a6']} />
            <SheetButton label="Sign in a visitor" icon="person-add-outline" onPress={() => setAdding(true)} />
            {!list ? <Loading /> : null}
            {list && !list.length ? <Empty icon="id-card-outline" title="No visitors yet today" /> : null}
            {list?.length ? (
                <Card padded={false}>
                    {list.map((t, i) => (
                        <Row
                            key={t.id}
                            first={i === 0}
                            avatar={t.visitor_names}
                            title={t.visitor_names}
                            subtitle={`${t.visitor_phone} · in ${dateTime(t.arrival_time)}${t.departure_time ? ` · out ${dateTime(t.departure_time)}` : ''}`}
                            right={
                                t.departure_time ? (
                                    <Pill label="Left" />
                                ) : (
                                    <Pressable onPress={() => out(t)} className="rounded-full px-3 py-1.5" style={{ backgroundColor: theme.primary }}>
                                        <Text style={{ color: '#fff', fontFamily: theme.font.bold, fontSize: 12 }}>Sign out</Text>
                                    </Pressable>
                                )
                            }
                        />
                    ))}
                </Card>
            ) : null}
            <FormSheet
                visible={adding}
                onClose={() => setAdding(false)}
                title="Sign in a visitor"
                submitLabel="Issue ticket"
                fields={[
                    { key: 'visitor_names', label: 'Full name', required: true },
                    { key: 'visitor_phone', label: 'Phone', required: true },
                    { key: 'identifier_type', label: 'ID type', type: 'choice', options: [{ value: 'NationalId', label: 'National ID' }, { value: 'Passport', label: 'Passport' }] },
                    { key: 'identifier_number', label: 'ID number' },
                ]}
                onSubmit={(v) => submitWith(hospitalApi.createVisitorTicket({ ...v, country: KENYA_COUNTRY_ID }), 'The ticket could not be issued.', () => { setAdding(false); void load(); })}
            />
        </>
    );
}
