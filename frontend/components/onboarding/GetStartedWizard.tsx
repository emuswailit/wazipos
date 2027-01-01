// components/onboarding/GetStartedWizard.tsx — "Get started": the sign-up wizard after the account exists.
//
// One universal multistep form (phones, tablets, web), right after Create account (and for Google /
// Facebook sign-ups and existing users too):
//
//   1. Phone      the 6-digit SMS code (verifyApi). Add / correct the number here. Needed for a business.
//   2. Email      confirm the email link. Skippable, but a business needs it (2026-12-11).
//   3. Business   optional: "I'm here to shop" or pick a type of business → name, place, payout
//                 (components/business/StartSelling BusinessStep). Confirmed phone + email; Google /
//                 Facebook sign-ups too: everyone gives their ID or passport and photos of it first (ProfileStep).
//   4. Collection optional, for a business that can have one: the business's own collection account.
//      account   National ID checked with IPRS + mobile-money number → SMS code → opened
//                 (walletApi.openBusinessWallet = payments/utils/entity_wallets.open_for_user).
//   5. Done       a summary; WaziPOS (info@wazipos.co.ke) is emailed what was set up — the server
//                 builds the email from its own records (verifyApi.completeSignup).

import { C } from '@/utils/looks';
import sellerApi, { type SellerReadiness } from '@/api/sellerOnboardingApi';
import { getCampaignSource } from '@/utils/campaignSource';
import verifyApi, { type MyVerification } from '@/api/verifyApi';
import walletApi, { errorOf, isOk, type BusinessWallet } from '@/api/walletApi';
import { BusinessStep, ProfileStep } from '@/components/business/StartSelling';
import IdentityVerify from '@/components/identity/IdentityVerify';
import { CustomTextField } from '@/components/common/CustomTextField';
import { InlineNotice, PrimaryCTA, SoftButton } from '@/components/ui/pos';
import { useAuth } from '@/context/AuthContext';
import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import networkApi from '@/api/networkApi';
import { ArrowRight, Check } from 'lucide-react-native';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Linking, Platform, Pressable, ScrollView, Text, View } from 'react-native';
import { t as tx } from '@/utils/i18n';
import { inboxFor, useEmailConfirmedWatch } from './useEmailConfirmedWatch';

type StepKey = 'phone' | 'business' | 'collection' | 'email' | 'done';
type Outcome = 'done' | 'skipped' | null;

const STEPS: { key: StepKey; label: string; icon: any }[] = [
    { key: 'phone', label: 'Phone', icon: 'chatbubble-ellipses-outline' },
    { key: 'email', label: 'Email', icon: 'mail-outline' },
    { key: 'business', label: 'Business', icon: 'storefront-outline' },
    { key: 'collection', label: 'Collections', icon: 'wallet-outline' },
    { key: 'done', label: 'Done', icon: 'checkmark-done-outline' },
];

const KE_PHONE = /^(?:\+?254|0)?(7|1)\d{8}$/;



const ok = (res: any) => !!res?.ok && String(res?.data?.response_code) === '0';
const errText = (res: any, fallback: string) => {
    const e = res?.data?.errors;
    return (Array.isArray(e) && e.length ? e.join(' ') : null) || res?.data?.response_message || res?.problem || fallback;
};

export default function GetStartedWizard() {
    const { theme, login } = useAuth() as any;
    const router = useRouter();
    // ?wallet=1: they ticked "Also open a WaziPOS wallet" on Create account (opened once the phone is confirmed).
    const params = useLocalSearchParams<{ wallet?: string; next?: string }>();
    const [step, setStep] = useState<StepKey>('phone');
    const [outcomes, setOutcomes] = useState<Record<StepKey, Outcome>>({ phone: null, business: null, collection: null, email: null, done: null });
    const [verification, setVerification] = useState<MyVerification | null>(null);
    const [readiness, setReadiness] = useState<SellerReadiness | null>(null);
    const [createdBusiness, setCreatedBusiness] = useState<{ title: string; type: string } | null>(null);
    const [collection, setCollection] = useState<BusinessWallet | null>(null);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [walletNote, setWalletNote] = useState<{ text: string; ok: boolean } | null>(null);

    const loadVerification = useCallback(async () => {
        const res: any = await verifyApi.status().catch(() => null);
        if (ok(res) || res?.data?.verification) {
            setVerification(res.data.verification);
            return res.data.verification as MyVerification;
        }
        setLoadError(errText(res, tx("Could not load your account. Pull to retry.")));
        return null;
    }, []);

    const loadReadiness = useCallback(async () => {
        const res: any = await sellerApi.getReadiness().catch(() => null);
        if (ok(res)) setReadiness(res.data.readiness);
        return ok(res) ? (res.data.readiness as SellerReadiness) : null;
    }, []);

    // Start where they are: a confirmed phone skips step 1.
    useEffect(() => {
        void (async () => {
            const v = await loadVerification();
            void loadReadiness();
            if (v?.phone_verified) {
                setOutcomes((o) => ({ ...o, phone: 'done', ...(v.email_verified ? { email: 'done' } : {}) }));
                setStep(v.email_verified ? 'business' : 'email');
            }
        })();
    }, [loadVerification, loadReadiness]);

    const mark = (key: StepKey, value: Outcome) => setOutcomes((o) => ({ ...o, [key]: value }));
    const go = (key: StepKey) => setStep(key);

    /** The personal WaziPOS wallet they asked for on Create account: JamboPay opens it on a confirmed phone. */
    const openPersonalWallet = async () => {
        if (params.wallet !== '1') return;
        try {
            const res: any = await walletApi.open();
            setWalletNote(
                isOk(res)
                    ? { text: tx("Your personal WaziPOS wallet is open too (Profile → Wallet)."), ok: true }
                    : { text: tx("Your personal wallet was not opened: {value}. Open it later from your profile.", { value: errorOf(res, 'JamboPay did not accept it') }), ok: false },
            );
        } catch {
            setWalletNote({ text: tx("Your personal wallet was not opened. Open it later from your profile."), ok: false });
        }
    };

    const afterPhone = (confirmed: boolean) => {
        mark('phone', confirmed ? 'done' : 'skipped');
        if (confirmed) {
            void loadVerification();
            void openPersonalWallet();
        }
        go('email');
    };

    /** A business needs a confirmed phone and email: without both, skip to the end. */
    const afterEmail = (confirmed: boolean) => {
        mark('email', confirmed ? 'done' : 'skipped');
        if (confirmed && outcomes.phone === 'done') {
            void loadReadiness();
            go('business');
        } else {
            mark('business', 'skipped');
            mark('collection', 'skipped');
            go('done');
        }
    };

    const afterBusiness = async (token: string | null) => {
        if (!token) {
            mark('business', 'skipped');
            mark('collection', 'skipped');
            go('done');
            return;
        }
        await login(token); // the new business's roles, and it becomes the current business
        mark('business', 'done');
        const r = await loadReadiness();
        const current = r?.businesses?.find((b) => b.current);
        if (current) setCreatedBusiness({ title: current.title, type: current.type_label });
        // Can this kind of business have its own collection account?
        const res: any = await walletApi.businessWallet().catch(() => null);
        const cw: BusinessWallet | null = isOk(res) ? res.data.collection_wallet : null;
        setCollection(cw);
        if (cw?.rule) go('collection');
        else {
            mark('collection', 'skipped');
            go('done');
        }
    };

    const visible = useMemo(() => STEPS, []);
    const index = visible.findIndex((s) => s.key === step);

    return (
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1, backgroundColor: theme.background }}>
            <ScrollView contentContainerStyle={{ flexGrow: 1, alignItems: 'center', padding: 16, paddingBottom: 48 }} keyboardShouldPersistTaps="handled">
                <View
                    className="w-full rounded-3xl p-5 md:p-8"
                    style={{
                        maxWidth: 640,
                        gap: 20,
                        backgroundColor: theme.panel,
                        ...(Platform.OS === 'web' ? ({ boxShadow: '0 10px 40px rgba(15,23,42,0.08)' } as any) : { elevation: 3 }),
                    }}
                >
                    <Stepper steps={visible} index={index} outcomes={outcomes} onJump={(k) => (outcomes[k] && k !== 'done' ? go(k) : undefined)} />

                    {loadError ? <InlineNotice message={loadError} /> : null}
                    {!verification && !loadError ? <ActivityIndicator color={theme.primary} /> : null}

                    {verification && step === 'phone' ? <PhoneStep verification={verification} onDone={afterPhone} /> : null}

                    {step === 'business' ? (
                        <BusinessChoice
                            readiness={readiness}
                            onReload={loadReadiness}
                            onSkip={() => void afterBusiness(null)}
                            onCreated={(token) => afterBusiness(token)}
                            onEditPhone={() => go('phone')}
                        />
                    ) : null}

                    {step === 'collection' ? (
                        <CollectionStep
                            status={collection}
                            business={createdBusiness?.title}
                            defaultPhone={verification?.phone || ''}
                            onDone={(opened) => {
                                mark('collection', opened ? 'done' : 'skipped');
                                go('done');
                            }}
                        />
                    ) : null}

                    {verification && step === 'email' ? (
                        <EmailStep
                            verification={verification}
                            onDone={afterEmail}
                        />
                    ) : null}

                    {step === 'done' ? (
                        <DoneStep
                            outcomes={outcomes}
                            business={createdBusiness}
                            walletNote={walletNote}
                            onFinish={() => router.replace((createdBusiness ? '/(tabs)/business' : params.next === 'wallet' ? '/myWallet' : '/(tabs)') as any)}
                        />
                    ) : null}
                </View>
                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12.5, marginTop: 16 }}>{tx('Powered by JamboPay')}</Text>
            </ScrollView>
        </KeyboardAvoidingView>
    );
}

/* ------------------------------------------------------------------ progress */

function Stepper({ steps, index, outcomes, onJump }: { steps: typeof STEPS; index: number; outcomes: Record<StepKey, Outcome>; onJump: (k: StepKey) => void }) {
    const { theme } = useAuth() as any;
    return (
        <View style={{ gap: 10 }}>
            <View className="flex-row items-center" style={{ gap: 4 }}>
                {steps.map((s, i) => {
                    const o = outcomes[s.key];
                    const active = i === index;
                    const color = o === 'done' ? C.strong : o === 'skipped' ? C.quiet : active ? theme.primary : theme.border;
                    return (
                        <React.Fragment key={s.key}>
                            <Pressable onPress={() => onJump(s.key)} disabled={!o || s.key === 'done'} accessibilityLabel={`${s.label}${o ? `: ${o}` : ''}`} style={{ alignItems: 'center', gap: 4, minWidth: 44 }}>
                                <View
                                    className="w-8 h-8 rounded-full items-center justify-center"
                                    style={{ backgroundColor: o || active ? color : 'transparent', borderWidth: o || active ? 0 : 1.5, borderColor: color }}
                                >
                                    {o === 'done' ? (
                                        <Ionicons name="checkmark" size={16} color="#fff" />
                                    ) : o === 'skipped' ? (
                                        <Ionicons name="play-skip-forward" size={13} color="#fff" />
                                    ) : (
                                        <Ionicons name={s.icon} size={15} color={active ? '#fff' : theme.textDark} />
                                    )}
                                </View>
                                <Text numberOfLines={1} style={{ color: active ? theme.primary : theme.textDark, fontFamily: active ? theme.font.bold : theme.font.medium, fontSize: 12.5 }}>
                                    {s.label}
                                </Text>
                            </Pressable>
                            {i < steps.length - 1 ? (
                                <View style={{ flex: 1, height: 2, borderRadius: 1, marginBottom: 16, backgroundColor: outcomes[s.key] === 'done' ? C.primary : theme.border }} />
                            ) : null}
                        </React.Fragment>
                    );
                })}
            </View>
            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>
                {tx('Step {min} of {count}', { min: Math.min(index + 1, steps.length), count: steps.length })}
            </Text>
        </View>
    );
}

function Heading({ icon, title, text, tone }: { icon: any; title: string; text: string; tone?: string }) {
    const { theme } = useAuth() as any;
    const c = tone ?? theme.primary;
    return (
        <View style={{ gap: 8 }}>
            <View className="w-12 h-12 rounded-2xl items-center justify-center" style={{ backgroundColor: `${c}14` }}>
                <Ionicons name={icon} size={24} color={c} />
            </View>
            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 24 }}>{title}</Text>
            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 14, lineHeight: 20 }}>{text}</Text>
        </View>
    );
}

function TextLink({ label, onPress, muted, disabled }: { label: string; onPress: () => void; muted?: boolean; disabled?: boolean }) {
    const { theme } = useAuth() as any;
    return (
        <Pressable onPress={onPress} disabled={disabled} hitSlop={8} style={{ opacity: disabled ? 0.5 : 1 }}>
            <Text style={{ color: muted ? theme.textDark : theme.primary, fontFamily: theme.font.bold, fontSize: 14 }}>{label}</Text>
        </Pressable>
    );
}

/** Resend allowed again after this many seconds. */
function useCooldown(seconds = 30) {
    const [left, setLeft] = useState(0);
    const timer = useRef<ReturnType<typeof setInterval> | null>(null);
    const start = useCallback(() => {
        setLeft(seconds);
        if (timer.current) clearInterval(timer.current);
        timer.current = setInterval(() => setLeft((s) => (s <= 1 ? (timer.current && clearInterval(timer.current), 0) : s - 1)), 1000);
    }, [seconds]);
    useEffect(() => () => void (timer.current && clearInterval(timer.current)), []);
    return { left, start };
}

/* ------------------------------------------------------------------ 1. phone */

function PhoneStep({ verification, onDone }: { verification: MyVerification; onDone: (confirmed: boolean) => void }) {
    const { theme } = useAuth() as any;
    const [phone, setPhone] = useState(verification.phone || '');
    const [sentTo, setSentTo] = useState<string | null>(verification.phone_code_pending && verification.phone ? verification.phone : null);
    const [code, setCode] = useState('');
    const [busy, setBusy] = useState<'send' | 'confirm' | null>(null);
    const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(
        verification.phone_sms_error ? { text: `We couldn't text your phone just now (${verification.phone_sms_error}). Send a new code.`, ok: false } : null,
    );
    const cooldown = useCooldown(30);
    const clean = phone.replace(/[\s\-().]/g, '');
    const valid = KE_PHONE.test(clean);

    const send = async () => {
        setBusy('send');
        setMsg(null);
        try {
            const res: any = await verifyApi.sendPhoneCode(undefined, clean !== (verification.phone || '') ? clean : undefined);
            if (ok(res)) {
                setSentTo(clean);
                setCode('');
                cooldown.start();
                setMsg({ text: tx('Code sent to {clean}.', { clean }), ok: true });
            } else setMsg({ text: errText(res, tx("The code could not be sent.")), ok: false });
        } catch (e: any) {
            setMsg({ text: e?.message || tx('Could not reach the server.'), ok: false });
        } finally {
            setBusy(null);
        }
    };
    const confirm = async (value: string = code) => {
        setBusy('confirm');
        setMsg(null);
        try {
            const res: any = await verifyApi.confirmPhone(value);
            if (ok(res)) onDone(true);
            else setMsg({ text: errText(res, 'That code did not work.'), ok: false });
        } catch (e: any) {
            setMsg({ text: e?.message || tx('Could not reach the server.'), ok: false });
        } finally {
            setBusy(null);
        }
    };

    return (
        <View style={{ gap: 16 }}>
            <Heading
                icon="chatbubble-ellipses-outline"
                title={tx('Confirm your phone')}
                text={tx('We text a 6-digit code to show the number is yours. You need it to run a business, receive payouts and get order updates.')}
            />
            <CustomTextField label={tx('Phone number')} value={phone} onChangeText={setPhone} placeholder="0712345678" keyboardType="phone-pad" textContentType="telephoneNumber" />
            {phone && !valid ? <Text style={{ color: C.danger, fontFamily: theme.font.medium, fontSize: 13 }}>{tx('Enter a Kenyan number, e.g. 0712345678')}</Text> : null}

            {sentTo ? (
                <>
                    <CustomTextField
                        label={tx('Code sent to {sentTo}', { sentTo })}
                        value={code}
                        onChangeText={(t) => {
                            const c = t.replace(/[^0-9]/g, '').slice(0, 6);
                            setCode(c);
                            // All six digits in (typed, pasted or filled from the SMS): confirm straight away.
                            if (c.length === 6 && c !== code && !busy) void confirm(c);
                        }}
                        placeholder="••••••"
                        keyboardType="number-pad"
                        textContentType="oneTimeCode"
                        autoComplete="sms-otp"
                        maxLength={6}
                    />
                    {msg ? <InlineNotice tone={msg.ok ? 'success' : 'danger'} message={msg.text} /> : null}
                    <PrimaryCTA label={tx('Confirm phone')} icon={Check} onPress={() => void confirm()} loading={busy === 'confirm'} disabled={!!busy || code.length !== 6} />
                    <View className="flex-row items-center justify-between gap-3">
                        <TextLink
                            label={busy === 'send' ? tx('Sending…') : cooldown.left ? tx('Send a new code in {left}s', { left: cooldown.left }) : tx('Send a new code')}
                            onPress={() => void send()}
                            disabled={!!busy || !!cooldown.left || !valid}
                        />
                        <TextLink label={tx('Skip — just shop')} muted onPress={() => onDone(false)} disabled={!!busy} />
                    </View>
                </>
            ) : (
                <>
                    {msg ? <InlineNotice tone={msg.ok ? 'success' : 'danger'} message={msg.text} /> : null}
                    <PrimaryCTA label={tx('Send code')} icon={ArrowRight} onPress={() => void send()} loading={busy === 'send'} disabled={!!busy || !valid} />
                    <View className="items-end">
                        <TextLink label={tx('Skip — just shop')} muted onPress={() => onDone(false)} disabled={!!busy} />
                    </View>
                </>
            )}
        </View>
    );
}

/* ------------------------------------------------------------------ 2. business (optional) */

function BusinessChoice({
    readiness,
    onReload,
    onSkip,
    onCreated,
    onEditPhone,
}: {
    readiness: SellerReadiness | null;
    onReload: () => Promise<SellerReadiness | null>;
    onSkip: () => void;
    onCreated: (token: string) => Promise<void>;
    onEditPhone: () => void;
}) {
    const { theme } = useAuth() as any;
    const [mode, setMode] = useState<'choose' | 'create'>('choose');
    useEffect(() => {
        if (!readiness) void onReload();
    }, [readiness, onReload]);

    if (!readiness) return <ActivityIndicator color={theme.primary} />;
    // Shopping, WaziPOS AI, CVs and jobs need no ID; to open a business everyone first gives their
    // ID or passport number and photos of it (with IPRS on: Google / Facebook sign-ups only, as before).
    const idNeeded = (readiness.identity?.iprs_on === false || !!readiness.identity?.social) && readiness.missing.some((m) => m === 'iprs' || m === 'id_photos');
    if (mode === 'create' && idNeeded) {
        return (
            <View style={{ gap: 12 }}>
                <ProfileStep readiness={readiness} onSaved={() => void onReload()} />
                <View className="items-start">
                    <TextLink label={tx('← Back: I\'m just here to shop')} muted onPress={() => setMode('choose')} />
                </View>
            </View>
        );
    }
    if (mode === 'create') {
        return (
            <View style={{ gap: 12 }}>
                <BusinessStep readiness={readiness} onEditProfile={onEditPhone} onCreated={onCreated} hideCollectionWallet />
                <View className="items-start">
                    <TextLink label={tx('← Back: I\'m just here to shop')} muted onPress={() => setMode('choose')} />
                </View>
            </View>
        );
    }
    const owned = readiness.businesses ?? [];
    return (
        <View style={{ gap: 16 }}>
            <Heading
                icon="storefront-outline"
                title={tx('Do you run a business?')}
                text={tx('Optional. Open your shop, restaurant, hotel, salon, transport company or any other kind of business — or just shop and pay on WaziPOS.')}
            />
            {owned.length ? <InlineNotice tone="info" message={tx('You already run {map}. You can add another.', { map: owned.map((b) => b.title).join(', ') })} /> : null}
            <ChoiceCard
                icon="storefront-outline"
                title={tx('Yes, open my business')}
                text={tx('Pick from {count} kinds of business. Name, place and how you get paid — a few minutes.', { count: readiness.business_types.length })}
                onPress={() => setMode('create')}
                primary
            />
            <ChoiceCard icon="bag-handle-outline" title={tx('No, I\'m here to shop and pay')} text={tx('You can open a business any time later from the Business tab.')} onPress={onSkip} />
        </View>
    );
}

function ChoiceCard({ icon, title, text, onPress, primary }: { icon: any; title: string; text: string; onPress: () => void; primary?: boolean }) {
    const { theme } = useAuth() as any;
    return (
        <Pressable
            onPress={onPress}
            className="flex-row items-center rounded-2xl p-4"
            style={{ gap: 14, borderWidth: 1.5, borderColor: primary ? theme.primary : theme.border, backgroundColor: primary ? `${theme.primary}0d` : 'transparent' }}
            accessibilityRole="button"
        >
            <View className="w-11 h-11 rounded-xl items-center justify-center" style={{ backgroundColor: primary ? theme.primary : `${theme.primary}14` }}>
                <Ionicons name={icon} size={22} color={primary ? '#fff' : theme.primary} />
            </View>
            <View style={{ flex: 1, gap: 2 }}>
                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15 }}>{title}</Text>
                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5, lineHeight: 17 }}>{text}</Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color={theme.textDark} />
        </Pressable>
    );
}

/* ------------------------------------------------------------------ 3. collection account (optional) */

/** Also used on its own: app/businessWallet (the Business tab's "Open wallet" prompt). */
export function CollectionStep({
    status,
    business,
    defaultPhone,
    onDone,
    direct = false,
}: {
    status: BusinessWallet | null;
    business?: string;
    defaultPhone: string;
    onDone: (opened: boolean) => void;
    /** They already chose to open it (Business tab prompt): skip the "Open a collection account?" question. */
    direct?: boolean;
}) {
    const { theme } = useAuth() as any;
    const [wants, setWants] = useState<boolean | null>(direct ? true : null);
    const [idNumber, setIdNumber] = useState('');
    const [phone, setPhone] = useState(defaultPhone);
    const [code, setCode] = useState('');
    const [stage, setStage] = useState<'details' | 'code' | 'open'>(
        status?.wallet ? 'open' : status?.setup?.status === 'AWAITING_PHONE_CODE' ? 'code' : 'details',
    );
    const [busy, setBusy] = useState<'start' | 'code' | 'resend' | null>(null);
    const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null);
    const cooldown = useCooldown(30);
    const name = business || status?.entity?.title || 'your business';
    // IPRS off: no number here, the owner's ID and its photos must be in.
    const iprs = status ? status.iprs_on !== false : false;
    const [identified, setIdentified] = useState(status?.owner_identified !== false);
    const idOk = !iprs || /^\d{6,10}$/.test(idNumber.trim());
    const phoneOk = KE_PHONE.test(phone.replace(/\s+/g, ''));

    const run = async (kind: 'start' | 'code' | 'resend', call: () => Promise<any>, onOk: (cw: BusinessWallet | null) => void) => {
        setBusy(kind);
        setMsg(null);
        try {
            const res: any = await call();
            if (isOk(res)) onOk(res.data.collection_wallet ?? null);
            else setMsg({ text: errorOf(res, tx("That did not work. Try again.")), ok: false });
        } catch (e: any) {
            setMsg({ text: e?.message || tx('Could not reach the server.'), ok: false });
        } finally {
            setBusy(null);
        }
    };

    if (stage === 'open') {
        return (
            <View style={{ gap: 16 }}>
                <Heading icon="checkmark-circle-outline" tone={C.strong} title={tx('Collection account open')} text={tx('Customers\' mobile-money payments to {name} now land in its own JamboPay account.', { name })} />
                <PrimaryCTA label={tx('Continue')} icon={ArrowRight} onPress={() => onDone(true)} />
            </View>
        );
    }

    if (wants === null && stage === 'details') {
        return (
            <View style={{ gap: 16 }}>
                <Heading
                    icon="wallet-outline"
                    title={tx('Open a collection account?')}
                    text={tx('Optional. {name} can have its own JamboPay collection account: customers\' mobile-money payments land straight in it. Without one, WaziPOS collects for you and pays your payout account.', { name })}
                />
                <ChoiceCard icon="shield-checkmark-outline" title={tx('Yes, open it')} text={tx('Needs your ID or passport with photos, and a mobile-money number for payout codes.')} onPress={() => setWants(true)} primary />
                <ChoiceCard icon="time-outline" title={tx('Not now')} text={tx('Open it any time from Profile → Business wallet.')} onPress={() => onDone(false)} />
            </View>
        );
    }

    if (stage === 'details' && !iprs && !identified) {
        return <IdentityVerify purpose={tx('so the account is opened in your name')} continueLabel={tx('Continue')} onVerified={() => setIdentified(true)} />;
    }

    return (
        <View style={{ gap: 16 }}>
            <Heading
                icon="shield-checkmark-outline"
                title={stage === 'code' ? tx('Enter the SMS code') : iprs ? tx('Verify your national ID') : tx('Number for payout codes')}
                text={
                    stage === 'code'
                        ? tx('We texted a code to {value}. Enter it to open {name}\'s collection account.', { value: status?.setup?.phone || phone, name })
                        : !iprs
                        ? tx('The mobile-money number receives the codes that release payouts. We text it a code now.')
                        : tx('Your national ID is checked with IPRS (the national registry). The mobile-money number receives the codes that release payouts.')
                }
            />
            {stage === 'details' ? (
                <>
                    {iprs ? <CustomTextField label={tx('National ID number')} value={idNumber} onChangeText={(t) => setIdNumber(t.replace(/[^0-9]/g, '').slice(0, 10))} placeholder="e.g. 12345678" keyboardType="number-pad" /> : null}
                    {idNumber && !idOk ? <Text style={{ color: C.danger, fontFamily: theme.font.medium, fontSize: 13 }}>{tx('A national ID number has 6 to 10 digits')}</Text> : null}
                    <CustomTextField label={tx('Mobile-money number (M-Pesa / Airtel)')} value={phone} onChangeText={setPhone} placeholder="0712345678" keyboardType="phone-pad" />
                    {msg ? <InlineNotice tone={msg.ok ? 'success' : 'danger'} message={msg.text} /> : null}
                    <PrimaryCTA
                        label={iprs ? tx('Verify ID and send code') : tx('Send code')}
                        icon={ArrowRight}
                        loading={busy === 'start'}
                        disabled={!!busy || !idOk || !phoneOk}
                        onPress={() =>
                            void run('start', () => walletApi.openBusinessWallet({ id_number: iprs ? idNumber.trim() : undefined, phone: phone.replace(/\s+/g, '') }), (cw) => {
                                cooldown.start();
                                if (cw?.wallet) setStage('open');
                                else {
                                    setStage('code');
                                    setMsg({ text: iprs ? tx('ID verified. Code sent.') : tx('Code sent'), ok: true });
                                }
                            })
                        }
                    />
                </>
            ) : (
                <>
                    <CustomTextField
                        label={tx('6-digit code')}
                        value={code}
                        onChangeText={(t) => setCode(t.replace(/[^0-9]/g, '').slice(0, 6))}
                        placeholder="••••••"
                        keyboardType="number-pad"
                        textContentType="oneTimeCode"
                        autoComplete="sms-otp"
                        maxLength={6}
                    />
                    {msg ? <InlineNotice tone={msg.ok ? 'success' : 'danger'} message={msg.text} /> : null}
                    <PrimaryCTA
                        label={tx('Open collection account')}
                        icon={Check}
                        loading={busy === 'code'}
                        disabled={!!busy || code.length < 4}
                        onPress={() =>
                            void run('code', () => walletApi.openBusinessWallet({ code }), (cw) => {
                                if (cw?.wallet) setStage('open');
                                else setMsg({ text: cw?.setup?.note || tx('JamboPay is opening the account. Check Profile → Business wallet shortly.'), ok: true });
                            })
                        }
                    />
                    <View className="flex-row items-center justify-between gap-3">
                        <TextLink
                            label={busy === 'resend' ? tx('Sending…') : cooldown.left ? tx('New code in {left}s', { left: cooldown.left }) : tx('Send a new code')}
                            disabled={!!busy || !!cooldown.left}
                            onPress={() =>
                                void run('resend', () => walletApi.openBusinessWallet({ resend: true }), () => {
                                    cooldown.start();
                                    setMsg({ text: tx('A new code was sent.'), ok: true });
                                })
                            }
                        />
                        <TextLink label={tx('Finish later')} muted onPress={() => onDone(false)} disabled={!!busy} />
                    </View>
                </>
            )}
            {stage === 'details' ? (
                <View className="flex-row items-center justify-between gap-3">
                    <TextLink label={tx('← Back')} muted onPress={() => setWants(null)} disabled={!!busy} />
                    <TextLink label={tx('Not now')} muted onPress={() => onDone(false)} disabled={!!busy} />
                </View>
            ) : null}
        </View>
    );
}

/* ------------------------------------------------------------------ 2. email (skippable; a business needs it) */

function EmailStep({ verification, onDone }: { verification: MyVerification; onDone: (confirmed: boolean) => void }) {
    const { theme } = useAuth() as any;
    const [busy, setBusy] = useState<'check' | 'send' | null>(null);
    const [verified, setVerified] = useState(!!verification.email_verified);
    const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null);
    const cooldown = useCooldown(30);
    // Was a link actually emailed? The server records it only when the mail server took it.
    const [linkSent, setLinkSent] = useState(!!verification.email_link_sent_at);
    // None went out at sign-up (e.g. the mail server was down): try once now, by ourselves.
    const autoTried = useRef(false);
    useEffect(() => {
        if (autoTried.current || !verification.has_email || verified || linkSent) return;
        autoTried.current = true;
        setBusy('send');
        verifyApi
            .sendEmailLink()
            .then((res: any) => {
                if (ok(res)) {
                    setLinkSent(true);
                    cooldown.start();
                } else setMsg({ text: errText(res, tx("We couldn't email your link just now. Tap \"Send a new link\" to try again.")), ok: false });
            })
            .catch(() => setMsg({ text: tx("We couldn't email your link just now. Tap \"Send a new link\" to try again."), ok: false }))
            .finally(() => setBusy(null));
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    // The link is opened elsewhere (mail app, another browser): notice it by ourselves and move on.
    useEmailConfirmedWatch(!!verification.has_email && !verified, () => {
        setVerified(true);
        setTimeout(() => onDone(true), 1200);
    });
    const inbox = inboxFor(verification.email);

    if (!verification.has_email) {
        // No real email on the account (e.g. some social sign-ups): nothing to confirm.
        return (
            <View style={{ gap: 16 }}>
                <Heading icon="mail-outline" title={tx('Email')} text={tx('There\'s no email address on your account to confirm. Add one from your profile; you\'ll need a confirmed email to open a business.')} />
                <PrimaryCTA label={tx('Continue')} icon={ArrowRight} onPress={() => onDone(false)} />
            </View>
        );
    }
    const check = async () => {
        setBusy('check');
        setMsg(null);
        try {
            const res: any = await verifyApi.status();
            if (res?.data?.verification?.email_verified) setVerified(true);
            else setMsg({ text: tx('Not confirmed yet. Open the link in the email, then check again.'), ok: false });
        } catch (e: any) {
            setMsg({ text: e?.message || tx('Could not reach the server.'), ok: false });
        } finally {
            setBusy(null);
        }
    };
    const resend = async () => {
        setBusy('send');
        setMsg(null);
        try {
            const res: any = await verifyApi.sendEmailLink();
            if (ok(res)) {
                cooldown.start();
                setLinkSent(true);
                setMsg({ text: tx('A new link was sent to {email}.', { email: verification.email }), ok: true });
            } else setMsg({ text: errText(res, tx("The email could not be sent.")), ok: false });
        } catch (e: any) {
            setMsg({ text: e?.message || tx('Could not reach the server.'), ok: false });
        } finally {
            setBusy(null);
        }
    };

    return (
        <View style={{ gap: 16 }}>
            <Heading
                icon={verified ? 'mail-open-outline' : 'mail-outline'}
                tone={verified ? C.strong : undefined}
                title={verified ? tx('Email confirmed') : tx('Confirm your email')}
                text={verified ? tx('{email} is confirmed.', { email: verification.email }) : !linkSent ? (busy === 'send' ? tx('Sending a confirmation link to {email}…', { email: verification.email }) : tx("We haven't been able to email a link to {email} yet. Tap \"Send a new link\".", { email: verification.email })) : tx("We sent a link to {email}. Open it on any device. You need a confirmed email to open a business; if you're only here to shop you can do this later (the link works for 3 days).", { email: verification.email })}
            />
            {msg ? <InlineNotice tone={msg.ok ? 'success' : 'warning'} message={msg.text} /> : null}
            {!verified ? (
                <View className="flex-row items-center" style={{ gap: 8 }}>
                    <ActivityIndicator size="small" color={theme.primary} />
                    <Text style={{ flex: 1, color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5 }}>
                        {tx('Waiting for you to open the link — this page moves on by itself. Check spam if it is not in your inbox.')}
                    </Text>
                </View>
            ) : null}
            {!verified && inbox ? (
                <SoftButton label={tx('Open {inbox}', { inbox: inbox.label })} icon={ArrowRight} tone="neutral" onPress={() => void Linking.openURL(inbox.url)} />
            ) : null}
            {!verified ? (
                <View className="flex-row" style={{ gap: 10 }}>
                    <SoftButton label={busy === 'check' ? tx('Checking…') : tx('I\'ve opened it')} tone="neutral" onPress={() => void check()} disabled={!!busy} style={{ flex: 1 }} />
                    <SoftButton
                        label={busy === 'send' ? tx('Sending…') : cooldown.left ? tx('New link in {left}s', { left: cooldown.left }) : tx('Send a new link')}
                        tone="neutral"
                        onPress={() => void resend()}
                        disabled={!!busy || !!cooldown.left}
                        style={{ flex: 1 }}
                    />
                </View>
            ) : null}
            <PrimaryCTA label={verified ? tx('Continue') : tx('Continue — I\'ll confirm later')} icon={ArrowRight} onPress={() => onDone(verified)} />
        </View>
    );
}

/* ------------------------------------------------------------------ 5. done (WaziPOS is emailed) */

function DoneStep({
    outcomes,
    business,
    walletNote,
    onFinish,
}: {
    outcomes: Record<StepKey, Outcome>;
    business: { title: string; type: string } | null;
    walletNote: { text: string; ok: boolean } | null;
    onFinish: () => void;
}) {
    const { theme } = useAuth() as any;
    const [notice, setNotice] = useState<{ text: string; ok: boolean } | null>(null);
    const told = useRef(false);
    /** No agent link (the phone app has none): the person may type the phone number of the agent who helped them. */
    const [askAgent, setAskAgent] = useState(false);
    const [agentPhone, setAgentPhone] = useState('');
    const [agentNote, setAgentNote] = useState<{ text: string; ok: boolean } | null>(null);
    const [linking, setLinking] = useState(false);
    const linkAgent = async () => {
        if (agentPhone.trim().length < 9) return setAgentNote({ text: tx("Enter the agent's phone number."), ok: false });
        setLinking(true);
        try {
            const res: any = await networkApi.setReferral({ agent_phone: agentPhone.trim() });
            const linked = !!res?.data?.referral?.linked;
            setAgentNote(
                linked
                    ? { text: tx("Thank you: your agent will be in touch to help you get started."), ok: true }
                    : { text: tx("That number isn't an active WaziPOS agent's. Check it, or skip this."), ok: false },
            );
            if (linked) setAskAgent(false);
        } finally {
            setLinking(false);
        }
    };

    // Tell WaziPOS once: the server emails info@wazipos.co.ke a summary built from its own records.
    useEffect(() => {
        if (told.current) return;
        told.current = true;
        getCampaignSource()
            .then(async (source) => {
                // Signed up through an agent's link: the person and the business they just opened are the agent's.
                if (source?.agent) await networkApi.setReferral(source.agent).catch(() => undefined);
                else setAskAgent(true);
                return verifyApi.completeSignup(source as Record<string, string> | null);
            })
            .then((res: any) => {
                const s = res?.data?.signup;
                setNotice(s ? { text: s.sent ? tx('WaziPOS has been told about your sign-up.') : s.note, ok: !!s.sent } : null);
            })
            .catch(() => setNotice(null));
    }, []);

    const rows: { label: string; value: string; state: Outcome }[] = [
        { label: tx('Phone'), value: outcomes.phone === 'done' ? 'Confirmed' : tx("Not confirmed — confirm it from your profile"), state: outcomes.phone },
        { label: tx('Business'), value: business ? `${business.title} · ${business.type}` : tx("None — open one any time from the Business tab"), state: business ? 'done' : 'skipped' },
        ...(business
            ? [{ label: tx('Collection account'), value: outcomes.collection === 'done' ? 'Open' : tx("Not now — Profile → Business wallet"), state: outcomes.collection }]
            : []),
        { label: tx('Email'), value: outcomes.email === 'done' ? 'Confirmed' : tx("Confirm later with the emailed link"), state: outcomes.email },
    ];

    return (
        <View style={{ gap: 18 }}>
            <Heading
                icon="sparkles-outline"
                tone={C.strong}
                title={tx('You\'re all set')}
                text={business ? tx('Welcome to WaziPOS. WaziPOS reviews {title} and lets you know by email and SMS once it\'s approved.', { title: business.title }) : tx('Welcome to WaziPOS. You can shop, pay and open a business any time.')}
            />
            <View className="rounded-2xl" style={{ borderWidth: 1, borderColor: theme.border, overflow: 'hidden' }}>
                {rows.map((r, i) => (
                    <View key={r.label} className="flex-row items-center px-4 py-3" style={{ gap: 12, borderTopWidth: i ? 1 : 0, borderTopColor: theme.border }}>
                        <Ionicons
                            name={r.state === 'done' ? 'checkmark-circle' : 'ellipse-outline'}
                            size={20}
                            color={r.state === 'done' ? C.strong : C.quiet}
                        />
                        <View style={{ flex: 1 }}>
                            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14.5 }}>{r.label}</Text>
                            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5 }}>{r.value}</Text>
                        </View>
                    </View>
                ))}
            </View>
            {walletNote ? <InlineNotice tone={walletNote.ok ? 'success' : 'warning'} message={walletNote.text} /> : null}
            {notice ? <InlineNotice tone={notice.ok ? 'success' : 'info'} message={notice.text} /> : null}
            {askAgent ? (
                <View style={{ gap: 8 }}>
                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14.5 }}>{tx('Did a WaziPOS agent help you? (optional)')}</Text>
                    <CustomTextField label={tx('Agent\'s phone number')} value={agentPhone} onChangeText={setAgentPhone} keyboardType="phone-pad" placeholder={tx('07XX XXX XXX')} />
                    <SoftButton label={linking ? tx('Linking…') : tx('Link my agent')} icon={Check} onPress={() => void linkAgent()} disabled={linking} />
                </View>
            ) : null}
            {agentNote ? <InlineNotice tone={agentNote.ok ? 'success' : 'warning'} message={agentNote.text} /> : null}
            <PrimaryCTA label={business ? tx('Go to my business') : tx('Start using WaziPOS')} icon={ArrowRight} onPress={onFinish} />
        </View>
    );
}
