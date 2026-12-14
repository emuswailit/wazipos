// app/(auth)/register/index.tsx
//
// Self sign-up — one form for phones, tablets and web:
//   1. Continue with Google / Facebook (placeholders until their keys are set),
//      or fill in name, phone, email and password. Gender, date of birth and an
//      ID / passport (number + photo) are optional, under "More details".
//   2. The server creates the account (default WAZIPOS entity), texts a 6-digit
//      code and emails a confirmation link. They're signed in at once and continue
//      on Get started (app/getStarted, components/onboarding/GetStartedWizard):
//      confirm phone → optional business → optional collection account (national ID
//      checked with IPRS) → confirm email → done (WaziPOS is emailed).

import authService, { type SelfRegisterInput } from '@/api/authApi';
import FacebookSignInButton from '@/components/auth/FacebookSignInButton';
import GoogleSignInButton from '@/components/auth/GoogleSignInButton';
import type { FacebookToken } from '@/components/auth/facebookSignInTypes';
import { ChoiceChips, FormRow } from '@/components/common/listScreen';
import { CustomTextField } from '@/components/common/CustomTextField';
import { DateField } from '@/components/common/DateField';
import { pickImage, previewUri, type PickedImage } from '@/components/common/imagePicker';
import { useAuth } from '@/context/AuthContext';
import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Formik } from 'formik';
import React, { useState } from 'react';
import { ActivityIndicator, Image, KeyboardAvoidingView, Platform, Pressable, ScrollView, Text, View } from 'react-native';
import * as Yup from 'yup';
import { acceptedIdOptions } from '@/utils/idPolicy';
import LocalePickers from '@/components/common/LocalePicker';
import { useT, t as tx } from '@/utils/i18n';

const KE_PHONE = /^(?:\+?254|0)?(7|1)\d{8}$/;
const MIN_AGE_YEARS = 18;

const schema = Yup.object({
    first_name: Yup.string().trim().required('Enter your first name'),
    middle_name: Yup.string().trim().optional(),
    last_name: Yup.string().trim().required('Enter your last name'),
    phone: Yup.string()
        .trim()
        .required('Enter your phone number')
        .test('ke', 'Enter a valid number, e.g. 0712345678', (v) => KE_PHONE.test(String(v || '').replace(/\s+/g, ''))),
    email: Yup.string().trim().email('Enter a valid email address').required('Enter your email address'),
    password: Yup.string().min(8, 'Use at least 8 characters').required('Choose a password'),
    confirm_password: Yup.string().oneOf([Yup.ref('password')], "Passwords don't match").required('Repeat your password'),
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

/** The email form, one short screen at a time. */
const FORM_STEPS = [
    { label: 'You', fields: ['first_name', 'last_name', 'phone'] },
    { label: 'Sign-in', fields: ['email', 'password', 'confirm_password'] },
    { label: 'Finish', fields: ['middle_name', 'gender', 'date_of_birth', 'identifier_type', 'identifier_number', 'accepted_terms'] },
];

export default function RegisterScreen() {
    const { theme, login } = useAuth();
    const { t } = useT();
    const router = useRouter();
    const params = useLocalSearchParams<{ next?: string }>();
    const next = NEXT_ROUTES[String(params.next || '')] ?? null;
    const [formStep, setFormStep] = useState(0);
    const [errors, setErrors] = useState<string[]>([]);
    const [socialBusy, setSocialBusy] = useState(false);
    const [moreOpen, setMoreOpen] = useState(false);
    const [showPassword, setShowPassword] = useState(false);
    const [doc, setDoc] = useState<PickedImage | null>(null);
    const [starting, setStarting] = useState(false);

    const signIn = async (token: string) => {
        await login(token);
        router.replace((next?.route ?? '/(tabs)') as any);
    };

    /** Google / Facebook: the same exchange as the login screen (a sketch account if new). */
    const socialSignIn = async (provider: 'Google' | 'Facebook', call: () => Promise<any>) => {
        setErrors([]);
        setSocialBusy(true);
        try {
            const res: any = await call();
            const token = res.data?.tokens?.access;
            if (res.ok && String(res.data?.response_code) === '0' && token) await signIn(token);
            else setErrors([t(res.data?.response_message || '{provider} sign-up did not work. Please try again.', { provider })]);
        } catch (e: any) {
            setErrors([t(e?.message || 'Could not reach the server.')]);
        } finally {
            setSocialBusy(false);
        }
    };
    const onGoogleIdToken = (idToken: string) => socialSignIn('Google', () => authService.googleLogin(idToken));
    const onFacebookToken = (token: FacebookToken) => socialSignIn('Facebook', () => authService.facebookLogin(token));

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
                            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>{t("Account created — let's get you set up…")}</Text>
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
                            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12, lineHeight: 17 }}>
                                {t("Quickest: continue with Google or Facebook. You'll add your phone and national ID only when you open a business or a wallet.")}
                            </Text>

                            {/* Social sign-up (placeholders until keys are set — never breaks dev builds) */}
                            <View style={{ gap: 10 }}>
                                <GoogleSignInButton onIdToken={onGoogleIdToken} onError={(m) => setErrors([m])} loading={socialBusy} />
                                <FacebookSignInButton onToken={onFacebookToken} onError={(m) => setErrors([m])} loading={socialBusy} />
                            </View>

                            <View className="flex-row items-center" style={{ gap: 10 }}>
                                <View className="flex-1 h-px" style={{ backgroundColor: theme.border }} />
                                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 11.5 }}>{t('or sign up with your details')}</Text>
                                <View className="flex-1 h-px" style={{ backgroundColor: theme.border }} />
                            </View>

                            <Formik
                                initialValues={{
                                    first_name: '',
                                    middle_name: '',
                                    last_name: '',
                                    phone: '',
                                    email: '',
                                    password: '',
                                    confirm_password: '',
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
                                        phone: v.phone.replace(/\s+/g, ''),
                                        email: v.email.trim().toLowerCase(),
                                        password: v.password,
                                        accepted_terms: v.accepted_terms,
                                        gender: v.gender,
                                        date_of_birth: v.date_of_birth,
                                        identifier_type: v.identifier_type,
                                        identifier_number: v.identifier_type ? v.identifier_number.trim() : '',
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
                                            setErrors(Array.isArray(errs) && errs.length ? errs.map((x: string) => t(x)) : [t(res.data?.response_message || res.problem || 'Your account could not be created.')]);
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
                                                    <Text style={{ color: i === formStep ? theme.primary : theme.textDark, fontFamily: theme.font.bold, fontSize: 11 }}>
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
                                                <CustomTextField name="phone" label={tx('Phone')} required placeholder="0712345678" keyboardType="phone-pad" textContentType="telephoneNumber" />
                                                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 11.5 }}>{t('We text a code to this number to confirm it.')}</Text>
                                            </>
                                        ) : null}

                                        {formStep === 1 ? (
                                            <>
                                                <CustomTextField name="email" label={tx('Email')} required placeholder="you@example.com" keyboardType="email-address" autoCapitalize="none" textContentType="emailAddress" />
                                                <FormRow>
                                                    <CustomTextField name="password" label={tx('Password')} required placeholder={tx('At least 8 characters')} secureTextEntry={!showPassword} autoCapitalize="none" textContentType="newPassword" />
                                                    <CustomTextField name="confirm_password" label={tx('Repeat password')} required placeholder={tx('Type it again')} secureTextEntry={!showPassword} autoCapitalize="none" textContentType="newPassword" />
                                                </FormRow>
                                                <Pressable onPress={() => setShowPassword((s) => !s)} className="flex-row items-center self-start" style={{ gap: 6 }}>
                                                    <Ionicons name={showPassword ? 'eye-off-outline' : 'eye-outline'} size={15} color={theme.primary} />
                                                    <Text style={{ color: theme.primary, fontFamily: theme.font.bold, fontSize: 12 }}>{t(showPassword ? 'Hide passwords' : 'Show passwords')}</Text>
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
                                            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 13 }}>{t('More details (optional)')}</Text>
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
                                                            <Text className="flex-1" style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12 }}>
                                                                {doc ? t('{name} — tap to change', { name: doc.name }) : t('Add a photo of the document (optional)')}
                                                            </Text>
                                                        </Pressable>
                                                    </View>
                                                ) : null}
                                            </View>
                                        ) : null}

                                        {/* Optional wallet */}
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
                                                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 13 }}>{t('Also open a WaziPOS wallet (optional)')}</Text>
                                                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12, lineHeight: 17 }}>
                                                    {t('Held at JamboPay in your name. Load money by M-Pesa or Airtel Money and pay it out any time. Needs your ID, date of birth and gender, and opens once you confirm your phone.')}
                                                </Text>
                                            </View>
                                        </Pressable>

                                        {/* Terms */}
                                        <Pressable onPress={() => f.setFieldValue('accepted_terms', !f.values.accepted_terms)} className="flex-row items-start" style={{ gap: 10 }}>
                                            <View
                                                className="w-5 h-5 rounded-md items-center justify-center mt-0.5"
                                                style={{ borderWidth: 1.5, borderColor: f.values.accepted_terms ? theme.primary : theme.border, backgroundColor: f.values.accepted_terms ? theme.primary : 'transparent' }}
                                            >
                                                {f.values.accepted_terms ? <Ionicons name="checkmark" size={14} color="#fff" /> : null}
                                            </View>
                                            <Text className="flex-1" style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12.5, lineHeight: 18 }}>
                                                {t('I accept the WaziPOS')}{' '}
                                                <Text onPress={() => router.push('/terms' as any)} style={{ color: theme.primary, fontFamily: theme.font.bold }}>{t('terms')}</Text>
                                                {' '}{t('and')}{' '}
                                                <Text onPress={() => router.push('/privacy' as any)} style={{ color: theme.primary, fontFamily: theme.font.bold }}>{t('privacy policy')}</Text>.
                                            </Text>
                                        </Pressable>
                                        {(f.submitCount > 0 || f.touched.accepted_terms) && f.errors.accepted_terms ? (
                                            <Text style={{ color: '#f43f5e', fontFamily: theme.font.medium, fontSize: 12 }}>{t(String(f.errors.accepted_terms))}</Text>
                                        ) : null}
                                        </>
                                        ) : null}

                                        {errors.length ? (
                                            <View className="rounded-xl px-3 py-2.5" style={{ backgroundColor: 'rgba(244,63,94,0.10)', gap: 4 }}>
                                                {errors.map((e) => (
                                                    <Text key={e} style={{ color: '#f43f5e', fontFamily: theme.font.medium, fontSize: 12.5 }}>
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
                                                onPress={() => (lastStep ? f.handleSubmit() : void goNext())}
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

                            <Pressable onPress={() => router.push('/(auth)/login' as any)} hitSlop={8} className="items-center py-1">
                                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>
                                    {t('Already have an account?')} <Text style={{ color: theme.primary, fontFamily: theme.font.bold }}>{t('Sign in')}</Text>
                                </Text>
                            </Pressable>
                        </>
                    )}
                </View>
                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 11, marginTop: 16 }}>{t('Powered by JamboPay')}</Text>
            </ScrollView>
        </KeyboardAvoidingView>
    );
}
