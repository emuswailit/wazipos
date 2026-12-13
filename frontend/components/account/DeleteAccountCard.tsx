// components/account/DeleteAccountCard.tsx
//
// Profile → "Delete my account" (Google Play requires deletion inside the app).
// Shows what deletion means, anything still blocking it (a business the person owns,
// money left in their wallet), then a code to their phone + typing DELETE.
// The server anonymises and deactivates the account; legal records are kept
// (wazipos.co.ke/data-deletion).

import verifyApi from '@/api/verifyApi';
import { CustomTextField } from '@/components/common/CustomTextField';
import { AdminSheet, SheetButton, useListTokens, webPointer } from '@/components/common/listScreen';
import { Notice } from '@/components/salons/shared';
import { useAuth } from '@/context/AuthContext';
import { router } from 'expo-router';
import React, { useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { t } from '@/utils/i18n';

const ok = (res: any) => res?.ok && res.data?.response_code === 0;
const errorsOf = (res: any, fallback: string): string[] => {
    const e = res?.data?.errors ?? res?.data?.response_errors;
    if (Array.isArray(e) && e.length) return e.map(String);
    return [res?.data?.response_message || fallback];
};

export default function DeleteAccountCard() {
    const { theme } = useListTokens();
    const { logoutLocal } = useAuth();
    const [open, setOpen] = useState(false);
    const [loading, setLoading] = useState(false);
    const [blockers, setBlockers] = useState<string[]>([]);
    const [sentTo, setSentTo] = useState<string | null>(null);
    const [code, setCode] = useState('');
    const [confirm, setConfirm] = useState('');
    const [busy, setBusy] = useState<'send' | 'delete' | null>(null);
    const [errors, setErrors] = useState<string[]>([]);

    const start = async () => {
        setOpen(true);
        setErrors([]);
        setSentTo(null);
        setCode('');
        setConfirm('');
        setLoading(true);
        const res: any = await verifyApi.deleteStatus().catch(() => null);
        setLoading(false);
        if (ok(res)) setBlockers(res.data.deletion?.blockers ?? []);
        else setErrors(errorsOf(res, t("Could not check your account. Try again.")));
    };

    const sendCode = async () => {
        setBusy('send');
        setErrors([]);
        const res: any = await verifyApi.sendDeleteCode().catch(() => null);
        setBusy(null);
        if (ok(res)) setSentTo(res.data.code?.sent_to ?? 'your phone');
        else setErrors(errorsOf(res, t("The code was not sent. Try again.")));
    };

    const remove = async () => {
        setErrors([]);
        // Unsent work could never reach the server after the account is gone (utils/offlineGuard).
        const { unsyncedSummary, describeUnsynced } = require('@/utils/offlineGuard');
        const pending = await unsyncedSummary();
        if (pending.total > 0) {
            setErrors([t("This device has {value} that haven't reached the server. Connect and let them sync before deleting your account.", { value: describeUnsynced(pending.items) })]);
            return;
        }
        setBusy('delete');
        const res: any = await verifyApi.deleteMyAccount(code.trim(), confirm.trim()).catch(() => null);
        setBusy(null);
        if (!ok(res)) {
            setErrors(errorsOf(res, t("Your account was not deleted. Try again.")));
            return;
        }
        setOpen(false);
        await logoutLocal(); // the account (and its sessions) are gone: no sign-out request, no prompt
        router.replace('/welcome' as any);
    };

    const canDelete = !!sentTo && code.trim().length >= 6 && confirm.trim().toUpperCase() === 'DELETE';

    return (
        <>
            <Pressable onPress={() => void start()} accessibilityRole="button" style={{ alignSelf: 'center', marginTop: 18, paddingVertical: 8, paddingHorizontal: 12, ...webPointer }}>
                <Text style={{ color: theme.textDark, fontFamily: theme.font.semibold, fontSize: 13, textDecorationLine: 'underline' }}>{t('Delete my account')}</Text>
            </Pressable>

            {open ? (
                <AdminSheet
                    visible
                    onClose={() => setOpen(false)}
                    title={t('Delete my account')}
                    subtitle={t('This can\'t be undone')}
                    icon="trash-outline"
                    accent="#ef4444"
                    width={520}
                    footer={
                        <View className="flex-row flex-wrap" style={{ gap: 10 }}>
                            <SheetButton label={t('Keep my account')} variant="secondary" grow onPress={() => setOpen(false)} />
                            {sentTo ? (
                                <SheetButton label={t('Delete my account')} icon="trash-outline" variant="danger" grow loading={busy === 'delete'} loadingLabel={t('Deleting…')} disabled={!canDelete} onPress={() => void remove()} />
                            ) : (
                                <SheetButton label={t('Send me a code')} icon="chatbubble-ellipses-outline" variant="danger" grow loading={busy === 'send'} loadingLabel={t('Sending…')} disabled={loading || blockers.length > 0} onPress={() => void sendCode()} />
                            )}
                        </View>
                    }
                >
                    <View style={{ gap: 12 }}>
                        <Text style={{ color: theme.text, fontFamily: theme.font.medium, fontSize: 14, lineHeight: 21 }}>
                            {t('Your name, phone, email, ID details and photos are wiped, Google or Facebook sign-in is unlinked, and you are signed out on every device.')}
                        </Text>
                        <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13, lineHeight: 20 }}>
                            {t('Kenyan law requires us to keep payment, payout, tax and pharmacy dispensing records for a set period. They stay, without your details, then are deleted.')}
                        </Text>
                        <Pressable onPress={() => router.push('/data-deletion' as any)} accessibilityRole="link" style={webPointer}>
                            <Text style={{ color: theme.primary, fontFamily: theme.font.bold, fontSize: 13 }}>{t('Read more about deletion')}</Text>
                        </Pressable>

                        {loading ? <ActivityIndicator color={theme.primary} /> : null}

                        {blockers.length ? (
                            <View style={{ gap: 8 }}>
                                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{t('Before you can delete it')}</Text>
                                {blockers.map((b) => (
                                    <Notice key={b} tone="info" text={b} />
                                ))}
                            </View>
                        ) : null}

                        {sentTo ? (
                            <View style={{ gap: 10 }}>
                                <Notice tone="info" text={t('We sent a 6-digit code to {sentTo}. It expires in 10 minutes.', { sentTo })} />
                                <CustomTextField label={t('Code')} value={code} onChangeText={setCode} keyboardType="number-pad" maxLength={6} placeholder="123456" />
                                <CustomTextField label={t('Type DELETE to confirm')} value={confirm} onChangeText={setConfirm} autoCapitalize="characters" autoCorrect={false} placeholder="DELETE" />
                                <Pressable onPress={() => void sendCode()} disabled={busy === 'send'} style={webPointer}>
                                    <Text style={{ color: theme.primary, fontFamily: theme.font.bold, fontSize: 13 }}>{t('Send a new code')}</Text>
                                </Pressable>
                            </View>
                        ) : null}

                        {errors.map((e) => (
                            <Notice key={e} text={e} />
                        ))}
                    </View>
                </AdminSheet>
            ) : null}
        </>
    );
}
