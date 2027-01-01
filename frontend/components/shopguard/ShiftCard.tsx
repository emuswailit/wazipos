// components/shopguard/ShiftCard.tsx
//
// New sale and Customer orders pages: the person's open shift with its orders, cash collected and
// mobile money orders so far; an employee who isn't on shift is asked to clock in. Nothing for
// others who aren't on shift (e.g. the owner).

import { C } from '@/utils/looks';
import { formatKES } from '@/components/admin/subscriptionPayments/subscriptionPaymentsConfig';
import { useAuth } from '@/context/AuthContext';
import type { MyShiftState } from '@/hooks/useMyShift';
import { useRouter } from 'expo-router';
import { Clock, LogIn } from 'lucide-react-native';
import React from 'react';
import { Platform, Pressable, Text, View } from 'react-native';
import { t } from '@/utils/i18n';
import { since } from './shiftTime';

const pointer = Platform.OS === 'web' ? ({ cursor: 'pointer' } as any) : null;



export default function ShiftCard({ state }: { state: MyShiftState }) {
    const { theme } = useAuth() as any;
    const router = useRouter();
    const { shift, summary, mustClockIn } = state;

    if (!shift) {
        if (!mustClockIn) return null;
        return (
            <View accessibilityRole="alert" style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 10, padding: 12, borderRadius: 14, borderWidth: 1, borderColor: `${C.quiet}73`, backgroundColor: `${C.quiet}17` }}>
                <Clock size={20} color={C.quiet} strokeWidth={2.2} />
                <View style={{ flex: 1, minWidth: 180, gap: 2 }}>
                    <Text style={{ fontFamily: theme.font.bold, fontSize: 14.5, color: theme.text }}>{t("You're not on shift")}</Text>
                    <Text style={{ fontFamily: theme.font.medium, fontSize: 13, lineHeight: 17, color: theme.textDark }}>
                        {t('Clock in to make over-the-counter orders.')}
                    </Text>
                </View>
                <Pressable
                    onPress={() => router.push('/myShift?tab=myShift&back=1' as any)}
                    accessibilityRole="button"
                    style={{ height: 40, paddingHorizontal: 16, borderRadius: 12, backgroundColor: C.quietFill, flexDirection: 'row', alignItems: 'center', gap: 8, ...pointer }}
                >
                    <LogIn size={16} color="#fff" strokeWidth={2.4} />
                    <Text style={{ fontFamily: theme.font.bold, fontSize: 14, color: '#fff' }}>{t('Clock in')}</Text>
                </Pressable>
            </View>
        );
    }

    const stat = (label: string, value: string) => (
        <View key={label} style={{ gap: 1 }}>
            <Text style={{ fontFamily: theme.font.medium, fontSize: 12.5, color: theme.textDark }}>{label}</Text>
            <Text style={{ fontFamily: theme.font.bold, fontSize: 14, color: theme.text }}>{value}</Text>
        </View>
    );
    return (
        <Pressable
            onPress={() => router.push('/myShift?tab=myShift' as any)}
            accessibilityRole="button"
            accessibilityLabel={t('My shift')}
            style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 22, rowGap: 8, paddingHorizontal: 14, paddingVertical: 10, borderRadius: 14, borderWidth: 1, borderColor: `${C.strong}55`, backgroundColor: `${C.strong}10`, ...pointer }}
        >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Clock size={18} color={C.strong} strokeWidth={2.2} />
                <Text style={{ fontFamily: theme.font.bold, fontSize: 14, color: theme.text }}>{t('On shift for {since}', { since: since(shift.clock_in_at) })}</Text>
            </View>
            {summary ? (
                <>
                    {stat(t('Orders'), summary.orders_count.toLocaleString())}
                    {stat(t('Cash collected'), formatKES(summary.cash_collected))}
                    {stat(t('Mobile money orders'), `${summary.mobile_money_orders.toLocaleString()} · ${formatKES(summary.mobile_money_total)}`)}
                </>
            ) : null}
        </Pressable>
    );
}
