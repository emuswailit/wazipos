// app/(auth)/passwordReset.tsx — "Forgot password?"
//
//   1. Phone number or email → a 6-digit code by SMS (phone) or email
//      (backend authentication/utils/password_reset.py; the same answer whether or not an
//      account matches, so nobody can find out who has an account).
//   2. The code + a new password → every signed-in device is signed out; sign in again.
//
// Also how accounts first made with Google / Facebook (that sign-in was removed on
// 2026-12-16) set their first password.

import { C } from '@/utils/looks';
import authService from '@/api/authApi';
import LocalePickers from '@/components/common/LocalePicker';
import AuthBrand from '@/components/auth/AuthBrand';
import { CustomTextField } from '@/components/common/CustomTextField';
import { InlineNotice, PrimaryCTA } from '@/components/ui/pos';
import { useAuth } from '@/context/AuthContext';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { ArrowRight, Check } from 'lucide-react-native';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, Text, View } from 'react-native';
import { useT } from '@/utils/i18n';

const ok = (res: any) => !!res?.ok && String(res?.data?.response_code) === '0';
const message = (res: any, fallback: string) => {
    const e = res?.data?.errors;
    return (Array.isArray(e) && e.length ? e.join(' ') : null) || res?.data?.response_message || res?.problem || fallback;
};
const KE_PHONE = /^(?:\+?254|0)?(7|1)\d{8}$/;

function useCooldown(seconds = 60) {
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

export default function PasswordResetScreen() {
    const { theme } = useAuth() as any;
    const { t } = useT();
    const router = useRouter();
    const [stage, setStage] = useState<'ask' | 'code' | 'done'>('ask');
    const [identifier, setIdentifier] = useState('');
    const [code, setCode] = useState('');
    const [password, setPassword] = useState('');
    const [show, setShow] = useState(false);
    const [busy, setBusy] = useState<'send' | 'reset' | null>(null);
    const [note, setNote] = useState<{ text: string; ok: boolean } | null>(null);
    const cooldown = useCooldown(60);

    const id = identifier.trim().includes('@') ? identifier.trim().toLowerCase() : identifier.replace(/[\s\-().]/g, '');
    const idOk = id.includes('@') ? /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(id) : KE_PHONE.test(id);
    const byEmail = id.includes('@');

    const send = async () => {
        setBusy('send');
        setNote(null);
        try {
            const res: any = await authService.sendResetCode(id);
            if (ok(res)) {
                setStage('code');
                cooldown.start();
                setNote({ text: t(byEmail ? 'If an account uses {id}, a 6-digit code is on its way by email (check spam too).' : 'If an account uses {id}, a 6-digit code is on its way by SMS.', { id }), ok: true });
            } else setNote({ text: t(message(res, 'The code could not be sent. Try again.')), ok: false });
        } catch (e: any) {
            setNote({ text: t(e?.message || 'Could not reach the server.'), ok: false });
        } finally {
            setBusy(null);
        }
    };

    const reset = async () => {
        setBusy('reset');
        setNote(null);
        try {
            const res: any = await authService.resetPassword(id, code, password);
            if (ok(res)) setStage('done');
            else setNote({ text: t(message(res, 'Your password could not be changed.')), ok: false });
        } catch (e: any) {
            setNote({ text: t(e?.message || 'Could not reach the server.'), ok: false });
        } finally {
            setBusy(null);
        }
    };

    const card = {
        maxWidth: 480,
        backgroundColor: theme.panel,
        ...(Platform.OS === 'web' ? ({ boxShadow: '0 10px 40px rgba(15,23,42,0.08)' } as any) : { elevation: 3 }),
    };

    return (
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1, backgroundColor: theme.background }}>
            <ScrollView contentContainerStyle={{ flexGrow: 1, alignItems: 'center', justifyContent: 'center', padding: 16, paddingBottom: 40 }} keyboardShouldPersistTaps="handled">
                <View className="w-full rounded-3xl p-5 md:p-8" style={[card, { gap: 18 }]}>
                    <LocalePickers compact style={{ justifyContent: 'flex-end' }} />
                    <View className="items-center" style={{ gap: 14 }}>
                        <AuthBrand />
                        <View className="items-center" style={{ gap: 4 }}>
                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                                {stage === 'done' ? <Ionicons name="checkmark-circle" size={20} color={C.strong} /> : null}
                                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 18 }}>
                                    {stage === 'done' ? t('Password changed') : stage === 'code' ? t('Enter the code') : t('Forgot your password?')}
                                </Text>
                            </View>
                            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 14.5, lineHeight: 20, textAlign: 'center' }}>
                                {stage === 'done'
                                    ? t('Sign in with your new password. For your safety, every device that was signed in has been signed out.')
                                    : stage === 'code'
                                      ? t('Type the 6-digit code we sent, then choose a new password.')
                                      : t("Enter your phone number or email and we'll send you a code to set a new password.")}
                            </Text>
                            {stage === 'ask' ? (
                                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13, lineHeight: 17, textAlign: 'center', opacity: 0.85 }}>
                                    {t('Signed up with Google or Facebook? Use this to add a password.')}
                                </Text>
                            ) : null}
                        </View>
                    </View>

                    {stage === 'ask' ? (
                        <>
                            <CustomTextField
                                label={t('Phone number or email')}
                                value={identifier}
                                onChangeText={setIdentifier}
                                placeholder={t('0712345678 or you@example.com')}
                                autoCapitalize="none"
                                keyboardType="email-address"
                                textContentType="username"
                                autoComplete="username"
                            />
                            {identifier && !idOk ? (
                                <Text style={{ color: C.danger, fontFamily: theme.font.medium, fontSize: 13 }}>{t('Enter a Kenyan phone number (e.g. 0712345678) or an email address.')}</Text>
                            ) : null}
                            {note ? <InlineNotice tone={note.ok ? 'success' : 'danger'} message={note.text} /> : null}
                            <PrimaryCTA label={t('Send code')} icon={ArrowRight} onPress={() => void send()} loading={busy === 'send'} disabled={!!busy || !idOk} />
                        </>
                    ) : null}

                    {stage === 'code' ? (
                        <>
                            {note ? <InlineNotice tone={note.ok ? 'success' : 'danger'} message={note.text} /> : null}
                            <CustomTextField
                                label={t('6-digit code')}
                                value={code}
                                onChangeText={(v) => setCode(v.replace(/[^0-9]/g, '').slice(0, 6))}
                                placeholder="••••••"
                                keyboardType="number-pad"
                                textContentType="oneTimeCode"
                                autoComplete="sms-otp"
                                maxLength={6}
                            />
                            <CustomTextField
                                label={t('New password')}
                                value={password}
                                onChangeText={setPassword}
                                placeholder={t('At least 8 characters')}
                                secureTextEntry={!show}
                                autoCapitalize="none"
                                textContentType="newPassword"
                                autoComplete="new-password"
                            />
                            <Pressable onPress={() => setShow((s) => !s)} className="flex-row items-center self-start" style={{ gap: 6 }}>
                                <Ionicons name={show ? 'eye-off-outline' : 'eye-outline'} size={15} color={theme.primary} />
                                <Text style={{ color: theme.primary, fontFamily: theme.font.bold, fontSize: 13 }}>{t(show ? 'Hide password' : 'Show password')}</Text>
                            </Pressable>
                            {password && password.length < 8 ? (
                                <Text style={{ color: C.danger, fontFamily: theme.font.medium, fontSize: 13 }}>{t('Use at least 8 characters')}</Text>
                            ) : null}
                            <PrimaryCTA label={t('Set new password')} icon={Check} onPress={() => void reset()} loading={busy === 'reset'} disabled={!!busy || code.length !== 6 || password.length < 8} />
                            <View className="flex-row items-center justify-between" style={{ gap: 12 }}>
                                <Pressable onPress={() => void send()} disabled={!!busy || !!cooldown.left} hitSlop={8} style={{ opacity: busy || cooldown.left ? 0.5 : 1 }}>
                                    <Text style={{ color: theme.primary, fontFamily: theme.font.bold, fontSize: 14 }}>
                                        {cooldown.left ? t('New code in {left}s', { left: cooldown.left }) : t('Send a new code')}
                                    </Text>
                                </Pressable>
                                <Pressable onPress={() => { setStage('ask'); setCode(''); setNote(null); }} hitSlop={8}>
                                    <Text style={{ color: theme.textDark, fontFamily: theme.font.bold, fontSize: 14 }}>{t('Use another number or email')}</Text>
                                </Pressable>
                            </View>
                        </>
                    ) : null}

                    {stage === 'done' ? <PrimaryCTA label={t('Sign in')} icon={ArrowRight} onPress={() => router.replace('/(auth)/login' as any)} /> : null}

                    {stage !== 'done' ? (
                        <Pressable onPress={() => router.replace('/(auth)/login' as any)} hitSlop={8} className="items-center py-1">
                            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 14 }}>
                                {t('Remembered it?')} <Text style={{ color: theme.primary, fontFamily: theme.font.bold }}>{t('Sign in')}</Text>
                            </Text>
                        </Pressable>
                    ) : null}
                </View>
            </ScrollView>
        </KeyboardAvoidingView>
    );
}
