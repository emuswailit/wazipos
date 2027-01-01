// components/deliveries/team/PayRiders.tsx
//
// Deliveries -> Delivery team -> Pay riders: the buyer paid this business goods + delivery, so
// the business pays whoever carried the order, from its own wallet into the rider's WaziPOS
// wallet (a courier: its business wallet). One payment per rider covers all the deliveries
// picked. It is an ordinary business wallet payout: approvers first where set, then the owner
// releases it with the code sent to their phone. Backend: payments/utils/delivery_pay.py.

import { C } from '@/utils/looks';
import deliveriesApi, { apiError, isOk, type DeliveryPayBoard, type DeliveryPayee } from '@/api/deliveriesApi';
import walletApi, { type BusinessPayout } from '@/api/walletApi';
import { formatKES } from '@/components/admin/subscriptionPayments/subscriptionPaymentsConfig';
import { useAlert } from '@/components/common/AlertProvider';
import { SheetButton, useListTokens } from '@/components/common/listScreen';
import { t as tx } from '@/utils/i18n';
import { Ionicons } from '@expo/vector-icons';
import { router, useFocusEffect } from 'expo-router';
import React, { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, Text, TextInput, View } from 'react-native';

const WAITING = ['PENDING_MAKER', 'PENDING_CHECKER', 'PENDING_BIZ_ADMIN'];
const STATUS_COLOR: Partial<Record<BusinessPayout['status'], string>> = { get SUCCESS() { return C.strong; }, get FAILED() { return C.danger; }, get REJECTED() { return C.danger; }, get CANCELLED() { return C.subtle; }, get PROCESSING() { return C.strong; } };

export default function PayRiders() {
    const { theme, border, cardShadow } = useListTokens();
    const alert = useAlert();
    const [board, setBoard] = useState<DeliveryPayBoard | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [refreshing, setRefreshing] = useState(false);
    const [busy, setBusy] = useState<string | null>(null);
    const [open, setOpen] = useState<string | null>(null);
    /** Deliveries left out of the next payment. */
    const [skipped, setSkipped] = useState<Record<string, boolean>>({});
    const [otp, setOtp] = useState<Record<string, string>>({});

    const load = useCallback(async () => {
        setRefreshing(true);
        try {
            const res: any = await deliveriesApi.getDeliveryPay();
            if (isOk(res)) {
                setBoard(res.data.pay);
                setError(null);
            } else setError(apiError(res, tx('Could not load what you owe your riders.')));
        } catch (e: any) {
            setError(e?.message || tx('Could not reach the server.'));
        } finally {
            setRefreshing(false);
        }
    }, []);
    useFocusEffect(useCallback(() => { void load(); }, [load]));

    const run = async (key: string, call: () => Promise<any>, done?: [string, string]) => {
        if (busy) return;
        setBusy(key);
        try {
            const res: any = await call();
            if (!isOk(res)) alert(tx('Not done'), apiError(res, tx('Please try again.')), undefined, 'danger');
            else if (done) alert(done[0], done[1], undefined, 'success');
            await load();
        } catch (e: any) {
            alert(tx('Not done'), e?.message || tx('Could not reach the server.'), undefined, 'danger');
        } finally {
            setBusy(null);
        }
    };

    if (!board) return error ? <Text style={{ margin: 16, color: C.danger, fontFamily: theme.font.medium }}>{error}</Text> : <ActivityIndicator style={{ marginTop: 24 }} color={theme.primary} />;

    const isHolder = board.my_roles.includes('ADMINISTRATOR');
    const canPay = isHolder || board.my_roles.includes('MAKER') || board.my_roles.includes('BUSINESS_ADMINISTRATOR');
    const muted = { color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5 } as const;
    const card = { padding: 14, gap: 8, borderRadius: 16, borderWidth: 1, borderColor: border, backgroundColor: theme.panel, ...cardShadow } as const;

    const payee = (g: DeliveryPayee) => {
        const picked = g.deliveries.filter((d) => !skipped[d.id]);
        const total = Math.ceil(Number(picked.reduce((s, d) => s + Number(d.amount), 0).toFixed(2)));
        const small = total < Number(board.min_payment);
        const expanded = open === g.key;
        return (
            <View key={g.key} style={card}>
                <Pressable onPress={() => setOpen(expanded ? null : g.key)} accessibilityRole="button" style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                    <Ionicons name={g.kind === 'COURIER' ? 'cube-outline' : 'bicycle-outline'} size={20} color={theme.primary} />
                    <View style={{ flex: 1 }}>
                        <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14.5 }}>{g.name}</Text>
                        <Text style={muted}>{g.deliveries.length === 1 ? tx('1 delivery') : tx('{count} deliveries', { count: g.deliveries.length })}</Text>
                    </View>
                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15 }}>{formatKES(g.total)}</Text>
                    <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} size={16} color={theme.textDark} />
                </Pressable>
                {expanded
                    ? g.deliveries.map((d) => (
                          <Pressable
                              key={d.id}
                              onPress={() => setSkipped((s) => ({ ...s, [d.id]: !s[d.id] }))}
                              accessibilityRole="checkbox"
                              accessibilityState={{ checked: !skipped[d.id] }}
                              style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 4 }}
                          >
                              <Ionicons name={skipped[d.id] ? 'square-outline' : 'checkbox'} size={18} color={skipped[d.id] ? theme.textDark : theme.primary} />
                              <Text style={{ flex: 1, color: theme.text, fontFamily: theme.font.medium, fontSize: 13.5 }}>
                                  {tx('Order {reference}', { reference: d.order_reference })} · {new Date(d.done_at).toLocaleDateString()}
                              </Text>
                              <Text style={{ color: theme.text, fontFamily: theme.font.medium, fontSize: 13.5 }}>{formatKES(d.amount)}</Text>
                          </Pressable>
                      ))
                    : null}
                {!g.wallet_ready ? (
                    <Text style={{ color: C.quiet, fontFamily: theme.font.bold, fontSize: 13 }}>{tx('No open WaziPOS wallet yet. Ask them to open it, then pay.')}</Text>
                ) : picked.length && small ? (
                    <Text style={muted}>{tx('The least you can pay at once is {amount}. Pay it together with their next deliveries.', { amount: formatKES(board.min_payment) })}</Text>
                ) : null}
                {canPay && board.has_wallet ? (
                    <View style={{ flexDirection: 'row' }}>
                        <SheetButton
                            label={tx('Pay {amount}', { amount: formatKES(String(total)) })}
                            icon="send-outline"
                            disabled={!g.wallet_ready || !picked.length || small || !!busy}
                            loading={busy === g.key}
                            loadingLabel={tx('Preparing…')}
                            onPress={() => void run(g.key, () => deliveriesApi.payDeliveries(picked.map((d) => d.id)), [tx('Payment ready'), tx('It is listed under Payments below. The owner releases it with the code sent to their phone.')])}
                        />
                    </View>
                ) : null}
            </View>
        );
    };

    const payment = (p: BusinessPayout) => {
        const mustAgree = WAITING.includes(p.status) && (p.waiting_for ?? []).some((x) => x.id === board.me);
        const releasable = ['PENDING_ADMIN', 'OTP_SENT'].includes(p.status);
        const stoppable = (WAITING.includes(p.status) || releasable) && (isHolder || mustAgree);
        const waitingFor = (p.waiting_for ?? []).map((x) => x.name).filter(Boolean).join(', ');
        return (
            <View key={p.id} style={card}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <View style={{ flex: 1 }}>
                        <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{p.destination_name}</Text>
                        <Text style={muted}>{new Date(p.created).toLocaleString()}</Text>
                    </View>
                    <View style={{ alignItems: 'flex-end' }}>
                        <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{formatKES(p.amount)}</Text>
                        <Text style={{ color: STATUS_COLOR[p.status] ?? C.quiet, fontFamily: theme.font.bold, fontSize: 13 }}>{tx(p.status_label)}</Text>
                    </View>
                </View>
                {waitingFor && !mustAgree && !(releasable && isHolder) ? <Text style={muted}>{tx('Waiting for {name}', { name: waitingFor })}</Text> : null}
                {p.note && ['FAILED', 'REJECTED'].includes(p.status) ? <Text style={{ ...muted, color: C.danger }}>{p.note}</Text> : null}
                {p.status === 'OTP_SENT' && isHolder ? (
                    <TextInput
                        value={otp[p.id] ?? ''}
                        onChangeText={(v) => setOtp((o) => ({ ...o, [p.id]: v }))}
                        keyboardType="number-pad"
                        placeholder={tx('Code sent to {phone}', { phone: board.wallet_phone ?? tx('your phone') })}
                        placeholderTextColor={theme.textDark}
                        style={{ height: 42, borderRadius: 12, borderWidth: 1, borderColor: border, paddingHorizontal: 12, color: theme.text, fontFamily: theme.font.medium, fontSize: 14 }}
                    />
                ) : null}
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                    {mustAgree ? <SheetButton label={tx('Agree')} loading={busy === `ok${p.id}`} loadingLabel="…" onPress={() => void run(`ok${p.id}`, () => walletApi.approveBusinessPayout(p.id))} /> : null}
                    {p.status === 'OTP_SENT' && isHolder ? (
                        <SheetButton
                            label={tx('Release payment')}
                            icon="checkmark-circle-outline"
                            disabled={!(otp[p.id] ?? '').trim()}
                            loading={busy === `go${p.id}`}
                            loadingLabel={tx('Sending…')}
                            onPress={() => void run(`go${p.id}`, () => walletApi.authorizeBusinessPayout(p.id, (otp[p.id] ?? '').trim()), [tx('Payment sent'), tx('The rider is told once JamboPay confirms it.')])}
                        />
                    ) : null}
                    {releasable && isHolder ? (
                        <SheetButton
                            label={p.status === 'OTP_SENT' ? tx('Send a new code') : tx('Send me the code')}
                            icon="key-outline"
                            variant={p.status === 'OTP_SENT' ? 'ghost' : 'primary'}
                            loading={busy === `otp${p.id}`}
                            loadingLabel={tx('Sending…')}
                            onPress={() => void run(`otp${p.id}`, () => walletApi.sendBusinessPayoutOtp(p.id))}
                        />
                    ) : null}
                    {p.status === 'PROCESSING' ? <SheetButton label={tx('Check again')} icon="refresh" variant="ghost" loading={busy === `re${p.id}`} loadingLabel={tx('Checking…')} onPress={() => void run(`re${p.id}`, () => walletApi.refreshBusinessPayout(p.id))} /> : null}
                    {stoppable ? <SheetButton label={tx('Reject')} variant="ghost" loading={busy === `no${p.id}`} loadingLabel="…" onPress={() => void run(`no${p.id}`, () => walletApi.rejectBusinessPayout(p.id))} /> : null}
                </View>
            </View>
        );
    };

    return (
        <ScrollView
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{ padding: 16, gap: 12, maxWidth: 1080, width: '100%', alignSelf: 'center' }}
            refreshControl={<RefreshControl refreshing={refreshing} onRefresh={load} tintColor={theme.primary} />}
        >
            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 18 }}>{tx('You owe {amount}', { amount: formatKES(board.owed_total) })}</Text>
            <Text style={muted}>
                {tx('Buyers pay you for the goods and the delivery together. Pay your riders and couriers from your business wallet into their WaziPOS wallets. Cents are rounded up to the next shilling.')}
            </Text>
            {error ? <Text style={{ color: C.danger, fontFamily: theme.font.medium, fontSize: 13.5 }}>{error}</Text> : null}
            {!board.has_wallet ? (
                <View style={{ ...card, borderColor: C.a(C.quiet, 0.4), backgroundColor: C.a(C.quiet, 0.08) }}>
                    <Text style={{ color: theme.text, fontFamily: theme.font.medium, fontSize: 13.5 }}>{tx('Your business has no open wallet yet, so it cannot receive payments or pay riders. The owner opens it.')}</Text>
                    <View style={{ flexDirection: 'row' }}>
                        <SheetButton label={tx('Open business wallet')} onPress={() => router.push('/businessWallet' as any)} />
                    </View>
                </View>
            ) : null}
            {board.payees.length === 0 ? <Text style={{ ...muted, fontSize: 14, paddingVertical: 12, textAlign: 'center' }}>{tx('You owe your riders nothing right now.')}</Text> : board.payees.map(payee)}
            {board.payments.length ? <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15, marginTop: 6 }}>{tx('Payments')}</Text> : null}
            {board.payments.map(payment)}
        </ScrollView>
    );
}
