// components/retailers/retailerIndents/OpenIndentCard.tsx
//
// Top of the indents list: the indent the retailer is building right now.
// A retailer has one open indent at a time — it fills from the wholesale
// marketplace and is then submitted (each wholesaler's items become one
// order). This card shows its size, value, budget and wholesalers, with the
// two next steps: keep adding products, or review and submit.
// With no open indent it points to the marketplace instead.
// Mobile first: stacked with full-width buttons; side by side on wide screens.

import { C } from '@/utils/looks';
import { AdminBadgePill, SheetButton, useListTokens } from '@/components/common/listScreen';
import type { RetailerIndent } from '@/databases/types';
import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import { Text, useWindowDimensions, View } from 'react-native';

import { budgetPct, formatKES, groupItemsByWholesaler, hasBudgetSet, indentTitle, isDraftIndent, isOverBudget } from './indentsConfig';
import { t } from '@/utils/i18n';

const WIDE = 720;

interface Props {
    indent: RetailerIndent | null;
    pendingOpCount: number;
    onAddProducts: () => void;
    onReview: (indent: RetailerIndent) => void;
}

export function OpenIndentCard({ indent, pendingOpCount, onAddProducts, onReview }: Props) {
    const { theme, cardBorder, cardShadow, divider, chipBg } = useListTokens();
    const { width } = useWindowDimensions();
    const wide = width >= WIDE;

    if (!indent) {
        return (
            <View className="rounded-2xl border p-4 flex-row items-center gap-3" style={{ backgroundColor: theme.panel, borderColor: cardBorder, ...cardShadow }}>
                <View className="w-11 h-11 rounded-2xl items-center justify-center" style={{ backgroundColor: `${theme.primary}14` }}>
                    <Ionicons name="cart-outline" size={20} color={theme.primary} />
                </View>
                <View className="flex-1 min-w-0">
                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{t('No open indent')}</Text>
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5, marginTop: 1 }}>
                        {t('Add products from wholesalers to start one.')}
                    </Text>
                </View>
                <SheetButton label={wide ? t('Browse wholesalers') : t('Browse')} icon="storefront-outline" onPress={onAddProducts} />
            </View>
        );
    }

    const items = indent.retailer_indent_items ?? [];
    const groups = groupItemsByWholesaler(items);
    const draft = isDraftIndent(indent);
    const over = isOverBudget(indent);
    const pct = budgetPct(indent);
    const accent = over ? C.danger : theme.primary;

    const summary = (
        <View className="flex-1 min-w-0" style={{ gap: 10 }}>
            <View className="flex-row items-center gap-2 flex-wrap">
                <View className="w-2 h-2 rounded-full" style={{ backgroundColor: C.primary }} />
                <Text style={{ color: theme.textDark, fontFamily: theme.font.bold, fontSize: 12.5, letterSpacing: 0.6 }}>{t('OPEN INDENT')}</Text>
                {draft ? <AdminBadgePill badge={{ label: t('Draft'), tone: 'warning', icon: 'cloud-upload-outline' }} /> : null}
                {over ? <AdminBadgePill badge={{ label: t('Over budget'), tone: 'danger', icon: 'alert-circle' }} /> : null}
                {pendingOpCount > 0 ? <AdminBadgePill badge={{ label: t('{pendingOpCount} waiting to upload', { pendingOpCount }), tone: 'warning' }} /> : null}
            </View>

            <View className="flex-row items-end justify-between gap-3 flex-wrap">
                <View className="min-w-0 flex-shrink">
                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 22 }}>{formatKES(indent.total_cost)}</Text>
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5 }} numberOfLines={1}>{t('{indentTitle} · {count} item{value} · {count2} wholesaler{value2}', { indentTitle: indentTitle(indent), count: items.length, value: items.length === 1 ? '' : 's', count2: groups.length, value2: groups.length === 1 ? '' : 's' })}
                    </Text>
                </View>
                {Number(indent.total_profit) > 0 ? (
                    <View className="items-end">
                        <Text style={{ color: C.strong, fontFamily: theme.font.bold, fontSize: 14 }}>{formatKES(indent.total_profit)}</Text>
                        <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12.5 }}>{t('est. profit')}</Text>
                    </View>
                ) : null}
            </View>

            {hasBudgetSet(indent) ? (
                <View style={{ gap: 4 }}>
                    <View className="h-1.5 rounded-full overflow-hidden" style={{ backgroundColor: divider }}>
                        <View style={{ width: `${Math.min(100, Math.max(0, pct ?? 0))}%`, height: '100%', backgroundColor: accent, borderRadius: 999 }} />
                    </View>
                    <Text style={{ color: over ? C.danger : theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>{t('{value}% of {budget_amount} budget', { value: (pct ?? 0).toFixed(0), budget_amount: formatKES(indent.budget_amount) })}
                    </Text>
                </View>
            ) : null}

            {groups.length ? (
                <View className="flex-row flex-wrap gap-1.5">
                    {groups.slice(0, 4).map((g) => (
                        <View key={g.key} className="flex-row items-center gap-1 px-2.5 py-1 rounded-full" style={{ backgroundColor: chipBg }}>
                            <Ionicons name="business-outline" size={11} color={theme.textDark} />
                            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 12.5 }} numberOfLines={1}>
                                {g.title} · {g.items.length}
                            </Text>
                        </View>
                    ))}
                    {groups.length > 4 ? (
                        <Text style={{ color: theme.textDark, fontFamily: theme.font.bold, fontSize: 12.5, alignSelf: 'center' }}>{t('+{value} more', { value: groups.length - 4 })}</Text>
                    ) : null}
                </View>
            ) : null}
        </View>
    );

    const actions = (
        <View className={wide ? 'gap-2' : 'flex-row gap-2'} style={wide ? { width: 200 } : undefined}>
            <SheetButton label={t('Add products')} icon="add-circle-outline" variant="secondary" onPress={onAddProducts} grow={!wide} />
            <SheetButton label={t('Review & submit')} icon="paper-plane-outline" onPress={() => onReview(indent)} disabled={!items.length} grow={!wide} />
        </View>
    );

    return (
        <View
            className={`rounded-2xl border p-4 ${wide ? 'flex-row items-center gap-5' : 'gap-4'}`}
            style={{ backgroundColor: theme.panel, borderColor: over ? C.a(C.danger, 0.35) : cardBorder, ...cardShadow }}
        >
            {summary}
            {actions}
        </View>
    );
}

export default OpenIndentCard;
