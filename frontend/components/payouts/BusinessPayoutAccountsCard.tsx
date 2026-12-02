// components/payouts/BusinessPayoutAccountsCard.tsx
//
// Profile → Payout accounts: where the signed-in business is paid out to, for its
// super admin. Add or edit accounts, and activate / deactivate them. Exactly one
// account per business is active (the default it is paid to): activating one switches
// the others off (backend payments/utils/admin_payout_accounts.py entity_*). WaziPOS
// admins verify accounts; changing an account's destination needs verifying again.
// Hidden unless the person is this business's super admin (or a WaziPOS admin in it).

import payoutAccountsApi, { type PayoutAccount, type PayoutAccountDetails } from '@/api/payoutAccountsApi';
import { apiError, isOk } from '@/api/deliveriesApi';
import AdminPayoutAccountEditModal from '@/components/admin/payoutAccounts/AdminPayoutAccountEditModal';
import { ACCOUNT_TYPE_META, destinationOf, isActiveAccount } from '@/components/admin/payoutAccounts/payoutAccountsConfig';
import { useAlert } from '@/components/common/AlertProvider';
import { Pressable } from '@/components/common/StablePressable';
import { useAuth } from '@/context/AuthContext';
import { displayName } from '@/utils/displayName';
import { businessTypeOf } from '@/utils/navigationData';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from 'expo-router';
import React, { useCallback, useState } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';

/** May this session manage its business's payout accounts? */
export function canManageBusinessPayouts(user: any): boolean {
    const type = businessTypeOf(user);
    if (!type) return false;
    if (String(user?.is_staff) === 'true' || String(user?.is_superuser) === 'true') return true;
    const entityId = String(user?.entity_id ?? user?.entity ?? '');
    return (user?.roles ?? []).some((r: any) => r?.value === `${type}SuperAdmin` && (!r?.entity || String(r.entity) === entityId));
}

export default function BusinessPayoutAccountsCard({ theme, render }: { theme: any; render: (body: React.ReactNode) => React.ReactNode }) {
    const { user } = useAuth();
    const alert = useAlert();
    const allowed = canManageBusinessPayouts(user);
    const business = { id: String((user as any)?.entity_id ?? (user as any)?.entity ?? ''), title: displayName((user as any)?.entity_title) };

    const [accounts, setAccounts] = useState<PayoutAccount[] | null>(null);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [busyId, setBusyId] = useState<string | null>(null);
    const [editing, setEditing] = useState<PayoutAccount | null>(null);
    const [formOpen, setFormOpen] = useState(false);
    const [saving, setSaving] = useState(false);
    const [formError, setFormError] = useState<string | null>(null);

    const load = useCallback(async () => {
        if (!allowed) return;
        try {
            const res: any = await payoutAccountsApi.getEntityPayoutAccounts();
            if (isOk(res)) {
                setAccounts(res.data.payout_accounts ?? []);
                setLoadError(null);
            } else if (res?.status === 404) {
                // The server doesn't have this endpoint yet (backend not deployed / restarted).
                setLoadError("The server doesn't support this yet. Deploy the latest backend and restart it, then reopen this page.");
            } else setLoadError(apiError(res, 'Could not load the payout accounts.'));
        } catch (e: any) {
            setLoadError(e?.message || 'Could not reach the server.');
        }
    }, [allowed]);

    useFocusEffect(
        useCallback(() => {
            void load();
        }, [load]),
    );

    if (!allowed) return null;

    const open = (a: PayoutAccount | null) => {
        setEditing(a);
        setFormError(null);
        setFormOpen(true);
    };

    const save = async (details: PayoutAccountDetails) => {
        setSaving(true);
        setFormError(null);
        try {
            const { entity: _entity, is_verified: _verified, ...rest } = details;
            const res: any = await payoutAccountsApi.saveEntityPayoutAccount(rest, editing?.id);
            if (isOk(res)) {
                setFormOpen(false);
                setEditing(null);
                alert('Saved', `${business.title}'s payout account was saved.`, undefined, 'success');
                void load();
            } else setFormError(apiError(res, 'Could not save the payout account.'));
        } catch (e: any) {
            setFormError(e?.message || 'Could not reach the server.');
        } finally {
            setSaving(false);
        }
    };

    const setActive = async (a: PayoutAccount, active: boolean) => {
        setBusyId(a.id);
        try {
            const res: any = await payoutAccountsApi.setEntityPayoutAccountActive(a.id, active);
            if (isOk(res)) void load();
            else alert('Not changed', apiError(res, 'The payout account could not be changed.'));
        } catch (e: any) {
            alert('Not changed', e?.message || 'Could not reach the server.');
        } finally {
            setBusyId(null);
        }
    };

    const confirmActivate = (a: PayoutAccount) => {
        const current = (accounts ?? []).find((x) => isActiveAccount(x) && x.id !== a.id);
        alert(
            'Make this the active account?',
            `${business.title} will be paid out to ${a.account_name} (${destinationOf(a)}).${current ? ` ${current.account_name} will be switched off.` : ''}`,
            [{ text: 'Cancel', style: 'cancel' }, { text: 'Activate', onPress: () => void setActive(a, true) }],
        );
    };

    const confirmDeactivate = (a: PayoutAccount) => {
        alert(
            'Deactivate this account?',
            `${business.title} will have no active payout account, so its money can't be paid out until you activate one.`,
            [{ text: 'Cancel', style: 'cancel' }, { text: 'Deactivate', style: 'destructive', onPress: () => void setActive(a, false) }],
            'warning',
        );
    };

    const muted = theme.textDark;
    const hasActive = (accounts ?? []).some(isActiveAccount);

    const body = (
        <View style={{ padding: 14, gap: 10 }}>
            {accounts === null && !loadError ? (
                <ActivityIndicator color={theme.primary} />
            ) : loadError ? (
                <Text style={{ color: theme.danger, fontFamily: theme.font.medium, fontSize: 12.5 }}>{loadError}</Text>
            ) : (
                <>
                    {accounts!.length > 0 && !hasActive ? (
                        <View className="flex-row items-center rounded-xl" style={{ gap: 8, padding: 10, backgroundColor: theme.warningSoft }}>
                            <Ionicons name="warning-outline" size={16} color={theme.warning} />
                            <Text style={{ flex: 1, color: theme.warning, fontFamily: theme.font.semibold, fontSize: 12 }}>
                                No active account: activate one so {business.title} can be paid out.
                            </Text>
                        </View>
                    ) : null}
                    {accounts!.length === 0 ? (
                        <Text style={{ color: muted, fontFamily: theme.font.medium, fontSize: 12.5, lineHeight: 18 }}>
                            No payout account yet. Add the mobile number, till, paybill or bank account {business.title}'s money is paid out to.
                        </Text>
                    ) : null}
                    {accounts!.map((a) => {
                        const active = isActiveAccount(a);
                        const meta = ACCOUNT_TYPE_META[a.account_type];
                        const busy = busyId === a.id;
                        return (
                            <View
                                key={a.id}
                                className="rounded-xl"
                                style={{ padding: 12, gap: 8, borderWidth: 1, borderColor: active ? theme.success : theme.border, backgroundColor: active ? theme.successSoft : 'transparent' }}
                            >
                                <View className="flex-row items-center" style={{ gap: 10 }}>
                                    <View className="w-9 h-9 rounded-xl items-center justify-center" style={{ backgroundColor: `${meta?.color ?? theme.primary}1f` }}>
                                        <Ionicons name={(meta?.icon as any) ?? 'wallet-outline'} size={18} color={meta?.color ?? theme.primary} />
                                    </View>
                                    <View style={{ flex: 1, minWidth: 0 }}>
                                        <Text numberOfLines={1} style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 13.5 }}>
                                            {a.account_name}
                                        </Text>
                                        <Text numberOfLines={1} style={{ color: muted, fontFamily: theme.font.medium, fontSize: 12 }}>
                                            {meta?.label ?? a.account_type} · {destinationOf(a)}
                                        </Text>
                                    </View>
                                </View>
                                <View className="flex-row items-center flex-wrap" style={{ gap: 6 }}>
                                    <Badge text={active ? 'Active · default' : 'Inactive'} color={active ? theme.success : muted} theme={theme} />
                                    <Badge text={a.is_verified ? 'Verified' : 'Awaiting WaziPOS check'} color={a.is_verified ? theme.success : theme.warning} theme={theme} />
                                    <View style={{ flex: 1 }} />
                                    {busy ? (
                                        <ActivityIndicator size="small" color={theme.primary} />
                                    ) : (
                                        <>
                                            <SmallButton label="Edit" icon="create-outline" color={theme.primary} theme={theme} onPress={() => open(a)} />
                                            {active ? (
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
                    <Pressable
                        onPress={() => open(null)}
                        className="flex-row items-center justify-center rounded-xl"
                        style={{ gap: 6, paddingVertical: 10, borderWidth: 1, borderStyle: 'dashed', borderColor: theme.primary }}
                        accessibilityRole="button"
                    >
                        <Ionicons name="add-circle-outline" size={17} color={theme.primary} />
                        <Text style={{ color: theme.primary, fontFamily: theme.font.bold, fontSize: 13 }}>Add payout account</Text>
                    </Pressable>
                    <Text style={{ color: muted, fontFamily: theme.font.regular, fontSize: 11.5, lineHeight: 16 }}>
                        One account is active at a time; activating another switches the current one off. WaziPOS checks new or changed accounts before paying out to them.
                    </Text>
                </>
            )}
            <AdminPayoutAccountEditModal
                visible={formOpen}
                onClose={() => !saving && setFormOpen(false)}
                initialData={editing}
                submitting={saving}
                error={formError}
                onSubmit={save}
                lockedEntity={business}
                canVerify={false}
            />
        </View>
    );

    return <>{render(body)}</>;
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
