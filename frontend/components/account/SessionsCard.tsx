// components/account/SessionsCard.tsx
//
// Devices & sign-ins (backend authentication/sessions_api.py). An account is signed
// in on one device at a time: signing in elsewhere signs the other device out and
// emails the account holder. Here the user sees every sign-in and sign-out (device,
// app or browser, IP, when, why it ended) and can sign out any device still signed in.

import { C } from '@/utils/looks';
import sessionsApi, { type MySessions, type SignInSession } from '@/api/sessionsApi';
import { Button } from '@/components/common/Button';
import { useListTokens } from '@/components/common/listScreen';
import { useAuth } from '@/context/AuthContext';
import { Ionicons } from '@expo/vector-icons';
import React, { useCallback, useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { t } from '@/utils/i18n';

const ok = (res: any) => res?.ok && res.data?.response_code === 0;
const errorOf = (res: any, fallback: string) => {
    const e = res?.data?.errors;
    return (Array.isArray(e) ? e[0] : null) || res?.data?.response_message || fallback;
};

const when = (iso: string | null) => {
    if (!iso) return '';
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? '' : d.toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
};

const ICONS: Record<string, keyof typeof Ionicons.glyphMap> = {
    WEB: 'desktop-outline',
    ANDROID: 'logo-android',
    IOS: 'logo-apple',
    SCRIPT: 'code-slash-outline',
};

export default function SessionsCard({ style }: { style?: object }) {
    const { theme, cardBorder } = useListTokens();
    const { logoutLocal } = useAuth();
    const [data, setData] = useState<MySessions | null>(null);
    const [busy, setBusy] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [showHistory, setShowHistory] = useState(false);

    const load = useCallback(async () => {
        const res: any = await sessionsApi.getMySessions().catch(() => null);
        if (ok(res)) setData(res.data.sessions);
    }, []);

    useEffect(() => {
        void load();
    }, [load]);

    const signOut = async (s: SignInSession) => {
        setBusy(s.id);
        setError(null);
        const res: any = await sessionsApi.signOutSession(s.id).catch(() => null);
        setBusy(null);
        if (!ok(res)) return setError(errorOf(res, t("Not signed out. Try again.")));
        if (res.data.data?.signed_out_this_device) return void logoutLocal();
        if (res.data.data?.sessions) setData(res.data.data.sessions);
    };

    const signOutOthers = async () => {
        setBusy('others');
        setError(null);
        const res: any = await sessionsApi.signOutOtherDevices().catch(() => null);
        setBusy(null);
        if (ok(res)) setData(res.data.data.sessions);
        else setError(errorOf(res, t("Not signed out. Try again.")));
    };

    if (!data) return null;

    const others = data.active.filter((s) => !s.is_current);
    const past = data.history.filter((s) => !s.is_active);

    const line = (s: SignInSession, action?: React.ReactNode) => (
        <View key={s.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <View
                style={{
                    width: 38, height: 38, borderRadius: 12, alignItems: 'center', justifyContent: 'center',
                    backgroundColor: s.is_active ? (s.is_current ? C.a(C.strong, 0.12) : C.a(C.danger, 0.12)) : `${theme.textDark}1a`,
                }}
            >
                <Ionicons name={ICONS[s.source] ?? 'phone-portrait-outline'} size={18} color={s.is_active ? (s.is_current ? C.strong : C.danger) : theme.textDark} />
            </View>
            <View style={{ flex: 1, minWidth: 0 }}>
                <Text numberOfLines={2} style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>
                    {s.device}
                    {s.is_current ? <Text style={{ color: C.strong }}>  {t('· This device')}</Text> : null}
                </Text>
                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13, marginTop: 2 }}>
                    {[s.source_label, s.ip ? `IP ${s.ip}` : null].filter(Boolean).join(' · ')}
                </Text>
                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13, marginTop: 1 }}>
                    {t('Signed in {when}', { when: when(s.signed_in_at) })}
                    {s.is_active
                        ? s.last_seen_at ? t(' · active {when}', { when: when(s.last_seen_at) }) : ''
                        : t(' · signed out {when}{value}', { when: when(s.signed_out_at), value: s.end_reason_label ? ` (${s.end_reason_label.toLowerCase()})` : '' })}
                </Text>
            </View>
            {action}
        </View>
    );

    return (
        <View style={[{ marginTop: 16, padding: 16, borderRadius: 16, borderWidth: 1, gap: 14, borderColor: cardBorder, backgroundColor: theme.panel }, style]}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <Ionicons name="shield-checkmark-outline" size={20} color={theme.primary} />
                <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15.5 }}>{t('Devices & sign-ins')}</Text>
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5, marginTop: 2 }}>{t('{one_device_rule} We email you whenever that happens.', { one_device_rule: data.one_device_rule })}
                    </Text>
                </View>
            </View>

            {data.active.map((s) =>
                line(
                    s,
                    <Button variant={s.is_current ? 'outline' : 'danger'} size="sm" fullWidth={false} loading={busy === s.id} onPress={() => void signOut(s)}>
                        {t('Sign out')}
                    </Button>
                )
            )}

            {others.length ? (
                <View style={{ gap: 8 }}>
                    <Text style={{ color: C.danger, fontFamily: theme.font.semibold, fontSize: 13.5 }}>
                        {t('Don’t recognise a device? Sign it out, then change your password.')}
                    </Text>
                    <Button variant="danger" icon="log-out-outline" loading={busy === 'others'} onPress={() => void signOutOthers()} fullWidth>
                        {t('Sign out other devices')}
                    </Button>
                </View>
            ) : null}

            {past.length ? (
                <View style={{ gap: 12 }}>
                    <Button variant="ghost" size="sm" icon={showHistory ? 'chevron-up' : 'chevron-down'} onPress={() => setShowHistory((v) => !v)}>
                        {showHistory ? t('Hide sign-in history') : t('Sign-in history ({count})', { count: past.length })}
                    </Button>
                    {showHistory ? past.map((s) => line(s)) : null}
                </View>
            ) : null}

            {error ? <Text style={{ color: C.danger, fontFamily: theme.font.medium, fontSize: 13 }}>{error}</Text> : null}
        </View>
    );
}
