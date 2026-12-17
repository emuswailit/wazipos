// components/admin/jambopay/IprsTopUpCard.tsx
//
// System super admin (JamboPay screen): top up WaziPOS's IPRS wallet (it pays for ID checks) by
// M-Pesa / Airtel Money. Shows the paybill and the wallet's own number as the account number, takes
// the number to pay from and the amount, sends the STK prompt and follows it to paid / failed.
// Backend: payments/utils/platform_topup.py (POST /payments/admin).

import jambopayAccountsApi, { errorOf, isOk } from '@/api/jambopayAccountsApi';
import { useListTokens } from '@/components/common/listScreen';
import { Ionicons } from '@expo/vector-icons';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, Text, TextInput, View } from 'react-native';
import { t as tx } from '@/utils/i18n';

const GREEN = '#10b981';
const RED = '#f43f5e';
const AMBER = '#f59e0b';

type Info = { account_number: string | null; paybill: string | null; label: string };
type Topup = { reference: string; amount: number; status: 'PENDING' | 'SUCCESS' | 'FAILED' };

export default function IprsTopUpCard({ onPaid }: { onPaid?: () => void }) {
    const { theme, border, inputBg } = useListTokens();
    const [info, setInfo] = useState<Info | null>(null);
    const [phone, setPhone] = useState('');
    const [amount, setAmount] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [topup, setTopup] = useState<Topup | null>(null);
    const timer = useRef<ReturnType<typeof setInterval> | null>(null);

    useEffect(() => {
        (async () => {
            const res: any = await jambopayAccountsApi.platformTopUpInfo().catch(() => null);
            if (isOk(res)) setInfo(res.data.topup);
            else setError(errorOf(res, tx('Could not load the IPRS wallet.')));
        })();
        return () => {
            if (timer.current) clearInterval(timer.current);
        };
    }, []);

    const follow = useCallback(
        (reference: string, kes: number) => {
            if (timer.current) clearInterval(timer.current);
            const started = Date.now();
            timer.current = setInterval(async () => {
                const res: any = await jambopayAccountsApi.platformTopUpStatus(reference).catch(() => null);
                const status = isOk(res) ? res.data.topup.status : 'PENDING';
                if (status !== 'PENDING' || Date.now() - started > 180_000) {
                    if (timer.current) clearInterval(timer.current);
                    timer.current = null;
                    setTopup({ reference, amount: kes, status: status === 'PENDING' ? 'PENDING' : status });
                    if (status === 'SUCCESS') onPaid?.();
                    return;
                }
                setTopup({ reference, amount: kes, status: 'PENDING' });
            }, 5000);
        },
        [onPaid],
    );

    const pay = async () => {
        const kes = parseInt(amount, 10);
        if (!kes || kes < 10) return setError(tx('Enter an amount of at least KES 10'));
        if (!phone.trim()) return setError(tx('Enter the M-Pesa number to pay from'));
        setBusy(true);
        setError(null);
        setTopup(null);
        try {
            const res: any = await jambopayAccountsApi.platformTopUp(kes, phone.trim());
            if (isOk(res)) {
                setTopup({ reference: res.data.topup.reference, amount: kes, status: 'PENDING' });
                follow(res.data.topup.reference, kes);
            } else setError(errorOf(res, tx('The payment prompt was not sent.')));
        } catch (e: any) {
            setError(e?.message || tx('Could not reach the server.'));
        } finally {
            setBusy(false);
        }
    };

    const fixed = (label: string, value: string | null | undefined) => (
        <View style={{ flex: 1, minWidth: 150, gap: 3 }}>
            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 11.5 }}>{label}</Text>
            <View style={{ height: 44, borderRadius: 12, paddingHorizontal: 12, justifyContent: 'center', backgroundColor: inputBg }}>
                <Text selectable style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15 }}>{value || '—'}</Text>
            </View>
        </View>
    );
    const input = (label: string, value: string, set: (v: string) => void, placeholder: string) => (
        <View style={{ flex: 1, minWidth: 150, gap: 3 }}>
            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 11.5 }}>{label}</Text>
            <TextInput
                value={value}
                onChangeText={(v) => set(v.replace(/[^0-9+]/g, ''))}
                keyboardType="phone-pad"
                placeholder={placeholder}
                placeholderTextColor={theme.textDark}
                editable={!busy}
                style={{ height: 44, borderRadius: 12, paddingHorizontal: 12, backgroundColor: inputBg, color: theme.text, fontFamily: theme.font.semibold, fontSize: 15 }}
            />
        </View>
    );

    const tone = topup?.status === 'SUCCESS' ? GREEN : topup?.status === 'FAILED' ? RED : AMBER;

    return (
        <View className="rounded-2xl p-4" style={{ borderWidth: 1, borderColor: border, backgroundColor: theme.panel, gap: 10 }}>
            <View className="flex-row items-center gap-2">
                <Ionicons name="id-card-outline" size={18} color={theme.primary} />
                <Text style={{ flex: 1, color: theme.text, fontFamily: theme.font.bold, fontSize: 15 }}>{tx('Top up the IPRS wallet')}</Text>
            </View>
            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12 }}>
                {tx('ID checks are paid from this wallet. Enter the M-Pesa number to pay from and the amount: a payment prompt is sent to that phone. You can also pay from the M-Pesa menu with the paybill and account number below.')}
            </Text>
            {!info && !error ? <ActivityIndicator color={theme.primary} /> : null}
            {info ? (
                <>
                    <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                        {fixed(tx('Paybill'), info.paybill)}
                        {fixed(tx('Account number'), info.account_number)}
                    </View>
                    <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                        {input(tx('M-Pesa number to pay from'), phone, setPhone, '07XX XXX XXX')}
                        {input(tx('Amount (KES)'), amount, (v) => setAmount(v.replace(/\D/g, '')), '1000')}
                    </View>
                    <Pressable
                        onPress={() => void pay()}
                        disabled={busy || !info.account_number || topup?.status === 'PENDING'}
                        className="flex-row items-center justify-center gap-2 rounded-xl"
                        style={{ height: 44, backgroundColor: theme.primary, opacity: busy || !info.account_number || topup?.status === 'PENDING' ? 0.6 : 1 }}
                        accessibilityRole="button"
                    >
                        {busy ? <ActivityIndicator size="small" color="#fff" /> : <Ionicons name="phone-portrait-outline" size={16} color="#fff" />}
                        <Text style={{ color: '#fff', fontFamily: theme.font.bold, fontSize: 14 }}>{tx('Send payment prompt')}</Text>
                    </Pressable>
                </>
            ) : null}
            {topup ? (
                <View className="rounded-xl px-3 py-2" style={{ backgroundColor: tone + '1a', gap: 2 }}>
                    <Text style={{ color: tone, fontFamily: theme.font.bold, fontSize: 13 }}>
                        {topup.status === 'SUCCESS'
                            ? tx('KES {amount} received in the IPRS wallet.', { amount: topup.amount })
                            : topup.status === 'FAILED'
                              ? tx('The payment did not go through.')
                              : tx('Waiting for the M-Pesa PIN on the phone…')}
                    </Text>
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 11.5 }}>{tx('Reference {reference}', { reference: topup.reference })}</Text>
                </View>
            ) : null}
            {error ? <Text style={{ color: RED, fontFamily: theme.font.medium, fontSize: 12.5 }}>{error}</Text> : null}
        </View>
    );
}
