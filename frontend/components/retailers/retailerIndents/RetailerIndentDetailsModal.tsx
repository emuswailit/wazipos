// components/retailers/retailerIndents/RetailerIndentDetailsModal.tsx
//
// Indent details on the shared details sheet: parameters, budget, line items,
// and the two actions — Edit indent and Submit orders.
//
// Drafts (ids `<user>:<entity>:<ts>`, not yet on the server) cannot be edited:
// the draft id cannot be sent to the API. Submitting a draft routes through the
// offline queue, which creates the indent on the server, flushes pending items
// and closes it. `closeIndent` reports failure without distinguishing "queued
// for retry" from "rejected", so the raw message is shown either way.

import { C } from '@/utils/looks';
import { AdminAvatarTile, AdminBadgePill, AdminDetailsSheet, SheetButton, formatDate, textOr, useListTokens, useSheetIsWide, webPointer } from '@/components/common/listScreen';
import { useRetailerIndentsSync } from '@/context/RetailerIndentsSyncContext';
import type { RetailerIndent, RetailerIndentItem } from '@/databases/types';
import { resolveImageUrl } from '@/lib/images';
import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useMemo, useState } from 'react';
import { Text, View } from 'react-native';
import { Pressable } from '@/components/common/StablePressable';

import {
    budgetPct,
    campaignTitleOf,
    formatKES,
    groupItemsByWholesaler,
    hasBudgetSet,
    indentBadges,
    indentTitle,
    isDraftIndent,
    itemLineTotal,
    itemUnitCost,
    pendingItems,
    toBool,
    type WholesalerGroup,
} from './indentsConfig';
import { t as tx } from '@/utils/i18n';

interface Props {
    visible: boolean;
    indent: RetailerIndent | null;
    onClose: () => void;
    onOpenEditItem?: (itemId: string) => void;
    onUpdateIndent?: () => void;
}

interface Banner {
    kind: 'error' | 'success';
    title: string;
    detail?: string;
}

/** How long the success banner stays up before the sheet closes. */
const SUCCESS_BANNER_MS = 1200;

export function RetailerIndentDetailsModal({ visible, indent, onClose, onOpenEditItem, onUpdateIndent }: Props) {
    const wide = useSheetIsWide();
    const { closeIndent, pendingIndentOpCount } = useRetailerIndentsSync();

    const [closing, setClosing] = useState(false);
    const [confirmSubmit, setConfirmSubmit] = useState(false);
    const [banner, setBanner] = useState<Banner | null>(null);

    const items = useMemo(() => indent?.retailer_indent_items ?? [], [indent]);
    const groups = useMemo(() => groupItemsByWholesaler(items), [items]);

    useEffect(() => {
        if (!visible) return;
        setClosing(false);
        setConfirmSubmit(false);
        setBanner(null);
    }, [visible, indent?.remote_id]);

    if (!indent) {
        return <AdminDetailsSheet visible={false} onClose={onClose} heading="" icon="document-text-outline" title="" sections={[]} />;
    }

    const isOpen = toBool(indent.is_open);
    const isDraft = isDraftIndent(indent);
    const busy = closing;
    const canEdit = isOpen && !isDraft && !busy;
    const pct = budgetPct(indent);
    const campaign = campaignTitleOf(indent);

    const waiting = pendingItems(indent).length;

    const performSubmit = async () => {
        setConfirmSubmit(false);
        setBanner(null);
        // Items still only on this device would be left out of the orders.
        if (waiting > 0) {
            setBanner({
                kind: 'error',
                title: tx('{waiting} item{value} still uploading.', { waiting, value: waiting === 1 ? tx(' is') : tx('s are') }),
                detail: tx("Submit once everything has uploaded, so every item is included in the orders."),
            });
            return;
        }
        setClosing(true);
        try {
            const result = await closeIndent({ indentId: indent.remote_id });
            const errorsText = result.errors && result.errors.length > 0 ? result.errors.join('\n') : undefined;
            if (!result.ok) {
                setBanner({ kind: 'error', title: result.message ?? tx('Indent was not closed.'), detail: errorsText });
                return;
            }
            setBanner({ kind: 'success', title: result.message ?? tx('Indent submitted as orders.'), detail: errorsText });
            setTimeout(onClose, SUCCESS_BANNER_MS);
        } catch (e: any) {
            setBanner({
                kind: 'error',
                title: e?.response?.data?.response_message ?? e?.response?.data?.message ?? e?.message ?? tx('Could not submit the indent.'),
                detail: Array.isArray(e?.response?.data?.errors) ? e.response.data.errors.join('\n') : undefined,
            });
        } finally {
            setClosing(false);
        }
    };

    const notices = (
        <>
            {banner ? <Notice tone={banner.kind === 'error' ? 'danger' : 'success'} title={banner.title} detail={banner.detail} /> : null}
            {isDraft ? (
                <Notice
                    tone="warning"
                    title={tx('Draft: not on the server yet')}
                    detail={
                        pendingIndentOpCount > 0
                            ? tx('{pendingIndentOpCount} change{value} will upload when you submit. Editing is available once it\'s on the server.', { pendingIndentOpCount, value: pendingIndentOpCount === 1 ? '' : 's' })
                            : tx('Editing is available once it\'s on the server.')
                    }
                />
            ) : null}
            {confirmSubmit ? (
                <ConfirmSubmit
                    isDraft={isDraft}
                    itemCount={items.length}
                    onCancel={() => setConfirmSubmit(false)}
                    onConfirm={performSubmit}
                />
            ) : null}
        </>
    );

    return (
        <AdminDetailsSheet
            visible={visible}
            onClose={busy ? () => { } : onClose}
            heading={tx('Indent')}
            icon="document-text-outline"
            title={indentTitle(indent)}
            subtitle={[textOr(indent.entity_title, ''), campaign].filter(Boolean).join(' · ') || null}
            avatar={{ icon: 'document-text-outline', color: isOpen ? C.strong : C.quiet }}
            badges={indentBadges(indent)}
            stats={[
                { label: tx('Total cost'), value: formatKES(indent.total_cost) },
                { label: tx('Profit'), value: formatKES(indent.total_profit), color: Number(indent.total_profit) > 0 ? C.strong : undefined },
                { label: tx('Items'), value: items.length.toLocaleString() },
            ]}
            // What matters first: status, budget, then what will be ordered from
            // whom (each wholesaler group becomes one order). Settings last.
            sections={[
                ...(banner || isDraft || confirmSubmit ? [{ title: tx('Status'), icon: 'information-circle-outline' as const, children: notices }] : []),
                ...(hasBudgetSet(indent)
                    ? [{ title: tx('Budget'), icon: 'wallet-outline' as const, children: <BudgetBlock indent={indent} pct={pct} /> }]
                    : []),
                {
                    title: tx('Items ({count}) · {count2} wholesaler{value}', { count: items.length, count2: groups.length, value: groups.length === 1 ? '' : 's' }),
                    icon: 'cube-outline',
                    children: (
                        <GroupedItems
                            groups={groups}
                            isOpen={isOpen}
                            onEdit={canEdit && onOpenEditItem ? (item) => onOpenEditItem(item.remote_id ?? item.draft_id ?? String(item.id ?? '')) : undefined}
                        />
                    ),
                },
                {
                    title: tx('Parameters'),
                    icon: 'options-outline',
                    fields: [
                        { label: tx('Lead time'), value: `${indent.lead_time ?? 0} days` },
                        { label: tx('Order days'), value: `${indent.order_days ?? 0} days` },
                        { label: tx('Average lead'), value: `${indent.average_lead_time_days ?? '0'} days` },
                        { label: tx('Pricing'), value: `${indent.pricing_percentage ?? '0'}%` },
                        { label: tx('Budget'), value: hasBudgetSet(indent) ? formatKES(indent.budget_amount) : 'None' },
                        { label: tx('Created'), value: formatDate(indent.created) },
                        { label: tx('Campaign'), value: campaign },
                    ],
                },
            ]}
            onEdit={canEdit && onUpdateIndent ? onUpdateIndent : undefined}
            editLabel={tx('Edit indent')}
            actions={
                isOpen ? (
                    <SheetButton
                        label={tx('Submit orders')}
                        icon="paper-plane-outline"
                        variant="danger"
                        onPress={() => {
                            setBanner(null);
                            setConfirmSubmit(true);
                        }}
                        loading={closing}
                        loadingLabel={tx('Submitting…')}
                        disabled={busy || confirmSubmit || items.length === 0}
                        grow={!wide}
                    />
                ) : null
            }
        />
    );
}

/* ------------------------------------------------------------------ */

const TONES = {
    danger: { get fg() { return C.danger; }, get bg() { return C.a(C.danger, 0.08); }, icon: 'alert-circle' as const },
    success: { get fg() { return C.strong; }, get bg() { return C.a(C.strong, 0.1); }, icon: 'checkmark-circle' as const },
    warning: { get fg() { return C.quiet; }, get bg() { return C.a(C.quiet, 0.1); }, icon: 'cloud-upload-outline' as const },
};

function Notice({ tone, title, detail }: { tone: keyof typeof TONES; title: string; detail?: string }) {
    const { theme } = useListTokens();
    const t = TONES[tone];
    return (
        <View style={{ flexDirection: 'row', gap: 10, borderRadius: 16, padding: 12, backgroundColor: t.bg }}>
            <Ionicons name={t.icon} size={18} color={t.fg} style={{ marginTop: 1 }} />
            <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={{ color: t.fg, fontFamily: theme.font.bold, fontSize: 14 }}>{title}</Text>
                {detail ? <Text style={{ color: t.fg, fontFamily: theme.font.medium, fontSize: 13, marginTop: 2, opacity: 0.9 }}>{detail}</Text> : null}
            </View>
        </View>
    );
}

function ConfirmSubmit({ isDraft, itemCount, onCancel, onConfirm }: { isDraft: boolean; itemCount: number; onCancel: () => void; onConfirm: () => void }) {
    const { theme } = useListTokens();
    return (
        <View style={{ borderRadius: 16, padding: 14, gap: 10, backgroundColor: C.a(C.danger, 0.08), marginTop: 8 }}>
            <Text style={{ color: C.danger, fontFamily: theme.font.bold, fontSize: 14 }}>{tx('Submit {itemCount} item{value} as orders?', { itemCount: itemCount.toLocaleString(), value: itemCount === 1 ? '' : 's' })}</Text>
            <Text style={{ color: C.danger, fontFamily: theme.font.medium, fontSize: 13.5 }}>
                {isDraft
                    ? tx('The indent will be created on the server, its items uploaded, and the indent closed. This can take a moment when you are offline.')
                    : tx('Each item becomes an order with its wholesaler and the indent closes. You cannot edit it afterwards.')}
            </Text>
            <View style={{ flexDirection: 'row', gap: 8 }}>
                <SheetButton label={tx('Cancel')} variant="secondary" onPress={onCancel} grow />
                <SheetButton label={tx('Yes, submit')} variant="danger" icon="paper-plane-outline" onPress={onConfirm} grow />
            </View>
        </View>
    );
}

function BudgetBlock({ indent, pct }: { indent: RetailerIndent; pct: number | null }) {
    const { theme, chipBg, divider } = useListTokens();
    if (!hasBudgetSet(indent)) {
        return <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 14 }}>{tx('No budget set for this indent.')}</Text>;
    }
    const used = Math.min(100, Math.max(0, pct ?? 0));
    const over = (pct ?? 0) >= 100;
    const enforced = toBool(indent.budget_enforced);
    return (
        <View style={{ borderRadius: 16, padding: 14, gap: 8, backgroundColor: chipBg }}>
            <View style={{ flexDirection: 'row', gap: 12, justifyContent: 'space-between', alignItems: 'baseline' }}>
                <Text style={{ flexShrink: 1, color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>
                    {formatKES(indent.total_cost)} <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5 }}>{tx('of {budget_amount}', { budget_amount: formatKES(indent.budget_amount) })}</Text>
                </Text>
                <Text style={{ color: over ? C.danger : theme.primary, fontFamily: theme.font.bold, fontSize: 14 }}>{(pct ?? 0).toFixed(0)}%</Text>
            </View>
            <View style={{ height: 8, borderRadius: 4, overflow: 'hidden', backgroundColor: divider }}>
                <View style={{ width: `${used}%`, height: '100%', borderRadius: 4, backgroundColor: over ? C.dangerFill : theme.primary }} />
            </View>
            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>
                {enforced ? tx('Enforced: items over budget are blocked.') : tx('Not enforced: you are warned when over budget.')}
            </Text>
        </View>
    );
}

/** Items by wholesaler, each group with its subtotal: on submit every group becomes one order. */
function GroupedItems({ groups, isOpen, onEdit }: { groups: WholesalerGroup[]; isOpen: boolean; onEdit?: (item: RetailerIndentItem) => void }) {
    const { theme, cardBorder, divider } = useListTokens();
    if (groups.length === 0) {
        return <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 14, textAlign: 'center', paddingVertical: 12 }}>{tx('No items on this indent.')}</Text>;
    }
    return (
        <View style={{ gap: 12 }}>
            {groups.map((g) => (
                <View key={g.key} style={{ borderRadius: 16, borderWidth: 1, borderColor: cardBorder, overflow: 'hidden' }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: divider }}>
                        <Ionicons name="business-outline" size={15} color={theme.primary} />
                        <View style={{ flex: 1, minWidth: 0 }}>
                            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14.5 }} numberOfLines={1}>
                                {g.title}
                            </Text>
                            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>{tx('{count} item{value}', { count: g.items.length, value: g.items.length === 1 ? '' : 's' })}{isOpen ? tx(' · one order on submit') : ''}
                            </Text>
                        </View>
                        <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{formatKES(g.subtotal)}</Text>
                    </View>
                    {g.items.map((item, idx) => (
                        <ItemRow
                            key={item.remote_id ?? item.draft_id ?? String(item.id ?? idx)}
                            item={item}
                            last={idx === g.items.length - 1}
                            onEdit={onEdit ? () => onEdit(item) : undefined}
                        />
                    ))}
                </View>
            ))}
        </View>
    );
}

function ItemRow({ item, last, onEdit }: { item: RetailerIndentItem; last: boolean; onEdit?: () => void }) {
    const { theme, divider } = useListTokens();
    const it: any = item;
    const title = item.wholesale_receipt_title || it.product_title || tx('Untitled product');
    const thumb = resolveImageUrl(it.images?.[0]);
    const unit = itemUnitCost(item);
    const lineTotal = itemLineTotal(item);
    const pending = !item.remote_id && !!item.draft_id;
    const qty = Number(item.required_quantity ?? 0);
    const bonus = Number(item.bonus_quantity_earned ?? 0);
    const discount = item.wholesaler_price_discount_title || item.wholesaler_quantity_discount_title;

    const body = (
        <>
            <AdminAvatarTile avatar={{ uri: thumb, icon: 'cube-outline' }} title={title} size={44} />
            <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                {/* Full title: no truncation */}
                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14.5, lineHeight: 18 }}>{title}</Text>
                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>
                    {qty.toLocaleString()} × {unit !== null ? formatKES(unit) : '—'}
                    {it.unit_of_receipt ? ` / ${it.unit_of_receipt}` : ''}
                </Text>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 2 }}>
                    {pending ? <AdminBadgePill badge={{ label: tx("Pending upload"), tone: 'warning' }} /> : null}
                    {bonus > 0 ? <AdminBadgePill badge={{ label: `+${bonus.toLocaleString()} free`, tone: 'success' }} /> : null}
                    {discount ? <AdminBadgePill badge={{ label: discount, tone: 'violet' }} /> : null}
                    {item.source_label ? <AdminBadgePill badge={{ label: textOr(item.source_label, ''), tone: 'neutral' }} /> : null}
                </View>
            </View>
            <View style={{ alignItems: 'flex-end', gap: 4 }}>
                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14.5 }}>{formatKES(lineTotal)}</Text>
                {onEdit ? <Ionicons name="create-outline" size={17} color={theme.primary} /> : null}
            </View>
        </>
    );

    const rowStyle = {
        flexDirection: 'row' as const,
        alignItems: 'flex-start' as const,
        gap: 12,
        padding: 12,
        borderBottomWidth: last ? 0 : 1,
        borderBottomColor: divider,
    };
    if (!onEdit) return <View style={rowStyle}>{body}</View>;
    return (
        <Pressable onPress={onEdit} accessibilityRole="button" accessibilityLabel={tx('Edit {title}', { title })} style={({ pressed }) => ({ ...rowStyle, opacity: pressed ? 0.75 : 1, ...webPointer })}>
            {body}
        </Pressable>
    );
}
