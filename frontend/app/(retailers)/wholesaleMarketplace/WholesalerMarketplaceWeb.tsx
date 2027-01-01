// components/retailers/wholesalersMarketPlace/WholesalerMarketplaceWeb.tsx
//
// Desktop marketplace view.
//
// Three-column layout:
//   ┌──────────────┬──────────────────────────────┬──────────────┐
//   │  Categories  │  Products (grid)             │  Indent cart │
//   │  sidebar     │                              │  panel       │
//   └──────────────┴──────────────────────────────┴──────────────┘
//
// The grid and cart panel share state through `useIndentBridge`. Every
// "add to indent" action flows through that hook, which handles the
// optimistic local write, the remote POST, and the offline queue.
//
// The cart panel is toggleable from a pill in the top bar. When the
// cart is closed, the grid expands into the freed width.

import { C } from '@/utils/looks';
import { SearchBar } from '@/components/common/SearchBar';
import { useAuth } from '@/context/AuthContext';
import type { RetailerIndentItem } from '@/databases/types';
import { confirmCloseIndent, useIndentBridge } from '@/hooks/useIndentBridge';
import {
    ArrowDownUp,
    ArrowLeft,
    Package,
    RefreshCw,
    Search,
    ShoppingCart,
    X,
} from 'lucide-react-native';
import React, {
    useCallback,
    useEffect,
    useMemo,
    useState,
} from 'react';
import {
    ActivityIndicator,
    Platform,
    ScrollView,
    Text,
    TextInput,
    TouchableOpacity,
    useWindowDimensions,
    View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
// eslint-disable-next-line import/no-cycle
import IndentCartPanel from './IndentCartPanel';
import {
    ProductCard,
    productGridColumns,
    useWholesalerProducts,
    type MarketplaceProduct,
    type WholesalerMarketplaceViewProps,
} from './index';
import QuantityInputModal from './QuantityInputModal';
import { t, tr } from '@/utils/i18n';

/* ── Constants ──────────────────────────────────────────────── */

const isWeb = Platform.OS === 'web';
const SIDEBAR_WIDTH = 280;
const CART_WIDTH = 340;
const MAIN_PADDING = 20;
const GRID_GAP = 16;
/** Room around each card for the small hover lift (HOVER_SCALE). */
const HOVER_PADDING = 6;
/** Approximate width of the browser's vertical scrollbar. */
const SCROLLBAR = 16;

const webNoOutline = isWeb
    ? ({ outlineStyle: 'none' } as any)
    : {};
const webPointer = isWeb ? ({ cursor: 'pointer' } as any) : {};

const SORTS = [
    { key: 'relevance', label: 'Relevance' },
    { key: 'price-asc', label: 'Price ↑' },
    { key: 'price-desc', label: 'Price ↓' },
    { key: 'name-asc', label: 'Name A→Z' },
    { key: 'stock', label: 'Most stock' },
] as const;

type SortKey = (typeof SORTS)[number]['key'];

/* ── Component ──────────────────────────────────────────────── */

export default function WholesalerMarketplaceWeb({
    onClose,
    wholesalerId,
    wholesalerTitle,
}: WholesalerMarketplaceViewProps) {
    const { theme, isDarkMode } = useAuth();
    const { width: windowWidth } = useWindowDimensions();
    const insets = useSafeAreaInsets();

    const {
        products,
        loading,
        refreshing,
        error,
        refresh,
    } = useWholesalerProducts(wholesalerId);

    const {
        currentOpenIndent,
        isDraftIndent,
        pendingOpCount,
        findItemByReceipts,
        getQuantityByReceipts,
        removeFromIndent,
        closeOpenIndent,
    } = useIndentBridge();

    /* ── UI state ──────────────────────────────────────────── */

    const [search, setSearch] = useState('');
    const [category, setCategory] = useState('All');
    const [sort, setSort] = useState<SortKey>('relevance');
    const [inStockOnly, setInStockOnly] = useState(false);
    const [cartOpen, setCartOpen] = useState(true);

    /* ── Quantity modal state ─────────────────────────────── */

    const [modalProduct, setModalProduct] =
        useState<MarketplaceProduct | null>(null);
    const [cartBusy, setCartBusy] = useState(false);
    const [cartError, setCartError] = useState<string | null>(null);
    const [cartSuccess, setCartSuccess] = useState<string | null>(null);
    // A new indent was started after the last close: drop the "orders sent" note.
    useEffect(() => {
        if (currentOpenIndent) setCartSuccess(null);
    }, [currentOpenIndent?.remote_id]);

    const borderColor = isDarkMode ? C.nightLine : C.line;
    const subtleBg = isDarkMode ? C.nightPanel : C.mist;
    const sidebarBg = isDarkMode ? C.nightPanel : C.mist;

    /* ── Categories ────────────────────────────────────────── */

    const categories = useMemo(() => {
        const set = new Set<string>();
        products.forEach((p) => {
            if (p.category_title) set.add(p.category_title);
        });
        return [
            'All',
            ...Array.from(set).sort((a, b) => a.localeCompare(b)),
        ];
    }, [products]);

    const categoryCounts = useMemo(() => {
        const map: Record<string, number> = {
            All: products.length,
        };
        products.forEach((p) => {
            map[p.category_title] =
                (map[p.category_title] ?? 0) + 1;
        });
        return map;
    }, [products]);

    /* ── Filter + sort ─────────────────────────────────────── */

    const filtered = useMemo(() => {
        const q = search.trim().toLowerCase();
        const rows = products.filter((p) => {
            const matchQ =
                !q ||
                `${p.name} ${p.category_title} ${p.sku ?? ''}`
                    .toLowerCase()
                    .includes(q);
            const matchC =
                category === 'All' ||
                p.category_title === category;
            const matchStock = !inStockOnly || p.stock > 0;
            return matchQ && matchC && matchStock;
        });

        switch (sort) {
            case 'price-asc':
                return [...rows].sort((a, b) => a.price - b.price);
            case 'price-desc':
                return [...rows].sort((a, b) => b.price - a.price);
            case 'name-asc':
                return [...rows].sort((a, b) =>
                    a.name.localeCompare(b.name),
                );
            case 'stock':
                return [...rows].sort((a, b) => b.stock - a.stock);
            default:
                return rows;
        }
    }, [products, search, category, sort, inStockOnly]);

    /* ── Grid maths ────────────────────────────────────────── */

    const mainWidth =
        windowWidth -
        SIDEBAR_WIDTH -
        (cartOpen ? CART_WIDTH : 0);
    const availableForGrid =
        mainWidth - (MAIN_PADDING - HOVER_PADDING) * 2 - SCROLLBAR;
    // Responsive: as many cards (≥ MIN_PRODUCT_CARD_WIDTH) as fit, 1 to 4.
    // Recomputed when the window resizes or the cart panel opens/closes.
    const columns = productGridColumns(
        availableForGrid,
        GRID_GAP + HOVER_PADDING * 2,
    );
    const cellWidth = Math.floor(
        (availableForGrid - GRID_GAP * (columns - 1)) / columns,
    );

    const activeFilterCount = inStockOnly ? 1 : 0;
    const showLoader = loading && products.length === 0;

    /* ── Cart actions ──────────────────────────────────────── */

    const handleRemoveItem = useCallback(
        async (item: RetailerIndentItem) => {
            setCartBusy(true);
            setCartError(null);
            try {
                const res = await removeFromIndent(item.remote_id ?? item.draft_id ?? "");
                if (!res.ok) {
                    setCartError(
                        res.message ?? t("Could not remove item."),
                    );
                }
            } catch (e: any) {
                setCartError(
                    e?.message ?? 'Something went wrong.',
                );
            } finally {
                setCartBusy(false);
            }
        },
        [removeFromIndent],
    );

    const handleSyncNow = useCallback(() => {
        // The bridge already exposes flushPendingOps indirectly via
        // the context; the poller will pick this up on the next tick.
        // A manual poke is a no-op if the queue is empty.
        if (pendingOpCount === 0) return;
        // Fire-and-forget — the UI updates when the drain completes.
        // eslint-disable-next-line @typescript-eslint/no-floating-promises
        (async () => {
            try {
                await refresh();
            } catch { }
        })();
    }, [pendingOpCount, refresh]);

    // Close the open indent = submit it to the wholesalers as orders.
    const handleCloseIndent = useCallback(async () => {
        const count = currentOpenIndent?.retailer_indent_items?.length ?? 0;
        if (!(await confirmCloseIndent(count))) return;
        setCartBusy(true);
        setCartError(null);
        setCartSuccess(null);
        try {
            const res = await closeOpenIndent();
            if (res.ok) setCartSuccess(res.message);
            else setCartError(res.message);
        } catch (e: any) {
            setCartError(e?.message ?? 'Could not close the indent.');
        } finally {
            setCartBusy(false);
        }
    }, [closeOpenIndent, currentOpenIndent]);

    const cartItemCount =
        currentOpenIndent?.retailer_indent_items?.length ?? 0;

    /* ── Render ────────────────────────────────────────────── */

    return (
        <View style={{ flex: 1, flexDirection: 'row' }}>
            {/* ═══ Categories sidebar ═══════════════════════ */}
            <View
                style={{
                    width: SIDEBAR_WIDTH,
                    borderRightWidth: 1,
                    borderRightColor: borderColor,
                    backgroundColor: sidebarBg,
                    paddingTop: 16 + insets.top,
                    paddingBottom: 16 + insets.bottom,
                }}
            >
                <View
                    style={{
                        paddingHorizontal: 16,
                        marginBottom: 12,
                    }}
                >
                    <Text
                        numberOfLines={1}
                        style={{
                            fontFamily: theme.font.bold,
                            fontSize: theme.fontSize.lg,
                            color: theme.text,
                        }}
                    >
                        {wholesalerTitle ?? t('Wholesaler')}
                    </Text>
                    <Text
                        style={{
                            fontFamily: theme.font.regular,
                            fontSize: theme.fontSize.xs,
                            color: theme.textDark,
                            marginTop: 2,
                        }}
                    >{t('{count} items in inventory', { count: products.length })}
                    </Text>
                </View>

                <TouchableOpacity
                    onPress={onClose}
                    activeOpacity={0.8}
                    accessibilityRole="button"
                    accessibilityLabel={t('Back to marketplace')}
                    style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        paddingHorizontal: 16,
                        paddingVertical: 8,
                        marginBottom: 8,
                        ...webPointer,
                    }}
                >
                    <ArrowLeft size={14} color={theme.primary} />
                    <Text
                        style={{
                            marginLeft: 6,
                            fontFamily: theme.font.bold,
                            fontSize: theme.fontSize.sm,
                            color: theme.primary,
                        }}
                    >
                        {t('Back to marketplace')}
                    </Text>
                </TouchableOpacity>

                <ScrollView
                    style={{ flex: 1 }}
                    contentContainerStyle={{
                        paddingHorizontal: 10,
                        paddingBottom: 12,
                    }}
                    showsVerticalScrollIndicator
                >
                    <Text
                        style={{
                            fontFamily: theme.font.bold,
                            fontSize: 12,
                            letterSpacing: 0.8,
                            textTransform: 'uppercase',
                            color: theme.textDark,
                            paddingHorizontal: 6,
                            marginBottom: 8,
                        }}
                    >
                        {t('Categories')}
                    </Text>

                    {categories.map((c) => {
                        const active = category === c;
                        return (
                            <TouchableOpacity
                                key={c}
                                onPress={() => setCategory(c)}
                                activeOpacity={0.8}
                                accessibilityRole="button"
                                style={{
                                    flexDirection: 'row', gap: 12,
                                    alignItems: 'center',
                                    justifyContent: 'space-between',
                                    paddingHorizontal: 10,
                                    paddingVertical: 8,
                                    borderRadius: 8,
                                    marginBottom: 2,
                                    backgroundColor: active
                                        ? subtleBg
                                        : 'transparent',
                                    ...webPointer,
                                }}
                            >
                                <Text
                                    numberOfLines={1}
                                    style={{
                                        flex: 1,
                                        fontFamily: active
                                            ? theme.font.bold
                                            : theme.font.medium,
                                        fontSize:
                                            theme.fontSize.sm,
                                        color: active
                                            ? theme.primary
                                            : theme.text,
                                    }}
                                >
                                    {c}
                                </Text>
                                <Text
                                    style={{
                                        fontFamily:
                                            theme.font.regular,
                                        fontSize: 12.5,
                                        color: theme.textDark,
                                    }}
                                >
                                    {categoryCounts[c] ?? 0}
                                </Text>
                            </TouchableOpacity>
                        );
                    })}
                </ScrollView>
            </View>

            {/* ═══ Main products area ════════════════════════ */}
            <View style={{ flex: 1 }}>
                {/* Top bar */}
                <View
                    style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        paddingHorizontal: MAIN_PADDING,
                        paddingTop: 12 + insets.top,
                        paddingBottom: 12,
                        borderBottomWidth: 1,
                        borderBottomColor: borderColor,
                        backgroundColor: theme.panel,
                        flexWrap: 'wrap',
                    }}
                >
                    {/* Search */}
                    <SearchBar
                        value={search}
                        onChangeText={setSearch}
                        placeholder={t('Product, SKU or category')}
                        size="sm"
                        style={{ minWidth: 200, marginRight: 10, marginBottom: 6 }}
                    />

                    {/* Sort */}
                    <View
                        style={{
                            flexDirection: 'row',
                            alignItems: 'center',
                            marginRight: 10,
                            marginBottom: 6,
                        }}
                    >
                        <View style={{ marginRight: 4 }}>
                            <ArrowDownUp
                                size={13}
                                color={theme.textDark}
                            />
                        </View>
                        {SORTS.map((s) => {
                            const active = sort === s.key;
                            return (
                                <TouchableOpacity
                                    key={s.key}
                                    onPress={() => setSort(s.key)}
                                    activeOpacity={0.8}
                                    accessibilityRole="button"
                                    style={{
                                        paddingHorizontal: 8,
                                        paddingVertical: 4,
                                        borderRadius: 7,
                                        backgroundColor: active
                                            ? subtleBg
                                            : 'transparent',
                                        marginRight: 2,
                                        ...webPointer,
                                    }}
                                >
                                    <Text
                                        style={{
                                            fontFamily: active
                                                ? theme.font.bold
                                                : theme.font
                                                    .regular,
                                            fontSize:
                                                theme.fontSize.xs,
                                            color: active
                                                ? theme.primary
                                                : theme.textDark,
                                        }}
                                    >
                                        {tr(s.label)}
                                    </Text>
                                </TouchableOpacity>
                            );
                        })}
                    </View>

                    {/* In-stock toggle */}
                    <TouchableOpacity
                        onPress={() => setInStockOnly((v) => !v)}
                        activeOpacity={0.8}
                        accessibilityRole="button"
                        style={{
                            flexDirection: 'row',
                            alignItems: 'center',
                            paddingHorizontal: 10,
                            paddingVertical: 6,
                            borderRadius: 8,
                            borderWidth: 1,
                            borderColor: inStockOnly
                                ? theme.primary
                                : borderColor,
                            backgroundColor: inStockOnly
                                ? theme.primary
                                : 'transparent',
                            marginRight: 10,
                            marginBottom: 6,
                            ...webPointer,
                        }}
                    >
                        <View
                            style={{
                                width: 12,
                                height: 12,
                                borderRadius: 3,
                                borderWidth: 1.5,
                                borderColor: inStockOnly
                                    ? '#fff'
                                    : theme.textDark,
                                backgroundColor: inStockOnly
                                    ? '#fff'
                                    : 'transparent',
                                marginRight: 6,
                                alignItems: 'center',
                                justifyContent: 'center',
                            }}
                        >
                            {inStockOnly && (
                                <Text
                                    style={{
                                        fontSize: 11.5,
                                        color: theme.primary,
                                        fontFamily:
                                            theme.font.bold,
                                        lineHeight: 10,
                                    }}
                                >
                                    ✓
                                </Text>
                            )}
                        </View>
                        <Text
                            style={{
                                fontFamily: theme.font.bold,
                                fontSize: theme.fontSize.xs,
                                color: inStockOnly
                                    ? '#fff'
                                    : theme.textDark,
                            }}
                        >
                            {t('In stock')}
                        </Text>
                    </TouchableOpacity>

                    {/* Refresh */}
                    <TouchableOpacity
                        onPress={refresh}
                        disabled={refreshing}
                        activeOpacity={0.8}
                        accessibilityRole="button"
                        accessibilityLabel={t('Refresh inventory')}
                        style={{
                            width: 34,
                            height: 34,
                            borderRadius: 17,
                            alignItems: 'center',
                            justifyContent: 'center',
                            backgroundColor: subtleBg,
                            opacity: refreshing ? 0.6 : 1,
                            marginRight: 10,
                            marginBottom: 6,
                            ...webPointer,
                        }}
                    >
                        <RefreshCw
                            size={15}
                            color={theme.textDark}
                        />
                    </TouchableOpacity>

                    {/* Cart toggle */}
                    {!cartOpen && (
                        <TouchableOpacity
                            onPress={() => setCartOpen(true)}
                            activeOpacity={0.8}
                            accessibilityRole="button"
                            accessibilityLabel={t('Show cart')}
                            style={{
                                flexDirection: 'row',
                                alignItems: 'center',
                                height: 34,
                                paddingHorizontal: 12,
                                borderRadius: 17,
                                backgroundColor:
                                    cartItemCount > 0
                                        ? theme.primary
                                        : subtleBg,
                                marginBottom: 6,
                                ...webPointer,
                            }}
                        >
                            <ShoppingCart
                                size={14}
                                color={
                                    cartItemCount > 0
                                        ? '#fff'
                                        : theme.textDark
                                }
                            />
                            <Text
                                style={{
                                    marginLeft: 6,
                                    fontFamily: theme.font.bold,
                                    fontSize: 12.5,
                                    color:
                                        cartItemCount > 0
                                            ? '#fff'
                                            : theme.textDark,
                                }}
                            >
                                {t('Cart')}
                            </Text>
                            {cartItemCount > 0 && (
                                <View
                                    style={{
                                        marginLeft: 6,
                                        minWidth: 20,
                                        height: 20,
                                        borderRadius: 10,
                                        paddingHorizontal: 5,
                                        backgroundColor: '#fff',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                    }}
                                >
                                    <Text
                                        style={{
                                            fontFamily:
                                                theme.font.bold,
                                            fontSize: 12,
                                            color: theme.primary,
                                            lineHeight: 12,
                                        }}
                                    >
                                        {cartItemCount}
                                    </Text>
                                </View>
                            )}
                        </TouchableOpacity>
                    )}
                </View>

                {/* Results summary */}
                <View
                    style={{
                        paddingHorizontal: MAIN_PADDING,
                        paddingVertical: 8,
                        flexDirection: 'row', gap: 12,
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        borderBottomWidth: 1,
                        borderBottomColor: borderColor,
                    }}
                >
                    <Text
                        style={{ flexShrink: 1,
                            fontFamily: theme.font.regular,
                            fontSize: theme.fontSize.xs,
                            color: theme.textDark,
                        }}
                    >
                        {t('Showing {count} of {count2}', { count: filtered.length, count2: products.length })}
                        {category !== 'All' ? ` · ${category}` : ''}
                        {inStockOnly ? t(' · in stock') : ''}
                    </Text>

                    {activeFilterCount > 0 && (
                        <TouchableOpacity
                            onPress={() => setInStockOnly(false)}
                            activeOpacity={0.8}
                            accessibilityRole="button"
                            style={{
                                paddingHorizontal: 8,
                                paddingVertical: 3,
                                borderRadius: 6,
                                backgroundColor: subtleBg,
                                ...webPointer,
                            }}
                        >
                            <Text
                                style={{
                                    fontFamily: theme.font.bold,
                                    fontSize: 12,
                                    color: theme.primary,
                                }}
                            >
                                {t('Clear {activeFilterCount} filter{value}', { activeFilterCount, value: activeFilterCount > 1 ? 's' : '' })}
                            </Text>
                        </TouchableOpacity>
                    )}
                </View>

                {/* Grid or loader */}
                {showLoader ? (
                    <View
                        style={{
                            flex: 1,
                            alignItems: 'center',
                            justifyContent: 'center',
                        }}
                    >
                        <ActivityIndicator
                            size="large"
                            color={theme.primary}
                        />
                        <Text
                            style={{
                                marginTop: 12,
                                fontFamily: theme.font.regular,
                                fontSize: theme.fontSize.sm,
                                color: theme.textDark,
                            }}
                        >
                            {t('Loading inventory…')}
                        </Text>
                    </View>
                ) : error ? (
                    <View
                        style={{
                            flex: 1,
                            alignItems: 'center',
                            justifyContent: 'center',
                            padding: 24,
                        }}
                    >
                        <Text
                            style={{
                                fontFamily: theme.font.bold,
                                fontSize: theme.fontSize.base,
                                color: theme.text,
                            }}
                        >
                            {t('Could not load inventory')}
                        </Text>
                        <Text
                            style={{
                                marginTop: 4,
                                fontFamily: theme.font.regular,
                                fontSize: theme.fontSize.sm,
                                color: theme.textDark,
                                textAlign: 'center',
                            }}
                        >
                            {error}
                        </Text>
                        <TouchableOpacity
                            onPress={refresh}
                            activeOpacity={0.8}
                            accessibilityRole="button"
                            style={{
                                marginTop: 16,
                                flexDirection: 'row',
                                alignItems: 'center',
                                paddingHorizontal: 14,
                                paddingVertical: 8,
                                borderRadius: 8,
                                backgroundColor: theme.primary,
                                ...webPointer,
                            }}
                        >
                            <RefreshCw size={13} color="#fff" />
                            <Text
                                style={{
                                    marginLeft: 6,
                                    fontFamily: theme.font.bold,
                                    fontSize: theme.fontSize.sm,
                                    color: '#fff',
                                }}
                            >
                                {t('Retry')}
                            </Text>
                        </TouchableOpacity>
                    </View>
                ) : (
                    <ScrollView
                        style={{ flex: 1 }}
                        contentContainerStyle={{
                            paddingLeft: MAIN_PADDING - HOVER_PADDING,
                            paddingRight: MAIN_PADDING - HOVER_PADDING,
                            paddingTop: MAIN_PADDING - HOVER_PADDING,
                            paddingBottom:
                                MAIN_PADDING -
                                HOVER_PADDING +
                                insets.bottom +
                                24,
                            flexGrow: 1,
                        }}
                        showsVerticalScrollIndicator
                        keyboardShouldPersistTaps="handled"
                        keyboardDismissMode="on-drag"
                    >
                        {filtered.length === 0 ? (
                            <View
                                style={{
                                    flex: 1,
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    minHeight: 240,
                                }}
                            >
                                <Package
                                    size={28}
                                    color={theme.textDark}
                                />
                                <Text
                                    style={{
                                        marginTop: 8,
                                        fontFamily:
                                            theme.font.regular,
                                        fontSize:
                                            theme.fontSize.base,
                                        color: theme.textDark,
                                    }}
                                >
                                    {products.length === 0 && !loading
                                        ? t('{value} hasn\'t listed any products for sale yet, so there is nothing to order. Check back later or pick another wholesaler.', { value: wholesalerTitle ?? t('This wholesaler') })
                                        : t('No products match your filters.')}
                                </Text>
                            </View>
                        ) : (
                            <View
                                style={{
                                    flexDirection: 'row',
                                    flexWrap: 'wrap',
                                    // cards in a row share the tallest card's height
                                    alignItems: 'stretch',
                                }}
                            >
                                {filtered.map((p, i) => {
                                    const isLastInRow =
                                        (i + 1) % columns === 0;
                                    const indentQty =
                                        getQuantityByReceipts(
                                            p.receipt_ids,
                                        );
                                    const onIndent =
                                        !!findItemByReceipts(
                                            p.receipt_ids,
                                        );

                                    return (
                                        <View
                                            key={p.product_id}
                                            style={{
                                                width: cellWidth,
                                                padding: HOVER_PADDING,
                                                marginRight:
                                                    isLastInRow
                                                        ? 0
                                                        : GRID_GAP,
                                                marginBottom: GRID_GAP,
                                                zIndex: 1,
                                            }}
                                        >
                                            <ProductCard
                                                product={p}
                                                theme={theme}
                                                isDarkMode={
                                                    isDarkMode
                                                }
                                                borderColor={
                                                    borderColor
                                                }
                                                onPress={() =>
                                                    setModalProduct(
                                                        p,
                                                    )
                                                }
                                                onAddPress={() =>
                                                    setModalProduct(
                                                        p,
                                                    )
                                                }
                                                indentQuantity={
                                                    onIndent
                                                        ? indentQty
                                                        : 0
                                                }
                                            />
                                        </View>
                                    );
                                })}
                            </View>
                        )}
                    </ScrollView>
                )}
            </View>

            {/* ═══ Cart panel (extreme right) ═══════════════ */}
            {cartOpen && (
                <View
                    style={{
                        width: CART_WIDTH,
                        borderLeftWidth: 1,
                        borderLeftColor: borderColor,
                        backgroundColor: theme.panel,
                        paddingTop: insets.top,
                        paddingBottom: insets.bottom,
                    }}
                >
                    <IndentCartPanel
                        indent={currentOpenIndent}
                        isDraftIndent={isDraftIndent}
                        pendingOpCount={pendingOpCount}
                        onRemoveItem={handleRemoveItem}
                        onCloseIndent={handleCloseIndent}
                        onSyncNow={handleSyncNow}
                        onDismiss={() => setCartOpen(false)}
                        busy={cartBusy}
                        errorText={cartError} successText={cartSuccess} syncing={false} syncTotal={0} syncDone={0} />
                </View>
            )}

            {/* ═══ Quantity modal ═══════════════════════════ */}
            <QuantityInputModal
                visible={!!modalProduct}
                product={modalProduct}
                onClose={() => setModalProduct(null)}
                wholesalerId={wholesalerId}
                wholesalerTitle={wholesalerTitle}
            />
        </View>
    );
}