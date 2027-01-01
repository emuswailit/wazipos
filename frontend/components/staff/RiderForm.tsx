// components/staff/RiderForm.tsx
//
// Add a bodaboda rider, one short step at a time (made for a phone, fine on a desktop):
//   ID         national ID checked with IPRS; WaziPOS admins may use a passport instead
//   Photos     front and back of the ID (passport: photo page, stamp or permit page) and a face
//              photo. The number on the front is read by AI and compared with the typed one
//   Phone      phone (the wallet opens on it) and email
//   Motorcycle none yet, one from the sacco's pool, or a new one
//   Check      everything on one card, then the code is sent
// The code and what follows are shared with the other people (ExpressStaff CodeStep / DoneStep):
// confirming it creates the user, then the rider, then the motorcycle, and opens the wallet.
// Backend: employees/express.py, employees/id_photos.py, transport/utils/rider_*.py.

import { C } from '@/utils/looks';
import expressStaffApi, {
    errorText, isOk, jobLabel,
    type ExpressOnboarding, type ExpressOptions, type ExpressPhotos, type IdPhotoCheck,
} from '@/api/expressStaffApi';
import { CustomTextField } from '@/components/common/CustomTextField';
import { DateField } from '@/components/common/DateField';
import { pickImage, takePhoto, type PickedImage } from '@/components/common/imagePicker';
import { SheetButton, useListTokens } from '@/components/common/listScreen';
import { webPointer } from '@/components/common/listScreen/tokens';
import { SearchBar } from '@/components/common/SearchBar';
import { Pressable } from '@/components/common/StablePressable';
import { Chip, Notice, Row } from '@/components/salons/shared';
import { LOGBOOK_FILE_NEEDED, LOGBOOK_NAME_NEEDED, LogbookFields } from '@/components/transport/LogbookFields';
import { t as tx, tr } from '@/utils/i18n';
import { Ionicons } from '@expo/vector-icons';
import React, { useRef, useState } from 'react';
import { ActivityIndicator, Image, ScrollView, Text, View } from 'react-native';

type StepKey = 'id' | 'photos' | 'phone' | 'bike' | 'check';
type BikeMode = 'NONE' | 'EXISTING' | 'NEW';
type IconName = keyof typeof Ionicons.glyphMap;

const STEPS: { key: StepKey; label: string }[] = [
    { key: 'id', label: 'ID' },
    { key: 'photos', label: 'Photos' },
    { key: 'phone', label: 'Phone' },
    { key: 'bike', label: 'Motorcycle' },
    { key: 'check', label: 'Check' },
];




const today = () => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export function RiderForm({ opts, entityId, resume, onChanged, onSent, onBack }: {
    opts: ExpressOptions;
    entityId?: string;
    resume: ExpressOnboarding | null;
    onChanged: () => void;
    /** The code is on its way: the shared code step takes over. */
    onSent: (o: ExpressOnboarding) => void;
    /** Pick another kind of person (only when there is another kind). */
    onBack?: () => void;
}) {
    const { theme, border } = useListTokens();
    const rider = opts.rider!;
    const kenyan = opts.entity.kenyan;
    const p0 = resume?.placement ?? {};

    const [step, setStep] = useState(0);
    const [passport, setPassport] = useState(resume?.identifier_type === 'Passport');
    const [idNumber, setIdNumber] = useState(resume?.identifier_number ?? '');
    const [checked, setChecked] = useState<ExpressOnboarding | null>(resume?.iprs_checked ? resume : null);
    const [match, setMatch] = useState(false);
    const [names, setNames] = useState({ first: resume?.first_name ?? '', middle: resume?.middle_name ?? '', last: resume?.last_name ?? '', gender: resume?.gender ?? '', dob: resume?.date_of_birth ?? '' });
    const [photos, setPhotos] = useState<ExpressPhotos>({});
    const [read, setRead] = useState<IdPhotoCheck | null>(resume?.id_check ?? null);
    const [reading, setReading] = useState(false);
    const [byEye, setByEye] = useState(false);
    const [phone, setPhone] = useState(resume?.phone ? resume.phone.replace(/^254/, '') : '');
    const [email, setEmail] = useState(resume?.email ?? '');
    const [bikeMode, setBikeMode] = useState<BikeMode>(p0.motorcycle?.mode ?? 'NONE');
    const [bikeId, setBikeId] = useState(p0.motorcycle?.vehicle ?? '');
    const [plate, setPlate] = useState(p0.motorcycle?.registration ?? '');
    const [bikeTitle, setBikeTitle] = useState(p0.motorcycle?.title ?? '');
    const [logbookName, setLogbookName] = useState(p0.motorcycle?.logbook_name ?? '');
    const [bikeQ, setBikeQ] = useState('');
    const [more, setMore] = useState(false);
    const [tenure, setTenure] = useState(p0.tenure || 'CONTRACTUAL');
    const [hireDate, setHireDate] = useState(p0.hire_date ?? today());
    const [retireDate, setRetireDate] = useState(p0.retire_date ?? '');
    const [roles, setRoles] = useState<string[]>(p0.roles ?? []);
    const [busy, setBusy] = useState<'check' | 'send' | null>(null);
    const [error, setError] = useState<string | null>(null);
    const lastRead = useRef(0);

    const iprs = kenyan && !passport && opts.iprs_on !== false;
    const number = idNumber.trim();
    const fullName = iprs ? checked?.names ?? '' : [names.first, names.middle, names.last].map((x) => x.trim()).filter(Boolean).join(' ');
    const has = { front: !!(photos.id_front || resume?.photos.id_front), back: !!(photos.id_back || resume?.photos.id_back), face: !!(photos.photo || resume?.photos.photo) };
    const bike = rider.motorcycles.find((m) => m.id === bikeId);

    const go = (n: number) => {
        setError(null);
        setStep(n);
    };

    const check = async () => {
        setBusy('check');
        setError(null);
        const res: any = await expressStaffApi.checkId(number, 'BODABODA', entityId).catch(() => null);
        setBusy(null);
        if (isOk(res)) {
            setChecked(res.data.onboarding);
            setMatch(false);
            onChanged();
        } else setError(errorText(res, tx('The ID could not be checked.')));
    };

    /** Read the number on the document photo; a slow or failed reading never blocks the form. */
    const readPhoto = async (front: PickedImage) => {
        setRead(null);
        setByEye(false);
        if (!rider.reads_id_photo) {
            setRead({ status: 'OFF', read: null });
            return;
        }
        const turn = ++lastRead.current;
        setReading(true);
        const res: any = await expressStaffApi.readIdPhoto(number, front, entityId).catch(() => null);
        if (turn !== lastRead.current) return; // a newer photo is being read
        setReading(false);
        setRead(isOk(res) ? res.data.id_check : { status: 'OFF', read: null });
    };

    const changeNumber = (v: string) => {
        setIdNumber(v);
        if (checked && v.trim() !== checked.identifier_number) setChecked(null);
        setMatch(false);
        lastRead.current += 1;
        setReading(false);
        setRead(null);
        setByEye(false);
    };

    /** Why this step can't be left yet; null = fine. */
    const problemOf = (key: StepKey): string | null => {
        if (key === 'id') {
            if (iprs && !checked) return tx('Check the ID number first.');
            if (!iprs && !(number && names.first.trim() && names.last.trim() && names.gender && names.dob)) return passport ? tx('Fill in the passport number, names, gender and date of birth.') : tx('Fill in the ID number, names, gender and date of birth.');
            if (!match) return tx('Confirm that the details match the document.');
        }
        if (key === 'photos') {
            if (!has.front || !has.back || !has.face) return tx('Take all three photos.');
            if (reading) return tx('Wait a moment: the number is being read.');
            if (read?.status === 'MISMATCH' && !byEye) return tx('The numbers differ. Take the photo again, correct the number, or confirm that you checked it.');
        }
        if (key === 'phone') {
            if (phone.replace(/\D/g, '').length < 9) return tx('Enter their phone number.');
            if (!/^\S+@\S+\.\S+$/.test(email.trim())) return tx('Enter their email address.');
        }
        if (key === 'bike') {
            if (bikeMode === 'EXISTING' && !bikeId) return tx('Pick the motorcycle they will ride.');
            if (bikeMode === 'NEW' && plate.replace(/\s/g, '').length < 5) return tx('Enter the number plate.');
            if (bikeMode === 'NEW' && !logbookName.trim()) return tr(LOGBOOK_NAME_NEEDED);
            if (bikeMode === 'NEW' && !photos.logbook && !resume?.has_logbook) return tr(LOGBOOK_FILE_NEEDED);
        }
        return null;
    };
    const current = STEPS[step].key;
    const next = () => {
        const problem = problemOf(current);
        if (problem) {
            setError(problem);
            return;
        }
        // A photo taken before the number was corrected: read it again against the new one.
        if (current === 'id' && photos.id_front && !read) void readPhoto(photos.id_front);
        go(step + 1);
    };

    const send = async () => {
        setBusy('send');
        setError(null);
        const res: any = await expressStaffApi.submit(
            {
                onboarding: checked?.id,
                entity: entityId,
                category: 'BODABODA',
                confirm_match: match,
                confirm_number: byEye || undefined,
                identifier_type: passport ? 'Passport' : 'NationalId',
                ...(iprs ? {} : { identifier_number: number, first_name: names.first.trim(), middle_name: names.middle.trim(), last_name: names.last.trim(), gender: names.gender, date_of_birth: names.dob }),
                dial_code: '254',
                phone: phone.trim(),
                email: email.trim(),
                placement: {
                    roles,
                    personnel_type: 'BODABODA',
                    tenure,
                    hire_date: hireDate,
                    retire_date: retireDate || undefined,
                    motorcycle: bikeMode === 'EXISTING' ? { mode: 'EXISTING', vehicle: bikeId } : bikeMode === 'NEW' ? { mode: 'NEW', registration: plate.trim(), title: bikeTitle.trim(), logbook_name: logbookName.trim() } : { mode: 'NONE' },
                },
            },
            bikeMode === 'NEW' ? photos : { ...photos, logbook: null },
        ).catch(() => null);
        setBusy(null);
        if (isOk(res)) {
            onSent(res.data.onboarding);
            return;
        }
        setError(errorText(res, tx('Could not send the code.')));
        if (res?.data?.response_message === 'Document number differs') {
            setRead({ status: 'MISMATCH', read: null });
            setStep(1);
        }
    };

    const bikeLine = bikeMode === 'EXISTING' ? [bike?.registration, bike?.title].filter(Boolean).join(' · ') : bikeMode === 'NEW' ? tx('{plate} (new)', { plate: plate.trim().toUpperCase() }) : tx('None yet');
    const numberLine =
        read?.status === 'MATCH' ? tx('Matches the photo') : byEye ? tx('Checked by you') : tx('Compare by eye');

    return (
        <View style={{ gap: 14 }}>
            {/* where we are */}
            <View style={{ gap: 10 }}>
                <View className="flex-row items-center" style={{ gap: 12 }}>
                    <View style={{ width: 44, height: 44, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: `${C.quiet}1f` }}>
                        <Ionicons name="bicycle-outline" size={24} color={C.quiet} />
                    </View>
                    <View style={{ flex: 1, minWidth: 0 }}>
                        <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 17 }}>{tx('Bodaboda rider')}</Text>
                        <Text numberOfLines={1} style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5 }}>
                            {fullName || tx('Under {title}', { title: opts.entity.title })}
                        </Text>
                    </View>
                    {onBack ? (
                        <Pressable onPress={onBack} hitSlop={10}>
                            <Text style={{ color: theme.primary, fontFamily: theme.font.bold, fontSize: 13.5 }}>{tx('Someone else')}</Text>
                        </Pressable>
                    ) : null}
                </View>
                <View className="flex-row" style={{ gap: 6 }}>
                    {STEPS.map((s, i) => (
                        <Pressable key={s.key} disabled={i >= step || !!busy} onPress={() => go(i)} style={{ flex: 1, gap: 6 }} accessibilityLabel={tx('Step {value} of {count}', { value: i + 1, count: STEPS.length })}>
                            <View style={{ height: 5, borderRadius: 3, backgroundColor: i <= step ? theme.primary : border }} />
                            <Text numberOfLines={1} style={{ color: i === step ? theme.primary : theme.textDark, fontFamily: theme.font.bold, fontSize: 12.5 }}>{tr(s.label)}</Text>
                        </Pressable>
                    ))}
                </View>
            </View>

            <View style={{ gap: 14, padding: 16, borderRadius: 20, borderWidth: 1, borderColor: border, backgroundColor: theme.panel }}>
                {current === 'id' ? (
                    <>
                        <Title title={passport ? tx('Their passport') : tx('Their national ID')} text={iprs ? tx('We look the number up in the national register. Compare what comes back with the card in your hand.') : passport ? tx('Type the details exactly as they are on the passport.') : tx('Type the details exactly as they are on the ID card.')} />
                        {rider.passports && kenyan ? (
                            <View className="flex-row" style={{ gap: 8 }}>
                                <Chip label={tx('National ID')} active={!passport} onPress={() => { setPassport(false); changeNumber(''); }} />
                                <Chip label={tx('Passport')} active={passport} onPress={() => { setPassport(true); setChecked(null); changeNumber(''); }} />
                            </View>
                        ) : null}
                        <CustomTextField label={passport ? tx('Passport number') : tx('National ID number')} required value={idNumber} onChangeText={changeNumber} keyboardType={passport ? 'default' : 'number-pad'} autoCapitalize="characters" placeholder={passport ? 'AB1234567' : '12345678'} />
                        {iprs && !checked ? (
                            <SheetButton label={tx('Check this ID')} icon="shield-checkmark-outline" onPress={check} loading={busy === 'check'} loadingLabel={tx('Checking…')} disabled={number.length < 6} />
                        ) : null}
                        {iprs && !checked && Number(opts.iprs_cost || 0) > 0 ? (
                            <Muted>{tx('Each check uses KES {cost} of your WaziPOS tokens.', { cost: Number(opts.iprs_cost) })}</Muted>
                        ) : null}
                        {iprs && checked ? (
                            <View style={{ gap: 7, padding: 14, borderRadius: 14, backgroundColor: `${C.strong}14` }}>
                                <View className="flex-row items-center" style={{ gap: 6 }}>
                                    <Ionicons name="shield-checkmark" size={16} color={C.strong} />
                                    <Text style={{ flex: 1, color: C.strong, fontFamily: theme.font.bold, fontSize: 14 }}>{checked.existing?.iprs_verified ? tx('Already verified on WaziPOS') : tx('Found in the national register')}</Text>
                                </View>
                                <Row label={tx('Names')} value={checked.names || '—'} bold />
                                <Row label={tx('Gender')} value={checked.gender || '—'} />
                                <Row label={tx('Date of birth')} value={checked.date_of_birth || '—'} />
                            </View>
                        ) : null}
                        {iprs && checked?.existing ? (
                            <Notice tone="info" text={tx('{names} already has a WaziPOS account. They keep it, with their own password, and become a rider too.', { names: checked.existing.names })} />
                        ) : null}
                        {!iprs ? (
                            <>
                                <CustomTextField label={tx('First name')} required value={names.first} onChangeText={(v) => setNames((n) => ({ ...n, first: v }))} autoCapitalize="words" />
                                <CustomTextField label={tx('Middle name')} value={names.middle} onChangeText={(v) => setNames((n) => ({ ...n, middle: v }))} autoCapitalize="words" />
                                <CustomTextField label={tx('Last name')} required value={names.last} onChangeText={(v) => setNames((n) => ({ ...n, last: v }))} autoCapitalize="words" />
                                <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                                    {['Female', 'Male', 'Other'].map((g) => <Chip key={g} label={tr(g)} active={names.gender === g} onPress={() => setNames((n) => ({ ...n, gender: g }))} />)}
                                </View>
                                <DateField label={tx('Date of birth')} required value={names.dob} onChangeText={(v) => setNames((n) => ({ ...n, dob: v }))} />
                            </>
                        ) : null}
                        {!iprs || checked ? <Tick value={match} onChange={setMatch} label={passport ? tx('These details match the passport in my hand') : tx('These details match the ID card in my hand')} /> : null}
                    </>
                ) : null}

                {current === 'photos' ? (
                    <>
                        <Title title={tx('Photos')} text={tx('Lay the document flat in good light and fill the frame. All four corners should show.')} />
                        <View className="flex-row flex-wrap" style={{ gap: 12 }}>
                            <Shot
                                wide
                                icon="card-outline"
                                label={passport ? tx('Photo page') : tx('Front of the ID')}
                                hint={passport ? tx('The page with their photo and number') : tx('The side with their photo')}
                                value={photos.id_front ?? null}
                                existing={resume?.photos.id_front}
                                onChange={(p) => { setPhotos((x) => ({ ...x, id_front: p })); void readPhoto(p); }}
                            />
                            <Shot
                                wide
                                icon="card-outline"
                                label={passport ? tx('Entry stamp or permit') : tx('Back of the ID')}
                                hint={passport ? tx('The page with the Kenyan stamp, visa or permit') : tx('The side with the fingerprint')}
                                value={photos.id_back ?? null}
                                existing={resume?.photos.id_back}
                                onChange={(p) => setPhotos((x) => ({ ...x, id_back: p }))}
                            />
                        </View>
                        {passport ? <Muted>{tx('To take hailing rides, their passport is also checked in Boda rides → Riders before they are approved.')}</Muted> : null}
                        <NumberCheck typed={number} check={read} reading={reading} byEye={byEye} onByEye={setByEye} onFixNumber={() => go(0)} />
                        <View style={{ height: 1, backgroundColor: border }} />
                        <View className="flex-row" style={{ gap: 14, alignItems: 'center' }}>
                            <View style={{ width: 128 }}>
                                <Shot icon="person-outline" label={tx('Their face')} value={photos.photo ?? null} existing={resume?.photos.photo} onChange={(p) => setPhotos((x) => ({ ...x, photo: p }))} />
                            </View>
                            <View style={{ flex: 1, minWidth: 0 }}>
                                <Muted>{tx('Head and shoulders, plain background, no hat or dark glasses. Passengers see this photo when they book a ride.')}</Muted>
                            </View>
                        </View>
                        {rider.reads_id_photo ? <Muted>{tx('The front photo is read by an AI service (Anthropic) to compare the number. Nothing else is sent.')}</Muted> : null}
                    </>
                ) : null}

                {current === 'phone' ? (
                    <>
                        <Title title={tx('Phone and email')} text={tx('Use their own phone. We send a code to it, and their WaziPOS wallet opens on it.')} />
                        <View className="flex-row" style={{ gap: 8, alignItems: 'flex-end' }}>
                            <View style={{ height: 44, paddingHorizontal: 12, borderRadius: 10, borderWidth: 1, borderColor: border, justifyContent: 'center', marginBottom: 2 }}>
                                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15 }}>+254</Text>
                            </View>
                            <View style={{ flex: 1 }}>
                                <CustomTextField label={tx('Phone number')} required value={phone} onChangeText={setPhone} keyboardType="phone-pad" placeholder="712 345 678" />
                            </View>
                        </View>
                        <CustomTextField label={tx('Email')} required value={email} onChangeText={setEmail} keyboardType="email-address" autoCapitalize="none" placeholder="name@example.com" />
                        <Point icon="wallet-outline" text={tx('The wallet is theirs, not the sacco’s. Ride money goes into it.')} />
                    </>
                ) : null}

                {current === 'bike' ? (
                    <>
                        <Title title={tx('Which motorcycle?')} text={tx('Optional. You can give them one later under Transport → Vehicles.')} />
                        <Choice icon="time-outline" on={bikeMode === 'NONE'} title={tx('None yet')} text={tx('Add the rider now, the motorcycle later')} onPress={() => setBikeMode('NONE')} />
                        <Choice
                            icon="layers-outline"
                            on={bikeMode === 'EXISTING'}
                            disabled={!rider.motorcycles.length}
                            title={tx("From the sacco's pool")}
                            text={rider.motorcycles.length ? tx('{count} without a rider', { count: rider.motorcycles.length }) : tx('No free motorcycles right now')}
                            onPress={() => setBikeMode('EXISTING')}
                        />
                        {bikeMode === 'EXISTING' ? (
                            <View style={{ gap: 8, paddingLeft: 4 }}>
                                {rider.motorcycles.length > 8 ? <SearchBar value={bikeQ} onChangeText={setBikeQ} placeholder={tx('Search by number plate')} grow={false} /> : null}
                                <ScrollView style={{ maxHeight: 220 }} nestedScrollEnabled keyboardShouldPersistTaps="handled">
                                    <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                                        {rider.motorcycles
                                            .filter((m) => `${m.registration} ${m.title ?? ''}`.toLowerCase().replace(/\s/g, '').includes(bikeQ.toLowerCase().replace(/\s/g, '')))
                                            .map((m) => <Chip key={m.id} label={[m.registration, m.title].filter(Boolean).join(' · ')} active={bikeId === m.id} onPress={() => setBikeId(m.id)} icon={bikeId === m.id ? 'checkmark' : undefined} />)}
                                    </View>
                                </ScrollView>
                            </View>
                        ) : null}
                        <Choice icon="add-circle-outline" on={bikeMode === 'NEW'} title={tx('A new motorcycle')} text={tx('Register it under the sacco with this rider')} onPress={() => setBikeMode('NEW')} />
                        {bikeMode === 'NEW' ? (
                            <View style={{ gap: 10, paddingLeft: 4 }}>
                                <CustomTextField label={tx('Number plate')} required value={plate} onChangeText={(v) => setPlate(v.toUpperCase())} autoCapitalize="characters" placeholder="KMFX 123A" />
                                <CustomTextField label={tx('Make or nickname')} value={bikeTitle} onChangeText={setBikeTitle} placeholder={tx('Optional: e.g. Boxer 150, red')} />
                                <LogbookFields name={logbookName} onName={setLogbookName} file={photos.logbook ?? null} onFile={(f) => setPhotos((x) => ({ ...x, logbook: f }))} existing={!!resume?.has_logbook} />
                            </View>
                        ) : null}
                        <Pressable onPress={() => setMore((v) => !v)} hitSlop={8} className="flex-row items-center self-start" style={{ gap: 4 }}>
                            <Ionicons name={more ? 'chevron-up' : 'chevron-down'} size={15} color={theme.primary} />
                            <Text style={{ color: theme.primary, fontFamily: theme.font.bold, fontSize: 13.5 }}>{tx('Dates, terms and roles')}</Text>
                        </Pressable>
                        {more ? (
                            <View style={{ gap: 10 }}>
                                <DateField label={tx('Starts on')} value={hireDate} onChangeText={setHireDate} />
                                <DateField label={tx('Registration valid until (default 1 year)')} value={retireDate} onChangeText={setRetireDate} />
                                <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                                    {opts.tenures.map((t) => <Chip key={t} label={tr(jobLabel(t))} active={tenure === t} onPress={() => setTenure(t)} />)}
                                </View>
                                {opts.roles.length ? (
                                    <>
                                        <Muted>{tx('Roles: only if they also work for the sacco in WaziPOS.')}</Muted>
                                        <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                                            {opts.roles.map((r) => <Chip key={r.id} label={r.title} active={roles.includes(r.id)} onPress={() => setRoles((x) => (x.includes(r.id) ? x.filter((i) => i !== r.id) : [...x, r.id]))} />)}
                                        </View>
                                    </>
                                ) : null}
                            </View>
                        ) : null}
                    </>
                ) : null}

                {current === 'check' ? (
                    <>
                        <View className="flex-row items-center" style={{ gap: 12 }}>
                            {photos.photo || resume?.photos.photo ? <Image source={{ uri: photos.photo?.uri ?? resume?.photos.photo ?? '' }} style={{ width: 56, height: 56, borderRadius: 28 }} /> : null}
                            <View style={{ flex: 1, minWidth: 0 }}>
                                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 17 }}>{fullName}</Text>
                                <Muted>{tx('Rider under {title}', { title: opts.entity.title })}</Muted>
                            </View>
                        </View>
                        <View style={{ borderWidth: 1, borderColor: border, borderRadius: 16, overflow: 'hidden' }}>
                            {([
                                [passport ? tx('Passport') : tx('National ID'), `${number} · ${numberLine}`, 0],
                                [tx('Photos'), tx('Document, both sides, and face'), 1],
                                [tx('Phone'), `+254 ${phone.trim().replace(/^(\+?254|0)/, '')}`, 2],
                                [tx('Email'), email.trim(), 2],
                                [tx('Motorcycle'), bikeLine, 3],
                                ...(bikeMode === 'NEW' ? [[tx('Logbook'), logbookName.trim(), 3]] : []),
                            ] as [string, string, number][]).map(([k, v, to], i) => (
                                <Pressable key={k} onPress={() => go(to)} className="flex-row items-center px-3.5 py-3" style={{ gap: 10, borderTopWidth: i ? 1 : 0, borderColor: border, ...webPointer }}>
                                    <Text style={{ width: 80, flexShrink: 0, color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5 }}>{k}</Text>
                                    <Text numberOfLines={2} style={{ flex: 1, minWidth: 0, color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{v}</Text>
                                    <Ionicons name="create-outline" size={15} color={theme.textDark} />
                                </Pressable>
                            ))}
                        </View>
                        <View style={{ gap: 8 }}>
                            <Muted>{tx('When they read the code back to you, WaziPOS:')}</Muted>
                            <Point icon="person-add-outline" text={checked?.existing ? tx('uses the account they already have') : tx('creates their account and texts them a password')} />
                            <Point icon="bicycle-outline" text={bikeMode === 'NONE' ? tx('registers them as a rider of the sacco') : tx('registers them as a rider, with the motorcycle')} />
                            <Point icon="wallet-outline" text={tx('opens their own WaziPOS wallet')} />
                        </View>
                    </>
                ) : null}
            </View>

            {error ? <Notice text={error} /> : null}
            <View className="flex-row" style={{ gap: 10 }}>
                {step ? <SheetButton label={tx('Back')} variant="secondary" icon="arrow-back" onPress={() => go(step - 1)} disabled={!!busy} grow /> : null}
                {current === 'check' ? (
                    <SheetButton label={tx('Send the code')} icon="chatbubble-ellipses-outline" onPress={send} loading={busy === 'send'} loadingLabel={tx('Sending…')} grow />
                ) : current === 'id' && iprs && !checked ? null : (
                    <SheetButton label={tx('Continue')} icon="arrow-forward" onPress={next} grow />
                )}
            </View>
            {current === 'check' ? <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13, textAlign: 'center' }}>{tx('Nothing is created until they read the code back to you.')}</Text> : null}
        </View>
    );
}

// ---------------------------------------------------------------- the number on the photo

export function NumberCheck({ typed, check, reading, byEye, onByEye, onFixNumber }: {
    typed: string; check: IdPhotoCheck | null; reading: boolean; byEye: boolean; onByEye: (v: boolean) => void; onFixNumber: () => void;
}) {
    const { theme } = useListTokens();
    if (!reading && !check) return null;
    const state = reading ? 'READING' : check!.status;
    const color = state === 'MATCH' ? C.strong : state === 'MISMATCH' ? C.danger : state === 'READING' ? theme.primary : C.quiet;
    const title =
        state === 'READING' ? tx('Reading the number…')
            : state === 'MATCH' ? tx('The number matches: {typed}', { typed })
                : state === 'MISMATCH' ? tx('The numbers differ')
                    : tx('Please compare the number yourself');
    const text =
        state === 'READING' ? tx('Comparing the photo with {typed}.', { typed })
            : state === 'MISMATCH' ? (check?.read ? tx('The photo shows {read}, but you typed {typed}.', { read: check.read, typed }) : tx('The number on the photo is not {typed}.', { typed }))
                : state === 'UNREADABLE' ? tx('The photo could not be read. Check that it shows {typed}, or take it again in better light.', { typed })
                    : state === 'OFF' ? tx('Check that the document shows {typed}.', { typed }) : null;
    return (
        <View style={{ gap: 10, padding: 14, borderRadius: 14, backgroundColor: `${color}14` }}>
            <View className="flex-row" style={{ gap: 10 }}>
                {state === 'READING' ? <ActivityIndicator size="small" color={color} /> : <Ionicons name={state === 'MATCH' ? 'checkmark-circle' : state === 'MISMATCH' ? 'alert-circle' : 'eye-outline'} size={20} color={color} />}
                <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14.5 }}>{title}</Text>
                    {text ? <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5 }}>{text}</Text> : null}
                </View>
            </View>
            {state === 'MISMATCH' ? (
                <>
                    <Pressable onPress={onFixNumber} hitSlop={6} className="self-start">
                        <Text style={{ color: theme.primary, fontFamily: theme.font.bold, fontSize: 13.5 }}>{tx('Correct the typed number')}</Text>
                    </Pressable>
                    <Tick value={byEye} onChange={onByEye} label={tx('I looked at the document myself: the number is {typed}', { typed })} />
                </>
            ) : null}
        </View>
    );
}

// ---------------------------------------------------------------- small parts

function Title({ title, text }: { title: string; text: string }) {
    const { theme } = useListTokens();
    return (
        <View style={{ gap: 3 }}>
            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 18, letterSpacing: -0.2 }}>{title}</Text>
            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 14 }}>{text}</Text>
        </View>
    );
}

function Muted({ children }: { children: React.ReactNode }) {
    const { theme } = useListTokens();
    return <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5 }}>{children}</Text>;
}

function Point({ icon, text }: { icon: IconName; text: string }) {
    const { theme } = useListTokens();
    return (
        <View className="flex-row items-center" style={{ gap: 10 }}>
            <Ionicons name={icon} size={18} color={theme.primary} />
            <Text style={{ flex: 1, color: theme.text, fontFamily: theme.font.medium, fontSize: 14 }}>{text}</Text>
        </View>
    );
}

function Tick({ value, onChange, label }: { value: boolean; onChange: (v: boolean) => void; label: string }) {
    const { theme } = useListTokens();
    return (
        <Pressable onPress={() => onChange(!value)} accessibilityRole="checkbox" accessibilityState={{ checked: value }} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44 }}>
            <Ionicons name={value ? 'checkbox' : 'square-outline'} size={24} color={value ? theme.primary : theme.textDark} />
            <Text style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 14.5, flex: 1 }}>{label}</Text>
        </Pressable>
    );
}

function Choice({ icon, title, text, on, disabled, onPress }: { icon: IconName; title: string; text: string; on: boolean; disabled?: boolean; onPress: () => void }) {
    const { theme, border } = useListTokens();
    return (
        <Pressable
            onPress={onPress}
            disabled={disabled}
            accessibilityRole="radio"
            accessibilityState={{ selected: on, disabled }}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 60, paddingHorizontal: 14, paddingVertical: 10, borderRadius: 16, borderWidth: 1.5, borderColor: on ? theme.primary : border, backgroundColor: on ? `${theme.primary}10` : 'transparent', opacity: disabled ? 0.5 : 1, ...webPointer }}
        >
            <Ionicons name={icon} size={22} color={on ? theme.primary : theme.textDark} />
            <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{title}</Text>
                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>{text}</Text>
            </View>
            <Ionicons name={on ? 'radio-button-on' : 'radio-button-off'} size={21} color={on ? theme.primary : theme.textDark} />
        </Pressable>
    );
}

/** One photo to take. Documents (wide) are kept whole; faces are cropped square. */
export function Shot({ label, hint, icon, wide, value, existing, onChange }: {
    label: string; hint?: string; icon: IconName; wide?: boolean; value: PickedImage | null; existing?: string | null; onChange: (p: PickedImage) => void;
}) {
    const { theme, border } = useListTokens();
    const uri = value?.uri ?? existing ?? null;
    const aspect: [number, number] = wide ? [8, 5] : [1, 1];
    const shoot = async () => {
        const p = await takePhoto({ aspect, facing: wide ? 'back' : 'front', whole: wide, quality: 0.85 }).catch(() => null);
        if (p) onChange(p);
    };
    const gallery = async () => {
        const p = await pickImage({ aspect, allowsEditing: true }).catch(() => null);
        if (p) onChange(p);
    };
    return (
        <View style={wide ? { flexGrow: 1, flexBasis: 220, gap: 6 } : { gap: 6 }}>
            <Pressable
                onPress={shoot}
                accessibilityRole="button"
                accessibilityLabel={uri ? tx('Take {label} again', { label }) : label}
                style={{ aspectRatio: aspect[0] / aspect[1], borderRadius: 16, borderWidth: 1.5, borderStyle: uri ? 'solid' : 'dashed', borderColor: uri ? C.strong : border, overflow: 'hidden', alignItems: 'center', justifyContent: 'center', backgroundColor: `${theme.primary}0d`, ...webPointer }}
            >
                {uri ? (
                    <>
                        <Image source={{ uri }} style={{ width: '100%', height: '100%' }} resizeMode={wide ? 'contain' : 'cover'} />
                        <View className="flex-row items-center" style={{ position: 'absolute', right: 8, bottom: 8, gap: 4, paddingHorizontal: 9, height: 28, borderRadius: 14, backgroundColor: 'rgba(15,23,42,0.72)' }}>
                            <Ionicons name="camera-reverse-outline" size={14} color="#fff" />
                            {wide ? <Text style={{ color: '#fff', fontFamily: theme.font.bold, fontSize: 13 }}>{tx('Retake')}</Text> : null}
                        </View>
                    </>
                ) : (
                    <View style={{ alignItems: 'center', gap: 6 }}>
                        <View style={{ width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: `${theme.primary}1a` }}>
                            <Ionicons name={icon} size={22} color={theme.primary} />
                        </View>
                        <Text style={{ color: theme.primary, fontFamily: theme.font.bold, fontSize: 13.5 }}>{tx('Take photo')}</Text>
                    </View>
                )}
            </Pressable>
            <View className="flex-row items-center" style={{ gap: 6 }}>
                <Text style={{ flex: 1, color: theme.text, fontFamily: theme.font.semibold, fontSize: 14 }}>{label}</Text>
                <Pressable onPress={gallery} hitSlop={10}>
                    <Text style={{ color: theme.primary, fontFamily: theme.font.semibold, fontSize: 13 }}>{tx('Gallery')}</Text>
                </Pressable>
            </View>
            {hint ? <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>{hint}</Text> : null}
        </View>
    );
}
