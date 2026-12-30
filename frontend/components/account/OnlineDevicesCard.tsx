// components/account/OnlineDevicesCard.tsx
//
// Owner and administrator: every device signed in to the business and connected right now, live
// (hooks/useTokenLink, backend billing/outage.online_devices). Others never receive the list.

import { useListTokens } from '@/components/common/listScreen';
import { useTokenState } from '@/hooks/useTokenLink';
import { t as tx } from '@/utils/i18n';
import { Monitor, Smartphone } from 'lucide-react-native';
import React from 'react';
import { Text, View } from 'react-native';

const time = (iso: string) => new Date(iso).toLocaleString('en-KE', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

export default function OnlineDevicesCard() {
    const { theme, cardBorder } = useListTokens();
    const online = useTokenState()?.online;
    if (!online) return null;
    return (
        <View style={{ marginTop: 16, padding: 16, borderRadius: 16, borderWidth: 1, gap: 12, borderColor: cardBorder, backgroundColor: theme.panel }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: theme.success }} />
                <Text style={{ flex: 1, color: theme.text, fontFamily: theme.font.bold, fontSize: 15.5 }}>{tx('Devices online now: {count}', { count: online.length })}</Text>
            </View>
            {online.map((d) => {
                const Icon = d.source === 'ANDROID' || d.source === 'IOS' ? Smartphone : Monitor;
                return (
                    <View key={d.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                        <Icon size={18} color={theme.textDark} />
                        <View style={{ flex: 1, minWidth: 0 }}>
                            <Text numberOfLines={1} style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 13.5 }}>
                                {d.name}
                                {d.role ? <Text style={{ color: theme.textDark, fontFamily: theme.font.medium }}>  · {tx(d.role)}</Text> : null}
                            </Text>
                            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12 }}>
                                {d.device} · {tx('signed in {when}', { when: time(d.signed_in_at) })}
                            </Text>
                            {d.waiting ? <Text style={{ color: theme.warning, fontFamily: theme.font.semibold, fontSize: 12 }}>{tx('{count} waiting to be sent', { count: d.waiting })}</Text> : null}
                        </View>
                    </View>
                );
            })}
        </View>
    );
}
