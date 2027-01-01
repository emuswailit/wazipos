// components/staff/ExpressStaff.tsx
//
// Express "add a person" for a business's super admin (WaziPOS admins: for any business).
// Best on a phone — the camera takes both sides of the ID and a face photo, cropped there.
//
//   1. Who: employee, or for saccos / transport companies: staff, bodaboda rider, member.
//   2. ID: Kenya — the national ID is checked with IPRS (KES 50 from the business's tokens);
//      the admin compares the names, gender and date of birth with the card in hand.
//      WaziPOS admins may instead type a passport's details (international people).
//   3. Photos, phone (+254 default) and email, and where they fit (roles, job…).
//   Bodaboda riders have their own short steps, with a motorcycle and a wallet: RiderForm.tsx
//   (/addStaff?category=BODABODA opens it directly).
//   4. The person reads the SMS code; the admin enters it -> the account is created with the
//      IPRS names, the person is placed, and a password is SMSed. A link is emailed;
//      opening it sends a NEW password by SMS and email.

import { C } from '@/utils/looks';
import { SearchBar } from '@/components/common/SearchBar';
import expressStaffApi, {
    errorText, isOk, jobLabel, setExpressNetworkMode, showPhone,
    type ExpressCategory, type ExpressOnboarding, type ExpressOptions, type ExpressPhotos,
} from '@/api/expressStaffApi';
import { CustomTextField } from '@/components/common/CustomTextField';
import { DateField } from '@/components/common/DateField';
import { pickImage, takePhoto, type PickedImage } from '@/components/common/imagePicker';
import { AdminBadgePill, SegmentedControl, SheetButton, useListTokens } from '@/components/common/listScreen';
import { Pressable } from '@/components/common/StablePressable';
import { Chip, Notice, Row } from '@/components/salons/shared';
import { Ionicons } from '@expo/vector-icons';
import { RiderForm } from '@/components/staff/RiderForm';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import React, { useCallback, useMemo, useState } from 'react';
import { ActivityIndicator, Image, Platform, ScrollView, Switch, Text, useWindowDimensions, View } from 'react-native';
import { PASSPORTS_ACCEPTED } from '@/utils/idPolicy';
import { t as tx } from '@/utils/i18n';

type Tab = 'ADD' | 'PENDING' | 'DONE';
type Stage = 'FORM' | 'CODE' | 'DONE';

const today = () => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export default function ExpressStaff({ network = false }: { network?: boolean } = {}) {
    // Agent network: add to the caller's super agent (expressStaffApi network mode).
    React.useLayoutEffect(() => {
        setExpressNetworkMode(network);
        return () => setExpressNetworkMode(false);
    }, [network]);
    const { theme } = useListTokens();
    const { width } = useWindowDimensions();
    const [entity, setEntity] = useState<{ id: string; title: string } | null>(null);
    const [opts, setOpts] = useState<ExpressOptions | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [tab, setTab] = useState<Tab>('ADD');
    const [resume, setResume] = useState<ExpressOnboarding | null>(null);
    const [formKey, setFormKey] = useState(0);

    const load = useCallback(async (entityId?: string) => {
        const res: any = await expressStaffApi.options(entityId).catch(() => null);
        if (isOk(res)) {
            setOpts(res.data.options);
            setError(null);
        } else setError(errorText(res, tx("Could not load the form.")));
    }, []);
    useFocusEffect(
        useCallback(() => {
            void load(entity?.id);
        }, [load, entity?.id]),
    );

    const pending = (opts?.onboardings ?? []).filter((o) => ['ID_CHECKED', 'PHONE_PENDING', 'EMAIL_PENDING'].includes(o.status));
    const done = (opts?.onboardings ?? []).filter((o) => o.status === 'COMPLETE');
    const desktopWeb = Platform.OS === 'web' && width >= 900;

    return (
        <ScrollView style={{ flex: 1, backgroundColor: theme.background }} contentContainerStyle={{ padding: 14, gap: 12, maxWidth: 760, width: '100%', alignSelf: 'center' }} keyboardShouldPersistTaps="handled">
            <View>
                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 22 }}>{tx('Add a person')}</Text>
                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 14 }}>
                    {opts ? tx('To {title}. ', { title: opts.entity.title }) : ''}{tx('ID check, photos and a code from their phone — they become a WaziPOS user and join your team in one go.')}
                </Text>
            </View>
            {desktopWeb ? <Notice tone="info" text={tx('Easier on your phone: open WaziPOS there to take the ID and face photos with the camera and crop them.')} /> : null}

            {opts?.platform_admin ? <EntityPicker value={entity} onChange={(e) => { setEntity(e); setOpts(null); setResume(null); setFormKey((k) => k + 1); }} /> : null}
            {error ? <Notice text={error} /> : null}
            {!opts && !error ? <ActivityIndicator color={theme.primary} /> : null}

            {opts ? (
                <>
                    <SegmentedControl<Tab>
                        variant="mobile"
                        value={tab}
                        onChange={setTab}
                        options={[
                            { key: 'ADD', label: tx('Add') },
                            { key: 'PENDING', label: tx('In progress{value}', { value: pending.length ? ` · ${pending.length}` : '' }) },
                            { key: 'DONE', label: tx('Added{value}', { value: done.length ? ` · ${done.length}` : '' }) },
                        ]}
                    />
                    {tab === 'ADD' ? (
                        <AddPerson
                            key={`${formKey}-${resume?.id ?? 'new'}`}
                            opts={opts}
                            entityId={entity?.id}
                            resume={resume}
                            onChanged={() => void load(entity?.id)}
                            onReset={() => { setResume(null); setFormKey((k) => k + 1); }}
                        />
                    ) : null}
                    {tab === 'PENDING' ? (
                        <OnboardingList
                            items={pending}
                            empty={tx("Nobody is half-way through.")}
                            entityId={entity?.id}
                            onResume={(o) => { setResume(o); setTab('ADD'); }}
                            onChanged={() => void load(entity?.id)}
                        />
                    ) : null}
                    {tab === 'DONE' ? <OnboardingList items={done} empty={tx("Nobody added this way yet.")} entityId={entity?.id} onChanged={() => void load(entity?.id)} /> : null}
                </>
            ) : null}
        </ScrollView>
    );
}

// ---------------------------------------------------------------- WaziPOS admins: which business

function EntityPicker({ value, onChange }: { value: { id: string; title: string } | null; onChange: (e: { id: string; title: string } | null) => void }) {
    const { theme, border } = useListTokens();
    const [q, setQ] = useState('');
    const [found, setFound] = useState<{ id: string; title: string; entity_type: string }[]>([]);
    const [busy, setBusy] = useState(false);
    const search = async () => {
        setBusy(true);
        const res: any = await expressStaffApi.searchEntities(q).catch(() => null);
        setBusy(false);
        setFound(isOk(res) ? res.data.entities : []);
    };
    return (
        <View style={{ gap: 8, padding: 12, borderRadius: 14, borderWidth: 1, borderColor: border, backgroundColor: theme.panel }}>
            <Text style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 14 }}>{tx('WaziPOS admin — add to which business?')}</Text>
            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>
                {value ? tx('Adding to {title}.', { title: value.title }) : tx('Adding to your own business. Search to pick another (manufacturers are added here).')}
            </Text>
            <View style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-end' }}>
                <View style={{ flex: 1 }}>
                    <SearchBar value={q} onChangeText={setQ} onSubmit={() => search()} placeholder={tx('Search businesses')} grow={false} />
                </View>
                <SheetButton label={tx('Find')} icon="search" onPress={search} loading={busy} loadingLabel="…" />
            </View>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                {value ? <Chip label={tx('My own business')} onPress={() => onChange(null)} icon="arrow-undo-outline" /> : null}
                {found.map((e) => (
                    <Chip key={e.id} label={`${e.title} · ${e.entity_type}`} active={value?.id === e.id} onPress={() => onChange({ id: e.id, title: e.title })} />
                ))}
            </View>
        </View>
    );
}

// ---------------------------------------------------------------- the form

function Section({ n, title, children, hint }: { n: number; title: string; hint?: string; children: React.ReactNode }) {
    const { theme, border } = useListTokens();
    return (
        <View style={{ gap: 10, padding: 14, borderRadius: 16, borderWidth: 1, borderColor: border, backgroundColor: theme.panel }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <View style={{ width: 24, height: 24, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.primary }}>
                    <Text style={{ color: '#fff', fontFamily: theme.font.bold, fontSize: 13 }}>{n}</Text>
                </View>
                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15, flex: 1 }}>{title}</Text>
            </View>
            {hint ? <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5 }}>{hint}</Text> : null}
            {children}
        </View>
    );
}

function Tick({ value, onChange, label }: { value: boolean; onChange: (v: boolean) => void; label: string }) {
    const { theme } = useListTokens();
    return (
        <Pressable onPress={() => onChange(!value)} style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <Ionicons name={value ? 'checkbox' : 'square-outline'} size={22} color={value ? theme.primary : theme.textDark} />
            <Text style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 14.5, flex: 1 }}>{label}</Text>
        </Pressable>
    );
}

function PhotoSlot({ label, hint, value, onChange, aspect, facing, existing }: {
    label: string; hint: string; value: PickedImage | null; onChange: (p: PickedImage | null) => void;
    aspect: [number, number]; facing: 'front' | 'back'; existing?: string | null;
}) {
    const { theme, border } = useListTokens();
    const uri = value?.uri ?? existing ?? null;
    const shoot = async () => {
        const p = await takePhoto({ aspect, facing }).catch(() => null);
        if (p) onChange(p);
    };
    const gallery = async () => {
        const p = await pickImage({ aspect, allowsEditing: true }).catch(() => null);
        if (p) onChange(p);
    };
    return (
        <View style={{ flex: 1, minWidth: 150, gap: 6 }}>
            <Pressable onPress={shoot} style={{ aspectRatio: aspect[0] / aspect[1], borderRadius: 12, borderWidth: 1, borderStyle: uri ? 'solid' : 'dashed', borderColor: uri ? theme.primary : border, overflow: 'hidden', alignItems: 'center', justifyContent: 'center', backgroundColor: `${theme.primary}0d` }}>
                {uri ? (
                    <Image source={{ uri }} style={{ width: '100%', height: '100%' }} resizeMode="cover" />
                ) : (
                    <View style={{ alignItems: 'center', gap: 4, padding: 8 }}>
                        <Ionicons name="camera-outline" size={26} color={theme.primary} />
                        <Text style={{ color: theme.primary, fontFamily: theme.font.semibold, fontSize: 13, textAlign: 'center' }}>{tx('Take photo')}</Text>
                    </View>
                )}
            </Pressable>
            <Text style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 14 }}>{label}{uri ? ' ✓' : ''}</Text>
            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>{hint}</Text>
            <View style={{ flexDirection: 'row', gap: 12 }}>
                {uri ? <Text onPress={shoot} style={{ color: theme.primary, fontFamily: theme.font.semibold, fontSize: 13 }}>{tx('Retake')}</Text> : null}
                <Text onPress={gallery} style={{ color: theme.textDark, fontFamily: theme.font.semibold, fontSize: 13 }}>{tx('From gallery')}</Text>
            </View>
        </View>
    );
}

function AddPerson({ opts, entityId, resume, onChanged, onReset }: {
    opts: ExpressOptions; entityId?: string; resume: ExpressOnboarding | null; onChanged: () => void; onReset: () => void;
}) {
    const { theme, border } = useListTokens();
    const transport = opts.entity.transport;
    const kenyan = opts.entity.kenyan;
    const router = useRouter();
    // The menu and the Transport console link straight to the rider form.
    const asked = useLocalSearchParams<{ category?: string }>().category;
    const riders = opts.categories.some((c) => c.value === 'BODABODA');
    const [category, setCategory] = useState<ExpressCategory>(resume?.category ?? (asked === 'BODABODA' && riders ? 'BODABODA' : opts.categories[0]?.value ?? 'EMPLOYEE'));
    const [idType, setIdType] = useState<'NationalId' | 'Passport'>(resume?.identifier_type ?? (kenyan || !PASSPORTS_ACCEPTED ? 'NationalId' : 'Passport'));
    const [idNumber, setIdNumber] = useState(resume?.identifier_number ?? '');
    const [checked, setChecked] = useState<ExpressOnboarding | null>(resume && resume.iprs_checked ? resume : null);
    const [checking, setChecking] = useState(false);
    const [match, setMatch] = useState(false);
    const [names, setNames] = useState({ first: resume?.first_name ?? '', middle: resume?.middle_name ?? '', last: resume?.last_name ?? '', gender: resume?.gender ?? '', dob: resume?.date_of_birth ?? '' });
    const [photos, setPhotos] = useState<ExpressPhotos>({});
    const [dial, setDial] = useState(resume?.dial_code || opts.default_dial || '254');
    const [phone, setPhone] = useState(resume?.phone ? resume.phone.replace(new RegExp(`^${resume.dial_code}`), '') : '');
    const [email, setEmail] = useState(resume?.email ?? '');
    const p0 = resume?.placement ?? {};
    const [roles, setRoles] = useState<string[]>(p0.roles ?? []);
    const [designation, setDesignation] = useState<string | null>(p0.designation ?? null);
    const [branch, setBranch] = useState<string | null>(p0.branch ?? null);
    const [canDeliver, setCanDeliver] = useState(!!p0.can_deliver);
    const [bookable, setBookable] = useState(p0.bookable ?? !!opts.entity.bookings);
    const [commission, setCommission] = useState(p0.commission_pct ? String(Number(p0.commission_pct)) : '0');
    const [hireDate, setHireDate] = useState(p0.hire_date ?? today());
    const [job, setJob] = useState(p0.personnel_type ?? '');
    const [tenure, setTenure] = useState(p0.tenure ?? '');
    const [retireDate, setRetireDate] = useState(p0.retire_date ?? '');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [current, setCurrent] = useState<ExpressOnboarding | null>(resume && resume.status !== 'ID_CHECKED' ? resume : null);
    const stage: Stage = !current ? 'FORM' : current.status === 'PHONE_PENDING' ? 'CODE' : 'DONE';

    const iprsMode = kenyan && idType === 'NationalId' && opts.iprs_on !== false;
    const employee = category === 'EMPLOYEE' || category === 'TRANSPORT_STAFF';
    const cost = Number(opts.iprs_cost || 0);
    const catInfo = opts.categories.find((c) => c.value === category);

    // The number on the ID photo differs from the typed one: only after looking again.
    const [differs, setDiffers] = useState(false);
    const [byEye, setByEye] = useState(false);

    const check = async () => {
        setChecking(true);
        setError(null);
        const res: any = await expressStaffApi.checkId(idNumber.trim(), category, entityId).catch(() => null);
        setChecking(false);
        if (isOk(res)) {
            setChecked(res.data.onboarding);
            setMatch(false);
            onChanged();
        } else setError(errorText(res, tx("The ID could not be checked.")));
    };

    const submit = async () => {
        setBusy(true);
        setError(null);
        const res: any = await expressStaffApi.submit(
            {
                onboarding: checked?.id,
                entity: entityId,
                category,
                confirm_match: match,
                confirm_number: byEye || undefined,
                identifier_type: idType,
                ...(iprsMode ? {} : { identifier_number: idNumber.trim(), first_name: names.first, middle_name: names.middle, last_name: names.last, gender: names.gender, date_of_birth: names.dob }),
                dial_code: dial,
                phone: phone.trim(),
                email: email.trim(),
                placement: { roles, designation, branch, can_deliver: canDeliver, bookable: opts.entity.bookings ? bookable : undefined, commission_pct: opts.entity.bookings && bookable ? commission || '0' : undefined, hire_date: hireDate, personnel_type: category === 'BODABODA' ? 'BODABODA' : job, tenure, retire_date: retireDate || undefined },
            },
            photos,
        ).catch(() => null);
        setBusy(false);
        if (isOk(res)) {
            setCurrent(res.data.onboarding);
            onChanged();
        } else {
            if (res?.data?.response_message === 'Document number differs') setDiffers(true);
            setError(errorText(res, tx("Could not send the code.")));
        }
    };

    if (stage === 'CODE' && current) return <CodeStep onb={current} entityId={entityId} onDone={(o) => { setCurrent(o); onChanged(); }} onCancel={() => { onChanged(); onReset(); }} />;
    if (stage === 'DONE' && current) return <DoneStep onb={current} entityId={entityId} onAnother={onReset} onChanged={(o) => { setCurrent(o); onChanged(); }} />;

    if (category === 'BODABODA' && opts.rider && !opts.rider.problem) {
        return (
            <RiderForm
                opts={opts}
                entityId={entityId}
                resume={resume?.category === 'BODABODA' ? resume : null}
                onChanged={onChanged}
                onSent={(o) => { setCurrent(o); onChanged(); }}
                onBack={!resume && opts.categories.length > 1 ? () => setCategory(opts.categories.find((c) => c.value !== 'BODABODA')!.value) : undefined}
            />
        );
    }

    const idReady = iprsMode ? !!checked : true;
    const toggle = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

    return (
        <View style={{ gap: 12 }}>
            {asked === 'BODABODA' && opts.rider?.problem ? (
                <View style={{ gap: 8 }}>
                    <Notice tone="info" text={opts.rider.problem} />
                    {opts.platform_admin ? null : <SheetButton label={tx('Open sacco settings')} icon="settings-outline" variant="secondary" onPress={() => router.push('/saccoConsole?tab=settings' as any)} />}
                </View>
            ) : null}
            {transport ? (
                <Section n={1} title={tx('Who are you adding?')} hint={tx('Staff are on your payroll and get staff access. Bodaboda riders and members ride or invest under your sacco but are not employees — they\'re registered as sacco personnel only.')}>
                    <View style={{ gap: 8 }}>
                        {opts.categories.map((c) => (
                            <Pressable key={c.value} onPress={() => { setCategory(c.value); setJob(''); }} style={{ flexDirection: 'row', gap: 10, alignItems: 'center', padding: 12, borderRadius: 12, borderWidth: 1, borderColor: category === c.value ? theme.primary : border, backgroundColor: category === c.value ? `${theme.primary}10` : 'transparent' }}>
                                <Ionicons name={c.value === 'BODABODA' ? 'bicycle-outline' : c.value === 'MEMBER' ? 'people-outline' : 'id-card-outline'} size={20} color={category === c.value ? theme.primary : theme.textDark} />
                                <View style={{ flex: 1 }}>
                                    <Text style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 14 }}>{c.title}</Text>
                                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>{c.hint}</Text>
                                </View>
                                {c.employee ? <AdminBadgePill badge={{ label: tx('Employee'), tone: 'info' } as any} /> : null}
                            </Pressable>
                        ))}
                    </View>
                </Section>
            ) : null}

            <Section n={transport ? 2 : 1} title={tx('Their ID')} hint={iprsMode ? tx('We check the national ID with IPRS{value}. Compare what comes back with the card in your hand.', { value: cost > 0 ? ` (KES ${cost} from your WaziPOS tokens per check)` : '' }) : tx('Type the details exactly as they are on the passport / ID.')}>
                {opts.international ? (
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                        {kenyan ? <Chip label={tx('Kenyan national ID')} active={idType === 'NationalId'} onPress={() => { setIdType('NationalId'); setChecked(null); }} /> : null}
                        {PASSPORTS_ACCEPTED ? <Chip label={tx('Passport (international)')} active={idType === 'Passport'} onPress={() => { setIdType('Passport'); setChecked(null); }} /> : null}
                    </View>
                ) : null}
                <View style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-end' }}>
                    <View style={{ flex: 1 }}>
                        <CustomTextField label={iprsMode ? tx('National ID number') : tx('ID / passport number')} required value={idNumber} onChangeText={(v) => { setIdNumber(v); setDiffers(false); setByEye(false); if (checked && v.trim() !== checked.identifier_number) setChecked(null); }} keyboardType={iprsMode ? 'number-pad' : 'default'} autoCapitalize="characters" />
                    </View>
                    {iprsMode ? <SheetButton label={checked ? tx('Checked') : tx('Check')} icon="shield-checkmark-outline" onPress={check} loading={checking} loadingLabel={tx('Checking…')} disabled={idNumber.trim().length < 6} /> : null}
                </View>
                {iprsMode && checked ? (
                    <View style={{ gap: 6, padding: 12, borderRadius: 12, backgroundColor: C.a(C.strong, 0.1) }}>
                        <Text style={{ color: C.strong, fontFamily: theme.font.bold, fontSize: 14 }}>
                            {checked.existing?.iprs_verified ? tx('Already verified on WaziPOS') : tx('Found in IPRS')}{checked.reused ? tx(' (checked earlier)') : ''}
                        </Text>
                        <Row label={tx('Names')} value={checked.names || '—'} bold />
                        <Row label={tx('Gender')} value={checked.gender || '—'} />
                        <Row label={tx('Date of birth')} value={checked.date_of_birth || '—'} />
                        <Row label={tx('ID number')} value={checked.identifier_number} />
                        {checked.existing ? <Notice tone="info" text={tx('{names} already has a WaziPOS account ({filter}). They\'ll be added with their own account and keep their password.', { names: checked.existing.names, filter: [checked.existing.phone, checked.existing.email].filter(Boolean).join(', ') })} /> : null}
                        <Tick value={match} onChange={setMatch} label={tx('These details match the ID card in my hand')} />
                    </View>
                ) : null}
                {!iprsMode ? (
                    <View style={{ gap: 8 }}>
                        <CustomTextField label={tx('First name')} required value={names.first} onChangeText={(v) => setNames((n) => ({ ...n, first: v }))} />
                        <CustomTextField label={tx('Middle name')} value={names.middle} onChangeText={(v) => setNames((n) => ({ ...n, middle: v }))} />
                        <CustomTextField label={tx('Last name')} required value={names.last} onChangeText={(v) => setNames((n) => ({ ...n, last: v }))} />
                        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                            {['Female', 'Male', 'Other'].map((g) => <Chip key={g} label={g} active={names.gender === g} onPress={() => setNames((n) => ({ ...n, gender: g }))} />)}
                        </View>
                        <DateField label={tx('Date of birth')} value={names.dob} onChangeText={(v) => setNames((n) => ({ ...n, dob: v }))} />
                        <Tick value={match} onChange={setMatch} label={tx('The names match the document exactly')} />
                    </View>
                ) : null}
            </Section>

            {idReady ? (
                <>
                    <Section n={transport ? 3 : 2} title={tx('Photos')} hint={tx('Tap to open the camera. Fill the frame with the card; crop to its edges. The face photo: plain background, no hat or dark glasses.')}>
                        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
                            <PhotoSlot label={idType === 'Passport' ? tx('Photo page') : tx('Front of ID')} hint={idType === 'Passport' ? tx('The page with their photo and number') : tx('The side with the photo')} aspect={[8, 5]} facing="back" value={photos.id_front ?? null} existing={resume?.photos.id_front} onChange={(p) => setPhotos((x) => ({ ...x, id_front: p }))} />
                            <PhotoSlot label={idType === 'Passport' ? tx('Entry stamp or permit') : tx('Back of ID')} hint={idType === 'Passport' ? tx('The page with the Kenyan stamp, visa or permit') : tx('The side with the fingerprint')} aspect={[8, 5]} facing="back" value={photos.id_back ?? null} existing={resume?.photos.id_back} onChange={(p) => setPhotos((x) => ({ ...x, id_back: p }))} />
                            <PhotoSlot label={tx('Their photo')} hint={tx('Head and shoulders')} aspect={[1, 1]} facing="front" value={photos.photo ?? null} existing={resume?.photos.photo} onChange={(p) => setPhotos((x) => ({ ...x, photo: p }))} />
                        </View>
                        {differs ? <Tick value={byEye} onChange={setByEye} label={tx('I looked at the photo: the number on it is the one typed here')} /> : null}
                    </Section>

                    <Section n={transport ? 4 : 3} title={tx('Phone and email')} hint={tx('We SMS a code to this phone; they read it to you. Their passwords go to this phone and email.')}>
                        {opts.countries.length > 1 ? (
                            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
                                {opts.countries.map((c) => <Chip key={c.iso} label={`${c.iso} +${c.dial}`} active={dial === c.dial} onPress={() => setDial(c.dial)} />)}
                            </ScrollView>
                        ) : null}
                        <View style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-end' }}>
                            <View style={{ height: 44, paddingHorizontal: 12, borderRadius: 10, borderWidth: 1, borderColor: border, justifyContent: 'center', marginBottom: 2 }}>
                                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15 }}>+{dial}</Text>
                            </View>
                            <View style={{ flex: 1 }}>
                                <CustomTextField label={tx('Phone number')} required value={phone} onChangeText={setPhone} keyboardType="phone-pad" placeholder={dial === '254' ? '712 345 678' : tx('Number without the country code')} />
                            </View>
                        </View>
                        {!opts.international ? <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>{tx('Kenyan numbers only for now — WaziPOS admins add people from other countries.')}</Text> : null}
                        <CustomTextField label={tx('Email')} required value={email} onChangeText={setEmail} keyboardType="email-address" autoCapitalize="none" placeholder="name@example.com" />
                    </Section>

                    {category === 'NETWORK_AGENT' || category === 'FIELD_ASSISTANT' ? (
                        <Notice tone="info" text={category === 'NETWORK_AGENT' ? tx('They join your network as an agent. Approve them once their checks are done and their wallet is open.') : tx('They join as your field assistant and start once their checks are done and their wallet is open.')} />
                    ) : (
                    <Section n={transport ? 5 : 4} title={employee ? tx('Their job') : category === 'BODABODA' ? tx('Rider registration') : tx('Membership')}>
                        {category === 'TRANSPORT_STAFF' ? (
                            <>
                                <Text style={{ color: theme.textDark, fontFamily: theme.font.semibold, fontSize: 13.5 }}>{tx('Job')}</Text>
                                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                                    {opts.jobs.map((j) => <Chip key={j} label={jobLabel(j)} active={job === j} onPress={() => setJob(j)} />)}
                                </View>
                            </>
                        ) : null}
                        {category === 'MEMBER' ? (
                            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                                {opts.member_jobs.map((j) => <Chip key={j} label={jobLabel(j)} active={job === j} onPress={() => setJob(j)} />)}
                            </View>
                        ) : null}
                        {category !== 'EMPLOYEE' ? (
                            <>
                                <Text style={{ color: theme.textDark, fontFamily: theme.font.semibold, fontSize: 13.5 }}>{tx('Terms')}</Text>
                                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                                    {opts.tenures.map((t) => <Chip key={t} label={jobLabel(t)} active={(tenure || (category === 'TRANSPORT_STAFF' ? 'PERMANENT' : 'CONTRACTUAL')) === t} onPress={() => setTenure(t)} />)}
                                </View>
                            </>
                        ) : null}

                        <Text style={{ color: theme.textDark, fontFamily: theme.font.semibold, fontSize: 13.5 }}>
                            {tx('Roles — what they may do in WaziPOS')}{employee ? '' : tx(' (optional)')}
                        </Text>
                        {opts.roles.length ? (
                            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                                {opts.roles.map((r) => <Chip key={r.id} label={r.title} active={roles.includes(r.id)} onPress={() => setRoles((x) => toggle(x, r.id))} icon={roles.includes(r.id) ? 'checkmark' : undefined} />)}
                            </View>
                        ) : (
                            <Notice tone="info" text={tx('Your business has no staff roles yet. Ask WaziPOS support to set them up.')} />
                        )}

                        {employee && opts.designations.length ? (
                            <>
                                <Text style={{ color: theme.textDark, fontFamily: theme.font.semibold, fontSize: 13.5 }}>{tx('Designation (optional)')}</Text>
                                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                                    {opts.designations.map((d) => <Chip key={d.id} label={d.title} active={designation === d.id} onPress={() => setDesignation(designation === d.id ? null : d.id)} />)}
                                </View>
                            </>
                        ) : null}
                        {employee && opts.branches.length > 1 ? (
                            <>
                                <Text style={{ color: theme.textDark, fontFamily: theme.font.semibold, fontSize: 13.5 }}>{tx('Branch (optional)')}</Text>
                                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                                    {opts.branches.map((b) => <Chip key={b.id} label={b.title} active={branch === b.id} onPress={() => setBranch(branch === b.id ? null : b.id)} />)}
                                </View>
                            </>
                        ) : null}
                        {employee && opts.entity.bookings ? (
                            <View style={{ gap: 8 }}>
                                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                                    <View style={{ flex: 1 }}>
                                        <Text style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 14.5 }}>{tx('Takes bookings')}</Text>
                                        <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>{tx('Clients can book them; set their days and services later in Bookings → Services & hours.')}</Text>
                                    </View>
                                    <Switch value={bookable} onValueChange={setBookable} />
                                </View>
                                {bookable ? (
                                    <CustomTextField
                                        label={tx('Commission on services (%)')}
                                        hint={tx('Paid from each bill they attend to, to their own payout account once the visit is done. 0 = you pay them yourself.')}
                                        value={commission}
                                        onChangeText={(t) => setCommission(t.replace(/[^0-9.]/g, ''))}
                                        keyboardType="decimal-pad"
                                    />
                                ) : null}
                            </View>
                        ) : null}
                        {employee ? (
                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                                <Text style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 14.5, flex: 1 }}>{tx('Can make deliveries')}</Text>
                                <Switch value={canDeliver} onValueChange={setCanDeliver} />
                            </View>
                        ) : null}
                        <DateField label={tx('Starts on')} value={hireDate} onChangeText={setHireDate} />
                        {category !== 'EMPLOYEE' ? (
                            <DateField label={category === 'BODABODA' ? tx('Registration valid until (default 1 year)') : category === 'MEMBER' ? tx('Until (default 1 year)') : tx('Contract ends (default 5 years)')} value={retireDate} onChangeText={setRetireDate} />
                        ) : null}
                    </Section>
                    )}

                    {error ? <Notice text={error} /> : null}
                    <SheetButton
                        label={tx('Send code to +{dial} {phone}', { dial, phone: phone.trim() })}
                        icon="chatbubble-ellipses-outline"
                        onPress={submit}
                        loading={busy}
                        loadingLabel={tx('Sending…')}
                        disabled={!match || !phone.trim() || !email.trim()}
                    />
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13, textAlign: 'center' }}>
                        {tx('Nothing is created until they read the code back to you.')}{catInfo && !catInfo.employee ? tx(' They will not be added as an employee.') : ''}
                    </Text>
                </>
            ) : error ? <Notice text={error} /> : null}
        </View>
    );
}

// ---------------------------------------------------------------- the code

function CodeStep({ onb, entityId, onDone, onCancel }: { onb: ExpressOnboarding; entityId?: string; onDone: (o: ExpressOnboarding) => void; onCancel: () => void }) {
    const { theme, border } = useListTokens();
    const [code, setCode] = useState('');
    const [busy, setBusy] = useState<'confirm' | 'resend' | 'cancel' | null>(null);
    const [error, setError] = useState<string | null>(onb.sms_error ? `The SMS may not have gone: ${onb.sms_error}` : null);
    const [info, setInfo] = useState<string | null>(null);
    const [left, setLeft] = useState(onb.codes_left);
    const narrow = useWindowDimensions().width < 480;

    const confirm = async () => {
        setBusy('confirm');
        setError(null);
        const res: any = await expressStaffApi.confirmCode(onb.id, code.trim(), entityId).catch(() => null);
        setBusy(null);
        if (isOk(res)) onDone(res.data.onboarding);
        else setError(errorText(res, tx("The code could not be checked.")));
    };
    const resend = async () => {
        setBusy('resend');
        setError(null);
        const res: any = await expressStaffApi.resendCode(onb.id, entityId).catch(() => null);
        setBusy(null);
        if (isOk(res)) {
            setLeft(res.data.onboarding.codes_left);
            setInfo(tx('A new code was sent. The old one no longer works.'));
        } else setError(errorText(res, tx("Could not send a new code.")));
    };
    const cancel = async () => {
        setBusy('cancel');
        await expressStaffApi.cancel(onb.id, entityId).catch(() => null);
        setBusy(null);
        onCancel();
    };

    return (
        <View style={{ gap: 12, padding: 16, borderRadius: 16, borderWidth: 1, borderColor: border, backgroundColor: theme.panel }}>
            <Ionicons name="chatbubble-ellipses-outline" size={30} color={theme.primary} />
            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 18 }}>{tx('Ask')} {onb.first_name || tx('them')} {tx('to read the code')}</Text>
            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 14 }}>
                {tx('We sent a 6-digit code to {showPhone}. It works for 15 minutes. Reading it to you proves the phone is theirs and gives consent to SMS and calls.', { showPhone: showPhone(onb.phone) })}
            </Text>
            <CustomTextField label={tx('Code')} value={code} onChangeText={(v) => setCode(v.replace(/\D/g, '').slice(0, 6))} keyboardType="number-pad" placeholder="123456" autoFocus />
            {info ? <Notice tone="success" text={info} /> : null}
            {error ? <Notice text={error} /> : null}
            <SheetButton label={tx('Confirm and add')} icon="checkmark-circle-outline" onPress={confirm} loading={busy === 'confirm'} loadingLabel={tx('Adding…')} disabled={code.length !== 6} />
            <View style={{ flexDirection: narrow ? 'column' : 'row', gap: 8 }}>
                <SheetButton label={tx('Send again ({left} left)', { left })} variant="secondary" icon="refresh" onPress={resend} loading={busy === 'resend'} loadingLabel={tx('Sending…')} disabled={left <= 0} grow={!narrow} />
                <SheetButton label={tx('Cancel')} variant="ghost" onPress={cancel} loading={busy === 'cancel'} loadingLabel="…" grow={!narrow} />
            </View>
        </View>
    );
}

// ---------------------------------------------------------------- after the code

function DoneStep({ onb, entityId, onAnother, onChanged }: { onb: ExpressOnboarding; entityId?: string; onAnother: () => void; onChanged: (o: ExpressOnboarding) => void }) {
    const { theme, border } = useListTokens();
    const [busy, setBusy] = useState(false);
    const [msg, setMsg] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);
    const resend = async () => {
        setBusy(true);
        const res: any = await expressStaffApi.resendEmail(onb.id, entityId).catch(() => null);
        setBusy(false);
        if (isOk(res)) {
            onChanged(res.data.onboarding);
            setMsg({ tone: 'success', text: tx('The link was sent again.') });
        } else setMsg({ tone: 'danger', text: errorText(res, tx("Could not send the email.")) });
    };
    const complete = onb.status === 'COMPLETE';
    const narrow = useWindowDimensions().width < 480;
    return (
        <View style={{ gap: 12, padding: 16, borderRadius: 16, borderWidth: 1, borderColor: border, backgroundColor: theme.panel }}>
            <Ionicons name="checkmark-circle" size={34} color={C.strong} />
            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 18 }}>{onb.names} {complete ? tx('is all set') : tx('is added')}</Text>
            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 14 }}>{onb.category_label}{onb.placement?.role_titles?.length ? ` · ${onb.placement.role_titles.join(', ')}` : ''}</Text>
            <Steps onb={onb} />
            {onb.category === 'BODABODA' ? <RiderExtras onb={onb} entityId={entityId} onChanged={onChanged} /> : null}
            {!complete ? (
                <Notice tone="info" text={tx('Tell {value} to open their email ({email}), find “Confirm your email for WaziPOS” (check spam too) and tap Confirm. We then send a new password by SMS and email — the SMS one stops working.', { value: onb.first_name || tx('them'), email: onb.email })} />
            ) : null}
            {onb.notes ? <Notice text={onb.notes} /> : null}
            {msg ? <Notice tone={msg.tone} text={msg.text} /> : null}
            <View style={{ flexDirection: narrow ? 'column-reverse' : 'row', gap: 8 }}>
                {!complete ? <SheetButton label={tx('Email the link again')} variant="secondary" icon="mail-outline" onPress={resend} loading={busy} loadingLabel={tx('Sending…')} grow={!narrow} /> : null}
                <SheetButton label={onb.category === 'BODABODA' ? tx('Add another rider') : tx('Add another person')} icon="person-add-outline" onPress={onAnother} grow={!narrow} />
            </View>
        </View>
    );
}

/** A new rider's wallet and motorcycle. A wallet Jambopay hasn't opened yet can be tried again here. */
function RiderExtras({ onb, entityId, onChanged }: { onb: ExpressOnboarding; entityId?: string; onChanged: (o: ExpressOnboarding) => void }) {
    const { theme, border } = useListTokens();
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [wallet, setWallet] = useState(onb.wallet ?? null);
    const open = wallet?.status === 'OPEN';
    const retry = async () => {
        setBusy(true);
        setError(null);
        const res: any = await expressStaffApi.retryWallet(onb.id, entityId).catch(() => null);
        setBusy(false);
        if (isOk(res)) {
            setWallet(res.data.onboarding.wallet);
            onChanged(res.data.onboarding);
        } else setError(errorText(res, tx('The wallet could not be opened. Try again later.')));
    };
    // It usually opens within seconds of the code: look again once.
    const pending = wallet?.status === 'PENDING';
    React.useEffect(() => {
        if (!pending) return;
        const t = setTimeout(async () => {
            const res: any = await expressStaffApi.onboardings(entityId).catch(() => null);
            const mine = isOk(res) ? (res.data.onboardings ?? res.data.result ?? []).find((o: ExpressOnboarding) => o.id === onb.id) : null;
            if (mine?.wallet) setWallet(mine.wallet);
        }, 6000);
        return () => clearTimeout(t);
    }, [pending, entityId, onb.id]);
    const line = (icon: keyof typeof Ionicons.glyphMap, title: string, text: string, color: string) => (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <View style={{ width: 38, height: 38, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: `${color}1f` }}>
                <Ionicons name={icon} size={20} color={color} />
            </View>
            <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14.5 }}>{title}</Text>
                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>{text}</Text>
            </View>
        </View>
    );
    return (
        <View style={{ gap: 12, padding: 14, borderRadius: 16, borderWidth: 1, borderColor: border }}>
            {line(
                'wallet-outline',
                open ? tx('Their wallet is open') : wallet?.status === 'SUSPENDED' ? tx('Their wallet is suspended') : tx('Their wallet is being opened'),
                open ? tx('Account {account}', { account: wallet?.account ?? '' }) : wallet?.status === 'SUSPENDED' ? wallet.note || tx('Ask WaziPOS support.') : tx('This can take a few minutes. We keep trying, and they can work in the meantime.'),
                open ? C.strong : C.quiet,
            )}
            {onb.motorcycle
                ? line('bicycle-outline', onb.motorcycle.registration, onb.motorcycle.title || tx('Their motorcycle'), theme.primary)
                : line('bicycle-outline', tx('No motorcycle yet'), tx('Give them one under Transport → Vehicles.'), C.quiet)}
            {error ? <Notice text={error} /> : null}
            {pending ? <SheetButton label={tx('Try the wallet now')} variant="secondary" icon="refresh" onPress={retry} loading={busy} loadingLabel={tx('Opening…')} /> : null}
        </View>
    );
}

function Steps({ onb }: { onb: ExpressOnboarding }) {
    const { theme } = useListTokens();
    const rows: [string, boolean][] = useMemo(() => [
        [onb.iprs_checked ? tx("ID checked with IPRS") : tx("ID details typed in, with photos"), true],
        [tx("Phone confirmed with the code"), !!onb.phone_confirmed_at],
        [onb.existing_user ? tx("Kept their own password") : tx("Password sent by SMS"), onb.existing_user || !!onb.password_sms_at],
        ['Email confirmed', !!onb.email_confirmed_at],
        [onb.existing_user ? 'Done' : tx("New password sent by SMS and email"), onb.status === 'COMPLETE'],
    ], [onb]);
    return (
        <View style={{ gap: 6 }}>
            {rows.map(([label, ok]) => (
                <View key={label} style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
                    <Ionicons name={ok ? 'checkmark-circle' : 'ellipse-outline'} size={17} color={ok ? C.strong : theme.textDark} />
                    <Text style={{ color: ok ? theme.text : theme.textDark, fontFamily: theme.font.medium, fontSize: 14 }}>{label}</Text>
                </View>
            ))}
        </View>
    );
}

// ---------------------------------------------------------------- lists

function OnboardingList({ items, empty, entityId, onResume, onChanged }: {
    items: ExpressOnboarding[]; empty: string; entityId?: string; onResume?: (o: ExpressOnboarding) => void; onChanged: () => void;
}) {
    const { theme, border } = useListTokens();
    const [open, setOpen] = useState<string | null>(null);
    if (!items.length) return <Notice tone="info" text={empty} />;
    return (
        <View style={{ gap: 8 }}>
            {items.map((o) => (
                <View key={o.id} style={{ padding: 12, borderRadius: 14, borderWidth: 1, borderColor: border, backgroundColor: theme.panel, gap: 8 }}>
                    <Pressable onPress={() => setOpen(open === o.id ? null : o.id)} style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                        {o.photos.photo ? <Image source={{ uri: o.photos.photo }} style={{ width: 40, height: 40, borderRadius: 20 }} /> : <Ionicons name="person-circle-outline" size={40} color={theme.textDark} />}
                        <View style={{ flex: 1 }}>
                            <Text style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 14 }}>{o.names || o.identifier_number}</Text>
                            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>{[o.category_label, showPhone(o.phone)].filter(Boolean).join(' · ')}</Text>
                        </View>
                        <AdminBadgePill badge={{ label: o.status_label, tone: o.status === 'COMPLETE' ? 'success' : 'warning' } as any} />
                    </Pressable>
                    {open === o.id ? (
                        <View style={{ gap: 8 }}>
                            <Steps onb={o} />
                            {o.category === 'BODABODA' && o.wallet ? <RiderExtras onb={o} entityId={entityId} onChanged={onChanged} /> : null}
                            {o.status === 'ID_CHECKED' || o.status === 'PHONE_PENDING' ? (
                                <View style={{ flexDirection: 'row', gap: 8 }}>
                                    {onResume ? <SheetButton label={o.status === 'PHONE_PENDING' ? tx('Enter the code') : tx('Continue')} icon="arrow-forward" onPress={() => onResume(o)} grow /> : null}
                                    <SheetButton label={tx('Cancel')} variant="ghost" onPress={async () => { await expressStaffApi.cancel(o.id, entityId).catch(() => null); onChanged(); }} grow />
                                </View>
                            ) : null}
                            {o.status === 'EMAIL_PENDING' ? (
                                <SheetButton label={tx('Email the link again')} variant="secondary" icon="mail-outline" onPress={async () => { await expressStaffApi.resendEmail(o.id, entityId).catch(() => null); onChanged(); }} />
                            ) : null}
                        </View>
                    ) : null}
                </View>
            ))}
        </View>
    );
}
