// components/billing/WaitingDevicesCard.tsx
//
// Billing, owner and administrator: work waiting unsent on staff devices, live (hooks/useTokenLink).

import { PosCard, SoftButton } from '@/components/ui/pos';
import { useAuth } from '@/context/AuthContext';
import { useTokenState } from '@/hooks/useTokenLink';
import { t as tx } from '@/utils/i18n';
import { Plus, Smartphone } from 'lucide-react-native';
import React from 'react';
import { Text, View } from 'react-native';

export default function WaitingDevicesCard({ onBuy }: { onBuy: () => void }) {
    const { theme } = useAuth() as any;
    const state = useTokenState();
    const devices = state?.devices ?? [];
    if (!state || !devices.length) return null;
    const total = devices.reduce((n, d) => n + d.total, 0);
    return (
        <PosCard style={{ gap: 12 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <Smartphone size={18} color={theme.warning} />
                <Text style={{ flex: 1, color: theme.text, fontFamily: theme.font.bold, fontSize: 15 }}>{tx('Waiting on staff devices: {total}', { total })}</Text>
            </View>
            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12.5, lineHeight: 18 }}>
                {state.can_operate
                    ? tx('Connected devices are sending these now. The others send them when they are back online.')
                    : tx('Buy tokens to receive these. Connected devices send them at once, the others when they are back online.')}
            </Text>
            {devices.map((d) => (
                <View key={d.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                    <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: d.online ? theme.success : theme.border }} />
                    <View style={{ flex: 1, minWidth: 0 }}>
                        <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 13 }}>{d.name}</Text>
                        <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12 }}>
                            {[d.items.filter((i) => i.count).map((i) => `${i.count} ${i.label}`).join(', '), d.device, d.online ? tx('Online') : d.signed_out ? tx('Signed out') : tx('Offline')].filter(Boolean).join(' · ')}
                        </Text>
                    </View>
                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15 }}>{d.total}</Text>
                </View>
            ))}
            {!state.can_operate ? <SoftButton label={tx('Buy tokens')} icon={Plus} onPress={onBuy} /> : null}
        </PosCard>
    );
}
