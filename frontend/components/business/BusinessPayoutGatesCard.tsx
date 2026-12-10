// components/business/BusinessPayoutGatesCard.tsx
//
// Profile → Current business → Payout approvals. ONLY the business owner edits these.
// The owner is the business wallet's administrator by default. A business that wants extra gates
// adds a maker and/or a checker (owner or active employees, three different people): every payout
// from the business wallet then needs their consent, and is released only with the OTP sent to the
// administrator's phone. Backend: payments/utils/entity_wallets.set_roles (SetCollectionWalletRoles).

import walletApi, { errorOf, isOk, type BusinessWallet, type WalletPerson } from '@/api/walletApi';
import { useAuth } from '@/context/AuthContext';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from 'expo-router';
import React, { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';

const GREEN = '#10b981';
const RED = '#f43f5e';

export default function BusinessPayoutGatesCard() {
    const { theme } = useAuth() as any;
    const [data, setData] = useState<BusinessWallet | null>(null);
    const [loaded, setLoaded] = useState(false);
    const [maker, setMaker] = useState('');
    const [checker, setChecker] = useState('');
    const [busy, setBusy] = useState(false);
    const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

    const load = useCallback(async () => {
        const res: any = await walletApi.businessWallet().catch(() => null);
        const d: BusinessWallet | null = isOk(res) ? res.data.collection_wallet : null;
        setData(d);
        setMaker(d?.roles.maker?.id || '');
        setChecker(d?.roles.checker?.id || '');
        setLoaded(true);
    }, []);

    useFocusEffect(
        useCallback(() => {
            void load();
        }, [load]),
    );

    // Only the owner sees (and edits) this; businesses that can't have a wallet don't need it.
    if (!loaded) return <ActivityIndicator color={theme.primary} style={{ marginVertical: 8 }} />;
    if (!data || !data.can_set_gates || !data.rule) return null;

    const admin = data.roles.administrator;
    const hasSetup = !!data.wallet || !!data.setup;
    const people: WalletPerson[] = (data.candidates || []).filter((c) => c.id !== admin?.id);
    const changed = maker !== (data.roles.maker?.id || '') || checker !== (data.roles.checker?.id || '');

    const save = async () => {
        setMsg(null);
        if (maker && maker === checker) return setMsg({ ok: false, text: 'The maker and the checker must be different people.' });
        setBusy(true);
        try {
            const res: any = await walletApi.setBusinessWalletRoles({ maker, checker });
            if (isOk(res)) {
                setData(res.data.collection_wallet);
                setMsg({
                    ok: true,
                    text: maker || checker ? 'Saved. Payouts now need their consent, then the OTP to the administrator.' : 'Saved. Payouts need only the OTP to the administrator.',
                });
            } else setMsg({ ok: false, text: errorOf(res, 'Not saved.') });
        } catch (e: any) {
            setMsg({ ok: false, text: e?.message || 'Could not reach the server.' });
        } finally {
            setBusy(false);
        }
    };

    const picker = (label: string, hint: string, value: string, onChange: (v: string) => void) => (
        <View style={{ gap: 6 }}>
            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 13 }}>{label}</Text>
            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 11.5 }}>{hint}</Text>
            <View className="flex-row flex-wrap" style={{ gap: 6 }}>
                {[{ id: '', name: 'None' } as WalletPerson, ...people].map((p) => {
                    const on = value === p.id;
                    return (
                        <Pressable
                            key={p.id || 'none'}
                            onPress={() => onChange(p.id)}
                            className="rounded-full px-3 h-8 justify-center"
                            style={{ borderWidth: 1, borderColor: on ? theme.primary : theme.border, backgroundColor: on ? `${theme.primary}14` : 'transparent' }}
                        >
                            <Text style={{ color: on ? theme.primary : theme.text, fontFamily: theme.font.bold, fontSize: 12 }}>{p.name}</Text>
                        </Pressable>
                    );
                })}
            </View>
        </View>
    );

    return (
        <View style={{ padding: 14, gap: 12, borderTopWidth: 1, borderTopColor: theme.border }}>
            <View className="flex-row items-center" style={{ gap: 10 }}>
                <Ionicons name="shield-checkmark-outline" size={18} color={theme.primary} />
                <View style={{ flex: 1 }}>
                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>Payout approvals</Text>
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12 }}>
                        Administrator: {admin?.name || 'you'} · final OTP to their phone
                    </Text>
                </View>
            </View>
            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12, lineHeight: 17 }}>
                Optional extra gates for payouts from the business wallet. With a maker and/or checker, each payout needs their consent first, then the administrator releases it with the OTP.
            </Text>
            {!hasSetup ? (
                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12.5 }}>
                    Open the business wallet first (Business wallet, below), then add a maker and checker here.
                </Text>
            ) : people.length === 0 ? (
                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12.5 }}>
                    Add employees to the business first: the maker and checker are chosen from them.
                </Text>
            ) : (
                <>
                    {picker('Maker (optional)', 'Requests payouts, or consents to ones the administrator requests.', maker, setMaker)}
                    {picker('Checker (optional)', 'Consents to every payout before it can be released.', checker, setChecker)}
                    {msg ? <Text style={{ color: msg.ok ? GREEN : RED, fontFamily: theme.font.semibold, fontSize: 12.5 }}>{msg.text}</Text> : null}
                    <Pressable
                        onPress={() => void save()}
                        disabled={busy || !changed}
                        className="flex-row items-center justify-center rounded-xl h-11"
                        style={{ gap: 8, backgroundColor: theme.primary, opacity: busy || !changed ? 0.5 : 1 }}
                        accessibilityRole="button"
                    >
                        {busy ? <ActivityIndicator color="#fff" /> : <Ionicons name="people-outline" size={17} color="#fff" />}
                        <Text style={{ color: '#fff', fontFamily: theme.font.bold, fontSize: 14 }}>Save payout approvals</Text>
                    </Pressable>
                </>
            )}
        </View>
    );
}
