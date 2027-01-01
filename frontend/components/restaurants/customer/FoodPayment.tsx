// components/restaurants/customer/FoodPayment.tsx
//
// Pay a food order by mobile money: STK push into the system till, then the
// status is checked every few seconds until the PIN is entered (or it fails).

import { C } from '@/utils/looks';
import diningApi, { errorText, isOk, type FoodOrder } from '@/api/diningApi';
import { SheetButton, useListTokens } from '@/components/common/listScreen';
import { MobileMoneyGate } from '@/components/common/MobileMoneyGate';
import { CustomTextField } from '@/components/common/CustomTextField';
import { useAuth } from '@/context/AuthContext';
import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';

import { kes } from '../shared';
import { t } from '@/utils/i18n';

export function FoodPayment({ order, onPaid }: { order: FoodOrder; onPaid: (o: FoodOrder) => void }) {
    const { theme } = useListTokens();
    const { user } = useAuth() as any;
    const [phone, setPhone] = useState<string>(String(user?.phone && user.phone !== 'None' ? user.phone : ''));
    const [ref, setRef] = useState<string | null>(null);
    const [status, setStatus] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const timer = useRef<ReturnType<typeof setInterval> | null>(null);

    useEffect(() => () => {
        if (timer.current) clearInterval(timer.current);
    }, []);

    const poll = (reference: string) => {
        if (timer.current) clearInterval(timer.current);
        let tries = 0;
        timer.current = setInterval(async () => {
            tries += 1;
            const res: any = await diningApi.refreshPayment(reference).catch(() => null);
            if (isOk(res)) {
                const p = res.data.payment;
                setStatus(p.status);
                if (p.status === 'SUCCESS') {
                    if (timer.current) clearInterval(timer.current);
                    onPaid(p.order);
                } else if (p.status === 'FAILED') {
                    if (timer.current) clearInterval(timer.current);
                    setError(p.description || t('The payment did not go through.'));
                    setRef(null);
                }
            }
            if (tries > 45 && timer.current) {
                clearInterval(timer.current);
                setError(t('Still waiting for the payment. Check your mobile money messages, then refresh your orders.'));
            }
        }, 4000);
    };

    const pay = async () => {
        setBusy(true);
        setError(null);
        try {
            const res: any = await diningApi.pay(order.id, phone.replace(/\s+/g, ''));
            if (isOk(res)) {
                setRef(res.data.payment.reference);
                setStatus('PENDING');
                poll(res.data.payment.reference);
            } else setError(errorText(res, t("Could not start the payment.")));
        } catch (e: any) {
            setError(e?.message || t('Could not reach the server.'));
        } finally {
            setBusy(false);
        }
    };

    if (ref && status === 'PENDING') {
        return (
            <View className="items-center rounded-2xl p-4" style={{ gap: 8, backgroundColor: `${theme.primary}0d` }}>
                <ActivityIndicator color={theme.primary} />
                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15 }}>{t('Check your phone')}</Text>
                <Text className="text-center" style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5 }}>
                    {t('Enter your mobile money PIN to pay {amount_due}. This updates by itself.', { amount_due: kes(order.amount_due) })}
                </Text>
            </View>
        );
    }

    return (
        <MobileMoneyGate seller={order.restaurant}>
            <View style={{ gap: 10 }}>
                <CustomTextField label={t('Mobile money number')} value={phone} onChangeText={setPhone} placeholder="0712345678" keyboardType="phone-pad" />
                {error ? (
                    <View className="flex-row items-center rounded-xl px-3 py-2" style={{ gap: 6, backgroundColor: C.a(C.danger, 0.1) }}>
                        <Ionicons name="alert-circle" size={15} color={C.danger} />
                        <Text className="flex-1" style={{ color: C.danger, fontFamily: theme.font.medium, fontSize: 13 }}>{error}</Text>
                    </View>
                ) : null}
                <SheetButton label={t('Pay {amount_due}', { amount_due: kes(order.amount_due) })} icon="phone-portrait-outline" loading={busy} loadingLabel={t('Sending prompt…')} disabled={phone.trim().length < 9} onPress={() => void pay()} />
            </View>
        </MobileMoneyGate>
    );
}
