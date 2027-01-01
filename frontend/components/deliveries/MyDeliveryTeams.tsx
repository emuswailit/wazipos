// components/deliveries/MyDeliveryTeams.tsx
//
// My deliveries, for a rider / transporter: invitations from businesses that want them on their
// delivery team (accept or decline), and the teams they are on. The business pays each delivery
// into their WaziPOS wallet. Backend: logistics/utils/recruit.py (GetMyDeliveryTeams).

import { C } from '@/utils/looks';
import deliveriesApi, { apiError, isOk, type MyDeliveryTeamsData } from '@/api/deliveriesApi';
import { useAlert } from '@/components/common/AlertProvider';
import { SheetButton, useListTokens } from '@/components/common/listScreen';
import { t as tx } from '@/utils/i18n';
import { router, useFocusEffect } from 'expo-router';
import React, { useCallback, useState } from 'react';
import { Text, View } from 'react-native';

export default function MyDeliveryTeams({ onChanged }: { onChanged: () => void }) {
    const { theme, border } = useListTokens();
    const alert = useAlert();
    const [data, setData] = useState<MyDeliveryTeamsData | null>(null);
    const [busy, setBusy] = useState<string | null>(null);

    useFocusEffect(
        useCallback(() => {
            deliveriesApi.getMyDeliveryTeams().then((res: any) => { if (isOk(res)) setData(res.data.teams); }).catch(() => undefined); // quiet: the page still works
        }, []),
    );

    const run = async (key: string, call: () => Promise<any>, done: string) => {
        setBusy(key);
        try {
            const res: any = await call();
            if (!isOk(res)) return alert(tx('Not done'), apiError(res, tx('Please try again.')), undefined, 'danger');
            setData(res.data.teams);
            alert(tx('Done'), done, undefined, 'success');
            onChanged();
        } catch (e: any) {
            alert(tx('Not done'), e?.message || tx('Could not reach the server.'), undefined, 'danger');
        } finally {
            setBusy(null);
        }
    };
    const leave = (agent: string, business: string) =>
        alert(tx('Leave {business}?', { business }), tx('You will no longer get its deliveries. What it owes you is still paid.'), [
            { text: tx('Stay'), style: 'cancel' },
            { text: tx('Leave'), style: 'destructive', onPress: () => void run(agent, () => deliveriesApi.leaveDeliveryTeam(agent), tx('You left {business}.', { business })) },
        ]);

    if (!data || (!data.invitations.length && !data.teams.length)) return null;
    const muted = { color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5 } as const;
    const blocked = data.missing.length > 0;

    return (
        <View style={{ gap: 10 }}>
            {data.invitations.map((i) => (
                <View key={i.id} style={{ padding: 14, gap: 8, borderRadius: 16, borderWidth: 1, borderColor: theme.primary + '66', backgroundColor: theme.panel }}>
                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15 }}>{tx('{business} wants you on its delivery team', { business: i.business })}</Text>
                    <Text style={muted}>{[i.town, tx(i.mode_label), tx('Paid into your WaziPOS wallet by the business')].filter(Boolean).join(' · ')}</Text>
                    {i.message ? <Text style={{ color: theme.text, fontFamily: theme.font.medium, fontSize: 14 }}>{i.message}</Text> : null}
                    {blocked ? (
                        <>
                            <Text style={{ color: C.quiet, fontFamily: theme.font.bold, fontSize: 13.5 }}>
                                {tx('Before you can accept: {steps}', { steps: data.missing.map((m) => tx(m)).join(', ') })}
                            </Text>
                            <View style={{ flexDirection: 'row' }}>
                                <SheetButton label={tx('Open My Wallet')} variant="secondary" onPress={() => router.push('/myWallet' as any)} />
                            </View>
                        </>
                    ) : null}
                    <View style={{ flexDirection: 'row', gap: 8 }}>
                        <SheetButton label={tx('Accept')} icon="checkmark-outline" disabled={blocked || !!busy} loading={busy === `y${i.id}`} loadingLabel="…" onPress={() => void run(`y${i.id}`, () => deliveriesApi.respondDeliveryInvitation(i.id, true), tx('You now deliver for {business}.', { business: i.business }))} />
                        <SheetButton label={tx('Decline')} variant="ghost" disabled={!!busy} loading={busy === `n${i.id}`} loadingLabel="…" onPress={() => void run(`n${i.id}`, () => deliveriesApi.respondDeliveryInvitation(i.id, false), tx('Invitation declined.'))} />
                    </View>
                </View>
            ))}
            {data.teams.length ? (
                <View style={{ padding: 14, gap: 8, borderRadius: 16, borderWidth: 1, borderColor: border, backgroundColor: theme.panel }}>
                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{tx('You deliver for')}</Text>
                    {data.teams.map((m) => (
                        <View key={m.agent} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                            <Text style={{ flex: 1, color: theme.text, fontFamily: theme.font.medium, fontSize: 14 }}>{m.business} · {tx(m.mode_label)}</Text>
                            <SheetButton label={tx('Leave')} variant="ghost" disabled={!!busy} loading={busy === m.agent} loadingLabel="…" onPress={() => leave(m.agent, m.business)} />
                        </View>
                    ))}
                </View>
            ) : null}
        </View>
    );
}
