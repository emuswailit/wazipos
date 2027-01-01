// components/agents/AgentEntitiesList.tsx
//
// Agent -> My entities: the businesses this agent registered (authentication/
// agents/me AgentGetEntities). Create one for a user the agent registered (the
// owner is picked from "My users") with the deal agreed with them: the monthly
// subscription (the agent earns their commission on it), welcome tokens (free,
// valid a month) or paying right away (a mobile money prompt to the owner's phone on save), and
// optional stock-take help by the agent's onboarders. Retailers, wholesalers,
// restaurants and hotels only (AGENT_ENTITY_TYPES). Same list, details and form as Admin -> Entities.

import { C } from '@/utils/looks';
import { agentMeApi, agentUsersApi, type EntityOnboarding, type Onboarder } from '@/api/agentsApi';
import { AdminListView, DetailsDock, formatDate, SheetButton, textOr } from '@/components/admin/kit';
import { percent } from '@/components/admin/agents/agentsConfig';
import AdminEntityDetailsModal from '@/components/admin/entities/AdminEntityDetailsModal';
import AdminEntityEditModal, { AGENT_ENTITY_TYPES, toEntityDetails } from '@/components/admin/entities/AdminEntityEditModal';
import { entitiesConfig } from '@/components/admin/entities/entitiesConfig';
import { agentOwnerIdentityApi } from '@/api/agentsApi';
import { formatKES } from '@/components/admin/subscriptionPayments/subscriptionPaymentsConfig';
import { useAlert } from '@/components/common/AlertProvider';
import type { PageSize } from '@/components/common/PaginationBar';
import { useAuth } from '@/context/AuthContext';
import { normalizeEntity } from '@/context/EntitiesSyncContext';
import type { EntityItem } from '@/databases/types';
import { useFocusEffect } from 'expo-router';
import { readCheckin } from '@/components/network/checkin';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useWindowDimensions } from 'react-native';

import AgentPayoutAccountSheet, { type PayoutTarget } from './AgentPayoutAccountSheet';
import OnboardingTermsSection, { termsInitialValues, termsSchema, toTerms } from './OnboardingTermsSection';
import { errorText } from '@/utils/apiFeedback';


import { useIsWide } from '@/components/common/listScreen/tokens';
import { t } from '@/utils/i18n';
const START_LABEL: Record<string, string> = { WELCOME: 'Welcome tokens', TRIAL: 'Welcome tokens', PAY_NOW: 'Paid right away' };
const STATUS_LABEL = { NOT_NEEDED: 'Not needed', PLANNED: 'Planned', IN_PROGRESS: 'In progress', DONE: 'Done' } as const;

const ok = (res: any) => res?.ok && String(res.data?.response_code) === '0';

export default function AgentEntitiesList() {
    const { theme, isDarkMode } = useAuth();
    const isLarge = useIsWide();
    const alert = useAlert();

    const [entities, setEntities] = useState<EntityItem[]>([]);
    const [onboardings, setOnboardings] = useState<Record<string, EntityOnboarding | null>>({});
    const [owners, setOwners] = useState<{ id: string; title: string }[]>([]);
    const [onboarders, setOnboarders] = useState<{ id: string; title: string }[]>([]);
    const [rate, setRate] = useState('0');
    const [refreshing, setRefreshing] = useState(false);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [lastSyncedTime, setLastSyncedTime] = useState<string | undefined>(undefined);
    const [query, setQuery] = useState('');
    const [page, setPage] = useState(1);
    const [pageSize, setPageSize] = useState<PageSize>(25);

    const [viewing, setViewing] = useState<EntityItem | null>(null);
    const [formOpen, setFormOpen] = useState(false);
    const [editing, setEditing] = useState<EntityItem | null>(null);
    const [saving, setSaving] = useState(false);
    const [prompting, setPrompting] = useState(false);
    const [payoutFor, setPayoutFor] = useState<PayoutTarget | null>(null);

    const config = useMemo(
        () => ({
            ...entitiesConfig,
            title: t('My entities'),
            emptyTitle: t('No entities yet'),
            emptyMessage: t('Register the owner under My users, then add their business here.'),
            columns: [
                ...entitiesConfig.columns.filter((c) => c.key !== 'created'),
                {
                    key: 'fee',
                    label: t('Monthly fee'),
                    flex: 1.1,
                    align: 'right' as const,
                    render: (e: EntityItem) => {
                        const o = onboardings[String(e.remote_id)];
                        return o ? formatKES(o.monthly_subscription) : '—';
                    },
                },
                {
                    key: 'start',
                    label: t('Start'),
                    flex: 1.1,
                    render: (e: EntityItem) => {
                        const o = onboardings[String(e.remote_id)];
                        return o ? (o.subscription_start === 'PAY_NOW' ? 'Pay now' : 'Welcome tokens') : '—';
                    },
                },
            ],
        }),
        [onboardings],
    );

    const load = useCallback(async () => {
        setRefreshing(true);
        try {
            const [entRes, usersRes, obRes, meRes]: any[] = await Promise.all([
                agentMeApi.getEntities(),
                agentUsersApi.getUsers(),
                agentMeApi.getOnboarders(),
                agentMeApi.getProfile(),
            ]);
            if (ok(entRes)) {
                const rows: any[] = Array.isArray(entRes.data?.entities) ? entRes.data.entities : [];
                setEntities(rows.map(normalizeEntity));
                setOnboardings(Object.fromEntries(rows.map((r) => [String(r.id), r.onboarding ?? null])));
                setLoadError(null);
                setLastSyncedTime(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
            } else {
                setLoadError(errorText(entRes, t("Could not load your entities.")));
            }
            if (ok(usersRes) && Array.isArray(usersRes.data?.users)) {
                setOwners(
                    usersRes.data.users
                        .filter((u: any) => u.is_active)
                        .map((u: any) => ({ id: String(u.id), title: [u.name, u.phone].filter(Boolean).join(' · ') || u.email })),
                );
            }
            if (ok(obRes) && Array.isArray(obRes.data?.onboarders)) {
                setOnboarders(
                    (obRes.data.onboarders as Onboarder[])
                        .filter((o) => o.is_active)
                        .map((o) => ({ id: o.id, title: [o.user.name, o.user.phone].filter(Boolean).join(' · ') })),
                );
            }
            if (ok(meRes)) setRate(String(meRes.data?.agent?.commission_percentage ?? '0'));
        } catch (e: any) {
            setLoadError(e?.message || 'Could not reach the server.');
        } finally {
            setRefreshing(false);
        }
    }, []);

    useFocusEffect(
        useCallback(() => {
            void load();
        }, [load]),
    );

    const filtered = useMemo(() => {
        const q = query.trim().toLowerCase();
        if (!q) return entities;
        return entities.filter((e) =>
            [e.title, e.entity_type, e.town, e.phone, e.owner_details].some((v) => String(v || '').toLowerCase().includes(q)),
        );
    }, [entities, query]);

    const totalItems = filtered.length;
    const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
    useEffect(() => setPage(1), [query, pageSize]);
    useEffect(() => setPage((p) => Math.min(p, totalPages)), [totalPages]);
    const pageStart = (page - 1) * pageSize;
    const pageEnd = Math.min(pageStart + pageSize, totalItems);
    const paginated = useMemo(() => filtered.slice(pageStart, pageEnd), [filtered, pageStart, pageEnd]);

    const editingOnboarding = editing ? onboardings[String(editing.remote_id)] ?? null : null;
    const creating = !editing;

    const openCreate = () => {
        if (!owners.length) {
            alert(t('Register the owner first'), t('Add the business owner under My users, then create their entity here.'));
            return;
        }
        setEditing(null);
        setFormOpen(true);
    };
    const openEdit = (e: EntityItem) => {
        setEditing(e);
        setFormOpen(true);
    };

    const paymentNote = (p: any) =>
        p?.sent
            ? t('A mobile money prompt for the first month was sent to the owner\'s phone.')
            : t('The payment prompt was not sent{value}. Send it again from the business details.', { value: p?.errors?.length ? `: ${p.errors.join(' ')}` : p?.message ? `: ${p.message}` : '' });

    const submit = async (values: any, { resetForm }: any) => {
        setSaving(true);
        try {
            const details = toEntityDetails(values, editing?.remote_id);
            const terms = toTerms(values, creating);
            if (creating) {
                // Where the agent is now: checked against the business's pin (no check-in = flagged).
                const checkin = await readCheckin();
                const res: any = await agentMeApi.createEntity(details, terms, checkin);
                if (!ok(res)) {
                    alert(t('Not saved'), errorText(res, t("Could not save the entity.")), undefined, 'danger');
                    return;
                }
                const payment = res.data?.entity?.payment;
                // Set-up continues with where the business is paid.
                if (res.data?.entity?.id) setPayoutFor({ entity: String(res.data.entity.id), title: String(res.data.entity.title || values.title || 'the business') });
                alert(
                    t('Entity created'),
                    terms.subscription_start === 'WELCOME'
                        ? t('It starts with free welcome tokens (valid a month). Its owner opens it the next time they sign in.')
                        : paymentNote(payment),
                    undefined,
                    terms.subscription_start === 'WELCOME' || payment?.sent ? 'success' : 'danger',
                );
            } else {
                const res: any = await agentMeApi.updateEntity(details);
                if (!ok(res)) {
                    alert(t('Not saved'), errorText(res, t("Could not save the entity.")), undefined, 'danger');
                    return;
                }
                const obRes: any = await agentMeApi.updateOnboarding(String(editing!.remote_id), terms);
                if (!ok(obRes)) {
                    alert(t('Details saved, terms not saved'), errorText(obRes, t("Could not save the onboarding terms.")), undefined, 'danger');
                    void load();
                    return;
                }
                alert(t('Saved'), t('Entity and onboarding terms updated.'), undefined, 'success');
            }
            resetForm();
            setFormOpen(false);
            setEditing(null);
            void load();
        } catch (e: any) {
            alert(t('Error'), e?.message || t('Could not reach the server.'), undefined, 'danger');
        } finally {
            setSaving(false);
        }
    };

    const sendPrompt = async (e: EntityItem) => {
        setPrompting(true);
        try {
            const res: any = await agentMeApi.requestPayment(String(e.remote_id));
            if (ok(res)) {
                alert(t('Prompt sent'), t('A mobile money prompt for {amount} was sent to the owner\'s phone.', { amount: formatKES(res.data?.payment?.amount) }), undefined, 'success');
            } else {
                alert(t('Prompt not sent'), errorText(res, t("Could not send the payment prompt.")), undefined, 'danger');
            }
        } finally {
            setPrompting(false);
        }
    };

    const viewingOnboarding = viewing ? onboardings[String(viewing.remote_id)] ?? null : null;
    const onboardingSections = viewingOnboarding
        ? [
            {
                title: t('Subscription'),
                icon: 'card-outline' as const,
                fields: [
                    { label: t('Monthly fee'), value: formatKES(viewingOnboarding.monthly_subscription) },
                    { label: t('Your commission ({percent})', { percent: percent(rate) }), value: formatKES((Number(viewingOnboarding.monthly_subscription) * Number(rate)) / 100) },
                    { label: t('Start'), value: START_LABEL[viewingOnboarding.subscription_start] },
                    { label: t('Has paid'), value: viewingOnboarding.has_paid ? 'Yes' : 'Not yet' },
                ],
            },
            {
                title: t('Stock-take help'),
                icon: 'clipboard-outline' as const,
                fields: viewingOnboarding.stock_take_help
                    ? [
                        { label: t('People'), value: String(viewingOnboarding.stock_take_persons) },
                        { label: t('Pay per person per day'), value: formatKES(viewingOnboarding.stock_take_daily_rate) },
                        { label: t('Days'), value: String(viewingOnboarding.stock_take_days) },
                        { label: t('Agreed cost'), value: formatKES(viewingOnboarding.stock_take_total) },
                        { label: t('Progress'), value: STATUS_LABEL[viewingOnboarding.stock_take_status] },
                        {
                            label: t('Field assistant access'),
                            value: viewingOnboarding.onboarder_access_from
                                ? `${formatDate(viewingOnboarding.onboarder_access_from)} – ${formatDate(viewingOnboarding.onboarder_access_to)} · ${viewingOnboarding.onboarder_access_open ? 'open today' : 'closed'}`
                                : 'No dates set',
                        },
                        { label: t('Onboarders'), value: textOr(viewingOnboarding.onboarder_names.join(', '), t("None picked yet")), full: true },
                    ]
                    : [{ label: t('Help'), value: 'Not offered', full: true }],
            },
        ]
        : [];

    return (
        <>
            <DetailsDock
                placeholder={t('Pick a business to see its details here.')}
                pane={
                    <AdminEntityDetailsModal
                        visible={!!viewing}
                        onClose={() => setViewing(null)}
                        onEdit={() => {
                            const e = viewing;
                            setViewing(null);
                            if (e) openEdit(e);
                        }}
                        item={viewing}
                        formatDateHandler={(s?: string | null) => formatDate(s)}
                        extraSections={onboardingSections}
                        actions={
                            viewing ? (
                                <>
                                    <SheetButton
                                        label={t('Payout account')}
                                        icon="wallet-outline"
                                        variant="secondary"
                                        onPress={() => setPayoutFor({ entity: String(viewing.remote_id), title: viewing.title })}
                                        grow={!isLarge}
                                    />
                                    {!String(viewing.is_subscribed).match(/^true$/i) ? (
                                        <SheetButton
                                            label={t('Send payment prompt')}
                                            icon="phone-portrait-outline"
                                            variant="secondary"
                                            loading={prompting}
                                            loadingLabel={t('Sending…')}
                                            onPress={() => void sendPrompt(viewing)}
                                            grow={!isLarge}
                                        />
                                    ) : null}
                                </>
                            ) : null
                        }
                    />
                }
            >
                <AdminListView<EntityItem, string>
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
                    stats={[
                        { label: t('Entities'), value: entities.length.toLocaleString() },
                        { label: t('Subscribed'), value: entities.filter((e) => String(e.is_subscribed).toLowerCase() === 'true').length.toLocaleString(), color: C.strong },
                        { label: t('Your users'), value: owners.length.toLocaleString() },
                        { label: t('Your rate'), value: percent(rate) },
                    ]}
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
            <AdminEntityEditModal
                visible={formOpen}
                onClose={() => {
                    if (saving) return;
                    setFormOpen(false);
                    setEditing(null);
                }}
                isDarkMode={isDarkMode}
                theme={theme}
                isSubmittingRemote={saving}
                onSubmitTrigger={submit}
                initialData={editing}
                ownerOptions={owners}
                identityApi={agentOwnerIdentityApi}
                allowedTypes={AGENT_ENTITY_TYPES}
                extraInitialValues={termsInitialValues(editingOnboarding)}
                extraSchema={termsSchema(creating)}
                renderExtra={(f) => (
                    <OnboardingTermsSection
                        f={f}
                        creating={creating}
                        commissionPercentage={rate}
                        onboarderOptions={onboarders}
                        feeLocked={!!editingOnboarding?.has_paid}
                    />
                )}
            />
            <AgentPayoutAccountSheet target={payoutFor} onClose={() => setPayoutFor(null)} />
        </>
    );
}
