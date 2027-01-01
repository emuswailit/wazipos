// components/account/DemoModeCard.tsx
//
// Profile → Demo mode. On: the person sees ONLY demo businesses (sample shops, restaurants,
// hotels, salons loaded for demos) and real businesses disappear; off: the reverse. Nothing
// ordered from a demo business is real and no money moves (the server fences it: core/demo.py).

import { C } from '@/utils/looks';
import verifyApi from '@/api/verifyApi';
import { useListTokens, webPointer } from '@/components/common/listScreen';
import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, Switch, Text, View } from 'react-native';
import { t } from '@/utils/i18n';

const ok = (res: any) => res?.ok && res.data?.response_code === 0;

export default function DemoModeCard() {
    const { theme, cardBorder } = useListTokens();
    const [on, setOn] = useState<boolean | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        verifyApi.demoMode().then((res: any) => ok(res) && setOn(!!res.data.demo?.demo_mode)).catch(() => undefined);
    }, []);

    const toggle = async (next: boolean) => {
        setBusy(true);
        setError(null);
        const res: any = await verifyApi.setDemoMode(next).catch(() => null);
        setBusy(false);
        if (ok(res)) setOn(!!res.data.demo?.demo_mode);
        else setError(res?.data?.response_message || t('Demo mode was not changed. Try again.'));
    };

    if (on === null) return null;
    const amber = C.quiet;
    return (
        <View
            style={{
                marginTop: 16, padding: 16, borderRadius: 16, borderWidth: 1, gap: 8,
                borderColor: on ? C.a(C.quiet, 0.45) : cardBorder,
                backgroundColor: on ? C.a(C.quiet, 0.08) : theme.panel,
            }}
        >
            <Pressable onPress={() => !busy && toggle(!on)} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, ...webPointer }} accessibilityRole="switch" accessibilityState={{ checked: on }}>
                <View style={{ width: 38, height: 38, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: on ? C.a(C.quiet, 0.16) : C.a(C.strong, 0.1) }}>
                    <Ionicons name="flask-outline" size={19} color={on ? amber : theme.primary} />
                </View>
                <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15 }}>{t('Demo mode')} {on ? t('is on') : ''}</Text>
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5, marginTop: 2 }}>
                        {on
                            ? t('You are seeing sample businesses only. Nothing you order is real and no money moves.')
                            : t('Try WaziPOS with sample shops, restaurants and hotels. Real businesses are hidden while it is on.')}
                    </Text>
                </View>
                {busy ? <ActivityIndicator color={theme.primary} /> : <Switch value={on} onValueChange={toggle} trackColor={{ true: amber }} />}
            </Pressable>
            {on ? (
                <Text style={{ color: amber, fontFamily: theme.font.semibold, fontSize: 13 }}>
                    {t('Pull down to refresh lists you already opened. Turn it off to see real businesses again.')}
                </Text>
            ) : null}
            {error ? <Text style={{ color: C.danger, fontFamily: theme.font.medium, fontSize: 13 }}>{error}</Text> : null}
        </View>
    );
}
