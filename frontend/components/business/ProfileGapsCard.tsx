// components/business/ProfileGapsCard.tsx
//
// "Complete your profile" on the Business tab, read from the login JWT
// (utils/profileFromToken). Sketch profiles (accounts made from just an email with
// Google / Facebook) carry a placeholder name and no phone; buyers, staff and WaziPOS
// need to know who runs a business. Fixes in place:
//   name          saved here (UpdateMyNames; locked once the ID is verified, IPRS sets it),
//                 then the fresh token is signed in so everything sees the new name;
//   confirmations phone SMS code / email link (VerifyContactsCard);
//   phone         added in the first step of setting up a business.
// Hidden when nothing is missing.

import { C } from '@/utils/looks';
import sellerApi from '@/api/sellerOnboardingApi';
import VerifyContactsCard from '@/components/auth/VerifyContactsCard';
import { Button } from '@/components/common/Button';
import { useListTokens } from '@/components/common/listScreen';
import { useAuth } from '@/context/AuthContext';
import { profileFromToken } from '@/utils/profileFromToken';
import { Ionicons } from '@expo/vector-icons';
import React, { useMemo, useState } from 'react';
import { Text, TextInput, View } from 'react-native';
import { t } from '@/utils/i18n';

export default function ProfileGapsCard() {
    const { theme, border } = useListTokens();
    const { user, login } = useAuth() as any;
    const profile = useMemo(() => profileFromToken(user), [user]);
    const [first, setFirst] = useState(profile.firstName);
    const [middle, setMiddle] = useState(profile.middleName);
    const [last, setLast] = useState(profile.lastName);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    if (profile.complete) return null;
    const has = (k: string) => profile.gaps.some((g) => g.key === k);

    const saveNames = async () => {
        setBusy(true);
        setError(null);
        try {
            const res: any = await sellerApi.updateMyNames({ first_name: first, middle_name: middle, last_name: last });
            const access = res.data?.readiness?.tokens?.access;
            if (res.ok && String(res.data?.response_code) === '0') {
                if (access) await login(access); // the new name is in the token from now on
            } else setError((res.data?.errors ?? [])[0] || res.data?.response_message || t('Name not saved.'));
        } finally {
            setBusy(false);
        }
    };

    const input = (value: string, onChange: (v: string) => void, placeholder: string) => (
        <TextInput
            value={value}
            onChangeText={onChange}
            placeholder={placeholder}
            placeholderTextColor={theme.textDark}
            autoCapitalize="words"
            style={{ flex: 1, minWidth: 120, height: 44, paddingHorizontal: 12, paddingVertical: 0, borderRadius: 12, borderWidth: 1, borderColor: border, color: theme.text, fontFamily: theme.font.medium, fontSize: 14 }}
        />
    );

    return (
        <View style={{ padding: 16, gap: 12, borderRadius: 18, borderWidth: 1, borderColor: C.a(C.quiet, 0.45), backgroundColor: C.a(C.quiet, 0.07) }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <Ionicons name="person-circle-outline" size={26} color={C.quiet} />
                <View style={{ flex: 1 }}>
                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15.5 }}>{t('Complete your profile')}</Text>
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5 }}>
                        {profile.sketch
                            ? t('You signed up with just your email. Buyers, staff and WaziPOS need to know who runs a business.')
                            : t('A few details are missing from your profile.')}
                    </Text>
                </View>
            </View>
            {profile.gaps.map((g) => (
                <View key={g.key} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <Ionicons name="ellipse-outline" size={14} color={C.quiet} />
                    <Text style={{ color: theme.text, fontFamily: theme.font.medium, fontSize: 14 }}>
                        {g.label}
                        {g.key === 'phone' ? t(' — you add it in the first step of setting up your business') : ''}
                    </Text>
                </View>
            ))}
            {has('names') ? (
                <View style={{ gap: 8 }}>
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                        {input(first, setFirst, 'First name')}
                        {input(middle, setMiddle, t("Middle name (optional)"))}
                        {input(last, setLast, 'Last name')}
                    </View>
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>
                        {t('As on your ID. Verifying your ID later fills these from IPRS.')}
                    </Text>
                    {error ? <Text style={{ color: C.danger, fontFamily: theme.font.medium, fontSize: 13 }}>{error}</Text> : null}
                    <Button size="sm" fullWidth={false} icon="checkmark" loading={busy} onPress={() => void saveNames()}>
                        {t('Save name')}
                    </Button>
                </View>
            ) : null}
            {has('phone_confirmed') || has('email_confirmed') ? <VerifyContactsCard /> : null}
        </View>
    );
}
