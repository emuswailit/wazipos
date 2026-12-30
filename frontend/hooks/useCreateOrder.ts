// hooks/useCreateOrder.ts

import { businessOutOfTokens, canWorkOffline } from '@/utils/offlineGuard';
import { rungTerms } from '@/utils/units';
import { groupBySku, splitAcrossLines } from '@/utils/skuGroups';
import shopGuardApi from '@/api/shopGuardApi';
import retailersApi from '@/api/retailersApi';
import { useAuth } from '@/context/AuthContext';
import { useInventorySync } from '@/context/InventorySyncContext';
import { useNetworkStatus } from '@/context/NetworkMonitorContext';
import { useStaffPaymentMethods } from '@/hooks/useStaffPaymentMethods';
import { storageService } from '@/components/retailers/customerOrders/storageService';
import { RetailerReceipt } from '@/databases/types';
import { useApi } from '@/hooks/useApi';
import deliveriesApi from '@/api/deliveriesApi';
import { useStaffDelivery } from '@/components/deliveries/StaffDeliveryPlanner';
import type { LatLng } from '@/components/common/locationPinShared';
import { SaleUnit, partLabel, sellsInParts } from '@/utils/parts';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Platform } from 'react-native';
import { t } from '@/utils/i18n';

interface OrderLineItem {
    id: string; selectedProduct: string | null; selectedProductTitle: string;
    quantity: number; price: number; discount: number; searchQuery: string; isDropdownOpen: boolean; calculatedLineAmount: number;
    /** Whole units (default) or parts — tots, kg, pieces (utils/parts.ts). quantity is then in parts. */
    saleUnit?: SaleUnit;
    /** Sold in a unit of the product's ladder (utils/units.ts): its code, and how many stock
     *  units (FULL) or base units (PART) one of it is. quantity/price are per that unit. */
    unitCode?: string | null;
    unitRatio?: number;
}

const formatPhoneForJamboPay = (phone: string) => {
    if (!phone) return '';
    let clean = phone.replace(/\D/g, '');
    if (clean.startsWith('0')) return '254' + clean.slice(1);
    if (clean.startsWith('254')) return clean;
    if (clean.startsWith('7') || clean.startsWith('1')) return '254' + clean;
    return clean;
};

// Offline orders are saved via storageService.addPendingOrder; anything left under the old
// 'wazipos_offline_customer_orders' key is migrated by services/customerOrderUploader.ts.

/** What to take off the device's stock for a line (whole units or parts). */
function toDeduction(item: any) {
    const qty = Number(item.quantity || 1) * (Number(item.unitRatio) || 1);
    return item.saleUnit === 'PART'
        ? { retailer_receipt: String(item.selectedProduct), purchased_quantity: 0, sale_unit: 'PART' as SaleUnit, part_quantity: qty }
        : { retailer_receipt: String(item.selectedProduct), purchased_quantity: qty };
}

/** Local stock to take for a line: a SKU row's whole units are split across its lines (expiring first). */
function toDeductions(item: any, rows: any[]): ReturnType<typeof toDeduction>[] {
    if (item.saleUnit !== 'PART' && item.sku) {
        const row = rows.find((r) => String(r?.sku ?? '') === String(item.sku));
        if (row) return splitAcrossLines(row, Number(item.quantity || 1) * (Number(item.unitRatio) || 1));
    }
    return [toDeduction(item)];
}

/** One line for CreateCustomerOrder: the line discount is sent per unit (the server multiplies by quantity). */
function toOrderItem(item: any) {
    // A unit of the ladder (carton, strip…): quantities in stock terms, price per stock unit.
    const ratio = Number(item.unitRatio) || 1;
    const qty = Number(item.quantity || 1) * ratio;
    if (item.saleUnit === 'PART') {
        // Parts: the server prices the line from the receipt's part price.
        return {
            retailer_receipt: String(item.selectedProduct),
            // The server pours parts from the SKU's open unit (products/skus.open_line).
            ...(item.sku ? { sku: String(item.sku) } : {}),
            sale_unit: 'PART',
            part_quantity: qty,
            purchased_quantity: 0,
            unit_selling_price: Number(item.price || 0),
            final_unit_selling_price: Number(item.price || 0),
            item_discount: qty > 0 ? Number(item.discount || 0) / qty : 0,
        };
    }
    return {
        retailer_receipt: String(item.selectedProduct),
        // A SKU row: the server splits the quantity across the SKU's lines (expiring first).
        ...(item.sku ? { sku: String(item.sku), split_by_sku: true } : {}),
        purchased_quantity: qty,
        unit_selling_price: Number(item.price || 0) / ratio,
        final_unit_selling_price: Number(item.price || 0) / ratio,
        item_discount: qty > 0 ? Number(item.discount || 0) / qty : 0,
        ...(item.unitCode ? { issued_unit: item.unitCode } : {}),
    };
}

export interface DispensingDetails {
    buyer_name: string;
    buyer_phone: string;
    buyer_id_number: string;
    prescriber_name: string;
    prescriber_reg_no: string;
    prescription_ref: string;
    species: string;
    purpose: string;
}
export const EMPTY_DISPENSING: DispensingDetails = {
    buyer_name: '', buyer_phone: '', buyer_id_number: '', prescriber_name: '', prescriber_reg_no: '', prescription_ref: '', species: '', purpose: '',
};

export function useCreateOrder() {
    const { user, token } = useAuth();
    const { isOnline } = useNetworkStatus();
    const { retailerReceipts: stockLines, triggerManualFetch, deductLocalInventory } = useInventorySync();
    // One row per SKU (utils/skuGroups.ts); lines without a SKU yet stay as they are.
    const retailerReceipts = useMemo(() => groupBySku(stockLines), [stockLines]);
    const { paymentMethodsList, isPaymentSyncing } = useStaffPaymentMethods();

    const submitApi = useApi(retailersApi.retailStaffAction);

    const [lineItems, setLineItems] = useState<OrderLineItem[]>(() => [
        { id: '1', selectedProduct: null, selectedProductTitle: '', quantity: 1, price: 0, discount: 0, searchQuery: '', isDropdownOpen: false, calculatedLineAmount: 0 },
    ]);
    const [errorMessage, setErrorMessage] = useState<string | null>(null);
    const [successMessage, setSuccessMessage] = useState<string | null>(null);
    const [isSaving, setIsSaving] = useState(false);
    /** The last order saved (server's, or the offline record): for the receipt. */
    const [lastOrder, setLastOrder] = useState<any>(null);

    const [isRetryingPayment, setIsRetryingPayment] = useState(false);
    const [orderToRetry, setOrderToRetry] = useState<any>(null);
    const wsRef = useRef<WebSocket | null>(null);
    const [wsStatus, setWsStatus] = useState<string | null>(null);
    const [wsDescription, setWsDescription] = useState<string | null>(null);

    const pendingOrderItemsRef = useRef<{ retailer_receipt: string; purchased_quantity: number; sale_unit?: SaleUnit; part_quantity?: number }[]>([]);

    // Local calendar date (toISOString() is UTC, which is "yesterday" in Nairobi before 3am).
    const getTodayString = () => {
        const d = new Date();
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    };
    // Fulfilment: the customer takes it now / collects it, or one of the shop's
    // priced deliveries to where the customer is (pinned on the map).
    const delivery = useStaffDelivery();
    const [destination, setDestination] = useState<LatLng | null>(null);
    const entityId = String((user as any)?.entity_id || (user as any)?.entity || '');
    const shopCenter = useMemo<LatLng | null>(() => {
        const lat = Number((user as any)?.entity_latitude);
        const lng = Number((user as any)?.entity_longitude);
        return Number.isFinite(lat) && Number.isFinite(lng) && (lat !== 0 || lng !== 0) ? { latitude: lat, longitude: lng } : null;
    }, [user]);

    const [selectedPaymentMethodId, setSelectedPaymentMethodId] = useState<string | null>(null);
    const [isBottomSheetVisible, setIsBottomSheetVisible] = useState(false);
    const [isScannerOpen, setIsScannerOpen] = useState(false);
    const [paymentDetails, setPaymentDetails] = useState({ mobileMoneyNumber: '', customerName: '', customerPhone: '', dueDate: getTodayString() });
    // Prescription-only / controlled items (pharmacies, agrovets): who buys, on whose prescription.
    const [dispensing, setDispensing] = useState<DispensingDetails>(EMPTY_DISPENSING);

    /**
     * Store an order in the Customer Orders store (same place on web and native):
     *  - a server order (synced) is merged in as the server's version;
     *  - an offline order is saved as pending and uploaded later by
     *    uploadPendingCustomerOrders() (its record carries `upload_payload`).
     */
    const saveOrderLocally = async (orderRecord: any) => {
        try {
            const isSynced = orderRecord?.synced === true || String(orderRecord?.synced).toUpperCase() === 'TRUE';
            if (isSynced) {
                await storageService.syncIncomingOrders([orderRecord], { snapshot: false });
            } else {
                await storageService.addPendingOrder(orderRecord);
            }
        } catch (e) {
            console.error("Failed to save order locally:", e);
        }
    };

    const processedLineItems = useMemo(() => {
        return lineItems.map(item => {
            const quantity = Number(item.quantity) || 0;
            const price = Number(item.price) || 0;
            const discount = Number(item.discount) || 0;
            return { ...item, calculatedLineAmount: Math.max(0, (price * quantity) - discount) };
        });
    }, [lineItems]);

    /** Lines that need prescription details (supply_class POM / CONTROLLED). */
    const regulatedItems = useMemo(
        () =>
            processedLineItems
                .map((l: any) => ({ l, row: retailerReceipts.find((r: any) => String(r.remote_id ?? r.remote_key ?? '') === String(l.selectedProduct)) as any }))
                .filter(({ row }) => ['POM', 'CONTROLLED'].includes(String(row?.supply_class || '')))
                .map(({ l, row }) => ({
                    title: String(row?.title || l.selectedProductTitle || 'Item'),
                    supply_class: String(row?.supply_class) as 'POM' | 'CONTROLLED',
                    withdrawal: (row?.withdrawal as string | null) || null,
                })),
        [processedLineItems, retailerReceipts],
    );

    const subtotal = useMemo(() => {
        let total = 0;
        processedLineItems.forEach(item => total += (item.price * item.quantity));
        return total;
    }, [processedLineItems]);

    const totalDiscount = useMemo(() => {
        let total = 0;
        processedLineItems.forEach(item => total += item.discount);
        return total;
    }, [processedLineItems]);

    const subtotalRef = useRef(subtotal);
    const totalDiscountRef = useRef(totalDiscount);
    useEffect(() => {
        subtotalRef.current = subtotal;
        totalDiscountRef.current = totalDiscount;
    }, [subtotal, totalDiscount]);

    // Delivery options for the current lines + pinned destination.
    const pricedLines = useMemo(
        () => processedLineItems
            .filter((i) => i.selectedProduct && Number(i.quantity) > 0)
            .map((i) => ({ retailer_receipt: String(i.selectedProduct), purchased_quantity: i.saleUnit === 'PART' ? 1 : Number(i.quantity) || 1 })),
        [processedLineItems]
    );
    const deliveryOptionsKey = `${destination ? `${destination.latitude.toFixed(5)},${destination.longitude.toFixed(5)}` : ''}|${pricedLines.map((l) => `${l.retailer_receipt}x${l.purchased_quantity}`).join(',')}`;
    const loadDeliveryOptions = useMemo(
        () => destination && pricedLines.length && entityId
            ? () => deliveriesApi.getCustomerDeliveryOptions({
                entity: entityId,
                destination_latitude: destination.latitude,
                destination_longitude: destination.longitude,
                order_items: pricedLines,
            })
            : null,
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [deliveryOptionsKey, entityId]
    );
    const deliveryNotReadyHint = !pricedLines.length ? t('Add items to price delivery.') : t('Pin the customer\'s location to see delivery options.');

    const totals = useMemo(() => {
        const shipping = delivery.fee;
        const finalTotal = Math.max(0, subtotal - totalDiscount) + shipping;
        return { subtotal: Math.max(0, subtotal - totalDiscount), shippingCost: shipping, total: finalTotal, totalDiscount };
    }, [subtotal, totalDiscount, delivery.fee]);

    const isBlankRowPresent = useMemo(() => lineItems.some(item => !item.selectedProduct), [lineItems]);

    const connectOrderWebSocket = useCallback((referenceNumber: string) => {
        if (!token || !referenceNumber) return;
        if (wsRef.current) wsRef.current.close();

        const wsUrl = `wss://api.wazipos.co.ke/ws/retailers/orders/payment/${referenceNumber}/?token=${token}`;
        const ws = new WebSocket(wsUrl);
        wsRef.current = ws;

        ws.onopen = () => console.log("✅ WS CONNECTED for order:", referenceNumber);
        ws.onmessage = (event) => {
            try {
                const data = JSON.parse(event.data);
                if (data.payment) {
                    setWsStatus(data.payment.status);
                    setWsDescription(data.payment.description || 'Processing...');
                    if (data.payment.status === 'FAILED') setIsRetryingPayment(true);
                }
            } catch (err) { console.error(err); }
        };
        ws.onclose = () => console.log("🔌 WS CLOSED");
        ws.onerror = () => {
            setWsStatus('ERROR');
            setWsDescription(t("Connection error occurred."));
        };
    }, [token]);

    useEffect(() => {
        if (wsStatus === 'SUCCESS' && pendingOrderItemsRef.current.length > 0) {
            deductLocalInventory(pendingOrderItemsRef.current);
            pendingOrderItemsRef.current = [];
            triggerManualFetch();
        }
    }, [wsStatus, deductLocalInventory, triggerManualFetch]);

    useEffect(() => {
        return () => { if (wsRef.current) wsRef.current.close(); };
    }, []);

    const resetWsState = () => {
        setWsStatus(null);
        setWsDescription(null);
    };

    const handleRetryPayment = () => {
        setIsRetryingPayment(true);
        setSelectedPaymentMethodId(null);
        setIsBottomSheetVisible(true);
        resetWsState();
    };

    const handlePaymentSuccess = useCallback(() => {
        setLineItems([{ id: '1', selectedProduct: null, selectedProductTitle: '', quantity: 1, price: 0, discount: 0, searchQuery: '', isDropdownOpen: false, calculatedLineAmount: 0 }]); setDispensing(EMPTY_DISPENSING);
        setPaymentDetails({ mobileMoneyNumber: '', customerName: '', customerPhone: '', dueDate: getTodayString() });
        setSelectedPaymentMethodId(null);
        setOrderToRetry(null);
        setIsRetryingPayment(false);
        delivery.reset();
        setDestination(null);
        resetWsState();
        setSuccessMessage(t('Payment successful!'));
    }, [delivery.reset]);

    const handleUpdateRow = useCallback((id: string, updates: Partial<OrderLineItem>) => {
        setLineItems((prev) => prev.map((item) => item.id === id ? { ...item, ...updates } : item));
    }, []);

    const handleSelectProduct = useCallback((id: string, prod: RetailerReceipt) => {
        const receiptId = prod?.remote_id ?? prod?.remote_key ?? '';
        const productSellingPrice = Number(prod?.unit_selling_price ?? (prod as any)?.price ?? 0);
        setLineItems((prev) => prev.map((item) => item.id === id ? { ...item, selectedProduct: receiptId ? String(receiptId) : null, sku: (prod as any)?.sku ?? null, selectedProductTitle: prod?.title || '', searchQuery: prod?.title || '', price: productSellingPrice, quantity: 1, discount: 0, isDropdownOpen: false, saleUnit: 'FULL' as SaleUnit } : item));
    }, []);

    /** Switch a line between whole units and parts; the price follows the receipt. */
    const handleSetSaleUnit = useCallback((id: string, unit: SaleUnit | string) => {
        setLineItems((prev) => prev.map((item) => {
            if (item.id !== id) return item;
            const receipt: any = retailerReceipts.find((r) => String(r.remote_id ?? (r as any).remote_key ?? '') === String(item.selectedProduct));
            if (!receipt) return item;
            // A unit of the product's ladder (tot, bottle, carton; kg, bag; tablet, strip, box).
            if (unit !== 'FULL' && unit !== 'PART') {
                const { mode, ratio, rung } = rungTerms(receipt, unit);
                if (!rung) return item;
                const price = Number(rung.price ?? 0);
                if (mode === 'PART' && !(price > 0)) {
                    setErrorMessage(t('Set a price per {name} for {title} (Items & prices) before selling it by the {name}.', { name: rung.name, title: receipt.title }));
                    return item;
                }
                return { ...item, saleUnit: mode, unitCode: rung.code, unitRatio: ratio, price: price > 0 ? price : Number(receipt.unit_selling_price ?? 0) * ratio, quantity: 1, discount: 0 };
            }
            if (unit === 'PART') {
                if (!sellsInParts(receipt)) return item;
                const partPrice = Number(receipt.part_selling_price) || 0;
                if (partPrice <= 0) {
                    setErrorMessage(t('Set a price per {partLabel} for {title} in Inventory before selling it in parts.', { partLabel: partLabel(receipt), title: receipt.title }));
                    return item;
                }
                return { ...item, saleUnit: 'PART', unitCode: null, unitRatio: 1, price: partPrice, quantity: 1, discount: 0 };
            }
            return { ...item, saleUnit: 'FULL', unitCode: null, unitRatio: 1, price: Number(receipt.unit_selling_price ?? 0), quantity: 1, discount: 0 };
        }));
    }, [retailerReceipts]);

    const handleAddRow = useCallback(() => {
        setLineItems((prev) => [...prev, { id: Date.now().toString(), selectedProduct: null, selectedProductTitle: '', quantity: 1, price: 0, discount: 0, searchQuery: '', isDropdownOpen: false, calculatedLineAmount: 0 }]);
    }, []);

    const handleDeleteRow = useCallback((id: string) => { setLineItems((prev) => prev.filter((i) => i.id !== id)); }, []);

    /** Add a product as a line, or one more of it if it is already on the sale (whole units). */
    const handleAddProduct = useCallback((prod: RetailerReceipt) => {
        const receiptId = String(prod.remote_id ?? prod.remote_key ?? '');
        if (!receiptId) return;
        const price = Number(prod.unit_selling_price ?? (prod as any)?.price ?? 0);
        setLineItems((prev) => {
            const idx = prev.findIndex((item) => item.selectedProduct === receiptId && item.saleUnit !== 'PART');
            if (idx !== -1) {
                return prev.map((item, i) => i === idx ? { ...item, quantity: item.quantity + 1 } : item);
            }
            const row: OrderLineItem = { id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, selectedProduct: receiptId, sku: (prod as any)?.sku ?? null, selectedProductTitle: prod.title || '', quantity: 1, price, discount: 0, searchQuery: prod.title || '', isDropdownOpen: false, calculatedLineAmount: price } as any;
            const onlyBlankRow = prev.length === 1 && prev[0].selectedProduct === null;
            return onlyBlankRow ? [row] : [...prev, row];
        });
    }, []);

    // Each scan adds the matching receipt as a line, or bumps its quantity if already present.
    const handleBarcodeScannedContinuously = useCallback((barcode: string) => {
        const code = barcode.trim();
        if (!code) return;
        const prod = retailerReceipts.find((r) => r.bar_code === code);
        if (!prod) {
            // Not in this shop's stock: logged for the owner (shop guard), never blocks the till.
            shopGuardApi.logUnknownScan(code, 'POS').catch(() => undefined);
            return;
        }
        handleAddProduct(prod);
    }, [retailerReceipts, handleAddProduct]);

    /** Start over: no lines, no payment details (the console's Clear button). */
    const handleClearSale = useCallback(() => {
        setLineItems([{ id: '1', selectedProduct: null, selectedProductTitle: '', quantity: 1, price: 0, discount: 0, searchQuery: '', isDropdownOpen: false, calculatedLineAmount: 0 }]);
        setDispensing(EMPTY_DISPENSING);
        setPaymentDetails({ mobileMoneyNumber: '', customerName: '', customerPhone: '', dueDate: getTodayString() });
        setSelectedPaymentMethodId(null);
        delivery.reset();
        setDestination(null);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [delivery.reset]);

    const handleSearchFocused = useCallback((focusedRowId: string) => {
        setLineItems((prev) => prev.map((row) => {
            if (row.id !== focusedRowId && row.isDropdownOpen) return { ...row, isDropdownOpen: false };
            return row;
        }));
    }, []);

    const handleSaveOrder = useCallback(async () => {
        setErrorMessage(null);
        setSuccessMessage(null);

        const currentMethod = paymentMethodsList.find(m => m.id === selectedPaymentMethodId);
        if (!selectedPaymentMethodId || !currentMethod) {
            setErrorMessage(t('Please select a payment method.'));
            return;
        }

        const methodTitle = currentMethod?.title?.toUpperCase() || '';
        const isMobileMoney = methodTitle === 'MOBILE MONEY';
        // Offline, only CASH sales are taken (saved on this device, synced when back online).
        const isOfflineAllowed = methodTitle === 'CASH';
        // Out of WaziPOS tokens: staff devices stop; the admin's device and the shop desktop keep
        // CASH sales on the device, sent (free) once tokens are bought (utils/offlineGuard).
        const tokens = isOnline && !isRetryingPayment ? await businessOutOfTokens(user) : { out: false, reason: null };
        const saveLocal = !isOnline || tokens.out;

        if (tokens.out) {
            const allowed = await canWorkOffline(user);
            if (!allowed.ok) {
                setErrorMessage(tokens.reason);
                return;
            }
            if (regulatedItems.length || !isOfflineAllowed) {
                setErrorMessage(t('This business is out of WaziPOS tokens: only CASH sales (no prescription-only or controlled items) can be kept on this device until tokens are bought.'));
                return;
            }
        }

        if (regulatedItems.length && !isOnline) {
            setErrorMessage(t('Prescription-only and controlled items can\'t be sold offline — they go in the dispensing register. Connect and try again.'));
            return;
        }

        if (!isOnline && !isOfflineAllowed) {
            setErrorMessage(t('You\'re offline: only CASH sales can be saved now. They sync automatically when the connection is back.'));
            return;
        }
        // Offline only on the admin's device or the shop desktop, for businesses that keep stock,
        // and for at most a day (utils/offlineGuard).
        if (!isOnline) {
            const allowed = await canWorkOffline(user);
            if (!allowed.ok) {
                setErrorMessage(allowed.reason);
                return;
            }
        }

        // Credit sales need to know who owes the money, how to reach them, and when it's due.
        if (methodTitle === 'CREDIT' && !isRetryingPayment) {
            const missing: string[] = [];
            if (!paymentDetails?.customerName?.trim()) missing.push('customer name');
            if (!paymentDetails?.customerPhone?.trim()) missing.push('customer phone');
            if (!paymentDetails?.dueDate) missing.push('due date');
            if (missing.length) {
                setErrorMessage(t('Credit orders need a {missing}.', { missing: missing.join(', ') }));
                return;
            }
            if (paymentDetails.dueDate < getTodayString()) {
                setErrorMessage(t('The due date can\'t be in the past.'));
                return;
            }
        }

        const wantsDelivery = delivery.method === 'DELIVERY' && !isRetryingPayment;
        if (wantsDelivery) {
            if (!isOnline) {
                setErrorMessage(t('Delivery needs an internet connection (it is priced by the server). Switch to pickup or reconnect.'));
                return;
            }
            if (saveLocal) {
                setErrorMessage(t('Delivery waits until the business buys WaziPOS tokens. Switch to pickup.'));
                return;
            }
            if (!destination) {
                setErrorMessage(t('Pin the customer\'s location for delivery.'));
                return;
            }
            if (!delivery.option) {
                setErrorMessage(t('Choose a delivery option.'));
                return;
            }
            if (!paymentDetails?.customerPhone?.trim()) {
                setErrorMessage(t('Enter the customer\'s phone for the delivery.'));
                return;
            }
        }

        setIsSaving(true);

        try {
            const momoNumber = formatPhoneForJamboPay(paymentDetails?.mobileMoneyNumber || '');

            if (saveLocal && isOfflineAllowed) {
                const itemsToDeduct = processedLineItems
                    .filter(item => item.selectedProduct)
                    .flatMap((item: any) => toDeductions(item, retailerReceipts));

                const draftId = `draft-${Date.now()}`;
                const nowIso = new Date().toISOString();
                const lines = processedLineItems.filter((item: any) => item.selectedProduct);

                // Exactly what the online path sends, so the uploader can send it unchanged.
                const uploadPayload = {
                    draft_id: draftId,
                    // Made offline: free of tokens; the server takes it only from the business admin.
                    offline: true,
                    // When: employees' sales are taken only if made while the business was out of tokens.
                    made_at: nowIso,
                    customer_name: paymentDetails?.customerName || 'Walk-in Customer',
                    customer_phone: paymentDetails?.customerPhone || momoNumber || '',
                    credit_due_date: null, // offline sales are CASH only
                    payment_method: selectedPaymentMethodId,
                    payment_account_number: momoNumber,
                    // Offline orders are always collected (delivery is priced online).
                    delivery_method: 'PICKUP',
                    order_channel: Platform.OS === 'web' ? 'WEB' : 'ANDROID',
                    order_origin: 'STAFF',
                    order_items: lines.map((item: any) => toOrderItem(item)),
                };

                // Display fields in the server's shape, so the order looks right in the
                // Customer Orders list until the server's version replaces it.
                const localOrder = {
                    draft_id: draftId,
                    order_number: t("Pending upload"),
                    status: 'PENDING',
                    is_paid: methodTitle === 'CASH' ? 'true' : 'false',
                    customer_name: uploadPayload.customer_name,
                    customer_phone: uploadPayload.customer_phone,
                    due_date: uploadPayload.credit_due_date,
                    selected_payment_method: selectedPaymentMethodId,
                    selected_payment_method_title: methodTitle,
                    delivery_method: uploadPayload.delivery_method,
                    total_amount: String(totals.total),
                    order_items: lines.map((item: any) => ({
                        title: item.selectedProductTitle || t('Product'),
                        purchased_quantity: item.saleUnit === 'PART' ? 0 : Number(item.quantity || 1),
                        sale_unit: item.saleUnit === 'PART' ? 'PART' : 'FULL',
                        part_quantity: item.saleUnit === 'PART' ? Number(item.quantity || 1) : 0,
                        item_price_total: String(item.calculatedLineAmount ?? 0),
                    })),
                    created: nowIso,
                    upload_payload: uploadPayload,
                    synced: false,
                };

                await saveOrderLocally(localOrder);
                await deductLocalInventory(itemsToDeduct);
                setLastOrder(localOrder);

                setSuccessMessage(t('Saved offline as a cash sale — it will sync when you\'re back online.'));
                setLineItems([{ id: '1', selectedProduct: null, selectedProductTitle: '', quantity: 1, price: 0, discount: 0, searchQuery: '', isDropdownOpen: false, calculatedLineAmount: 0 }]); setDispensing(EMPTY_DISPENSING);
                setSelectedPaymentMethodId(null);
                setIsBottomSheetVisible(false);
                setIsSaving(false);
                return;
            }

            if (isRetryingPayment) {
                if (!orderToRetry || !orderToRetry.id) {
                    setErrorMessage(t('Cannot retry: Original order details not found.'));
                    setIsSaving(false);
                    return;
                }

                const payload = {
                    action: 'MakeCustomerOrderPayment',
                    customer_order: orderToRetry.id,
                    payment_method: selectedPaymentMethodId,
                    mobile_money_phone: momoNumber,
                };
                const res = await submitApi.request(payload).catch((e: any) => {
                    console.warn("Retry failed:", e?.message);
                    return { ok: false, data: { response_message: "Network error occurred." } };
                });

                if (res?.ok && String(res?.data?.response_code) === '0') {
                    const newOrder = res.data.customer_order;
                    if (newOrder) {
                        setOrderToRetry(newOrder);

                        if (isMobileMoney && newOrder.reference_number) {
                            setWsStatus('PENDING');
                            setWsDescription(t("Retrying payment. Waiting for confirmation..."));
                            connectOrderWebSocket(newOrder.reference_number);
                        } else {
                            if (pendingOrderItemsRef.current.length > 0) {
                                await deductLocalInventory(pendingOrderItemsRef.current);
                                triggerManualFetch();
                                pendingOrderItemsRef.current = [];
                            }
                            setSelectedPaymentMethodId(null);
                            setOrderToRetry(null);
                            setIsRetryingPayment(false);
                            setIsBottomSheetVisible(false);
                            resetWsState();
                            setSuccessMessage(t('Order created successfully!'));
                            setLineItems([{ id: '1', selectedProduct: null, selectedProductTitle: '', quantity: 1, price: 0, discount: 0, searchQuery: '', isDropdownOpen: false, calculatedLineAmount: 0 }]); setDispensing(EMPTY_DISPENSING);
                        }
                    }
                    setIsBottomSheetVisible(false);
                } else {
                    setErrorMessage(res?.data?.errors?.join(' · ') || res?.data?.response_message || t('Failed to process payment.'));
                }
            } else {
                if (processedLineItems.length === 0 || (processedLineItems.length === 1 && !processedLineItems[0].selectedProduct)) {
                    setErrorMessage(t('Your cart is empty.'));
                    setIsSaving(false);
                    return;
                }

                const orderItemsPayload = processedLineItems
                    .filter(item => item.selectedProduct)
                    .map((item: any) => toOrderItem(item));

                const draftId = `draft-${Date.now()}`;
                const payload = {
                    action: "CreateCustomerOrder",
                    customer_order_details: {
                        draft_id: draftId,
                        customer_name: paymentDetails?.customerName || 'Walk-in Customer',
                        customer_phone: paymentDetails?.customerPhone || momoNumber || '',
                        credit_due_date: methodTitle === 'CREDIT' ? paymentDetails?.dueDate || null : null,

                        payment_method: selectedPaymentMethodId,
                        payment_account_number: momoNumber,
                        order_channel: Platform.OS === 'web' ? 'WEB' : 'ANDROID',
                        order_origin: 'STAFF',
                        order_items: orderItemsPayload,
                        ...(regulatedItems.length ? { dispensing } : {}),
                        // Fulfilment: the option is re-priced server-side (its total is the fee).
                        delivery_method: wantsDelivery ? 'DELIVERY' : 'PICKUP',
                        ...(wantsDelivery && destination && delivery.option
                            ? {
                                delivery_option: delivery.option.key,
                                delivery_agent: delivery.agentId,
                                destination_latitude: destination.latitude,
                                destination_longitude: destination.longitude,
                                recipient_name: paymentDetails?.customerName || 'Customer',
                                recipient_phone: paymentDetails?.customerPhone || '',
                            }
                            : {}),
                    }
                };

                const res = await submitApi.request(payload).catch((e: any) => {
                    console.warn("Order creation failed:", e?.message);
                    return { ok: false, data: { response_message: "Network error occurred." } };
                });

                if (res?.ok && String(res?.data?.response_code) === '0') {
                    const newOrder = res.data.customer_order;

                    if (newOrder) {
                        setOrderToRetry(newOrder);
                        setLastOrder(newOrder);

                        const itemsToDeduct = processedLineItems
                            .filter(item => item.selectedProduct)
                            .flatMap((item: any) => toDeductions(item, retailerReceipts));

                        if (isMobileMoney && newOrder.reference_number) {
                            pendingOrderItemsRef.current = itemsToDeduct;
                            setWsStatus('PENDING');
                            setWsDescription(t("Order created. Waiting for payment confirmation..."));
                            connectOrderWebSocket(newOrder.reference_number);
                        } else {
                            await saveOrderLocally({ ...newOrder, synced: true });
                            await deductLocalInventory(itemsToDeduct);
                            triggerManualFetch();

                            setSuccessMessage(t('Order created successfully!'));
                            setLineItems([{ id: '1', selectedProduct: null, selectedProductTitle: '', quantity: 1, price: 0, discount: 0, searchQuery: '', isDropdownOpen: false, calculatedLineAmount: 0 }]); setDispensing(EMPTY_DISPENSING);
                            setSelectedPaymentMethodId(null);
                            delivery.reset();
                            setDestination(null);
                        }
                    }
                    setIsBottomSheetVisible(false);
                } else {
                    setErrorMessage(res?.data?.errors?.join(' · ') || res?.data?.response_message || t('Failed to create order.'));
                }
            }
        } catch (err: any) {
            console.error("❌ SAVE ORDER ERROR:", err);
            setErrorMessage(err?.message || t('Network error occurred.'));
        } finally {
            setIsSaving(false);
        }
    }, [
        user,
        isOnline, processedLineItems, paymentDetails, selectedPaymentMethodId,
        submitApi, isRetryingPayment, orderToRetry, delivery, destination,
        paymentMethodsList, totals, deductLocalInventory, triggerManualFetch,
        dispensing, regulatedItems, retailerReceipts,
    ]);

    return {
        retailerReceipts, paymentMethodsList, triggerManualFetch, isSyncing: false, lastSyncedTime: "",
        isPaymentSyncing: isPaymentSyncing || false,
        selectedPaymentMethodId, setSelectedPaymentMethodId,
        isBottomSheetVisible, setIsBottomSheetVisible,
        isScannerOpen, setIsScannerOpen,
        paymentDetails, setPaymentDetails,
        dispensing, setDispensing, regulatedItems,
        lineItems: processedLineItems, isBlankRowPresent, totals,
        errorMessage, setErrorMessage, successMessage, setSuccessMessage, isSaving,
        handleUpdateRow, handleSelectProduct, handleSetSaleUnit, handleAddRow, handleDeleteRow, handleSearchFocused,
        handleSaveOrder, handleBarcodeScannedContinuously,
        handleAddProduct, handleClearSale, lastOrder,

        // Fulfilment
        delivery, destination, setDestination, shopCenter,
        loadDeliveryOptions, deliveryOptionsKey, deliveryNotReadyHint,

        wsStatus, wsDescription, resetWsState,
        isRetryingPayment, handleRetryPayment,
        handlePaymentSuccess
    };
}

