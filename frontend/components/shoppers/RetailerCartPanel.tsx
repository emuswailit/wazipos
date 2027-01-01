// components/shoppers/RetailerCartPanel.tsx
import { C } from '@/utils/looks';
import LocationNotice from '@/components/common/LocationNotice';
import { getDeviceLocation, type LocationResult } from '@/utils/deviceLocation';
import {
    DeliveryMethodSelector,
    type DeliveryMethod,
} from "@/components/common/DeliveryMethodSelector";
import { CheckoutDeliveryOptions } from "@/components/deliveries/CheckoutDeliveryOptions";
import InsuranceOffer from "@/components/insurance/InsuranceOffer";
import { useDeliveryAvailability } from "@/components/deliveries/useDeliveryAvailability";
import { useAuth } from "@/context/AuthContext";
import {
    ShopperCartLine,
    useShopperCart,
} from "@/context/ShopperCartContext";
import type { CustomerOrder } from "@/databases/types";
import { Ionicons } from "@expo/vector-icons";
import type { LineCheck } from "@/utils/shoppingPlans";
import {
    AlertCircle,
    CheckCircle2,
    Minus,
    Package,
    Plus,
    ShoppingCart,
    Trash2,
    X
} from "lucide-react-native";
import React, { useCallback, useEffect, useRef, useState } from "react";
import {
    ActivityIndicator,
    Image,
    Platform,
    ScrollView,
    Text,
    TextInput,
    TouchableOpacity,
    View,
} from "react-native";
import { t as tx } from '@/utils/i18n';

const isWeb = Platform.OS === "web";
const webPointer = isWeb ? ({ cursor: "pointer" } as any) : {};
const webNoOutline = isWeb ? ({ outlineStyle: "none" } as any) : {};

/* ── Formatters ─────────────────────────────────────────────── */

const formatMoney = (v: number | null | undefined): string => {
    if (v === null || v === undefined) return "—";
    if (!Number.isFinite(v)) return "—";
    return v.toLocaleString(undefined, { maximumFractionDigits: 2 });
};

const lineTotal = (l: ShopperCartLine) => l.unitPrice * l.quantity;

/* ── Customer address ───────────────────────────────────────── */

export interface CustomerAddress {
    name: string;
    phone: string;
    label: string;
    latitude: number | null;
    longitude: number | null;
}

const emptyCustomerAddress: CustomerAddress = {
    name: "",
    phone: "",
    label: "",
    latitude: null,
    longitude: null,
};

/* ── Logistics normalization helpers ────────────────────────── */


/* ── Image fallback ─────────────────────────────────────────── */

const ImageWithFallback: React.FC<{ uri?: string; size: number }> = ({
    uri,
    size,
}) => {
    const [errored, setErrored] = useState(false);
    const { isDarkMode } = useAuth();
    const bg = isDarkMode ? C.nightPanel : C.mist;

    return (
        <View
            style={{
                width: size,
                height: size,
                borderRadius: 8,
                overflow: "hidden",
                backgroundColor: bg,
                alignItems: "center",
                justifyContent: "center",
            }}
        >
            {uri && !errored ? (
                <Image
                    source={{ uri }}
                    style={{ width: size, height: size }}
                    resizeMode="cover"
                    onError={() => setErrored(true)}
                />
            ) : (
                <Package size={size * 0.4} color="rgba(148,163,184,0.6)" />
            )}
        </View>
    );
};

/* ── Quantity input ─────────────────────────────────────────── */

const QuantityInput: React.FC<{
    value: number;
    theme: any;
    borderColor: string;
    subtleBg: string;
    onChange: (next: number) => void;
}> = ({ value, theme, borderColor, subtleBg, onChange }) => {
    const [text, setText] = useState(String(value));
    const focusedRef = useRef(false);

    useEffect(() => {
        if (focusedRef.current) return;
        setText(String(value));
    }, [value]);

    return (
        <View
            style={{
                flexDirection: "row",
                alignItems: "center",
                borderRadius: 8,
                borderWidth: 1,
                borderColor,
                backgroundColor: subtleBg,
                overflow: "hidden",
            }}
        >
            <TouchableOpacity
                onPress={() => onChange(Math.max(1, value - 1))}
                disabled={value <= 1}
                activeOpacity={0.7}
                style={{
                    width: 26,
                    height: 26,
                    alignItems: "center",
                    justifyContent: "center",
                    opacity: value <= 1 ? 0.4 : 1,
                    ...webPointer,
                }}
            >
                <Minus size={12} color={theme.text} />
            </TouchableOpacity>

            <TextInput
                value={text}
                onChangeText={(t) => {
                    const digits = t.replace(/[^0-9]/g, "");
                    setText(digits);
                    const parsed = digits.length > 0 ? parseInt(digits, 10) : 0;
                    if (parsed >= 1) onChange(parsed);
                }}
                onFocus={() => { focusedRef.current = true; }}
                onBlur={() => {
                    focusedRef.current = false;
                    const digits = text.replace(/[^0-9]/g, "");
                    const parsed = digits.length > 0 ? parseInt(digits, 10) : 0;
                    if (parsed < 1) {
                        setText("1");
                        onChange(1);
                    } else {
                        setText(String(parsed));
                    }
                }}
                keyboardType="number-pad"
                inputMode="numeric"
                selectTextOnFocus
                style={{
                    width: 34,
                    height: 26,
                    padding: 0,
                    textAlign: "center",
                    fontFamily: theme.font.bold,
                    fontSize: 13,
                    color: theme.text,
                    ...webNoOutline,
                }}
            />

            <TouchableOpacity
                onPress={() => onChange(value + 1)}
                activeOpacity={0.7}
                style={{
                    width: 26,
                    height: 26,
                    alignItems: "center",
                    justifyContent: "center",
                    ...webPointer,
                }}
            >
                <Plus size={12} color={theme.text} />
            </TouchableOpacity>
        </View>
    );
};

/* ── Plan line flag: price change / stock state from the last live check ── */

export function PlanLineFlag({ check, quantity }: { check?: LineCheck; quantity: number }) {
    if (!check) return null;
    const flags: { text: string; color: string }[] = [];
    if (check.state === "GONE") flags.push({ text: tx("No longer sold here"), color: C.danger });
    else if (check.state === "OUT") flags.push({ text: "Out of stock", color: C.danger });
    else if (check.state === "LOW" || (check.available != null && check.available < quantity))
        flags.push({ text: tx("Only {value} in stock", { value: check.available ?? 0 }), color: C.quiet });
    if (check.price_was != null && check.price_now != null && Math.abs(check.price_now - check.price_was) > 0.004) {
        const up = check.price_now > check.price_was;
        flags.push({ text: tx("{value} was KES {value2}", { value: up ? "▲" : "▼", value2: formatMoney(check.price_was) }), color: up ? C.danger : C.strong });
    }
    if (!flags.length) return null;
    return (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 4, marginTop: 4 }}>
            {flags.map((f) => (
                <Text key={f.text} style={{ fontSize: 12, fontWeight: "700", color: f.color, backgroundColor: `${f.color}14`, paddingHorizontal: 6, paddingVertical: 2, borderRadius: 6, overflow: "hidden" }}>
                    {f.text}
                </Text>
            ))}
        </View>
    );
}

/* ── Props ──────────────────────────────────────────────────── */

interface RetailerCartPanelProps {
    onClose?: () => void;
    bottomInset?: number;
    onRequestCloseOrder?: (order: CustomerOrder) => void;
    deliveryMethod?: DeliveryMethod;
    onDeliveryMethodChange?: (m: DeliveryMethod) => void;

    /** The shop (prices its delivery options to the shopper's location). */
    retailerId?: string;
    /** Chosen delivery option (logistics GetCustomerDeliveryOptions key) and its total. */
    deliveryOptionKey?: string | null;
    onDeliveryOptionChange?: (key: string | null, total: number | null) => void;

    customerAddress?: CustomerAddress | null;
    onCustomerAddressChange?: (address: CustomerAddress) => void;

    /** Delivery fee of the chosen option (added to the total). */
    shippingCost?: number | null;
    retailerName?: string;
    retailerLocation?: string;
    /** Shown when not already planning: keep the basket as a plan for later. */
    onSaveAsPlan?: () => void;
    /** Set while the cart is a shopping plan. */
    planTitle?: string;
}

/* ── Component ──────────────────────────────────────────────── */

export default function RetailerCartPanel({
    onClose,
    bottomInset = 0,
    onRequestCloseOrder,
    deliveryMethod = "PICKUP",
    onDeliveryMethodChange,
    retailerId,
    deliveryOptionKey,
    onDeliveryOptionChange,
    customerAddress,
    onCustomerAddressChange,
    shippingCost,
    retailerName,
    retailerLocation,
    onSaveAsPlan,
    planTitle,
}: RetailerCartPanelProps) {
    const { theme, isDarkMode } = useAuth();
    const {
        plan,
        order,
        lines,
        isReady,
        itemCount,
        totalUnits,
        subtotal,
        setQuantity,
        removeLine,
    } = useShopperCart();

    // DELIVERY only from shops whose location is set (entitylocations).
    const deliveryAvailability = useDeliveryAvailability(retailerId ? { entity: retailerId } : null);
    useEffect(() => {
        if (!deliveryAvailability.loading && !deliveryAvailability.available && deliveryMethod === "DELIVERY") {
            onDeliveryMethodChange?.("PICKUP");
            onDeliveryOptionChange?.(null, null);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [deliveryAvailability.loading, deliveryAvailability.available, deliveryMethod]);

    const [locationError, setLocationError] = useState<Extract<LocationResult, { ok: false }> | null>(null);
    const [isLocating, setIsLocating] = useState(false);

    const borderColor = isDarkMode ? C.nightLine : C.line;
    const rowDivider = isDarkMode ? C.nightLine : C.mist;
    const subtleBg = isDarkMode ? C.nightPanel : C.mist;

    const empty = lines.length === 0;
    const hasPin = Number.isFinite(customerAddress?.latitude) && Number.isFinite(customerAddress?.longitude);

    // Delivery: the shopper shares their location and picks one of the shop's
    // priced options; its total is the delivery fee.
    const isDelivery = deliveryMethod === "DELIVERY";
    const finalTotal = subtotal + (isDelivery ? shippingCost || 0 : 0);
    const canCloseOrder = !isDelivery || (hasPin && !!deliveryOptionKey);

    const handleCloseOrder = () => {
        if (!order) return;
        if (!onRequestCloseOrder) return;
        if (!canCloseOrder) return;
        onRequestCloseOrder(order);
    };

    // Phone app and web alike (utils/deviceLocation): turn-on / permission prompts; web advises a phone.
    const requestLocation = useCallback(async () => {
        setIsLocating(true);
        setLocationError(null);
        const r = await getDeviceLocation({ purpose: "deliver your order to the right place", accuracy: "high" });
        setIsLocating(false);
        if (!r.ok) {
            setLocationError(r);
            return;
        }
        onCustomerAddressChange?.({
            ...(customerAddress || emptyCustomerAddress),
            latitude: r.coords.latitude,
            longitude: r.coords.longitude,
        });
    }, [customerAddress, onCustomerAddressChange]);

    useEffect(() => {
        if (deliveryMethod === "DELIVERY") {
            if (!hasPin) requestLocation();
        } else {
            setLocationError(null);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [deliveryMethod]);

    const subtitle = !isReady
        ? tx('Loading…')
        : empty
            ? tx('Nothing added yet.')
            : tx('{itemCount} item{value} · {totalUnits} unit{value2}', { itemCount, value: itemCount === 1 ? "" : "s", totalUnits, value2: totalUnits === 1 ? "" : "s" });

    return (
        <View style={{ flex: 1, backgroundColor: theme.panel }}>
            <View
                style={{
                    flexDirection: "row",
                    alignItems: "center",
                    paddingHorizontal: 16,
                    paddingVertical: 14,
                    borderBottomWidth: 1,
                    borderBottomColor: borderColor,
                }}
            >
                <View
                    style={{
                        width: 34,
                        height: 34,
                        borderRadius: 17,
                        marginRight: 11,
                        backgroundColor: theme.primary,
                        alignItems: "center",
                        justifyContent: "center",
                    }}
                >
                    <ShoppingCart size={16} color="#fff" />
                </View>

                <View style={{ flex: 1 }}>
                    <Text style={{ fontFamily: theme.font.bold, fontSize: 14, color: theme.text }}>
                        {tx('Your cart')}
                    </Text>
                    <Text style={{ marginTop: 1, fontFamily: theme.font.regular, fontSize: 12.5, color: theme.textDark }}>
                        {subtitle}
                    </Text>
                </View>

                {onClose && (
                    <TouchableOpacity
                        onPress={onClose}
                        activeOpacity={0.8}
                        style={{
                            width: 28,
                            height: 28,
                            borderRadius: 14,
                            alignItems: "center",
                            justifyContent: "center",
                            backgroundColor: subtleBg,
                            ...webPointer,
                        }}
                    >
                        <X size={14} color={theme.text} />
                    </TouchableOpacity>
                )}
            </View>

            {!isReady ? (
                <View style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: 32 }}>
                    <ActivityIndicator size="small" color={theme.primary} />
                    <Text style={{ marginTop: 10, textAlign: "center", fontFamily: theme.font.regular, fontSize: theme.fontSize.sm, color: theme.textDark }}>
                        {tx('Loading your cart…')}
                    </Text>
                </View>
            ) : empty ? (
                <View style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: 32 }}>
                    <Package size={30} color={theme.textDark} />
                    <Text style={{ marginTop: 12, textAlign: "center", fontFamily: theme.font.regular, fontSize: theme.fontSize.sm, color: theme.textDark, lineHeight: 18 }}>
                        {tx('Your cart is empty.')}
                    </Text>
                </View>
            ) : (
                <ScrollView
                    style={{ flex: 1 }}
                    contentContainerStyle={{ paddingBottom: 8 }}
                    keyboardShouldPersistTaps="handled"
                    showsVerticalScrollIndicator
                >
                    {lines.map((l, index) => (
                        <View
                            key={l.receiptId || `cart-line-${index}`}
                            style={{
                                paddingHorizontal: 16,
                                paddingVertical: 12,
                                borderBottomWidth: 1,
                                borderBottomColor: rowDivider,
                            }}
                        >
                            <View style={{ flexDirection: "row", alignItems: "flex-start" }}>
                                <View style={{ marginRight: 12 }}>
                                    <ImageWithFallback uri={l.image} size={46} />
                                </View>

                                <View style={{ flex: 1, marginRight: 8 }}>
                                    <Text numberOfLines={2} style={{ fontFamily: theme.font.medium, fontSize: 13, lineHeight: 16, color: theme.text }}>
                                        {l.name}
                                    </Text>
                                    <Text style={{ marginTop: 3, fontFamily: theme.font.regular, fontSize: 12, color: theme.textDark }}>
                                        {tx('KES {unitPrice} / {unit}', { unitPrice: formatMoney(l.unitPrice), unit: l.unit })}
                                    </Text>
                                    <PlanLineFlag check={plan?.checks?.[l.receiptId]} quantity={l.quantity} />
                                </View>

                                <TouchableOpacity
                                    onPress={() => removeLine(l.receiptId, index)}
                                    activeOpacity={0.7}
                                    style={{
                                        width: 26,
                                        height: 26,
                                        borderRadius: 6,
                                        alignItems: "center",
                                        justifyContent: "center",
                                        backgroundColor: C.a(C.danger, 0.1),
                                        ...webPointer,
                                    }}
                                >
                                    <Trash2 size={12} color={C.danger} />
                                </TouchableOpacity>
                            </View>

                            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 8 }}>
                                <QuantityInput
                                    value={l.quantity}
                                    theme={theme}
                                    borderColor={borderColor}
                                    subtleBg={subtleBg}
                                    onChange={(next) => setQuantity(l.receiptId, next)}
                                />

                                <Text style={{ fontFamily: theme.font.bold, fontSize: 14, color: theme.text }}>
                                    {tx('KES {lineTotal}', { lineTotal: formatMoney(lineTotal(l)) })}
                                </Text>
                            </View>
                        </View>
                    ))}
                </ScrollView>
            )}

            <View
                style={{
                    borderTopWidth: 1,
                    borderTopColor: borderColor,
                    paddingHorizontal: 16,
                    paddingTop: 14,
                    paddingBottom: 14 + bottomInset,
                    maxHeight: "60%",
                }}
            >
                <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
                    <View style={{ gap: 6, marginBottom: 8 }}>
                        <View style={{ flexDirection: "row", alignItems: "baseline", justifyContent: "space-between" }}>
                            <Text style={{ fontFamily: theme.font.medium, fontSize: 13, color: theme.textDark }}>
                                {tx('Subtotal')}
                            </Text>
                            <Text style={{ fontFamily: theme.font.medium, fontSize: 14, color: theme.text }}>
                                {tx('KES {subtotal}', { subtotal: formatMoney(subtotal) })}
                            </Text>
                        </View>

                        {isDelivery && (
                            <View style={{ flexDirection: "row", alignItems: "baseline", justifyContent: "space-between" }}>
                                <Text style={{ fontFamily: theme.font.medium, fontSize: 13, color: theme.textDark }}>
                                    {tx('Delivery')}
                                </Text>
                                <Text style={{ fontFamily: theme.font.medium, fontSize: 14, color: theme.text }}>
                                    {deliveryOptionKey ? tx('KES {shippingCost}', { shippingCost: formatMoney(shippingCost) }) : tx('Choose an option')}
                                </Text>
                            </View>
                        )}
                    </View>

                    <View style={{ flexDirection: "row", alignItems: "baseline", justifyContent: "space-between", borderTopWidth: 1, borderTopColor: rowDivider, paddingTop: 10 }}>
                        <Text style={{ fontFamily: theme.font.bold, fontSize: 12.5, letterSpacing: 0.6, textTransform: "uppercase", color: theme.textDark }}>
                            {tx('Total')}
                        </Text>
                        <Text style={{ fontFamily: theme.font.bold, fontSize: 20, color: theme.text }}>
                            {tx('KES {finalTotal}', { finalTotal: formatMoney(finalTotal) })}
                        </Text>
                    </View>

                    {plan?.budget ? (
                        // Budget check: real prices of the real products at this shop.
                        <View style={{ marginTop: 8, padding: 10, borderRadius: 10, backgroundColor: finalTotal > plan.budget ? C.a(C.danger, 0.08) : C.a(C.strong, 0.08), gap: 6 }}>
                            <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
                                <Text style={{ fontFamily: theme.font.medium, fontSize: 13.5, color: theme.textDark }}>{tx('Budget KES {budget}', { budget: formatMoney(plan.budget) })}</Text>
                                <Text style={{ fontFamily: theme.font.bold, fontSize: 13.5, color: finalTotal > plan.budget ? C.danger : C.strong }}>
                                    {finalTotal > plan.budget ? tx('KES {money} over', { money: formatMoney(finalTotal - plan.budget) }) : tx('KES {money} left', { money: formatMoney(plan.budget - finalTotal) })}
                                </Text>
                            </View>
                            <View style={{ height: 6, borderRadius: 3, backgroundColor: "rgba(100,116,139,0.18)", overflow: "hidden" }}>
                                <View style={{ width: `${Math.min(100, (finalTotal / plan.budget) * 100)}%`, height: "100%", backgroundColor: finalTotal > plan.budget ? C.dangerFill : C.primary }} />
                            </View>
                        </View>
                    ) : null}

                    {isReady && !empty && (
                        <>
                            <View style={{ marginTop: 14 }}>
                                <DeliveryMethodSelector
                                    value={deliveryMethod}
                                    methods={deliveryAvailability.available ? ["PICKUP", "DELIVERY"] : ["PICKUP"]}
                                    onChange={(m) => {
                                        onDeliveryMethodChange?.(m);
                                        if (m === "PICKUP") onDeliveryOptionChange?.(null, null);
                                    }}
                                    label={tx('Fulfilment')}
                                    variant="segment"
                                />
                                {!deliveryAvailability.loading && !deliveryAvailability.available ? (
                                    <Text style={{ fontFamily: theme.font.medium, fontSize: 13, color: theme.textDark, marginTop: 6 }}>
                                        {retailerName ? tx('{retailerName} doesn\'t deliver yet — collect your order from the shop.', { retailerName }) : tx('This shop doesn\'t deliver yet — collect your order from the shop.')}
                                    </Text>
                                ) : null}
                            </View>

                            {isDelivery && (
                                <View style={{ marginTop: 16, gap: 10 }}>
                                    <Text style={{ fontFamily: theme.font.bold, fontSize: 12, letterSpacing: 0.6, textTransform: "uppercase", color: theme.textDark }}>
                                        {tx('Delivery to you')}
                                    </Text>

                                    {locationError ? <LocationNotice compact failure={locationError} onRetry={() => void requestLocation()} /> : null}

                                    {isLocating ? (
                                        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                                            <ActivityIndicator size="small" color={theme.primary} />
                                            <Text style={{ fontFamily: theme.font.regular, fontSize: 13, color: theme.textDark }}>
                                                {tx('Getting your location…')}
                                            </Text>
                                        </View>
                                    ) : hasPin ? (
                                        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                                            <CheckCircle2 size={16} color={isDarkMode ? C.strong : C.strong} />
                                            <Text style={{ flex: 1, fontFamily: theme.font.regular, fontSize: 13, color: theme.textDark }}>
                                                {tx('To {latitude}, {longitude} from', { latitude: customerAddress?.latitude?.toFixed(4), longitude: customerAddress?.longitude?.toFixed(4) })}
                                                <Text style={{ fontFamily: theme.font.semibold, color: theme.text }}>{retailerName || tx('the shop')}</Text>
                                                {retailerLocation ? ` (${retailerLocation})` : ""}
                                            </Text>
                                            <TouchableOpacity onPress={() => void requestLocation()}>
                                                <Text style={{ fontFamily: theme.font.bold, fontSize: 13, color: theme.primary }}>{tx('Update')}</Text>
                                            </TouchableOpacity>
                                        </View>
                                    ) : (
                                        !locationError && (
                                            <TouchableOpacity onPress={() => void requestLocation()}>
                                                <Text style={{ fontFamily: theme.font.bold, fontSize: 13.5, color: theme.primary }}>{tx('Share my location')}</Text>
                                            </TouchableOpacity>
                                        )
                                    )}

                                    {retailerId ? (
                                        <CheckoutDeliveryOptions
                                            retailerId={retailerId}
                                            latitude={customerAddress?.latitude}
                                            longitude={customerAddress?.longitude}
                                            lines={lines.map((l) => ({ receiptId: l.receiptId, quantity: l.quantity }))}
                                            selectedKey={deliveryOptionKey ?? null}
                                            onSelect={(key, total) => onDeliveryOptionChange?.(key, total)}
                                        />
                                    ) : null}

                                    {/* WaziPOS Cover: insure the goods on the way, priced for this order. */}
                                    {deliveryOptionKey && (order as any)?.remote_id ? (
                                        <View style={{ marginTop: 10 }}>
                                            <InsuranceOffer
                                                product="SAFE_PARCEL"
                                                source="shopper_checkout"
                                                variant="strip"
                                                context={{ subject_kind: "customer", subject_id: String((order as any).remote_id), inputs: { value: Math.max(100, Math.round(subtotal)), mode: "MOTORBIKE" } }}
                                                subjectLabel={retailerName ? tx('Your order from {retailerName}', { retailerName }) : tx('Your order')}
                                                locked={["value"]}
                                            />
                                        </View>
                                    ) : null}
                                </View>
                            )}

                            <TouchableOpacity
                                onPress={handleCloseOrder}
                                activeOpacity={0.85}
                                disabled={!canCloseOrder}
                                style={{
                                    marginTop: 16,
                                    height: 46,
                                    borderRadius: 12,
                                    flexDirection: "row",
                                    alignItems: "center",
                                    justifyContent: "center",
                                    backgroundColor: theme.primary,
                                    opacity: canCloseOrder ? 1 : 0.5,
                                    ...webPointer,
                                }}
                            >
                                <Text
                                    numberOfLines={1}
                                    adjustsFontSizeToFit
                                    minimumFontScale={0.8}
                                    style={{ fontFamily: theme.font.bold, fontSize: theme.fontSize.sm, color: "#fff", paddingHorizontal: 12 }}
                                >
                                    {planTitle ? tx('Pay plan with mobile money · ') : tx('Pay with mobile money · ')}
                                    {isDelivery ? tx('delivery') : tx('pickup')}
                                </Text>
                            </TouchableOpacity>
                            {onSaveAsPlan ? (
                                <TouchableOpacity
                                    onPress={onSaveAsPlan}
                                    activeOpacity={0.85}
                                    style={{ marginTop: 8, height: 42, borderRadius: 12, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, borderWidth: 1, borderColor: C.strong, ...webPointer }}
                                >
                                    <Ionicons name="calendar-outline" size={16} color={C.strong} />
                                    <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} style={{ fontFamily: theme.font.bold, fontSize: theme.fontSize.sm, color: C.strong }}>
                                        {tx('Not ready? Save as a plan')}
                                    </Text>
                                </TouchableOpacity>
                            ) : planTitle ? (
                                <Text style={{ marginTop: 8, textAlign: "center", fontFamily: theme.font.medium, fontSize: 13, color: theme.textDark }}>
                                    {tx('Saved to “{planTitle}” on this phone as you go.', { planTitle })}
                                </Text>
                            ) : null}
                        </>
                    )}
                </ScrollView>
            </View>
        </View>
    );
}