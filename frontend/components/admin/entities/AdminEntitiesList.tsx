// components/admin/entities/AdminEntitiesList.tsx
import { DetailsDock, SheetButton } from '@/components/common/listScreen';
import entitiesApi from '@/api/entitiesApi';
import { useAlert } from '@/components/common/AlertProvider';
import { useAuth } from '@/context/AuthContext';
import { useEntitiesSync } from '@/context/EntitiesSyncContext';
import { EntityItem } from '@/databases/types';
import useApi from '@/hooks/useApi';
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, StatusBar, Text, View } from 'react-native';

import AdminEntitiesMobileView from './AdminEntitiesMobileView';
import AdminEntitiesWebView from './AdminEntitiesWebView';
import AdminEntityDetailsModal from './AdminEntityDetailsModal'; // 🟢 Import Details
import AdminEntityEditModal, { toEntityDetails } from './AdminEntityEditModal';
import TrialTokensSheet from './TrialTokensSheet';
import { isPlatformAdmin, isSuperUser } from '@/utils/platformAdmin';


import { useIsWide } from '@/components/common/listScreen/tokens';
import { t } from '@/utils/i18n';
const PAGE_SIZE_OPTIONS = [10, 25, 50, 100] as const;
export type PageSize = (typeof PAGE_SIZE_OPTIONS)[number];

export interface AdminEntitiesSharedProps {
    query: string;
    setQuery: (v: string) => void;
    onRefresh: () => void;
    refreshing: boolean;
    sourceLabel: string;
    sourceTone: "server" | "cache" | "none";
    lastSyncedTime?: string;
    items: EntityItem[];
    /** Whole filtered list; the mobile view shows all of it. */
    allItems?: EntityItem[];
    emptyComponent?: React.ReactElement | null;
    onOpenCreate: () => void;
    onPressItem: (item: EntityItem) => void;
    onEditItem: (item: EntityItem) => void;
    formatDateHandler: (s?: string | null) => string;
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

function formatHumanDate(dateString?: string | null): string {
    if (!dateString) return "—";
    try {
        const cleanStr = dateString.replace(" ", "T");
        const dateObj = new Date(cleanStr);
        if (isNaN(dateObj.getTime())) return dateString;
        return dateObj.toLocaleDateString("en-US", { day: "2-digit", month: "short", year: "numeric" });
    } catch { return dateString; }
}

export default function AdminEntitiesList() {
    const { theme, isDarkMode, user } = useAuth();
    // System super users only: send a business up to 100 trial tokens (TrialTokensSheet).
    const canSendTrialTokens = isSuperUser(user);
    const [trialFor, setTrialFor] = useState<{ id: string; title: string } | null>(null);
    const isLargeScreen = useIsWide();

    const alert = useAlert();

    const {
        entitiesList,
        isEntitiesSyncing,
        isEntitiesRefreshing,
        forceEntitiesRefresh,
    } = useEntitiesSync();

    // Activate / deactivate from the details sheet (backend SetEntityActive).
    const [togglingActive, setTogglingActive] = useState(false);
    const [togglingDemo, setTogglingDemo] = useState(false);
    // 🟢 Modals state
    const [isFormModalOpen, setIsFormModalOpen] = useState(false);
    const [editingItem, setEditingItem] = useState<EntityItem | null>(null);

    const [isDetailsModalOpen, setIsDetailsModalOpen] = useState(false);
    const [viewingItem, setViewingItem] = useState<EntityItem | null>(null);

    const [query, setQuery] = useState("");
    const [page, setPage] = useState(1);
    const [pageSize, setPageSize] = useState<PageSize>(PAGE_SIZE_OPTIONS[0]);

    const mutateEntityApi = useApi<any>(async (payload: any) => {
        return await entitiesApi.entitiesAction(payload);
    });

    const filteredEntities = useMemo(() => {
        const q = query.trim().toLowerCase();
        if (!q) return entitiesList;
        return entitiesList.filter(
            (item) =>
                (item.title || "").toLowerCase().includes(q) ||
                (item.email || "").toLowerCase().includes(q) ||
                (item.entity_type || "").toLowerCase().includes(q)
        );
    }, [entitiesList, query]);

    const totalItems = filteredEntities.length;
    const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));

    useEffect(() => { setPage(1); }, [query, pageSize]);
    useEffect(() => { if (page > totalPages) setPage(totalPages); }, [page, totalPages]);

    const pageStart = (page - 1) * pageSize;
    const pageEnd = Math.min(pageStart + pageSize, totalItems);
    const paginated = useMemo(() => filteredEntities.slice(pageStart, pageEnd), [filteredEntities, pageStart, pageEnd]);

    const handleFormSubmit = async (values: any, { resetForm }: any) => {
        try {
            const entity_details = toEntityDetails(values, editingItem?.remote_id);

            const payload = {
                action: editingItem ? "UpdateEntity" : "CreateLocalEntity",
                entity_details,
            };

            const response = await mutateEntityApi.request(payload);
            const code = response?.data?.response_code;
            const isSuccess = response?.ok === true && (code === 0 || code === '0' || code === undefined);

            if (isSuccess) {
                resetForm();
                setIsFormModalOpen(false);
                setEditingItem(null);
                forceEntitiesRefresh();

                alert(
                    t('Success'),
                    t('Entity {value} successfully.', { value: editingItem ? t('updated') : t('created') }),
                    undefined,
                    "success"
                );
            } else {
                const backendErrors = response?.data?.errors;
                let errorMsg = response?.data?.response_message || t("Could not save the entity.");

                if (Array.isArray(backendErrors) && backendErrors.length > 0) {
                    errorMsg += "\n\n" + backendErrors.join("\n");
                } else if (typeof backendErrors === "string") {
                    errorMsg += "\n\n" + backendErrors;
                } else if (backendErrors && typeof backendErrors === "object") {
                    errorMsg += "\n\n" + JSON.stringify(backendErrors);
                }

                alert(t('Failed'), errorMsg, undefined, "danger");
            }
        } catch (err: any) {
            alert(t('Error'), err?.message || t('An unexpected error occurred.'), undefined, "danger");
        }
    };

    if (isEntitiesSyncing && entitiesList.length === 0) {
        return (
            <View style={{ backgroundColor: theme.background }} className="flex-1 items-center justify-center">
                <ActivityIndicator size="large" color={theme.primary} />
                <Text style={{ color: theme.textDark, fontFamily: theme.font.bold, fontSize: theme.fontSize.xs, marginTop: 12 }}>{t('Loading entities ledger...')}</Text>
            </View>
        );
    }

    const toggleActive = (item: EntityItem) => {
        const activate = item.is_active === false;
        const id = String((item as any).remote_id || item.id);
        const go = async () => {
            setTogglingActive(true);
            try {
                const res: any = await entitiesApi.setEntityActive(id, activate);
                if (res?.ok && String(res.data?.response_code) === '0') {
                    setViewingItem({ ...item, is_active: activate });
                    alert(activate ? t('Activated') : t('Deactivated'), res.data?.response_message || '', undefined, activate ? 'success' : 'warning');
                    forceEntitiesRefresh();
                } else {
                    const errs = res?.data?.errors;
                    alert(t('Not changed'), (Array.isArray(errs) && errs.join(' ')) || res?.data?.response_message || t('Please try again.'), undefined, 'danger');
                }
            } catch (e: any) {
                alert(t('Error'), e?.message || t('Please try again.'), undefined, 'danger');
            } finally {
                setTogglingActive(false);
            }
        };
        alert(
            activate ? t('Activate {title}?', { title: item.title }) : t('Deactivate {title}?', { title: item.title }),
            activate
                ? t('Its owner and staff can work in it again, and its admins are emailed.')
                : t('Nobody can work in it (sales, stock, staff screens close) until you activate it again. Its admins get an email and SMS.'),
            [
                { text: t('Cancel'), style: 'cancel' },
                { text: activate ? t('Activate') : t('Deactivate'), style: activate ? 'default' : 'destructive', onPress: () => void go() },
            ],
            activate ? 'default' : 'danger',
        );
    };

    // Demo businesses (backend core/demo.py): seen only in Demo mode, trade only with demo
    // businesses, never take real money; demo-only tools (approximate prices) work only there.
    const toggleDemo = (item: EntityItem) => {
        const makeDemo = (item as any).is_demo !== true;
        const id = String((item as any).remote_id || item.id);
        const go = async () => {
            setTogglingDemo(true);
            try {
                const res: any = await entitiesApi.setEntityDemo(id, makeDemo);
                if (res?.ok && String(res.data?.response_code) === '0') {
                    setViewingItem({ ...item, is_demo: makeDemo } as any);
                    alert(makeDemo ? t('Marked as demo') : t('Real business'), res.data?.response_message || '', undefined, 'success');
                    forceEntitiesRefresh();
                } else {
                    const errs = res?.data?.errors;
                    alert(t('Not changed'), (Array.isArray(errs) && errs.join(' ')) || res?.data?.response_message || t('Please try again.'), undefined, 'danger');
                }
            } catch (e: any) {
                alert(t('Error'), e?.message || t('Please try again.'), undefined, 'danger');
            } finally {
                setTogglingDemo(false);
            }
        };
        alert(
            makeDemo ? t('Make {title} a demo business?', { title: item.title }) : t('Make {title} a real business?', { title: item.title }),
            makeDemo
                ? t('Only people in Demo mode will see it. It can trade only with demo businesses and can never take real money.')
                : t('Everyone will see it again and it can take real money. Remove any demo data from it first.'),
            [
                { text: t('Cancel'), style: 'cancel' },
                { text: makeDemo ? t('Make demo') : t('Make real'), style: makeDemo ? 'default' : 'destructive', onPress: () => void go() },
            ],
            makeDemo ? 'default' : 'danger',
        );
    };

    const isRefreshing = isEntitiesSyncing || isEntitiesRefreshing;

    const sharedProps: AdminEntitiesSharedProps = {
        query, setQuery,
        onRefresh: forceEntitiesRefresh,
        refreshing: isRefreshing,
        sourceLabel: t('Server'), sourceTone: "server", lastSyncedTime: "",
        items: paginated,
        allItems: filteredEntities,

        // 🟢 Route to correct modals
        onOpenCreate: () => { setEditingItem(null); setIsFormModalOpen(true); },
        onPressItem: (item) => { setViewingItem(item); setIsDetailsModalOpen(true); },
        onEditItem: (item) => { setEditingItem(item); setIsFormModalOpen(true); },

        formatDateHandler: formatHumanDate,
        page, pageSize, totalItems, totalPages, pageStart, pageEnd,
        onPrev: () => setPage(p => Math.max(1, p - 1)),
        onNext: () => setPage(p => Math.min(totalPages, p + 1)),
        onPageSizeChange: (size) => { setPageSize(size); setPage(1); },
    };

    return (
        <View className="flex-1" style={{ backgroundColor: theme.background }}>
            <StatusBar barStyle={isDarkMode ? "light-content" : "dark-content"} backgroundColor={theme.background} />
            <DetailsDock
                placeholder={t('Pick a business to see its details here.')}
                pane={
                <AdminEntityDetailsModal
                    visible={isDetailsModalOpen}
                    onClose={() => { setIsDetailsModalOpen(false); setViewingItem(null); }}
                    onEdit={() => {
                        setIsDetailsModalOpen(false);
                        setEditingItem(viewingItem);
                        setIsFormModalOpen(true);
                    }}
                    item={viewingItem}
                    formatDateHandler={formatHumanDate}
                    actions={viewingItem ? (
                        <>
                        {canSendTrialTokens ? (
                            <SheetButton
                                label={t('Send trial tokens')}
                                icon="gift-outline"
                                variant="secondary"
                                onPress={() => setTrialFor({ id: String((viewingItem as any).remote_id || viewingItem.id), title: viewingItem.title || 'this business' })}
                            />
                        ) : null}
                        {isPlatformAdmin(user) ? (
                            <SheetButton
                                label={(viewingItem as any).is_demo === true ? t('Demo · make real') : t('Mark as demo')}
                                icon="flask-outline"
                                variant="secondary"
                                loading={togglingDemo}
                                loadingLabel={t('Saving…')}
                                onPress={() => toggleDemo(viewingItem)}
                            />
                        ) : null}
                        <SheetButton
                            label={viewingItem.is_active === false ? t('Activate') : t('Deactivate')}
                            icon={viewingItem.is_active === false ? 'checkmark-circle-outline' : 'ban-outline'}
                            variant={viewingItem.is_active === false ? 'primary' : 'danger'}
                            loading={togglingActive}
                            loadingLabel={viewingItem.is_active === false ? t('Activating…') : t('Deactivating…')}
                            onPress={() => toggleActive(viewingItem)}
                        />
                        </>
                    ) : null}
                />
                }
            >
                {isLargeScreen ? <AdminEntitiesWebView {...sharedProps} /> : <AdminEntitiesMobileView {...sharedProps} />}
            </DetailsDock>

            <TrialTokensSheet entity={trialFor} onClose={() => setTrialFor(null)} />

            {/* Edit Modal */}
            <AdminEntityEditModal
                visible={isFormModalOpen}
                onClose={() => { setIsFormModalOpen(false); setEditingItem(null); }}
                isDarkMode={isDarkMode} theme={theme}
                isSubmittingRemote={mutateEntityApi.loading}
                onSubmitTrigger={handleFormSubmit}
                initialData={editingItem}
            />
        </View>
    );
}