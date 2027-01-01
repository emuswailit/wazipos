// components/shopping/plans/ShoppingPlansList.tsx
//
// My Plans: shopping plans (wishlists) kept on this phone. Each plan is a basket
// at one real shop, priced with that shop's real prices, checked against a
// budget — e.g. "Back to school · Amani (Grade 4)", KES 15,000. When ready,
// open it in the shop and pay by mobile money: it becomes a customer order.
//
// Build flow mirrors a new shopping order: name the plan → choose a nearby
// shop (Adjacent Stores) → add products in the shop front, which saves into
// the plan as you go.

import { C } from '@/utils/looks';
import { useAlert } from '@/components/common/AlertProvider';
import { AdminAvatarTile, AdminDetailsSheet, AdminListView, DetailsDock, SheetButton, formatDate, useListTokens, webPointer, type AdminBadge, type AdminListConfig } from '@/components/common/listScreen';
import { useAuth } from '@/context/AuthContext';
import { usePaged } from '@/hooks/useCachedList';
import { PlanLineFlag } from '@/components/shoppers/RetailerCartPanel';
import { getReceiptPrice, useRetailerInventory } from '@/hooks/useRetailerInventory';
import { checkPlan, deletePlan, describeCheck, duplicatePlan, lineQty, linePrice, makeDraftId, newPlanId, nextCopyTitle, planTotal, planUnits, upsertPlan, useShoppingPlans, type ShoppingPlan } from '@/utils/shoppingPlans';
import { router } from 'expo-router';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { Pressable, Text, View } from 'react-native';

import { PlanFormSheet, type PlanDetails } from './PlanParts';

import { useListVariant } from '@/components/common/listScreen/tokens';
import { t } from '@/utils/i18n';
const kes = (n: number) => `KES ${Math.round(n).toLocaleString()}`;
const daysTo = (d?: string) => (d ? Math.ceil((new Date(`${d}T12:00:00`).getTime() - Date.now()) / 86400000) : null);
const overBy = (p: ShoppingPlan) => (p.budget ? planTotal(p) - p.budget : 0);

function badges(p: ShoppingPlan): AdminBadge[] {
    const out: AdminBadge[] = [];
    if (!p.retailer_id) out.push({ label: 'Choose a shop', tone: 'warning', icon: 'storefront-outline' });
    if (p.budget) {
        const o = overBy(p);
        out.push(o > 0 ? { label: t("{value} over budget", { value: kes(o) }), tone: 'danger', icon: 'alert-circle-outline' } : { label: t("{value} left", { value: kes(-o) }), tone: 'success', icon: 'wallet-outline' });
    }
    const d = daysTo(p.need_by);
    if (d != null) out.push(d < 0 ? { label: t("Date passed"), tone: 'neutral' } : { label: d === 0 ? t("Needed today") : t("Needed in {d}d", { d }), tone: d <= 7 ? 'warning' : 'info', icon: 'calendar-outline' });
    return out;
}

const config: AdminListConfig<ShoppingPlan> = {
    title: 'My Plans',
    noun: ['plan', 'plans'],
    icon: 'calendar-outline',
    searchPlaceholder: 'Plan, shop or person',
    addLabel: 'Add new plan',
    emptyTitle: 'Plan before you pay',
    emptyMessage: 'Make a list at a real shop with real prices — back to school, monthly groceries — set a budget, and pay by mobile money when you’re ready.',
    keyOf: (p) => p.id,
    titleOf: (p) => p.title,
    subtitleOf: (p) => [p.retailer_name || 'No shop yet', p.for_whom].filter(Boolean).join(' · '),
    avatarOf: () => ({ icon: 'calendar-outline', color: C.strong }),
    badgesOf: badges,
    metaOf: (p) => t("{length} item{value} · {value2} units · updated {value3}", { length: p.items.length, value: p.items.length === 1 ? '' : 's', value2: planUnits(p), value3: formatDate(p.updated) }),
    metaIcon: 'basket-outline',
    metricOf: (p) => ({ value: kes(planTotal(p)), label: p.budget ? `of ${kes(p.budget)}` : 'planned', color: overBy(p) > 0 ? C.danger : undefined }),
    primaryColumn: { label: 'Plan', flex: 1.6 },
    columns: [
        { key: 'shop', label: 'Shop', flex: 1.3, render: (p) => p.retailer_name || '—' },
        { key: 'for', label: 'For', flex: 1, render: (p) => p.for_whom || '—' },
        { key: 'need', label: 'Needed by', flex: 0.9, render: (p) => (p.need_by ? formatDate(p.need_by) : '—') },
        { key: 'items', label: 'Items', flex: 0.5, align: 'right', render: (p) => String(p.items.length) },
        { key: 'total', label: 'Total', flex: 0.9, align: 'right', render: (p) => kes(planTotal(p)) },
        { key: 'budget', label: 'Budget', flex: 0.9, align: 'right', render: (p) => (p.budget ? kes(p.budget) : '—') },
    ],
};

type Filter = 'ALL' | 'READY' | 'NO_SHOP' | 'OVER';

/** Opens the plan in its shop (plan mode), or Adjacent Stores to choose one. */
export function openPlan(p: ShoppingPlan) {
    if (!p.retailer_id) {
        router.push({ pathname: '/shopFront', params: { plan: p.id } } as any);
        return;
    }
    router.push({
        pathname: '/shopFront/[id]',
        params: {
            id: p.retailer_id,
            name: p.retailer_name ?? '',
            plan: p.id,
            ...(p.retailer_type ? { type: p.retailer_type } : {}),
            ...(p.retailer_location ? { location: p.retailer_location } : {}),
            ...(p.retailer_lat ? { lat: p.retailer_lat } : {}),
            ...(p.retailer_lng ? { lng: p.retailer_lng } : {}),
        },
    } as any);
}

export default function ShoppingPlansList() {
    const { user } = useAuth() as any;
    const userId = String(user?.id ?? '');
    const alert = useAlert();
    const listVariant = useListVariant();
    const { plans, reload } = useShoppingPlans(userId);

    const [query, setQuery] = useState('');
    const [filter, setFilter] = useState<Filter>('ALL');
    const [viewingId, setViewingId] = useState<string | null>(null);
    const [form, setForm] = useState<{ mode: 'create' | 'edit'; plan?: ShoppingPlan } | null>(null);
    const viewing = plans.find((p) => p.id === viewingId) ?? null;

    const filtered = useMemo(() => {
        const q = query.trim().toLowerCase();
        return plans
            .filter((p) => (filter === 'ALL' ? true : filter === 'READY' ? !!p.retailer_id && p.items.length > 0 : filter === 'NO_SHOP' ? !p.retailer_id : overBy(p) > 0))
            .filter((p) => !q || `${p.title} ${p.retailer_name ?? ''} ${p.for_whom ?? ''} ${p.note ?? ''}`.toLowerCase().includes(q))
            .sort((a, b) => String(b.updated).localeCompare(String(a.updated)));
    }, [plans, query, filter]);
    const paged = usePaged(filtered, `${query}|${filter}`);

    const total = plans.reduce((s, p) => s + planTotal(p), 0);
    const budgets = plans.reduce((s, p) => s + (p.budget ?? 0), 0);
    const over = plans.filter((p) => overBy(p) > 0).length;
    const ready = plans.filter((p) => !!p.retailer_id && p.items.length > 0).length;
    const noShop = plans.filter((p) => !p.retailer_id).length;

    const busy = useRef(false); // one save per tap (no double-created plans)
    const submit = async (d: PlanDetails) => {
        if (busy.current) return;
        busy.current = true;
        try {
            if (form?.mode === 'edit' && form.plan) {
                await upsertPlan(userId, form.plan.id, { ...d, budget: d.budget });
                setForm(null);
                return;
            }
            // Draft id userId:entityId:timestamp — re-issued with the shop's id
            // when a shop is chosen; the paid customer order uses the same one.
            const p = await upsertPlan(userId, newPlanId(), { ...d, items: [], draft_id: makeDraftId(userId, user?.entity_id || user?.entity) });
            setForm(null);
            openPlan(p); // → choose a shop, then add products
        } finally {
            busy.current = false;
        }
    };

    const remove = (p: ShoppingPlan) =>
        alert(t('Delete plan'), t('Delete “{title}” and its {count} item{value} from this phone?', { title: p.title, count: p.items.length, value: p.items.length === 1 ? '' : 's' }), [
            { text: t('Keep'), style: 'cancel' },
            {
                text: t('Delete'),
                style: 'destructive',
                onPress: async () => {
                    await deletePlan(userId, p.id);
                    setViewingId(null);
                },
            },
        ], 'danger');

    // Duplicating asks first (it used to copy on a single tap, so repeated
    // taps stacked "(copy) (copy)" plans).
    const copy = (p: ShoppingPlan) => {
        const name = nextCopyTitle(p.title, plans.map((x) => x.title));
        alert(t('Duplicate plan'), t('Make a copy of “{title}” named “{name}”? Handy for a second child with the same list.', { title: p.title, name }), [
            { text: t('Cancel'), style: 'cancel' },
            {
                text: t('Duplicate'),
                onPress: async () => {
                    const c = await duplicatePlan(userId, p.id, name);
                    if (c) setViewingId(c.id);
                },
            },
        ]);
    };

    const details = viewing ? <PlanDetailsSheet key={viewing.id} plan={viewing} userId={userId} onClose={() => setViewingId(null)} onEdit={() => setForm({ mode: 'edit', plan: viewing })} onCopy={() => copy(viewing)} onDelete={() => remove(viewing)} /> : null;

    return (
        <>
            <DetailsDock placeholder={t('Pick a plan to see its items and budget.')} pane={details ?? <AdminDetailsSheet visible={false} onClose={() => undefined} heading="" icon="calendar-outline" title="" sections={[]} />}>
                <AdminListView<ShoppingPlan, Filter>
                    variant={listVariant}
                    config={config}
                    query={query}
                    setQuery={setQuery}
                    onRefresh={reload}
                    refreshing={false}
                    sourceLabel={t('Saved on this phone')}
                    sourceTone="cache"
                    {...paged}
                    onOpenCreate={() => setForm({ mode: 'create' })}
                    onPressItem={(p) => setViewingId(p.id)}
                    onEditItem={(p) => setForm({ mode: 'edit', plan: p })}
                    rowActions={(p) => [
                        { icon: 'storefront-outline', label: p.retailer_id ? t('Open in shop') : t('Choose shop'), onPress: () => openPlan(p), tone: 'primary' },
                        { icon: 'copy-outline', label: t('Duplicate'), onPress: () => copy(p) },
                        { icon: 'trash-outline', label: t('Delete'), onPress: () => remove(p), tone: 'danger' },
                    ]}
                    stats={[
                        { label: t('Planned'), value: kes(total) },
                        { label: t('Budgets'), value: budgets ? kes(budgets) : '—' },
                        { label: t('Over budget'), value: String(over), color: over ? C.danger : undefined },
                        { label: t('Ready to pay'), value: String(ready), color: C.strong },
                    ]}
                    filters={{
                        options: [
                            { key: 'ALL', label: t('All'), icon: 'apps-outline', count: plans.length },
                            { key: 'READY', label: t('Ready to pay'), icon: 'card-outline', count: ready },
                            { key: 'OVER', label: t('Over budget'), icon: 'alert-circle-outline', count: over },
                            { key: 'NO_SHOP', label: t('No shop yet'), icon: 'storefront-outline', count: noShop },
                        ],
                        value: filter,
                        onChange: setFilter,
                        allKey: 'ALL',
                    }}
                />
            </DetailsDock>

            <PlanFormSheet visible={!!form} mode={form?.mode ?? 'create'} initial={form?.plan} onClose={() => setForm(null)} onSubmit={submit} />
        </>
    );
}

function PlanDetailsSheet({ plan, userId, onClose, onEdit, onCopy, onDelete }: { plan: ShoppingPlan; userId: string; onClose: () => void; onEdit: () => void; onCopy: () => void; onDelete: () => void }) {
    const total = planTotal(plan);
    const o = overBy(plan);

    // Coming back to a plan: check it against the shop's live stock, save the
    // new prices on the phone, and say what changed.
    const { products, status } = useRetailerInventory(plan.retailer_id || null);
    const checkedRef = useRef<string | null>(null);
    const [checkNote, setCheckNote] = useState<string | null>(null);
    useEffect(() => {
        if (!plan.retailer_id || status !== 'loaded' || checkedRef.current === plan.id) return;
        checkedRef.current = plan.id;
        const { items, checks, summary } = checkPlan(plan, products, getReceiptPrice);
        void upsertPlan(userId, plan.id, { items, checks, prices_checked_at: new Date().toISOString() });
        setCheckNote(describeCheck(summary) ?? t("Checked just now: prices and stock are unchanged."));
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [plan.id, status, products]);
    const checking = !!plan.retailer_id && status === 'loading';
    return (
        <AdminDetailsSheet
            visible
            onClose={onClose}
            heading={t('Shopping plan')}
            icon="calendar-outline"
            title={plan.title}
            subtitle={[plan.retailer_name || 'No shop yet', plan.for_whom, plan.need_by ? `needed by ${formatDate(plan.need_by)}` : null].filter(Boolean).join(' · ')}
            avatar={{ icon: 'calendar-outline', color: C.strong }}
            badges={badges(plan)}
            stats={[
                { label: t('Total'), value: kes(total), color: o > 0 ? C.danger : undefined },
                { label: t('Budget'), value: plan.budget ? kes(plan.budget) : '—' },
                { label: o > 0 ? t('Over') : t('Left'), value: plan.budget ? kes(Math.abs(o)) : '—', color: plan.budget ? (o > 0 ? C.danger : C.strong) : undefined },
            ]}
            sections={[
                ...(checking || checkNote
                    ? [{ title: t('Today at the shop'), icon: 'pulse-outline' as const, children: <CheckNote text={checking ? t('Checking prices and stock at the shop…') : checkNote!} /> }]
                    : []),
                { title: t('Items ({count})', { count: plan.items.length }), icon: 'basket-outline', children: <PlanLines plan={plan} /> },
                { title: t('Manage plan'), icon: 'settings-outline', children: <ManageRow onEdit={onEdit} onCopy={onCopy} onDelete={onDelete} /> },
                {
                    title: t('About'),
                    icon: 'information-circle-outline',
                    fields: [
                        { label: t('Shop'), value: [plan.retailer_name, plan.retailer_location].filter(Boolean).join(' · ') },
                        { label: t('Note'), value: plan.note ?? '' },
                        { label: t('Prices'), value: plan.prices_checked_at ? t("Checked with the shop {value}", { value: formatDate(plan.prices_checked_at) }) : t("As saved {value}", { value: formatDate(plan.updated) }) },
                        { label: t('Kept'), value: 'On this phone only' },
                    ],
                },
            ]}
            // Footer: one clear main action. Edit / Copy / Delete live in the
            // "Manage plan" section, labelled, so nothing gets squeezed.
            actions={<SheetButton label={plan.retailer_id ? (plan.items.length ? t('Shop & pay') : t('Add products')) : t('Choose a shop')} icon="storefront-outline" onPress={() => {
                // Close the sheet first: on phones it is a modal and would stay over the shop.
                onClose();
                setTimeout(() => openPlan(plan), 60);
            }} grow />}
        />
    );
}

/** Labelled secondary actions; wraps to two lines on narrow screens. */
function ManageRow({ onEdit, onCopy, onDelete }: { onEdit: () => void; onCopy: () => void; onDelete: () => void }) {
    const { theme, border } = useListTokens();
    const items = [
        { label: t('Edit details'), hint: t('Name, budget, date'), icon: 'create-outline' as const, color: theme.text, onPress: onEdit },
        { label: t('Duplicate'), hint: t('e.g. for another child'), icon: 'copy-outline' as const, color: theme.text, onPress: onCopy },
        { label: t('Delete plan'), hint: t('From this phone'), icon: 'trash-outline' as const, color: C.danger, onPress: onDelete },
    ];
    return (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {items.map((a) => (
                <Pressable
                    key={a.label}
                    onPress={a.onPress}
                    accessibilityRole="button"
                    accessibilityLabel={a.label}
                    style={{ flexGrow: 1, flexBasis: 140, flexDirection: 'row', alignItems: 'center', gap: 8, padding: 10, borderRadius: 12, borderWidth: 1, borderColor: border, ...webPointer }}
                >
                    <Ionicons name={a.icon} size={18} color={a.color} />
                    <View style={{ flex: 1, minWidth: 0 }}>
                        <Text numberOfLines={1} style={{ color: a.color, fontFamily: theme.font.bold, fontSize: 14 }}>
                            {a.label}
                        </Text>
                        <Text numberOfLines={1} style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12.5 }}>
                            {a.hint}
                        </Text>
                    </View>
                </Pressable>
            ))}
        </View>
    );
}

function CheckNote({ text }: { text: string }) {
    const { theme } = useListTokens();
    return <Text style={{ color: theme.text, fontFamily: theme.font.medium, fontSize: 14, lineHeight: 19 }}>{text}</Text>;
}

/** The line's product photo (thumbnail first), as the cart shows it. */
const lineImage = (it: ShoppingPlan['items'][number]): string | undefined => {
    const pics: any[] = [...((it as any).images ?? []), ...((it.receipt_details as any)?.images ?? [])];
    const p = pics.find((x) => x?.thumbnail || x?.image);
    return p?.thumbnail || p?.image || undefined;
};

function PlanLines({ plan }: { plan: ShoppingPlan }) {
    const { theme, divider } = useListTokens();
    if (!plan.items.length) return <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5 }}>{t('Nothing yet. Open the plan in its shop and add products.')}</Text>;
    return (
        <View style={{ gap: 8 }}>
            {plan.items.map((it, i) => (
                <View key={`${it.retailer_receipt}-${i}`} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingTop: i ? 8 : 0, borderTopWidth: i ? 1 : 0, borderTopColor: divider }}>
                    <AdminAvatarTile avatar={{ uri: lineImage(it), icon: 'cube-outline' }} title={it.title || it.receipt_details?.product_title || t('Product')} size={40} />
                    <View style={{ flex: 1, minWidth: 0 }}>
                        <Text numberOfLines={1} style={{ color: theme.text, fontFamily: theme.font.medium, fontSize: 14 }}>
                            {it.title || it.receipt_details?.product_title || t('Product')}
                        </Text>
                        <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>
                            {lineQty(it)} × {kes(linePrice(it))}
                        </Text>
                        <PlanLineFlag check={plan.checks?.[String(it.retailer_receipt)]} quantity={lineQty(it)} />
                    </View>
                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{kes(lineQty(it) * linePrice(it))}</Text>
                </View>
            ))}
        </View>
    );
}
