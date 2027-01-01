// components/wholesalers/inventory/WholesalerReceiptDetailsModal.tsx

import { C } from '@/utils/looks';
import { AdminSheet, SheetButton } from '@/components/common/listScreen';
import { useAuth } from '@/context/AuthContext';
import { WholesalerReceipt } from '@/databases/types';
import React, { useState } from 'react';
import {
    Image,
    Pressable,
    Text,
    View,
} from 'react-native';
import { t as tx } from '@/utils/i18n';

/* =========================================================
 * Props
 * ======================================================= */
interface Props {
    receipt: WholesalerReceipt | null;
    onClose: () => void;
}

/* =========================================================
 * Modal
 * ======================================================= */
export function WholesalerReceiptDetailsModal({
    receipt,
    onClose,
}: Props) {
    const { theme, isDarkMode } = useAuth();
    const borderColor = isDarkMode ? C.nightLine : C.line;
    const dividerColor = isDarkMode ? C.nightLine : C.mist;
    const subBg = isDarkMode ? C.nightPanel : C.mist;

    const [showAllBatches, setShowAllBatches] = useState(false);

    if (!receipt) return null;

    const batches = receipt.batches ?? [];
    const visibleBatches = showAllBatches
        ? batches
        : batches.slice(0, 5);

    const hasBatches = batches.length > 0;
    const hasPlacements =
        (receipt.placements?.length ?? 0) > 0;
    const hasPriceTiers =
        (receipt.price_tiers?.length ?? 0) > 0;

    // Prices arrive as decimal strings ("120.00"): convert explicitly.
    const sellPrice = Number(receipt.final_unit_selling_price);
    const buyPrice =
        receipt.unit_buying_price != null ? Number(receipt.unit_buying_price) : null;
    const marginPct =
        sellPrice > 0 && buyPrice != null && Number.isFinite(buyPrice)
            ? ((sellPrice - buyPrice) / sellPrice) * 100
            : null;

    // Details sheet: beside the list on wide screens (DetailsDock), a sheet on phones.
    return (
        <AdminSheet
            visible={!!receipt}
            onClose={onClose}
            title={receipt.title || tx('Stock item')}
            subtitle={tx('{value}Received {value2}', { value: receipt.bar_code ? `Barcode ${receipt.bar_code} · ` : '', value2: receipt.created || '—' })}
            icon="cube-outline"
            width={760}
            dockable
            footer={<SheetButton label={tx('Close')} variant="ghost" onPress={onClose} />}
        >
            <View>
                {receipt.thumbnail_url ? (
                    <Image
                        source={{ uri: receipt.thumbnail_url }}
                        style={{ width: '100%', height: 140, borderRadius: 16, marginBottom: 16, backgroundColor: isDarkMode ? C.nightField : C.line }}
                        resizeMode="cover"
                        accessibilityIgnoresInvertColors
                    />
                ) : null}
                        {/* Summary */}
                        <SectionTitle label={tx('Summary')} />
                        <View
                            className="rounded-xl p-3 flex-row flex-wrap gap-3 mb-4"
                            style={{ backgroundColor: subBg }}
                        >
                            <SummaryCell
                                label={tx('In stock')}
                                value={`${receipt.current_unit_quantity} ${receipt.unit_of_receipt ||
                                    'units'
                                    }`}
                            />
                            <SummaryCell
                                label={tx('Selling')}
                                value={`KES ${formatKES(
                                    Number(receipt.final_unit_selling_price)
                                )}`}
                            />
                            <SummaryCell
                                label={tx('Buying')}
                                value={`KES ${formatKES(
                                    receipt.unit_buying_price != null ? Number(receipt.unit_buying_price) : null
                                )}`}
                            />
                            {marginPct != null ? (
                                <SummaryCell
                                    label={tx('Margin')}
                                    value={`${marginPct.toFixed(1)}%`}
                                />
                            ) : null}
                            {receipt.batch ? (
                                <SummaryCell
                                    label={tx('Batch')}
                                    value={String(receipt.batch)}
                                />
                            ) : null}
                        </View>

                        {/* Flags */}
                        {(receipt.in_placement ||
                            receipt.is_expired ||
                            receipt.is_near_expiry) && (
                                <>
                                    <SectionTitle label={tx('Status')} />
                                    <View className="flex-row flex-wrap gap-1.5 mb-4">
                                        {receipt.in_placement ? (
                                            <MiniBadge
                                                label={tx('In placement')}
                                                tone="success"
                                            />
                                        ) : null}
                                        {receipt.is_expired ? (
                                            <MiniBadge
                                                label={tx('Expired')}
                                                tone="warning"
                                            />
                                        ) : null}
                                        {receipt.is_near_expiry ? (
                                            <MiniBadge
                                                label={tx('Near expiry')}
                                                tone="warning"
                                            />
                                        ) : null}
                                    </View>
                                </>
                            )}

                        {/* ---------------- Batches ---------------- */}
                        {hasBatches ? (
                            <>
                                <View className="flex-row items-center justify-between gap-3 mb-2">
                                    <SectionTitle
                                        label={tx('Batches ({count})', { count: batches.length })}
                                        inline
                                    />
                                    {batches.length > 5 ? (
                                        <Pressable
                                            onPress={() =>
                                                setShowAllBatches(
                                                    (v) => !v
                                                )
                                            }
                                        >
                                            <Text
                                                className="uppercase tracking-wide"
                                                style={{
                                                    color: theme.primary,
                                                    fontFamily:
                                                        theme.font.bold,
                                                    fontSize: 12,
                                                }}
                                            >
                                                {showAllBatches
                                                    ? tx('Collapse')
                                                    : tx('Show all ({count})', { count: batches.length })}
                                            </Text>
                                        </Pressable>
                                    ) : null}
                                </View>

                                {/* Header row */}
                                <View
                                    className="flex-row rounded-xl border px-3 py-2 mb-1"
                                    style={{
                                        backgroundColor: subBg,
                                        borderColor,
                                    }}
                                >
                                    <Text
                                        style={[styles.headerCell(theme), { flex: 1.4 }]}
                                    >
                                        {tx('Batch')}
                                    </Text>
                                    <Text
                                        style={[styles.headerCell(theme), { flex: 1 }]}
                                    >
                                        {tx('Qty')}
                                    </Text>
                                    <Text
                                        style={[styles.headerCell(theme), { flex: 1.2 }]}
                                    >
                                        {tx('Expiry')}
                                    </Text>
                                    <Text
                                        style={[styles.headerCell(theme), { flex: 1 }]}
                                    >
                                        {tx('Status')}
                                    </Text>
                                </View>

                                {visibleBatches.map((b, idx) => (
                                    <BatchRow
                                        key={
                                            b.batch ??
                                            `${receipt.id}-${idx}`
                                        }
                                        batch={b}
                                    />
                                ))}
                            </>
                        ) : null}

                        {/* ---------------- Placements ---------------- */}
                        <SectionTitle
                            label={tx('Placements ({value})', { value: receipt.placements?.length ?? 0 })}
                        />
                        {hasPlacements ? (
                            receipt.placements!
                                .slice(0, 5)
                                .map((p, idx) => (
                                    <View
                                        key={
                                            p.placement_id ??
                                            `${receipt.id}-pl-${idx}`
                                        }
                                        className="rounded-xl border p-3 mb-2"
                                        style={{
                                            backgroundColor: subBg,
                                            borderColor,
                                        }}
                                    >
                                        <View className="flex-row justify-between gap-3 items-center mb-1.5">
                                            <Text
                                                style={{
                                                    color: theme.text,
                                                    fontFamily:
                                                        theme.font.bold,
                                                    fontSize: 14,
                                                    flex: 1,
                                                }}
                                                numberOfLines={1}
                                            >
                                                {p.placement_title ||
                                                    tx('Placement')}
                                            </Text>
                                            <Text
                                                style={{
                                                    color: theme.text,
                                                    fontFamily:
                                                        theme.font.bold,
                                                    fontSize: 14,
                                                }}
                                            >
                                                {p.quantity} u
                                            </Text>
                                        </View>
                                        <View className="flex-row flex-wrap gap-1.5 mt-1">
                                            {p.status ? (
                                                <MiniBadge
                                                    label={p.status}
                                                />
                                            ) : null}
                                            {p.created ? (
                                                <MiniBadge
                                                    label={tx('Since {created}', { created: formatDate(
                                                        p.created
                                                    ) })}
                                                />
                                            ) : null}
                                        </View>
                                    </View>
                                ))
                        ) : (
                            <EmptyBlock message={tx('No active placements for this receipt.')} />
                        )}

                        {/* ---------------- Price tiers ---------------- */}
                        <SectionTitle
                            label={tx('Price tiers ({value})', { value: receipt.price_tiers?.length ?? 0 })}
                        />
                        {hasPriceTiers ? (
                            receipt.price_tiers!
                                .slice(0, 5)
                                .map((t, idx) => (
                                    <View
                                        key={
                                            t.tier_id ??
                                            `${receipt.id}-t-${idx}`
                                        }
                                        className="rounded-xl border p-3 mb-2 flex-row items-center justify-between gap-3"
                                        style={{
                                            backgroundColor: subBg,
                                            borderColor,
                                        }}
                                    >
                                        <View className="flex-1">
                                            <Text
                                                style={{
                                                    color: theme.text,
                                                    fontFamily:
                                                        theme.font.bold,
                                                    fontSize: 14,
                                                }}
                                                numberOfLines={1}
                                            >
                                                {t.label ||
                                                    tx('Tier {value}', { value: idx + 1 })}
                                            </Text>
                                            {t.min_quantity !=
                                                null ? (
                                                <Text
                                                    className="mt-0.5"
                                                    style={{
                                                        color: theme.textDark,
                                                        fontFamily:
                                                            theme.font
                                                                .medium,
                                                        fontSize: 12.5,
                                                    }}
                                                >
                                                    {tx('Min {min_quantity} units', { min_quantity: t.min_quantity })}
                                                </Text>
                                            ) : null}
                                        </View>
                                        <Text
                                            style={{
                                                color: theme.text,
                                                fontFamily:
                                                    theme.font.bold,
                                                fontSize: 14,
                                            }}
                                        >
                                            {tx('KES {unit_price}', { unit_price: formatKES(
                                                t.unit_price
                                            ) })}
                                        </Text>
                                    </View>
                                ))
                        ) : (
                            <EmptyBlock message={tx('No tiered pricing configured.')} />
                        )}

                        {/* ---------------- Notes ---------------- */}
                        {receipt.notes ? (
                            <>
                                <SectionTitle label={tx('Notes')} />
                                <View
                                    className="rounded-xl p-3 mb-4"
                                    style={{ backgroundColor: subBg }}
                                >
                                    <Text
                                        style={{
                                            color: theme.text,
                                            fontFamily:
                                                theme.font.medium,
                                            fontSize:
                                                theme.fontSize.sm,
                                        }}
                                    >
                                        {receipt.notes}
                                    </Text>
                                </View>
                            </>
                        ) : null}
            </View>
        </AdminSheet>
    );
}

/* =========================================================
 * Batch row
 * ======================================================= */
function BatchRow({ batch }: { batch: any }) {
    const { theme, isDarkMode } = useAuth();
    const borderColor = isDarkMode ? C.nightLine : C.line;

    const expired = batch.is_expired;
    const nearExpiry = batch.is_near_expiry;
    const statusLabel = expired
        ? tx('Expired')
        : nearExpiry
            ? tx('Near expiry')
            : 'OK';
    const statusColor = expired
        ? C.danger
        : nearExpiry
            ? C.quiet
            : C.strong;

    return (
        <View
            className="flex-row rounded-xl border px-3 py-2 mb-1 items-center"
            style={{ borderColor }}
        >
            <Text
                style={{
                    flex: 1.4,
                    color: theme.text,
                    fontFamily: theme.font.medium,
                    fontSize: 12.5,
                }}
                numberOfLines={1}
            >
                {batch.batch || '—'}
            </Text>
            <Text
                style={{
                    flex: 1,
                    color: theme.text,
                    fontFamily: theme.font.bold,
                    fontSize: 12.5,
                }}
            >
                {batch.quantity ?? 0}
            </Text>
            <Text
                style={{
                    flex: 1.2,
                    color: theme.textDark,
                    fontFamily: theme.font.medium,
                    fontSize: 12.5,
                }}
                numberOfLines={1}
            >
                {batch.expiry_date
                    ? formatDate(batch.expiry_date)
                    : '—'}
            </Text>
            <Text
                style={{
                    flex: 1,
                    color: statusColor,
                    fontFamily: theme.font.bold,
                    fontSize: 12.5,
                }}
            >
                {statusLabel}
            </Text>
        </View>
    );
}

/* =========================================================
 * Small pieces
 * ======================================================= */
function SectionTitle({
    label,
    inline,
}: {
    label: string;
    inline?: boolean;
}) {
    const { theme } = useAuth();
    return (
        <Text
            className="uppercase tracking-widest mb-2"
            style={{
                color: theme.textDark,
                fontFamily: theme.font.bold,
                fontSize: 12,
                marginTop: inline ? 0 : 8,
            }}
        >
            {label}
        </Text>
    );
}

function SummaryCell({
    label,
    value,
}: {
    label: string;
    value: string;
}) {
    const { theme } = useAuth();
    return (
        <View style={{ minWidth: 100 }}>
            <Text
                className="uppercase tracking-wide"
                style={{
                    color: theme.textDark,
                    fontFamily: theme.font.bold,
                    fontSize: 12,
                }}
            >
                {label}
            </Text>
            <Text
                className="mt-0.5"
                numberOfLines={1}
                style={{
                    color: theme.text,
                    fontFamily: theme.font.bold,
                    fontSize: theme.fontSize.sm,
                }}
            >
                {value}
            </Text>
        </View>
    );
}

function MiniBadge({
    label,
    tone = 'default',
}: {
    label: string;
    tone?: 'default' | 'success' | 'warning';
}) {
    const { theme, isDarkMode } = useAuth();
    const bg =
        tone === 'success'
            ? C.a(C.strong, 0.15)
            : tone === 'warning'
                ? C.a(C.quiet, 0.15)
                : isDarkMode
                    ? C.nightPanel
                    : C.mist;
    const border =
        tone === 'success'
            ? C.a(C.strong, 0.3)
            : tone === 'warning'
                ? C.a(C.quiet, 0.3)
                : isDarkMode
                    ? C.nightLine
                    : C.line;
    const color =
        tone === 'success'
            ? C.strong
            : tone === 'warning'
                ? C.quiet
                : theme.textDark;

    return (
        <View
            className="px-2 py-0.5 rounded-md border"
            style={{ backgroundColor: bg, borderColor: border }}
        >
            <Text
                className="uppercase tracking-wide"
                style={{
                    color,
                    fontFamily: theme.font.bold,
                    fontSize: 12,
                }}
            >
                {label}
            </Text>
        </View>
    );
}

function EmptyBlock({ message }: { message: string }) {
    const { theme, isDarkMode } = useAuth();
    return (
        <View
            className="rounded-xl p-4 items-center mb-3"
            style={{
                backgroundColor: isDarkMode ? C.nightPanel : C.mist,
            }}
        >
            <Text
                style={{
                    color: theme.textDark,
                    fontFamily: theme.font.medium,
                    fontSize: theme.fontSize.sm,
                }}
            >
                {message}
            </Text>
        </View>
    );
}

/* =========================================================
 * Helpers
 * ======================================================= */
function formatKES(value: number | null | undefined): string {
    if (value == null || Number.isNaN(value)) return '0';
    return Number(value).toLocaleString('en-KE', {
        minimumFractionDigits: 0,
        maximumFractionDigits: 2,
    });
}

function formatDate(raw: string): string {
    if (!raw) return '—';
    const d = new Date(raw.replace(' ', 'T'));
    if (isNaN(d.getTime())) return raw;
    return d.toLocaleDateString(undefined, {
        year: 'numeric',
        month: 'short',
        day: '2-digit',
    });
}

/* =========================================================
 * Inline styles
 * ======================================================= */
const styles = {
    headerCell: (theme: any) => ({
        color: theme.textDark,
        fontFamily: theme.font.bold,
        fontSize: 12,
    }),
};