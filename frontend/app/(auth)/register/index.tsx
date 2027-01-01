// app/(auth)/register/index.tsx
//
// Self sign-up — one form for phones, tablets and web:
//   1. Two short steps: name + phone, then email + password. Gender, date of birth,
//      an ID and the optional wallet sit under "More options". (Google / Facebook
//      sign-in were removed on 2026-12-16: WaziPOS signs everyone in itself.)
//   2. The server creates the account (default WAZIPOS entity), texts a 6-digit
//      code and emails a confirmation link. They're signed in at once and continue
//      on Get started (app/getStarted, components/onboarding/GetStartedWizard):
//      confirm phone → optional business → optional collection account (national ID
//      checked with IPRS) → confirm email → done (WaziPOS is emailed).

import { C } from '@/utils/looks';
import SocialSignIn from '@/components/auth/SocialSignIn';
import { errorText } from '@/utils/apiFeedback';
import { getCampaignSource } from '@/utils/campaignSource';
import authService, { type SelfRegisterInput } from '@/api/authApi';
import countriesApi, { type SignupCountry } from '@/api/countriesApi';
import { ChoiceChips, FormRow } from '@/components/common/listScreen';
import { CustomTextField } from '@/components/common/CustomTextField';
import { DateField } from '@/components/common/DateField';
import { pickImage, previewUri, type PickedImage } from '@/components/common/imagePicker';
import { useAuth } from '@/context/AuthContext';
import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Formik } from 'formik';
import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Image, KeyboardAvoidingView, Platform, Pressable, ScrollView, Text, View } from 'react-native';
import * as Yup from 'yup';
import { acceptedIdOptions } from '@/utils/idPolicy';
import LocalePickers from '@/components/common/LocalePicker';
import { COUNTRIES, useT, t as tx } from '@/utils/i18n';

const KE_PHONE = /^(?:\+?254|0)?(7|1)\d{8}$/;
const MIN_AGE_YEARS = 18;
/** "+254 712-345 678", "(0712) 345678"… → "+254712345678" / "0712345678". */
const cleanPhone = (v: string) => String(v || '').replace(/[\s\-().]/g, '');

const schema = Yup.object({
    first_name: Yup.string().trim().required('Enter your first name'),
    middle_name: Yup.string().trim().optional(),
    last_name: Yup.string().trim().required('Enter your last name'),
    country: Yup.string().optional(),
    // Kenya: 07… / 01… / +2547…; elsewhere (as WaziPOS opens more countries) 7-15 digits.
    phone: Yup.string()
        .trim()
        .required('Enter your phone number')
        .test('phone', 'Enter a valid number, e.g. 0712345678', function (v) {
            const c = cleanPhone(String(v || ''));
            const iso = String((this.parent as any)?.country || 'KE');
            if (iso === 'KE') return KE_PHONE.test(c);
            return /^\+?\d{7,15}$/.test(c) || this.createError({ message: 'Enter a valid phone number' });
        }),
    email: Yup.string().trim().email('Enter a valid email address').required('Enter your email address'),
    password: Yup.string().min(8, 'Use at least 8 characters').required('Choose a password'),
    gender: Yup.string().optional(),
    date_of_birth: Yup.string()
        .optional()
        .test('age', `You must be at least ${MIN_AGE_YEARS}`, (v) => {
            if (!v) return true;
            const [y, m, d] = v.split('-').map(Number);
            const dob = new Date(y, m - 1, d);
            const now = new Date();
            const age = now.getFullYear() - dob.getFullYear() - (now < new Date(now.getFullYear(), dob.getMonth(), dob.getDate()) ? 1 : 0);
            return age >= MIN_AGE_YEARS;
        }),
    identifier_type: Yup.string().oneOf(['', 'NationalId', 'Passport']).optional(),
    identifier_number: Yup.string().trim().when('identifier_type', {
        is: (t: string) => !!t,
        then: (s) => s.required('Enter the document number'),
        otherwise: (s) => s.optional(),
    }),
    accepted_terms: Yup.boolean().oneOf([true], 'Accept the terms to continue'),
    // Optional WaziPOS (JamboPay) wallet: JamboPay needs ID, date of birth and gender.
    open_wallet: Yup.boolean(),
}).test('wallet-kyc', '', function (v: any) {
    if (!v?.open_wallet) return true;
    const missing: Yup.ValidationError[] = [];
    if (!v.identifier_type) missing.push(this.createError({ path: 'identifier_type', message: 'A wallet needs your ID or passport' }));
    if (!v.date_of_birth) missing.push(this.createError({ path: 'date_of_birth', message: 'A wallet needs your date of birth' }));
    if (!v.gender) missing.push(this.createError({ path: 'gender', message: 'A wallet needs your gender' }));
    return missing.length ? new Yup.ValidationError(missing) : true;
});

/**
 * Adverts link straight here: /register?next=sell (open a business) or ?next=wallet.
 * Only these destinations are allowed (no open redirects).
 */
const NEXT_ROUTES: Record<string, { route: string; pitch: string }> = {
    sell: { route: '/(tabs)/business', pitch: 'Create your account, then open your business. It takes a few minutes.' },
    wallet: { route: '/myWallet', pitch: 'Create your account, then open your free WaziPOS wallet.' },
};

/** The email form: two short screens (optional extras under "More options" on the second). */
const FORM_STEPS = [
    { label: 'You', fields: ['first_name', 'last_name', 'phone'] },
    { label: 'Sign-in', fields: ['email', 'password', 'middle_name', 'gender', 'date_of_birth', 'identifier_type', 'identifier_number', 'accepted_terms'] },
];

export default function RegisterScreen() {
    const { theme, login } = useAuth();
    const { t } = useT();
    const router = useRouter();
    const params = useLocalSearchParams<{ next?: string }>();
    const next = NEXT_ROUTES[String(params.next || '')] ?? null;
    const [formStep, setFormStep] = useState(0);
    const [errors, setErrors] = useState<string[]>([]);
    const [moreOpen, setMoreOpen] = useState(false);
    const [showPassword, setShowPassword] = useState(false);
    const [doc, setDoc] = useState<PickedImage | null>(null);
    const [starting, setStarting] = useState(false);
    // Countries open for sign-up, from the server (Kenya is the default; more of Africa soon).
    const { country: deviceCountry } = useT();
    const [countries, setCountries] = useState<SignupCountry[]>([{ id: '', iso: 'KE', title: 'Kenya', dial: '254', currency: 'KES', flag: '', default: true }]);
    useEffect(() => {
        countriesApi
            .getSignupCountries()
            .then((res: any) => {
                const list: SignupCountry[] = res?.data?.countries;
                if (res?.ok && Array.isArray(list) && list.length) setCountries(list);
            })
            .catch(() => undefined);
    }, []);
    const defaultIso = (countries.find((c) => c.iso === deviceCountry?.code) ?? countries.find((c) => c.default) ?? countries[0]).iso;
    const flagOf = (iso: string) => COUNTRIES.find((c) => c.code === iso)?.flag ?? '';
    const card = {
        maxWidth: 560,
        backgroundColor: theme.panel,
        ...(Platform.OS === 'web' ? ({ boxShadow: '0 10px 40px rgba(15,23,42,0.08)' } as any) : { elevation: 3 }),
    };

    return (
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1, backgroundColor: theme.background }}>
            <ScrollView contentContainerStyle={{ flexGrow: 1, alignItems: 'center', justifyContent: 'center', padding: 16, paddingBottom: 40 }} keyboardShouldPersistTaps="handled">
                <View className="w-full rounded-3xl p-5 md:p-8" style={[card, { gap: 18 }]}>
                    {starting ? (
                        <View style={{ alignItems: 'center', gap: 12, paddingVertical: 24 }}>
                            <ActivityIndicator color={theme.primary} />
                            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 14 }}>{t("Account created — let's get you set up…")}</Text>
                        </View>
                    ) : (
                        <>
                            {/* Header */}
                            <LocalePickers compact style={{ justifyContent: 'flex-end' }} />
                            <View style={{ gap: 6 }}>
                                <View className="w-12 h-12 rounded-2xl items-center justify-center" style={{ backgroundColor: `${theme.primary}14` }}>
                                    <Ionicons name="person-add-outline" size={24} color={theme.primary} />
                                </View>
                                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 26, marginTop: 6 }}>{t('Create your account')}</Text>
                                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 14, lineHeight: 20 }}>
                                    {t(next?.pitch ?? 'Shop, pay and manage your business on WaziPOS.')}
                                </Text>
                            </View>
                            <Formik
                                initialValues={{
                                    first_name: '',
                                    middle_name: '',
                                    last_name: '',
                                    phone: '',
                                    country: '',
                                    email: '',
                                    password: '',
                                    gender: '',
                                    date_of_birth: '',
                                    identifier_type: '' as '' | 'NationalId' | 'Passport',
                                    identifier_number: '',
                                    accepted_terms: false,
                                    open_wallet: false,
                                }}
                                validationSchema={schema}
                                onSubmit={async (v) => {
                                    setErrors([]);
                                    const input: SelfRegisterInput = {
                                        first_name: v.first_name.trim(),
                                        middle_name: v.middle_name.trim(),
                                        last_name: v.last_name.trim(),
                                        phone: cleanPhone(v.phone),
                                        country: countries.some((c) => c.iso === v.country) ? v.country : defaultIso,
                                        email: v.email.trim().toLowerCase(),
                                        password: v.password,
                                        accepted_terms: v.accepted_terms,
                                        gender: v.gender,
                                        date_of_birth: v.date_of_birth,
                                        identifier_type: v.identifier_type,
                                        identifier_number: v.identifier_type ? v.identifier_number.trim() : '',
                                        source: (await getCampaignSource().catch(() => null)) as Record<string, string> | null,
                                    };
                                    try {
                                        const res: any = await authService.register(input, v.identifier_type ? doc : null);
                                        const token = res.data?.tokens?.access;
                                        if (res.ok && String(res.data?.response_code) === '0' && token) {
                                            // Signed in now; the wizard continues: phone code → business → collection account → email.
                                            setStarting(true);
                                            await login(token);
                                            const q = [v.open_wallet ? 'wallet=1' : '', params.next ? `next=${encodeURIComponent(String(params.next))}` : '']
                                                .filter(Boolean)
                                                .join('&');
                                            router.replace(`/getStarted${q ? `?${q}` : ''}` as any);
                                        } else {
                                            const errs = res.data?.errors;
                                            setErrors(Array.isArray(errs) && errs.length ? errs.map((x: string) => t(x)) : [t(errorText(res, 'Your account could not be created.'))]);
                                        }
                                    } catch (e: any) {
                                        setErrors([t(e?.message || 'Could not reach the server.')]);
                                    }
                                }}
                            >
                                {(f) => {
                                    const lastStep = formStep === FORM_STEPS.length - 1;
                                    const goNext = async () => {
                                        setErrors([]);
                                        const found: Record<string, any> = await f.validateForm();
                                        const bad = FORM_STEPS[formStep].fields.filter((k) => found[k]);
                                        if (bad.length) {
                                            void f.setTouched({ ...f.touched, ...Object.fromEntries(bad.map((k) => [k, true])) } as any, false);
                                            return;
                                        }
                                        setFormStep((s) => s + 1);
                                    };
                                    return (
                                    <View style={{ gap: 14 }}>
                                        {/* progress */}
                                        <View className="flex-row" style={{ gap: 6 }}>
                                            {FORM_STEPS.map((s, i) => (
                                                <Pressable key={s.label} disabled={i >= formStep} onPress={() => setFormStep(i)} style={{ flex: 1, gap: 5 }}>
                                                    <View style={{ height: 5, borderRadius: 3, backgroundColor: i <= formStep ? theme.primary : theme.border }} />
                                                    <Text style={{ color: i === formStep ? theme.primary : theme.textDark, fontFamily: theme.font.bold, fontSize: 12.5 }}>
                                                        {i + 1}. {t(s.label)}
                                                    </Text>
                                                </Pressable>
                                            ))}
                                        </View>

                                        {formStep === 0 ? (
                                            <>
                                                <FormRow>
                                                    <CustomTextField name="first_name" label={tx('First name')} required placeholder={tx('Jane')} autoCapitalize="words" textContentType="givenName" />
                                                    <CustomTextField name="last_name" label={tx('Last name')} required placeholder={tx('Wanjiku')} autoCapitalize="words" textContentType="familyName" />
                                                </FormRow>
                                                {(() => {
                                                    const iso = countries.some((c) => c.iso === f.values.country) ? f.values.country : defaultIso;
                                                    const c = countries.find((x) => x.iso === iso)!;
                                                    return (
                                                        <>
                                                            {/* Only when more than one country is open (Kenya alone today). */}
                                                            {countries.length > 1 ? (
                                                                <ChoiceChips<string>
                                                                    label={tx('Country')}
                                                                    options={countries.map((x) => ({ value: x.iso, label: `${flagOf(x.iso)} ${x.title}`.trim() }))}
                                                                    value={iso}
                                                                    onChange={(v) => f.setFieldValue('country', v)}
                                                                />
                                                            ) : null}
                                                            <CustomTextField
                                                                name="phone"
                                                                label={`${tx('Phone')} ${flagOf(iso)} +${c.dial}`.replace(/\s+/g, ' ')}
                                                                required
                                                                placeholder={iso === 'KE' ? '0712345678' : `+${c.dial}…`}
                                                                keyboardType="phone-pad"
                                                                textContentType="telephoneNumber"
                                                            />
                                                        </>
                                                    );
                                                })()}
                                                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>{t('We text a code to this number to confirm it.')}</Text>
                                            </>
                                        ) : null}

                                        {formStep === 1 ? (
                                            <>
                                                <CustomTextField name="email" label={tx('Email')} required placeholder="you@example.com" keyboardType="email-address" autoCapitalize="none" textContentType="emailAddress" />
                                                <CustomTextField name="password" label={tx('Password')} required placeholder={tx('At least 8 characters')} secureTextEntry={!showPassword} autoCapitalize="none" textContentType="newPassword" autoComplete="new-password" />
                                                <Pressable onPress={() => setShowPassword((s) => !s)} className="flex-row items-center self-start" style={{ gap: 6 }}>
                                                    <Ionicons name={showPassword ? 'eye-off-outline' : 'eye-outline'} size={15} color={theme.primary} />
                                                    <Text style={{ color: theme.primary, fontFamily: theme.font.bold, fontSize: 13 }}>{t(showPassword ? 'Hide password' : 'Show password')}</Text>
                                                </Pressable>
                                            </>
                                        ) : null}

                                        {lastStep ? (
                                        <>
                                        {/* Optional details */}
                                        <Pressable
                                            onPress={() => setMoreOpen((o) => !o)}
                                            className="flex-row items-center justify-between gap-3 rounded-xl px-3 h-11"
                                            style={{ borderWidth: 1, borderColor: theme.border }}
                                        >
                                            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{t('More options (optional)')}</Text>
                                            <Ionicons name={moreOpen ? 'chevron-up' : 'chevron-down'} size={16} color={theme.textDark} />
                                        </Pressable>
                                        {moreOpen ? (
                                            <View style={{ gap: 14 }}>
                                                <FormRow>
                                                    <CustomTextField name="middle_name" label={tx('Middle name')} placeholder={tx('Optional')} autoCapitalize="words" />
                                                    <DateField name="date_of_birth" label={tx('Date of birth')} placeholder={tx('Optional')} />
                                                </FormRow>
                                                <ChoiceChips<string>
                                                    label={tx('Gender')}
                                                    options={[
                                                        { value: '', label: t('Prefer not to say') },
                                                        { value: 'Female', label: t('Female') },
                                                        { value: 'Male', label: t('Male') },
                                                        { value: 'Other', label: t('Other') },
                                                    ]}
                                                    value={f.values.gender}
                                                    onChange={(g) => f.setFieldValue('gender', g)}
                                                    error={f.submitCount > 0 ? (f.errors.gender as string | undefined) : undefined}
                                                />
                                                <ChoiceChips<'' | 'NationalId' | 'Passport'>
                                                    label={tx('Identity document')}
                                                    hint={t(f.values.open_wallet ? 'Needed for your wallet.' : 'Optional — helps sellers trust your orders.')}
                                                    error={f.submitCount > 0 ? (f.errors.identifier_type as string | undefined) : undefined}
                                                    options={acceptedIdOptions<{ value: '' | 'NationalId' | 'Passport'; label: string; icon: any }>([
                                                        { value: '', label: t('None'), icon: 'remove-circle-outline' },
                                                        { value: 'NationalId', label: t('National ID'), icon: 'id-card-outline' },
                                                        { value: 'Passport', label: t('Passport'), icon: 'airplane-outline' },
                                                    ])}
                                                    value={f.values.identifier_type}
                                                    onChange={(t) => {
                                                        f.setFieldValue('identifier_type', t);
                                                        if (!t) setDoc(null);
                                                    }}
                                                />
                                                {f.values.identifier_type ? (
                                                    <View style={{ gap: 10 }}>
                                                        <CustomTextField
                                                            name="identifier_number"
                                                            label={f.values.identifier_type === 'Passport' ? tx('Passport number') : tx('ID number')}
                                                            required
                                                            autoCapitalize="characters"
                                                        />
                                                        <Pressable
                                                            onPress={async () => {
                                                                const picked = await pickImage({ allowsEditing: false, quality: 0.8 });
                                                                if (picked) setDoc(picked);
                                                            }}
                                                            className="flex-row items-center rounded-xl p-2.5"
                                                            style={{ borderWidth: 1, borderStyle: 'dashed', borderColor: theme.border, gap: 10 }}
                                                        >
                                                            <View className="rounded-lg items-center justify-center overflow-hidden" style={{ width: 64, height: 44, backgroundColor: `${theme.primary}10` }}>
                                                                {doc ? <Image source={{ uri: previewUri(doc)! }} style={{ width: 64, height: 44 }} /> : <Ionicons name="camera-outline" size={20} color={theme.primary} />}
                                                            </View>
                                                            <Text className="flex-1" style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>
                                                                {doc ? t('{name} — tap to change', { name: doc.name }) : t('Add a photo of the document (optional)')}
                                                            </Text>
                                                        </Pressable>
                                                    </View>
                                                ) : null}
                                            </View>
                                        ) : null}

                                        {/* Optional wallet (under More options: few want it at sign-up) */}
                                        {moreOpen ? (
                                        <Pressable
                                            onPress={() => {
                                                const on = !f.values.open_wallet;
                                                f.setFieldValue('open_wallet', on);
                                                if (on) setMoreOpen(true);
                                            }}
                                            className="flex-row items-start rounded-xl p-3"
                                            style={{ gap: 10, borderWidth: 1, borderColor: f.values.open_wallet ? theme.primary : theme.border }}
                                        >
                                            <View
                                                className="w-5 h-5 rounded-md items-center justify-center mt-0.5"
                                                style={{ borderWidth: 1.5, borderColor: f.values.open_wallet ? theme.primary : theme.border, backgroundColor: f.values.open_wallet ? theme.primary : 'transparent' }}
                                            >
                                                {f.values.open_wallet ? <Ionicons name="checkmark" size={14} color="#fff" /> : null}
                                            </View>
                                            <View className="flex-1" style={{ gap: 2 }}>
                                                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{t('Also open a WaziPOS wallet (optional)')}</Text>
                                                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13, lineHeight: 17 }}>
                                                    {t('Held at JamboPay in your name. Load money by M-Pesa or Airtel Money and pay it out any time. Needs your ID, date of birth and gender, and opens once you confirm your phone.')}
                                                </Text>
                                            </View>
                                        </Pressable>
                                        ) : null}

                                        {/* Terms */}
                                        <Pressable onPress={() => f.setFieldValue('accepted_terms', !f.values.accepted_terms)} className="flex-row items-start" style={{ gap: 10 }}>
                                            <View
                                                className="w-5 h-5 rounded-md items-center justify-center mt-0.5"
                                                style={{ borderWidth: 1.5, borderColor: f.values.accepted_terms ? theme.primary : theme.border, backgroundColor: f.values.accepted_terms ? theme.primary : 'transparent' }}
                                            >
                                                {f.values.accepted_terms ? <Ionicons name="checkmark" size={14} color="#fff" /> : null}
                                            </View>
                                            <Text className="flex-1" style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5, lineHeight: 18 }}>
                                                {t('I accept the WaziPOS')}{' '}
                                                <Text onPress={() => router.push('/terms' as any)} style={{ color: theme.primary, fontFamily: theme.font.bold }}>{t('terms')}</Text>
                                                {' '}{t('and')}{' '}
                                                <Text onPress={() => router.push('/privacy' as any)} style={{ color: theme.primary, fontFamily: theme.font.bold }}>{t('privacy policy')}</Text>.
                                            </Text>
                                        </Pressable>
                                        {(f.submitCount > 0 || f.touched.accepted_terms) && f.errors.accepted_terms ? (
                                            <Text style={{ color: C.danger, fontFamily: theme.font.medium, fontSize: 13 }}>{t(String(f.errors.accepted_terms))}</Text>
                                        ) : null}
                                        </>
                                        ) : null}

                                        {errors.length ? (
                                            <View className="rounded-xl px-3 py-2.5" style={{ backgroundColor: C.a(C.danger, 0.1), gap: 4 }}>
                                                {errors.map((e) => (
                                                    <Text key={e} style={{ color: C.danger, fontFamily: theme.font.medium, fontSize: 13.5 }}>
                                                        • {t(e)}
                                                    </Text>
                                                ))}
                                            </View>
                                        ) : null}

                                        <View className="flex-row" style={{ gap: 10 }}>
                                            {formStep > 0 ? (
                                                <Pressable
                                                    onPress={() => setFormStep((s) => s - 1)}
                                                    className="h-12 px-4 rounded-xl flex-row items-center justify-center"
                                                    style={{ borderWidth: 1, borderColor: theme.border, gap: 6 }}
                                                >
                                                    <Ionicons name="arrow-back" size={16} color={theme.text} />
                                                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{t('Back')}</Text>
                                                </Pressable>
                                            ) : null}
                                            <Pressable
                                                onPress={() => {
                                                    if (!lastStep) return void goNext();
                                                    // Wallet details are under More options: open it so any missing one shows.
                                                    if (f.values.open_wallet || f.values.identifier_type) setMoreOpen(true);
                                                    f.handleSubmit();
                                                }}
                                                disabled={f.isSubmitting}
                                                className="flex-1 h-12 rounded-xl flex-row items-center justify-center"
                                                style={{ backgroundColor: theme.primary, opacity: f.isSubmitting ? 0.7 : 1, gap: 6 }}
                                            >
                                                {f.isSubmitting ? (
                                                    <ActivityIndicator color="#fff" />
                                                ) : (
                                                    <>
                                                        <Text style={{ color: '#fff', fontFamily: theme.font.bold, fontSize: 15 }}>{t(lastStep ? 'Create account' : 'Next')}</Text>
                                                        {!lastStep ? <Ionicons name="arrow-forward" size={16} color="#fff" /> : null}
                                                    </>
                                                )}
                                            </Pressable>
                                        </View>
                                    </View>
                                    );
                                }}
                            </Formik>

                            <SocialSignIn next={params.next ? String(params.next) : undefined} />

                            <Pressable onPress={() => router.push('/(auth)/login' as any)} hitSlop={8} className="items-center py-1">
                                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 14 }}>
                                    {t('Already have an account?')} <Text style={{ color: theme.primary, fontFamily: theme.font.bold }}>{t('Sign in')}</Text>
                                </Text>
                            </Pressable>
                        </>
                    )}
                </View>
                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12.5, marginTop: 16 }}>{t('Powered by JamboPay')}</Text>
            </ScrollView>
        </KeyboardAvoidingView>
    );
}
