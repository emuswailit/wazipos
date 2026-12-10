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

import { locationRequired } from '@/utils/entityLocation';
import CollectionWalletField, { COLLECTION_WALLET_INITIAL, toCollectionWallet } from '@/components/payouts/CollectionWalletField';
import CollectionWalletPrompt from '@/components/business/CollectionWalletPrompt';
import EntityPayoutFields, { PAYOUT_INITIAL_VALUES, PAYOUT_REQUIRED_TYPES, payoutSchema, toPayoutAccount } from '@/components/payouts/EntityPayoutFields';
import sellerApi, { type SellerReadiness } from '@/api/sellerOnboardingApi';
import { ChoiceChips, FormRow, SheetButton, useListTokens } from '@/components/common/listScreen';
import { CustomTextField } from '@/components/common/CustomTextField';
import LocationPinPicker from '@/components/common/LocationPinPicker';
import type { LatLng } from '@/components/common/locationPinShared';
import { pickImage, previewUri, type PickedImage } from '@/components/common/imagePicker';
import IdentityVerify from '@/components/identity/IdentityVerify';
import SetupWizard from '@/components/onboarding/SetupWizard';
import { useAuth } from '@/context/AuthContext';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useRouter } from 'expo-router';
import { Formik } from 'formik';
import React, { useCallback, useState } from 'react';
import { ActivityIndicator, Image, Platform, Pressable, ScrollView, Text, View } from 'react-native';
import * as Yup from 'yup';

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
});

const errorsOf = (res: any, fallback: string): string[] => {
    const errs = res?.data?.errors;
    if (Array.isArray(errs) && errs.length) return errs.map(String);
    return [res?.data?.response_message || res?.problem || fallback];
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
    /** Owners with a business still being set up see the checklist first; this shows the list instead. */
    const [showList, setShowList] = useState(false);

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
        return (
            <View className="flex-1 items-center justify-center" style={{ backgroundColor: theme.background, gap: 10 }}>
                {loadError ? (
                    <>
                        <Text style={{ color: '#f43f5e', fontFamily: theme.font.medium }}>{loadError}</Text>
                        <SheetButton label="Try again" onPress={() => void load()} />
                    </>
                ) : (
                    <ActivityIndicator color={theme.primary} />
                )}
            </View>
        );
    }

    // ---- the businesses they run (they can always add another)
    const owned = readiness.businesses ?? [];
    // New sellers, and owners whose business isn't approved yet: the full checklist
    // (verify email + phone, ID, business, payout account, stock, submit).
    const settingUp = owned.find((b) => b.approval && b.approval !== 'APPROVED');
    if (!adding && (owned.length === 0 || (settingUp && !showList))) {
        return <SetupWizard onBack={owned.length > 0 ? () => setShowList(true) : undefined} />;
    }
    if (owned.length > 0 && !adding) {
        return (
            <ScrollView style={{ flex: 1, backgroundColor: theme.background }} contentContainerStyle={{ padding: 16, alignItems: 'center', paddingBottom: 40 }}>
                <View className="w-full" style={{ maxWidth: 620, gap: 14 }}>
                    <View className="flex-row items-end justify-between" style={{ gap: 12 }}>
                        <View style={{ flex: 1, gap: 4 }}>
                            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 26 }}>Your businesses</Text>
                            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5 }}>
                                You own {owned.length} business{owned.length === 1 ? '' : 'es'}. Open another branch or a new venture any time.
                            </Text>
                        </View>
                    </View>
                    {/* The current business has no JamboPay collection wallet: prompt its owner / administrator. */}
                    <CollectionWalletPrompt />
                    {owned.map((b) => (
                        <View key={b.id} className="flex-row items-center rounded-2xl p-4" style={[cardStyle, { gap: 12 }]}>
                            <View className="w-11 h-11 rounded-xl items-center justify-center" style={{ backgroundColor: `${theme.primary}14` }}>
                                <Ionicons name="storefront" size={21} color={theme.primary} />
                            </View>
                            <View style={{ flex: 1, gap: 2 }}>
                                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15 }} numberOfLines={1}>{b.title}</Text>
                                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12 }} numberOfLines={1}>
                                    {[b.type_label, b.town].filter(Boolean).join(' · ')}
                                </Text>
                                {!b.has_location ? (
                                    <Text style={{ color: '#d97706', fontFamily: theme.font.bold, fontSize: 11.5 }}>No location set — buyers and deliveries can't find it</Text>
                                ) : null}
                            </View>
                            {b.approval && b.approval !== 'APPROVED' ? (
                                <Pressable onPress={() => setShowList(false)} className="rounded-full px-2.5 py-1" style={{ backgroundColor: b.approval === 'REJECTED' ? 'rgba(244,63,94,0.12)' : 'rgba(245,158,11,0.14)' }}>
                                    <Text style={{ color: b.approval === 'REJECTED' ? '#f43f5e' : '#d97706', fontFamily: theme.font.bold, fontSize: 10.5 }}>
                                        {b.approval === 'PENDING' ? 'AWAITING APPROVAL' : b.approval === 'REJECTED' ? 'CHANGES NEEDED' : 'FINISH SETUP'}
                                    </Text>
                                </Pressable>
                            ) : null}
                            {b.current ? (
                                <View className="rounded-full px-2.5 py-1" style={{ backgroundColor: 'rgba(16,185,129,0.12)' }}>
                                    <Text style={{ color: '#10b981', fontFamily: theme.font.bold, fontSize: 10.5 }}>WORKING IN</Text>
                                </View>
                            ) : null}
                        </View>
                    ))}
                    <SheetButton label="Add another business" icon="add-circle-outline" onPress={() => setAdding(true)} />
                </View>
            </ScrollView>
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
                            <Text style={{ color: theme.primary, fontFamily: theme.font.bold, fontSize: 13 }}>Your businesses</Text>
                        </Pressable>
                    ) : null}
                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 26 }}>{owned.length > 0 ? 'Add a business' : 'Start selling on WaziPOS'}</Text>
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 14, lineHeight: 20 }}>
                        {owned.length > 0
                            ? 'Open another branch or business under your name.'
                            : 'Shopping needs only your email. To open a shop we need to know who you are — it keeps buyers and sellers safe.'}
                    </Text>
                </View>

                {/* Steps */}
                <View className="flex-row" style={{ gap: 8 }}>
                    {[
                        { n: 1, label: 'Your details', done: readiness.ready },
                        { n: 2, label: 'Your business', done: false },
                    ].map((s) => {
                        const active = step === s.n;
                        return (
                            <View key={s.n} className="flex-1 flex-row items-center rounded-2xl px-3 py-2.5" style={{ gap: 8, backgroundColor: active ? `${theme.primary}12` : theme.panel, borderWidth: 1, borderColor: active ? theme.primary : border }}>
                                <View className="w-6 h-6 rounded-full items-center justify-center" style={{ backgroundColor: s.done ? '#10b981' : active ? theme.primary : border }}>
                                    {s.done ? <Ionicons name="checkmark" size={14} color="#fff" /> : <Text style={{ color: '#fff', fontFamily: theme.font.bold, fontSize: 12 }}>{s.n}</Text>}
                                </View>
                                <Text style={{ color: active ? theme.primary : theme.text, fontFamily: theme.font.bold, fontSize: 13 }}>{s.label}</Text>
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
 * Who owns the business: phone + national ID verified with IPRS (components/identity/IdentityVerify).
 * People who signed up by email may use a passport instead (a copy, checked by WaziPOS at
 * approval); Google / Facebook sign-ups need the national ID.
 */
export function ProfileStep({ readiness, onSaved }: { readiness: SellerReadiness; onSaved: (r: SellerReadiness) => void }) {
    const social = !!readiness.identity?.social;
    const [passport, setPassport] = useState(!social && readiness.identifier_type === 'Passport' && readiness.identity?.status !== 'VERIFIED');

    const reload = async () => {
        const res: any = await sellerApi.getReadiness().catch(() => null);
        if (res?.ok && String(res.data?.response_code) === '0') onSaved(res.data.readiness);
    };

    if (passport) return <PassportStep readiness={readiness} onSaved={onSaved} onNationalId={() => setPassport(false)} />;
    return (
        <IdentityVerify
            purpose="so we know who owns the business"
            continueLabel="Continue to my business"
            onVerified={() => void reload()}
            onPassport={social ? undefined : () => setPassport(true)}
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
                    setErrors(['Upload a photo or scan of your ID / passport']);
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
                    } else setErrors(errorsOf(res, 'Your details could not be saved.'));
                } catch (e: any) {
                    setErrors([e?.message || 'Could not reach the server.']);
                }
            }}
        >
            {(f) => (
                <View style={{ gap: 14 }}>
                    <View style={{ gap: 4 }}>
                        <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 17 }}>Your passport</Text>
                        <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12.5 }}>
                            Your phone, passport number and a photo of the passport page with your details. WaziPOS checks it before approving your business.
                        </Text>
                    </View>
                    <CustomTextField name="phone" label="Phone" required placeholder="0712345678" keyboardType="phone-pad" />
                    <CustomTextField
                        name="identifier_number"
                        label={f.values.identifier_type === 'Passport' ? 'Passport number' : 'ID number'}
                        required
                        autoCapitalize="characters"
                        placeholder={f.values.identifier_type === 'Passport' ? 'e.g. AK0123456' : 'e.g. 12345678'}
                    />
                    <Pressable
                        onPress={async () => {
                            const picked = await pickImage({ allowsEditing: false, quality: 0.8 });
                            if (picked) setDoc(picked);
                        }}
                        className="flex-row items-center rounded-2xl p-3"
                        style={{ borderWidth: 1.5, borderStyle: 'dashed', borderColor: doc || onFile ? '#10b981' : theme.primary, gap: 12 }}
                    >
                        <View className="rounded-xl items-center justify-center overflow-hidden" style={{ width: 88, height: 58, backgroundColor: `${theme.primary}10` }}>
                            {shown ? <Image source={{ uri: shown }} style={{ width: 88, height: 58 }} /> : <Ionicons name="camera-outline" size={24} color={theme.primary} />}
                        </View>
                        <View className="flex-1" style={{ gap: 2 }}>
                            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 13 }}>
                                {doc ? 'Document ready to upload' : onFile ? 'Document on file' : 'Upload your ID / passport *'}
                            </Text>
                            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 11.5 }}>
                                {doc ? `${doc.name} — tap to change` : onFile ? 'Tap to upload a newer copy' : 'A clear photo of the page with your details. Required.'}
                            </Text>
                        </View>
                    </Pressable>
                    {errors.length ? (
                        <View className="rounded-xl px-3 py-2.5" style={{ backgroundColor: 'rgba(244,63,94,0.10)', gap: 3 }}>
                            {errors.map((e) => (
                                <Text key={e} style={{ color: '#f43f5e', fontFamily: theme.font.medium, fontSize: 12.5 }}>• {e}</Text>
                            ))}
                        </View>
                    ) : null}
                    {note ? <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12 }}>{note}</Text> : null}
                    <SheetButton label="Save & continue" icon="arrow-forward" loading={f.isSubmitting} loadingLabel="Saving…" onPress={() => f.handleSubmit()} />
                    <Pressable onPress={onNationalId} hitSlop={8} style={{ alignSelf: 'center' }}>
                        <Text style={{ color: theme.primary, fontFamily: theme.font.bold, fontSize: 12.5 }}>Use my Kenyan national ID instead</Text>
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
function BusinessLocation({ pin, onChange, retail, required = true }: { pin: LatLng | null; onChange: (p: LatLng) => void; retail: boolean; required?: boolean }) {
    const { theme } = useListTokens();
    const [locating, setLocating] = useState(false);
    const [accuracy, setAccuracy] = useState<number | null>(null);
    const [locError, setLocError] = useState<string | null>(null);

    const useHere = async () => {
        setLocating(true);
        setLocError(null);
        try {
            const Location = await import('expo-location');
            const { status } = await Location.requestForegroundPermissionsAsync();
            if (status !== 'granted') {
                setLocError('Location permission was declined — drop a pin on the map instead.');
                return;
            }
            const here = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
            onChange({ latitude: here.coords.latitude, longitude: here.coords.longitude });
            setAccuracy(here.coords.accuracy ?? null);
        } catch (e: any) {
            setLocError(e?.message ? `Couldn't get your location: ${e.message}` : "Couldn't get your location — drop a pin on the map instead.");
        } finally {
            setLocating(false);
        }
    };

    return (
        <View style={{ gap: 8 }}>
            <Text style={{ color: theme.textDark, fontFamily: theme.font.bold, fontSize: 11, letterSpacing: 0.5 }}>{required ? 'BUSINESS LOCATION *' : 'BUSINESS LOCATION (OPTIONAL)'}</Text>
            <View className="flex-row rounded-2xl p-3" style={{ gap: 10, backgroundColor: `${theme.primary}0d`, borderWidth: 1, borderColor: `${theme.primary}33` }}>
                <Ionicons name="location" size={18} color={theme.primary} style={{ marginTop: 1 }} />
                <Text className="flex-1" style={{ color: theme.text, fontFamily: theme.font.medium, fontSize: 12.5, lineHeight: 18 }}>
                    {retail
                        ? 'Create a shop or pharmacy while you are standing in it, then tap "Use my current location". Buyers nearby, the shop front and deliveries all find you by this pin.'
                        : 'Set where the business operates from — ideally while you are there, using "Use my current location". Deliveries are priced from this pin.'}
                </Text>
            </View>
            <SheetButton label={pin && accuracy !== null ? 'Update to my current location' : 'Use my current location'} icon="navigate-outline" variant="secondary" loading={locating} loadingLabel="Locating…" onPress={() => void useHere()} />
            {pin && accuracy !== null ? (
                <Text style={{ color: accuracy > 100 ? '#d97706' : '#10b981', fontFamily: theme.font.medium, fontSize: 11.5 }}>
                    {accuracy > 100
                        ? `Accurate to about ${Math.round(accuracy)} m — move closer to a window or outdoors and try again, or adjust the pin.`
                        : `Located to within about ${Math.round(accuracy)} m.`}
                </Text>
            ) : null}
            {locError ? <Text style={{ color: '#f43f5e', fontFamily: theme.font.medium, fontSize: 11.5 }}>{locError}</Text> : null}
            <LocationPinPicker value={pin} onChange={(p) => { setAccuracy(null); onChange(p); }} height={200} />
        </View>
    );
}

/** The business form, one short screen at a time. */
const BUSINESS_STEPS = [
    { key: 'what', label: 'Business', fields: ['title', 'entity_type', 'description'] },
    { key: 'where', label: 'Location', fields: ['town', 'road', 'building'] },
    { key: 'money', label: 'Payments', fields: Object.keys(PAYOUT_INITIAL_VALUES).concat(Object.keys(COLLECTION_WALLET_INITIAL)) },
    { key: 'review', label: 'Review', fields: [] as string[] },
];

const LOCATION_MISSING = 'Set the business location: tap "Use my current location" at the premises, or drop a pin on the map.';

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

    return (
        <Formik
            initialValues={{ title: '', entity_type: '', town: '', road: '', building: '', description: '', ...PAYOUT_INITIAL_VALUES, ...COLLECTION_WALLET_INITIAL }}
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
                        town: v.town.trim(),
                        road: v.road.trim(),
                        building: v.building.trim(),
                        description: v.description.trim(),
                        latitude: pin?.latitude ?? null,
                        longitude: pin?.longitude ?? null,
                        payout_account: toPayoutAccount(v),
                        ...toCollectionWallet(v),
                    });
                    const token = res.data?.business?.tokens?.access;
                    if (res.ok && String(res.data?.response_code) === '0' && token) await onCreated(token);
                    else setErrors(errorsOf(res, 'Your business could not be created.'));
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
                const payoutLabel = toPayoutAccount(f.values) ? [f.values.payout_type, f.values.payout_number || f.values.payout_paybill].filter(Boolean).join(' ') : 'Add later';
                const review: { k: string; v: string; go: number | 'me' }[] = [
                    { k: 'Owner', v: who || '-', go: 'me' },
                    { k: 'Business', v: f.values.title, go: 0 },
                    { k: 'Kind', v: typeLabel(f.values.entity_type), go: 0 },
                    { k: 'Address', v: [f.values.building, f.values.road, f.values.town].filter(Boolean).join(', '), go: 1 },
                    { k: 'Map pin', v: pin ? `${pin.latitude.toFixed(5)}, ${pin.longitude.toFixed(5)}` : 'Not set', go: 1 },
                    ...(hideCollectionWallet
                        ? []
                        : [{ k: 'Own wallet', v: f.values.collection_wallet ? `Yes: confirm ${f.values.collection_wallet_phone || 'your phone'} with the SMS code on Profile → Business wallet` : 'No: WaziPOS collects for you (open one later)', go: 2 as number | 'me' }]),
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
                                        <Text numberOfLines={1} style={{ color: i === step ? theme.primary : theme.textDark, fontFamily: theme.font.bold, fontSize: 11 }}>
                                            {s.label}
                                        </Text>
                                    </Pressable>
                                ))}
                            </View>
                            <View className="flex-row items-center justify-between" style={{ gap: 8 }}>
                                <Text numberOfLines={1} style={{ flex: 1, color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12 }}>
                                    Step {step + 1} of {BUSINESS_STEPS.length}
                                    {who ? ` · Owner: ${who}` : ''}
                                </Text>
                                <Pressable onPress={onEditProfile} hitSlop={8}>
                                    <Text style={{ color: theme.primary, fontFamily: theme.font.bold, fontSize: 12 }}>My details</Text>
                                </Pressable>
                            </View>
                        </View>

                        {current.key === 'what' ? (
                            <>
                                <StepTitle theme={theme} title="What is the business?" text="Its name and what kind of business it is." />
                                <CustomTextField name="title" label="Business name" required placeholder="e.g. Mama Njeri Pharmacy" autoCapitalize="words" />
                                <ChoiceChips<string>
                                    label="Kind of business"
                                    required
                                    options={readiness.business_types.map((t) => ({ value: t.value, label: t.label }))}
                                    value={f.values.entity_type}
                                    onChange={(t) => f.setFieldValue('entity_type', t)}
                                />
                                <CustomTextField name="description" label="About the business" placeholder="Optional: what you sell or do" multiline />
                            </>
                        ) : null}

                        {current.key === 'where' ? (
                            <>
                                <StepTitle
                                    theme={theme}
                                    title="Where is it?"
                                    text={locationRequired(f.values.entity_type) ? 'The address, and the pin buyers and riders use to find you.' : 'The address. A map pin is optional for this kind of business.'}
                                />
                                <FormRow>
                                    <CustomTextField name="town" label="Town" required placeholder="e.g. Nairobi" autoCapitalize="words" />
                                    <CustomTextField name="road" label="Road / street" required placeholder="e.g. Moi Avenue" autoCapitalize="words" />
                                </FormRow>
                                <CustomTextField name="building" label="Building" required placeholder="e.g. Imenti House, 2nd floor" autoCapitalize="words" />
                                <BusinessLocation pin={pin} onChange={setPin} retail={RETAIL_TYPES.has(f.values.entity_type)} required={locationRequired(f.values.entity_type)} />
                            </>
                        ) : null}

                        {current.key === 'money' ? (
                            <>
                                <StepTitle theme={theme} title="How you get paid" text="Optional for most businesses. You can change both later." />
                                {hideCollectionWallet ? null : <CollectionWalletField />}
                                <EntityPayoutFields
                                    required={PAYOUT_REQUIRED_TYPES.has(f.values.entity_type)}
                                    hint={PAYOUT_REQUIRED_TYPES.has(f.values.entity_type) ? undefined : 'Where your sales money is paid. You can add it later under Payout accounts.'}
                                />
                            </>
                        ) : null}

                        {current.key === 'review' ? (
                            <>
                                <StepTitle theme={theme} title="Check and submit" text="WaziPOS reviews every new business. We email and text you once it is approved." />
                                <View className="rounded-2xl" style={{ borderWidth: 1, borderColor: border, overflow: 'hidden' }}>
                                    {review.map((r, i) => (
                                        <Pressable
                                            key={r.k}
                                            onPress={() => (r.go === 'me' ? onEditProfile() : setStep(r.go))}
                                            className="flex-row items-center px-3.5 py-3"
                                            style={{ gap: 10, borderTopWidth: i ? 1 : 0, borderColor: border }}
                                        >
                                            <Text style={{ width: 88, color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12.5 }}>{r.k}</Text>
                                            <Text numberOfLines={2} style={{ flex: 1, color: theme.text, fontFamily: theme.font.bold, fontSize: 13 }}>
                                                {r.v}
                                            </Text>
                                            <Ionicons name="create-outline" size={15} color={theme.textDark} />
                                        </Pressable>
                                    ))}
                                </View>
                            </>
                        ) : null}

                        {errors.length ? (
                            <View className="rounded-xl px-3 py-2.5" style={{ backgroundColor: 'rgba(244,63,94,0.10)', gap: 3 }}>
                                {errors.map((e) => (
                                    <Text key={e} style={{ color: '#f43f5e', fontFamily: theme.font.medium, fontSize: 12.5 }}>
                                        • {e}
                                    </Text>
                                ))}
                            </View>
                        ) : null}

                        <View className="flex-row" style={{ gap: 10 }}>
                            {step > 0 ? (
                                <SheetButton
                                    label="Back"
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
                                    <SheetButton label="Submit for approval" icon="send-outline" loading={f.isSubmitting} loadingLabel="Submitting…" onPress={() => f.handleSubmit()} />
                                ) : (
                                    <SheetButton label="Next" icon="arrow-forward" onPress={() => void next()} />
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
            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12.5, lineHeight: 18 }}>{text}</Text>
        </View>
    );
}
