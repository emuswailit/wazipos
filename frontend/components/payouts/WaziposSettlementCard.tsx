// components/payouts/WaziposSettlementCard.tsx
//
// Profile → WaziPOS settlement, for WaziPOS admins (whichever business they are signed in to):
//   - the WaziPOS collection account (token payments land there; the agent network's commissions
//     and bonuses are paid from it): its balance, what is still owed from it, the surplus;
//   - WaziPOS's bank accounts (bank, account name, number). One is active: settlements go there;
//   - "Settle to bank": the admin pays the surplus out by hand (user rule, 2026-12-12) to the
//     active bank account, released with an OTP like every payout (backend wazipos_settlement.py);
//   - recent payouts to WaziPOS and their status.

import payoutAccountsApi, { type PayoutAccount, type WaziposSettlement } from '@/api/payoutAccountsApi';
import { apiError, isOk } from '@/api/deliveriesApi';
import { isActiveAccount } from '@/components/admin/payoutAccounts/payoutAccountsConfig';
import { useAlert } from '@/components/common/AlertProvider';
import { Pressable } from '@/components/common/StablePressable';
import { useAuth } from '@/context/AuthContext';
import { onLiveAlert } from '@/hooks/useLiveAlerts';
import { isPlatformAdmin } from '@/utils/platformAdmin';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from 'expo-router';
import React, { useCallback, useState } from 'react';
import { ActivityIndicator, Text, TextInput, View } from 'react-native';

import WaziposBankAccountModal, { type WaziposBankDetails } from './WaziposBankAccountModal';

/** WaziPOS admins (is_staff / superuser), whichever business they are signed in to. */
export function canManageWaziposSettlement(user: any): boolean {
    return isPlatformAdmin(user);
}

const kes = (v: string | number | null | undefined) =>
    v === null || v === undefined || v === '' ? '—' : `KES ${Number(v).toLocaleString('en-KE', { maximumFractionDigits: 2 })}`;
const masked = (n: string) => (n.length > 4 ? `••${n.slice(-4)}` : n);

/** What a payout to WaziPOS is for (payments.OrderPayouts.order_kind). */
const PAYOUT_KIND: Record<string, string> = { token_topup: 'Token payment', wazipos_settlement: 'Settlement' };

const STATUS_COLOR: Record<string, 'success' | 'warning' | 'danger' | 'primary'> = {
    PAID: 'success',
    DUE: 'primary',
    PROCESSING: 'primary',
    NO_ACCOUNT: 'warning',
    FAILED: 'danger',
};

export default function WaziposSettlementCard({ theme, render }: { theme: any; render: (body: React.ReactNode) => React.ReactNode }) {
    const { user } = useAuth();
    const alert = useAlert();
    const allowed = canManageWaziposSettlement(user);

    const [data, setData] = useState<WaziposSettlement | null>(null);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [busyId, setBusyId] = useState<string | null>(null);
    const [editing, setEditing] = useState<PayoutAccount | null>(null);
    const [formOpen, setFormOpen] = useState(false);
    const [saving, setSaving] = useState(false);
    const [formError, setFormError] = useState<string | null>(null);
    const [amount, setAmount] = useState('');
    const [settling, setSettling] = useState(false);

    const load = useCallback(async () => {
        if (!allowed) return;
        try {
            const res: any = await payoutAccountsApi.getWaziposSettlement();
            if (isOk(res)) {
                setData(res.data.settlement);
                setLoadError(null);
            } else if (res?.status === 404) {
                // The server doesn't have this endpoint yet (backend not deployed / restarted).
                setLoadError("The server doesn't support this yet. Deploy the latest backend and restart it, then reopen this page.");
            } else setLoadError(apiError(res, 'Could not load the settlement details.'));
        } catch (e: any) {
            setLoadError(e?.message || 'Could not reach the server.');
        }
    }, [allowed]);

    // Payouts still on their way (due / being paid): watched until they settle.
    const inFlight = (data?.payouts ?? []).some((p) => p.status === 'DUE' || p.status === 'PROCESSING');

    useFocusEffect(
        useCallback(() => {
            void load();
            // While open: a payout alert (ws/notifications/alerts/) refreshes at once, and
            // payouts in flight are re-read every 20 s (the payout job runs every 2 min).
            const off = onLiveAlert((a) => {
                if (a?.data?.type === 'payout') void load();
            });
            const timer = inFlight ? setInterval(() => void load(), 20_000) : null;
            return () => {
                off();
                if (timer) clearInterval(timer);
            };
        }, [load, inFlight]),
    );

    const [checkingId, setCheckingId] = useState<string | null>(null);
    const checkPayout = async (id: string) => {
        setCheckingId(id);
        try {
            const res: any = await payoutAccountsApi.checkWaziposPayout(id);
            if (!isOk(res)) alert('Not checked', apiError(res, 'The payout could not be checked.'));
        } catch (e: any) {
            alert('Not checked', e?.message || 'Could not reach the server.');
        } finally {
            setCheckingId(null);
            void load();
        }
    };

    if (!allowed) return null;

    const accounts = data?.payout_accounts ?? [];
    const active = data?.active_account ?? null;
    const muted = theme.textDark;

    const openForm = (a: PayoutAccount | null) => {
        setEditing(a);
        setFormError(null);
        setFormOpen(true);
    };

    const save = async (details: WaziposBankDetails) => {
        setSaving(true);
        setFormError(null);
        try {
            const res: any = await payoutAccountsApi.saveWaziposBankAccount(details, editing?.id);
            if (isOk(res)) {
                setFormOpen(false);
                setEditing(null);
                alert('Saved', 'The WaziPOS bank account was saved.', undefined, 'success');
                void load();
            } else setFormError(apiError(res, 'Could not save the bank account.'));
        } catch (e: any) {
            setFormError(e?.message || 'Could not reach the server.');
        } finally {
            setSaving(false);
        }
    };

    const setActive = async (a: PayoutAccount, on: boolean) => {
        setBusyId(a.id);
        try {
            const res: any = await payoutAccountsApi.setWaziposBankAccountActive(a.id, on);
            if (isOk(res)) void load();
            else alert('Not changed', apiError(res, 'The bank account could not be changed.'));
        } catch (e: any) {
            alert('Not changed', e?.message || 'Could not reach the server.');
        } finally {
            setBusyId(null);
        }
    };

    const confirmActivate = (a: PayoutAccount) => {
        const current = accounts.find((x) => isActiveAccount(x) && x.id !== a.id);
        alert(
            'Make this the active bank account?',
            `Settlements and token payments will go to ${a.account_entity_title ?? 'the bank'} ${masked(a.account_number)}.${current ? ` ${current.account_name} (${masked(current.account_number)}) will be switched off.` : ''}`,
            [{ text: 'Cancel', style: 'cancel' }, { text: 'Activate', onPress: () => void setActive(a, true) }],
        );
    };

    const confirmDeactivate = (a: PayoutAccount) => {
        alert(
            'Deactivate this bank account?',
            'WaziPOS will have no active bank account: nothing can be settled, and token payments wait until one is activated.',
            [{ text: 'Cancel', style: 'cancel' }, { text: 'Deactivate', style: 'destructive', onPress: () => void setActive(a, false) }],
            'warning',
        );
    };

    const value = Number(amount.replace(/,/g, ''));
    const available = data?.available !== null && data?.available !== undefined ? Number(data.available) : null;
    const min = Number(data?.min_amount ?? 10);
    const amountError = !amount
        ? null
        : !Number.isInteger(value)
          ? 'Whole shillings only'
          : value < min
            ? `At least ${kes(min)}`
            : available !== null && value > available
              ? `Only ${kes(available)} can be settled`
              : null;
    const canSettle = !!active && !!amount && !amountError && available !== null && !settling;

    const settle = async () => {
        setSettling(true);
        try {
            const res: any = await payoutAccountsApi.settleToBank(value);
            if (isOk(res)) {
                setAmount('');
                alert('Settlement sent', `${kes(value)} is on its way to ${active?.bank ?? 'the bank'} ${masked(active?.account_number ?? '')}.`, undefined, 'success');
            } else alert('Not settled', apiError(res, 'The settlement could not be made.'));
        } catch (e: any) {
            alert('Not settled', e?.message || 'Could not reach the server.');
        } finally {
            setSettling(false);
            void load();
        }
    };

    const confirmSettle = () => {
        if (!active) return;
        alert(
            `Settle ${kes(value)}?`,
            `${kes(value)} will be paid from the WaziPOS collection account to ${active.bank ?? 'the bank'} ${active.account_number} (${active.account_name}).`,
            [{ text: 'Cancel', style: 'cancel' }, { text: 'Settle', onPress: () => void settle() }],
        );
    };

    // Only the platform business's owner (the system super admin) changes its bank accounts;
    // the server says so (can_change_accounts) and refuses anyone else. Shown when unknown
    // (details didn't load) so the owner can still add one; the server decides.
    const canChange = data ? data.can_change_accounts !== false : true;
    const addButton = !canChange ? (
        <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12 }}>
            Only the owner of {data?.platform_title || 'the platform business'} (the system super admin) can add or change its bank accounts.
        </Text>
    ) : (
        <Pressable
            onPress={() => openForm(null)}
            className="flex-row items-center justify-center rounded-xl"
            style={{ gap: 6, paddingVertical: 10, borderWidth: 1, borderStyle: 'dashed', borderColor: theme.primary }}
            accessibilityRole="button"
        >
            <Ionicons name="add-circle-outline" size={17} color={theme.primary} />
            <Text style={{ color: theme.primary, fontFamily: theme.font.bold, fontSize: 13 }}>Add bank account</Text>
        </Pressable>
    );

    const body = (
        <View style={{ padding: 14, gap: 12 }}>
            {data === null && !loadError ? (
                <ActivityIndicator color={theme.primary} />
            ) : loadError ? (
                <>
                    <Text style={{ color: theme.danger, fontFamily: theme.font.medium, fontSize: 12.5 }}>{loadError}</Text>
                    {addButton}
                </>
            ) : (
                <>
                    {/* Collection account */}
                    <View className="flex-row" style={{ gap: 8 }}>
                        <Figure label="Collection balance" value={kes(data!.collection_balance)} theme={theme} />
                        <Figure label="Owed onward" value={kes(data!.owed)} theme={theme} />
                        <Figure label="Surplus (can settle)" value={kes(data!.available)} theme={theme} strong />
                    </View>
                    <Text style={{ color: muted, fontFamily: theme.font.medium, fontSize: 11.5 }}>
                        {data!.source_account ? `Account ${data!.source_account}. ` : ''}
                        Owed onward is every unpaid payout from it
                        {Number(data!.network_reserved || 0) > 0 ? `, including ${kes(data!.network_reserved)} the agent network has earned and not yet been paid` : ''}. Only the
                        surplus can be settled.
                    </Text>
                    {data!.collection_balance === null ? (
                        <Text style={{ color: theme.warning, fontFamily: theme.font.semibold, fontSize: 12 }}>
                            The collection account balance couldn't be read from JamboPay, so settling is paused. Open this page again shortly.
                        </Text>
                    ) : null}

                    {/* Settle */}
                    <View className="rounded-xl" style={{ padding: 12, gap: 8, borderWidth: 1, borderColor: theme.border }}>
                        <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 13.5 }}>Settle to bank</Text>
                        <Text style={{ color: muted, fontFamily: theme.font.medium, fontSize: 12 }}>
                            {active ? `To ${active.bank ?? 'bank'} · ${active.account_name} · ${masked(active.account_number)}` : 'Add and activate a bank account first.'}
                        </Text>
                        <View className="flex-row items-center" style={{ gap: 8 }}>
                            <View
                                className="flex-row items-center rounded-lg"
                                style={{ flex: 1, borderWidth: 1, borderColor: amountError ? theme.danger : theme.border, paddingHorizontal: 10 }}
                            >
                                <Text style={{ color: muted, fontFamily: theme.font.semibold, fontSize: 13 }}>KES</Text>
                                <TextInput
                                    value={amount}
                                    onChangeText={(t) => setAmount(t.replace(/[^0-9]/g, ''))}
                                    keyboardType="number-pad"
                                    placeholder={available !== null ? String(Math.floor(available)) : '0'}
                                    placeholderTextColor={muted}
                                    editable={!!active && !settling}
                                    accessibilityLabel="Amount to settle"
                                    style={{ flex: 1, paddingVertical: 9, paddingHorizontal: 8, color: theme.text, fontFamily: theme.font.semibold, fontSize: 14 }}
                                />
                                {available !== null && available >= min ? (
                                    <Pressable onPress={() => setAmount(String(Math.floor(available)))} accessibilityRole="button" accessibilityLabel="Settle all available">
                                        <Text style={{ color: theme.primary, fontFamily: theme.font.bold, fontSize: 12 }}>All</Text>
                                    </Pressable>
                                ) : null}
                            </View>
                            <Pressable
                                onPress={confirmSettle}
                                disabled={!canSettle}
                                className="flex-row items-center rounded-lg"
                                style={{ gap: 6, paddingHorizontal: 14, paddingVertical: 10, backgroundColor: theme.primary, opacity: canSettle ? 1 : 0.45 }}
                                accessibilityRole="button"
                            >
                                {settling ? <ActivityIndicator size="small" color="#fff" /> : <Ionicons name="arrow-redo-outline" size={16} color="#fff" />}
                                <Text style={{ color: '#fff', fontFamily: theme.font.bold, fontSize: 13 }}>Settle</Text>
                            </Pressable>
                        </View>
                        {amountError ? <Text style={{ color: theme.danger, fontFamily: theme.font.medium, fontSize: 11.5 }}>{amountError}</Text> : null}
                    </View>

                    {/* Bank accounts */}
                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 13.5 }}>Bank accounts</Text>
                    {accounts.length === 0 ? (
                        <Text style={{ color: muted, fontFamily: theme.font.medium, fontSize: 12.5, lineHeight: 18 }}>
                            {data!.wazipos_missing
                                ? "WaziPOS has no business record or bank account yet. Add the bank account: the WAZIPOS business is created with it."
                                : 'No bank account yet. Add the bank account WaziPOS is settled to.'}
                        </Text>
                    ) : null}
                    {accounts.length > 0 && !accounts.some(isActiveAccount) ? (
                        <Text style={{ color: theme.warning, fontFamily: theme.font.semibold, fontSize: 12 }}>No active bank account: activate one to settle.</Text>
                    ) : null}
                    {accounts.map((a) => {
                        const on = isActiveAccount(a);
                        return (
                            <View
                                key={a.id}
                                className="rounded-xl"
                                style={{ padding: 12, gap: 8, borderWidth: 1, borderColor: on ? theme.success : theme.border, backgroundColor: on ? theme.successSoft : 'transparent' }}
                            >
                                <View className="flex-row items-center" style={{ gap: 10 }}>
                                    <Ionicons name="business-outline" size={18} color={theme.primary} />
                                    <View style={{ flex: 1, minWidth: 0 }}>
                                        <Text numberOfLines={1} style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 13.5 }}>
                                            {a.account_name}
                                        </Text>
                                        <Text numberOfLines={1} style={{ color: muted, fontFamily: theme.font.medium, fontSize: 12 }}>
                                            {a.account_entity_title ?? 'Bank'}
                                            {a.bank_branch_title ? ` · ${a.bank_branch_title}` : ''} · {a.account_number}
                                        </Text>
                                    </View>
                                </View>
                                <View className="flex-row items-center" style={{ gap: 6 }}>
                                    <Badge text={on ? 'Active · default' : 'Inactive'} color={on ? theme.success : muted} theme={theme} />
                                    <View style={{ flex: 1 }} />
                                    {!canChange ? null : busyId === a.id ? (
                                        <ActivityIndicator size="small" color={theme.primary} />
                                    ) : (
                                        <>
                                            <SmallButton label="Edit" icon="create-outline" color={theme.primary} theme={theme} onPress={() => openForm(a)} />
                                            {on ? (
                                                <SmallButton label="Deactivate" icon="pause-circle-outline" color={theme.danger} theme={theme} onPress={() => confirmDeactivate(a)} />
                                            ) : (
                                                <SmallButton label="Activate" icon="checkmark-circle-outline" color={theme.success} theme={theme} onPress={() => confirmActivate(a)} />
                                            )}
                                        </>
                                    )}
                                </View>
                            </View>
                        );
                    })}
                    {addButton}

                    {/* Recent payouts to WaziPOS */}
                    {data!.payouts.length > 0 ? (
                        <>
                            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 13.5 }}>Recent payouts to WaziPOS</Text>
                            {data!.payouts.slice(0, 10).map((p) => {
                                const c = theme[STATUS_COLOR[p.status] ?? 'primary'] ?? theme.primary;
                                return (
                                    <View key={p.id} className="flex-row items-center" style={{ gap: 8 }}>
                                        <View style={{ flex: 1, minWidth: 0 }}>
                                            <Text numberOfLines={1} style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 12.5 }}>
                                                {PAYOUT_KIND[p.order_kind ?? ''] ?? (p.payee_kind === 'SETTLEMENT' ? 'Settlement' : p.payee_kind_label)} · {p.order_reference}
                                            </Text>
                                            <Text numberOfLines={1} style={{ color: muted, fontFamily: theme.font.regular, fontSize: 11.5 }}>
                                                {new Date(p.paid_at ?? p.due_at ?? Date.now()).toLocaleString()}
                                            </Text>
                                            {p.status !== 'PAID' && p.note && !p.note.startsWith('Settlement by') ? (
                                                // JamboPay's answer (e.g. "awaiting authorization", the failure reason).
                                                <Text numberOfLines={2} style={{ color: p.status === 'FAILED' ? theme.danger : theme.warning, fontFamily: theme.font.medium, fontSize: 11.5 }}>
                                                    {p.note}
                                                </Text>
                                            ) : null}
                                        </View>
                                        <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 12.5 }}>{kes(p.amount)}</Text>
                                        <Badge text={p.status_label} color={c} theme={theme} />
                                        {p.status === 'DUE' || p.status === 'PROCESSING' || p.status === 'FAILED' ? (
                                            checkingId === p.id ? (
                                                <ActivityIndicator size="small" color={theme.primary} />
                                            ) : (
                                                <SmallButton
                                                    label={p.status === 'FAILED' ? 'Retry' : 'Check'}
                                                    icon={p.status === 'FAILED' ? 'refresh-outline' : 'sync-outline'}
                                                    color={p.status === 'FAILED' ? theme.danger : theme.primary}
                                                    theme={theme}
                                                    onPress={() => void checkPayout(p.id)}
                                                />
                                            )
                                        ) : null}
                                    </View>
                                );
                            })}
                        </>
                    ) : null}
                </>
            )}
            <WaziposBankAccountModal
                visible={formOpen}
                onClose={() => !saving && setFormOpen(false)}
                initialData={editing}
                submitting={saving}
                error={formError}
                onSubmit={save}
            />
        </View>
    );

    return <>{render(body)}</>;
}

function Figure({ label, value, theme, strong }: { label: string; value: string; theme: any; strong?: boolean }) {
    return (
        <View className="rounded-xl" style={{ flex: 1, padding: 10, backgroundColor: strong ? theme.successSoft : `${theme.primary}12` }}>
            <Text numberOfLines={1} style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 11 }}>
                {label}
            </Text>
            <Text numberOfLines={1} adjustsFontSizeToFit style={{ color: strong ? theme.success : theme.text, fontFamily: theme.font.bold, fontSize: 14, marginTop: 2 }}>
                {value}
            </Text>
        </View>
    );
}

function Badge({ text, color, theme }: { text: string; color: string; theme: any }) {
    return (
        <View className="rounded-full" style={{ paddingHorizontal: 8, paddingVertical: 3, backgroundColor: `${color}1f` }}>
            <Text style={{ color, fontFamily: theme.font.semibold, fontSize: 11 }}>{text}</Text>
        </View>
    );
}

function SmallButton({ label, icon, color, theme, onPress }: { label: string; icon: any; color: string; theme: any; onPress: () => void }) {
    return (
        <Pressable
            onPress={onPress}
            className="flex-row items-center rounded-lg"
            style={{ gap: 4, paddingHorizontal: 9, paddingVertical: 6, borderWidth: 1, borderColor: `${color}55` }}
            accessibilityRole="button"
            accessibilityLabel={label}
        >
            <Ionicons name={icon} size={14} color={color} />
            <Text style={{ color, fontFamily: theme.font.semibold, fontSize: 12 }}>{label}</Text>
        </Pressable>
    );
}
