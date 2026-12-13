// app/(admin)/drug-categories/AdminDrugCategoriesList.tsx

import { DetailsDock } from '@/components/common/listScreen';
import drugsApi, {
    type CategoriesRequest as DrugCategoriesRequest,
} from "@/api/drugsApi";
import { useAuth } from "@/context/AuthContext";
import useApi from "@/hooks/useApi";
import { Stack } from "expo-router";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
    ActivityIndicator,
    Alert,
    Platform,
    StatusBar,
    Text,
    View,
} from "react-native";

import AdminDrugCategoriesMobileView from "./AdminDrugCategoriesMobileView";
import AdminDrugCategoriesWebView from "./AdminDrugCategoriesWebView";
import AdminDrugCategoryDetailsModal from "./AdminDrugCategoryDetailsModal";
import AdminDrugCategoryEditModal from "./AdminDrugCategoryEditModal";

import { useIsWide } from '@/components/common/listScreen/tokens';
import { t } from '@/utils/i18n';
/* =========================================================
 * Constants
 * ======================================================= */

const PAGE_SIZE_OPTIONS = [10, 25, 50, 100] as const;
export type PageSize = (typeof PAGE_SIZE_OPTIONS)[number];

/* =========================================================
 * Types
 * ======================================================= */

export interface DrugCategoryItem {
    id: string;
    title: string;
    description: string;
    created: string;
    updated: string;
}

export interface AdminDrugCategoriesSharedProps {
    query: string;
    setQuery: (v: string) => void;
    onRefresh: () => void;
    refreshing: boolean;
    sourceLabel: string;
    sourceTone: "server" | "cache" | "none";
    lastSyncedTime: string;
    items: DrugCategoryItem[];
    /** Whole filtered list; the mobile view shows all of it. */
    allItems?: DrugCategoryItem[];
    emptyComponent?: React.ReactElement | null;
    onOpenCreate: () => void;
    onPressItem: (item: DrugCategoryItem) => void;
    onEditItem: (item: DrugCategoryItem) => void;
    formatDateHandler: (dateString: string) => string;
    page: number;
    pageSize: PageSize;
    totalItems: number;
    totalPages: number;
    pageStart: number;
    pageEnd: number;
    onPrev: () => void;
    onNext: () => void;
    onPageSizeChange: (size: PageSize) => void;
}

/* =========================================================
 * Stable API Request Functions
 * Defined outside the component to prevent useApi infinite loops
 * ======================================================= */

const apiGetCategories = async (payload: DrugCategoriesRequest) => {
    return await drugsApi.categoriesAction(payload);
};
const apiAddCategory = async (payload: DrugCategoriesRequest) => {
    return await drugsApi.categoriesAction(payload);
};
const apiUpdateCategory = async (payload: DrugCategoriesRequest) => {
    return await drugsApi.categoriesAction(payload);
};

/* =========================================================
 * Alert helper
 * ======================================================= */

function showResultAlert(
    title: string,
    responseMessage: string,
    errorsText: string
) {
    const body = `response_message:\n${responseMessage}\n\nerrors:\n${errorsText}`;

    if (Platform.OS === "web") {
        if (typeof window !== "undefined") {
            window.alert(`${title}\n\n${body}`);
        }
        return;
    }
    Alert.alert(title, body);
}

/* =========================================================
 * Component
 * ======================================================= */

export default function AdminDrugCategoriesList() {
    const { theme, isDarkMode } = useAuth();
    const isLargeScreen = useIsWide();

    /* ---------------- UI state ---------------- */
    const [selectedCategory, setSelectedCategory] = useState<DrugCategoryItem | null>(null);
    const [isFormModalOpen, setIsFormModalOpen] = useState(false);
    const [editingItem, setEditingItem] = useState<DrugCategoryItem | null>(null);

    const [query, setQuery] = useState("");
    const [page, setPage] = useState(1);
    const [pageSize, setPageSize] = useState<PageSize>(PAGE_SIZE_OPTIONS[0]);

    /* ---------------- API ---------------- */
    const getDrugCategoriesApi = useApi<any>(apiGetCategories);
    const addDrugCategoryApi = useApi<any>(apiAddCategory);
    const updateDrugCategoryApi = useApi<any>(apiUpdateCategory);

    const fetchDrugCategories = useCallback(() => {
        getDrugCategoriesApi.request({
            action: "GetCategories",
        });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    useEffect(() => {
        fetchDrugCategories();
    }, [fetchDrugCategories]);

    /* ---------------- Derived data ---------------- */
    const drugCategories: DrugCategoryItem[] = useMemo(() => {
        if (getDrugCategoriesApi.data && Array.isArray(getDrugCategoriesApi.data)) {
            return getDrugCategoriesApi.data.map((item: any) => {
                const f = item.fields ?? item;
                return {
                    id: item.pk || item.id || Math.random().toString(),
                    title: f?.title || "UNSPECIFIED",
                    description: f?.description || "",
                    created: f?.created || "",
                    updated: f?.updated || "",
                };
            });
        }
        return [];
    }, [getDrugCategoriesApi.data]);

    const filteredCategories = useMemo(() => {
        const q = query.trim().toLowerCase();
        if (!q) return drugCategories;
        return drugCategories.filter(
            (item) =>
                item.title.toLowerCase().includes(q) ||
                item.description.toLowerCase().includes(q)
        );
    }, [drugCategories, query]);

    /* ---------------- Pagination ---------------- */
    const totalItems = filteredCategories.length;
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
        () => filteredCategories.slice(pageStart, pageEnd),
        [filteredCategories, pageStart, pageEnd]
    );

    /* ---------------------------------------------------------
     * Form submit
     * ------------------------------------------------------- */
    const handleFormSubmit = async (values: any, { resetForm }: any) => {
        try {
            let response: any;

            if (editingItem) {
                response = await updateDrugCategoryApi.request({
                    action: "UpdateCategory",
                    category_details: {
                        id: editingItem.id,
                        title: values.title.trim(),
                        description: values.description.trim(),
                    },
                });
            } else {
                response = await addDrugCategoryApi.request({
                    action: "CreateCategory",
                    category_details: {
                        title: values.title.trim(),
                        description: values.description.trim(),
                    },
                });
            }

            const data = response?.data ?? {};
            const responseMessage: string =
                typeof data?.response_message === "string" && data.response_message.trim()
                    ? data.response_message
                    : "—";

            const errorsList: string[] =
                Array.isArray(data?.errors) && data.errors.length > 0
                    ? data.errors.filter((e: any) => typeof e === "string")
                    : [];

            const errorsText = errorsList.length > 0 ? errorsList.join("\n") : "—";
            const ok = response?.ok === true && String(data?.response_code ?? "") === "0";

            showResultAlert(ok ? "✅ Success" : "❌ Failed", responseMessage, errorsText);

            if (!ok) return;

            resetForm();
            setIsFormModalOpen(false);
            setEditingItem(null);
            fetchDrugCategories();
        } catch (err) {
            console.error("Admin form workflow operation error:", err);
            const fallbackMsg = (err as any)?.message ?? "Unexpected error. Check the console.";

            if (Platform.OS === "web") {
                if (typeof window !== "undefined") {
                    window.alert(t('❌ Exception\n\n{fallbackMsg}', { fallbackMsg }));
                }
            } else {
                Alert.alert(t('❌ Exception'), fallbackMsg);
            }
        }
    };

    /* ---------------- Handlers ---------------- */
    const handleOpenEditFlow = (item: DrugCategoryItem) => {
        setEditingItem(item);
        setIsFormModalOpen(true);
    };

    const handleOpenCreateFlow = () => {
        setEditingItem(null);
        setIsFormModalOpen(true);
    };

    const handleOpenDetails = (item: DrugCategoryItem) => {
        setSelectedCategory(item);
    };

    const formatHumanDate = (dateString: string) => {
        if (!dateString) return "—";
        try {
            const cleanStr = dateString.replace(" ", "T");
            const dateObj = new Date(cleanStr);
            if (isNaN(dateObj.getTime())) return dateString;
            return dateObj.toLocaleDateString("en-US", {
                day: "2-digit",
                month: "short",
                year: "numeric",
            });
        } catch {
            return dateString;
        }
    };

    const goPrev = useCallback(() => setPage((p) => Math.max(1, p - 1)), []);
    const goNext = useCallback(() => setPage((p) => Math.min(totalPages, p + 1)), [totalPages]);
    const changePageSize = useCallback((size: PageSize) => {
        setPageSize(size);
        setPage(1);
    }, []);

    /* ---------------- Loading gate ---------------- */
    if (getDrugCategoriesApi.loading && drugCategories.length === 0) {
        return (
            <View style={{ backgroundColor: theme.background }} className="flex-1 items-center justify-center">
                <ActivityIndicator size="large" color={theme.primary} />
                <Text
                    style={{
                        color: theme.textDark,
                        fontFamily: theme.font.bold,
                        fontSize: theme.fontSize.xs,
                        marginTop: 12,
                    }}
                >
                    {t('Loading drug categories ledger...')}
                </Text>
            </View>
        );
    }

    /* ---------------- Shared view props ---------------- */
    const sourceTone: "server" | "cache" | "none" = drugCategories.length > 0 ? "server" : "none";
    const sourceLabel =
        sourceTone === "server" ? t('Server · live') : t('No data');

    const sharedProps: AdminDrugCategoriesSharedProps = {
        query,
        setQuery,
        onRefresh: fetchDrugCategories,
        refreshing: getDrugCategoriesApi.loading,
        sourceLabel,
        sourceTone,
        lastSyncedTime: "",
        items: paginated,
        allItems: filteredCategories,
        onOpenCreate: handleOpenCreateFlow,
        onPressItem: handleOpenDetails,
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

    /* ---------------- Render ---------------- */
    return (
        <View className="flex-1" style={{ backgroundColor: theme.background }}>
            <StatusBar barStyle={isDarkMode ? "light-content" : "dark-content"} backgroundColor={theme.background} />

            <Stack.Screen
                options={{
                    title: t('Drug Categories'),
                    headerShown: true,
                    headerTintColor: theme.primary,
                    headerShadowVisible: false,
                    headerTitleStyle: {
                        fontWeight: "900",
                        fontSize: 14,
                    },
                    headerStyle: {
                        backgroundColor: theme.surface,
                    },
                }}
            />

            <DetailsDock
                placeholder={t('Pick a category to see its details here.')}
                pane={
                    <AdminDrugCategoryDetailsModal
                        routeItem={selectedCategory}
                        onClose={() => setSelectedCategory(null)}
                        theme={theme}
                        formatDateHandler={formatHumanDate}
                        onOpenEditTrigger={handleOpenEditFlow}
                    />
                }
            >
                {isLargeScreen ? (
                    <AdminDrugCategoriesWebView {...sharedProps} />
                ) : (
                    <AdminDrugCategoriesMobileView {...sharedProps} />
                )}
            </DetailsDock>

            <AdminDrugCategoryEditModal
                visible={isFormModalOpen}
                onClose={() => {
                    setIsFormModalOpen(false);
                    setEditingItem(null);
                }}
                isDarkMode={isDarkMode}
                theme={theme}
                isSubmittingRemote={addDrugCategoryApi.loading || updateDrugCategoryApi.loading}
                onSubmitTrigger={handleFormSubmit}
                initialData={editingItem}
                remoteErrors={addDrugCategoryApi.data?.errors || updateDrugCategoryApi.data?.errors}
            />

        </View>
    );
}