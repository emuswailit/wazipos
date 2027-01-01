// components/hospital/hospitalShared.tsx
//
// Shared pieces of the Hospital screens:
//   useLookups()   departments, drug preparations, frequencies, routes, pharmacy
//                  sub-stores and payment methods (loaded once per screen)
//   FormSheet      a bottom-sheet form built from a field list — the many ward
//                  charts and notes are declared, not hand-built
//   PatientPicker  search patients (name, ID, phone) and register a new one
//   small helpers  names, ages, gender badges

import { C } from '@/utils/looks';
import { SearchBar } from '@/components/common/SearchBar';
import hospitalApi, { errorOf, isOk, rows, type Department, type DepartmentType, type Patient } from '@/api/hospitalApi';
import { useAlert } from '@/components/common/AlertProvider';
import { CustomTextField } from '@/components/common/CustomTextField';
import { ChoiceChips, FormRow, SheetButton, useListTokens } from '@/components/common/listScreen';
import { Pressable } from '@/components/common/StablePressable';
import { Banner, Card, Loading, Pill, Row, Sheet } from '@/components/ui/mobileKit';
import { useEntitiesSync } from '@/context/EntitiesSyncContext';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Switch, Text, View } from 'react-native';
import { t } from '@/utils/i18n';

export const KENYA_COUNTRY_ID = 'b4d0e91b-1600-4e1d-b147-f3f1c7e2f35f';

/* ------------------------------------------------------------------ lookups */

type Opt = { id: string; title: string };

export interface Lookups {
    departments: Department[];
    deptOf: (type: DepartmentType | DepartmentType[]) => Department[];
    preparations: Opt[];
    frequencies: Opt[];
    routes: Opt[];
    subStores: Opt[];
    paymentMethods: Opt[];
    loading: boolean;
}

const toOpts = (list: any[], ...keys: string[]): Opt[] =>
    list.map((x) => ({ id: String(x.id), title: String(keys.map((k) => x[k]).find(Boolean) ?? x.title ?? x.name ?? x.id) }));

export function useLookups(which: ('departments' | 'drugs' | 'stores' | 'payments')[] = ['departments']): Lookups {
    const [state, setState] = useState<Omit<Lookups, 'deptOf' | 'loading'>>({ departments: [], preparations: [], frequencies: [], routes: [], subStores: [], paymentMethods: [] });
    const [loading, setLoading] = useState(true);
    const key = which.join(',');
    useEffect(() => {
        let alive = true;
        (async () => {
            const want = new Set(key.split(','));
            const [deps, preps, freqs, routes, stores, pays] = await Promise.all([
                want.has('departments') ? hospitalApi.departments().catch(() => null) : null,
                want.has('drugs') ? hospitalApi.preparations().catch(() => null) : null,
                want.has('drugs') ? hospitalApi.frequencies().catch(() => null) : null,
                want.has('drugs') ? hospitalApi.routes().catch(() => null) : null,
                want.has('stores') ? hospitalApi.subStores().catch(() => null) : null,
                want.has('payments') ? hospitalApi.paymentMethods().catch(() => null) : null,
            ]);
            if (!alive) return;
            setState({
                departments: rows<Department>(deps),
                preparations: toOpts(rows(preps), 'title', 'name', 'preparation_title'),
                frequencies: toOpts(rows(freqs), 'title', 'name', 'abbreviation'),
                routes: toOpts(rows(routes), 'title', 'name'),
                subStores: toOpts(rows(stores), 'title', 'name'),
                paymentMethods: toOpts(rows(pays), 'title', 'name'),
            });
            setLoading(false);
        })();
        return () => {
            alive = false;
        };
    }, [key]);
    const deptOf = useCallback(
        (type: DepartmentType | DepartmentType[]) => {
            const types = Array.isArray(type) ? type : [type];
            return state.departments.filter((d) => types.includes((d.department_type || 'OTHER') as DepartmentType));
        },
        [state.departments],
    );
    return { ...state, deptOf, loading };
}

/* ------------------------------------------------------------------ helpers */

export const patientName = (p?: Partial<Patient> | null) => (p ? [p.first_name, p.middle_name, p.last_name].filter(Boolean).join(' ') || p.title || 'Patient' : 'Patient');

export const genderTone = (g?: string | null) => (String(g).toUpperCase().startsWith('F') ? C.strong : String(g).toUpperCase().startsWith('M') ? C.strong : C.quiet);

export const ageText = (age?: number | string | null) => (age === null || age === undefined || age === '' ? '' : t("{age} yrs", { age }));

export function GenderAge({ gender, age }: { gender?: string | null; age?: number | string | null }) {
    const g = String(gender || '').toUpperCase();
    return <Pill label={[g ? g.charAt(0) + g.slice(1).toLowerCase() : null, ageText(age)].filter(Boolean).join(' · ') || '—'} color={genderTone(gender)} />;
}

/* ------------------------------------------------------------------ schema form */

export type Field =
    | { key: string; label: string; type?: 'text' | 'multiline' | 'number' | 'date' | 'time'; required?: boolean; placeholder?: string; half?: boolean }
    | { key: string; label: string; type: 'choice'; options: { value: string; label: string }[]; required?: boolean }
    | { key: string; label: string; type: 'bool'; hint?: string }
    | { key: string; label: string; type: 'pick'; options: Opt[]; required?: boolean; empty?: string }
    | { section: string };

export function FormSheet({
    visible,
    onClose,
    title,
    subtitle,
    fields,
    initial,
    submitLabel = 'Save',
    onSubmit,
}: {
    visible: boolean;
    onClose: () => void;
    title: string;
    subtitle?: string;
    fields: Field[];
    initial?: Record<string, any> | null;
    submitLabel?: string;
    /** Return an error message to show, or nothing on success. */
    onSubmit: (values: Record<string, any>) => Promise<string | void>;
}) {
    const { theme } = useListTokens();
    const [values, setValues] = useState<Record<string, any>>({});
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState<string | null>(null);

    useEffect(() => {
        if (!visible) return;
        const v: Record<string, any> = {};
        for (const f of fields) {
            if ('section' in f) continue;
            const init = initial?.[f.key];
            v[f.key] = f.type === 'bool' ? !!(init === true || String(init).toLowerCase() === 'true') : init === null || init === undefined ? '' : String(init);
        }
        setValues(v);
        setErr(null);
    }, [visible]); // eslint-disable-line react-hooks/exhaustive-deps

    const set = (k: string, v: any) => setValues((cur) => ({ ...cur, [k]: v }));
    const missing = fields.filter((f) => !('section' in f) && (f as any).required && !String(values[(f as any).key] ?? '').trim());

    const submit = async () => {
        if (missing.length) {
            setErr(t('Fill in: {map}', { map: missing.map((f: any) => f.label).join(', ') }));
            return;
        }
        setBusy(true);
        setErr(null);
        try {
            const out: Record<string, any> = {};
            for (const f of fields) {
                if ('section' in f) continue;
                const v = values[f.key];
                out[f.key] = typeof v === 'string' ? v.trim() : v;
            }
            const problem = await onSubmit(out);
            if (problem) setErr(problem);
        } finally {
            setBusy(false);
        }
    };

    // Pair "half" fields side by side.
    const blocks: React.ReactNode[] = [];
    for (let i = 0; i < fields.length; i++) {
        const f = fields[i];
        if ('section' in f) {
            blocks.push(
                <Text key={`s-${f.section}`} style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14.5, marginTop: 6 }}>
                    {f.section}
                </Text>,
            );
            continue;
        }
        const next = fields[i + 1];
        if ((f as any).half && next && !('section' in next) && (next as any).half) {
            blocks.push(
                <FormRow key={`r-${f.key}`}>
                    {renderField(f, values, set)}
                    {renderField(next, values, set)}
                </FormRow>,
            );
            i++;
        } else blocks.push(<View key={f.key}>{renderField(f, values, set)}</View>);
    }

    return (
        <Sheet visible={visible} onClose={onClose} title={title} subtitle={subtitle} footer={<SheetButton label={submitLabel} icon="save-outline" loading={busy} loadingLabel={t('Saving…')} onPress={submit} />}>
            {blocks}
            {err ? <Banner text={err} tone="danger" /> : null}
        </Sheet>
    );
}

function renderField(f: Exclude<Field, { section: string }>, values: Record<string, any>, set: (k: string, v: any) => void) {
    const label = `${f.label}${(f as any).required ? ' *' : ''}`;
    if (f.type === 'bool') return <BoolField label={f.label} hint={f.hint} value={!!values[f.key]} onChange={(v) => set(f.key, v)} />;
    if (f.type === 'choice') return <ChoiceChips<string> label={label} options={f.options} value={values[f.key] ?? ''} onChange={(v) => set(f.key, v)} />;
    if (f.type === 'pick')
        return f.options.length ? (
            <ChoiceChips<string> label={label} options={f.options.map((o) => ({ value: o.id, label: o.title }))} value={values[f.key] ?? ''} onChange={(v) => set(f.key, v)} />
        ) : (
            <Banner text={f.empty ?? t('No {label} set up yet.', { label: f.label.toLowerCase() })} tone="warning" />
        );
    return (
        <CustomTextField
            label={label}
            value={values[f.key] ?? ''}
            onChangeText={(v) => set(f.key, f.type === 'number' ? v.replace(/[^\d.]/g, '') : v)}
            multiline={f.type === 'multiline'}
            keyboardType={f.type === 'number' ? 'decimal-pad' : 'default'}
            placeholder={(f as any).placeholder ?? (f.type === 'date' ? 'YYYY-MM-DD' : f.type === 'time' ? 'HH:MM' : undefined)}
        />
    );
}

function BoolField({ label, hint, value, onChange }: { label: string; hint?: string; value: boolean; onChange: (v: boolean) => void }) {
    const { theme } = useListTokens();
    return (
        <View className="flex-row items-center" style={{ gap: 12 }}>
            <View style={{ flex: 1 }}>
                <Text style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 14.5 }}>{label}</Text>
                {hint ? <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>{hint}</Text> : null}
            </View>
            <Switch value={value} onValueChange={onChange} trackColor={{ true: theme.primary, false: undefined }} />
        </View>
    );
}

/** Run an API call from a form; returns an error message or nothing. */
export async function submitWith(call: Promise<any>, fallback: string, onOk?: (res: any) => void): Promise<string | void> {
    try {
        const res: any = await call;
        if (isOk(res)) {
            onOk?.(res);
            return;
        }
        return errorOf(res, fallback);
    } catch (e: any) {
        return e?.message || 'Could not reach the server.';
    }
}

/* ------------------------------------------------------------------ patient picker */

export function PatientSearch({ onPick, actionLabel = 'Open' }: { onPick: (p: Patient) => void; actionLabel?: string }) {
    const { theme } = useListTokens();
    const [q, setQ] = useState('');
    const [list, setList] = useState<Patient[] | null>(null);
    const [registering, setRegistering] = useState(false);

    useEffect(() => {
        const text = q.trim();
        if (text.length < 3) {
            setList(null);
            return;
        }
        const h = setTimeout(async () => {
            const res: any = await hospitalApi.searchPatients(text).catch(() => null);
            setList(rows<Patient>(res));
        }, 300);
        return () => clearTimeout(h);
    }, [q]);

    return (
        <View style={{ gap: 10 }}>
            <View className="flex-row items-center" style={{ gap: 8 }}>
                <View style={{ flex: 1 }}>
                    <SearchBar value={q} onChangeText={setQ} placeholder={t('Patient name, ID or phone')} grow={false} />
                </View>
                <SheetButton label={t('New')} icon="person-add-outline" variant="secondary" onPress={() => setRegistering(true)} />
            </View>
            {q.trim().length >= 3 && !list ? <Loading /> : null}
            {list && !list.length ? (
                <Banner text={t('No patient found. Register them with New.')} tone="info" action={{ label: t('Register a patient'), onPress: () => setRegistering(true) }} />
            ) : null}
            {list && list.length ? (
                <Card padded={false}>
                    {list.map((p, i) => (
                        <Row
                            key={p.id}
                            first={i === 0}
                            avatar={patientName(p)}
                            color={genderTone(p.gender)}
                            title={patientName(p)}
                            subtitle={[ageText(p.age), p.identifier_number, p.user_phone].filter(Boolean).join(' · ')}
                            right={
                                <Pressable onPress={() => onPick(p)} className="rounded-full px-3 py-1.5" style={{ backgroundColor: theme.primary }}>
                                    <Text style={{ color: '#fff', fontFamily: theme.font.bold, fontSize: 13 }}>{actionLabel}</Text>
                                </Pressable>
                            }
                        />
                    ))}
                </Card>
            ) : null}
            <RegisterPatient visible={registering} onClose={() => setRegistering(false)} onCreated={(p) => { setRegistering(false); onPick(p); }} />
        </View>
    );
}

function RegisterPatient({ visible, onClose, onCreated }: { visible: boolean; onClose: () => void; onCreated: (p: Patient) => void }) {
    const { theme } = useListTokens();
    const alert = useAlert();
    const { getCountiesByCountry } = useEntitiesSync();
    const counties = useMemo(() => getCountiesByCountry(KENYA_COUNTRY_ID).map((c) => ({ id: String(c.value), title: c.label })), [getCountiesByCountry]);
    const [holderQ, setHolderQ] = useState('');
    const [holders, setHolders] = useState<{ id: string; name: string; phone: string }[]>([]);
    const [holder, setHolder] = useState<{ id: string; name: string } | null>(null);

    useEffect(() => {
        if (!visible) {
            setHolder(null);
            setHolderQ('');
            setHolders([]);
        }
    }, [visible]);
    useEffect(() => {
        if (holderQ.trim().length < 3) return setHolders([]);
        const h = setTimeout(async () => {
            const res: any = await hospitalApi.searchAccountHolders(holderQ.trim()).catch(() => null);
            const list: any[] = Array.isArray(res?.data) ? res.data : rows(res);
            setHolders(
                list.slice(0, 8).map((u: any) => ({
                    id: String(u.id ?? u.pk),
                    name: u.fields?.name || [u.first_name, u.last_name].filter(Boolean).join(' ') || u.title || u.email || 'User',
                    phone: u.fields?.phone || u.phone || '',
                })),
            );
        }, 300);
        return () => clearTimeout(h);
    }, [holderQ]);

    if (!holder) {
        return (
            <Sheet visible={visible} onClose={onClose} title={t('Register a patient')} subtitle={t('Step 1: the WaziPOS account the patient belongs to (themselves, or a parent / guardian).')}>
                <CustomTextField label={t('Account holder')} value={holderQ} onChangeText={setHolderQ} placeholder={t('Phone, name or ID number')} />
                {holders.map((h) => (
                    <Pressable key={h.id} onPress={() => setHolder(h)} className="rounded-xl px-3 py-3" style={{ backgroundColor: `${theme.primary}0f` }}>
                        <Text style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 14.5 }}>{h.name}</Text>
                        <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>{h.phone}</Text>
                    </Pressable>
                ))}
                {holderQ.trim().length >= 3 && !holders.length ? <Banner text={t('No account found. The patient (or guardian) must sign up on WaziPOS first.')} tone="info" /> : null}
            </Sheet>
        );
    }

    return (
        <FormSheet
            visible={visible}
            onClose={onClose}
            title={t('Register a patient')}
            subtitle={t('Step 2: patient details · account of {name}', { name: holder.name })}
            submitLabel={t('Register patient')}
            fields={[
                { key: 'first_name', label: t('First name'), required: true, half: true },
                { key: 'last_name', label: t('Last name'), required: true, half: true },
                { key: 'middle_name', label: t('Middle name') },
                { key: 'gender', label: t('Gender'), type: 'choice', required: true, options: [{ value: 'FEMALE', label: t('Female') }, { value: 'MALE', label: t('Male') }, { value: 'OTHER', label: t('Other') }] },
                { key: 'date_of_birth', label: t('Date of birth'), type: 'date', required: true },
                { key: 'relationship', label: t('Relationship to account holder'), type: 'choice', required: true, options: ['SELF', 'CHILD', 'SPOUSE', 'PARENT', 'SIBLING'].map((v) => ({ value: v, label: v.charAt(0) + v.slice(1).toLowerCase() })) },
                { key: 'marital_status', label: t('Marital status'), type: 'choice', required: true, options: ['SINGLE', 'MARRIED', 'DIVORCED', 'UNDERAGE'].map((v) => ({ value: v, label: v.charAt(0) + v.slice(1).toLowerCase() })) },
                { key: 'county', label: t('County'), type: 'pick', required: true, options: counties, empty: t("Counties are still loading.") },
                { key: 'identifier_type', label: t('ID type'), type: 'choice', options: [{ value: '', label: t('None') }, { value: 'NationalId', label: t('National ID') }, { value: 'Passport', label: t('Passport') }, { value: 'BirthCertificate', label: t('Birth certificate') }] },
                { key: 'identifier_number', label: t('ID number') },
            ]}
            onSubmit={(v) =>
                submitWith(hospitalApi.registerPatient({ ...v, user_id: holder.id }), t("The patient could not be registered."), (res) => {
                    alert(t('Registered'), t('{first_name} {last_name} is registered.', { first_name: v.first_name, last_name: v.last_name }), undefined, 'success');
                    onCreated(res.data.dependant);
                })
            }
        />
    );
}
