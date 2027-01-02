// components/business/StartSelling.tsx
//
// Business tab. Shoppers (including email-only Google / Facebook accounts) open
// their own shop in two steps:
//   1. Seller profile — phone, National ID / passport number and a copy of it
//      (the copy is mandatory). A new phone gets the SMS consent code.
//   2. Business — name, kind, address and the location (mandatory; best taken
//      on the premises with the device's GPS — advised for shops/pharmacies).
// The server makes them the owner + super admin and returns a fresh session, so
// the new business menus appear straight away. Owners see their businesses
// here and can add more (branches / new ventures) at any time.

import { describeResponse } from '@/utils/apiFeedback';
import { C } from '@/utils/looks';
import { TAXES_ACTIVE } from '@/utils/taxes';
import { locationRequired } from '@/utils/entityLocation';
import CollectionWalletField, { COLLECTION_WALLET_INITIAL, toCollectionWallet } from '@/components/payouts/CollectionWalletField';
import CollectionWalletPrompt from '@/components/business/CollectionWalletPrompt';
import TaxIdentityFields, { TAX_INITIAL, taxSchema, taxSummary, toTaxDetails } from '@/components/taxes/TaxIdentityFields';
import EntityPayoutFields, { PAYOUT_INITIAL_VALUES, PAYOUT_REQUIRED_TYPES, payoutSchema, toPayoutAccount } from '@/components/payouts/EntityPayoutFields';
import sellerApi, { type SellerReadiness } from '@/api/sellerOnboardingApi';
import verifyApi from '@/api/verifyApi';
import { ChoiceChips, FormRow, SheetButton, useListTokens } from '@/components/common/listScreen';
import { CustomTextField } from '@/components/common/CustomTextField';
import LocationPinPicker from '@/components/common/LocationPinPicker';
import type { LatLng } from '@/components/common/locationPinShared';
import { pickImage, previewUri, type PickedImage } from '@/components/common/imagePicker';
import IdentityVerify from '@/components/identity/IdentityVerify';
import SetupWizard from '@/components/onboarding/SetupWizard';
import MyEntitiesScreen from '@/components/accounts/MyEntities';
import { profileFromToken } from '@/utils/profileFromToken';
import AddYourBusiness from './AddYourBusiness';
import ProfileGapsCard from './ProfileGapsCard';
import { SaccoActivityPicker } from '@/components/saccos/SaccoActivityPicker';
import { useAuth } from '@/context/AuthContext';
import { activityTitles, PICK_ACTIVITY, type SaccoActivity } from '@/utils/saccoActivities';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { Formik } from 'formik';
import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Image, Platform, Pressable, ScrollView, Text, View } from 'react-native';
import * as Yup from 'yup';
import LocationNotice from '@/components/common/LocationNotice';
import { getDeviceLocation, type LocationResult } from '@/utils/deviceLocation';
import { PASSPORTS_ACCEPTED } from '@/utils/idPolicy';
import { t as tx, tr } from '@/utils/i18n';
import { useEmailConfirmedWatch } from '@/components/onboarding/useEmailConfirmedWatch';
import { CHARITY_MODULE_ENABLED, CHURCH_MODULE_ENABLED } from '@/utils/navigationData';

const KE_PHONE = /^(?:\+?254|0)?(7|1)\d{8}$/;

const profileSchema = Yup.object({
    phone: Yup.string().trim().required('Enter your phone number').test('ke', 'Enter a valid number, e.g. 0712345678', (v) => KE_PHONE.test(String(v || '').replace(/\s+/g, ''))),
    identifier_type: Yup.string().oneOf(['NationalId', 'Passport'], 'Pick National ID or passport').required('Pick National ID or passport'),
    identifier_number: Yup.string().trim().required('Enter the document number'),
});

const businessSchema = Yup.object({
    ...payoutSchema,
    title: Yup.string().trim().required('Give your business a name'),
    entity_type: Yup.string().required('Pick what kind of business it is'),
    town: Yup.string().trim().required('Enter the town'),
    road: Yup.string().trim().required('Enter the road / street'),
    building: Yup.string().trim().required('Enter the building'),
    description: Yup.string().trim().optional(),
    sacco_activities: Yup.array().of(Yup.string().required()).when('entity_type', { is: 'Sacco', then: (s) => s.min(1, PICK_ACTIVITY) }),
    ...taxSchema,
});

const errorsOf = (res: any, fallback: string): string[] => {
    const errs = res?.data?.errors;
    if (Array.isArray(errs) && errs.length) return errs.map(String);
    return [res?.data?.response_message || describeResponse(res, fallback).message];
};

export default function StartSelling() {
    const { theme, border } = useListTokens();
    const { login } = useAuth();
    const router = useRouter();
    const [readiness, setReadiness] = useState<SellerReadiness | null>(null);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [editProfile, setEditProfile] = useState(false);
    /** Owners adding one more business. */
    const [adding, setAdding] = useState(false);
    /** The setup checklist: first business, or finishing one that isn't approved yet. */
    const [wizard, setWizard] = useState(false);
    // /(tabs)/business?add=1 (e.g. "Add business" on My businesses): straight to adding one.
    const { add } = useLocalSearchParams<{ add?: string }>();
    useEffect(() => {
        if (add) setAdding(true);
    }, [add]);
    const { user } = useAuth() as any;
    const tokenProfile = profileFromToken(user);

    const load = useCallback(async () => {
        setLoadError(null);
        try {
            const res: any = await sellerApi.getReadiness();
            if (res.ok && String(res.data?.response_code) === '0') setReadiness(res.data.readiness);
            else setLoadError(errorsOf(res, 'Could not load your profile.')[0]);
        } catch (e: any) {
            setLoadError(e?.message || 'Could not reach the server.');
        }
    }, []);

    useFocusEffect(
        useCallback(() => {
            void load();
        }, [load]),
    );

    const cardStyle = {
        backgroundColor: theme.panel,
        borderWidth: 1,
        borderColor: border,
        ...(Platform.OS === 'web' ? ({ boxShadow: '0 6px 24px rgba(15,23,42,0.06)' } as any) : {}),
    };

    if (!readiness) {
        // The login token already says they own no business: invite them straight away.
        if (tokenProfile.ownedBusinesses === 0 && !loadError && !wizard) return <AddYourBusiness onStart={() => setWizard(true)} />;
        if (wizard) return <SetupWizard onBack={() => setWizard(false)} />;
        return (
            <View className="flex-1 items-center justify-center" style={{ backgroundColor: theme.background, gap: 10 }}>
                {loadError ? (
                    <>
                        <Text style={{ color: C.danger, fontFamily: theme.font.medium }}>{loadError}</Text>
                        <SheetButton label={tx('Try again')} onPress={() => void load()} />
                    </>
                ) : (
                    <ActivityIndicator color={theme.primary} />
                )}
            </View>
        );
    }

    // ---- the businesses they run (they can always add another)
    const owned = readiness.businesses ?? [];
    // A business not yet approved: its setup checklist (verify phone, ID, payout account, stock, submit).
    const settingUp = owned.find((b) => b.approval && b.approval !== 'APPROVED');
    if (wizard || (adding && owned.length === 0)) {
        return <SetupWizard onBack={() => { setWizard(false); setAdding(false); }} />;
    }
    if (owned.length === 0) return <AddYourBusiness onStart={() => setWizard(true)} />;
    if (!adding) {
        // Their businesses, switching between them, and what still needs doing.
        return (
            <MyEntitiesScreen
                onAdd={() => setAdding(true)}
                banner={
                    <View style={{ gap: 12 }}>
                        <ProfileGapsCard />
                        {settingUp ? (
                            <Pressable onPress={() => setWizard(true)} className="flex-row items-center rounded-2xl p-4" style={{ gap: 12, backgroundColor: C.a(C.quiet, 0.08), borderWidth: 1, borderColor: C.a(C.quiet, 0.4) }}>
                                <Ionicons name="construct-outline" size={22} color={C.quiet} />
                                <View style={{ flex: 1 }}>
                                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14.5 }}>
                                        {settingUp.approval === 'REJECTED' ? tx('{title} needs changes', { title: settingUp.title }) : settingUp.approval === 'PENDING' ? tx('{title} is awaiting approval', { title: settingUp.title }) : tx('Finish setting up {title}', { title: settingUp.title })}
                                    </Text>
                                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5 }}>{tx('Open the checklist to see what is left.')}</Text>
                                </View>
                                <Ionicons name="chevron-forward" size={18} color={theme.textDark} />
                            </Pressable>
                        ) : null}
                        {/* The current business has no JamboPay collection wallet: prompt its owner / administrator. */}
                        <CollectionWalletPrompt />
                    </View>
                }
            />
        );
    }

    const step = readiness.ready && !editProfile ? 2 : 1;

    return (
        <ScrollView style={{ flex: 1, backgroundColor: theme.background }} contentContainerStyle={{ padding: 16, alignItems: 'center', paddingBottom: 40 }} keyboardShouldPersistTaps="handled">
            <View className="w-full" style={{ maxWidth: 620, gap: 16 }}>
                {/* Hero */}
                <View style={{ gap: 6 }}>
                    {owned.length > 0 ? (
                        <Pressable onPress={() => setAdding(false)} hitSlop={8} className="flex-row items-center self-start" style={{ gap: 4 }}>
                            <Ionicons name="chevron-back" size={16} color={theme.primary} />
                            <Text style={{ color: theme.primary, fontFamily: theme.font.bold, fontSize: 14 }}>{tx('Your businesses')}</Text>
                        </Pressable>
                    ) : null}
                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 26 }}>{owned.length > 0 ? tx('Add a business') : tx('Start selling on WaziPOS')}</Text>
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 14, lineHeight: 20 }}>
                        {owned.length > 0
                            ? tx('Open another branch or business under your name.')
                            : tx('Shopping needs only your email. To open a shop we need to know who you are — it keeps buyers and sellers safe.')}
                    </Text>
                </View>

                {/* Steps */}
                <View className="flex-row" style={{ gap: 8 }}>
                    {[
                        { n: 1, label: tx('Your details'), done: readiness.ready },
                        { n: 2, label: tx('Your business'), done: false },
                    ].map((s) => {
                        const active = step === s.n;
                        return (
                            <View key={s.n} className="flex-1 flex-row items-center rounded-2xl px-3 py-2.5" style={{ gap: 8, backgroundColor: active ? `${theme.primary}12` : theme.panel, borderWidth: 1, borderColor: active ? theme.primary : border }}>
                                <View className="w-6 h-6 rounded-full items-center justify-center" style={{ backgroundColor: s.done ? C.primary : active ? theme.primary : border }}>
                                    {s.done ? <Ionicons name="checkmark" size={14} color="#fff" /> : <Text style={{ color: '#fff', fontFamily: theme.font.bold, fontSize: 13 }}>{s.n}</Text>}
                                </View>
                                <Text style={{ color: active ? theme.primary : theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{s.label}</Text>
                            </View>
                        );
                    })}
                </View>

                <View className="w-full rounded-3xl p-5" style={[cardStyle, { gap: 14 }]}>
                    {step === 1 ? (
                        <ProfileStep
                            readiness={readiness}
                            onSaved={(r) => {
                                setReadiness(r);
                                setEditProfile(false);
                            }}
                        />
                    ) : (
                        <BusinessStep
                            readiness={readiness}
                            onEditProfile={() => setEditProfile(true)}
                            onCreated={async (token) => {
                                await login(token);
                                setAdding(false);
                                router.replace('/(tabs)/business' as any);
                                void load();
                            }}
                        />
                    )}
                </View>
            </View>
        </ScrollView>
    );
}

/* ------------------------------------------------------------ step 1 */

/**
 * Who owns the business: phone + national ID or passport with photos (components/identity/IdentityVerify).
 * While IPRS is on:
 * People who signed up by email may use a passport instead (a copy, checked by WaziPOS at
 * approval); Google / Facebook sign-ups need the national ID.
 */
export function ProfileStep({ readiness, onSaved }: { readiness: SellerReadiness; onSaved: (r: SellerReadiness) => void }) {
    const social = !!readiness.identity?.social;
    // IPRS off: IdentityVerify takes passports itself.
    const iprs = readiness.identity?.iprs_on !== false;
    const [passport, setPassport] = useState(PASSPORTS_ACCEPTED && !social && readiness.identifier_type === 'Passport' && readiness.identity?.status !== 'VERIFIED');

    const reload = async () => {
        const res: any = await sellerApi.getReadiness().catch(() => null);
        if (res?.ok && String(res.data?.response_code) === '0') onSaved(res.data.readiness);
    };

    if (passport && iprs) return <PassportStep readiness={readiness} onSaved={onSaved} onNationalId={() => setPassport(false)} />;
    return (
        <IdentityVerify
            purpose={tx('so we know who owns the business')}
            continueLabel={tx('Continue to my business')}
            onVerified={() => void reload()}
            onPassport={!iprs || social || !PASSPORTS_ACCEPTED ? undefined : () => setPassport(true)}
        />
    );
}

function PassportStep({ readiness, onSaved, onNationalId }: { readiness: SellerReadiness; onSaved: (r: SellerReadiness) => void; onNationalId: () => void }) {
    const { theme } = useListTokens();
    const [doc, setDoc] = useState<PickedImage | null>(null);
    const [errors, setErrors] = useState<string[]>([]);
    const [note, setNote] = useState<string | null>(null);
    const onFile = !!readiness.document_url;
    const shown = doc ? previewUri(doc) : readiness.document_url;

    return (
        <Formik
            initialValues={{
                phone: readiness.phone ?? '',
                identifier_type: 'Passport' as '' | 'NationalId' | 'Passport',
                identifier_number: readiness.identifier_type === 'Passport' ? readiness.identifier_number ?? '' : '',
            }}
            validationSchema={profileSchema}
            onSubmit={async (v) => {
                setErrors([]);
                // The copy is mandatory: a new upload, or the one already on file
                // for the same document.
                const sameDoc = onFile && v.identifier_type === readiness.identifier_type && v.identifier_number.trim() === (readiness.identifier_number ?? '');
                if (!doc && !sameDoc) {
                    setErrors([tx("Upload a photo or scan of your ID / passport")]);
                    return;
                }
                try {
                    const res: any = await sellerApi.completeProfile(
                        { phone: v.phone.replace(/\s+/g, ''), identifier_type: v.identifier_type as any, identifier_number: v.identifier_number.trim() },
                        doc,
                    );
                    if (res.ok && String(res.data?.response_code) === '0') {
                        const r: SellerReadiness = res.data.readiness;
                        setNote(r.consent_note ?? null);
                        onSaved(r);
                    } else setErrors(errorsOf(res, tx("Your details could not be saved.")));
                } catch (e: any) {
                    setErrors([e?.message || 'Could not reach the server.']);
                }
            }}
        >
            {(f) => (
                <View style={{ gap: 14 }}>
                    <View style={{ gap: 4 }}>
                        <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 17 }}>{tx('Your passport')}</Text>
                        <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5 }}>
                            {tx('Your phone, passport number and a photo of the passport page with your details. WaziPOS checks it before approving your business.')}
                        </Text>
                    </View>
                    <CustomTextField name="phone" label={tx('Phone')} required placeholder="0712345678" keyboardType="phone-pad" />
                    <CustomTextField
                        name="identifier_number"
                        label={f.values.identifier_type === 'Passport' ? tx('Passport number') : tx('ID number')}
                        required
                        autoCapitalize="characters"
                        placeholder={f.values.identifier_type === 'Passport' ? tx('e.g. AK0123456') : 'e.g. 12345678'}
                    />
                    <Pressable
                        onPress={async () => {
                            const picked = await pickImage({ allowsEditing: false, quality: 0.8 });
                            if (picked) setDoc(picked);
                        }}
                        className="flex-row items-center rounded-2xl p-3"
                        style={{ borderWidth: 1.5, borderStyle: 'dashed', borderColor: doc || onFile ? C.strong : theme.primary, gap: 12 }}
                    >
                        <View className="rounded-xl items-center justify-center overflow-hidden" style={{ width: 88, height: 58, backgroundColor: `${theme.primary}10` }}>
                            {shown ? <Image source={{ uri: shown }} style={{ width: 88, height: 58 }} /> : <Ionicons name="camera-outline" size={24} color={theme.primary} />}
                        </View>
                        <View className="flex-1" style={{ gap: 2 }}>
                            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>
                                {doc ? tx('Document ready to upload') : onFile ? tx('Document on file') : tx('Upload your ID / passport *')}
                            </Text>
                            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>
                                {doc ? tx('{name} — tap to change', { name: doc.name }) : onFile ? tx('Tap to upload a newer copy') : tx('A clear photo of the page with your details. Required.')}
                            </Text>
                        </View>
                    </Pressable>
                    {errors.length ? (
                        <View className="rounded-xl px-3 py-2.5" style={{ backgroundColor: C.a(C.danger, 0.1), gap: 3 }}>
                            {errors.map((e) => (
                                <Text key={e} style={{ color: C.danger, fontFamily: theme.font.medium, fontSize: 13.5 }}>• {e}</Text>
                            ))}
                        </View>
                    ) : null}
                    {note ? <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>{note}</Text> : null}
                    <SheetButton label={tx('Save & continue')} icon="arrow-forward" loading={f.isSubmitting} loadingLabel={tx('Saving…')} onPress={() => f.handleSubmit()} />
                    <Pressable onPress={onNationalId} hitSlop={8} style={{ alignSelf: 'center' }}>
                        <Text style={{ color: theme.primary, fontFamily: theme.font.bold, fontSize: 13.5 }}>{tx('Use my Kenyan national ID instead')}</Text>
                    </Pressable>
                </View>
            )}
        </Formik>
    );
}

/* ------------------------------------------------------------ step 2 */

/** Businesses customers walk into: their pin should be taken on the premises. */
const RETAIL_TYPES = new Set(['GeneralRetailer', 'PharmaceuticalRetailer']);

/**
 * Required business location. Best taken on the premises with the device's
 * GPS ("Use my current location"); otherwise a pin on the map.
 */
type LocationFailure = Extract<LocationResult, { ok: false }>;

function BusinessLocation({ pin, onChange, retail, required = true }: { pin: LatLng | null; onChange: (p: LatLng) => void; retail: boolean; required?: boolean }) {
    const { theme } = useListTokens();
    const [locating, setLocating] = useState(false);
    const [accuracy, setAccuracy] = useState<number | null>(null);
    const [locError, setLocError] = useState<LocationFailure | null>(null);

    const useHere = async () => {
        setLocating(true);
        setLocError(null);
        try {
            const r = await getDeviceLocation({ purpose: 'pin your business', accuracy: 'high' });
            if (!r.ok) {
                setLocError(r);
                return;
            }
            onChange({ latitude: r.coords.latitude, longitude: r.coords.longitude });
            setAccuracy(r.coords.accuracy);
        } finally {
            setLocating(false);
        }
    };

    return (
        <View style={{ gap: 8 }}>
            <Text style={{ color: theme.textDark, fontFamily: theme.font.bold, fontSize: 12.5, letterSpacing: 0.5 }}>{required ? tx('BUSINESS LOCATION *') : tx('BUSINESS LOCATION (OPTIONAL)')}</Text>
            <View className="flex-row rounded-2xl p-3" style={{ gap: 10, backgroundColor: `${theme.primary}0d`, borderWidth: 1, borderColor: `${theme.primary}33` }}>
                <Ionicons name="location" size={18} color={theme.primary} style={{ marginTop: 1 }} />
                <Text className="flex-1" style={{ color: theme.text, fontFamily: theme.font.medium, fontSize: 13.5, lineHeight: 18 }}>
                    {retail
                        ? tx('Create a shop or pharmacy while you are standing in it, then tap "Use my current location". Buyers nearby, the shop front and deliveries all find you by this pin.')
                        : tx('Set where the business operates from — ideally while you are there, using "Use my current location". Deliveries are priced from this pin.')}
                </Text>
            </View>
            <SheetButton label={pin && accuracy !== null ? tx('Update to my current location') : tx('Use my current location')} icon="navigate-outline" variant="secondary" loading={locating} loadingLabel={tx('Locating…')} onPress={() => void useHere()} />
            {pin && accuracy !== null ? (
                <Text style={{ color: accuracy > 100 ? C.quiet : C.strong, fontFamily: theme.font.medium, fontSize: 13 }}>
                    {accuracy > 100
                        ? tx('Accurate to about {accuracy} m — move closer to a window or outdoors and try again, or adjust the pin.', { accuracy: Math.round(accuracy) })
                        : tx('Located to within about {accuracy} m.', { accuracy: Math.round(accuracy) })}
                </Text>
            ) : null}
            {locError ? <LocationNotice compact failure={{ ...locError, message: tx('{message} You can also drop a pin on the map instead.', { message: locError.message }) }} onRetry={() => void useHere()} /> : null}
            <LocationPinPicker value={pin} onChange={(p) => { setAccuracy(null); onChange(p); }} height={200} />
        </View>
    );
}

/** Shown first in "Kind of business" (most people opening a business from an advert); the rest
 *  sit behind "More kinds". Kinds whose module is switched off in the app aren't offered. */
const POPULAR_KINDS = ['GeneralRetailer', 'Grocery', 'PharmaceuticalRetailer', 'Restaurant', 'Bar', 'Salon', 'Barbershop', 'Boutique', 'AgrovetRetailer', 'Hotel'];
const HIDDEN_KINDS = new Set<string>([...(CHURCH_MODULE_ENABLED ? [] : ['Church']), ...(CHARITY_MODULE_ENABLED ? [] : ['Charity'])]);

/** The business form, one short screen at a time. */
const BUSINESS_STEPS = [
    { key: 'what', label: 'Business', fields: ['title', 'entity_type', 'sacco_activities', 'description', 'legal_form', 'registration_number', 'kra_pin'] },
    { key: 'where', label: 'Location', fields: ['town', 'road', 'building'] },
    { key: 'money', label: 'Payments', fields: Object.keys(PAYOUT_INITIAL_VALUES).concat(Object.keys(COLLECTION_WALLET_INITIAL)) },
    { key: 'review', label: 'Review', fields: [] as string[] },
];

const LOCATION_MISSING = 'Set the business location: tap "Use my current location" at the premises, or drop a pin on the map.';

/** Shown instead of the business form until the owner's email link has been opened. */
function EmailGate({ hasEmail, onConfirmed }: { hasEmail: boolean; onConfirmed: () => void }) {
    const { theme } = useListTokens();
    const [busy, setBusy] = useState<'check' | 'send' | null>(null);
    const [msg, setMsg] = useState<string | null>(null);
    const okRes = (res: any) => !!res?.ok && String(res?.data?.response_code) === '0';
    // Opened in the mail app or another browser: carry on by ourselves.
    useEmailConfirmedWatch(hasEmail, onConfirmed);
    const check = async () => {
        setBusy('check');
        setMsg(null);
        try {
            const res: any = await verifyApi.status();
            if (res?.data?.verification?.email_verified) onConfirmed();
            else setMsg(tx('Not confirmed yet. Open the link in the email, then check again.'));
        } catch (e: any) {
            setMsg(e?.message || tx('Could not reach the server.'));
        } finally {
            setBusy(null);
        }
    };
    const resend = async () => {
        setBusy('send');
        setMsg(null);
        try {
            const res: any = await verifyApi.sendEmailLink();
            setMsg(okRes(res) ? tx('A new link is on its way. Open it, then tap "I\'ve opened it".') : errorsOf(res, 'The email could not be sent.').join(' '));
        } catch (e: any) {
            setMsg(e?.message || tx('Could not reach the server.'));
        } finally {
            setBusy(null);
        }
    };
    return (
        <View style={{ gap: 12 }}>
            <View className="flex-row items-center" style={{ gap: 8 }}>
                <Ionicons name="mail-outline" size={20} color={theme.primary} />
                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 16 }}>{tx('Confirm your email first')}</Text>
            </View>
            <Text style={{ color: theme.textDark, fontFamily: theme.font.regular, fontSize: 14, lineHeight: 19 }}>
                {hasEmail
                    ? tx('A business needs a confirmed email. Open the link we emailed you, then come back here.')
                    : tx('A business needs a confirmed email. Add your email address to your profile, then open the link we send.')}
            </Text>
            {msg ? <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>{msg}</Text> : null}
            {hasEmail ? (
                <View className="flex-row" style={{ gap: 10 }}>
                    <SheetButton label={tx('I\'ve opened it')} variant="secondary" loading={busy === 'check'} loadingLabel={tx('Checking…')} disabled={!!busy} onPress={() => void check()} grow />
                    <SheetButton label={tx('Send a new link')} variant="secondary" loading={busy === 'send'} loadingLabel={tx('Sending…')} disabled={!!busy} onPress={() => void resend()} grow />
                </View>
            ) : null}
        </View>
    );
}

export function BusinessStep({
    readiness,
    onEditProfile,
    onCreated,
    hideCollectionWallet = false,
}: {
    readiness: SellerReadiness;
    onEditProfile: () => void;
    onCreated: (token: string) => Promise<void>;
    /** The sign-up wizard asks for the collection account in its own step (with the IPRS ID check). */
    hideCollectionWallet?: boolean;
}) {
    const { theme, border } = useListTokens();
    const [pin, setPin] = useState<LatLng | null>(null);
    const [errors, setErrors] = useState<string[]>([]);
    const [step, setStep] = useState(0);
    const typeLabel = (v: string) => readiness.business_types.find((t) => t.value === v)?.label ?? v;
    const who = readiness.identity?.names || readiness.phone || '';
    // A business needs the owner's email confirmed (create_my_business refuses without it).
    const [emailOk, setEmailOk] = useState(readiness.email_confirmed !== false);
    const [allKinds, setAllKinds] = useState(false);
    const kinds = readiness.business_types.filter((t) => !HIDDEN_KINDS.has(t.value));
    const popular = kinds.filter((t) => POPULAR_KINDS.includes(t.value)).sort((a, b) => POPULAR_KINDS.indexOf(a.value) - POPULAR_KINDS.indexOf(b.value));
    if (!emailOk) return <EmailGate hasEmail={readiness.has_email !== false} onConfirmed={() => setEmailOk(true)} />;

    return (
        <Formik
            initialValues={{ title: '', entity_type: '', sacco_activities: [] as SaccoActivity[], town: '', road: '', building: '', description: '', ...TAX_INITIAL, ...PAYOUT_INITIAL_VALUES, ...COLLECTION_WALLET_INITIAL }}
            validationSchema={businessSchema}
            onSubmit={async (v) => {
                setErrors([]);
                // Required for shops, groceries, wholesalers, restaurants and hotels; optional for the rest.
                if (!pin && locationRequired(v.entity_type)) {
                    setStep(1);
                    setErrors([LOCATION_MISSING]);
                    return;
                }
                try {
                    const res: any = await sellerApi.createBusiness({
                        title: v.title.trim(),
                        entity_type: v.entity_type,
                        ...(v.entity_type === 'Sacco' ? { sacco: { activities: v.sacco_activities } } : {}),
                        town: v.town.trim(),
                        road: v.road.trim(),
                        building: v.building.trim(),
                        description: v.description.trim(),
                        latitude: pin?.latitude ?? null,
                        longitude: pin?.longitude ?? null,
                        payout_account: toPayoutAccount(v),
                        ...toCollectionWallet(v),
                        tax: toTaxDetails(v),
                    });
                    const token = res.data?.business?.tokens?.access;
                    if (res.ok && String(res.data?.response_code) === '0' && token) await onCreated(token);
                    else setErrors(errorsOf(res, tx("Your business could not be created.")));
                } catch (e: any) {
                    setErrors([e?.message || 'Could not reach the server.']);
                }
            }}
        >
            {(f) => {
                const current = BUSINESS_STEPS[step];
                const last = step === BUSINESS_STEPS.length - 1;
                const next = async () => {
                    setErrors([]);
                    const found: Record<string, any> = await f.validateForm();
                    const bad = current.fields.filter((k) => found[k]);
                    if (bad.length) {
                        void f.setTouched({ ...f.touched, ...Object.fromEntries(bad.map((k) => [k, true])) } as any, false);
                        if (found.entity_type && current.key === 'what') setErrors([String(found.entity_type)]);
                        return;
                    }
                    if (current.key === 'where' && !pin && locationRequired(f.values.entity_type)) {
                        setErrors([LOCATION_MISSING]);
                        return;
                    }
                    setStep((s) => Math.min(s + 1, BUSINESS_STEPS.length - 1));
                };
                const payoutLabel = toPayoutAccount(f.values) ? [f.values.payout_type, f.values.payout_number || f.values.payout_paybill].filter(Boolean).join(' ') : tx('Add later');
                const review: { k: string; v: string; go: number | 'me' }[] = [
                    { k: 'Owner', v: who || '-', go: 'me' },
                    { k: 'Business', v: f.values.title, go: 0 },
                    { k: 'Kind', v: typeLabel(f.values.entity_type), go: 0 },
                    ...(f.values.entity_type === 'Sacco' ? [{ k: tx('What it does'), v: activityTitles(f.values.sacco_activities).map((x) => tr(x)).join(', '), go: 0 as number | 'me' }] : []),
                    { k: TAXES_ACTIVE ? 'Tax' : 'Registered as', v: taxSummary(f.values), go: 0 },
                    { k: 'Address', v: [f.values.building, f.values.road, f.values.town].filter(Boolean).join(', '), go: 1 },
                    { k: tx("Map pin"), v: pin ? `${pin.latitude.toFixed(5)}, ${pin.longitude.toFixed(5)}` : 'Not set', go: 1 },
                    ...(hideCollectionWallet
                        ? []
                        : [{ k: 'Own wallet', v: f.values.collection_wallet ? tx("Yes: confirm {value} with the SMS code on Profile → Business wallet", { value: f.values.collection_wallet_phone || 'your phone' }) : tx("No: WaziPOS collects for you (open one later)"), go: 2 as number | 'me' }]),
                    { k: 'Paid to', v: payoutLabel, go: 2 },
                ];
                return (
                    <View style={{ gap: 16 }}>
                        {/* progress */}
                        <View style={{ gap: 8 }}>
                            <View className="flex-row" style={{ gap: 6 }}>
                                {BUSINESS_STEPS.map((s, i) => (
                                    <Pressable key={s.key} disabled={i >= step} onPress={() => setStep(i)} style={{ flex: 1, gap: 6 }}>
                                        <View style={{ height: 5, borderRadius: 3, backgroundColor: i <= step ? theme.primary : border }} />
                                        <Text numberOfLines={1} style={{ color: i === step ? theme.primary : theme.textDark, fontFamily: theme.font.bold, fontSize: 12.5 }}>
                                            {tr(s.label)}
                                        </Text>
                                    </Pressable>
                                ))}
                            </View>
                            <View className="flex-row items-center justify-between gap-3" style={{ gap: 8 }}>
                                <Text numberOfLines={1} style={{ flex: 1, color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>
                                    {tx('Step {value} of {count}', { value: step + 1, count: BUSINESS_STEPS.length })}
                                    {who ? tx(' · Owner: {who}', { who }) : ''}
                                </Text>
                                <Pressable onPress={onEditProfile} hitSlop={8}>
                                    <Text style={{ color: theme.primary, fontFamily: theme.font.bold, fontSize: 13 }}>{tx('My details')}</Text>
                                </Pressable>
                            </View>
                        </View>

                        {current.key === 'what' ? (
                            <>
                                <StepTitle theme={theme} title={tx('What is the business?')} text={tx('Its name and what kind of business it is.')} />
                                <CustomTextField name="title" label={tx('Business name')} required placeholder={tx('e.g. Mama Njeri Pharmacy')} autoCapitalize="words" />
                                <ChoiceChips<string>
                                    label={tx('Kind of business')}
                                    required
                                    options={(allKinds || !popular.length
                                        ? kinds
                                        : [...popular, ...kinds.filter((t) => t.value === f.values.entity_type && !POPULAR_KINDS.includes(t.value))]
                                    ).map((t) => ({ value: t.value, label: tr(t.label) }))}
                                    value={f.values.entity_type}
                                    onChange={(t) => f.setFieldValue('entity_type', t)}
                                />
                                {popular.length && kinds.length > popular.length ? (
                                    <Pressable onPress={() => setAllKinds((v) => !v)} hitSlop={8} className="flex-row items-center self-start" style={{ gap: 4, marginTop: -4 }}>
                                        <Ionicons name={allKinds ? 'chevron-up' : 'chevron-down'} size={15} color={theme.primary} />
                                        <Text style={{ color: theme.primary, fontFamily: theme.font.bold, fontSize: 13.5 }}>
                                            {allKinds ? tx('Fewer kinds') : tx('More kinds ({count}): wholesale, transport, services…', { count: kinds.length - popular.length })}
                                        </Text>
                                    </Pressable>
                                ) : null}
                                {f.values.entity_type === 'Sacco' ? (
                                    <SaccoActivityPicker
                                        value={f.values.sacco_activities}
                                        onChange={(v) => f.setFieldValue('sacco_activities', v)}
                                        error={f.touched.sacco_activities && f.errors.sacco_activities ? String(f.errors.sacco_activities) : undefined}
                                    />
                                ) : null}
                                <CustomTextField name="description" label={tx('About the business')} placeholder={tx('Optional: what you sell or do')} multiline />
                                <TaxIdentityFields />
                            </>
                        ) : null}

                        {current.key === 'where' ? (
                            <>
                                <StepTitle
                                    theme={theme}
                                    title={tx('Where is it?')}
                                    text={locationRequired(f.values.entity_type) ? tx('The address, and the pin buyers and riders use to find you.') : tx('The address. A map pin is optional for this kind of business.')}
                                />
                                <FormRow>
                                    <CustomTextField name="town" label={tx('Town')} required placeholder={tx('e.g. Nairobi')} autoCapitalize="words" />
                                    <CustomTextField name="road" label={tx('Road / street')} required placeholder={tx('e.g. Moi Avenue')} autoCapitalize="words" />
                                </FormRow>
                                <CustomTextField name="building" label={tx('Building')} required placeholder={tx('e.g. Imenti House, 2nd floor')} autoCapitalize="words" />
                                <BusinessLocation pin={pin} onChange={setPin} retail={RETAIL_TYPES.has(f.values.entity_type)} required={locationRequired(f.values.entity_type)} />
                            </>
                        ) : null}

                        {current.key === 'money' ? (
                            <>
                                <StepTitle theme={theme} title={tx('How you get paid')} text={tx('Optional for most businesses. You can change both later.')} />
                                {hideCollectionWallet ? null : <CollectionWalletField />}
                                <EntityPayoutFields
                                    required={PAYOUT_REQUIRED_TYPES.has(f.values.entity_type)}
                                    hint={PAYOUT_REQUIRED_TYPES.has(f.values.entity_type) ? undefined : tx('Where your sales money is paid. You can add it later under Payout accounts.')}
                                />
                            </>
                        ) : null}

                        {current.key === 'review' ? (
                            <>
                                <StepTitle theme={theme} title={tx('Check and submit')} text={tx('WaziPOS reviews every new business. We email and text you once it is approved.')} />
                                <View className="rounded-2xl" style={{ borderWidth: 1, borderColor: border, overflow: 'hidden' }}>
                                    {review.map((r, i) => (
                                        <Pressable
                                            key={r.k}
                                            onPress={() => (r.go === 'me' ? onEditProfile() : setStep(r.go))}
                                            className="flex-row items-center px-3.5 py-3"
                                            style={{ gap: 10, borderTopWidth: i ? 1 : 0, borderColor: border }}
                                        >
                                            <Text style={{ width: 88, color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5 }}>{r.k}</Text>
                                            <Text numberOfLines={2} style={{ flex: 1, color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>
                                                {r.v}
                                            </Text>
                                            <Ionicons name="create-outline" size={15} color={theme.textDark} />
                                        </Pressable>
                                    ))}
                                </View>
                            </>
                        ) : null}

                        {errors.length ? (
                            <View className="rounded-xl px-3 py-2.5" style={{ backgroundColor: C.a(C.danger, 0.1), gap: 3 }}>
                                {errors.map((e) => (
                                    <Text key={e} style={{ color: C.danger, fontFamily: theme.font.medium, fontSize: 13.5 }}>
                                        • {e}
                                    </Text>
                                ))}
                            </View>
                        ) : null}

                        <View className="flex-row" style={{ gap: 10 }}>
                            {step > 0 ? (
                                <SheetButton
                                    label={tx('Back')}
                                    icon="arrow-back"
                                    variant="secondary"
                                    onPress={() => {
                                        setErrors([]);
                                        setStep((s) => s - 1);
                                    }}
                                />
                            ) : null}
                            <View style={{ flex: 1 }}>
                                {last ? (
                                    <SheetButton label={tx('Submit for approval')} icon="send-outline" loading={f.isSubmitting} loadingLabel={tx('Submitting…')} onPress={() => f.handleSubmit()} />
                                ) : (
                                    <SheetButton label={tx('Next')} icon="arrow-forward" onPress={() => void next()} />
                                )}
                            </View>
                        </View>
                    </View>
                );
            }}
        </Formik>
    );
}

function StepTitle({ theme, title, text }: { theme: any; title: string; text: string }) {
    return (
        <View style={{ gap: 4 }}>
            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 19, letterSpacing: -0.2 }}>{title}</Text>
            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5, lineHeight: 18 }}>{text}</Text>
        </View>
    );
}
