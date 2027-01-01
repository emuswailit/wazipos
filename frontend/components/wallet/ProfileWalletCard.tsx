// components/wallet/ProfileWalletCard.tsx
//
// Profile → Wallet: the person's WaziPOS wallet balance when they have one; a
// "Create my wallet" button when they don't. The wallet opens right here when
// the account already has every detail JamboPay needs. Otherwise the button
// goes to My Wallet, which asks for the missing ID, date of birth or gender.

import { C } from '@/utils/looks';
import walletApi, { errorOf, isOk, type MyWallet } from '@/api/walletApi';
import { useAlert } from '@/components/common/AlertProvider';
import { Pressable } from '@/components/common/StablePressable';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useRouter } from 'expo-router';
import React, { useCallback, useState } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';
import { t } from '@/utils/i18n';


const money = (v: string | null) => (v === null ? 'Unavailable' : `KES ${Number(v).toLocaleString('en-KE', { maximumFractionDigits: 2 })}`);

export default function ProfileWalletCard({ theme }: { theme: any }) {
    const router = useRouter();
    const alert = useAlert();
    const [data, setData] = useState<MyWallet | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [creating, setCreating] = useState(false);

    const load = useCallback(async () => {
        setLoading(true);
        try {
            const res: any = await walletApi.get();
            if (isOk(res)) {
                setData(res.data.wallet);
                setError(null);
            } else setError(errorOf(res, t("Could not load your wallet.")));
        } catch (e: any) {
            setError(e?.message || t('Could not reach the server.'));
        } finally {
            setLoading(false);
        }
    }, []);

    useFocusEffect(
        useCallback(() => {
            void load();
        }, [load]),
    );

    const active = data?.wallet?.status === 'ACTIVE';
    const openMyWallet = () => router.push('/myWallet' as any);

    // Pay out to M-Pesa, Airtel Money, a bank, a till or a paybill (My Wallet → Pay out). Without a
    // wallet yet, the person is asked to create one first.
    const payOut = () => {
        if (active) {
            router.push('/myWallet?mode=payout' as any);
            return;
        }
        alert(
            t('Create your wallet first'),
            t('Payouts are sent from your own WaziPOS wallet. Create it now — it is free — then load it and pay out to M-Pesa, Airtel Money, a bank, a till or a paybill.'),
            [
                { text: t('Not now'), style: 'cancel' },
                { text: t('Create my wallet'), onPress: () => void create() },
            ],
        );
    };

    const create = async () => {
        // Missing details or an unconfirmed phone: My Wallet asks for them.
        // (Google / Facebook sign-ups verify their phone + national ID there first.)
        if (!data || data.identity_required || data.missing.length || !data.phone_verified) return openMyWallet();
        setCreating(true);
        try {
            const res: any = await walletApi.open();
            if (isOk(res)) {
                setData(res.data.wallet);
                alert(t('Wallet open'), t('Your WaziPOS wallet is ready. Load it from My Wallet.'), undefined, 'success');
            } else {
                alert(t('Wallet not opened'), errorOf(res, t("Your wallet could not be opened.")));
                void load();
            }
        } catch (e: any) {
            alert(t('Wallet not opened'), e?.message || t('Could not reach the server.'));
        } finally {
            setCreating(false);
        }
    };

    return (
        <View style={{ padding: 14, gap: 10 }}>
            {loading && !data ? (
                <ActivityIndicator color={theme.primary} />
            ) : error && !data ? (
                <Pressable onPress={load}>
                    <Text style={{ color: C.danger, fontFamily: theme.font.medium, fontSize: 13.5 }}>{t('{error} Tap to retry.', { error })}</Text>
                </Pressable>
            ) : data?.collect_all && !active ? (
                <>
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5, lineHeight: 18 }}>
                        {data.payout_accounts
                            ? t('WaziPOS pays what you are owed to your payout account ({count} saved).', { count: data.payout_accounts })
                            : t('Add a payout account (M-Pesa, Airtel Money, bank, till or paybill) so WaziPOS can pay you what you are owed.')}
                    </Text>
                    <Pressable
                        onPress={() => router.push('/myPayoutAccounts' as any)}
                        className="flex-row items-center justify-center rounded-xl h-11"
                        style={{ backgroundColor: data.payout_accounts ? 'transparent' : theme.primary, borderWidth: data.payout_accounts ? 1 : 0, borderColor: theme.border, gap: 8 }}
                        accessibilityRole="button"
                    >
                        <Ionicons name={data.payout_accounts ? 'card-outline' : 'add-circle-outline'} size={18} color={data.payout_accounts ? theme.primary : '#fff'} />
                        <Text style={{ color: data.payout_accounts ? theme.primary : '#fff', fontFamily: theme.font.bold, fontSize: 14 }}>
                            {data.payout_accounts ? t('My payout accounts') : t('Add payout account')}
                        </Text>
                    </Pressable>
                </>
            ) : active ? (
                <>
                <Pressable onPress={openMyWallet} className="flex-row items-center" style={{ gap: 12 }}>
                    <View className="w-10 h-10 rounded-xl items-center justify-center" style={{ backgroundColor: `${theme.primary}14` }}>
                        <Ionicons name="wallet-outline" size={20} color={theme.primary} />
                    </View>
                    <View style={{ flex: 1, minWidth: 0 }}>
                        <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>{t('Current balance')}</Text>
                        <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 20 }}>{money(data!.balance)}</Text>
                        <Text numberOfLines={1} style={{ color: theme.textDark, fontFamily: theme.font.regular, fontSize: 12.5 }}>
                            {t('Wallet {account_number}', { account_number: data!.wallet!.account_number })}
                            {data!.uses_as_payout_account ? t(' · your payout account') : ''}
                        </Text>
                    </View>
                    <Pressable onPress={load} hitSlop={8} disabled={loading}>
                        {loading ? <ActivityIndicator size="small" color={theme.primary} /> : <Ionicons name="refresh" size={17} color={theme.textDark} />}
                    </Pressable>
                    <Ionicons name="chevron-forward" size={16} color={theme.textDark} />
                </Pressable>
                <PayOutButton theme={theme} onPress={payOut} />
                {/* No wallet PIN any more: payouts are released with an OTP JamboPay SMSes the owner. */}
                </>
            ) : (
                <>
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5, lineHeight: 18 }}>
                        {data?.wallet?.status === 'SUSPENDED'
                            ? t('Your wallet was suspended. Contact WaziPOS support.')
                            : t('You have no WaziPOS wallet yet. It is free and optional: load money by M-Pesa or Airtel Money and pay it out any time.')}
                    </Text>
                    {data?.wallet?.status !== 'SUSPENDED' ? (
                        <Pressable
                            onPress={create}
                            disabled={creating}
                            className="flex-row items-center justify-center rounded-xl h-11"
                            style={{ backgroundColor: theme.primary, gap: 8, opacity: creating ? 0.7 : 1 }}
                        >
                            {creating ? <ActivityIndicator color="#fff" /> : <Ionicons name="add-circle-outline" size={18} color="#fff" />}
                            <Text style={{ color: '#fff', fontFamily: theme.font.bold, fontSize: 14 }}>{creating ? t('Creating…') : t('Create my wallet')}</Text>
                        </Pressable>
                    ) : null}
                    {data?.wallet?.status !== 'SUSPENDED' ? <PayOutButton theme={theme} onPress={payOut} /> : null}
                </>
            )}
        </View>
    );
}

function PayOutButton({ theme, onPress }: { theme: any; onPress: () => void }) {
    return (
        <Pressable
            onPress={onPress}
            className="flex-row items-center rounded-xl h-11 px-3"
            style={{ gap: 10, borderWidth: 1, borderColor: theme.border }}
            accessibilityRole="button"
        >
            <Ionicons name="arrow-up-circle-outline" size={18} color={theme.primary} />
            <View style={{ flex: 1 }}>
                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14.5 }}>{t('Pay out')}</Text>
                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12.5 }}>{t('M-Pesa · Airtel Money · Bank · Till · Paybill')}</Text>
            </View>
            <Ionicons name="chevron-forward" size={16} color={theme.textDark} />
        </Pressable>
    );
}
