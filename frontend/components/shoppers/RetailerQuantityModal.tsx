// components/shoppers/RetailerQuantityModal.tsx
//
// Quantity prompt for adding a product to the shopper cart.
//
// NESTED INTERACTIVES
//   react-native-web renders Pressable/TouchableOpacity as
//   <button>, and a <button> cannot contain another <button>. Every
//   interactive element is therefore a View with platform-specific
//   handlers:
//     web    → onClick (with stopPropagation for the content card)
//     native → onStartShouldSetResponder + onResponderRelease
//
// WEB OVERLAY
//   On web the modal renders as an absolutely-positioned View
//   instead of RN's Modal. That bypasses RN Web's modal quirks and
//   guarantees the overlay captures every click.
//
// On native, the RN Modal is kept — it works there.

import { C } from '@/utils/looks';
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useAuth } from "@/context/AuthContext";
import { useShopperCart } from "@/context/ShopperCartContext";
import type { RetailerReceipt } from "@/databases/types";
import {
    getReceiptImage,
    getReceiptKey,
    getReceiptName,
    getReceiptPrice,
    getReceiptStock,
} from "@/hooks/useRetailerInventory";
import { Minus, Package, Plus, Trash2, X } from "lucide-react-native";
import React, { useEffect, useState } from "react";
import {
    Image,
    Modal,
    useWindowDimensions,
    Platform,
    Text,
    TextInput,
    View,
} from "react-native";
import { t as tx } from '@/utils/i18n';

const isWeb = Platform.OS === "web";
const webPointer = isWeb ? ({ cursor: "pointer" } as any) : {};
const webNoOutline = isWeb ? ({ outlineStyle: "none" } as any) : {};

const formatMoney = (v: any): string => {
    const n = Number(v);
    if (!Number.isFinite(n)) return "—";
    return n.toLocaleString(undefined, { maximumFractionDigits: 2 });
};

/* ── Press handler factory ─────────────────────────────────── */

function pressHandlers(
    onPress: () => void,
    stopPropagation = false,
) {
    return isWeb
        ? {
            onClick: (e: any) => {
                if (stopPropagation) e?.stopPropagation?.();
                onPress();
            },
        }
        : {
            onStartShouldSetResponder: () => true,
            onResponderRelease: (e: any) => {
                if (stopPropagation) e?.stopPropagation?.();
                onPress();
            },
        };
}

/* ── Image fallback ─────────────────────────────────────────── */

const ImageWithFallback: React.FC<{ uri?: string; size: number }> = ({
    uri,
    size,
}) => {
    const [errored, setErrored] = useState(false);

    if (!uri || errored) {
        return (
            <View
                style={{
                    width: size,
                    height: size,
                    alignItems: "center",
                    justifyContent: "center",
                }}
            >
                <Package size={size * 0.4} color="rgba(148,163,184,0.6)" />
            </View>
        );
    }

    return (
        <Image
            source={{ uri }}
            style={{ width: size, height: size }}
            resizeMode="cover"
            onError={() => setErrored(true)}
        />
    );
};

/* ── Props ──────────────────────────────────────────────────── */

interface RetailerQuantityModalProps {
    visible: boolean;
    product: RetailerReceipt | null;
    onClose: () => void;
}

/* ── Component ──────────────────────────────────────────────── */

export default function RetailerQuantityModal({
    visible,
    product,
    onClose,
}: RetailerQuantityModalProps) {
    const { theme, isDarkMode } = useAuth();
    const cart = useShopperCart();
    // Phones and narrow browser windows: a bottom sheet across the full width;
    // wider screens: a centred card.
    const { width: winW } = useWindowDimensions();
    const insets = useSafeAreaInsets();
    const compact = winW < 640;
    const btnH = compact ? 48 : 42;
    const stepH = compact ? 52 : 44;
    const { getQuantity, addOrUpdate, removeLine } = cart;

    const [qtyText, setQtyText] = useState("1");

    const receiptKey = product ? getReceiptKey(product) : "";
    const existingQuantity = product ? getQuantity(receiptKey) : 0;
    const isEditing = existingQuantity > 0;

    useEffect(() => {
        if (!visible) return;
        setQtyText(String(existingQuantity > 0 ? existingQuantity : 1));
    }, [visible, product?.remote_id, (product as any)?.id, existingQuantity]);

    useEffect(() => {
        if (!isWeb || !visible) return;
        const handler = (e: KeyboardEvent) => {
            if (e.key === "Escape") onClose();
        };
        window.addEventListener("keydown", handler);
        return () => window.removeEventListener("keydown", handler);
    }, [visible, onClose]);

    if (!visible || !product) return null;

    const qty = Math.max(0, Math.floor(Number(qtyText) || 0));
    const stock = getReceiptStock(product);
    const canSubmit = qty > 0 && qty <= stock;

    const borderColor = isDarkMode ? C.nightLine : C.line;
    const subtleBg = isDarkMode ? C.nightPanel : C.mist;

    /* ── Handlers ─────────────────────────────────────────── */

    const handleSubmit = () => {
        if (!canSubmit) return;
        addOrUpdate(product, qty);
        onClose();
    };

    const handleRemove = () => {
        if (!receiptKey) return;
        removeLine(receiptKey);
        onClose();
    };

    /* ── Overlay ──────────────────────────────────────────── */

    const overlay = (
        <View
            style={{
                // Web: pinned to the viewport (not the scrolled page) so it never scrolls off.
                position: (isWeb ? "fixed" : "absolute") as any,
                top: 0,
                left: 0,
                right: 0,
                bottom: 0,
                zIndex: 9999,
                alignItems: "center",
                justifyContent: compact ? "flex-end" : "center",
                padding: compact ? 0 : 16,
            }}
        >
            {/* Backdrop */}
            <View
                {...pressHandlers(onClose)}
                style={{
                    position: "absolute",
                    top: 0,
                    left: 0,
                    right: 0,
                    bottom: 0,
                    backgroundColor: "rgba(0,0,0,0.5)",
                }}
            />

            {/* Content card */}
            <View
                {...pressHandlers(() => { }, true)}
                style={{
                    width: "100%",
                    maxWidth: compact ? undefined : 420,
                    maxHeight: compact ? "92%" : "90%",
                    backgroundColor: theme.panel,
                    borderRadius: compact ? 0 : 18,
                    borderTopLeftRadius: compact ? 24 : 18,
                    borderTopRightRadius: compact ? 24 : 18,
                    borderWidth: compact ? 0 : 1,
                    borderColor,
                    overflow: "hidden",
                    paddingBottom: compact ? Math.max(insets.bottom, 8) : 0,
                    ...(isWeb ? ({ boxShadow: compact ? "0 -8px 32px rgba(15,23,42,0.18)" : "0 24px 64px rgba(15,23,42,0.28)" } as any) : null),
                }}
            >
                {compact ? (
                    <View style={{ alignItems: "center", paddingTop: 10 }}>
                        <View style={{ width: 40, height: 4, borderRadius: 2, backgroundColor: borderColor }} />
                    </View>
                ) : null}
                {/* Header */}
                <View
                    style={{
                        flexDirection: "row",
                        alignItems: "center",
                        justifyContent: "space-between",
                        padding: 16,
                        borderBottomWidth: 1,
                        borderBottomColor: borderColor,
                    }}
                >
                    <View style={{ flex: 1, marginRight: 8 }}>
                        <Text
                            style={{
                                fontFamily: theme.font.bold,
                                fontSize: 12,
                                letterSpacing: 1,
                                textTransform: "uppercase",
                                color: isEditing ? C.strong : theme.primary,
                                marginBottom: 2,
                            }}
                        >
                            {isEditing ? tx('Already in cart') : tx('Add to cart')}
                        </Text>
                        <Text
                            style={{
                                fontFamily: theme.font.bold,
                                fontSize: theme.fontSize.base,
                                color: theme.text,
                            }}
                        >
                            {isEditing ? tx('Update quantity') : tx('Set quantity')}
                        </Text>
                    </View>

                    <View
                        {...pressHandlers(onClose)}
                        accessibilityRole="button"
                        accessibilityLabel={tx('Close')}
                        style={{
                            width: 30,
                            height: 30,
                            borderRadius: 15,
                            alignItems: "center",
                            justifyContent: "center",
                            backgroundColor: subtleBg,
                            ...webPointer,
                        }}
                    >
                        <X size={14} color={theme.text} />
                    </View>
                </View>

                {/* Product preview */}
                <View style={{ flexDirection: "row", padding: 16 }}>
                    <View
                        style={{
                            width: 64,
                            height: 64,
                            borderRadius: 10,
                            backgroundColor: subtleBg,
                            overflow: "hidden",
                            marginRight: 12,
                        }}
                    >
                        <ImageWithFallback
                            uri={getReceiptImage(product)}
                            size={64}
                        />
                    </View>
                    <View style={{ flex: 1, justifyContent: "center" }}>
                        <Text
                            numberOfLines={2}
                            style={{
                                fontFamily: theme.font.bold,
                                fontSize: theme.fontSize.base,
                                color: theme.text,
                            }}
                        >
                            {getReceiptName(product)}
                        </Text>
                        <Text
                            style={{
                                marginTop: 2,
                                fontFamily: theme.font.regular,
                                fontSize: theme.fontSize.xs,
                                color: theme.textDark,
                            }}
                        >
                            {product.unit_of_receipt || tx('unit')} {tx('· {stock} available', { stock })}
                        </Text>
                        <Text
                            style={{
                                fontFamily: theme.font.bold,
                                fontSize: theme.fontSize.sm,
                                color: theme.primary,
                                marginTop: 4,
                            }}
                        >
                            {tx('KES {receiptPrice} /', { receiptPrice: formatMoney(getReceiptPrice(product)) })}
                            {product.unit_of_receipt || tx('unit')}
                        </Text>
                    </View>
                </View>

                {/* Quantity stepper */}
                <View style={{ paddingHorizontal: 16, paddingBottom: 16 }}>
                    <Text
                        style={{
                            fontFamily: theme.font.bold,
                            fontSize: 12,
                            letterSpacing: 0.6,
                            textTransform: "uppercase",
                            color: theme.textDark,
                            marginBottom: 8,
                        }}
                    >
                        {tx('Quantity')}
                    </Text>

                    <View
                        style={{
                            flexDirection: "row",
                            alignItems: "center",
                            borderRadius: 10,
                            borderWidth: 1,
                            borderColor,
                            backgroundColor: subtleBg,
                            paddingHorizontal: 6,
                            height: stepH,
                        }}
                    >
                        <View
                            {...pressHandlers(() =>
                                setQtyText(String(Math.max(1, qty - 1))),
                            )}
                            accessibilityRole="button"
                            accessibilityLabel={tx('Decrease quantity')}
                            style={{
                                width: compact ? 44 : 34,
                                height: compact ? 44 : 34,
                                borderRadius: 8,
                                alignItems: "center",
                                justifyContent: "center",
                                opacity: qty <= 1 ? 0.4 : 1,
                                ...(qty <= 1 ? {} : webPointer),
                            }}
                        >
                            <Minus size={16} color={theme.text} />
                        </View>

                        <TextInput
                            value={qtyText}
                            onChangeText={(t) =>
                                setQtyText(t.replace(/[^0-9]/g, ""))
                            }
                            keyboardType="number-pad"
                            inputMode="numeric"
                            selectTextOnFocus
                            style={{
                                flex: 1,
                                textAlign: "center",
                                fontFamily: theme.font.bold,
                                fontSize: theme.fontSize.lg,
                                color: theme.text,
                                ...webNoOutline,
                            }}
                        />

                        <View
                            {...pressHandlers(() =>
                                setQtyText(String(Math.min(stock, qty + 1))),
                            )}
                            accessibilityRole="button"
                            accessibilityLabel={tx('Increase quantity')}
                            style={{
                                width: compact ? 44 : 34,
                                height: compact ? 44 : 34,
                                borderRadius: 8,
                                alignItems: "center",
                                justifyContent: "center",
                                opacity: qty >= stock ? 0.4 : 1,
                                ...(qty >= stock ? {} : webPointer),
                            }}
                        >
                            <Plus size={16} color={theme.text} />
                        </View>
                    </View>

                    <Text
                        style={{
                            marginTop: 6,
                            fontFamily: theme.font.regular,
                            fontSize: theme.fontSize.xs,
                            color: qty > stock ? C.danger : theme.textDark,
                        }}
                    >
                        {qty > stock
                            ? tx('Only {stock} in stock', { stock })
                            : isEditing
                                ? tx('Currently {existingQuantity} — will become {qty}', { existingQuantity, qty })
                                : tx('Will add {qty} {value}', { qty, value: qty === 1 ? tx('unit') : tx('units') })}
                    </Text>
                </View>

                {/* Actions */}
                <View
                    style={{
                        flexDirection: "row",
                        paddingHorizontal: 16,
                        paddingBottom: 16,
                    }}
                >
                    {isEditing && (
                        <View
                            {...pressHandlers(handleRemove)}
                            accessibilityRole="button"
                            accessibilityLabel={tx('Remove from cart')}
                            style={{
                                width: btnH,
                                height: btnH,
                                borderRadius: 10,
                                alignItems: "center",
                                justifyContent: "center",
                                backgroundColor: C.a(C.danger, 0.1),
                                borderWidth: 1,
                                borderColor: C.a(C.danger, 0.35),
                                marginRight: 8,
                                ...webPointer,
                            }}
                        >
                            <Trash2 size={16} color={C.danger} />
                        </View>
                    )}

                    <View
                        {...pressHandlers(onClose)}
                        accessibilityRole="button"
                        accessibilityLabel={tx('Cancel')}
                        style={{
                            flex: 1,
                            height: btnH,
                            borderRadius: 10,
                            alignItems: "center",
                            justifyContent: "center",
                            backgroundColor: subtleBg,
                            marginRight: 8,
                            ...webPointer,
                        }}
                    >
                        <Text
                            numberOfLines={1}
                            adjustsFontSizeToFit
                            minimumFontScale={0.8}
                            style={{
                                fontFamily: theme.font.bold,
                                fontSize: theme.fontSize.sm,
                                color: theme.text,
                            }}
                        >
                            {tx('Cancel')}
                        </Text>
                    </View>

                    <View
                        {...pressHandlers(handleSubmit)}
                        accessibilityRole="button"
                        accessibilityLabel={
                            isEditing ? tx('Update quantity') : tx('Add to cart')
                        }
                        accessibilityState={{ disabled: !canSubmit }}
                        style={{
                            flex: 1,
                            height: btnH,
                            borderRadius: 10,
                            alignItems: "center",
                            justifyContent: "center",
                            backgroundColor: theme.primary,
                            opacity: canSubmit ? 1 : 0.5,
                            ...(canSubmit ? webPointer : {}),
                        }}
                    >
                        <Text
                            numberOfLines={1}
                            adjustsFontSizeToFit
                            minimumFontScale={0.8}
                            style={{
                                fontFamily: theme.font.bold,
                                fontSize: theme.fontSize.sm,
                                color: "#fff",
                            }}
                        >
                            {isEditing ? tx('Update') : tx('Add to cart')}
                        </Text>
                    </View>
                </View>
            </View>
        </View>
    );

    if (isWeb) {
        return overlay;
    }

    return (
        <Modal
            visible={visible}
            transparent
            animationType={compact ? "slide" : "fade"}
            onRequestClose={onClose}
            statusBarTranslucent
        >
            {overlay}
        </Modal>
    );
}