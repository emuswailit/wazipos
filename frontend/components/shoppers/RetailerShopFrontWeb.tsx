// components/shoppers/RetailerShopFrontWeb.tsx
import type { DeliveryMethod } from "@/components/common/DeliveryMethodSelector";
import RecordPaymentModal from "@/components/common/RecordPaymentModal";
import { useAlert } from "@/components/common/AlertProvider";
import { PlanBanner, PlanFormSheet, type PlanDetails } from "@/components/shopping/plans/PlanParts";
import { checkPlan, describeCheck } from "@/utils/shoppingPlans";
import { router } from "expo-router";
import { useAuth } from "@/context/AuthContext";
import { useShopperCart } from "@/context/ShopperCartContext";
import type { CustomerOrder, RetailerReceipt } from "@/databases/types";
import {
    CUSTOMER_PAYMENT_CONFIG,
    type RecordPaymentConfig,
} from "@/hooks/useRecordPayment";
import {
    getReceiptCategory,
    getReceiptDiscountPercent,
    getReceiptImage,
    getReceiptKey,
    getReceiptName,
    getReceiptOriginalPrice,
    getReceiptPrice,
    getReceiptStock,
    InventorySortKey,
    useRetailerInventory,
} from "@/hooks/useRetailerInventory";
import { useRuntimeClass } from "@/hooks/useRuntimeClass";
import {
    ArrowDownUp,
    ArrowLeft,
    Building2,
    Check,
    LayoutGrid,
    Package,
    Search,
    ShoppingCart,
    SlidersHorizontal,
    X,
} from "lucide-react-native";
import React, {
    useCallback,
    useEffect,
    useMemo,
    useRef,
    useState,
} from "react";
import {
    ActivityIndicator,
    FlatList,
    Image,
    LayoutChangeEvent,
    Modal,
    Platform,
    Pressable, // 🟢 GUARANTEED IMPORT
    ScrollView,
    Text,
    TextInput,
    TouchableOpacity,
    useWindowDimensions,
    View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";



import RetailerCartPanel, {
    type CustomerAddress,
} from "./RetailerCartPanel";
import RetailerQuantityModal from "./RetailerQuantityModal";
import type { RetailerShopFrontProps } from "./RetailerShopFront";

type AppTheme = ReturnType<typeof useAuth>["theme"];

type ExtendedProps = RetailerShopFrontProps;

const isWeb = Platform.OS === "web";
const webNoOutline = isWeb ? ({ outlineStyle: "none" } as any) : undefined;

const TABLET_BREAKPOINT = 640;
const THREE_COLUMN_BREAKPOINT = 1200;
const CATEGORIES_RAIL_WIDTH = 260;
const CART_PANEL_WIDTH = 340;
const H_PADDING_DESKTOP = 24;
const H_PADDING_MOBILE = 16;
const GRID_GAP_DESKTOP = 18;
const GRID_GAP_MOBILE = 14;
const HOVER_SCALE = 1.12;
const HOVER_OUT_DELAY_MS = 60;
const IMAGE_ASPECT_RATIO = 0.65;
const SUCCESS = "#16a34a";
const NARROW_COLUMNS = 2;

const SORTS: { key: InventorySortKey; label: string }[] = [
    { key: "relevance", label: "Featured" },
    { key: "price-asc", label: "Price · Low" },
    { key: "price-desc", label: "Price · High" },
    { key: "name-asc", label: "A→Z" },
    { key: "stock", label: "In stock" },
];

const ProductImage: React.FC<{
    uri?: string;
    width: number;
    height: number;
    isDarkMode: boolean;
}> = ({ uri, width, height, isDarkMode }) => {
    const [errored, setErrored] = useState(false);
    useEffect(() => {
        setErrored(false);
    }, [uri]);
    const showImage = uri && !errored;
    const backdrop = isDarkMode ? "#111827" : "#f4f6f8";

    return (
        <View
            className="items-center justify-center overflow-hidden"
            style={{ width, height, backgroundColor: backdrop }}
        >
            {showImage ? (
                <Image
                    source={{ uri }}
                    style={{ width, height }}
                    resizeMode="contain"
                    onError={() => setErrored(true)}
                />
            ) : (
                <Package
                    size={Math.max(22, Math.min(width, height) * 0.22)}
                    color={
                        isDarkMode
                            ? "rgba(148,163,184,0.4)"
                            : "rgba(100,116,139,0.35)"
                    }
                    strokeWidth={1.5}
                />
            )}
        </View>
    );
};

interface ProductCardProps {
    product: RetailerReceipt;
    width: number;
    theme: AppTheme;
    isDarkMode: boolean;
    borderColor: string;
    inCartQuantity: number;
    onAddToCart: (receipt: RetailerReceipt) => void;
}

const ProductCardBase: React.FC<ProductCardProps> = ({
    product,
    width,
    theme,
    isDarkMode,
    borderColor,
    inCartQuantity,
    onAddToCart,
}) => {
    const [hovered, setHovered] = useState(false);
    const hoverOutTimer = useRef<any>(null);

    useEffect(() => {
        return () => {
            if (hoverOutTimer.current) clearTimeout(hoverOutTimer.current);
        };
    }, []);

    const name = getReceiptName(product);
    const category = getReceiptCategory(product);
    const price = getReceiptPrice(product);
    const originalPrice = getReceiptOriginalPrice(product);
    const discountPercent = getReceiptDiscountPercent(product);
    const stock = getReceiptStock(product);
    const image = getReceiptImage(product);
    const unit = product.unit_of_receipt || "unit";

    const imageHeight = Math.round(width * IMAGE_ASPECT_RATIO);

    const hasDiscount =
        discountPercent > 0 && originalPrice > 0 && originalPrice > price;
    const outOfStock = stock <= 0;
    const lowStock = !outOfStock && stock <= 5;
    const onCart = inCartQuantity > 0;

    const handleHoverIn = () => {
        if (hoverOutTimer.current) {
            clearTimeout(hoverOutTimer.current);
            hoverOutTimer.current = null;
        }
        setHovered(true);
    };

    const handleHoverOut = () => {
        if (hoverOutTimer.current) clearTimeout(hoverOutTimer.current);
        hoverOutTimer.current = setTimeout(
            () => setHovered(false),
            HOVER_OUT_DELAY_MS,
        );
    };

    const handleAdd = () => {
        if (outOfStock) return;
        onAddToCart(product);
    };

    const hoverTransform =
        isWeb && hovered
            ? { transform: [{ scale: HOVER_SCALE }], zIndex: 100 }
            : { zIndex: 1 };

    const ctaBackground = outOfStock
        ? isDarkMode
            ? "#1e293b"
            : "#e2e8f0"
        : onCart
            ? SUCCESS
            : isWeb && hovered
                ? theme.primary
                : isDarkMode
                    ? "#1e40af"
                    : theme.primary;
    const ctaForeground = outOfStock
        ? isDarkMode
            ? "#475569"
            : "#94a3b8"
        : "#fff";
    const ctaLabel = outOfStock
        ? "Unavailable"
        : onCart
            ? `In cart · ${inCartQuantity}`
            : "Add to cart";

    return (
        <View
            className="relative cursor-pointer"
            style={{
                width,
                ...(isWeb ? ({ transitionDuration: "180ms" } as any) : null),
                ...hoverTransform,
            }}
            {...(isWeb
                ? ({
                    onMouseEnter: handleHoverIn,
                    onMouseLeave: handleHoverOut,
                } as any)
                : {})}
        >
            <Pressable
                onPress={handleAdd}
                disabled={outOfStock}
                accessibilityRole="button"
                accessibilityLabel={`${name}, KES ${price.toFixed(0)}`}
                className="rounded-xl border overflow-hidden"
                style={{
                    backgroundColor: theme.panel,
                    borderColor: isWeb && hovered ? theme.primary : borderColor,
                    ...(isWeb ? ({ transitionDuration: "180ms" } as any) : null),
                    ...(isWeb && hovered
                        ? {
                            shadowColor: "#000",
                            shadowOffset: { width: 0, height: 12 },
                            shadowOpacity: isDarkMode ? 0.5 : 0.18,
                            shadowRadius: 24,
                            elevation: 12,
                        }
                        : {
                            shadowColor: "#000",
                            shadowOffset: { width: 0, height: 1 },
                            shadowOpacity: isDarkMode ? 0.2 : 0.04,
                            shadowRadius: 3,
                            elevation: 1,
                        }),
                }}
            >
                <View className="relative">
                    <ProductImage
                        uri={image}
                        width={width}
                        height={imageHeight}
                        isDarkMode={isDarkMode}
                    />
                    {hasDiscount && (
                        <View
                            className="absolute top-2 left-2 px-2 py-1 rounded-full"
                            style={{
                                backgroundColor: "#dc2626",
                                shadowColor: "#dc2626",
                                shadowOffset: { width: 0, height: 2 },
                                shadowOpacity: 0.3,
                                shadowRadius: 4,
                            }}
                        >
                            <Text
                                className="text-[10px] font-bold text-white tracking-wider leading-3"
                                style={{ fontFamily: theme.font.bold }}
                            >
                                −{discountPercent}%
                            </Text>
                        </View>
                    )}
                    {onCart && (
                        <View
                            className="absolute top-2 right-2 min-w-[28px] h-7 rounded-full px-2 flex-row items-center justify-center"
                            style={{
                                backgroundColor: SUCCESS,
                                shadowColor: SUCCESS,
                                shadowOffset: { width: 0, height: 2 },
                                shadowOpacity: 0.3,
                                shadowRadius: 4,
                            }}
                        >
                            <ShoppingCart size={11} color="#fff" />
                            <Text
                                className="ml-1 text-[11px] font-bold text-white leading-3"
                                style={{ fontFamily: theme.font.bold }}
                            >
                                {inCartQuantity}
                            </Text>
                        </View>
                    )}
                    {outOfStock && (
                        <View
                            className="absolute inset-0 items-center justify-center"
                            style={{
                                backgroundColor: isDarkMode
                                    ? "rgba(15,23,42,0.72)"
                                    : "rgba(255,255,255,0.72)",
                            }}
                        >
                            <View
                                className="px-2.5 py-1 rounded-full"
                                style={{ backgroundColor: "#dc2626" }}
                            >
                                <Text
                                    className="text-[10px] font-bold text-white tracking-widest uppercase"
                                    style={{ fontFamily: theme.font.bold }}
                                >
                                    Out of stock
                                </Text>
                            </View>
                        </View>
                    )}
                </View>
                <View className="p-2.5">
                    <Text
                        className="text-[9px] font-semibold tracking-wider uppercase opacity-75"
                        style={{
                            fontFamily: theme.font.semibold,
                            color: theme.textDark,
                        }}
                    >
                        {category}
                    </Text>
                    <Text
                        className="text-[13px] font-semibold leading-[17px] mt-1 min-h-[32px]"
                        style={{
                            fontFamily: theme.font.semibold,
                            color: theme.text,
                        }}
                        numberOfLines={2}
                    >
                        {name}
                    </Text>
                    <View className="flex-row items-baseline mt-1">
                        <Text
                            className="text-[15px] font-bold tracking-tight"
                            style={{
                                fontFamily: theme.font.bold,
                                color: hasDiscount ? "#dc2626" : theme.text,
                            }}
                        >
                            KES {price.toFixed(0)}
                        </Text>
                        {hasDiscount && (
                            <Text
                                className="ml-1.5 text-[11px] line-through opacity-75"
                                style={{
                                    fontFamily: theme.font.regular,
                                    color: theme.textDark,
                                }}
                            >
                                {originalPrice.toFixed(0)}
                            </Text>
                        )}
                        <View className="flex-1" />
                        <Text
                            className="text-[10px] opacity-75"
                            style={{
                                fontFamily: theme.font.regular,
                                color: theme.textDark,
                            }}
                        >
                            /{unit}
                        </Text>
                    </View>
                    <View className="flex-row items-center mt-1">
                        <View
                            className="w-1.5 h-1.5 rounded-full mr-1.5"
                            style={{
                                backgroundColor: outOfStock
                                    ? "#dc2626"
                                    : lowStock
                                        ? "#f59e0b"
                                        : SUCCESS,
                            }}
                        />
                        <Text
                            className="text-[10px] font-medium"
                            style={{
                                fontFamily: theme.font.medium,
                                color: outOfStock
                                    ? "#dc2626"
                                    : lowStock
                                        ? "#f59e0b"
                                        : theme.textDark,
                                opacity: outOfStock || lowStock ? 1 : 0.85,
                            }}
                        >
                            {outOfStock
                                ? "Currently unavailable"
                                : lowStock
                                    ? `Only ${stock} left`
                                    : `${stock.toLocaleString()} in stock`}
                        </Text>
                    </View>
                    <View
                        className="mt-2 h-8 rounded-lg flex-row items-center justify-center"
                        style={{
                            backgroundColor: ctaBackground,
                            opacity: outOfStock ? 0.6 : 1,
                            ...(isWeb
                                ? ({ transitionDuration: "160ms" } as any)
                                : null),
                        }}
                    >
                        <ShoppingCart size={13} color={ctaForeground} />
                        <Text
                            className="ml-1.5 font-semibold tracking-wide"
                            numberOfLines={1}
                            adjustsFontSizeToFit
                            minimumFontScale={0.75}
                            style={{
                                flexShrink: 1,
                                fontFamily: theme.font.semibold,
                                // Narrow cards (two per row on phones): a smaller label that still fits.
                                fontSize: width < 150 ? 10.5 : width < 180 ? 11 : 12,
                                color: ctaForeground,
                            }}
                        >
                            {ctaLabel}
                        </Text>
                    </View>
                </View>
            </Pressable>
        </View>
    );
};

// Memoized: the grid re-renders on every cart change (extraData), and only the
// card whose quantity changed should redraw — keeps native scrolling smooth.
const ProductCard = React.memo(ProductCardBase);

const CategoriesRail: React.FC<{
    categories: { name: string; count: number }[];
    selected: string;
    onSelect: (name: string) => void;
    theme: AppTheme;
    isDarkMode: boolean;
}> = ({ categories, selected, onSelect, theme, isDarkMode }) => {
    const borderColor = isDarkMode ? "#1e293b" : "#e8edf2";
    const all = categories.find((c) => c.name === "All");
    const rest = categories.filter((c) => c.name !== "All");

    const renderItem = (
        item: { name: string; count: number },
        isFirst = false,
    ) => {
        const active = selected === item.name;
        return (
            <TouchableOpacity
                key={item.name}
                onPress={() => onSelect(item.name)}
                activeOpacity={0.8}
                className={`flex-row items-center px-4 py-2.5 cursor-pointer ${!isFirst ? "border-t" : ""}`}
                style={{
                    borderTopColor: isDarkMode ? "#111827" : "#f4f6f8",
                    backgroundColor: active
                        ? isDarkMode
                            ? "rgba(59,130,246,0.08)"
                            : "rgba(0,86,179,0.05)"
                        : "transparent",
                }}
            >
                <View
                    className="w-[15px] h-[15px] rounded border-[1.5px] items-center justify-center mr-2.5 shrink-0"
                    style={{
                        borderColor: active ? theme.primary : borderColor,
                        backgroundColor: active ? theme.primary : "transparent",
                    }}
                >
                    {active && <Check size={10} color="#fff" strokeWidth={3} />}
                </View>
                <Text
                    className="flex-1 text-[11px] leading-[14px] tracking-wide uppercase"
                    style={{
                        fontFamily: active
                            ? theme.font.semibold
                            : theme.font.regular,
                        color: active ? theme.text : theme.textDark,
                    }}
                    numberOfLines={2}
                >
                    {item.name}
                </Text>
                <Text
                    className="ml-2 text-[10px] shrink-0"
                    style={{
                        fontFamily: theme.font.medium,
                        color: theme.textDark,
                        opacity: active ? 1 : 0.7,
                    }}
                >
                    {item.count}
                </Text>
            </TouchableOpacity>
        );
    };

    return (
        <View
            className="flex-1 border-r overflow-hidden"
            style={{ backgroundColor: theme.panel, borderRightColor: borderColor }}
        >
            <View
                className="flex-row items-center px-4 py-3 border-b"
                style={{ borderBottomColor: borderColor }}
            >
                <LayoutGrid size={12} color={theme.textDark} />
                <Text
                    className="ml-1.5 text-[10px] font-bold tracking-wider uppercase"
                    style={{ fontFamily: theme.font.bold, color: theme.textDark }}
                >
                    Categories
                </Text>
            </View>
            <ScrollView
                className="flex-1"
                contentContainerStyle={{ paddingBottom: 16 }}
                showsVerticalScrollIndicator
            >
                {all && renderItem(all, true)}
                {rest.map((c) => renderItem(c))}
            </ScrollView>
        </View>
    );
};

export default function RetailerShopFrontWeb({
    retailerId,
    retailerName,
    retailerType,
    retailerLocation,
    onBack,
    retailerLat = 0.0,
    retailerLng = 0.0,
    shopperLat,
    shopperLng,
}: ExtendedProps) {
    const { theme, isDarkMode } = useAuth();
    const { width: windowWidth } = useWindowDimensions();
    const insets = useSafeAreaInsets();
    const runtimeClass = useRuntimeClass();
    const isMobileWeb = runtimeClass === "mobile-web";
    const isDesktopWeb = runtimeClass === "desktop-web";
    const cart = useShopperCart();
    const alert = useAlert();

    /* ---- Shopping plans: save the basket for later, or pay a plan ---- */
    const [savePlanOpen, setSavePlanOpen] = useState(false);
    const [savingPlan, setSavingPlan] = useState(false);
    const paidRef = useRef(false);
    const savePlan = async (d: PlanDetails) => {
        setSavingPlan(true);
        try {
            const p = await cart.saveAsPlan(d);
            setSavePlanOpen(false);
            if (p) {
                alert("Plan saved", `“${p.title}” is on this phone with ${p.items.length} item${p.items.length === 1 ? "" : "s"}. Open it from Shopping → My Plans and pay by mobile money when you’re ready.`, [
                    { text: "Keep shopping", style: "cancel" },
                    { text: "Open My Plans", onPress: () => router.push("/plans" as any) },
                ], "success");
            }
        } finally {
            setSavingPlan(false);
        }
    };
    const offerPlanInstead = () => {
        if (cart.plan || cart.itemCount === 0) return;
        alert("Not ready to pay?", "Save this basket as a plan. It stays on your phone, and you can pay for it by mobile money whenever you’re ready.", [
            { text: "Not now", style: "cancel" },
            { text: "Save as plan", onPress: () => setSavePlanOpen(true) },
        ]);
    };

    const [productsColumnWidth, setProductsColumnWidth] = useState(0);
    const [filtersSheetOpen, setFiltersSheetOpen] = useState(false);
    const [cartSheetOpen, setCartSheetOpen] = useState(false);
    const [modalProduct, setModalProduct] = useState<RetailerReceipt | null>(null);
    const [payingOrder, setPayingOrder] = useState<CustomerOrder | null>(null);

    const [deliveryMethod, setDeliveryMethod] = useState<DeliveryMethod>("PICKUP");
    // Delivery: the shopper's location and the chosen option (priced by the
    // server for that location); its total is the delivery fee.
    // Opened from Adjacent Stores: start with the shopper's current location pinned.
    const [customerAddress, setCustomerAddress] = useState<CustomerAddress | null>(() =>
        shopperLat !== undefined && shopperLng !== undefined
            ? { name: "", phone: "", label: "My current location", latitude: shopperLat, longitude: shopperLng }
            : null,
    );
    const [deliveryOptionKey, setDeliveryOptionKey] = useState<string | null>(null);
    const [shippingCost, setShippingCost] = useState<number | null>(null);


    const {
        filtered,
        products,
        categories,
        searchQuery,
        setSearchQuery,
        category,
        setCategory,
        sort,
        setSort,
        inStockOnly,
        setInStockOnly,
        status,
        error,
        isLoading,
        reload: reloadInventory,
    } = useRetailerInventory(retailerId);

    /* ---- Plans use real prices: re-price the plan from the shop's live stock
     *      once per opening, and say what changed. ---- */
    const repricedRef = useRef<string | null>(null);
    useEffect(() => {
        const plan = cart.plan;
        if (!plan || status !== "loaded" || repricedRef.current === plan.id) return;
        repricedRef.current = plan.id;
        const { items, checks, summary } = checkPlan(plan, products, getReceiptPrice);
        void cart.applyPlanCheck(items, checks);
        const msg = describeCheck(summary);
        if (msg) alert("Plan updated to today’s prices", msg, undefined, summary.out.length || summary.low.length || summary.gone.length ? "danger" : "default");
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [cart.plan?.id, status, products]);

    const borderColor = isDarkMode ? "#1e293b" : "#e8edf2";
    const subtleBg = isDarkMode ? "#0f172a" : "#f1f5f9";
    const subtleBorder = isDarkMode ? "#1e293b" : "#e2e8f0";
    const showThreeColumn = isDesktopWeb && windowWidth >= THREE_COLUMN_BREAKPOINT;

    const { H_PADDING, GRID_GAP } = useMemo(() => {
        if (isMobileWeb || windowWidth < TABLET_BREAKPOINT)
            return { H_PADDING: H_PADDING_MOBILE, GRID_GAP: GRID_GAP_MOBILE };
        return { H_PADDING: H_PADDING_DESKTOP, GRID_GAP: GRID_GAP_DESKTOP };
    }, [windowWidth, isMobileWeb]);

    const effectiveColumnWidth = useMemo(() => {
        if (showThreeColumn)
            return Math.max(0, windowWidth - CATEGORIES_RAIL_WIDTH - CART_PANEL_WIDTH);
        return productsColumnWidth > 0 ? productsColumnWidth : windowWidth;
    }, [showThreeColumn, productsColumnWidth, windowWidth]);

    const innerGridWidth = Math.max(0, effectiveColumnWidth - H_PADDING * 2);

    const columns = useMemo(() => {
        if (isMobileWeb || !showThreeColumn) return NARROW_COLUMNS;
        return 3;
    }, [showThreeColumn, isMobileWeb]);

    const cardWidth = useMemo(() => {
        if (innerGridWidth <= 0) return 0;
        const usable = innerGridWidth - GRID_GAP * (columns - 1);
        if (usable <= 0) return 0;
        return Math.floor(usable / columns);
    }, [innerGridWidth, columns, GRID_GAP]);

    const handleProductsColumnLayout = useCallback((e: LayoutChangeEvent) => {
        const next = e.nativeEvent.layout.width;
        if (next > 0) setProductsColumnWidth(next);
    }, []);

    const activeFilterCount = useMemo(() => {
        let n = 0;
        if (category && category !== "All") n++;
        if (inStockOnly) n++;
        return n;
    }, [category, inStockOnly]);

    const clearAllFilters = useCallback(() => {
        setCategory("All");
        setInStockOnly(false);
        setSort("relevance");
    }, [setCategory, setInStockOnly, setSort]);

    const cartItemCount = cart.itemCount;
    const topPad = isWeb ? 16 : 54;

    /* ---- Before mobile money: re-check the cart against the shop's current stock.
     *      The server charges today's prices whatever the app shows, so say
     *      what changed first; items out of stock or no longer sold block payment. ---- */
    const [checkingOut, setCheckingOut] = useState(false);
    const handleRequestCloseOrder = useCallback(
        async (o: CustomerOrder) => {
            if (checkingOut) return;
            setCheckingOut(true);
            try {
                const fresh = await reloadInventory();
                if (!fresh) {
                    setPayingOrder(o); // couldn't check: the server still prices it
                    return;
                }
                const asPlan = { ...(cart.plan ?? {}), items: o.order_items ?? [] } as any;
                const { items, checks, changed, summary } = checkPlan(asPlan, fresh, getReceiptPrice);
                const blocking = summary.out.length + summary.gone.length + summary.low.length;
                if (!changed.length && !blocking) {
                    setPayingOrder(o);
                    return;
                }
                // New prices into the cart (and the plan, when paying one).
                const byId = new Map(fresh.map((r: any) => [String(r.remote_id || r.id || ""), r]));
                for (const it of changed) {
                    const r = byId.get(String(it.retailer_receipt));
                    if (r) cart.addOrUpdate(r, Number(it.purchased_quantity ?? 1));
                }
                if (cart.plan) void cart.applyPlanCheck(items, checks);
                const msg = describeCheck(summary) ?? "";
                const total = items.reduce((t, it) => t + Number(it.purchased_quantity ?? 0) * Number(it.receipt_details?.final_unit_selling_price ?? it.item_net_price ?? 0), 0);
                const fmt = (n: number) => `KES ${Math.round(n).toLocaleString()}`;
                if (blocking) {
                    alert("Check your cart before paying", `${msg}\n\nUpdate the quantities or remove those items, then pay.`, [{ text: "Review cart", style: "cancel" }], "danger");
                } else {
                    alert("Prices changed", msg, [
                        { text: "Review cart", style: "cancel" },
                        { text: `Pay ${fmt(total)}`, onPress: () => setPayingOrder({ ...o, order_items: items } as CustomerOrder) },
                    ]);
                }
            } finally {
                setCheckingOut(false);
            }
        },
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [checkingOut, reloadInventory, cart.plan, cart.addOrUpdate, cart.applyPlanCheck],
    );

    const handleDeliveryMethodChange = useCallback((m: DeliveryMethod) => {
        setDeliveryMethod(m);
        if (m === "PICKUP") {
            setDeliveryOptionKey(null);
            setShippingCost(null);
        }
    }, []);

    const handleDeliveryOptionChange = useCallback((key: string | null, total: number | null) => {
        setDeliveryOptionKey(key);
        setShippingCost(total);
    }, []);

    const customerConfig = useMemo<RecordPaymentConfig>(
        () => ({
            ...CUSTOMER_PAYMENT_CONFIG,
            // A shopper's own order at this shop: the shopper endpoint (the staff one files
            // orders under the user's own business). Paid by mobile money only (system till);
            // the order's payment is followed live over the payment WebSocket.
            api: 'retailClient',
            paymentAction: 'CreateCustomerOrderByCustomer',
            allowedMethodTitles: ['MOBILE MONEY'],
            buildPaymentPayload: ({ selectedMethod, mobileNumber }) => {
                const order = payingOrder;
                const orderItems = (order?.order_items ?? []).map((it: any) => {
                    const receipt =
                        it.receipt_details || it.retailer_receipt_details || it;
                    const finalPrice = Number(
                        receipt.final_unit_selling_price ??
                        receipt.unit_selling_price ??
                        it.item_net_price ??
                        0,
                    );
                    return {
                        purchased_quantity: Number(it.purchased_quantity ?? 1),
                        retailer_receipt: String(
                            it.retailer_receipt || receipt.id || "",
                        ),
                        // One row per SKU: the shop's lines are used expiring first (backend products/skus.py).
                        ...(receipt.sku ? { sku: String(receipt.sku), split_by_sku: true } : {}),
                        unit_of_issue: String(
                            it.unit_of_issue ?? receipt.unit_of_receipt ?? "PIECE",
                        ).toUpperCase(),
                        final_unit_selling_price: finalPrice,
                    };
                });

                const isDelivery = deliveryMethod === "DELIVERY" && !!deliveryOptionKey;

                return {
                    action: 'CreateCustomerOrderByCustomer',
                    customer_order_details: {
                        // The shop being bought from (else the order lands on the shopper's own business).
                        entity: retailerId,
                        city_name: "",
                        customer_name: customerAddress?.name ?? "",
                        customer_phone: customerAddress?.phone || mobileNumber,
                        destination_latitude: isDelivery ? (customerAddress?.latitude ?? null) : null,
                        destination_longitude: isDelivery ? (customerAddress?.longitude ?? null) : null,
                        draft_id: order?.draft_id ?? "",
                        farness: "",
                        order_channel: Platform.OS === "web" ? "WEB" : Platform.OS === "ios" ? "IOS" : "ANDROID",
                        order_items: orderItems,
                        order_origin: "CUSTOMER",
                        origin_latitude: retailerLat,
                        origin_longitude: retailerLng,
                        payment_account_number: mobileNumber,
                        payment_method: selectedMethod.id,
                        reference_number: "",
                        // The server re-prices the chosen option; this is only what the shopper saw.
                        shipping_cost: isDelivery ? (shippingCost ?? 0) : 0.0,
                        delivery_method: isDelivery ? "DELIVERY" : "PICKUP",
                        delivery_option: isDelivery ? deliveryOptionKey : null,
                    },
                };
            },
        }),
        [
            retailerId,
            payingOrder,
            deliveryMethod,
            deliveryOptionKey,
            customerAddress,
            shippingCost,
            retailerLat,
            retailerLng,
        ],
    );

    const cartPanel = (
        <RetailerCartPanel
            onClose={showThreeColumn ? undefined : () => setCartSheetOpen(false)}
            bottomInset={showThreeColumn ? 0 : insets.bottom}
            onRequestCloseOrder={handleRequestCloseOrder}
            deliveryMethod={deliveryMethod}
            onDeliveryMethodChange={handleDeliveryMethodChange}
            retailerId={retailerId}
            deliveryOptionKey={deliveryOptionKey}
            onDeliveryOptionChange={handleDeliveryOptionChange}
            customerAddress={customerAddress}
            onCustomerAddressChange={setCustomerAddress}
            shippingCost={shippingCost}
            retailerName={retailerName}
            retailerLocation={retailerLocation}
            onSaveAsPlan={cart.plan ? undefined : () => setSavePlanOpen(true)}
            planTitle={cart.plan?.title}
        />
    );

    const SearchBox = (
        <View
            className="flex-1 min-w-0 flex-row items-center rounded-[10px] border px-3 h-[38px]"
            style={{ borderColor: subtleBorder, backgroundColor: subtleBg }}
        >
            <Search size={14} color={theme.textDark} />
            <TextInput
                placeholder="Search products, SKU…"
                placeholderTextColor={theme.textDark}
                value={searchQuery}
                onChangeText={setSearchQuery}
                autoCapitalize="none"
                autoCorrect={false}
                className="flex-1 min-w-0 h-full ml-2 text-[13px]"
                style={{
                    fontFamily: theme.font.regular,
                    color: theme.text,
                    ...webNoOutline,
                }}
            />
            {searchQuery.length > 0 && (
                <TouchableOpacity
                    onPress={() => setSearchQuery("")}
                    hitSlop={8}
                    className="cursor-pointer"
                >
                    <X size={14} color={theme.textDark} />
                </TouchableOpacity>
            )}
        </View>
    );

    const toolbar = (
        <View
            className="border-b z-[200]"
            style={{ backgroundColor: theme.panel, borderBottomColor: borderColor }}
        >
            <View className="px-6 pb-3" style={{ paddingTop: topPad }}>
                <View className="flex-row items-center mb-3">
                    <TouchableOpacity
                        onPress={onBack}
                        activeOpacity={0.8}
                        className="w-[34px] h-[34px] rounded-full items-center justify-center shrink-0 cursor-pointer"
                        style={{ backgroundColor: subtleBg }}
                    >
                        <ArrowLeft size={16} color={theme.text} />
                    </TouchableOpacity>
                    <View className="flex-1 min-w-0 mx-3">
                        <Text
                            className="text-[17px] font-bold"
                            style={{ fontFamily: theme.font.bold, color: theme.text }}
                            numberOfLines={1}
                        >
                            {retailerName ?? "Retailer"}
                        </Text>
                        <View className="flex-row items-center mt-0.5">
                            <Building2
                                size={11}
                                color={theme.textDark}
                                className="opacity-70 shrink-0"
                            />
                            <Text
                                className="ml-1 text-[11px] opacity-85 shrink"
                                style={{
                                    fontFamily: theme.font.regular,
                                    color: theme.textDark,
                                }}
                                numberOfLines={1}
                            >
                                {retailerType ?? "Retailer"}
                                {retailerLocation ? ` · ${retailerLocation}` : ""}
                            </Text>
                        </View>
                    </View>
                    <View
                        className="px-2.5 py-1.5 rounded-full shrink-0"
                        style={{ backgroundColor: subtleBg }}
                    >
                        <Text
                            className="text-[11px] font-semibold"
                            style={{
                                fontFamily: theme.font.semibold,
                                color: theme.textDark,
                            }}
                        >
                            {filtered.length}
                            {filtered.length !== products.length
                                ? ` / ${products.length}`
                                : ""}{" "}
                            items
                        </Text>
                    </View>
                </View>
                <View className="flex-row items-center gap-2">
                    {SearchBox}
                    {!showThreeColumn && (
                        <TouchableOpacity
                            onPress={() => setFiltersSheetOpen(true)}
                            activeOpacity={0.8}
                            className="flex-row items-center px-3 h-[38px] rounded-[10px] border shrink-0 cursor-pointer"
                            style={{
                                borderColor:
                                    activeFilterCount > 0
                                        ? theme.primary
                                        : subtleBorder,
                                backgroundColor:
                                    activeFilterCount > 0
                                        ? `${theme.primary}15`
                                        : "transparent",
                            }}
                        >
                            <SlidersHorizontal
                                size={14}
                                color={
                                    activeFilterCount > 0
                                        ? theme.primary
                                        : theme.textDark
                                }
                            />
                            <Text
                                className="ml-1.5 text-[12px] font-semibold"
                                style={{
                                    fontFamily: theme.font.semibold,
                                    color:
                                        activeFilterCount > 0
                                            ? theme.primary
                                            : theme.textDark,
                                }}
                            >
                                Filters
                            </Text>
                            {activeFilterCount > 0 && (
                                <View
                                    className="ml-1.5 min-w-[18px] h-[18px] rounded-full px-1 items-center justify-center"
                                    style={{ backgroundColor: theme.primary }}
                                >
                                    <Text
                                        className="text-[10px] font-bold text-white leading-3"
                                        style={{ fontFamily: theme.font.bold }}
                                    >
                                        {activeFilterCount}
                                    </Text>
                                </View>
                            )}
                        </TouchableOpacity>
                    )}
                </View>
                {showThreeColumn && (
                    <>
                        {categories.length > 1 && (
                            <View className="flex-row items-center mt-2.5">
                                <View className="flex-1 min-w-0">
                                    <FlatList
                                        horizontal
                                        data={categories}
                                        keyExtractor={(c) => c.name}
                                        showsHorizontalScrollIndicator={false}
                                        ItemSeparatorComponent={() => (
                                            <View className="w-1.5" />
                                        )}
                                        renderItem={({ item: c }) => {
                                            const active = category === c.name;
                                            return (
                                                <TouchableOpacity
                                                    onPress={() => setCategory(c.name)}
                                                    activeOpacity={0.8}
                                                    className="flex-row items-center px-3 py-1.5 rounded-full border cursor-pointer"
                                                    style={{
                                                        backgroundColor: active
                                                            ? theme.text
                                                            : subtleBg,
                                                        borderColor: active
                                                            ? theme.text
                                                            : subtleBorder,
                                                    }}
                                                >
                                                    <Text
                                                        className="max-w-[160px] text-[12px]"
                                                        style={{
                                                            fontFamily: active
                                                                ? theme.font.semibold
                                                                : theme.font.medium,
                                                            color: active
                                                                ? theme.panel
                                                                : theme.textDark,
                                                        }}
                                                        numberOfLines={1}
                                                    >
                                                        {c.name}
                                                    </Text>
                                                    {c.name !== "All" && (
                                                        <Text
                                                            className="ml-1.5 text-[10px] opacity-80"
                                                            style={{
                                                                fontFamily:
                                                                    theme.font.medium,
                                                                color: active
                                                                    ? "rgba(255,255,255,0.7)"
                                                                    : theme.textDark,
                                                            }}
                                                        >
                                                            {c.count}
                                                        </Text>
                                                    )}
                                                </TouchableOpacity>
                                            );
                                        }}
                                    />
                                </View>
                                <TouchableOpacity
                                    onPress={() => setInStockOnly((v) => !v)}
                                    activeOpacity={0.8}
                                    className="flex-row items-center px-3 h-8 rounded-[10px] border shrink-0 ml-2 cursor-pointer"
                                    style={{
                                        borderColor: inStockOnly
                                            ? theme.primary
                                            : subtleBorder,
                                        backgroundColor: inStockOnly
                                            ? `${theme.primary}15`
                                            : "transparent",
                                    }}
                                >
                                    <View
                                        className="w-3 h-3 rounded border-[1.5px] items-center justify-center mr-1.5"
                                        style={{
                                            borderColor: inStockOnly
                                                ? theme.primary
                                                : theme.textDark,
                                            backgroundColor: inStockOnly
                                                ? theme.primary
                                                : "transparent",
                                        }}
                                    >
                                        {inStockOnly && (
                                            <Text
                                                className="text-[8px] text-white font-bold leading-[9px]"
                                                style={{ fontFamily: theme.font.bold }}
                                            >
                                                ✓
                                            </Text>
                                        )}
                                    </View>
                                    <Text
                                        className="text-[12px] font-semibold"
                                        style={{
                                            fontFamily: theme.font.semibold,
                                            color: inStockOnly
                                                ? theme.primary
                                                : theme.textDark,
                                        }}
                                    >
                                        In stock
                                    </Text>
                                </TouchableOpacity>
                            </View>
                        )}
                        <View className="flex-row items-center mt-2.5">
                            <View className="mr-2 opacity-70 shrink-0">
                                <ArrowDownUp size={12} color={theme.textDark} />
                            </View>
                            <View className="flex-1 min-w-0">
                                <FlatList
                                    horizontal
                                    data={SORTS}
                                    keyExtractor={(s) => s.key}
                                    showsHorizontalScrollIndicator={false}
                                    ItemSeparatorComponent={() => <View className="w-1" />}
                                    renderItem={({ item: s }) => {
                                        const active = sort === s.key;
                                        return (
                                            <TouchableOpacity
                                                onPress={() => setSort(s.key)}
                                                activeOpacity={0.8}
                                                className="px-2.5 py-1 rounded-md cursor-pointer"
                                                style={{
                                                    backgroundColor: active
                                                        ? subtleBg
                                                        : "transparent",
                                                }}
                                            >
                                                <Text
                                                    className="text-[12px]"
                                                    style={{
                                                        fontFamily: active
                                                            ? theme.font.semibold
                                                            : theme.font.regular,
                                                        color: active
                                                            ? theme.text
                                                            : theme.textDark,
                                                        opacity: active ? 1 : 0.75,
                                                    }}
                                                >
                                                    {s.label}
                                                </Text>
                                            </TouchableOpacity>
                                        );
                                    }}
                                />
                            </View>
                        </View>
                    </>
                )}
            </View>
        </View>
    );

    const grid = (
        <View className="flex-1 min-h-0 overflow-hidden">
            {isLoading && products.length === 0 ? (
                <View className="flex-1 items-center justify-center">
                    <ActivityIndicator size="large" color={theme.primary} />
                    <Text
                        className="mt-3.5 text-sm"
                        style={{
                            fontFamily: theme.font.regular,
                            color: theme.textDark,
                        }}
                    >
                        Loading storefront…
                    </Text>
                </View>
            ) : status === "error" && products.length === 0 ? (
                <View className="flex-1 items-center justify-center p-6">
                    <Package size={32} color={theme.textDark} />
                    <Text
                        className="mt-3.5 text-base font-semibold"
                        style={{
                            fontFamily: theme.font.semibold,
                            color: theme.text,
                        }}
                    >
                        Couldn't load storefront
                    </Text>
                    <Text
                        className="mt-1.5 max-w-[380px] text-center text-sm"
                        style={{
                            fontFamily: theme.font.regular,
                            color: theme.textDark,
                        }}
                    >
                        {error ?? "Something went wrong."}
                    </Text>
                </View>
            ) : cardWidth > 0 ? (
                <FlatList
                    data={filtered}
                    keyExtractor={getReceiptKey}
                    numColumns={columns}
                    key={`cols-${columns}`}
                    columnWrapperStyle={{ gap: GRID_GAP, marginBottom: GRID_GAP }}
                    contentContainerStyle={{
                        paddingHorizontal: H_PADDING,
                        paddingTop: H_PADDING,
                        paddingBottom: H_PADDING + 96,
                        flexGrow: 1,
                    }}
                    keyboardShouldPersistTaps="handled"
                    showsVerticalScrollIndicator={false}
                    extraData={cart.lines}
                    // Native scrolling: render in small batches, keep a modest
                    // window, and detach off-screen rows on Android.
                    initialNumToRender={8}
                    maxToRenderPerBatch={6}
                    updateCellsBatchingPeriod={40}
                    windowSize={7}
                    removeClippedSubviews={Platform.OS === "android"}
                    ListEmptyComponent={
                        <View className="flex-1 items-center justify-center py-16">
                            <Package
                                size={32}
                                color={theme.textDark}
                                strokeWidth={1.5}
                            />
                            <Text
                                className="mt-3 text-base font-semibold"
                                style={{
                                    fontFamily: theme.font.semibold,
                                    color: theme.text,
                                }}
                            >
                                Nothing here yet
                            </Text>
                            <Text
                                className="mt-1 max-w-[320px] text-center text-sm"
                                style={{
                                    fontFamily: theme.font.regular,
                                    color: theme.textDark,
                                }}
                            >
                                Try adjusting your search or filters.
                            </Text>
                        </View>
                    }
                    renderItem={({ item }) => (
                        <ProductCard
                            product={item}
                            width={cardWidth}
                            theme={theme}
                            isDarkMode={isDarkMode}
                            borderColor={borderColor}
                            inCartQuantity={cart.getQuantity(getReceiptKey(item))}
                            onAddToCart={setModalProduct}
                        />
                    )}
                />
            ) : (
                <View className="flex-1" />
            )}
        </View>
    );

    return (
        <View className="flex-1" style={{ backgroundColor: theme.background }}>
            {cart.plan ? <PlanBanner plan={cart.plan} onDone={() => router.push("/plans" as any)} /> : null}
            {showThreeColumn ? (
                <View className="flex-1 flex-row">
                    <View
                        className="shrink-0"
                        style={{ width: CATEGORIES_RAIL_WIDTH }}
                    >
                        <CategoriesRail
                            categories={categories}
                            selected={category}
                            onSelect={setCategory}
                            theme={theme}
                            isDarkMode={isDarkMode}
                        />
                    </View>
                    <View className="flex-1 min-w-0 overflow-hidden">
                        {toolbar}
                        {grid}
                    </View>
                    <View
                        className="shrink-0 border-l"
                        style={{
                            width: CART_PANEL_WIDTH,
                            borderLeftColor: borderColor,
                            backgroundColor: theme.panel,
                        }}
                    >
                        {cartPanel}
                    </View>
                </View>
            ) : (
                <View className="flex-1" onLayout={handleProductsColumnLayout}>
                    {toolbar}
                    {grid}
                    {cartItemCount > 0 && !cartSheetOpen && (
                        <TouchableOpacity
                            onPress={() => setCartSheetOpen(true)}
                            activeOpacity={0.85}
                            className="absolute w-14 h-14 rounded-full items-center justify-center shadow-lg cursor-pointer"
                            style={{
                                right: H_PADDING + insets.right,
                                bottom: 24 + insets.bottom,
                                backgroundColor: theme.primary,
                                shadowColor: "#000",
                                shadowOffset: { width: 0, height: 4 },
                                shadowOpacity: 0.22,
                                shadowRadius: 12,
                                elevation: 8,
                            }}
                        >
                            <ShoppingCart size={22} color="#fff" />
                            <View
                                className="absolute -top-1 -right-1 min-w-[22px] h-[22px] rounded-full px-1 items-center justify-center border-2"
                                style={{
                                    backgroundColor: theme.primary,
                                    borderColor: theme.background,
                                }}
                            >
                                <Text
                                    className="text-[10px] font-bold text-white leading-3"
                                    style={{ fontFamily: theme.font.bold }}
                                >
                                    {cartItemCount}
                                </Text>
                            </View>
                        </TouchableOpacity>
                    )}
                </View>
            )}

            {/* Filters Sheet (narrow only) */}
            {!showThreeColumn && (
                <Modal
                    visible={filtersSheetOpen}
                    transparent
                    animationType="slide"
                    onRequestClose={() => setFiltersSheetOpen(false)}
                    statusBarTranslucent
                >
                    <Pressable
                        onPress={() => setFiltersSheetOpen(false)}
                        className="flex-1 bg-black/50 justify-end"
                    >
                        <Pressable
                            onPress={(e) => e.stopPropagation?.()}
                            className="rounded-t-[22px] max-h-[85%]"
                            style={{
                                backgroundColor: theme.panel,
                                paddingBottom: insets.bottom + 12,
                            }}
                        >
                            <View className="items-center pt-3 pb-1.5">
                                <View
                                    className="w-10 h-1 rounded-full"
                                    style={{ backgroundColor: borderColor }}
                                />
                            </View>
                            <View
                                className="flex-row items-center justify-between px-5 py-3.5 border-b"
                                style={{ borderBottomColor: borderColor }}
                            >
                                <Text
                                    className="text-lg font-bold"
                                    style={{
                                        fontFamily: theme.font.bold,
                                        color: theme.text,
                                    }}
                                >
                                    Filters
                                </Text>
                                <TouchableOpacity
                                    onPress={() => setFiltersSheetOpen(false)}
                                    activeOpacity={0.8}
                                    className="w-8 h-8 rounded-full items-center justify-center cursor-pointer"
                                    style={{ backgroundColor: subtleBg }}
                                >
                                    <X size={15} color={theme.text} />
                                </TouchableOpacity>
                            </View>
                            <ScrollView
                                contentContainerStyle={{ padding: 20, gap: 20 }}
                                showsVerticalScrollIndicator={false}
                            >
                                {categories.length > 1 && (
                                    <View>
                                        <Text
                                            className="text-[10px] font-bold tracking-wider uppercase mb-2.5"
                                            style={{
                                                fontFamily: theme.font.bold,
                                                color: theme.textDark,
                                            }}
                                        >
                                            Category
                                        </Text>
                                        <View className="flex-row flex-wrap gap-1.5">
                                            {categories.map((c) => {
                                                const active = category === c.name;
                                                return (
                                                    <TouchableOpacity
                                                        key={c.name}
                                                        onPress={() => setCategory(c.name)}
                                                        activeOpacity={0.8}
                                                        className="flex-row items-center px-3 py-2 rounded-full border cursor-pointer"
                                                        style={{
                                                            borderColor: active
                                                                ? theme.primary
                                                                : subtleBorder,
                                                            backgroundColor: active
                                                                ? theme.primary
                                                                : "transparent",
                                                        }}
                                                    >
                                                        <Text
                                                            className="text-[12px]"
                                                            style={{
                                                                fontFamily: active
                                                                    ? theme.font.bold
                                                                    : theme.font.medium,
                                                                color: active
                                                                    ? "#fff"
                                                                    : theme.textDark,
                                                            }}
                                                        >
                                                            {c.name}
                                                        </Text>
                                                        {c.name !== "All" && (
                                                            <Text
                                                                className="ml-1.5 text-[10px] opacity-80"
                                                                style={{
                                                                    fontFamily:
                                                                        theme.font.medium,
                                                                    color: active
                                                                        ? "rgba(255,255,255,0.75)"
                                                                        : theme.textDark,
                                                                }}
                                                            >
                                                                {c.count}
                                                            </Text>
                                                        )}
                                                    </TouchableOpacity>
                                                );
                                            })}
                                        </View>
                                    </View>
                                )}
                                <View>
                                    <Text
                                        className="text-[10px] font-bold tracking-wider uppercase mb-2.5"
                                        style={{
                                            fontFamily: theme.font.bold,
                                            color: theme.textDark,
                                        }}
                                    >
                                        Availability
                                    </Text>
                                    <TouchableOpacity
                                        onPress={() => setInStockOnly((v) => !v)}
                                        activeOpacity={0.8}
                                        className="flex-row items-center px-3.5 py-3 rounded-[10px] border cursor-pointer"
                                        style={{
                                            borderColor: inStockOnly
                                                ? theme.primary
                                                : subtleBorder,
                                            backgroundColor: inStockOnly
                                                ? `${theme.primary}15`
                                                : "transparent",
                                        }}
                                    >
                                        <View
                                            className="w-4 h-4 rounded border-[1.5px] items-center justify-center mr-2.5"
                                            style={{
                                                borderColor: inStockOnly
                                                    ? theme.primary
                                                    : theme.textDark,
                                                backgroundColor: inStockOnly
                                                    ? theme.primary
                                                    : "transparent",
                                            }}
                                        >
                                            {inStockOnly && (
                                                <Text
                                                    className="text-[10px] text-white font-bold leading-3"
                                                    style={{
                                                        fontFamily: theme.font.bold,
                                                    }}
                                                >
                                                    ✓
                                                </Text>
                                            )}
                                        </View>
                                        <Text
                                            className="text-[13px] font-medium"
                                            style={{
                                                fontFamily: theme.font.medium,
                                                color: inStockOnly
                                                    ? theme.primary
                                                    : theme.text,
                                            }}
                                        >
                                            In stock only
                                        </Text>
                                    </TouchableOpacity>
                                </View>
                                <View>
                                    <Text
                                        className="text-[10px] font-bold tracking-wider uppercase mb-2.5"
                                        style={{
                                            fontFamily: theme.font.bold,
                                            color: theme.textDark,
                                        }}
                                    >
                                        Sort by
                                    </Text>
                                    <View className="flex-row flex-wrap gap-1.5">
                                        {SORTS.map((s) => {
                                            const active = sort === s.key;
                                            return (
                                                <TouchableOpacity
                                                    key={s.key}
                                                    onPress={() => setSort(s.key)}
                                                    activeOpacity={0.8}
                                                    className="px-3.5 py-2 rounded-full border cursor-pointer"
                                                    style={{
                                                        borderColor: active
                                                            ? theme.primary
                                                            : subtleBorder,
                                                        backgroundColor: active
                                                            ? theme.primary
                                                            : "transparent",
                                                    }}
                                                >
                                                    <Text
                                                        className="text-[12px]"
                                                        style={{
                                                            fontFamily: active
                                                                ? theme.font.bold
                                                                : theme.font.medium,
                                                            color: active
                                                                ? "#fff"
                                                                : theme.textDark,
                                                        }}
                                                    >
                                                        {s.label}
                                                    </Text>
                                                </TouchableOpacity>
                                            );
                                        })}
                                    </View>
                                </View>
                            </ScrollView>
                            <View
                                className="flex-row items-center gap-2.5 px-5 pt-3 border-t"
                                style={{ borderTopColor: borderColor }}
                            >
                                {activeFilterCount > 0 || sort !== "relevance" ? (
                                    <TouchableOpacity
                                        onPress={clearAllFilters}
                                        activeOpacity={0.8}
                                        className="px-4 h-11 rounded-[10px] border items-center justify-center cursor-pointer"
                                        style={{ borderColor: subtleBorder }}
                                    >
                                        <Text
                                            className="text-[13px] font-bold"
                                            style={{
                                                fontFamily: theme.font.bold,
                                                color: theme.textDark,
                                            }}
                                        >
                                            Clear all
                                        </Text>
                                    </TouchableOpacity>
                                ) : null}
                                <TouchableOpacity
                                    onPress={() => setFiltersSheetOpen(false)}
                                    activeOpacity={0.85}
                                    className="flex-1 h-11 rounded-[10px] items-center justify-center cursor-pointer"
                                    style={{ backgroundColor: theme.primary }}
                                >
                                    <Text
                                        className="text-[14px] font-bold text-white"
                                        style={{ fontFamily: theme.font.bold }}
                                    >
                                        Show {filtered.length}{" "}
                                        {filtered.length === 1 ? "result" : "results"}
                                    </Text>
                                </TouchableOpacity>
                            </View>
                        </Pressable>
                    </Pressable>
                </Modal>
            )}

            {/* Cart Sheet (narrow only) */}
            {!showThreeColumn && (
                <Modal
                    visible={cartSheetOpen}
                    transparent
                    animationType="slide"
                    onRequestClose={() => setCartSheetOpen(false)}
                    statusBarTranslucent
                >
                    {/* Full height at all times, so the item list always has room
                        to scroll. The tap-to-close backdrop sits BEHIND the sheet,
                        not around it: a Pressable wrapping the sheet takes the
                        touches its ScrollViews need on native. */}
                    <View className="flex-1 bg-black/50">
                        <Pressable
                            onPress={() => setCartSheetOpen(false)}
                            style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0 }}
                            accessibilityLabel="Close cart"
                        />
                        <View
                            className="flex-1 rounded-t-[22px] overflow-hidden"
                            style={{ backgroundColor: theme.panel, marginTop: insets.top + 12 }}
                        >
                            <View className="items-center pt-2.5 pb-1">
                                <View
                                    className="w-10 h-1 rounded-full"
                                    style={{ backgroundColor: borderColor }}
                                />
                            </View>
                            <View className="flex-1 min-h-0">{cartPanel}</View>
                        </View>
                    </View>
                </Modal>
            )}

            <RetailerQuantityModal
                visible={!!modalProduct}
                product={modalProduct}
                onClose={() => setModalProduct(null)}
            />
            <RecordPaymentModal
                isOpen={!!payingOrder}
                orderId={payingOrder?.draft_id ?? ""}
                orderRef={payingOrder?.draft_id ?? ""}
                config={customerConfig}
                onClose={() => {
                    setPayingOrder(null);
                    // Closed without paying: offer to keep the basket as a plan.
                    if (!paidRef.current) offerPlanInstead();
                    paidRef.current = false;
                }}
                onSuccess={async () => {
                    paidRef.current = true;
                    setPayingOrder(null);
                    if (cart.plan) {
                        // The plan is now a real order: drop the wishlist.
                        const title = cart.plan.title;
                        await cart.completePlan();
                        alert("Plan paid", `“${title}” is now an order. Follow it in Shopping → Orders.`, [
                            { text: "My orders", onPress: () => router.replace("/myOrders" as any) },
                            { text: "My Plans", onPress: () => router.replace("/plans" as any) },
                        ], "success");
                    }
                }}
            />
            <PlanFormSheet
                visible={savePlanOpen}
                mode="save"
                submitting={savingPlan}
                onClose={() => !savingPlan && setSavePlanOpen(false)}
                onSubmit={savePlan}
            />

</View>
    );
}