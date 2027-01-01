// components/retailers/retailerPrescriptions/ScanPrescription.tsx — the pharmacy's Scan prescription
// screen (route /scanPrescription; backend retailers/utils/rx_counter.py). Mobile first, one step
// at a time, works on phones, tablets, web and the desktop console:
//   1. Scan     the full-screen camera opens at once (PrescriptionCamera); pages, retake, files.
//   2. Patient  phone -> their WaziPOS account (or a new one), the holder or a dependant, age.
//   3. Send     "Read with AI" (default) or type it in yourself.
//   4. Check    opens Digitize & quote on it: the AI draft appears there to verify and approve,
//               with your stock, prices and wholesalers per medicine. Closing it starts the next scan.
// Pharmacists and pharmaceutical technologists only: the screen asks the server first (CounterAccess).

import { C } from '@/utils/looks';
import client from '@/api/client';
import { ChoiceChips, SheetButton, useListTokens } from '@/components/common/listScreen';
import { PrescriptionCamera, type PrescriptionPage } from '@/components/common/scanner/PrescriptionCamera';
import { Pressable } from '@/components/common/StablePressable';
import { errorText } from '@/utils/apiFeedback';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useRouter } from 'expo-router';
import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Image, KeyboardAvoidingView, Platform, ScrollView, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { DigitizePrescriptionModal } from './DigitizePrescriptionModal';
import { t as tx } from '@/utils/i18n';

const ENDPOINT = '/retailers/prescriptions/counter/';
const MAX_PAGES = 5;

type Step = 'SCAN' | 'PATIENT';
type Gender = 'FEMALE' | 'MALE' | 'OTHER';
type Rel = 'CHILD' | 'SPOUSE' | 'PARENT' | 'SIBLING';
interface Dependant {
    id: string;
    first_name: string;
    last_name: string;
    relationship: string;
    date_of_birth: string | null;
}
interface Found {
    found: boolean;
    phone: string;
    user?: string;
    first_name?: string;
    last_initial?: string;
    gender?: string;
    date_of_birth?: string | null;
    dependants?: Dependant[];
}

const GENDERS = [
    { value: 'FEMALE' as Gender, label: 'Female' },
    { value: 'MALE' as Gender, label: 'Male' },
    { value: 'OTHER' as Gender, label: 'Other' },
];
const RELS = [
    { value: 'CHILD' as Rel, label: 'Child' },
    { value: 'SPOUSE' as Rel, label: 'Spouse' },
    { value: 'PARENT' as Rel, label: 'Parent' },
    { value: 'SIBLING' as Rel, label: 'Sibling' },
];

async function post(payload: any, multipart = false) {
    const res: any = multipart
        ? await client.post(ENDPOINT, payload, { headers: { 'Content-Type': 'multipart/form-data' } })
        : await client.post(ENDPOINT, payload);
    if (res.ok && String(res.data?.response_code) === '0') return res.data;
    throw new Error(errorText(res, 'Something went wrong.'));
}

export default function ScanPrescription() {
    const { theme, inputBg, chipBg, border, divider } = useListTokens();
    const insets = useSafeAreaInsets();
    const router = useRouter();

    const [access, setAccess] = useState<{ allowed: boolean; reason: string; pharmacy: string } | null>(null);
    const [accessError, setAccessError] = useState<string | null>(null);
    const [step, setStep] = useState<Step>('SCAN');
    const [cameraOpen, setCameraOpen] = useState(false);
    const [focused, setFocused] = useState(true);
    const [pages, setPages] = useState<PrescriptionPage[]>([]);
    const [phone, setPhone] = useState('');
    const [found, setFound] = useState<Found | null>(null);
    const [looking, setLooking] = useState(false);
    const [first, setFirst] = useState('');
    const [last, setLast] = useState('');
    const [forWhom, setForWhom] = useState<'SELF' | 'DEPENDANT'>('SELF');
    const [dependant, setDependant] = useState<string | null>(null);
    const [dFirst, setDFirst] = useState('');
    const [dLast, setDLast] = useState('');
    const [dGender, setDGender] = useState<Gender | null>(null);
    const [dRel, setDRel] = useState<Rel>('CHILD');
    const [gender, setGender] = useState<Gender | null>(null);
    const [age, setAge] = useState('');
    const [nature, setNature] = useState<'ACUTE' | 'REPEAT'>('ACUTE');
    const [useAI, setUseAI] = useState(true);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [created, setCreated] = useState<any | null>(null);
    const [savedCount, setSavedCount] = useState(0);

    // The camera is only live while this screen is in front.
    useFocusEffect(
        useCallback(() => {
            setFocused(true);
            return () => setFocused(false);
        }, [])
    );

    useEffect(() => {
        post({ action: 'CounterAccess' })
            .then((d) => {
                setAccess(d.result);
                if (d.result?.allowed) setCameraOpen(true); // straight into the camera
            })
            .catch((e) => setAccessError(e.message));
    }, []);

    const reset = () => {
        setPages([]); setPhone(''); setFound(null); setFirst(''); setLast(''); setForWhom('SELF'); setDependant(null);
        setDFirst(''); setDLast(''); setDGender(null); setDRel('CHILD'); setGender(null); setAge(''); setNature('ACUTE');
        setUseAI(true); setError(null); setStep('SCAN');
    };

    const lookup = async () => {
        setLooking(true);
        setError(null);
        setFound(null);
        setDependant(null);
        try {
            const d = await post({ action: 'FindPrescriptionPatient', phone });
            const f: Found = d.result;
            setFound(f);
            if (f.found && f.gender && ['FEMALE', 'MALE', 'OTHER'].includes(f.gender)) setGender(f.gender as Gender);
        } catch (e: any) {
            setError(e.message);
        } finally {
            setLooking(false);
        }
    };

    const send = async () => {
        setError(null);
        if (!found) return setError(tx('Find the patient’s phone number first.'));
        if (useAI && !pages.length) return setError(tx('Scan the prescription for the AI to read, or switch the AI off.'));
        const form = new FormData();
        const put = (k: string, v: string | null | undefined) => {
            if (v != null && v !== '') form.append(k, v);
        };
        put('action', 'CounterPrescription');
        put('phone', found.phone);
        if (found.found) put('user', found.user);
        else {
            put('first_name', first.trim());
            put('last_name', last.trim());
        }
        put('for', forWhom);
        put('nature', nature);
        put('read_with_ai', useAI ? 'true' : 'false');
        if (forWhom === 'SELF') {
            put('gender', gender);
            put('age', age.trim());
        } else if (dependant) {
            put('dependant', dependant);
            put('dependant_age', age.trim());
        } else {
            put('dependant_first_name', dFirst.trim());
            put('dependant_last_name', dLast.trim());
            put('dependant_gender', dGender);
            put('dependant_relationship', dRel);
            put('dependant_age', age.trim());
        }
        pages.forEach((p, i) => {
            if (Platform.OS === 'web') {
                if (p.file) form.append('images', p.file);
            } else form.append('images', { uri: p.uri, name: p.fileName || `prescription_${i + 1}.jpg`, type: p.mimeType || 'image/jpeg' } as any);
        });
        setSaving(true);
        try {
            const d = await post(form, true);
            setCreated(d.prescription);
            setSavedCount((n) => n + 1);
        } catch (e: any) {
            setError(e.message);
        } finally {
            setSaving(false);
        }
    };

    const field = (value: string, onChange: (v: string) => void, placeholder: string, extra: any = {}) => (
        <TextInput
            value={value}
            onChangeText={onChange}
            placeholder={placeholder}
            placeholderTextColor={theme.textDark}
            style={{ minHeight: 50, borderRadius: 14, paddingHorizontal: 14, backgroundColor: inputBg, color: theme.text, fontFamily: theme.font.semibold, fontSize: 16 }}
            {...extra}
        />
    );

    /* -------------------------------------------------------------- gates */
    if (!access) {
        return (
            <Centered>
                {accessError ? <Message icon="cloud-offline-outline" text={accessError} /> : <ActivityIndicator color={theme.primary} />}
            </Centered>
        );
    }
    if (!access.allowed) {
        return (
            <Centered>
                <Message icon="shield-outline" text={access.reason} />
                <SheetButton label={tx('Back to prescriptions')} variant="secondary" onPress={() => router.replace('/entityPrescriptions?tab=entityPrescriptions' as any)} />
            </Centered>
        );
    }

    const deps = found?.dependants ?? [];
    const dobKnown = forWhom === 'SELF' ? !!found?.date_of_birth : !!deps.find((d) => d.id === dependant)?.date_of_birth;
    const label = (t: string) => (
        <Text style={{ color: theme.textDark, fontFamily: theme.font.bold, fontSize: 12.5, letterSpacing: 0.6, textTransform: 'uppercase' }}>{t}</Text>
    );

    return (
        <KeyboardAvoidingView style={{ flex: 1, backgroundColor: theme.background }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
            <ScrollView
                style={{ flex: 1 }}
                contentContainerStyle={{ padding: 16, gap: 16, paddingBottom: 120, maxWidth: 640, width: '100%', alignSelf: 'center' }}
                keyboardShouldPersistTaps="handled"
            >
                {/* Header + steps */}
                <View style={{ gap: 4 }}>
                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 22 }}>{tx('Scan prescription')}</Text>
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 14 }}>
                        {access.pharmacy}
                        {savedCount ? tx(' · {savedCount} received this session', { savedCount }) : ''}
                    </Text>
                </View>
                <View style={{ flexDirection: 'row', gap: 6 }}>
                    {(['SCAN', 'PATIENT'] as Step[]).map((s, i) => (
                        <View key={s} style={{ flex: 1, height: 5, borderRadius: 3, backgroundColor: i <= (step === 'SCAN' ? 0 : 1) ? theme.primary : divider }} />
                    ))}
                </View>

                {/* 1. Pages */}
                <View style={{ gap: 10 }}>
                    {label(`1 · Prescription${pages.length ? tx(" ({length} page{value})", { length: pages.length, value: pages.length === 1 ? '' : 's' }) : ''}`)}
                    {pages.length ? (
                        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 10 }}>
                            {pages.map((p, i) => (
                                <Pressable key={`${p.uri.slice(-24)}${i}`} onPress={() => setCameraOpen(true)} style={{ width: 96, height: 128, borderRadius: 12, overflow: 'hidden', backgroundColor: chipBg }}>
                                    <Image source={{ uri: p.uri }} style={{ width: '100%', height: '100%' }} />
                                </Pressable>
                            ))}
                            <Pressable
                                onPress={() => setCameraOpen(true)}
                                style={{ width: 96, height: 128, borderRadius: 12, borderWidth: 1.5, borderStyle: 'dashed', borderColor: border, alignItems: 'center', justifyContent: 'center', gap: 4 }}
                            >
                                <Ionicons name="camera-outline" size={22} color={theme.primary} />
                                <Text style={{ color: theme.primary, fontFamily: theme.font.bold, fontSize: 13 }}>{tx('Rescan')}</Text>
                            </Pressable>
                        </ScrollView>
                    ) : (
                        <Pressable
                            onPress={() => setCameraOpen(true)}
                            style={{ height: 180, borderRadius: 18, borderWidth: 2, borderStyle: 'dashed', borderColor: theme.primary, alignItems: 'center', justifyContent: 'center', gap: 8, backgroundColor: chipBg }}
                        >
                            <Ionicons name="scan-outline" size={40} color={theme.primary} />
                            <Text style={{ color: theme.primary, fontFamily: theme.font.bold, fontSize: 16 }}>{tx('Tap to scan')}</Text>
                            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>{tx('Camera, gallery or scanned files · up to {MAX_PAGES} pages', { MAX_PAGES })}</Text>
                        </Pressable>
                    )}
                </View>

                {/* 2. Patient */}
                {step === 'PATIENT' ? (
                    <View style={{ gap: 12 }}>
                        {label('2 · Patient')}
                        <View style={{ flexDirection: 'row', gap: 8 }}>
                            <View style={{ flex: 1 }}>
                                {field(phone, (v) => { setPhone(v); setFound(null); }, tx("Phone, e.g. 0712 345 678"), {
                                    keyboardType: 'phone-pad', autoFocus: !found, returnKeyType: 'search', onSubmitEditing: () => phone.trim() && void lookup(),
                                })}
                            </View>
                            <SheetButton label={tx('Find')} icon="search" onPress={() => void lookup()} loading={looking} loadingLabel="…" disabled={!phone.trim()} />
                        </View>
                        {found ? (
                            found.found ? (
                                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, padding: 12, borderRadius: 14, backgroundColor: chipBg }}>
                                    <Ionicons name="person-circle-outline" size={22} color={theme.primary} />
                                    <Text style={{ flex: 1, color: theme.text, fontFamily: theme.font.semibold, fontSize: 14 }}>{tx('{first_name} {last_initial}. · WaziPOS account', { first_name: found.first_name, last_initial: found.last_initial })}
                                    </Text>
                                </View>
                            ) : (
                                <View style={{ gap: 8 }}>
                                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 14 }}>
                                        {tx('New to WaziPOS — we’ll open an account on this number and SMS them.')}
                                    </Text>
                                    {field(first, setFirst, 'First name', { autoCapitalize: 'words' })}
                                    {field(last, setLast, 'Last name', { autoCapitalize: 'words' })}
                                </View>
                            )
                        ) : null}

                        {found ? (
                            <>
                                <ChoiceChips
                                    options={[
                                        { value: 'SELF', label: found.found ? `${found.first_name}` : tx('The account holder') },
                                        { value: 'DEPENDANT', label: tx('Someone in their care') },
                                    ]}
                                    value={forWhom}
                                    onChange={(v) => setForWhom(v as 'SELF' | 'DEPENDANT')}
                                />
                                {forWhom === 'SELF' ? (
                                    <ChoiceChips label={tx('Gender')} options={GENDERS} value={gender} onChange={setGender} />
                                ) : (
                                    <View style={{ gap: 8 }}>
                                        {deps.map((d) => (
                                            <Pressable
                                                key={d.id}
                                                onPress={() => setDependant(dependant === d.id ? null : d.id)}
                                                style={{ flexDirection: 'row', alignItems: 'center', gap: 8, padding: 12, borderRadius: 14, borderWidth: 1.5, borderColor: dependant === d.id ? theme.primary : border }}
                                            >
                                                <Ionicons name={dependant === d.id ? 'radio-button-on' : 'radio-button-off'} size={18} color={dependant === d.id ? theme.primary : theme.textDark} />
                                                <Text style={{ flex: 1, color: theme.text, fontFamily: theme.font.semibold, fontSize: 14 }}>
                                                    {d.first_name} {d.last_name} · {String(d.relationship).toLowerCase()}
                                                </Text>
                                            </Pressable>
                                        ))}
                                        {!dependant ? (
                                            <>
                                                {deps.length ? <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>{tx('Or someone new:')}</Text> : null}
                                                {field(dFirst, setDFirst, tx("Patient first name"), { autoCapitalize: 'words' })}
                                                {field(dLast, setDLast, tx("Patient last name"), { autoCapitalize: 'words' })}
                                                <ChoiceChips label={tx('Gender')} options={GENDERS} value={dGender} onChange={setDGender} />
                                                <ChoiceChips label={tx('Relationship')} options={RELS} value={dRel} onChange={setDRel} />
                                            </>
                                        ) : null}
                                    </View>
                                )}
                                {!dobKnown ? field(age, (v) => setAge(v.replace(/[^0-9]/g, '')), tx("Age in years"), { keyboardType: 'number-pad' }) : null}
                                <ChoiceChips
                                    label={tx('Prescription')}
                                    options={[
                                        { value: 'ACUTE', label: tx('One course') },
                                        { value: 'REPEAT', label: tx('Repeat') },
                                    ]}
                                    value={nature}
                                    onChange={(v) => setNature(v as 'ACUTE' | 'REPEAT')}
                                />
                                <Pressable onPress={() => setUseAI((v) => !v)} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12, borderRadius: 14, backgroundColor: chipBg }}>
                                    <Ionicons name={useAI ? 'sparkles' : 'create-outline'} size={20} color={theme.primary} />
                                    <View style={{ flex: 1 }}>
                                        <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{useAI ? tx('AI reads it for you') : tx('You’ll type it in')}</Text>
                                        <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>
                                            {useAI ? tx('You check and approve every medicine. Tap to type it yourself instead.') : tx('Tap to let the AI draft it.')}
                                        </Text>
                                    </View>
                                    <Ionicons name={useAI ? 'toggle' : 'toggle-outline'} size={30} color={useAI ? theme.primary : theme.textDark} />
                                </Pressable>
                            </>
                        ) : null}
                    </View>
                ) : null}

                {error ? <Text style={{ color: C.danger, fontFamily: theme.font.medium, fontSize: 14 }}>{error}</Text> : null}
            </ScrollView>

            {/* Sticky action */}
            <View style={{ paddingHorizontal: 16, paddingTop: 10, paddingBottom: 10 + insets.bottom, borderTopWidth: 1, borderTopColor: divider, backgroundColor: theme.panel }}>
                <View style={{ maxWidth: 640, width: '100%', alignSelf: 'center', flexDirection: 'row', gap: 8 }}>
                    {step === 'SCAN' ? (
                        <>
                            {!pages.length ? <SheetButton label={tx('No photo — type it in')} variant="ghost" onPress={() => { setUseAI(false); setStep('PATIENT'); }} /> : null}
                            <SheetButton label={pages.length ? tx('Next: patient') : tx('Scan')} icon={pages.length ? 'arrow-forward' : 'scan-outline'} onPress={() => (pages.length ? setStep('PATIENT') : setCameraOpen(true))} grow />
                        </>
                    ) : (
                        <>
                            <SheetButton label={tx('Back')} variant="ghost" onPress={() => setStep('SCAN')} />
                            <SheetButton
                                label={useAI ? tx('Send & read with AI') : tx('Save & type it in')}
                                icon={useAI ? 'sparkles' : 'create-outline'}
                                onPress={() => void send()}
                                loading={saving}
                                loadingLabel={tx('Saving…')}
                                disabled={!found}
                                grow
                            />
                        </>
                    )}
                </View>
            </View>

            <PrescriptionCamera
                visible={cameraOpen && focused && !created}
                pages={pages}
                max={MAX_PAGES}
                onClose={() => setCameraOpen(false)}
                onDone={(p) => {
                    setPages(p);
                    setCameraOpen(false);
                    if (p.length) setStep('PATIENT');
                }}
            />

            {/* 3. Check: the AI draft (or typing it in), stock, quote */}
            <DigitizePrescriptionModal
                visible={!!created}
                prescription={created}
                onPrescriptionUpdated={setCreated}
                onClose={() => {
                    setCreated(null);
                    reset();
                    setCameraOpen(true); // next patient
                }}
            />
        </KeyboardAvoidingView>
    );
}

function Centered({ children }: { children: React.ReactNode }) {
    const { theme } = useListTokens();
    return <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 16, padding: 24, backgroundColor: theme.background }}>{children}</View>;
}

function Message({ icon, text }: { icon: React.ComponentProps<typeof Ionicons>['name']; text: string }) {
    const { theme } = useListTokens();
    return (
        <View style={{ alignItems: 'center', gap: 10, maxWidth: 420 }}>
            <Ionicons name={icon} size={40} color={theme.textDark} />
            <Text style={{ color: theme.text, fontFamily: theme.font.medium, fontSize: 15, textAlign: 'center' }}>{text}</Text>
        </View>
    );
}
