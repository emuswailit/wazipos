// components/common/inventory/inventoryListConfig.tsx
//
// One list design for both inventories (retailer stock receipts, wholesaler
// receipts): cards on phones, a table on wide screens (shared AdminListView).

import { C } from '@/utils/looks';
import { AdminBadgePill, CellText, type AdminBadge, type AdminListConfig, useListTokens } from '@/components/common/listScreen';
import { hintLabel, type ForecastHint, type ForecastHints } from './useForecastHints';
import React from 'react';
import { Text, View } from 'react-native';

import {
    expiryBadge,
    expiryRelative,
    formatDate,
    formatKES,
    healthColor,
    inventoryBadges,
    itemImageUrl,
    preparationTitle,
    productTitle,
    openPartsLabel,
    partsStockLabel,
    stockBadge,
    stockQty,
    stockValue,
    syncBadge,
    unitPrice,
} from './inventoryHelpers';
import { t } from '@/utils/i18n';

const keyOf = (r: any, i: number) => String(r?.remote_id || r?.draft_id || r?.id || `row-${i}`);

/** Quantity with a thin health bar (relative to what was received). */
function StockCell({ item }: { item: any }) {
    const { theme, chipBg } = useListTokens();
    const qty = stockQty(item);
    const whole = Math.floor(qty);
    const openParts = openPartsLabel(item);
    const received = Math.max(qty, Number(item?.received_unit_quantity) || 0);
    const pct = received > 0 ? Math.min(1, qty / received) : 0;
    const color = healthColor(item);
    return (
        <View style={{ gap: 4, alignItems: 'flex-end' }}>
            <Text style={{ color: qty > 0 ? theme.text : C.danger, fontFamily: theme.font.bold, fontSize: 14 }}>
                {whole.toLocaleString()}
                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12.5 }}> {String(item?.unit_of_receipt || 'units').toLowerCase()}</Text>
            </Text>
            {openParts ? (
                <Text style={{ color: C.strong, fontFamily: theme.font.bold, fontSize: 12 }}>{openParts}</Text>
            ) : null}
            <View style={{ width: 64, height: 4, borderRadius: 2, backgroundColor: chipBg, overflow: 'hidden' }}>
                <View style={{ width: `${Math.round(pct * 100)}%`, height: 4, backgroundColor: color }} />
            </View>
        </View>
    );
}

function StatusCell({ item }: { item: any }) {
    const extra = [stockBadge(item), syncBadge(item)].filter(Boolean);
    return (
        <View style={{ gap: 4 }}>
            <AdminBadgePill badge={expiryBadge(item)} />
            {extra.map((b: any) => (
                <AdminBadgePill key={b.label} badge={b} />
            ))}
        </View>
    );
}

/** Forecast for a stock row (the receipt's product), from useForecastHints. */
function forecastBadge(h: ForecastHint | undefined): AdminBadge | null {
    if (!h) return null;
    if (h.stockout_on) return { label: `${hintLabel(h)}${h.reorder_qty ? ` · reorder ${h.reorder_qty}` : ''}`, tone: 'danger', icon: 'trending-down' };
    if (h.flags?.includes('SLOW')) return { label: t('Slow seller'), tone: 'warning', icon: 'time-outline' };
    return null;
}

export function buildInventoryConfig(opts: { title: string; addLabel?: string; emptyMessage: string; showBuyingPrice?: boolean; forecast?: ForecastHints }): AdminListConfig<any> {
    const hintFor = (r: any) => (opts.forecast ? opts.forecast[String(r?.product ?? r?.product_id ?? '')] : undefined);
    return {
        title: opts.title,
        noun: ['item', 'items'],
        icon: 'cube-outline',
        searchPlaceholder: t('Product, barcode or batch'),
        addLabel: opts.addLabel,
        emptyTitle: t('No stock yet'),
        emptyMessage: opts.emptyMessage,
        keyOf,
        titleOf: productTitle,
        subtitleOf: (r) =>
            [preparationTitle(r), r?.batch ? `Batch ${r.batch}` : null, r?.bar_code || null].filter(Boolean).join(' · ') || null,
        avatarOf: (r) => ({ uri: itemImageUrl(r), label: productTitle(r), icon: 'cube-outline' }),
        badgesOf: (r: any) => {
            const b = forecastBadge(hintFor(r));
            return b ? [...inventoryBadges(r), b] : inventoryBadges(r);
        },
        metaOf: (r) => (r?.expiry_date ? t("Expires {value}", { value: formatDate(r.expiry_date) }) : null),
        metaIcon: 'calendar-outline',
        metricOf: (r) => ({
            value: partsStockLabel(r) ?? `${stockQty(r).toLocaleString()} ${String(r?.unit_of_receipt || '').toLowerCase()}`.trim(),
            label: t('KES {unitPrice} each', { unitPrice: formatKES(unitPrice(r)) }),
            color: healthColor(r),
        }),
        primaryColumn: { label: t('Product'), flex: 3 },
        columns: [
            { key: 'batch', label: t('Batch'), flex: 1.1, render: (r) => r?.batch || '—' },
            {
                key: 'expiry',
                label: t('Expiry'),
                flex: 1.3,
                render: (r) => (
                    <View>
                        <CellText strong>{formatDate(r?.expiry_date)}</CellText>
                        {expiryRelative(r) ? <CellText>{expiryRelative(r)}</CellText> : null}
                    </View>
                ),
            },
            { key: 'stock', label: t('Stock'), flex: 1.1, align: 'right', render: (r) => <StockCell item={r} /> },
            ...(opts.forecast
                ? [{
                    key: 'forecast', label: t('Forecast'), flex: 1.4,
                    render: (r: any) => {
                        const h = hintFor(r);
                        if (!h) return <CellText>—</CellText>;
                        return (
                            <View>
                                <CellText strong>{hintLabel(h) ?? t('{forecast_units} in 28 d', { forecast_units: h.forecast_units })}</CellText>
                                <CellText>{h.reorder_qty ? t('Reorder {reorder_qty}', { reorder_qty: h.reorder_qty }) : t('{forecast_units} expected in 28 d', { forecast_units: h.forecast_units })}{h.accuracy_pct != null ? t(' · {accuracy_pct}% acc.', { accuracy_pct: h.accuracy_pct }) : ''}</CellText>
                            </View>
                        );
                    },
                }]
                : []),
            ...(opts.showBuyingPrice
                ? [{ key: 'buy', label: t('Buying'), flex: 1, align: 'right' as const, render: (r: any) => <CellText align="right">{formatKES(r?.unit_buying_price)}</CellText> }]
                : []),
            { key: 'price', label: t('Selling'), flex: 1, align: 'right', render: (r) => <CellText strong align="right">{formatKES(unitPrice(r))}</CellText> },
            { key: 'value', label: t('Value'), flex: 1.1, align: 'right', render: (r) => <CellText align="right">{formatKES(stockValue(r))}</CellText> },
            { key: 'status', label: t('Status'), flex: 1.4, render: (r) => <StatusCell item={r} /> },
        ],
    };
}
