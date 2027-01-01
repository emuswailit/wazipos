// components/identity/IdentityVerify.tsx
//
// The identity gate, in two short screens (backend authentication/utils/iprs.py, id_documents.py):
//   1. Phone + national ID or passport number + photos. The number on the photo is compared with the
//      typed one. (While IPRS is on: the national ID is checked with it and the names come from it.)
//   2. The 6-digit code texted to the phone (skipped when it is already confirmed).
// Then a card with who they are.
//
// Used by Start selling (every new business owner) and by My Wallet for people who
// signed up with Google / Facebook (often straight from an advert) before they open
// a wallet. `onPassport` lets non-social users choose the passport route instead.

import { C } from '@/utils/looks';
import sellerApi, { type MyIdentity } from '@/api/sellerOnboardingApi';
import verifyApi from '@/api/verifyApi';
import { CustomTextField } from '@/components/common/CustomTextField';
import { pickImage, previewUri, type PickedImage } from '@/components/common/imagePicker';
import { SheetButton, useListTokens } from '@/components/common/listScreen';
import { Pressable } from '@/components/common/StablePressable';
import { Ionicons } from '@expo/vector-icons';
import { Formik } from 'formik';
import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Image, Text, TextInput, View } from 'react-native';
import * as Yup from 'yup';
import { ID_NUMBER } from '@/utils/idPolicy';
import { t as tx } from '@/utils/i18n';

const KE_PHONE = /^(?:\+?254|0)?(7|1)\d{8}$/;

export type IdKind = 'NationalId' | 'Passport';

const schemaFor = (kind: IdKind) => Yup.object({
    phone: Yup.string()
        .trim()
        .required('Enter your phone number')
        .test('ke', 'Enter a valid number, e.g. 0712345678', (v) => KE_PHONE.test(String(v || '').replace(/\s+/g, ''))),
    id_number: Yup.string()
        .trim()
        .uppercase()
        .required(kind === 'Passport' ? tx('Enter your passport number') : tx('Enter your national ID number'))
        .matches(ID_NUMBER[kind], kind === 'Passport' ? tx('As printed on the passport, e.g. AK0123456') : tx('Digits only, as printed on your ID')),
});

const ok = (res: any) => !!res?.ok && String(res?.data?.response_code) === '0';
const errorsOf = (res: any, fallback: string): string[] => {
    const errs = res?.data?.errors;
    if (Array.isArray(errs) && errs.length) return errs.map(String);
    return [res?.data?.response_message || res?.problem || fallback];
};

export default function IdentityVerify({
    purpose,
    onVerified,
    onPassport,
    continueLabel = 'Continue',
}: {
    /** Shown under the title, e.g. "to open your business". */
    purpose: string;
    onVerified: (identity: MyIdentity) => void;
    /** Non-social users only: switch to the passport form. */
    onPassport?: () => void;
    continueLabel?: string;
}) {
    const { theme, border } = useListTokens();
    const [identity, setIdentity] = useState<MyIdentity | null>(null);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [errors, setErrors] = useState<string[]>([]);
    const [note, setNote] = useState<string | null>(null);
    const [code, setCode] = useState('');
    const [busy, setBusy] = useState<'confirm' | 'resend' | null>(null);
    const [editing, setEditing] = useState(false);
    const [front, setFront] = useState<PickedImage | null>(null);
    const [back, setBack] = useState<PickedImage | null>(null);
    const [picked, setPicked] = useState<IdKind | null>(null);

    const load = useCallback(async () => {
        setLoadError(null);
        const res: any = await sellerApi.getIdentity().catch(() => null);
        if (ok(res)) setIdentity(res.data.identity);
        else setLoadError(errorsOf(res, 'Could not load your details.')[0]);
    }, []);
    useEffect(() => {
        void load();
    }, [load]);

    if (!identity) {
        return loadError ? (
            <View style={{ gap: 8 }}>
                <Text style={{ color: C.danger, fontFamily: theme.font.medium }}>{loadError}</Text>
                <SheetButton label={tx('Try again')} variant="secondary" onPress={() => void load()} />
            </View>
        ) : (
            <ActivityIndicator color={theme.primary} />
        );
    }

    const verified = identity.status === 'VERIFIED';
    const needPhotos = identity.missing.includes('id_photos');
    const iprs = identity.iprs_on !== false;
    const kind: IdKind = iprs ? 'NationalId' : picked ?? (identity.identifier_type === 'Passport' ? 'Passport' : 'NationalId');
    const passport = kind === 'Passport';
    const check = identity.number_check?.status;
    const stage: 'details' | 'code' | 'done' = !verified || editing || needPhotos || identity.missing.includes('iprs') ? 'details' : !identity.phone_verified ? 'code' : 'done';
    const sameKind = (identity.identifier_type ?? 'NationalId') === kind;
    const onFile = { front: (sameKind && identity.id_photos?.front) || null, back: (sameKind && identity.id_photos?.back) || null };

    const dots = (
        <View className="flex-row items-center" style={{ gap: 6 }}>
            {(['details', 'code', 'done'] as const).map((s, i) => {
                const idx = ['details', 'code', 'done'].indexOf(stage);
                return <View key={s} style={{ height: 6, borderRadius: 3, flex: 1, backgroundColor: i <= idx ? theme.primary : border }} />;
            })}
        </View>
    );

    /* ---------------- 1. phone + ID or passport, and its photos */
    if (stage === 'details') {
        return (
            <Formik
                key={kind}
                initialValues={{ phone: identity.phone ?? '', id_number: identity.identifier_type === kind ? identity.identifier_number ?? '' : '' }}
                validationSchema={schemaFor(kind)}
                onSubmit={async (v) => {
                    setErrors([]);
                    // Both sides are required: new photos, or the ones on file for the same ID.
                    // A passport needs its photo page; the stamp, visa or permit page is for those who have one.
                    const number = v.id_number.replace(/\s+/g, '').toUpperCase();
                    const sameId = number === (identity.identifier_number ?? '').toUpperCase() && identity.identifier_type === kind;
                    const lacking = [
                        !front && !(sameId && onFile.front) ? (passport ? tx('Add a photo of the passport page with your photo') : tx('Add a photo of the front of your ID')) : null,
                        !passport && !back && !(sameId && onFile.back) ? tx('Add a photo of the back of your ID') : null,
                    ].filter(Boolean) as string[];
                    if (lacking.length) {
                        setErrors(lacking);
                        return;
                    }
                    const res: any = await sellerApi.completeIdentity(v.phone.replace(/\s+/g, ''), number, { front, back }, kind).catch(() => null);
                    if (ok(res)) {
                        const id: MyIdentity = res.data.identity;
                        setIdentity(id);
                        setNote(id.note ?? null);
                        setEditing(false);
                        setFront(null);
                        setBack(null);
                        if (id.missing.length === 0) onVerified(id);
                    } else setErrors(res ? errorsOf(res, tx("We could not verify your ID.")) : ['Could not reach the server.']);
                }}
            >
                {(f) => (
                    <View style={{ gap: 14 }}>
                        {dots}
                        <Header
                            theme={theme}
                            icon="id-card-outline"
                            title={needPhotos && verified ? tx('Add photos of your ID') : tx('Verify it\'s you')}
                            text={
                                !iprs
                                    ? tx('Your phone, and your national ID or passport with photos of it, {purpose}.', { purpose })
                                    : needPhotos && verified
                                    ? tx('Your ID is verified. We also keep photos of both sides of it for our records.')
                                    : tx('Your phone, national ID and photos of it, {purpose}. We check the ID with IPRS, the national register, and use the names on it.', { purpose })
                            }
                        />
                        <CustomTextField name="phone" label={tx('Phone number')} required placeholder="0712345678" keyboardType="phone-pad" autoComplete="tel" />
                        {iprs ? null : (
                            <IdKindPicker
                                value={kind}
                                onChange={(k) => {
                                    setPicked(k);
                                    setErrors([]);
                                    setFront(null);
                                    setBack(null);
                                }}
                            />
                        )}
                        {check === 'MISMATCH' && sameKind ? (
                            <Errors
                                theme={theme}
                                errors={[
                                    identity.number_check?.read
                                        ? tx('The number on your photo looks like {read}, not {number}. Correct the number or take the photo again.', { read: identity.number_check.read, number: identity.identifier_number ?? '' })
                                        : tx('The number on your photo is different from the one you typed. Correct the number or take the photo again.'),
                                ]}
                            />
                        ) : null}
                        <CustomTextField
                            name="id_number"
                            label={passport ? tx('Passport number') : tx('National ID number')}
                            required
                            placeholder={passport ? 'e.g. AK0123456' : 'e.g. 12345678'}
                            keyboardType={passport ? 'default' : 'number-pad'}
                            autoCapitalize="characters"
                        />
                        <IdPhotos kind={kind} front={front} back={back} onFile={onFile} onFront={setFront} onBack={setBack} />
                        <Hint theme={theme} text={!iprs ? tx('Use clear photos with the whole number showing. We compare it with the number you typed, using an AI service (Anthropic) to read the photo.') : tx('Your first, middle and last name and gender will be updated to match your ID. Use clear photos with all the text readable.')} />
                        <Errors theme={theme} errors={errors} />
                        <SheetButton label={iprs ? tx('Verify my ID') : tx('Save and continue')} icon="shield-checkmark-outline" loading={f.isSubmitting} loadingLabel={iprs ? tx('Checking with IPRS…') : tx('Checking your photos…')} onPress={() => f.handleSubmit()} />
                        {onPassport && iprs ? (
                            <Pressable onPress={onPassport} hitSlop={8} style={{ alignSelf: 'center' }}>
                                <Text style={{ color: theme.primary, fontFamily: theme.font.bold, fontSize: 13.5 }}>{tx('I use a passport instead')}</Text>
                            </Pressable>
                        ) : null}
                        {verified ? (
                            <Pressable onPress={() => setEditing(false)} hitSlop={8} style={{ alignSelf: 'center' }}>
                                <Text style={{ color: theme.textDark, fontFamily: theme.font.bold, fontSize: 13.5 }}>{tx('Cancel')}</Text>
                            </Pressable>
                        ) : null}
                    </View>
                )}
            </Formik>
        );
    }

    const confirm = async () => {
        setBusy('confirm');
        setErrors([]);
        const res: any = await verifyApi.confirmPhone(code).catch(() => null);
        setBusy(null);
        if (!ok(res)) return setErrors(res ? errorsOf(res, 'That code did not work.') : ['Could not reach the server.']);
        const again: any = await sellerApi.getIdentity().catch(() => null);
        if (ok(again)) {
            const id: MyIdentity = again.data.identity;
            setIdentity(id);
            setNote(null);
            if (id.missing.length === 0) onVerified(id);
        }
    };
    const resend = async () => {
        setBusy('resend');
        setErrors([]);
        const res: any = await verifyApi.sendPhoneCode().catch(() => null);
        setBusy(null);
        if (ok(res)) setNote(tx("A new code is on its way to {phone}.", { phone: identity.phone }));
        else setErrors(res ? errorsOf(res, tx("The code could not be sent.")) : ['Could not reach the server.']);
    };

    return (
        <View style={{ gap: 14 }}>
            {dots}
            {/* the official identity */}
            <View className="flex-row items-center rounded-2xl p-3.5" style={{ gap: 12, backgroundColor: C.a(C.strong, 0.1), borderWidth: 1, borderColor: C.a(C.strong, 0.35) }}>
                <View className="w-11 h-11 rounded-full items-center justify-center" style={{ backgroundColor: C.primary }}>
                    <Ionicons name="shield-checkmark" size={22} color="#fff" />
                </View>
                <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
                    <Text style={{ color: C.strong, fontFamily: theme.font.bold, fontSize: 12.5, letterSpacing: 0.5 }}>{identity.checked_with_iprs || iprs ? tx('VERIFIED WITH IPRS') : check === 'MATCH' || check === 'BY_EYE' ? tx('ID NUMBER MATCHES THE PHOTO') : tx('ID RECEIVED')}</Text>
                    <Text numberOfLines={1} style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 16 }}>{identity.names}</Text>
                    <Text numberOfLines={1} style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>
                        {[(identity.identifier_type === 'Passport' ? tx('Passport') : tx('ID')) + ' ' + (identity.identifier_number ?? ''), identity.gender, identity.phone].filter(Boolean).join(' · ')}
                    </Text>
                </View>
                <Pressable onPress={() => setEditing(true)} hitSlop={8}>
                    <Text style={{ color: theme.primary, fontFamily: theme.font.bold, fontSize: 13 }}>{tx('Change')}</Text>
                </Pressable>
            </View>

            {stage === 'code' ? (
                <>
                    <Header theme={theme} icon="chatbox-ellipses-outline" title={tx('Confirm your phone')} text={tx('Enter the 6-digit code we texted to {phone}.', { phone: identity.phone })} />
                    <TextInput
                        value={code}
                        onChangeText={(t) => setCode(t.replace(/\D/g, '').slice(0, 6))}
                        placeholder="••••••"
                        placeholderTextColor={theme.textDark}
                        keyboardType="number-pad"
                        textContentType="oneTimeCode"
                        autoComplete="sms-otp"
                        maxLength={6}
                        style={{ height: 56, borderRadius: 14, borderWidth: 1.5, borderColor: code.length === 6 ? theme.primary : border, textAlign: 'center', color: theme.text, fontFamily: theme.font.bold, fontSize: 24, letterSpacing: 10, backgroundColor: theme.panel }}
                    />
                    {note ? <Hint theme={theme} text={note} /> : null}
                    <Errors theme={theme} errors={errors} />
                    <SheetButton label={tx('Confirm')} icon="checkmark-circle-outline" disabled={code.length < 4} loading={busy === 'confirm'} loadingLabel={tx('Checking…')} onPress={() => void confirm()} />
                    <Pressable onPress={() => void resend()} disabled={!!busy} hitSlop={8} style={{ alignSelf: 'center' }}>
                        <Text style={{ color: theme.primary, fontFamily: theme.font.bold, fontSize: 13.5 }}>{busy === 'resend' ? tx('Sending…') : tx('Text me a new code')}</Text>
                    </Pressable>
                </>
            ) : (
                <SheetButton label={continueLabel} icon="arrow-forward" onPress={() => onVerified(identity)} />
            )}
        </View>
    );
}

function Header({ theme, icon, title, text }: { theme: any; icon: React.ComponentProps<typeof Ionicons>['name']; title: string; text: string }) {
    return (
        <View className="flex-row" style={{ gap: 12 }}>
            <View className="w-10 h-10 rounded-xl items-center justify-center" style={{ backgroundColor: `${theme.primary}14` }}>
                <Ionicons name={icon} size={20} color={theme.primary} />
            </View>
            <View style={{ flex: 1, gap: 3 }}>
                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 17 }}>{title}</Text>
                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5, lineHeight: 18 }}>{text}</Text>
            </View>
        </View>
    );
}

/** National ID or passport. */
export function IdKindPicker({ value, onChange }: { value: IdKind; onChange: (k: IdKind) => void }) {
    const { theme, border } = useListTokens();
    return (
        <View className="flex-row" style={{ gap: 8 }}>
            {(['NationalId', 'Passport'] as const).map((k) => {
                const on = value === k;
                return (
                    <Pressable
                        key={k}
                        onPress={() => (on ? undefined : onChange(k))}
                        accessibilityRole="radio"
                        accessibilityState={{ checked: on }}
                        className="flex-1 flex-row items-center justify-center rounded-xl"
                        style={{ gap: 6, minHeight: 44, borderWidth: 1.5, borderColor: on ? theme.primary : border, backgroundColor: on ? `${theme.primary}12` : 'transparent' }}
                    >
                        <Ionicons name={k === 'Passport' ? 'book-outline' : 'card-outline'} size={17} color={on ? theme.primary : theme.textDark} />
                        <Text style={{ color: on ? theme.primary : theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{k === 'Passport' ? tx('Passport') : tx('National ID')}</Text>
                    </Pressable>
                );
            })}
        </View>
    );
}

/** Both sides of the ID, or a passport's photo page and (when they have one) its stamp, visa or permit page. */
export function IdPhotos({
    kind,
    front,
    back,
    onFile,
    onFront,
    onBack,
}: {
    kind: IdKind;
    front: PickedImage | null;
    back: PickedImage | null;
    onFile: { front: string | null; back: string | null };
    onFront: (p: PickedImage) => void;
    onBack: (p: PickedImage) => void;
}) {
    const { theme, border } = useListTokens();
    const passport = kind === 'Passport';
    return (
        <View style={{ gap: 6 }}>
            <View className="flex-row" style={{ gap: 10 }}>
                <PhotoSlot theme={theme} border={border} label={passport ? tx('Photo page') : tx('Front of ID')} picked={front} onFileUrl={onFile.front} onPick={onFront} />
                <PhotoSlot theme={theme} border={border} label={passport ? tx('Stamp or permit') : tx('Back of ID')} picked={back} onFileUrl={onFile.back} onPick={onBack} optional={passport} />
            </View>
            {passport ? (
                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>{tx('Add the page with the entry stamp, visa or permit if the passport has one.')}</Text>
            ) : null}
        </View>
    );
}

/** One side of the ID: tap to take or choose a photo; shows the new pick or the one on file. */
function PhotoSlot({ theme, border, label, picked, onFileUrl, onPick, optional }: { theme: any; border: string; label: string; picked: PickedImage | null; onFileUrl: string | null; onPick: (p: PickedImage) => void; optional?: boolean }) {
    const shown = picked ? previewUri(picked) : onFileUrl;
    const done = !!shown;
    return (
        <Pressable
            onPress={async () => {
                const p = await pickImage({ allowsEditing: false, quality: 0.8 });
                if (p) onPick(p);
            }}
            className="flex-1 rounded-2xl overflow-hidden"
            style={{ borderWidth: 1.5, borderStyle: done ? 'solid' : 'dashed', borderColor: done ? C.strong : border }}
        >
            <View className="items-center justify-center" style={{ height: 96, backgroundColor: `${theme.primary}0a` }}>
                {shown ? <Image source={{ uri: shown }} style={{ width: '100%', height: 96 }} resizeMode="cover" /> : <Ionicons name="camera-outline" size={26} color={theme.primary} />}
            </View>
            <View className="flex-row items-center px-2.5 py-2" style={{ gap: 6 }}>
                <Ionicons name={done ? 'checkmark-circle' : 'add-circle-outline'} size={15} color={done ? C.strong : theme.primary} />
                <Text numberOfLines={1} style={{ flex: 1, color: theme.text, fontFamily: theme.font.bold, fontSize: 13 }}>
                    {label}{optional ? '' : ' *'}
                </Text>
                {done ? <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12.5 }}>{tx('Change')}</Text> : null}
            </View>
        </Pressable>
    );
}

function Hint({ theme, text }: { theme: any; text: string }) {
    return (
        <View className="flex-row items-start rounded-xl px-3 py-2.5" style={{ gap: 8, backgroundColor: `${theme.primary}0d` }}>
            <Ionicons name="information-circle-outline" size={16} color={theme.primary} style={{ marginTop: 1 }} />
            <Text style={{ flex: 1, color: theme.text, fontFamily: theme.font.medium, fontSize: 13, lineHeight: 17 }}>{text}</Text>
        </View>
    );
}

function Errors({ theme, errors }: { theme: any; errors: string[] }) {
    if (!errors.length) return null;
    return (
        <View className="rounded-xl px-3 py-2.5" style={{ backgroundColor: C.a(C.danger, 0.1), gap: 3 }}>
            {errors.map((e) => (
                <Text key={e} style={{ color: C.danger, fontFamily: theme.font.medium, fontSize: 13.5 }}>
                    • {e}
                </Text>
            ))}
        </View>
    );
}
