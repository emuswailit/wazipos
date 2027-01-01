// components/restaurants/owner/bar/BarTabs.tsx
//
// Open bar tabs: running bills per guest / table. Void a line (stock returns),
// add a round, take payment (cash, or mobile money prompt to the guest's phone),
// close when paid, or cancel an unpaid tab.

import { C } from '@/utils/looks';
import diningApi, { errorText, isOk, type BarTab } from '@/api/diningApi';
import { AdminSheet, SearchField, SheetButton, useListTokens, useTextFilter } from '@/components/common/listScreen';
import { CustomTextField } from '@/components/common/CustomTextField';
import { useTakesMobileMoney } from '@/hooks/useStaffPaymentMethods';
import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, Text, View } from 'react-native';

import ChargeToRoom from '@/components/hotels/ChargeToRoom';

import { useDiningKind } from '../../diningKind';
import { kes, when } from '../../shared';
import type { BarData } from './useBarData';
import { t as tx } from '@/utils/i18n';

export function BarTabs({ bar, onAddRound }: { bar: BarData; onAddRound: (t: BarTab) => void }) {
    const { theme, border } = useListTokens();
    const [openId, setOpenId] = useState<string | null>(null);
    const [refreshing, setRefreshing] = useState(false);
    const [q, setQ] = useState('');
    const shown = useTextFilter(bar.tabs, q, (t) => [t.reference, t.customer_name, t.customer_phone, t.table, t.notes]);
    const selected = bar.tabs.find((t) => t.id === openId) ?? null;

    return (
        <>
            <ScrollView
                contentContainerStyle={{ padding: 12, gap: 10 }}
                refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await bar.refresh(); setRefreshing(false); }} tintColor={theme.primary} />}
            >
                {bar.tabs.length === 0 ? (
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, textAlign: 'center', marginTop: 30 }}>{tx('No open tabs. Open one from Sell.')}</Text>
                ) : null}
                {bar.tabs.length ? <SearchField variant="mobile" value={q} onChangeText={setQ} placeholder={tx('Name, table or phone')} /> : null}
                {bar.tabs.length && q.trim() && !shown.length ? (
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, textAlign: 'center', marginTop: 16 }}>{tx('No tabs match “{q}”.', { q: q.trim() })}</Text>
                ) : null}
                {shown.map((t) => (
                    <Pressable key={t.id} onPress={() => setOpenId(t.id)} className="flex-row items-center rounded-2xl p-3" style={{ gap: 12, backgroundColor: theme.panel, borderWidth: 1, borderColor: border }}>
                        <View className="w-11 h-11 rounded-xl items-center justify-center" style={{ backgroundColor: `${theme.primary}14` }}>
                            <Ionicons name="wine-outline" size={20} color={theme.primary} />
                        </View>
                        <View style={{ flex: 1 }}>
                            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14.5 }}>{t.customer_name || t.table || t.reference}</Text>
                            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>{tx('{reduce} drinks · opened {when}', { reduce: t.items.filter((i) => !i.is_void).reduce((s, i) => s + i.quantity, 0), when: when(t.created) })}
                            </Text>
                        </View>
                        <View className="items-end">
                            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15 }}>{kes(t.total)}</Text>
                            <Text style={{ color: Number(t.due) > 0 ? C.quiet : C.strong, fontFamily: theme.font.bold, fontSize: 12.5 }}>{Number(t.due) > 0 ? tx('Due {due}', { due: kes(t.due) }) : tx('Paid')}</Text>
                        </View>
                    </Pressable>
                ))}
            </ScrollView>
            {selected ? (
                <TabSheet
                    tab={selected}
                    bar={bar}
                    onClose={() => setOpenId(null)}
                    onAddRound={() => {
                        setOpenId(null);
                        onAddRound(selected);
                    }}
                />
            ) : null}
        </>
    );
}

function TabSheet({ tab, bar, onClose, onAddRound }: { tab: BarTab; bar: BarData; onClose: () => void; onAddRound: () => void }) {
    const { theme, border } = useListTokens();
    const { kind } = useDiningKind();
    const takesMobileMoney = useTakesMobileMoney();
    const [busy, setBusy] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [phone, setPhone] = useState(tab.customer_phone ?? '');
    const [waitingRef, setWaitingRef] = useState<string | null>(null);
    const timer = useRef<ReturnType<typeof setInterval> | null>(null);
    useEffect(() => () => { if (timer.current) clearInterval(timer.current); }, []);

    const act = async (key: string, action: string, payload: Record<string, any>, label: string, needsOnline = false) => {
        setBusy(key);
        setError(null);
        try {
            if (needsOnline && !bar.isOnline) {
                setError(tx('This needs a connection.'));
                return;
            }
            const r = await bar.write(action, payload, label);
            if (!r.ok) return setError(r.error || tx('That did not go through.'));
            const t = r.res?.data?.tab ?? r.res?.data?.payment?.tab;
            if (t) bar.upsertTab(t);
            if (r.queued) setError(tx('Saved offline — it syncs when you’re back online.'));
            if (action === 'CloseBarTab' || action === 'CancelBarTab') onClose();
        } finally {
            setBusy(null);
        }
    };

    const mpesa = async () => {
        setBusy('mpesa');
        setError(null);
        try {
            const res: any = await diningApi.write('PayBarTab', { order: tab.id, mobile_money_phone: phone.trim() });
            if (!isOk(res)) return setError(errorText(res, tx("Could not send the prompt.")));
            const ref = res.data.payment.reference;
            setWaitingRef(ref);
            let tries = 0;
            timer.current = setInterval(async () => {
                tries += 1;
                const r: any = await diningApi.refreshBarPayment(ref).catch(() => null);
                if (isOk(r)) {
                    bar.upsertTab(r.data.payment.tab);
                    if (r.data.payment.status !== 'PENDING') {
                        if (timer.current) clearInterval(timer.current);
                        setWaitingRef(null);
                        if (r.data.payment.status !== 'SUCCESS') setError(r.data.payment.description || tx('The payment failed.'));
                    }
                }
                if (tries > 45 && timer.current) {
                    clearInterval(timer.current);
                    setWaitingRef(null);
                }
            }, 4000);
        } finally {
            setBusy(null);
        }
    };

    const live = tab.items.filter((i) => !i.is_void);
    const due = Number(tab.due);

    return (
        <AdminSheet visible onClose={onClose} title={tab.customer_name || tab.table || tx('Bar tab')} subtitle={tx('{reference} · opened {when}', { reference: tab.reference, when: when(tab.created) })} icon="wine-outline" width={560}>
            <View style={{ gap: 14 }}>
                <View className="rounded-2xl p-3" style={{ borderWidth: 1, borderColor: border, gap: 6 }}>
                    {tab.items.length === 0 ? <Text style={{ color: theme.textDark, fontFamily: theme.font.medium }}>{tx('Nothing on this tab yet.')}</Text> : null}
                    {tab.items.map((i) => (
                        <View key={i.id} className="flex-row items-center" style={{ gap: 8, opacity: i.is_void ? 0.45 : 1 }}>
                            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{i.quantity}×</Text>
                            <Text className="flex-1" style={{ color: theme.text, fontFamily: theme.font.medium, fontSize: 14, textDecorationLine: i.is_void ? 'line-through' : 'none' }} numberOfLines={1}>{i.title}</Text>
                            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{kes(i.line_total)}</Text>
                            {!i.is_void && tab.status === 'OPEN' ? (
                                <Pressable hitSlop={8} onPress={() => void act(`void-${i.id}`, 'VoidBarItem', { item: i.id, reason: tx("Voided at the bar") }, tx("Void {title}", { title: i.title }))}>
                                    {busy === `void-${i.id}` ? <ActivityIndicator size="small" /> : <Ionicons name="close-circle-outline" size={19} color={C.danger} />}
                                </Pressable>
                            ) : null}
                        </View>
                    ))}
                    <View className="flex-row justify-between gap-3 mt-2">
                        <Text style={{ flexShrink: 1, color: theme.text, fontFamily: theme.font.bold, fontSize: 15 }}>{tx('Total')}</Text>
                        <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15 }}>{kes(tab.total)}</Text>
                    </View>
                    {Number(tab.paid) > 0 ? <Text style={{ color: C.strong, fontFamily: theme.font.bold, fontSize: 13.5 }}>{tx('Paid {paid}', { paid: kes(tab.paid) })}{due > 0 ? tx(' · due {due}', { due: kes(due) }) : ''}</Text> : null}
                </View>

                {tab.charged_to_room ? (
                    <Text style={{ color: theme.primary, fontFamily: theme.font.bold, fontSize: 14 }}>
                        {tx('On')} {tab.charged_to_room.room || tx('a room')}{tx('\'s bill ({value}) — paid at check-out', { value: tab.charged_to_room.guest || tab.charged_to_room.reference })}
                    </Text>
                ) : null}

                {tab.status === 'OPEN' ? <SheetButton label={tx('Add a round')} icon="add-circle-outline" variant="secondary" onPress={onAddRound} /> : null}

                {/* Hotels: put the tab on an in-house guest's room — one bill at check-out. */}
                {kind === 'hotel' && tab.status === 'OPEN' && Number(tab.paid) <= 0 && live.length && bar.isOnline ? (
                    <ChargeToRoom
                        kind="tab"
                        id={tab.id}
                        onDone={() => {
                            void bar.refresh();
                            onClose();
                        }}
                    />
                ) : null}

                {due > 0 && live.length ? (
                    <View style={{ gap: 8 }}>
                        <Text style={{ color: theme.textDark, fontFamily: theme.font.bold, fontSize: 12.5, letterSpacing: 0.5 }}>{tx('TAKE PAYMENT · {due}', { due: kes(due) })}</Text>
                        <SheetButton label={tx('Cash / card received')} icon="cash-outline" loading={busy === 'cash'} loadingLabel={tx('Saving…')} onPress={() => void act('cash', 'PayBarTab', { order: tab.id }, tx("Cash for {reference}", { reference: tab.reference }))} />
                        {waitingRef ? (
                            <View className="flex-row items-center rounded-xl p-3" style={{ gap: 8, backgroundColor: `${theme.primary}0d` }}>
                                <ActivityIndicator color={theme.primary} />
                                <Text style={{ color: theme.text, fontFamily: theme.font.medium, fontSize: 13.5 }}>{tx('Waiting for the guest\'s mobile money PIN…')}</Text>
                            </View>
                        ) : !takesMobileMoney ? null : (
                            <View className="flex-row items-end" style={{ gap: 8 }}>
                                <View style={{ flex: 1 }}>
                                    <CustomTextField label={tx('Guest\'s mobile money number')} value={phone} onChangeText={setPhone} placeholder="0712345678" keyboardType="phone-pad" />
                                </View>
                                <SheetButton label={tx('Send prompt')} icon="phone-portrait-outline" variant="secondary" loading={busy === 'mpesa'} loadingLabel={tx('Sending…')} disabled={phone.trim().length < 9 || !bar.isOnline} onPress={() => void mpesa()} />
                            </View>
                        )}
                    </View>
                ) : null}

                {error ? <Text style={{ color: error.startsWith('Saved offline') ? C.quiet : C.danger, fontFamily: theme.font.medium, fontSize: 13.5 }}>{error}</Text> : null}

                {tab.status === 'OPEN' ? (
                    <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                        <SheetButton label={tx('Close tab')} icon="checkmark-done-outline" disabled={due > 0 && live.length > 0} loading={busy === 'close'} loadingLabel={tx('Closing…')} onPress={() => void act('close', 'CloseBarTab', { order: tab.id }, tx("Close {reference}", { reference: tab.reference }))} />
                        {Number(tab.paid) <= 0 ? (
                            <SheetButton label={tx('Cancel tab')} icon="trash-outline" variant="danger" loading={busy === 'cancel'} loadingLabel={tx('Cancelling…')} onPress={() => void act('cancel', 'CancelBarTab', { order: tab.id }, tx("Cancel {reference}", { reference: tab.reference }))} />
                        ) : null}
                    </View>
                ) : null}
            </View>
        </AdminSheet>
    );
}
