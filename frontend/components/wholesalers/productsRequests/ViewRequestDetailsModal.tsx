// components/wholesalers/productsRequests/ViewRequestDetailsModal.tsx
//
// Read-only modal that shows a product request's line items and
// any offers already made on them.
//
// Available for every request status — a wholesaler who has
// already responded (ACKNOWLEDGED, PARTIALLY_FULFILLED, etc.) can
// reopen the request to review what they offered.
//
// No editing, no submit. Just a scrollable summary.
//
// Date + money formatting is manual — no `Intl` / `toLocaleString` /
// `toLocaleDateString`. Hermes on Android ships a partial Intl shim
// that crashes with:
//   `can't access property "length", returns is undefined`
// when locale-tagged lookups miss their ICU data.

import { C } from '@/utils/looks';
import { DockableShell } from '@/components/common/listScreen/DetailsDock';
import React, { useMemo } from 'react';
import {
    Modal,
    Pressable,
    ScrollView,
    Text,
    View,
} from 'react-native';

import { useAuth } from '@/context/AuthContext';
import type {
    ProductRequestOffer,
    ProductRequestSummary,
    ProductRequestSummaryLineItem,
} from '@/databases/types';
import { t } from '@/utils/i18n';

/* =========================================================
 * Types
 * ======================================================= */

interface Props {
    visible: boolean;
    request: ProductRequestSummary | null;
    onClose: () => void;
}

/* =========================================================
 * Helpers
 * ======================================================= */

function urgencyTint(urgency?: string) {
    switch ((urgency ?? '').toLowerCase()) {
        case 'high':
        case 'critical':
            return { bg: C.a(C.danger, 0.15), fg: C.danger };
        case 'medium':
            return { bg: C.a(C.quiet, 0.15), fg: C.quiet };
        case 'low':
        default:
            return { bg: C.a(C.strong, 0.15), fg: C.strong };
    }
}

function requestStatusTint(status?: string) {
    const key = String(status ?? '').trim().toUpperCase();
    switch (key) {
        case 'PUBLISHED':
            return { bg: C.a(C.strong, 0.15), fg: C.strong };
        case 'ACKNOWLEDGED':
            return { bg: C.a(C.strong, 0.15), fg: C.strong };
        case 'PARTIALLY_FULFILLED':
            return { bg: C.a(C.quiet, 0.15), fg: C.quiet };
        case 'FULFILLED':
            return { bg: C.a(C.strong, 0.15), fg: C.strong };
        case 'CANCELLED':
            return { bg: C.a(C.danger, 0.15), fg: C.danger };
        case 'EXPIRED':
            return { bg: 'rgba(148,163,184,0.15)', fg: C.subtle };
        default:
            return { bg: 'rgba(148,163,184,0.15)', fg: C.subtle };
    }
}

function offerStatusTint(status?: string) {
    const key = String(status ?? '').trim().toUpperCase();
    switch (key) {
        case 'PENDING':
            return { bg: C.a(C.quiet, 0.15), fg: C.quiet };
        case 'ACCEPTED':
        case 'CONFIRMED':
            return { bg: C.a(C.strong, 0.15), fg: C.strong };
        case 'REJECTED':
        case 'DECLINED':
            return { bg: C.a(C.danger, 0.15), fg: C.danger };
        case 'WITHDRAWN':
        case 'CANCELLED':
            return { bg: 'rgba(148,163,184,0.15)', fg: C.subtle };
        default:
            return { bg: 'rgba(148,163,184,0.15)', fg: C.subtle };
    }
}

function formatMoney(v: string | number | null | undefined): string {
    const n = Number(v);
    if (!Number.isFinite(n)) return '—';
    return `KES ${n.toFixed(2)}`;
}

/* -------- Manual date formatting (Hermes-safe) -------- */

const MONTHS_SHORT = [
    'Jan',
    'Feb',
    'Mar',
    'Apr',
    'May',
    'Jun',
    'Jul',
    'Aug',
    'Sep',
    'Oct',
    'Nov',
    'Dec',
] as const;

function formatDate(value?: string | null): string {
    if (!value) return '—';

    const raw = String(value).trim();
    if (!raw) return '—';

    // "YYYY-MM-DD HH:mm:ss" → "YYYY-MM-DDTHH:mm:ss"
    const normalized = raw.includes(' ')
        ? raw.replace(' ', 'T')
        : raw;

    const d = new Date(normalized);
    if (isNaN(d.getTime())) return raw;

    const day = String(d.getDate()).padStart(2, '0');
    const month = MONTHS_SHORT[d.getMonth()] ?? '???';
    const year = d.getFullYear();

    return `${day} ${month} ${year}`;
}

/* =========================================================
 * Component
 * ======================================================= */

const ViewRequestDetailsModal: React.FC<Props> = ({
    visible,
    request,
    onClose,
}) => {
    const { theme, isDarkMode } = useAuth();

    const borderColor = isDarkMode ? C.nightLine : C.line;
    const subBg = isDarkMode ? C.nightPanel : C.mist;

    const items = useMemo(
        () => request?.items ?? [],
        [request],
    );

    const totalRequested = useMemo(
        () =>
            items.reduce(
                (s, it) =>
                    s + (Number(it.requested_quantity) || 0),
                0,
            ),
        [items],
    );

    const totalOffered = useMemo(
        () =>
            items.reduce((s, it) => {
                const offers = it.offers ?? [];
                return (
                    s +
                    offers.reduce(
                        (so, o) =>
                            so +
                            (Number(o.offered_quantity) || 0),
                        0,
                    )
                );
            }, 0),
        [items],
    );

    const offerCount = useMemo(
        () =>
            items.reduce(
                (s, it) => s + (it.offers?.length ?? 0),
                0,
            ),
        [items],
    );

    if (!request) return null;

    const status = requestStatusTint(request.status);
    const urgency = urgencyTint(request.urgency);

    // A popup on phones; beside the list on wide screens (DetailsDock).
    return (
        <DockableShell
            visible={visible}
            onClose={onClose}
            cardClassName="rounded-2xl w-full max-w-2xl max-h-[92%] overflow-hidden"
            cardStyle={{ backgroundColor: theme.panel }}
        >
                    {/* ============ header ============ */}
                    <View
                        className="px-5 pt-4 pb-3 border-b"
                        style={{
                            borderBottomColor: theme.textDark + '22',
                        }}
                    >
                        <View className="flex-row items-start">
                            <View className="flex-1 min-w-0">
                                <Text
                                    style={{
                                        color: theme.textDark,
                                        fontFamily:
                                            theme.font.semibold,
                                        fontSize: theme.fontSize.xs,
                                        letterSpacing: 0.5,
                                    }}
                                >
                                    {request.request_number || '—'}
                                </Text>
                                <Text
                                    className="mt-0.5"
                                    style={{
                                        color: theme.text,
                                        fontFamily: theme.font.bold,
                                        fontSize: theme.fontSize.lg,
                                    }}
                                    numberOfLines={1}
                                >
                                    {t('Request Details')}
                                </Text>
                                <Text
                                    className="mt-0.5"
                                    style={{
                                        color: theme.textDark,
                                        fontFamily:
                                            theme.font.regular,
                                        fontSize: theme.fontSize.sm,
                                    }}
                                    numberOfLines={1}
                                >
                                    {request.entity_title ||
                                        t('Unknown retailer')}
                                </Text>
                            </View>
                            <Pressable
                                onPress={onClose}
                                hitSlop={12}
                                className="w-8 h-8 items-center justify-center rounded-full"
                                style={{
                                    backgroundColor:
                                        theme.background,
                                }}
                            >
                                <Text
                                    style={{
                                        color: theme.textDark,
                                        fontFamily:
                                            theme.font.regular,
                                        fontSize: theme.fontSize.lg,
                                    }}
                                >
                                    ✕
                                </Text>
                            </Pressable>
                        </View>

                        {/* meta chips */}
                        <View className="flex-row items-center flex-wrap gap-1.5 mt-3">
                            <View
                                className="px-2 py-0.5 rounded-md"
                                style={{ backgroundColor: status.bg }}
                            >
                                <Text
                                    className="uppercase tracking-wide"
                                    style={{
                                        color: status.fg,
                                        fontFamily:
                                            theme.font.bold,
                                        fontSize: 12,
                                    }}
                                >
                                    {request.status_display ||
                                        request.status}
                                </Text>
                            </View>

                            <View
                                className="px-2 py-0.5 rounded-md"
                                style={{ backgroundColor: urgency.bg }}
                            >
                                <Text
                                    className="uppercase tracking-wide"
                                    style={{
                                        color: urgency.fg,
                                        fontFamily:
                                            theme.font.bold,
                                        fontSize: 12,
                                    }}
                                >
                                    {(
                                        request.urgency_display ||
                                        request.urgency ||
                                        ''
                                    ).toUpperCase()}
                                </Text>
                            </View>

                            <View
                                className="px-2 py-0.5 rounded-md border"
                                style={{
                                    borderColor,
                                    backgroundColor:
                                        isDarkMode
                                            ? C.nightPanel
                                            : C.mist,
                                }}
                            >
                                <Text
                                    className="uppercase tracking-wide"
                                    style={{
                                        color: theme.textDark,
                                        fontFamily:
                                            theme.font.bold,
                                        fontSize: 12,
                                    }}
                                >
                                    {items.length}{' '}
                                    {items.length === 1
                                        ? t('line')
                                        : t('lines')}
                                </Text>
                            </View>

                            {offerCount > 0 ? (
                                <View
                                    className="px-2 py-0.5 rounded-md"
                                    style={{
                                        backgroundColor:
                                            C.a(C.strong, 0.15),
                                    }}
                                >
                                    <Text
                                        className="uppercase tracking-wide"
                                        style={{
                                            color: C.strong,
                                            fontFamily:
                                                theme.font.bold,
                                            fontSize: 12,
                                        }}
                                    >
                                        {offerCount}{' '}
                                        {offerCount === 1
                                            ? t('offer')
                                            : t('offers')}
                                    </Text>
                                </View>
                            ) : null}
                        </View>

                        {/* request note */}
                        {request.note?.trim() ? (
                            <View
                                className="rounded-lg px-3 py-2 mt-3"
                                style={{ backgroundColor: subBg }}
                            >
                                <Text
                                    className="uppercase tracking-widest"
                                    style={{
                                        color: theme.textDark,
                                        fontFamily:
                                            theme.font.bold,
                                        fontSize: 11.5,
                                    }}
                                >
                                    {t('Retailer note')}
                                </Text>
                                <Text
                                    className="mt-0.5"
                                    style={{
                                        color: theme.text,
                                        fontFamily:
                                            theme.font.medium,
                                        fontSize: 13,
                                    }}
                                >
                                    {request.note}
                                </Text>
                            </View>
                        ) : null}
                    </View>

                    {/* ============ body ============ */}
                    <ScrollView
                        className="flex-1"
                        contentContainerStyle={{ padding: 16 }}
                    >
                        {items.length === 0 ? (
                            <View className="items-center py-8">
                                <Text
                                    style={{
                                        color: theme.textDark,
                                        fontFamily:
                                            theme.font.regular,
                                        fontSize: theme.fontSize.sm,
                                    }}
                                >
                                    {t('No line items on this request.')}
                                </Text>
                            </View>
                        ) : (
                            items.map((it, i) => (
                                <LineCard
                                    key={it.id ?? String(i)}
                                    item={it}
                                    index={i}
                                />
                            ))
                        )}
                    </ScrollView>

                    {/* ============ footer ============ */}
                    <View
                        className="px-5 py-3 border-t"
                        style={{
                            borderTopColor: theme.textDark + '22',
                        }}
                    >
                        <View className="flex-row items-center">
                            <View className="flex-1">
                                <Text
                                    style={{
                                        color: theme.textDark,
                                        fontFamily: theme.font.bold,
                                        fontSize: 11.5,
                                        letterSpacing: 0.5,
                                    }}
                                >
                                    {t('REQUESTED · OFFERED')}
                                </Text>
                                <Text
                                    style={{
                                        color: theme.text,
                                        fontFamily:
                                            theme.font.semibold,
                                        fontSize: theme.fontSize.sm,
                                    }}
                                >{t('{totalRequested} · {totalOffered} units', { totalRequested, totalOffered })}
                                </Text>
                            </View>

                            <Pressable
                                onPress={onClose}
                                className="px-4 py-2 rounded-lg"
                                style={{
                                    backgroundColor: theme.primary,
                                }}
                            >
                                <Text
                                    className="uppercase tracking-wide text-white"
                                    style={{
                                        fontFamily: theme.font.bold,
                                        fontSize: theme.fontSize.sm,
                                    }}
                                >
                                    {t('Close')}
                                </Text>
                            </Pressable>
                        </View>
                    </View>
        </DockableShell>
    );
};

export default ViewRequestDetailsModal;

/* =========================================================
 * Line card
 * ======================================================= */

const LineCard: React.FC<{
    item: ProductRequestSummaryLineItem;
    index: number;
}> = ({ item, index }) => {
    const { theme, isDarkMode } = useAuth();
    const borderColor = isDarkMode ? C.nightLine : C.line;
    const subBg = isDarkMode ? C.nightPanel : C.mist;

    const urgency = urgencyTint(item.urgency);
    const lineStatus = requestStatusTint(item.status);
    const offers = item.offers ?? [];

    return (
        <View
            className="mb-3 rounded-xl border overflow-hidden"
            style={{ borderColor }}
        >
            {/* header */}
            <View
                className="p-3"
                style={{ backgroundColor: theme.panel }}
            >
                <View className="flex-row items-start">
                    <Text
                        className="mr-2"
                        style={{
                            color: theme.textDark,
                            fontFamily: theme.font.bold,
                            fontSize: 12.5,
                        }}
                    >
                        #{index + 1}
                    </Text>
                    <Text
                        className="flex-1"
                        style={{
                            color: theme.text,
                            fontFamily: theme.font.semibold,
                            fontSize: theme.fontSize.sm,
                        }}
                        numberOfLines={2}
                    >
                        {item.product_title || t('Untitled product')}
                    </Text>
                </View>

                <View className="flex-row items-center flex-wrap gap-1.5 mt-2">
                    {item.urgency_display || item.urgency ? (
                        <View
                            className="px-2 py-0.5 rounded-md"
                            style={{ backgroundColor: urgency.bg }}
                        >
                            <Text
                                className="uppercase tracking-wide"
                                style={{
                                    color: urgency.fg,
                                    fontFamily: theme.font.bold,
                                    fontSize: 11.5,
                                }}
                            >
                                {(
                                    item.urgency_display ||
                                    item.urgency ||
                                    ''
                                ).toUpperCase()}
                            </Text>
                        </View>
                    ) : null}

                    {item.status_display || item.status ? (
                        <View
                            className="px-2 py-0.5 rounded-md"
                            style={{ backgroundColor: lineStatus.bg }}
                        >
                            <Text
                                className="uppercase tracking-wide"
                                style={{
                                    color: lineStatus.fg,
                                    fontFamily: theme.font.bold,
                                    fontSize: 11.5,
                                }}
                            >
                                {item.status_display || item.status}
                            </Text>
                        </View>
                    ) : null}

                    <View
                        className="px-2 py-0.5 rounded-md border"
                        style={{
                            borderColor,
                            backgroundColor:
                                isDarkMode ? C.nightPanel : C.mist,
                        }}
                    >
                        <Text
                            className="uppercase tracking-wide"
                            style={{
                                color: theme.textDark,
                                fontFamily: theme.font.bold,
                                fontSize: 11.5,
                            }}
                        >{t('{value} requested', { value: item.requested_quantity ?? 0 })}
                        </Text>
                    </View>
                </View>

                {/* line note */}
                {item.note?.trim() ? (
                    <View
                        className="rounded-lg px-2.5 py-1.5 mt-2"
                        style={{ backgroundColor: subBg }}
                    >
                        <Text
                            style={{
                                color: theme.textDark,
                                fontFamily:
                                    theme.font.medium,
                                fontSize: 12.5,
                            }}
                        >
                            {item.note}
                        </Text>
                    </View>
                ) : null}
            </View>

            {/* offers */}
            <View
                className="p-3 border-t"
                style={{
                    borderTopColor: theme.textDark + '22',
                    backgroundColor: theme.background,
                }}
            >
                <Text
                    className="uppercase tracking-widest mb-2"
                    style={{
                        color: theme.textDark,
                        fontFamily: theme.font.bold,
                        fontSize: 11.5,
                        letterSpacing: 0.5,
                    }}
                >
                    {offers.length === 0
                        ? t('No offers yet')
                        : t('{count} offer{value}', { count: offers.length, value: offers.length === 1 ? '' : 's' })}
                </Text>

                {offers.length === 0 ? (
                    <Text
                        style={{
                            color: theme.textDark,
                            fontFamily: theme.font.regular,
                            fontSize: 12.5,
                            opacity: 0.7,
                        }}
                    >
                        {t('No offers have been made on this line.')}
                    </Text>
                ) : (
                    offers.map((o) => (
                        <OfferRow key={o.id} offer={o} />
                    ))
                )}
            </View>
        </View>
    );
};

/* =========================================================
 * Offer row
 * ======================================================= */

const OfferRow: React.FC<{ offer: ProductRequestOffer }> = ({
    offer,
}) => {
    const { theme, isDarkMode } = useAuth();
    const borderColor = isDarkMode ? C.nightLine : C.line;
    const status = offerStatusTint(offer.status);

    const unitPrice = offer.offered_unit_price
        ? Number(offer.offered_unit_price)
        : 0;
    const total =
        Number.isFinite(unitPrice) && unitPrice > 0
            ? unitPrice * (Number(offer.offered_quantity) || 0)
            : 0;

    return (
        <View
            className="rounded-lg border px-3 py-2 mb-2"
            style={{
                borderColor,
                backgroundColor: isDarkMode
                    ? C.nightPanel
                    : C.mist,
            }}
        >
            <View className="flex-row items-center">
                <Text
                    className="flex-1"
                    style={{
                        color: theme.text,
                        fontFamily: theme.font.semibold,
                        fontSize: theme.fontSize.sm,
                    }}
                    numberOfLines={1}
                >
                    {offer.wholesaler_title || t('Wholesaler')}
                </Text>
                <View
                    className="px-2 py-0.5 rounded-md ml-2"
                    style={{ backgroundColor: status.bg }}
                >
                    <Text
                        className="uppercase tracking-wide"
                        style={{
                            color: status.fg,
                            fontFamily: theme.font.bold,
                            fontSize: 11.5,
                        }}
                    >
                        {offer.status_display || offer.status}
                    </Text>
                </View>
            </View>

            <View className="flex-row items-center flex-wrap gap-x-4 gap-y-1 mt-1">
                <Text
                    style={{
                        color: theme.text,
                        fontFamily: theme.font.medium,
                        fontSize: 13,
                    }}
                >{t('{offered_quantity} unit{value}', { offered_quantity: offer.offered_quantity, value: offer.offered_quantity === 1 ? '' : 's' })}
                </Text>

                {offer.offered_unit_price ? (
                    <Text
                        style={{
                            color: theme.primary,
                            fontFamily: theme.font.bold,
                            fontSize: 13,
                        }}
                    >{t('{unitPrice} / unit', { unitPrice: formatMoney(unitPrice) })}
                    </Text>
                ) : null}

                {total > 0 ? (
                    <Text
                        style={{
                            color: theme.textDark,
                            fontFamily: theme.font.medium,
                            fontSize: 12.5,
                        }}
                    >
                        {t('Total {total}', { total: formatMoney(total) })}
                    </Text>
                ) : null}

                {offer.batch ? (
                    <Text
                        style={{
                            color: theme.textDark,
                            fontFamily: theme.font.medium,
                            fontSize: 12.5,
                        }}
                    >
                        {t('Batch {batch}', { batch: offer.batch })}
                    </Text>
                ) : null}

                {offer.expiry_date ? (
                    <Text
                        style={{
                            color: theme.textDark,
                            fontFamily: theme.font.medium,
                            fontSize: 12.5,
                        }}
                    >
                        {t('Exp {expiry_date}', { expiry_date: formatDate(offer.expiry_date) })}
                    </Text>
                ) : null}
            </View>

            {offer.response_note?.trim() ? (
                <Text
                    className="mt-1"
                    style={{
                        color: theme.textDark,
                        fontFamily: theme.font.medium,
                        fontSize: 12.5,
                    }}
                >
                    {offer.response_note}
                </Text>
            ) : null}

            {offer.retailer_response_note?.trim() ? (
                <Text
                    className="mt-1"
                    style={{
                        color: theme.text,
                        fontFamily: theme.font.medium,
                        fontSize: 12.5,
                    }}
                >
                    {t('Retailer: {retailer_response_note}', { retailer_response_note: offer.retailer_response_note })}
                </Text>
            ) : null}

            <Text
                className="mt-1"
                style={{
                    color: theme.textDark,
                    fontFamily: theme.font.regular,
                    fontSize: 12,
                    opacity: 0.7,
                }}
            >
                {t('Offered {created}', { created: formatDate(offer.created) })}
                {offer.responded_at
                    ? t(' · Responded {responded_at}', { responded_at: formatDate(
                        offer.responded_at,
                    ) })
                    : ''}
            </Text>
        </View>
    );
};