// components/admin/products/AdminProductsList.tsx

import { DetailsDock } from '@/components/common/listScreen';
import { useAuth } from "@/context/AuthContext";
import { useProductsSync } from "@/context/ProductsSyncContext";
import useApi from "@/hooks/useApi";
import { Stack } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import { describeResponse } from "@/utils/apiFeedback";
import {
    ActivityIndicator,
    StatusBar,
    Text,
    View,
} from "react-native";

import drugsApi from "@/api/drugs/productsApi";
import { ProductDetails } from "@/api/productsApi";
import { ladderPayload } from "@/components/common/units/UnitLadderFields";
import { useAlert } from "@/components/common/AlertProvider";
import ApiErrorModal, {
    FlatFieldError,
    OriginFrame,
} from "@/components/common/ApiErrorModal";
import ApiResponseModal, {
    ApiResponseEnvelope,
    extractEnvelope,
} from "@/components/common/ApiResponseModal";
import AdminProductDetailsModal from "./AdminProductDetailsModal"; // 🌟 Ensure this is imported
import AdminProductEditModal from "./AdminProductEditModal";
import AdminProductsMobileView from "./AdminProductsMobileView";
import AdminProductsWebView from "./AdminProductsWebView";
import {
    PAGE_SIZE_OPTIONS,
    type AdminProductsSharedProps,
    type PageSize,
    type ProductItem,
} from "./types";


import { useIsWide } from '@/components/common/listScreen/tokens';
import { t } from '@/utils/i18n';
function formatHumanDate(dateString: string): string {
    if (!dateString) return "—";
    try {
        const cleanStr = dateString.replace(" ", "T");
        const dateObj = new Date(cleanStr);
        if (isNaN(dateObj.getTime())) return dateString;
        return dateObj.toLocaleDateString("en-KE", {
            day: "2-digit",
            month: "short",
            year: "numeric",
        });
    } catch {
        return dateString;
    }
}

function parseImages(raw: any): string[] {
    if (!Array.isArray(raw)) return [];
    return raw
        .map((img: any) =>
            typeof img === "string"
                ? img
                : img?.image || img?.thumbnail || ""
        )
        .filter(Boolean);
}

export default function AdminProductsList() {
    const { theme, isDarkMode } = useAuth();
    const isLargeScreen = useIsWide();

    const {
        productsList,
        isProductsSyncing,
        isProductsRefreshing,
        forceProductsRefresh,
    } = useProductsSync();

    const alert = useAlert();

    const [responseModalOpen, setResponseModalOpen] = useState(false);
    const [responseEnvelope, setResponseEnvelope] = useState<ApiResponseEnvelope | null>(null);
    const [responseTitle, setResponseTitle] = useState<string>();
    const [responseSubtitle, setResponseSubtitle] = useState<string>();
    const [responseRetry, setResponseRetry] = useState<(() => void) | undefined>(undefined);

    const [errorModalOpen, setErrorModalOpen] = useState(false);
    // Why the last save failed, shown inside the product form.
    const [formError, setFormError] = useState<string | null>(null);
    const [errorMessage, setErrorMessage] = useState<string | null>(null);
    const [errorFields, setErrorFields] = useState<FlatFieldError[]>([]);
    const [errorOrigin, setErrorOrigin] = useState<OriginFrame[]>([]);

    // 🌟 State to handle the details modal
    const [selectedItem, setSelectedItem] = useState<ProductItem | null>(null);
    const [isFormModalOpen, setIsFormModalOpen] = useState(false);
    const [editingItem, setEditingItem] = useState<ProductItem | null>(null);

    const [query, setQuery] = useState("");
    const [page, setPage] = useState(1);
    const [pageSize, setPageSize] = useState<PageSize>(PAGE_SIZE_OPTIONS[0]);

    const addProductApi = useApi<any>(async (payload: any) =>
        drugsApi.productsAction(payload)
    );
    const updateProductApi = useApi<any>(async (payload: any) =>
        drugsApi.productsAction(payload)
    );

    const products: ProductItem[] = useMemo(() => {
        if (!Array.isArray(productsList) || productsList.length === 0) {
            return [];
        }

        return productsList.map((item: any, index: number) => {
            const stableId = item.remote_id || item.id || `prod-${index}`;

            return {
                id: String(stableId),
                title: item.title || "UNSPECIFIED",
                description: item.description || "",
                long_title: item.long_title || "",
                product_name: item.product_name || "",
                preparation: item.preparation || "",
                preparation_title: item.preparation_title || "—",
                long_preparation_title: item.long_preparation_title || "—",
                formulation_title: item.formulation_title || "—",
                manufacturer: item.manufacturer || "",
                manufacturer_title: item.manufacturer_title || "—",
                country_of_origin: item.country_of_origin || "—",
                category: item.category || "",
                category_title: item.category_title || "—",
                units_per_pack: Number(item.units_per_pack) || 0,
                pack_tag: item.pack_tag || "",
                weight_kg: item.weight_kg != null ? String(item.weight_kg) : undefined,
                pack_weight_kg: item.pack_weight_kg != null ? String(item.pack_weight_kg) : null,
                length_cm: item.length_cm != null ? String(item.length_cm) : null,
                width_cm: item.width_cm != null ? String(item.width_cm) : null,
                height_cm: item.height_cm != null ? String(item.height_cm) : null,
                weight_captured: item.weight_captured !== false,
                bar_code: item.bar_code || "",
                is_vatable: item.is_vatable ? String(item.is_vatable) : "false",
                tax_code: (item as any).tax_code || "",
                sold_in_parts: !!item.sold_in_parts,
                measure: item.measure ?? null,
                content_per_unit: item.content_per_unit ?? null,
                part_size: item.part_size ?? null,
                part_label: item.part_label ?? null,
                allowed_entities: Array.isArray(item.allowed_entities) ? item.allowed_entities : [],
                allowed_entities_titles: Array.isArray(item.allowed_entities_titles) ? item.allowed_entities_titles : [],
                active: !!item.active,
                images: parseImages(item.images),
                created: item.created || "",
                updated: item.updated || "",
            };
        });
    }, [productsList]);

    const filteredProducts = useMemo(() => {
        const q = query.trim().toLowerCase();
        if (!q) return products;
        return products.filter(
            (item) =>
                item.title.toLowerCase().includes(q) ||
                item.product_name.toLowerCase().includes(q) ||
                item.bar_code.toLowerCase().includes(q) ||
                item.preparation_title.toLowerCase().includes(q) ||
                item.manufacturer_title.toLowerCase().includes(q) ||
                item.category_title.toLowerCase().includes(q)
        );
    }, [products, query]);

    const totalItems = filteredProducts.length;
    const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));

    useEffect(() => {
        setPage(1);
    }, [query, pageSize]);

    useEffect(() => {
        if (page > totalPages) setPage(totalPages);
    }, [page, totalPages]);

    const pageStart = (page - 1) * pageSize;
    const pageEnd = Math.min(pageStart + pageSize, totalItems);

    const paginated = useMemo(
        () => filteredProducts.slice(pageStart, pageEnd),
        [filteredProducts, pageStart, pageEnd]
    );

    const refreshFromContext = () => {
        void forceProductsRefresh();
    };

    const routeResponse = (
        raw: any,
        opts: {
            title: string;
            subtitle?: string;
            successTitle: string;
            onRetry?: () => void;
        }
    ): boolean => {
        const env = extractEnvelope(raw);
        const ok = env.response_code === "0";

        if (ok) {
            alert(
                opts.successTitle,
                env.response_message ?? t('Operation completed.'),
                undefined,
                "success"
            );
            return true;
        }

        setResponseEnvelope(env);
        setResponseTitle(opts.title);
        setResponseSubtitle(opts.subtitle);
        setResponseRetry(() => opts.onRetry);
        setResponseModalOpen(true);
        return false;
    };

    const routeException = (err: any) => {
        setErrorMessage(
            err?.message ?? t('Unexpected error. Check the console.')
        );
        setErrorFields(
            Array.isArray(err?.fieldErrors) ? err.fieldErrors : []
        );
        setErrorOrigin(
            Array.isArray(err?.origin) ? err.origin : []
        );
        setErrorModalOpen(true);
    };

    const handleFormSubmit = async (
        values: any,
        { resetForm }: any
    ) => {
        setFormError(null);
        try {
            const details: ProductDetails = {
                title: String(values.title ?? "").trim(),
                description: String(values.description ?? "").trim(),
                preparation: String(values.preparation ?? "").trim(),
                units_per_pack: Number(values.units_per_pack) || 0,
                pack_tag: String(values.pack_tag ?? "").trim(),
                // Weights: deliveries (walking / riders / vehicles / couriers) are planned from them.
                weight_kg: String(values.weight_kg ?? "").trim(),
                pack_weight_kg: String(values.pack_weight_kg ?? "").trim(),
                length_cm: String(values.length_cm ?? "").trim(),
                width_cm: String(values.width_cm ?? "").trim(),
                height_cm: String(values.height_cm ?? "").trim(),
                manufacturer: String(values.manufacturer ?? "").trim(),
                category: String(values.category ?? "").trim(),
                is_vatable: values.tax_code ? String(values.tax_code === "B" || values.tax_code === "E") : String(values.is_vatable ?? "false"),
                tax_code: values.tax_code || "",
                allowed_entities: Array.isArray(values.allowed_entities)
                    ? values.allowed_entities.filter(Boolean)
                    : [],
                bar_code: String(values.bar_code ?? "").trim(),
                // How it's sold / for whom / veterinary withdrawal / sizes (products/product_utils.apply_regulatory_fields)
                supply_class: values.supply_class || "",
                use_domain: values.use_domain || "",
                target_species: String(values.target_species ?? "").trim(),
                withdrawal_meat_days: values.withdrawal_meat_days === "" ? null : values.withdrawal_meat_days,
                withdrawal_milk_days: values.withdrawal_milk_days === "" ? null : values.withdrawal_milk_days,
                withdrawal_eggs_days: values.withdrawal_eggs_days === "" ? null : values.withdrawal_eggs_days,
                size_scale: values.size_scale || "",
                // Sizes / colours added on save (backend products/variants.py).
                ...(Array.isArray(values.sizes) && values.sizes.length ? { sizes: values.sizes } : {}),
                ...(Array.isArray(values.colors) && values.colors.length ? { colors: values.colors } : {}),
                images: Array.isArray(values.images) ? values.images : [],
                // Sold in parts (backend/products/units_admin.py)
                // Units ladder (backend products/ladder.py): base unit, stock unit, buy / sell units.
                ...ladderPayload(values),
            };

            const response: any = editingItem
                ? await updateProductApi.request({
                    action: "UpdateProduct",
                    id: editingItem.id,
                    product_details: details,
                })
                : await addProductApi.request({
                    action: "CreateProduct",
                    product_details: details,
                });

            // A failed save is shown inside the form (beside its buttons), where the person
            // can fix it; a popup could open behind the form sheet.
            const outcome = describeResponse(
                response,
                editingItem ? t('Could not update product') : t('Could not create product'),
            );
            if (!outcome.ok) {
                setFormError(outcome.message);
                return;
            }

            const ok = routeResponse(response, {
                title: editingItem
                    ? t('Could not update product')
                    : t('Could not create product'),
                subtitle: editingItem?.id,
                successTitle: editingItem
                    ? t('Product updated')
                    : t('Product created'),
                onRetry: () =>
                    handleFormSubmit(values, { resetForm }),
            });

            if (!ok) return;

            resetForm();
            setIsFormModalOpen(false);
            setEditingItem(null);
            refreshFromContext();
        } catch (err: any) {
            setFormError(err?.message || t('An unexpected error occurred.'));
        }
    };

    const handleOpenEditFlow = (item: ProductItem) => {
        setFormError(null);
        setSelectedItem(null); // Close details modal if open
        setEditingItem(item);
        setIsFormModalOpen(true);
    };

    const handleOpenCreateFlow = () => {
        setFormError(null);
        setEditingItem(null);
        setIsFormModalOpen(true);
    };

    const handleOpenDetails = (item: ProductItem) => {
        setSelectedItem(item); // 🌟 Opens the details modal
    };

    const goPrev = () => setPage((p) => Math.max(1, p - 1));
    const goNext = () =>
        setPage((p) => Math.min(totalPages, p + 1));
    const changePageSize = (size: PageSize) => {
        setPageSize(size);
        setPage(1);
    };

    if (isProductsSyncing && products.length === 0) {
        return (
            <View
                style={{ backgroundColor: theme.background }}
                className="flex-1 items-center justify-center"
            >
                <ActivityIndicator
                    size="large"
                    color={theme.primary}
                />
                <Text
                    style={{
                        color: theme.textDark,
                        fontFamily: theme.font.bold,
                        fontSize: theme.fontSize.xs,
                        marginTop: 12,
                    }}
                >
                    {t('Loading products catalog...')}
                </Text>
            </View>
        );
    }

    const sourceTone: "server" | "cache" | "none" =
        products.length > 0 ? "server" : "none";
    const sourceLabel =
        sourceTone === "server"
            ? t('Server')
            : t('No data');

    const sharedProps: AdminProductsSharedProps = {
        query,
        setQuery,
        onRefresh: refreshFromContext,
        refreshing: isProductsRefreshing || isProductsSyncing,
        sourceLabel,
        sourceTone,
        lastSyncedTime: "",
        items: paginated,
        allItems: filteredProducts,
        onOpenCreate: handleOpenCreateFlow,
        onPressItem: handleOpenDetails, // 🌟 Passes the click handler
        onEditItem: handleOpenEditFlow,
        formatDateHandler: formatHumanDate,
        page,
        pageSize,
        totalItems,
        totalPages,
        pageStart,
        pageEnd,
        onPrev: goPrev,
        onNext: goNext,
        onPageSizeChange: changePageSize,
    };

    return (
        <View
            className="flex-1"
            style={{ backgroundColor: theme.background }}
        >
            <StatusBar
                barStyle={
                    isDarkMode ? "light-content" : "dark-content"
                }
                backgroundColor={theme.background}
            />

            <Stack.Screen options={{ headerShown: false }} />

            <DetailsDock
                placeholder={t('Pick a product to see its details here.')}
                pane={
                    selectedItem ? (
                        <AdminProductDetailsModal
                            routeItem={selectedItem}
                            onClose={() => setSelectedItem(null)}
                            theme={theme}
                            formatDateHandler={formatHumanDate}
                            onOpenEditTrigger={handleOpenEditFlow}
                        />
                    ) : null
                }
            >
                {isLargeScreen ? (
                    <AdminProductsWebView {...sharedProps} />
                ) : (
                    <AdminProductsMobileView {...sharedProps} />
                )}
            </DetailsDock>

            <AdminProductEditModal
                visible={isFormModalOpen}
                onClose={() => {
                    setIsFormModalOpen(false);
                    setEditingItem(null);
                    setFormError(null);
                }}
                isDarkMode={isDarkMode}
                theme={theme}
                isSubmittingRemote={
                    addProductApi.loading || updateProductApi.loading
                }
                onSubmitTrigger={handleFormSubmit}
                initialData={editingItem}
                formError={formError}
                remoteErrors={
                    addProductApi.data?.errors ||
                    updateProductApi.data?.errors
                }
            />

            <ApiResponseModal
                isOpen={responseModalOpen}
                variant="error"
                title={responseTitle ?? t('Request failed')}
                subtitle={responseSubtitle}
                envelope={responseEnvelope}
                fallbackMessage={null}
                onClose={() => {
                    setResponseModalOpen(false);
                    setResponseRetry(undefined);
                }}
                onRetry={responseRetry}
                retryLabel={t('Try again')}
                closeLabel={t('Close')}
            />

            <ApiErrorModal
                visible={errorModalOpen}
                message={errorMessage}
                errors={errorFields}
                origin={errorOrigin}
                onClose={() => {
                    setErrorModalOpen(false);
                    setErrorMessage(null);
                    setErrorFields([]);
                    setErrorOrigin([]);
                }}
            />
        </View>
    );
}