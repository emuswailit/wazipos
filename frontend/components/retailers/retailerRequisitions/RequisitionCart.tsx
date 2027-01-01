// components/retailers/retailerRequisitions/RequisitionCart.tsx
//
// Cart-style pane for one retailer order (requisition): header, scrollable
// line items, pinned footer with the invoice totals and payment.
//   viewer="retailer"   (Requisitions): the retailer pays — mobile money only.
//   viewer="wholesaler" (Retailer orders): staff "Retry payment" with any method
//                       while the order is unpaid or has no successful payment.
// Once paid, both sides can print / share the invoice PDF, and the retailer can
// "Receive into stock" (ReceiveRetailerOrder: RetailerReceipts in the exact
// invoice quantities).

import { C } from '@/utils/looks';
import { AdminBadgePill, SheetButton, formatDateTime, useListTokens } from '@/components/common/listScreen';
import { InitialsAvatar } from '@/components/common/InitialsAvatar';
import { exportToPdf } from '@/components/common/Exportable';
import { DeliveryOptionsPicker } from '@/components/deliveries/DeliveryOptionsPicker';
import { ShipmentTracker } from '@/components/deliveries/ShipmentTracker';
import { FulfilmentPanel } from '@/components/fulfilment/FulfilmentPanel';
// SHELVED 2026-12-30: original code, kept to restore
// import CreditOffer from '@/components/credit/CreditOffer';
import { NoMobileMoneyNote } from '@/components/common/MobileMoneyGate';
import { useSellerMobileMoney } from '@/hooks/useStaffPaymentMethods';
import RecordPaymentModal from '@/components/common/RecordPaymentModal';
import retailersApi from '@/api/retailersApi';
import { useRetailerOrdersSync } from '@/context/RetailerOrdersSyncContext';
import { RETAILER_ORDER_PAYMENT_CONFIG, WHOLESALER_RETAILER_ORDER_PAYMENT_CONFIG } from '@/hooks/useRecordPayment';
import type { RetailerOrder, RetailerOrderItem } from '@/databases/types';
import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useState } from 'react';
import { Alert, Platform, Pressable, ScrollView, Text, View } from 'react-native';

import { balanceOf, formatKES, isPaid, orderRef, totalOf } from './primitives';
import { buildRetailerOrderInvoiceHtml, invoiceFilename } from './retailerOrderInvoice';
import { t } from '@/utils/i18n';

/** order.is_received defaults to "true" on the server, so use received_at / status. */
const isReceived = (o: RetailerOrder) => !!o.received_at || String(o.status || '').toUpperCase() === 'RECEIVED';
/** Set by the last delivery leg or collection with the delivery code (is_delivered can't be trusted). */
const isDelivered = (o: RetailerOrder) => !!o.delivered_at;
/** The retailer chose delivery (delivery_method COURIER); otherwise they collect it. */
const wantsDelivery = (o: RetailerOrder) => String((o as any).delivery_method || '').toUpperCase() === 'COURIER';
/** Pickup orders: receiving is the collection. Delivery orders: only once delivered. */
const canReceiveNow = (o: RetailerOrder) => !isReceived(o) && (!wantsDelivery(o) || isDelivered(o));

function confirmReceive(itemCount: number): Promise<boolean> {
    const title = t('Receive order into stock?');
    const message = t('{itemCount} item{value} will be added to your stock in the invoice quantities, with their batch and expiry. This can\'t be undone.', { itemCount, value: itemCount === 1 ? '' : 's' });
    if (Platform.OS === 'web') return Promise.resolve(window.confirm(`${title}\n\n${message}`));
    return new Promise((resolve) =>
        Alert.alert(title, message, [
            { text: t('Cancel'), style: 'cancel', onPress: () => resolve(false) },
            { text: t('Receive'), onPress: () => resolve(true) },
        ], { cancelable: true, onDismiss: () => resolve(false) }),
    );
}

const titleCase = (s?: string | null) => (s ? s.charAt(0) + s.slice(1).toLowerCase().replace(/_/g, ' ') : '');
const num = (v: unknown) => {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
};

interface Props {
    order: RetailerOrder | null;
    onClose?: () => void;
    onRefreshParentLedger: () => void;
    /** Whose screen this is (who the counterparty is, who pays and how). */
    viewer?: 'retailer' | 'wholesaler';
    /** Opens the full details (lifecycle, identifiers…). */
    onShowDetails?: () => void;
    /** Safe-area bottom padding when shown full screen. */
    bottomInset?: number;
}

/** Whether a successful payment has been recorded (server payment_summary). */
const hasSuccessfulPayment = (o: RetailerOrder) => {
    const summary = (o as any).payment_summary;
    if (summary && typeof summary.paid_total !== 'undefined') return Number(summary.paid_total) > 0;
    const method = o.payment_method_title;
    return !!method && method !== 'N/A';
};

export function RequisitionCart({ order, onClose, onRefreshParentLedger, viewer = 'retailer', onShowDetails, bottomInset = 0 }: Props) {
    const isWholesaler = viewer === 'wholesaler';
    const { theme, border, chipBg, divider } = useListTokens();
    const [isPaymentOpen, setIsPaymentOpen] = useState(false);
    const noMobileMoney = useSellerMobileMoney(isWholesaler ? null : order?.wholesaler) === 'no';
    const { applyServerOrder } = useRetailerOrdersSync();
    const [printing, setPrinting] = useState(false);
    const [printError, setPrintError] = useState<string | null>(null);
    const [receiving, setReceiving] = useState(false);
    const [receiveMsg, setReceiveMsg] = useState<{ ok: boolean; text: string } | null>(null);

    useEffect(() => {
        setIsPaymentOpen(false);
        setPrintError(null);
        setReceiveMsg(null);
    }, [order?.remote_id]);

    const receiveOrder = async () => {
        if (!order) return;
        if (!(await confirmReceive((order.order_items ?? []).length))) return;
        setReceiving(true);
        setReceiveMsg(null);
        try {
            const res: any = await retailersApi.retailStaffAction({ action: 'ReceiveRetailerOrder', retailer_order: order.remote_id });
            if (res?.ok && String(res.data?.response_code) === '0') {
                if (res.data?.retailer_order) await applyServerOrder(res.data.retailer_order);
                setReceiveMsg({ ok: true, text: t("Received. The items are now in your stock.") });
            } else {
                const errs = res?.data?.errors;
                setReceiveMsg({ ok: false, text: (Array.isArray(errs) && errs.length ? errs.join(' ') : res?.data?.response_message) || t("Could not receive the order.") });
                // e.g. "already received": the screen was out of date.
                onRefreshParentLedger();
            }
        } catch (e: any) {
            setReceiveMsg({ ok: false, text: e?.message || 'Could not reach the server.' });
        } finally {
            setReceiving(false);
        }
    };

    const printInvoice = async () => {
        if (!order) return;
        setPrinting(true);
        setPrintError(null);
        try {
            await exportToPdf({ html: buildRetailerOrderInvoiceHtml(order), filename: invoiceFilename(order) });
        } catch (e: any) {
            setPrintError(e?.message || t("Could not create the invoice PDF."));
        } finally {
            setPrinting(false);
        }
    };

    if (!order) {
        return (
            <View className="flex-1 items-center justify-center p-8" style={{ gap: 10 }}>
                <View className="w-14 h-14 rounded-2xl items-center justify-center" style={{ backgroundColor: `${theme.primary}14` }}>
                    <Ionicons name="receipt-outline" size={26} color={theme.primary} />
                </View>
                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15 }}>{isWholesaler ? t('No order selected') : t('No requisition selected')}</Text>
                <Text className="text-center" style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 14 }}>
                    {isWholesaler ? t('Pick an order from the list to see its items and payment.') : t('Pick a requisition from the list to see its items and pay for it.')}
                </Text>
            </View>
        );
    }

    const paid = isPaid(order);
    const items = order.order_items ?? [];
    const ref = orderRef(order);
    const total = totalOf(order);
    const balance = balanceOf(order);
    const gross = num(order.order_gross_price_total);
    const discount = num(order.order_discount_total);
    const shipping = num(order.shipping_amount);
    const status = (order.status || '').toUpperCase();
    const settled = paid && hasSuccessfulPayment(order);
    // Wholesaler staff can retry while unpaid or with no successful payment.
    const canPay = status !== 'CANCELLED' && (isWholesaler ? !settled : !paid);
    // delivery_method: "COURIER" = delivery chosen, "SELF" = pickup, blank = not chosen yet.
    const deliveryChosen = !!String((order as any).delivery_method || '').trim();
    const paymentStarted = Number((order as any).payment_summary?.paid_total || 0) > 0;
    const counterparty = isWholesaler ? order.retailer_title || t("Retailer order") : order.wholesaler_title || t("Wholesaler order");

    return (
        <View className="flex-1">
            {/* Header */}
            <View className="flex-row items-center gap-3 px-4 py-3" style={{ borderBottomWidth: 1, borderBottomColor: border }}>
                <InitialsAvatar name={counterparty} size={40} />
                <View className="flex-1 min-w-0">
                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15 }} numberOfLines={2}>
                        {counterparty}
                    </Text>
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }} numberOfLines={1}>
                        {t('Ref {ref} · {created}', { ref, created: formatDateTime(order.created) })}
                    </Text>
                    <View className="flex-row flex-wrap gap-1.5 mt-1.5">
                        <AdminBadgePill badge={(isWholesaler ? settled : paid) ? { label: t('Paid'), tone: 'success', icon: 'checkmark-circle' } : { label: t('Unpaid'), tone: 'warning', icon: 'alert-circle' }} />
                        {status ? <AdminBadgePill badge={{ label: titleCase(status), tone: status === 'DELIVERED' || status === 'COMPLETED' ? 'success' : 'info' }} /> : null}
                    </View>
                </View>
                {onShowDetails ? (
                    <Pressable onPress={onShowDetails} hitSlop={8} accessibilityRole="button" accessibilityLabel={t('Order details')} className="w-8 h-8 rounded-full items-center justify-center" style={{ backgroundColor: chipBg }}>
                        <Ionicons name="information-circle-outline" size={17} color={theme.text} />
                    </Pressable>
                ) : null}
                {onClose ? (
                    <Pressable onPress={onClose} hitSlop={8} accessibilityRole="button" accessibilityLabel={t('Close order')} className="w-8 h-8 rounded-full items-center justify-center" style={{ backgroundColor: chipBg }}>
                        <Ionicons name="close" size={16} color={theme.text} />
                    </Pressable>
                ) : null}
            </View>

            {/* Items */}
            <ScrollView className="flex-1" contentContainerStyle={{ padding: 16, gap: 8 }} showsVerticalScrollIndicator={false}>
                <View className="flex-row items-center justify-between gap-3 mb-1">
                    <Text style={{ flexShrink: 1, color: theme.textDark, fontFamily: theme.font.bold, fontSize: 12.5, letterSpacing: 0.6 }}>{t('{count} ITEM{value}', { count: items.length, value: items.length === 1 ? '' : 'S' })}
                    </Text>
                    {(isWholesaler ? order.owner_title : order.retailer_title) ? (
                        <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }} numberOfLines={1}>
                            {t('Ordered by {value}', { value: isWholesaler ? order.owner_title : order.retailer_title })}
                        </Text>
                    ) : null}
                </View>
                {items.length === 0 ? (
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 14, textAlign: 'center', paddingVertical: 16 }}>{t('No items on this order.')}</Text>
                ) : (
                    items.map((item, idx) => <LineItem key={item.remote_id ?? String(idx)} item={item} />)
                )}

                {/* Delivery: the buyer chooses before paying; then both sides track it. */}
                {!isWholesaler && canPay ? (
                    <View className="mt-3">
                        <DeliveryOptionsPicker order={order} editable={!paymentStarted} />
                    </View>
                ) : null}
                {/* Preparation: prepare -> pack -> ready -> collected / dispatched. */}
                {paid && deliveryChosen && order.remote_id ? (
                    <View className="mt-3" style={{ gap: 6 }}>
                        <Text style={{ color: theme.textDark, fontFamily: theme.font.bold, fontSize: 12.5, letterSpacing: 0.6 }}>{t('PREPARATION')}</Text>
                        <FulfilmentPanel
                            link={{ retailer_order: order.remote_id }}
                            viewer={isWholesaler ? 'seller' : 'buyer'}
                            pickup={!wantsDelivery(order)}
                            paid={paid}
                            version={`${order.updated}|${order.status}`}
                            onChanged={onRefreshParentLedger}
                        />
                    </View>
                ) : null}
                {wantsDelivery(order) && (isWholesaler || !canPay) ? (
                    <View className="mt-3" style={{ gap: 6 }}>
                        <Text style={{ color: theme.textDark, fontFamily: theme.font.bold, fontSize: 12.5, letterSpacing: 0.6 }}>{t('DELIVERY')}</Text>
                        <ShipmentTracker link={{ retailer_order: order.remote_id }} version={`${order.updated}|${order.delivered_at ?? ''}`} viewer={viewer} paid={paid} onOrderChanged={onRefreshParentLedger} />
                    </View>
                ) : null}
                {!wantsDelivery(order) && String((order as any).delivery_method || '').toUpperCase() === 'SELF' ? (
                    <Text className="mt-3" style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>
                        {isWholesaler ? t('The retailer will collect this order.') : t('You\'ll collect this order from {value}.', { value: order.wholesaler_title || t('the wholesaler') })}
                    </Text>
                ) : null}
            </ScrollView>

            {/* Pinned footer: invoice + payment */}
            <View className="px-4 pt-3" style={{ paddingBottom: 16 + bottomInset, borderTopWidth: 1, borderTopColor: border, gap: 6, backgroundColor: theme.panel }}>
                <Row label={t('Items')} value={`KES ${formatKES(gross || num(order.final_price_total))}`} />
                {discount > 0 ? <Row label={t('Discounts')} value={`− KES ${formatKES(discount)}`} color={C.strong} /> : null}
                {shipping > 0 ? <Row label={t('Shipping')} value={`KES ${formatKES(shipping)}`} /> : null}
                <View className="flex-row items-end justify-between gap-3 pt-2 mt-1" style={{ borderTopWidth: 1, borderTopColor: divider }}>
                    <Text style={{ flexShrink: 1, color: theme.textDark, fontFamily: theme.font.bold, fontSize: 12.5, letterSpacing: 0.6 }}>{t('TOTAL')}</Text>
                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 20 }}>{t('KES {total}', { total: formatKES(total) })}</Text>
                </View>
                {!canPay && status === 'CANCELLED' && !paid ? (
                    <View className="flex-row items-center gap-2 rounded-xl px-3 py-2.5 mt-1" style={{ backgroundColor: C.a(C.danger, 0.08) }}>
                        <Ionicons name="close-circle" size={16} color={C.danger} />
                        <Text style={{ color: C.danger, fontFamily: theme.font.bold, fontSize: 14 }}>{t('Cancelled — no payment due')}</Text>
                    </View>
                ) : !canPay ? (
                    <>
                    <View className="flex-row items-center gap-2 rounded-xl px-3 py-2.5 mt-1" style={{ backgroundColor: C.a(C.strong, 0.08) }}>
                        <Ionicons name="checkmark-circle" size={16} color={C.strong} />
                        <Text style={{ color: C.strong, fontFamily: theme.font.bold, fontSize: 14 }}>
                            {t('Paid{value}', { value: order.payment_method_title && order.payment_method_title !== 'N/A' ? ` · ${order.payment_method_title}` : '' })}
                        </Text>
                    </View>
                    {isReceived(order) ? (
                        <View className="flex-row items-center gap-2 rounded-xl px-3 py-2.5" style={{ backgroundColor: `${theme.primary}12` }}>
                            <Ionicons name="cube" size={16} color={theme.primary} />
                            <Text style={{ color: theme.primary, fontFamily: theme.font.bold, fontSize: 14, flexShrink: 1 }}>
                                {isWholesaler ? t('Received by the retailer') : t('Received into stock')}
                                {order.received_at ? ` · ${formatDateTime(order.received_at)}` : ''}
                            </Text>
                        </View>
                    ) : wantsDelivery(order) && !isDelivered(order) ? (
                        <View className="flex-row items-center gap-2 rounded-xl px-3 py-2.5" style={{ backgroundColor: C.a(C.quiet, 0.08) }}>
                            <Ionicons name="bicycle-outline" size={16} color={C.quiet} />
                            <Text style={{ color: C.quiet, fontFamily: theme.font.bold, fontSize: 14, flexShrink: 1 }}>
                                {isWholesaler ? t('Not delivered yet') : t('Awaiting delivery — receive it once it arrives')}
                            </Text>
                        </View>
                    ) : null}
                    {/* Paid: the invoice replaces the payment button */}
                    <View className="mt-1 flex-row gap-2">
                        <View style={{ flex: 1 }}>
                            <SheetButton
                                label={!isWholesaler && canReceiveNow(order) ? t('Invoice (PDF)') : t('Print / share invoice (PDF)')}
                                icon="document-text-outline"
                                variant={!isWholesaler && canReceiveNow(order) ? 'ghost' : undefined}
                                onPress={printInvoice}
                                loading={printing}
                                grow
                            />
                        </View>
                        {!isWholesaler && canReceiveNow(order) ? (
                            <View style={{ flex: 1 }}>
                                <SheetButton label={t('Receive into stock')} icon="download-outline" onPress={receiveOrder} loading={receiving} grow />
                            </View>
                        ) : null}
                    </View>
                    {printError ? (
                        <Text style={{ color: C.danger, fontFamily: theme.font.medium, fontSize: 13, textAlign: 'center' }}>{printError}</Text>
                    ) : null}
                    {receiveMsg ? (
                        <Text style={{ color: receiveMsg.ok ? C.strong : C.danger, fontFamily: theme.font.medium, fontSize: 13, textAlign: 'center' }}>{receiveMsg.text}</Text>
                    ) : null}
                    </>
                ) : (
                    <>
                        <Row label={t('Balance due')} value={`KES ${formatKES(balance)}`} color={balance > 0 ? C.danger : undefined} bold />
                        {noMobileMoney ? (
                            <View className="mt-1" style={{ gap: 8 }}>
                                <NoMobileMoneyNote />
                                {
                                // SHELVED 2026-12-30: original code, kept to restore
                                // <CreditOffer kind="retailer" orderId={String(order.remote_id)} onPaid={onRefreshParentLedger} />
                                }
                            </View>
                        ) : (
                        <View className="mt-1">
                            <SheetButton
                                label={t('{value} · KES {kES}', { value: isWholesaler ? t('Retry payment') : t('Pay'), kES: formatKES(balance > 0 ? balance : total) })}
                                icon={isWholesaler ? 'refresh' : 'card-outline'}
                                onPress={() => setIsPaymentOpen(true)}
                                disabled={!isWholesaler && !deliveryChosen}
                                grow
                            />
                            {!isWholesaler && !deliveryChosen ? (
                                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13, textAlign: 'center', marginTop: 6 }}>
                                    {t('Choose delivery or pickup above to pay.')}
                                </Text>
                            ) : null}
                            {isWholesaler ? (
                                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13, textAlign: 'center', marginTop: 6 }}>
                                    {t('Mobile money prompts the retailer\'s phone; cash or credit is recorded as paid.')}
                                </Text>
                            ) : null}
                        </View>
                        )}
                    </>
                )}
            </View>

            <RecordPaymentModal
                isOpen={isPaymentOpen}
                orderId={order.remote_id}
                orderRef={ref}
                sellerId={isWholesaler ? null : order.wholesaler}
                config={isWholesaler ? WHOLESALER_RETAILER_ORDER_PAYMENT_CONFIG : RETAILER_ORDER_PAYMENT_CONFIG}
                onClose={() => setIsPaymentOpen(false)}
                onRefreshParentLedger={onRefreshParentLedger}
                onOrderUpdated={applyServerOrder}
            />
        </View>
    );
}

function LineItem({ item }: { item: RetailerOrderItem }) {
    const { theme, chipBg } = useListTokens();
    const qty = num(item.purchased_quantity);
    const bonus = num(item.discount_quantity);
    const lineTotal = num(item.item_final_price_total ?? item.item_price_total);
    const unit = num(item.item_final_price ?? item.item_price) || (qty ? lineTotal / qty : 0);
    return (
        <View className="rounded-2xl p-3" style={{ backgroundColor: chipBg, gap: 6 }}>
            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14.5 }}>{item.product_title || t('Item')}</Text>
            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }} numberOfLines={1}>
                {t('Batch {value} · Expires {value2}', { value: item.batch || '—', value2: item.expiry_date || '—' })}
            </Text>
            <View className="flex-row items-center justify-between gap-2">
                <View className="flex-row items-center gap-2 flex-wrap flex-shrink">
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5 }}>{t('{qty} × KES {unit}', { qty: qty.toLocaleString(), unit: formatKES(unit) })}
                    </Text>
                    {bonus > 0 ? <AdminBadgePill badge={{ label: t('+{bonus} free', { bonus: bonus.toLocaleString() }), tone: 'success' }} /> : null}
                </View>
                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{t('KES {lineTotal}', { lineTotal: formatKES(lineTotal) })}</Text>
            </View>
        </View>
    );
}

function Row({ label, value, color, bold }: { label: string; value: string; color?: string; bold?: boolean }) {
    const { theme } = useListTokens();
    return (
        <View className="flex-row justify-between gap-3">
            <Text style={{ flexShrink: 1, color: theme.textDark, fontFamily: bold ? theme.font.bold : theme.font.medium, fontSize: 14 }}>{label}</Text>
            <Text style={{ color: color ?? theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{value}</Text>
        </View>
    );
}
