// components/retailers/newCustomerOrder/NewSaleScreen.desktop.tsx — desktop console only
// (metro.config.js swaps it in for NewSaleScreen.tsx in the desktop build).
//
// The touch till. The same sale as the web screen (hooks/useCreateOrder: prices, units of the
// ladder, parts, SKUs split expiring-first, offline cash, mobile money with live status,
// credit, delivery, prescription register) with a console face:
//   left   product tiles: tap to add, search, filters; USB scanner adds by barcode;
//   right  the sale: big steppers, tap a line to change unit / quantity / discount;
//          one big button per payment method -> keypad (cash given + change, M-Pesa number);
//   after  receipt on the USB printer, cash drawer opens, change shown in big type.

import { C } from '@/utils/looks';
import ApiErrorModal from '@/components/common/ApiErrorModal';
import PaymentStatusModal from '@/components/common/PaymentStatusModal';
import PendingSyncBanner from '@/components/common/PendingSyncBanner';
import { toast } from '@/components/common/Toast';
import { UniversalScannerModal } from '@/components/common/UniversalScannerModal';
import { beep } from '@/components/console/ConsoleShell';
import { openCashDrawer, printReceipt, type ReceiptData, type ReceiptTaxBlock } from '@/components/console/receipt';
import taxesApi, { isOk as taxOk } from '@/api/taxesApi';

/** The sale's tax block for the receipt, or null (offline, or the server is not reachable). */
import { TAXES_ACTIVE } from '@/utils/taxes';
async function receiptTaxFor(order: any): Promise<ReceiptTaxBlock | null> {
    const id = order?.id ?? order?.remote_id;
    if (!id || !TAXES_ACTIVE) return null; // silent on taxes until eTIMS (utils/taxes.ts)
    try {
        const res: any = await taxesApi.receiptTax('customer', String(id));
        return taxOk(res) ? (res.data.tax as ReceiptTaxBlock) : null;
    } catch {
        return null;
    }
}
import { useScan } from '@/components/console/scanner';
import { getConsoleSettings } from '@/components/console/settings';
import { BigButton, Chip, Keypad, kes, Label, Segments, Sheet, Tap, tileColor } from '@/components/console/ui';
import DispensingPanel from '@/components/retailers/dispensing/DispensingPanel';
import { FulfillmentControls } from '@/components/retailers/newCustomerOrder/FulfillmentModal';
import { OfflineNotice, paymentMethodIcon } from '@/components/ui/pos';
import ShiftCard from '@/components/shopguard/ShiftCard';
import { useMyShift } from '@/hooks/useMyShift';
import { OwnerWalletReminder, useOwnerWalletReminder } from '@/components/business/OwnerWalletReminder';
import { useAuth } from '@/context/AuthContext';
import { useNetworkStatus } from '@/context/NetworkMonitorContext';
import { useCreateOrder } from '@/hooks/useCreateOrder';
import { partLabel, sellsInParts, stockLabel, totalParts } from '@/utils/parts';
import { sellRungs, stockRung } from '@/utils/units';
import { useFocusEffect, useRouter } from 'expo-router';
import { canOpen } from '@/utils/routeAccess';
import { AlertTriangle, CheckCircle2, Camera, ListOrdered, Minus, PackageSearch, Plus, Printer, Search, ShoppingCart, Trash2, UserRound, X } from 'lucide-react-native';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Image, ScrollView, Text, TextInput, View } from 'react-native';
import { t as tx } from '@/utils/i18n';

const MAX_TILES = 180;
const CART_WIDTH = 450;

type Filter = 'all' | 'stock' | 'low';

interface Snapshot {
    data: Omit<ReceiptData, 'orderNumber' | 'offline'>;
    isCash: boolean;
}

const idOf = (r: any) => String(r?.remote_id ?? r?.remote_key ?? '');
const methodKey = (title: string) => String(title || '').trim().toUpperCase();

/** A printer problem is said once per session, not after every sale. */
const told = new Set<string>();
function tellOnce(title: string, message: string) {
    if (told.has(title)) return;
    told.add(title);
    toast.info(title, message);
}

function inStockOf(r: any): number {
    return Number(r?.current_unit_quantity) || 0;
}

function addDays(n: number) {
    const d = new Date();
    d.setDate(d.getDate() + n);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export default function NewSaleScreenDesktop() {
    const { theme, user } = useAuth() as any;
    const router = useRouter();
    const walletReminder = useOwnerWalletReminder();
    const canSeeOrders = canOpen('/customerOrders', user, 'customerOrders');
    const openOrders = () => router.push('/customerOrders?tab=customerOrders' as any);
    const { isOnline } = useNetworkStatus();
    const sale = useCreateOrder();
    const {
        retailerReceipts, paymentMethodsList, isPaymentSyncing, selectedPaymentMethodId, setSelectedPaymentMethodId,
        isBottomSheetVisible, setIsBottomSheetVisible, isScannerOpen, setIsScannerOpen, paymentDetails, setPaymentDetails,
        dispensing, setDispensing, regulatedItems, lineItems, handleUpdateRow, handleSetSaleUnit, handleDeleteRow,
        handleSaveOrder, handleBarcodeScannedContinuously, handleAddProduct, handleClearSale, lastOrder, totals,
        errorMessage, setErrorMessage, successMessage, setSuccessMessage, isSaving, wsStatus, wsDescription, resetWsState,
        isRetryingPayment, handleRetryPayment, handlePaymentSuccess,
        delivery, destination, setDestination, shopCenter, loadDeliveryOptions, deliveryOptionsKey, deliveryNotReadyHint,
    } = sale as any;
    const myShift = useMyShift(`${lastOrder?.id ?? ''}|${wsStatus ?? ''}|${successMessage ? 1 : 0}`);
    // Over the counter only on shift; the server refuses it too. Offline sales go on (they are sent later).
    const offShift = () => {
        if (!isOnline || !myShift.mustClockIn || isRetryingPayment || delivery.method === 'DELIVERY') return false;
        setErrorMessage(tx("You're not on shift. Clock in, then save the order."));
        return true;
    };

    const [query, setQuery] = useState('');
    const [filter, setFilter] = useState<Filter>('all');
    const [payMethod, setPayMethod] = useState<any>(null);
    const [tendered, setTendered] = useState('');
    const [detailsOpen, setDetailsOpen] = useState(false);
    const [editLineId, setEditLineId] = useState<string | null>(null);
    const [done, setDone] = useState<(Snapshot & { orderNumber?: string | null; offline?: boolean }) | null>(null);
    const [printing, setPrinting] = useState(false);
    const pending = useRef<Snapshot | null>(null);
    const searchRef = useRef<TextInput>(null);

    const cart = useMemo(() => (lineItems as any[]).filter((l) => !!l.selectedProduct), [lineItems]);
    const itemCount = cart.reduce((n, l) => n + (l.saleUnit === 'PART' ? 1 : Number(l.quantity) || 0), 0);
    const total = Number(totals?.total || 0);
    const byId = useMemo(() => {
        const m = new Map<string, any>();
        (retailerReceipts as any[]).forEach((r) => m.set(idOf(r), r));
        return m;
    }, [retailerReceipts]);
    const qtyInCart = useMemo(() => {
        const m = new Map<string, number>();
        cart.forEach((l) => m.set(String(l.selectedProduct), (m.get(String(l.selectedProduct)) || 0) + (Number(l.quantity) || 0)));
        return m;
    }, [cart]);

    // ---------- catalogue ----------
    const matches = useMemo(() => {
        const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
        let rows = retailerReceipts as any[];
        if (filter === 'stock') rows = rows.filter((r) => inStockOf(r) > 0);
        if (filter === 'low') rows = rows.filter((r) => inStockOf(r) <= 5);
        if (terms.length) {
            rows = rows.filter((r) => {
                const hay = `${r.title || ''} ${r.long_title || ''} ${r.bar_code || ''} ${r.sku_code || ''} ${r.variant_label || ''}`.toLowerCase();
                return terms.every((t) => hay.includes(t));
            });
        }
        return [...rows].sort((a, b) => String(a.title || '').localeCompare(String(b.title || '')));
    }, [retailerReceipts, query, filter]);
    const counts = useMemo(() => {
        const rows = retailerReceipts as any[];
        return { all: rows.length, stock: rows.filter((r) => inStockOf(r) > 0).length, low: rows.filter((r) => inStockOf(r) <= 5).length };
    }, [retailerReceipts]);

    const add = useCallback(
        (prod: any) => {
            setDone(null);
            handleAddProduct(prod);
        },
        [handleAddProduct],
    );

    const findByCode = useCallback(
        (code: string) => (retailerReceipts as any[]).find((r) => r.bar_code === code || (r.sku_code && r.sku_code === code)) || null,
        [retailerReceipts],
    );

    // Only the till in front takes scans (the stack keeps screens behind it mounted).
    const [focused, setFocused] = useState(true);
    useFocusEffect(
        useCallback(() => {
            setFocused(true);
            return () => setFocused(false);
        }, []),
    );

    // USB scanner (components/console/scanner): add the product, or say it isn't stocked.
    useScan((code) => {
        if (payMethod || detailsOpen || editLineId) return false; // a sheet is open: not now
        beep();
        const prod = findByCode(code);
        if (prod) add(prod);
        else {
            handleBarcodeScannedContinuously(code); // logs the unknown code for the owner
            toast.warning(tx("Not in your stock"), code);
        }
        return true;
    }, focused);

    const onSearchSubmit = () => {
        const code = query.trim();
        const hit = findByCode(code) || (matches.length === 1 ? matches[0] : null);
        if (hit) {
            add(hit);
            setQuery('');
        }
    };

    // ---------- payment ----------
    const methods = (paymentMethodsList as any[]) || [];
    const openPay = (m: any) => {
        if (!cart.length && !isRetryingPayment) return;
        setSelectedPaymentMethodId(m.id);
        setTendered('');
        setIsBottomSheetVisible(false);
        setPayMethod(m);
    };

    const snapshot = (m: any, given: number | null): Snapshot => ({
        isCash: methodKey(m?.title) === 'CASH',
        data: {
            business: user?.entity_title || 'WaziPOS',
            businessPhone: user?.entity_phone || null,
            cashier: user?.name || 'Cashier',
            when: new Date(),
            lines: cart.map((l) => {
                const r = byId.get(String(l.selectedProduct));
                const unit = l.unitCode ? (sellRungs(r).find((x: any) => x.code === l.unitCode)?.name ?? null) : l.saleUnit === 'PART' ? partLabel(r) : null;
                return {
                    title: l.selectedProductTitle || r?.title || tx('Item'),
                    quantity: Number(l.quantity) || 0,
                    unit,
                    price: Number(l.price) || 0,
                    discount: Number(l.discount) || 0,
                    total: Number(l.calculatedLineAmount) || 0,
                };
            }),
            subtotal: Number(totals?.subtotal || 0),
            discount: Number(totals?.totalDiscount || 0),
            delivery: Number(totals?.shippingCost || 0),
            total,
            paymentMethod: String(m?.title || '').replace(/\b\w/g, (c: string) => c.toUpperCase()).replace(/\B\w+/g, (w: string) => w.toLowerCase()),
            tendered: given,
            change: given != null ? Math.max(0, given - total) : null,
            customer: paymentDetails?.customerName?.trim() || null,
        },
    });

    const charge = (m: any) => {
        const isCash = methodKey(m?.title) === 'CASH';
        const given = isCash ? (tendered ? Number(tendered) : total) : null;
        if (isCash && given != null && given < total) {
            toast.warning(tx("Not enough cash"), tx("The sale is KES {value}.", { value: kes(total) }));
            return;
        }
        if (offShift()) return;
        pending.current = snapshot(m, given);
        void handleSaveOrder();
    };

    // Saved (online, offline, or mobile money confirmed): receipt, drawer, change on screen.
    useEffect(() => {
        if (!successMessage) return;
        const snap = pending.current;
        pending.current = null;
        setSuccessMessage(null);
        setPayMethod(null);
        setDetailsOpen(false);
        if (!snap) {
            toast.success('Done', successMessage);
            return;
        }
        const offline = lastOrder && lastOrder.synced === false;
        const orderNumber = offline ? null : lastOrder?.order_number || lastOrder?.reference_number || null;
        setDone({ ...snap, orderNumber, offline });
        // Hardware is optional: the drawer and the receipt only when a receipt printer is
        // plugged in (components/console/receipt resolvePrinter); otherwise the sale just ends.
        const s = getConsoleSettings();
        void (async () => {
            if (snap.isCash && s.openDrawerOnCash) {
                const d = await openCashDrawer(false);
                if (!d.ok) toast.warning(tx("Drawer did not open"), d.error);
            }
            // The tax block (seller's KRA PIN, VAT per rate, tax invoice number): online sales only.
            const tax = offline ? null : await receiptTaxFor(lastOrder);
            if (tax) setDone((d) => (d ? { ...d, data: { ...d.data, tax } } : d));
            if (s.autoPrint) {
                const r = await printReceipt({ ...snap.data, tax, orderNumber, offline }, false);
                if (!r.ok) toast.error('Receipt not printed', r.error);
                else if (r.skipped && r.error) tellOnce(r.error, tx("Receipts are skipped until it is plugged in. Print receipt still opens the print dialog."));
            }
        })();
    }, [successMessage]); // eslint-disable-line react-hooks/exhaustive-deps

    // Mobile money: once the prompt is sent, the live payment status dialog takes over.
    useEffect(() => {
        if (wsStatus) setPayMethod(null);
    }, [wsStatus]);

    // A failed mobile-money payment: choose how to pay again (the hook asks for the sheet).
    const retryOpen = !!isBottomSheetVisible && !payMethod;

    const reprint = async () => {
        if (!done) return;
        setPrinting(true);
        const r = await printReceipt({ ...done.data, orderNumber: done.orderNumber, offline: done.offline }, true);
        setPrinting(false);
        if (!r.ok && r.error) toast.error('Receipt not printed', r.error);
    };

    const newSale = () => {
        setDone(null);
        setQuery('');
        searchRef.current?.focus();
    };

    const editLine = cart.find((l) => l.id === editLineId) || null;

    // ---------- render ----------
    return (
        <View style={{ flex: 1, flexDirection: 'row', backgroundColor: theme.background }}>
            {/* Catalogue */}
            <View style={{ flex: 1, minWidth: 0 }}>
                <View style={{ paddingHorizontal: 20, paddingTop: 16, gap: 12 }}>
                    <PendingSyncBanner kind="customer" />
                    {!isOnline ? <OfflineNotice message={tx('Cash sales are saved on this till and sent as soon as the connection is back.')} /> : null}
                    <View style={{ flexDirection: 'row', gap: 12, alignItems: 'center' }}>
                        <View
                            style={{
                                flex: 1, height: 62, borderRadius: 20, backgroundColor: theme.panel, borderWidth: 1.5, borderColor: query ? theme.primary : theme.border,
                                flexDirection: 'row', alignItems: 'center', paddingHorizontal: 18, gap: 12,
                            }}
                        >
                            <Search size={24} color={query ? theme.primary : theme.textMuted} />
                            <TextInput
                                ref={searchRef}
                                value={query}
                                onChangeText={setQuery}
                                onSubmitEditing={onSearchSubmit}
                                placeholder={tx('Search products or type a barcode…')}
                                placeholderTextColor={theme.textMuted}
                                style={{ flex: 1, height: '100%', fontFamily: theme.font.medium, fontSize: 18, color: theme.text, outlineStyle: 'none' } as any}
                            />
                            {query ? (
                                <Tap onPress={() => setQuery('')} accessibilityLabel={tx('Clear search')} style={{ width: 44, height: 44, borderRadius: 14, backgroundColor: theme.surfaceAlt, alignItems: 'center', justifyContent: 'center' }}>
                                    <X size={20} color={theme.text} />
                                </Tap>
                            ) : null}
                        </View>
                        <Tap
                            onPress={() => setIsScannerOpen(true)}
                            accessibilityLabel={tx('Scan with the camera')}
                            style={{ width: 62, height: 62, borderRadius: 20, backgroundColor: theme.navy, alignItems: 'center', justifyContent: 'center' }}
                        >
                            <Camera size={26} color="#fff" />
                        </Tap>
                    </View>
                    <View style={{ flexDirection: 'row', gap: 10, alignItems: 'center' }}>
                        <Chip label={tx('All')} count={counts.all} active={filter === 'all'} onPress={() => setFilter('all')} />
                        <Chip label={tx('In stock')} count={counts.stock} active={filter === 'stock'} onPress={() => setFilter('stock')} />
                        <Chip label={tx('Low / out')} count={counts.low} active={filter === 'low'} onPress={() => setFilter('low')} />
                        <View style={{ flex: 1 }} />
                        <Text style={{ fontFamily: theme.font.medium, fontSize: 14, color: theme.textMuted }}>
                            {matches.length > MAX_TILES ? tx('First {MAX_TILES} of {count} · search to narrow', { MAX_TILES, count: matches.length }) : tx('{count} products', { count: matches.length })}
                        </Text>
                    </View>
                </View>

                <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 20, paddingTop: 14, flexDirection: 'row', flexWrap: 'wrap', gap: 14 }} keyboardShouldPersistTaps="handled">
                    {matches.length === 0 ? (
                        <View style={{ width: '100%', alignItems: 'center', paddingVertical: 80, gap: 12 }}>
                            <PackageSearch size={48} color={theme.textMuted} />
                            <Text style={{ fontFamily: theme.font.semibold, fontSize: 17, color: theme.textMuted }}>
                                {(retailerReceipts as any[]).length ? tx('No products match.') : tx('No stock on this till yet — it syncs when you are online.')}
                            </Text>
                        </View>
                    ) : null}
                    {matches.slice(0, MAX_TILES).map((p: any) => {
                        const id = idOf(p);
                        const stock = inStockOf(p);
                        const out = stock <= 0;
                        const inCart = qtyInCart.get(id) || 0;
                        const color = tileColor(String(p.title || id));
                        const img = p.thumbnail_url || p.image_url;
                        return (
                            <Tap
                                key={id}
                                onPress={() => add(p)}
                                accessibilityLabel={tx('Add {title}', { title: p.title })}
                                style={{
                                    width: 172, height: 178, borderRadius: 22, backgroundColor: theme.panel, borderWidth: inCart ? 2 : 1,
                                    borderColor: inCart ? theme.primary : theme.border, overflow: 'hidden',
                                    shadowColor: C.ink, shadowOpacity: 0.05, shadowRadius: 10, shadowOffset: { width: 0, height: 4 },
                                }}
                                pressedStyle={{ backgroundColor: theme.primarySoft }}
                            >
                                <View style={{ height: 70, backgroundColor: `${color}1c`, alignItems: 'center', justifyContent: 'center' }}>
                                    {img ? (
                                        <Image source={{ uri: img }} style={{ width: '100%', height: '100%' }} resizeMode="cover" />
                                    ) : (
                                        <Text style={{ fontFamily: theme.font.bold, fontSize: 28, color }}>{String(p.title || '?').trim().slice(0, 2).toUpperCase()}</Text>
                                    )}
                                    {inCart ? (
                                        <View style={{ position: 'absolute', top: 8, right: 8, minWidth: 30, height: 30, borderRadius: 15, paddingHorizontal: 8, backgroundColor: theme.primary, alignItems: 'center', justifyContent: 'center' }}>
                                            <Text style={{ fontFamily: theme.font.bold, fontSize: 14, color: '#fff' }}>{inCart}</Text>
                                        </View>
                                    ) : null}
                                </View>
                                <View style={{ flex: 1, padding: 12, justifyContent: 'space-between' }}>
                                    <Text numberOfLines={2} style={{ fontFamily: theme.font.semibold, fontSize: 14.5, color: theme.text, lineHeight: 18 }}>
                                        {p.title}
                                        {p.variant_label ? <Text style={{ color: theme.textMuted }}> · {p.variant_label}</Text> : null}
                                    </Text>
                                    <View style={{ flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', gap: 6 }}>
                                        <Text style={{ flexShrink: 1, fontFamily: theme.font.bold, fontSize: 17, color: theme.text, letterSpacing: -0.3 }}>{kes(p.unit_selling_price)}</Text>
                                        <Text numberOfLines={1} style={{ fontFamily: theme.font.bold, fontSize: 13, color: out ? theme.danger : stock <= 5 ? theme.warningDark : theme.textMuted, flexShrink: 1 }}>
                                            {out ? tx('Out') : tx('{stock} left', { stock })}
                                        </Text>
                                    </View>
                                </View>
                            </Tap>
                        );
                    })}
                </ScrollView>
            </View>

            {/* The sale */}
            <View style={{ width: CART_WIDTH, backgroundColor: theme.panel, borderLeftWidth: 1, borderLeftColor: theme.border }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 20, paddingVertical: 16, gap: 12, borderBottomWidth: 1, borderBottomColor: theme.border }}>
                    <View style={{ width: 46, height: 46, borderRadius: 15, backgroundColor: theme.primarySoft, alignItems: 'center', justifyContent: 'center' }}>
                        <ShoppingCart size={22} color={theme.primary} />
                    </View>
                    <View style={{ flex: 1 }}>
                        <Text style={{ fontFamily: theme.font.bold, fontSize: 19, color: theme.text }}>{tx('Current sale')}</Text>
                        <Text style={{ fontFamily: theme.font.medium, fontSize: 14, color: theme.textMuted }}>{itemCount} {itemCount === 1 ? tx('item') : tx('items')}{isRetryingPayment ? tx(' · payment to retry') : ''}</Text>
                    </View>
                    {canSeeOrders ? (
                        <Tap onPress={openOrders} accessibilityLabel={tx('View orders')} style={{ height: 46, paddingHorizontal: 14, borderRadius: 14, backgroundColor: theme.primarySoft, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                            <ListOrdered size={18} color={theme.primary} />
                            {/* Icon only once Clear is showing: the header has no room for both labels. */}
                            {!cart.length ? <Text style={{ fontFamily: theme.font.bold, fontSize: 14, color: theme.primary }}>{tx('View orders')}</Text> : null}
                        </Tap>
                    ) : null}
                    {cart.length ? (
                        <Tap onPress={() => { handleClearSale(); setDone(null); }} style={{ height: 46, paddingHorizontal: 16, borderRadius: 14, backgroundColor: theme.dangerSoft, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                            <Trash2 size={18} color={theme.danger} />
                            <Text style={{ fontFamily: theme.font.bold, fontSize: 14, color: theme.danger }}>{tx('Clear')}</Text>
                        </Tap>
                    ) : null}
                </View>

                <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 14, gap: 10 }}>
                    <ShiftCard state={myShift} />
                    {!cart.length ? (
                        <View style={{ alignItems: 'center', paddingVertical: 70, gap: 10, paddingHorizontal: 30 }}>
                            <ShoppingCart size={46} color={theme.border} />
                            <Text style={{ fontFamily: theme.font.bold, fontSize: 17, color: theme.textMuted, textAlign: 'center' }}>{tx('Tap a product or scan a barcode')}</Text>
                            <Text style={{ fontFamily: theme.font.medium, fontSize: 14, color: theme.textMuted, textAlign: 'center' }}>{tx('Items appear here. Tap an item to change its unit, quantity or discount.')}</Text>
                        </View>
                    ) : null}
                    {cart.map((l) => {
                        const r = byId.get(String(l.selectedProduct));
                        const unit = l.unitCode ? sellRungs(r).find((x: any) => x.code === l.unitCode)?.name : l.saleUnit === 'PART' ? partLabel(r) : null;
                        const avail = r ? (l.saleUnit === 'PART' ? totalParts(r) : inStockOf(r)) : null;
                        const over = avail != null && Number(l.quantity) > avail;
                        const step = (d: number) => {
                            const q = Math.max(0, Math.round((Number(l.quantity || 0) + d) * 100) / 100);
                            if (q <= 0) handleDeleteRow(l.id);
                            else handleUpdateRow(l.id, { quantity: q });
                        };
                        return (
                            <Tap
                                key={l.id}
                                onPress={() => setEditLineId(l.id)}
                                style={{ borderRadius: 18, borderWidth: 1, borderColor: over ? theme.danger : theme.border, backgroundColor: theme.background, padding: 12, gap: 10 }}
                            >
                                <View style={{ flexDirection: 'row', gap: 10, alignItems: 'flex-start' }}>
                                    <View style={{ flex: 1 }}>
                                        <Text numberOfLines={2} style={{ fontFamily: theme.font.semibold, fontSize: 15.5, color: theme.text }}>{l.selectedProductTitle}</Text>
                                        <Text style={{ fontFamily: theme.font.medium, fontSize: 13.5, color: over ? theme.danger : theme.textMuted, marginTop: 2 }}>
                                            {tx('KES {price}{value}{value2}', { price: kes(l.price), value: unit ? ` / ${unit}` : '', value2: Number(l.discount) > 0 ? `  ·  −${kes(l.discount)}` : '' })}
                                            {over ? tx('  ·  only {value}', { value: r ? stockLabel(r, 'unit') : avail }) : ''}
                                        </Text>
                                    </View>
                                    <Text style={{ fontFamily: theme.font.bold, fontSize: 17, color: theme.text }}>{kes(l.calculatedLineAmount)}</Text>
                                </View>
                                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                                    <Tap onPress={() => step(-1)} accessibilityLabel={tx('One less')} style={{ width: 52, height: 48, borderRadius: 14, backgroundColor: theme.surfaceAlt, alignItems: 'center', justifyContent: 'center' }}>
                                        {Number(l.quantity) <= 1 ? <Trash2 size={20} color={theme.danger} /> : <Minus size={22} color={theme.text} strokeWidth={2.6} />}
                                    </Tap>
                                    <Text style={{ minWidth: 56, textAlign: 'center', fontFamily: theme.font.bold, fontSize: 21, color: over ? theme.danger : theme.text }}>{l.quantity}</Text>
                                    <Tap onPress={() => step(1)} accessibilityLabel={tx('One more')} style={{ width: 52, height: 48, borderRadius: 14, backgroundColor: theme.primary, alignItems: 'center', justifyContent: 'center' }}>
                                        <Plus size={22} color="#fff" strokeWidth={2.6} />
                                    </Tap>
                                    <View style={{ flex: 1 }} />
                                    {unit ? (
                                        <View style={{ paddingHorizontal: 12, height: 34, borderRadius: 10, backgroundColor: theme.primarySoft, justifyContent: 'center' }}>
                                            <Text style={{ fontFamily: theme.font.bold, fontSize: 13.5, color: theme.primary }}>{unit}</Text>
                                        </View>
                                    ) : null}
                                </View>
                            </Tap>
                        );
                    })}
                </ScrollView>

                <View style={{ padding: 16, gap: 12, borderTopWidth: 1, borderTopColor: theme.border }}>
                    {regulatedItems?.length ? (
                        <Tap onPress={() => setDetailsOpen(true)} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12, borderRadius: 14, backgroundColor: theme.warningSoft }}>
                            <AlertTriangle size={20} color={theme.warningDark} />
                            <Text style={{ flex: 1, fontFamily: theme.font.semibold, fontSize: 14.5, color: theme.warningDark }}>{tx('{count} prescription item{value}: tap to fill the dispensing details', { count: regulatedItems.length, value: regulatedItems.length === 1 ? '' : 's' })}
                            </Text>
                        </Tap>
                    ) : null}
                    <View style={{ gap: 4 }}>
                        {Number(totals?.totalDiscount) > 0 ? (
                            <View style={{ flexDirection: 'row', gap: 12, justifyContent: 'space-between' }}>
                                <Text style={{ flexShrink: 1, fontFamily: theme.font.medium, fontSize: 14, color: theme.textMuted }}>{tx('Discount')}</Text>
                                <Text style={{ fontFamily: theme.font.semibold, fontSize: 14, color: theme.danger }}>−{kes(totals.totalDiscount)}</Text>
                            </View>
                        ) : null}
                        {delivery?.method === 'DELIVERY' ? (
                            <View style={{ flexDirection: 'row', gap: 12, justifyContent: 'space-between' }}>
                                <Text style={{ flexShrink: 1, fontFamily: theme.font.medium, fontSize: 14, color: theme.textMuted }}>{tx('Delivery')}</Text>
                                <Text style={{ fontFamily: theme.font.semibold, fontSize: 14, color: delivery.option ? theme.text : theme.warningDark }}>
                                    {delivery.option ? kes(totals.shippingCost) : tx('Choose an option')}
                                </Text>
                            </View>
                        ) : null}
                        <View style={{ flexDirection: 'row', gap: 12, justifyContent: 'space-between', alignItems: 'flex-end' }}>
                            <Text style={{ flexShrink: 1, fontFamily: theme.font.bold, fontSize: 16, color: theme.text }}>{tx('Total')}</Text>
                            <Text style={{ fontFamily: theme.font.bold, fontSize: 36, color: theme.text, letterSpacing: -1 }}>
                                <Text style={{ fontSize: 16, color: theme.textMuted }}>{tx('KES')} </Text>{kes(total)}
                            </Text>
                        </View>
                    </View>
                    <Tap
                        onPress={() => setDetailsOpen(true)}
                        style={{ height: 50, borderRadius: 14, borderWidth: 1, borderColor: theme.border, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 }}
                    >
                        <UserRound size={18} color={theme.text} />
                        <Text style={{ fontFamily: theme.font.semibold, fontSize: 14.5, color: theme.text }}>
                            {paymentDetails?.customerName?.trim() ? paymentDetails.customerName : tx('Customer & delivery')}
                            {delivery?.method === 'DELIVERY' ? tx(' · delivery') : ''}
                        </Text>
                    </Tap>
                    {isPaymentSyncing && !methods.length ? (
                        <Text style={{ fontFamily: theme.font.medium, fontSize: 14, color: theme.textMuted, textAlign: 'center' }}>{tx('Loading payment methods…')}</Text>
                    ) : null}
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
                        {methods.map((m: any) => {
                            const key = methodKey(m.title);
                            const blocked = !isOnline && key !== 'CASH';
                            return (
                                <BigButton
                                    key={m.id}
                                    label={String(m.title || '').toLowerCase().replace(/\b\w/g, (c: string) => c.toUpperCase())}
                                    sublabel={blocked ? tx("Needs internet") : key === 'CASH' ? `KES ${kes(total)}` : undefined}
                                    icon={paymentMethodIcon(m.title)}
                                    tone={key === 'CASH' ? 'success' : key === 'MOBILE MONEY' ? 'primary' : 'navy'}
                                    disabled={!cart.length || blocked || isSaving}
                                    onPress={() => openPay(m)}
                                    height={70}
                                    style={{ flexBasis: methods.length > 2 ? '47%' : '100%', flexGrow: 1 }}
                                />
                            );
                        })}
                    </View>
                    <OwnerWalletReminder state={walletReminder} />
                </View>
            </View>

            {/* Pay: keypad per method */}
            <PaySheet
                method={payMethod}
                total={total}
                tendered={tendered}
                setTendered={setTendered}
                paymentDetails={paymentDetails}
                setPaymentDetails={setPaymentDetails}
                isSaving={isSaving}
                isRetrying={isRetryingPayment}
                onClose={() => {
                    setPayMethod(null);
                    if (!isRetryingPayment) setSelectedPaymentMethodId(null);
                }}
                onCharge={() => charge(payMethod)}
            />

            {/* Retry a failed payment: choose the method again */}
            <Sheet visible={retryOpen} onClose={() => setIsBottomSheetVisible(false)} title={tx('Retry payment')} subtitle={tx('The order is saved; choose how the customer pays.')} width={520}>
                <View style={{ gap: 10 }}>
                    {methods.map((m: any) => (
                        <BigButton key={m.id} label={String(m.title || '')} icon={paymentMethodIcon(m.title)} tone="navy" onPress={() => openPay(m)} />
                    ))}
                </View>
            </Sheet>

            {/* Customer, delivery, prescription details: the web flow's own controls */}
            <Sheet
                visible={detailsOpen}
                onClose={() => setDetailsOpen(false)}
                title={tx('Customer & delivery')}
                subtitle={tx('Who is buying, how it reaches them, and prescription details')}
                width={680}
                side
                footer={
                    <View style={{ flexDirection: 'row', gap: 12 }}>
                        <BigButton label={tx('Done')} tone="neutral" onPress={() => setDetailsOpen(false)} flex={1} />
                        <BigButton
                            label={isRetryingPayment ? tx('Retry payment') : tx('Charge KES {total}', { total: kes(total) })}
                            tone="primary"
                            flex={2}
                            loading={isSaving}
                            disabled={!cart.length || !selectedPaymentMethodId}
                            onPress={() => charge(methods.find((m: any) => m.id === selectedPaymentMethodId))}
                        />
                    </View>
                }
            >
                <FulfillmentControls
                    delivery={delivery}
                    destination={destination}
                    setDestination={setDestination}
                    shopCenter={shopCenter}
                    loadDeliveryOptions={loadDeliveryOptions}
                    deliveryOptionsKey={deliveryOptionsKey}
                    deliveryNotReadyHint={deliveryNotReadyHint}
                    paymentMethodsList={methods}
                    selectedPaymentMethodId={selectedPaymentMethodId}
                    setSelectedPaymentMethodId={setSelectedPaymentMethodId}
                    isPaymentSyncing={isPaymentSyncing}
                    paymentDetails={paymentDetails}
                    setPaymentDetails={setPaymentDetails}
                    totals={totals}
                />
                <DispensingPanel items={regulatedItems} value={dispensing} onChange={setDispensing} entityType={user?.entity_type ?? user?.entity?.entity_type} />
            </Sheet>

            {/* Edit one line: unit, quantity, discount */}
            <LineSheet
                line={editLine}
                receipt={editLine ? byId.get(String(editLine.selectedProduct)) : null}
                onClose={() => setEditLineId(null)}
                onUnit={(code) => editLine && handleSetSaleUnit(editLine.id, code)}
                onChange={(updates) => editLine && handleUpdateRow(editLine.id, updates)}
                onRemove={() => {
                    if (editLine) handleDeleteRow(editLine.id);
                    setEditLineId(null);
                }}
            />

            {/* Sale complete */}
            <Sheet visible={!!done} onClose={newSale} title={tx('Sale complete')} subtitle={done?.offline ? tx('Saved on this till · sent when online') : done?.orderNumber ? tx('Order {orderNumber}', { orderNumber: done.orderNumber }) : undefined} width={560}
                footer={
                    <View style={{ flexDirection: 'row', gap: 12 }}>
                        <BigButton label={tx('Print receipt')} icon={Printer} tone="neutral" onPress={reprint} loading={printing} flex={1} />
                        <BigButton label={tx('New sale')} tone="primary" onPress={newSale} flex={1} />
                    </View>
                }
            >
                {done ? (
                    <View style={{ alignItems: 'center', gap: 10, paddingVertical: 10 }}>
                        <CheckCircle2 size={72} color={theme.success} strokeWidth={1.8} />
                        <Text style={{ fontFamily: theme.font.medium, fontSize: 16, color: theme.textMuted }}>{tx('{paymentMethod} · KES {total}', { paymentMethod: done.data.paymentMethod, total: kes(done.data.total) })}
                        </Text>
                        {done.isCash && (done.data.change || 0) > 0 ? (
                            <View style={{ alignItems: 'center', marginTop: 8, padding: 20, borderRadius: 22, backgroundColor: theme.successSoft, alignSelf: 'stretch' }}>
                                <Label>{tx('Change to give')}</Label>
                                <Text style={{ fontFamily: theme.font.bold, fontSize: 58, color: theme.successDark, letterSpacing: -2 }}>{kes(done.data.change)}</Text>
                                <Text style={{ fontFamily: theme.font.medium, fontSize: 15, color: theme.successDark }}>{tx('from KES {tendered}', { tendered: kes(done.data.tendered) })}</Text>
                            </View>
                        ) : (
                            <Text style={{ fontFamily: theme.font.bold, fontSize: 44, color: theme.text, letterSpacing: -1.5 }}>{tx('KES {total}', { total: kes(done.data.total) })}</Text>
                        )}
                    </View>
                ) : null}
            </Sheet>

            <UniversalScannerModal
                visible={isScannerOpen}
                onClose={() => setIsScannerOpen(false)}
                onBarcodeScanned={(code: string) => {
                    const prod = findByCode(code.trim());
                    if (prod) add(prod);
                    else handleBarcodeScannedContinuously(code);
                }}
                lookup={(code: string) => {
                    const hit = findByCode(code);
                    return hit ? { title: String(hit.title || code) } : null;
                }}
            />
            <ApiErrorModal visible={!!errorMessage} message={errorMessage} errors={[]} onClose={() => setErrorMessage(null)} />
            <PaymentStatusModal visible={!!wsStatus} status={wsStatus} description={wsDescription} onClose={resetWsState} onSuccess={handlePaymentSuccess} onRetry={handleRetryPayment} />
        </View>
    );
}

// =====================================================================
// PaySheet: cash (given + change), mobile money (number), credit (who, when), others
// =====================================================================
function PaySheet({
    method, total, tendered, setTendered, paymentDetails, setPaymentDetails, isSaving, isRetrying, onClose, onCharge,
}: {
    method: any;
    total: number;
    tendered: string;
    setTendered: (v: string) => void;
    paymentDetails: any;
    setPaymentDetails: (fn: any) => void;
    isSaving: boolean;
    isRetrying: boolean;
    onClose: () => void;
    onCharge: () => void;
}) {
    const { theme } = useAuth();
    const key = methodKey(method?.title);
    const given = tendered ? Number(tendered) : 0;
    const change = given - total;
    const quick = useMemo(() => {
        const steps = [50, 100, 200, 500, 1000];
        const out = new Set<number>();
        steps.forEach((s) => {
            const v = Math.ceil(total / s) * s;
            if (v > total) out.add(v);
        });
        return [...out].sort((a, b) => a - b).slice(0, 4);
    }, [total]);
    const phone = String(paymentDetails?.mobileMoneyNumber || '');
    const phoneOk = phone.replace(/\D/g, '').length >= 9;
    const setDetail = (patch: any) => setPaymentDetails((prev: any) => ({ ...prev, ...patch }));
    const creditOk = !!paymentDetails?.customerName?.trim() && !!paymentDetails?.customerPhone?.trim() && !!paymentDetails?.dueDate;

    const canCharge =
        !isSaving &&
        (key === 'CASH' ? !tendered || given >= total : key === 'MOBILE MONEY' ? phoneOk : key === 'CREDIT' && !isRetrying ? creditOk : true);
    const title = String(method?.title || '').toLowerCase().replace(/\b\w/g, (c: string) => c.toUpperCase());

    const field = { height: 58, borderRadius: 16, borderWidth: 1.5, borderColor: theme.border, paddingHorizontal: 16, fontFamily: theme.font.semibold, fontSize: 18, color: theme.text, backgroundColor: theme.panel, outlineStyle: 'none' } as any;

    return (
        <Sheet
            visible={!!method}
            onClose={onClose}
            title={isRetrying ? tx('Retry · {title}', { title }) : title}
            subtitle={tx('To pay: KES {total}', { total: kes(total) })}
            width={key === 'CASH' || key === 'MOBILE MONEY' ? 560 : 600}
            footer={
                <BigButton
                    label={key === 'CASH' ? (change > 0 ? tx('Charge · change {change}', { change: kes(change) }) : tx('Charge exact cash')) : key === 'MOBILE MONEY' ? tx('Send payment request') : tx('Charge KES {total}', { total: kes(total) })}
                    tone="success"
                    height={72}
                    loading={isSaving}
                    disabled={!canCharge}
                    onPress={onCharge}
                />
            }
        >
            {key === 'CASH' ? (
                <>
                    <View style={{ flexDirection: 'row', gap: 14 }}>
                        <View style={{ flex: 1, padding: 16, borderRadius: 18, backgroundColor: theme.panel, borderWidth: 1, borderColor: theme.border }}>
                            <Label>{tx('Cash given')}</Label>
                            <Text style={{ fontFamily: theme.font.bold, fontSize: 34, color: tendered ? theme.text : theme.textMuted, letterSpacing: -1 }}>{tendered ? kes(given) : kes(total)}</Text>
                        </View>
                        <View style={{ flex: 1, padding: 16, borderRadius: 18, backgroundColor: change >= 0 ? theme.successSoft : theme.dangerSoft }}>
                            <Label>{change >= 0 || !tendered ? tx('Change') : tx('Still to pay')}</Label>
                            <Text style={{ fontFamily: theme.font.bold, fontSize: 34, color: change >= 0 || !tendered ? theme.successDark : theme.danger, letterSpacing: -1 }}>
                                {tendered ? kes(Math.abs(change)) : '0.00'}
                            </Text>
                        </View>
                    </View>
                    <View style={{ flexDirection: 'row', gap: 10 }}>
                        <Tap onPress={() => setTendered('')} style={{ flex: 1, height: 54, borderRadius: 14, backgroundColor: !tendered ? theme.navy : theme.surfaceAlt, alignItems: 'center', justifyContent: 'center' }}>
                            <Text style={{ fontFamily: theme.font.bold, fontSize: 15, color: !tendered ? '#fff' : theme.text }}>{tx('Exact')}</Text>
                        </Tap>
                        {quick.map((v) => (
                            <Tap key={v} onPress={() => setTendered(String(v))} style={{ flex: 1, height: 54, borderRadius: 14, backgroundColor: given === v ? theme.navy : theme.surfaceAlt, alignItems: 'center', justifyContent: 'center' }}>
                                <Text style={{ fontFamily: theme.font.bold, fontSize: 15, color: given === v ? '#fff' : theme.text }}>{v.toLocaleString('en-KE')}</Text>
                            </Tap>
                        ))}
                    </View>
                    <Keypad value={tendered} onChange={setTendered} decimals />
                </>
            ) : key === 'MOBILE MONEY' ? (
                <>
                    <Text style={{ fontFamily: theme.font.medium, fontSize: 14, color: theme.textMuted }}>
                        {tx('The customer gets a payment prompt on this phone. The sale completes when they approve it.')}
                    </Text>
                    <View style={{ height: 70, borderRadius: 18, borderWidth: 2, borderColor: phoneOk ? theme.primary : theme.border, backgroundColor: theme.panel, justifyContent: 'center', paddingHorizontal: 20 }}>
                        <Text style={{ fontFamily: theme.font.bold, fontSize: 30, color: phone ? theme.text : theme.textMuted, letterSpacing: 2 }}>{phone || tx('07XX XXX XXX')}</Text>
                    </View>
                    <Keypad value={phone} onChange={(v) => setDetail({ mobileMoneyNumber: v })} decimals={false} phone maxLength={13} />
                </>
            ) : key === 'CREDIT' && !isRetrying ? (
                <>
                    <Text style={{ fontFamily: theme.font.medium, fontSize: 14, color: theme.textMuted }}>{tx('Who owes the money, how to reach them, and when it is due.')}</Text>
                    <Label>{tx('Customer name')}</Label>
                    <TextInput value={paymentDetails?.customerName || ''} onChangeText={(t) => setDetail({ customerName: t })} placeholder={tx('Full name')} placeholderTextColor={theme.textMuted} style={field} />
                    <Label>{tx('Customer phone')}</Label>
                    <TextInput value={paymentDetails?.customerPhone || ''} onChangeText={(t) => setDetail({ customerPhone: t })} placeholder={tx('07XX XXX XXX')} keyboardType="phone-pad" placeholderTextColor={theme.textMuted} style={field} />
                    <Label>{tx('Due')}</Label>
                    <Segments
                        options={[7, 14, 30, 60].map((d) => ({ value: addDays(d), label: tx("{d} days", { d }) }))}
                        value={paymentDetails?.dueDate}
                        onChange={(dueDate) => setDetail({ dueDate })}
                    />
                    <Text style={{ fontFamily: theme.font.medium, fontSize: 14, color: theme.textMuted }}>{tx('Due on {value}', { value: paymentDetails?.dueDate || '—' })}</Text>
                </>
            ) : (
                <Text style={{ fontFamily: theme.font.medium, fontSize: 16, color: theme.text }}>
                    {tx('Take KES {total} by {title}, then charge to record the sale.', { total: kes(total), title: title.toLowerCase() })}
                </Text>
            )}
        </Sheet>
    );
}

// =====================================================================
// LineSheet: the unit it's sold in, quantity and discount by keypad, remove
// =====================================================================
function LineSheet({
    line, receipt, onClose, onUnit, onChange, onRemove,
}: {
    line: any;
    receipt: any;
    onClose: () => void;
    onUnit: (code: string) => void;
    onChange: (updates: any) => void;
    onRemove: () => void;
}) {
    const { theme } = useAuth();
    const [field, setField] = useState<'qty' | 'discount'>('qty');
    const [qty, setQty] = useState('');
    const [discount, setDiscount] = useState('');

    useEffect(() => {
        if (!line) return;
        setField('qty');
        setQty(String(line.quantity ?? ''));
        setDiscount(Number(line.discount) > 0 ? String(line.discount) : '');
    }, [line?.id]); // eslint-disable-line react-hooks/exhaustive-deps

    // The unit changes reset the quantity to 1 (hooks/useCreateOrder): follow it.
    useEffect(() => {
        if (line) setQty(String(line.quantity ?? ''));
    }, [line?.unitCode, line?.saleUnit]); // eslint-disable-line react-hooks/exhaustive-deps

    if (!line) return <Sheet visible={false} onClose={onClose} title="">{null}</Sheet>;

    const rungs = receipt ? sellRungs(receipt) : [];
    const stockCode = receipt ? stockRung(receipt)?.code : null;
    const canPart = !!receipt && sellsInParts(receipt);
    const current = line.unitCode || (line.saleUnit === 'PART' ? 'PART' : stockCode || 'FULL');
    const unitOptions: { value: string; label: string }[] =
        rungs.length > 1
            ? rungs.map((r: any) => ({ value: r.code === stockCode ? 'FULL' : r.code, label: r.name }))
            : canPart
                ? [{ value: 'FULL', label: tx('Whole') }, { value: 'PART', label: tx('By {partLabel}', { partLabel: partLabel(receipt) }) }]
                : [];
    const unitValue = rungs.length > 1 ? (current === stockCode ? 'FULL' : current) : line.saleUnit === 'PART' ? 'PART' : 'FULL';

    const apply = () => {
        const q = parseFloat(qty) || 0;
        const d = parseFloat(discount) || 0;
        if (q <= 0) onRemove();
        else onChange({ quantity: line.saleUnit === 'PART' ? q : Math.round(q), discount: Math.max(0, d) });
        onClose();
    };

    const box = (k: 'qty' | 'discount', label: string, value: string, placeholder: string) => (
        <Tap
            onPress={() => setField(k)}
            style={{ flex: 1, padding: 14, borderRadius: 18, borderWidth: 2, borderColor: field === k ? theme.primary : theme.border, backgroundColor: theme.panel }}
        >
            <Label>{label}</Label>
            <Text style={{ fontFamily: theme.font.bold, fontSize: 30, color: value ? theme.text : theme.textMuted, letterSpacing: -0.5 }}>{value || placeholder}</Text>
        </Tap>
    );

    return (
        <Sheet
            visible={!!line}
            onClose={onClose}
            title={line.selectedProductTitle || tx('Item')}
            subtitle={receipt ? tx('{stockLabel} in stock', { stockLabel: stockLabel(receipt, 'unit') }) : undefined}
            width={560}
            footer={
                <View style={{ flexDirection: 'row', gap: 12 }}>
                    <BigButton label={tx('Remove')} icon={Trash2} tone="neutral" onPress={onRemove} flex={1} />
                    <BigButton label={tx('Done')} tone="primary" onPress={apply} flex={2} />
                </View>
            }
        >
            {unitOptions.length ? (
                <>
                    <Label>{tx('Sold by')}</Label>
                    <Segments options={unitOptions} value={unitValue} onChange={(v) => onUnit(String(v))} />
                </>
            ) : null}
            <View style={{ flexDirection: 'row', gap: 12 }}>
                {box('qty', line.saleUnit === 'PART' ? tx("Quantity ({value})", { value: partLabel(receipt) }) : 'Quantity', qty, '0')}
                {box('discount', tx("Discount KES"), discount, '0.00')}
            </View>
            <Keypad
                value={field === 'qty' ? qty : discount}
                onChange={field === 'qty' ? setQty : setDiscount}
                decimals={field === 'discount' || line.saleUnit === 'PART'}
            />
        </Sheet>
    );
}
