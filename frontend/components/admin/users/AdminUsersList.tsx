// components/admin/users/AdminUsersList.tsx
//
// Admin: every user. Table on wide screens, cards on phones (shared
// AdminListView); tap to edit, "Add user" to create. Loaded from the server
// (AdminGetUsers); search, filters and paging run locally.
// mode="agent": the same screen for an agent — only the users they registered
// (authentication/agents/me). Their users always start on WAZIPOS: there is no
// entity picker; creating a business for a user (My entities) moves them onto it.

import { C } from '@/utils/looks';
import { ConfigDetailsSheet, DetailsDock } from '@/components/common/listScreen';
import adminUsersApi, { type AdminUser, type AdminUserDetails, type ConsentStatus, type PickedDocument, type UsersApi } from '@/api/adminUsersApi';
import { agentUsersApi } from '@/api/agentsApi';
import { AdminListView, SheetButton } from '@/components/admin/kit';
import AgentPayoutAccountSheet, { type PayoutTarget } from '@/components/agents/AgentPayoutAccountSheet';
import type { PageSize } from '@/components/common/PaginationBar';
import { useFocusEffect } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Platform, useWindowDimensions } from 'react-native';

import AdminUserEditModal from './AdminUserEditModal';
import { CONSENT_META, emailUnconfirmed, phoneUnconfirmed, usersConfig } from './usersConfig';
import { errorText } from '@/utils/apiFeedback';

import { useIsWide } from '@/components/common/listScreen/tokens';
import { t } from '@/utils/i18n';
type Filter = 'ALL' | 'LOCKED' | 'ACTIVE' | 'INACTIVE' | 'WITH_ID' | 'WITH_BUSINESS' | 'WITH_BIZ_ACCOUNT' | 'WITH_WALLET' | 'NO_WALLET' | 'PHONE_TODO' | 'EMAIL_TODO' | ConsentStatus;


export default function AdminUsersList({ mode = 'admin' }: { mode?: 'admin' | 'agent' }) {
    const isLarge = useIsWide();
    const isAgent = mode === 'agent';
    const api: UsersApi = isAgent ? agentUsersApi : adminUsersApi;
    const config = useMemo(
        () =>
            isAgent
                ? {
                    ...usersConfig,
                    title: t('My users'),
                    emptyMessage: t('Register the people you sign up. Then create their business under My entities.'),
                }
                : usersConfig,
        [isAgent],
    );

    const [users, setUsers] = useState<AdminUser[]>([]);
    const [refreshing, setRefreshing] = useState(false);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [lastSyncedTime, setLastSyncedTime] = useState<string | undefined>(undefined);

    const [query, setQuery] = useState('');
    const [filter, setFilter] = useState<Filter>('ALL');
    const [page, setPage] = useState(1);
    const [pageSize, setPageSize] = useState<PageSize>(25);

    const [formOpen, setFormOpen] = useState(false);
    const [editing, setEditing] = useState<AdminUser | null>(null);
    const [saving, setSaving] = useState(false);
    const [formError, setFormError] = useState<string | null>(null);
    // Agents: where the user is paid (needed before they can be a stocktaker).
    const [payoutFor, setPayoutFor] = useState<PayoutTarget | null>(null);


    const loadingRef = useRef(false);
    const load = useCallback(async () => {
        if (loadingRef.current) return;
        loadingRef.current = true;
        setRefreshing(true);
        try {
            const res: any = await api.getUsers();
            if (res.ok && String(res.data?.response_code) === '0') {
                setUsers(Array.isArray(res.data?.users) ? res.data.users : []);
                setLoadError(null);
                setLastSyncedTime(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
            } else {
                setLoadError(errorText(res, t("Could not load users.")));
            }
        } catch (e: any) {
            setLoadError(e?.message || 'Could not reach the server.');
        } finally {
            loadingRef.current = false;
            setRefreshing(false);
        }
    }, [api]);

    useFocusEffect(
        useCallback(() => {
            void load();
        }, [load]),
    );

    /** Put a server copy of one user into the list (and the open form). */
    const upsert = useCallback((u: AdminUser) => {
        setUsers((prev) => {
            const i = prev.findIndex((x) => x.id === u.id);
            if (i < 0) return [u, ...prev];
            const next = [...prev];
            next[i] = u;
            return next;
        });
        setEditing((cur) => (cur && cur.id === u.id ? u : cur));
    }, []);

    /* ---------------- Unlock (support) ---------------- */
    // Locked after too many wrong password-reset codes: support lifts the lock and a new password
    // goes to the person's registered phone and email (backend utils/password_reset.py).
    const [unlocking, setUnlocking] = useState<string | null>(null);
    const unlock = useCallback(
        async (u: AdminUser) => {
            if (!api.unlockUser) return;
            const question = t('Unlock {name} and send a new password to their registered phone and email? Every device they are signed in on will be signed out.', { name: u.name || u.phone || u.email || '' });
            const ok = Platform.OS === 'web'
                ? window.confirm(question)
                : await new Promise<boolean>((resolve) =>
                      Alert.alert(t('Unlock account'), question, [
                          { text: t('Cancel'), style: 'cancel', onPress: () => resolve(false) },
                          { text: t('Unlock'), onPress: () => resolve(true) },
                      ]),
                  );
            if (!ok) return;
            setUnlocking(u.id);
            try {
                const res: any = await api.unlockUser(u.id);
                const message = res.data?.response_message || res.data?.message;
                if (res.ok && String(res.data?.response_code) === '0') {
                    upsert(res.data.user);
                    setViewing((cur) => (cur && cur.id === u.id ? res.data.user : cur));
                    tell(t(message || 'Unlocked. A new password was sent.'));
                } else tell(errorText(res, t('Could not unlock the account.')));
            } catch (e: any) {
                tell(e?.message || t('Could not reach the server.'));
            } finally {
                setUnlocking(null);
            }
        },
        [api, upsert],
    );

    /* ---------------- Block / unblock ---------------- */
    // Only active users can sign in (backend utils/admin_users.py set_user_active).
    const [blocking, setBlocking] = useState<string | null>(null);
    const setActive = useCallback(
        async (u: AdminUser, active: boolean) => {
            if (!api.setActive) return;
            const name = u.name || u.phone || u.email || '';
            const question = active
                ? t('Unblock {name}? They can sign in again.', { name })
                : t('Block {name}? They can\'t sign in, and every device they are signed in on is signed out now.', { name });
            const ok = Platform.OS === 'web'
                ? window.confirm(question)
                : await new Promise<boolean>((resolve) =>
                      Alert.alert(active ? t('Unblock user') : t('Block user'), question, [
                          { text: t('Cancel'), style: 'cancel', onPress: () => resolve(false) },
                          { text: active ? t('Unblock') : t('Block'), style: active ? 'default' : 'destructive', onPress: () => resolve(true) },
                      ]),
                  );
            if (!ok) return;
            setBlocking(u.id);
            try {
                const res: any = await api.setActive(u.id, active);
                if (res.ok && String(res.data?.response_code) === '0') {
                    upsert(res.data.user);
                    setViewing((cur) => (cur && cur.id === u.id ? res.data.user : cur));
                    tell(active ? t('{name} can sign in again.', { name }) : t('{name} is blocked and signed out.', { name }));
                } else tell(errorText(res, active ? t('Could not unblock the user.') : t('Could not block the user.')));
            } catch (e: any) {
                tell(e?.message || t('Could not reach the server.'));
            } finally {
                setBlocking(null);
            }
        },
        [api, upsert],
    );

    /* ---------------- Filtering ---------------- */
    const filtered = useMemo(() => {
        const q = query.trim().toLowerCase();
        const hit = (v?: string | null) => (v || '').toLowerCase().includes(q);
        return users.filter((u) => {
            if (filter === 'LOCKED' && !isLocked(u)) return false;
            if (filter === 'ACTIVE' && !u.is_active) return false;
            if (filter === 'INACTIVE' && u.is_active) return false;
            if (filter === 'WITH_ID' && !u.identifier_number) return false;
            if (filter === 'WITH_BUSINESS' && !u.entities_held?.length) return false;
            if (filter === 'WITH_BIZ_ACCOUNT' && !u.business_accounts_open) return false;
            if (filter === 'WITH_WALLET' && !u.has_wallet) return false;
            if (filter === 'NO_WALLET' && u.has_wallet) return false;
            if (filter === 'PHONE_TODO' && !phoneUnconfirmed(u)) return false;
            if (filter === 'EMAIL_TODO' && !emailUnconfirmed(u)) return false;
            if (filter in CONSENT_META && u.consent_status !== filter) return false;
            if (!q) return true;
            return hit(u.name) || hit(u.email) || hit(u.phone) || hit(u.identifier_number) || hit(u.entity_title);
        });
    }, [users, query, filter]);

    const counts = useMemo(() => {
        const by = (s: ConsentStatus) => users.filter((u) => u.consent_status === s).length;
        return {
            active: users.filter((u) => u.is_active).length,
            locked: users.filter(isLocked).length,
            withId: users.filter((u) => !!u.identifier_number).length,
            withBusiness: users.filter((u) => !!u.entities_held?.length).length,
            withBizAccount: users.filter((u) => !!u.business_accounts_open).length,
            withWallet: users.filter((u) => !!u.has_wallet).length,
            phoneTodo: users.filter(phoneUnconfirmed).length,
            emailTodo: users.filter(emailUnconfirmed).length,
            confirmed: by('CONFIRMED'),
            pending: by('PENDING'),
            expired: by('EXPIRED'),
            none: by('NONE'),
        };
    }, [users]);

    /* ---------------- Pagination ---------------- */
    const totalItems = filtered.length;
    const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
    useEffect(() => setPage(1), [query, filter, pageSize]);
    useEffect(() => setPage((p) => Math.min(p, totalPages)), [totalPages]);
    const pageStart = (page - 1) * pageSize;
    const pageEnd = Math.min(pageStart + pageSize, totalItems);
    const paginated = useMemo(() => filtered.slice(pageStart, pageEnd), [filtered, pageStart, pageEnd]);

    /* ---------------- Form ---------------- */
    const openCreate = useCallback(() => {
        setEditing(null);
        setFormError(null);
        setFormOpen(true);
    }, []);
    // Tap: details (beside the list on wide screens); Edit from there or the row's pencil.
    const [viewing, setViewing] = useState<AdminUser | null>(null);
    const openEdit = useCallback((u: AdminUser) => {
        setEditing(u);
        setFormError(null);
        setFormOpen(true);
    }, []);
    // Agents: a user just registered goes straight on to their payout account.
    const justCreated = useRef<AdminUser | null>(null);
    const closeForm = useCallback(() => {
        if (saving) return;
        setFormOpen(false);
        setEditing(null);
        setFormError(null);
        const u = justCreated.current;
        justCreated.current = null;
        if (isAgent && u && !u.has_payout_account) setPayoutFor({ user: u.id, title: u.name });
    }, [saving, isAgent]);

    const submit = useCallback(
        async (details: AdminUserDetails, doc: PickedDocument | null): Promise<AdminUser | null> => {
            setSaving(true);
            setFormError(null);
            try {
                const res: any = editing ? await api.updateUser(editing.id, details, doc) : await api.createUser(details, doc);
                if (res.ok && String(res.data?.response_code) === '0') {
                    // The form stays open: next it confirms the phone, then shows where
                    // phone and email stand (AdminUserEditModal steps 3–4).
                    const saved: AdminUser = res.data.user;
                    if (!editing) justCreated.current = saved;
                    upsert(saved);
                    return saved;
                }
                setFormError(errorText(res, t("Could not save the user.")));
                return null;
            } catch (e: any) {
                setFormError(e?.message || 'Could not reach the server.');
                return null;
            } finally {
                setSaving(false);
            }
        },
        [api, editing, upsert],
    );

    return (
        <>
            <DetailsDock
                placeholder={t('Pick a user to see their details here.')}
                pane={
                    <ConfigDetailsSheet
                        config={config}
                        item={viewing}
                        onClose={() => setViewing(null)}
                        onEdit={(item) => { setViewing(null); openEdit(item); }}
                        actions={
                            !isAgent && viewing ? (
                                <>
                                    {api.unlockUser && isLocked(viewing) ? (
                                        <SheetButton
                                            label={unlocking === viewing.id ? t('Unlocking…') : t('Unlock & send new password')}
                                            icon="lock-open-outline"
                                            onPress={() => void unlock(viewing)}
                                            disabled={unlocking === viewing.id}
                                            grow={!isLarge}
                                        />
                                    ) : null}
                                    {api.setActive ? (
                                        <SheetButton
                                            label={viewing.is_active ? t('Block user') : t('Unblock user')}
                                            icon={viewing.is_active ? 'ban-outline' : 'checkmark-circle-outline'}
                                            variant="secondary"
                                            onPress={() => void setActive(viewing, !viewing.is_active)}
                                            disabled={blocking === viewing.id}
                                            grow={!isLarge}
                                        />
                                    ) : null}
                                </>
                            ) : isAgent && viewing ? (
                                <SheetButton
                                    label={viewing.has_payout_account ? t('Payout account') : t('Add payout account')}
                                    icon="wallet-outline"
                                    variant="secondary"
                                    onPress={() => setPayoutFor({ user: viewing.id, title: viewing.name })}
                                    grow={!isLarge}
                                />
                            ) : null
                        }
                    />
                }
            >
                <AdminListView<AdminUser, Filter>
                    variant={isLarge ? 'web' : 'mobile'}
                    config={config}
                    query={query}
                    setQuery={setQuery}
                    onRefresh={load}
                    refreshing={refreshing}
                    sourceLabel={loadError ? t('Not loaded') : t('Server')}
                    sourceTone={loadError ? 'none' : 'server'}
                    lastSyncedTime={lastSyncedTime}
                    error={loadError}
                    items={paginated}
                    allItems={filtered}
                    onOpenCreate={openCreate}
                    onPressItem={setViewing}
                    onEditItem={openEdit}
                    rowActions={(u) => [
                        ...(api.unlockUser && isLocked(u)
                            ? [{ icon: 'lock-open-outline' as const, label: t('Unlock & send new password'), onPress: () => void unlock(u), tone: 'primary' as const }]
                            : []),
                        ...(!isAgent && api.setActive
                            ? [{ icon: u.is_active ? ('ban-outline' as const) : ('checkmark-circle-outline' as const), label: u.is_active ? t('Block user') : t('Unblock user'), onPress: () => void setActive(u, !u.is_active), tone: (u.is_active ? 'danger' : 'primary') as any }]
                            : []),
                        { icon: 'create-outline', label: t('Edit user'), onPress: () => openEdit(u), tone: 'primary' },
                    ]}
                    stats={[
                        { label: t('Users'), value: users.length.toLocaleString() },
                        { label: t('Active'), value: counts.active.toLocaleString(), color: C.strong },
                        { label: t('Phone unconfirmed'), value: counts.phoneTodo.toLocaleString(), color: counts.phoneTodo ? C.quiet : undefined },
                        { label: t('Email unconfirmed'), value: counts.emailTodo.toLocaleString(), color: counts.emailTodo ? C.quiet : undefined },
                        { label: t('Awaiting code'), value: counts.pending.toLocaleString(), color: counts.pending ? C.quiet : undefined },
                    ]}
                    filters={{
                        options: [
                            { key: 'ALL', label: t('All'), icon: 'apps-outline', count: users.length },
                            ...(counts.locked ? [{ key: 'LOCKED' as Filter, label: t('Locked'), icon: 'lock-closed-outline' as const, count: counts.locked }] : []),
                            { key: 'ACTIVE', label: t('Active'), icon: 'ellipse', count: counts.active },
                            { key: 'INACTIVE', label: t('Blocked'), icon: 'ban-outline', count: users.length - counts.active },
                            { key: 'PHONE_TODO', label: t('Phone unconfirmed'), icon: 'phone-portrait-outline', count: counts.phoneTodo },
                            { key: 'EMAIL_TODO', label: t('Email unconfirmed'), icon: 'mail-outline', count: counts.emailTodo },
                            { key: 'CONFIRMED', label: t('Consent given'), icon: 'shield-checkmark-outline', count: counts.confirmed },
                            { key: 'PENDING', label: t('Awaiting code'), icon: 'chatbubble-ellipses-outline', count: counts.pending },
                            { key: 'EXPIRED', label: t('Code expired'), icon: 'time-outline', count: counts.expired },
                            { key: 'NONE', label: t('No consent'), icon: 'call-outline', count: counts.none },
                            { key: 'WITH_ID', label: t('Has ID / passport'), icon: 'id-card-outline', count: counts.withId },
                            { key: 'WITH_BUSINESS', label: t('Has a business'), icon: 'storefront-outline', count: counts.withBusiness },
                            { key: 'WITH_BIZ_ACCOUNT', label: t('Has a business account'), icon: 'business-outline', count: counts.withBizAccount },
                            { key: 'WITH_WALLET', label: t('Has a wallet'), icon: 'wallet-outline', count: counts.withWallet },
                            { key: 'NO_WALLET', label: t('No wallet'), icon: 'wallet-outline', count: users.length - counts.withWallet },
                        ],
                        value: filter,
                        onChange: setFilter,
                        allKey: 'ALL',
                    }}
                    page={page}
                    pageSize={pageSize}
                    totalItems={totalItems}
                    totalPages={totalPages}
                    pageStart={pageStart}
                    pageEnd={pageEnd}
                    onPrev={() => setPage((p) => Math.max(1, p - 1))}
                    onNext={() => setPage((p) => Math.min(totalPages, p + 1))}
                    onPageSizeChange={(size) => {
                        setPageSize(size);
                        setPage(1);
                    }}
                />
            </DetailsDock>
            <AdminUserEditModal
                visible={formOpen}
                onClose={closeForm}
                initialData={editing}
                submitting={saving}
                error={formError}
                onSubmit={submit}
                onUserChanged={upsert}
                api={api}
                hideEntity={isAgent}
            />
            {isAgent ? <AgentPayoutAccountSheet target={payoutFor} onClose={() => setPayoutFor(null)} onSaved={() => void load()} /> : null}
        </>
    );
}

/** Still inside a password-reset lock. */
const isLocked = (u: AdminUser) => !!u.locked_until && new Date(u.locked_until).getTime() > Date.now();

function tell(message: string) {
    if (Platform.OS === 'web') window.alert(message);
    else Alert.alert('', message);
}
