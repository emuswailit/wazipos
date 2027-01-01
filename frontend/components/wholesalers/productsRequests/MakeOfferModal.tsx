// components/wholesalers/productsRequests/MakeOfferModal.tsx
//
// Universal modal for responding to a PUBLISHED product request.
//
// - Each accepted line uses WholesaleInventoryPicker to attach a
//   wholesaler receipt. The picker is scoped to the request line's
//   `product_id` — only receipts for the same product are shown.
// - Offered quantity is editable per line; defaults to the
//   retailer's requested quantity.
// - Line total = offered_quantity × receipt.final_unit_selling_price.
// - Submit is blocked until every line has a decision AND every
//   accepted line has a receipt + positive quantity. The footer
//   surfaces exactly what's missing so the button's disabled state
//   is never a mystery.
// - Undecided lines are highlighted in the body.
//
// Also hosts the "Add Inventory" flow: when a product has no
// in-stock receipts, or the selected receipt can't cover the
// requested quantity, an inline affordance opens the receipt
// editor scoped to that product. The editor's quantity field is
// prefilled with the outstanding demand (full requested when no
// stock exists, the deficit when partially covered), and the
// newly-created receipt is auto-selected on save.
//
// -------------------------------------------------------------------
// SUBMIT FAILURE SURFACING
//
// `handleSubmit` used to bail silently when the request had no
// server identifier, and silently re-throw when the API call
// rejected. Both made failed submissions look like no-ops.
// Now:
//   - Missing identifier → user-visible alert + console warning.
//   - API rejection    → user-visible alert with the server's
//                        message (falls back through the common
//                        DRF error envelope shapes).
// Every failure path is also logged in dev so the console tells
// the same story as the alert.
//
// The submit response (or the thrown error) is logged raw and
// unstringified so devtools renders it as an expandable object.
// If the caller's `onSubmit` returns nothing, the log will show
// `undefined` — update the caller to `return res;` so the raw
// response is visible here.
// -------------------------------------------------------------------

import { C } from '@/utils/looks';
import React, {
    useCallback,
    useEffect,
    useMemo,
    useState,
} from 'react';
import {
    ActivityIndicator,
    Alert,
    Modal,
    Platform,
    Pressable,
    ScrollView,
    Text,
    TextInput,
    View,
} from 'react-native';

import { WholesaleInventoryPicker } from '@/components/common';
import {
    WholesalerReceiptEditModal,
    type WholesalerReceiptDraft,
} from '@/components/wholesalers/inventory/WholesalerReceiptEditModal';
import { useAuth } from '@/context/AuthContext';
import { useWholesalerReceiptsSync } from '@/context/WholesalerReceiptsSyncContext';
import type {
    ProductRequestSummary,
    WholesalerReceipt,
} from '@/databases/types';
import { t as tx } from '@/utils/i18n';

/* =========================================================
 * Types
 * ======================================================= */

export interface RespondAcceptedLine {
    item_id: string;
    receipt_id: string;
    offered_quantity: number;
}

export interface RespondPayload {
    action: 'Respond';
    request_id: string;
    note: string;
    accepted_lines: RespondAcceptedLine[];
    rejected_lines: { item_id: string }[];
}

type Decision = 'accepted' | 'rejected' | null;

interface LineDraft {
    item_id: string;
    product_id: string;
    product_title: string;
    requested_quantity: number;
    offered_quantity_input: string;
    decision: Decision;
    selected_receipt: WholesalerReceipt | null;
}

interface InventoryEditorTarget {
    itemId: string;
    productId: string;
    suggestedQty: number;
}

interface MakeOfferModalProps {
    visible: boolean;
    request: ProductRequestSummary | null;
    isSubmitting?: boolean;
    /**
     * Return the API response (or any value) so this modal can log
     * it. If the caller returns nothing, the raw-response log will
     * show `undefined`.
     */
    onSubmit: (payload: RespondPayload) => Promise<any> | any;
    onClose: () => void;
}

/* =========================================================
 * Helpers
 * ======================================================= */

function receiptId(r: WholesalerReceipt): string {
    return String(
        (r as any).remote_id ?? (r as any).id ?? ''
    );
}

function receiptUnitPrice(
    r: WholesalerReceipt | null
): number {
    if (!r) return 0;
    return Number(
        r.final_unit_selling_price ??
        r.unit_selling_price ??
        0
    );
}

function receiptStock(r: WholesalerReceipt | null): number {
    if (!r) return 0;
    return Number(
        (r as any).current_unit_quantity ??
        (r as any).received_unit_quantity ??
        0
    );
}

function parseQty(input: string): number {
    const n = Number(String(input).replace(/[^0-9]/g, ''));
    return Number.isFinite(n) && n > 0 ? n : 0;
}

function lineTotal(d: LineDraft): number {
    if (d.decision !== 'accepted') return 0;
    if (!d.selected_receipt) return 0;
    return (
        parseQty(d.offered_quantity_input) *
        receiptUnitPrice(d.selected_receipt)
    );
}

function formatMoney(n: number): string {
    if (!Number.isFinite(n)) return '0.00';
    return n.toLocaleString('en-KE', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
    });
}

/**
 * Cross-platform alert. Native uses `Alert.alert`; web uses
 * `window.alert` because RN-web's Alert is a no-op in some
 * embedded webviews.
 */
function notify(title: string, message: string) {
    if (Platform.OS === 'web') {
        if (typeof window !== 'undefined') {
            // eslint-disable-next-line no-alert
            window.alert(`${title}\n\n${message}`);
        }
    } else {
        Alert.alert(title, message);
    }
}

/**
 * Pull a human-readable error string out of whatever shape the
 * failure took. Handles the DRF envelopes this backend produces:
 *
 *   { errors: ["..."] }
 *   { errors: { field: ["msg"] } }
 *   { detail: "..." }
 *   { response_message: "..." }
 */
function extractErrorMessage(err: any): string {
    if (!err) return tx('Unexpected error. Please try again.');

    const body = err?.response?.data ?? err?.data ?? null;

    if (body) {
        if (Array.isArray(body.errors) && body.errors.length > 0) {
            const first = body.errors[0];
            return typeof first === 'string'
                ? first
                : JSON.stringify(first);
        }
        if (body.errors && typeof body.errors === 'object') {
            const firstKey = Object.keys(body.errors)[0];
            if (firstKey) {
                const firstVal = body.errors[firstKey];
                const firstMsg = Array.isArray(firstVal)
                    ? firstVal[0]
                    : firstVal;
                if (typeof firstMsg === 'string') return firstMsg;
            }
        }
        const flat =
            body.detail ??
            body.response_message ??
            body.message;
        if (typeof flat === 'string') return flat;
    }

    if (typeof err === 'string') return err;
    if (err?.message) return String(err.message);

    return tx('Unexpected error. Please try again.');
}

/* =========================================================
 * Component
 * ======================================================= */

const MakeOfferModal: React.FC<MakeOfferModalProps> = ({
    visible,
    request,
    isSubmitting = false,
    onSubmit,
    onClose,
}) => {
    const { theme } = useAuth();
    const [drafts, setDrafts] = useState<LineDraft[]>([]);
    const [note, setNote] = useState('');

    // Which line is currently creating inventory, if any.
    // `suggestedQty` prefills the editor's quantity field.
    const [inventoryEditorFor, setInventoryEditorFor] =
        useState<InventoryEditorTarget | null>(null);

    /* ---- Merge wire data into drafts on every request update ---- */
    useEffect(() => {
        if (!visible || !request) return;

        setDrafts((prev) => {
            const prevById = new Map(
                prev.map((d) => [d.item_id, d])
            );

            return (request.items ?? [])
                .filter((it) => !!it.id)
                .map((it) => {
                    const id = it.id as string;
                    const existing = prevById.get(id);
                    const requestedQty =
                        Number(it.requested_quantity) || 0;
                    const productId = String(
                        it.product_id ?? ''
                    );
                    const title =
                        it.product_title ??
                        existing?.product_title ??
                        tx('Untitled product');

                    if (existing) {
                        const productChanged =
                            existing.product_id !== '' &&
                            productId !== '' &&
                            existing.product_id !== productId;

                        return {
                            ...existing,
                            product_id: productId,
                            product_title: title,
                            requested_quantity: requestedQty,
                            selected_receipt: productChanged
                                ? null
                                : existing.selected_receipt,
                        };
                    }

                    return {
                        item_id: id,
                        product_id: productId,
                        product_title: title,
                        requested_quantity: requestedQty,
                        offered_quantity_input: String(
                            requestedQty
                        ),
                        decision: null,
                        selected_receipt: null,
                    };
                });
        });
    }, [visible, request]);

    /* ---- Reset note when the modal opens fresh ---- */
    useEffect(() => {
        if (visible) setNote('');
    }, [visible, request?.remote_id]);

    /* ---- Mutations ---- */
    const setDecision = useCallback(
        (itemId: string, decision: Decision) => {
            setDrafts((prev) =>
                prev.map((d) =>
                    d.item_id === itemId
                        ? {
                            ...d,
                            decision,
                            selected_receipt:
                                decision === 'rejected'
                                    ? null
                                    : d.selected_receipt,
                        }
                        : d
                )
            );
        },
        []
    );

    const setReceipt = useCallback(
        (
            itemId: string,
            receipt: WholesalerReceipt | null
        ) => {
            setDrafts((prev) =>
                prev.map((d) =>
                    d.item_id === itemId
                        ? { ...d, selected_receipt: receipt }
                        : d
                )
            );
        },
        []
    );

    const setOfferedQty = useCallback(
        (itemId: string, raw: string) => {
            const cleaned = raw.replace(/[^0-9]/g, '');
            setDrafts((prev) =>
                prev.map((d) =>
                    d.item_id === itemId
                        ? {
                            ...d,
                            offered_quantity_input: cleaned,
                        }
                        : d
                )
            );
        },
        []
    );

    /* ---------------------------------------------------------
     * Create-inventory flow
     * ------------------------------------------------------- */
    const openInventoryEditor = useCallback(
        (
            itemId: string,
            productId: string,
            suggestedQty: number
        ) => {
            if (!productId) return;
            setInventoryEditorFor({
                itemId,
                productId,
                suggestedQty,
            });
        },
        []
    );

    const closeInventoryEditor = useCallback(() => {
        setInventoryEditorFor(null);
    }, []);

    const handleInventorySaved = useCallback(
        (
            _draft: WholesalerReceiptDraft,
            _mode: 'create' | 'edit',
            saved: WholesalerReceipt
        ) => {
            if (inventoryEditorFor) {
                setReceipt(inventoryEditorFor.itemId, saved);
            }
            setInventoryEditorFor(null);
        },
        [inventoryEditorFor, setReceipt]
    );

    /* ---------------------------------------------------------
     * Validation + diagnostics
     * ------------------------------------------------------- */
    const isValid = useMemo(() => {
        if (drafts.length === 0) return false;
        return drafts.every((d) => {
            if (d.decision === 'rejected') return true;
            if (d.decision === 'accepted') {
                return (
                    !!d.selected_receipt &&
                    parseQty(d.offered_quantity_input) > 0
                );
            }
            return false;
        });
    }, [drafts]);

    const acceptedCount = useMemo(
        () =>
            drafts.filter(
                (d) => d.decision === 'accepted'
            ).length,
        [drafts]
    );

    const rejectedCount = useMemo(
        () =>
            drafts.filter(
                (d) => d.decision === 'rejected'
            ).length,
        [drafts]
    );

    const undecidedCount = useMemo(
        () =>
            drafts.filter((d) => d.decision === null)
                .length,
        [drafts]
    );

    const incompleteAcceptedCount = useMemo(
        () =>
            drafts.filter(
                (d) =>
                    d.decision === 'accepted' &&
                    (!d.selected_receipt ||
                        parseQty(
                            d.offered_quantity_input
                        ) <= 0)
            ).length,
        [drafts]
    );

    const blockerMessage = useMemo<string | null>(() => {
        if (drafts.length === 0) {
            return 'No line items to respond to.';
        }
        if (undecidedCount > 0) {
            return tx("{undecidedCount} line{value} still need a decision.", { undecidedCount, value: undecidedCount === 1 ? '' : 's' });
        }
        if (incompleteAcceptedCount > 0) {
            return tx("{incompleteAcceptedCount} accepted line{value} need a receipt and a quantity above zero.", { incompleteAcceptedCount, value: incompleteAcceptedCount === 1 ? '' : 's' });
        }
        return null;
    }, [
        drafts.length,
        undecidedCount,
        incompleteAcceptedCount,
    ]);

    /* ---- Aggregates ---- */
    const grandTotal = useMemo(
        () =>
            drafts.reduce((sum, d) => sum + lineTotal(d), 0),
        [drafts]
    );

    const totalOfferedQty = useMemo(
        () =>
            drafts
                .filter((d) => d.decision === 'accepted')
                .reduce(
                    (sum, d) =>
                        sum + parseQty(d.offered_quantity_input),
                    0
                ),
        [drafts]
    );

    /* ---- Submit ---- */
    const handleSubmit = async () => {
        if (!request || !isValid) return;

        // Resolve the request identifier. The backend keys the
        // Respond action on `RetailerProductRequest.id`, which the
        // client exposes as `remote_id` (with `draft_id` as a
        // local-creation fallback).
        const requestId =
            request.remote_id ??
            (request as any).id ??
            request.draft_id ??
            null;

        if (!requestId) {
            // Previously returned silently, so the button looked
            // dead. Log + surface it.
            // eslint-disable-next-line no-console
            console.warn(
                '[MakeOfferModal] missing request identifier',
                {
                    remote_id: request.remote_id,
                    draft_id: request.draft_id,
                    request_number: request.request_number,
                }
            );
            notify(
                tx('Cannot submit'),
                tx("This request is missing a server identifier. ") +
                tx("Please pull to refresh and try again.")
            );
            return;
        }

        // Build the payload once so it can be logged alongside the
        // response without duplicating the mapping logic.
        const payload: RespondPayload = {
            action: 'Respond',
            request_id: requestId,
            note: note.trim(),
            accepted_lines: drafts
                .filter(
                    (d) =>
                        d.decision === 'accepted' &&
                        d.selected_receipt &&
                        parseQty(d.offered_quantity_input) > 0
                )
                .map((d) => ({
                    item_id: d.item_id,
                    receipt_id: receiptId(
                        d.selected_receipt as WholesalerReceipt
                    ),
                    offered_quantity: parseQty(
                        d.offered_quantity_input
                    ),
                })),
            rejected_lines: drafts
                .filter((d) => d.decision === 'rejected')
                .map((d) => ({ item_id: d.item_id })),
        };

        // eslint-disable-next-line no-console
        console.log(
            '[MakeOfferModal] submit payload (raw):',
            payload
        );

        try {
            const response = await onSubmit(payload);

            // Raw, unstringified. Expandable in devtools.
            // eslint-disable-next-line no-console
            console.log(
                '[MakeOfferModal] submit response (raw):',
                response
            );
        } catch (e: any) {
            // Raw, unstringified error object so the Axios
            // envelope (response, request, config) stays
            // inspectable.
            // eslint-disable-next-line no-console
            console.log(
                '[MakeOfferModal] submit error (raw):',
                e
            );

            const msg = extractErrorMessage(e);

            // eslint-disable-next-line no-console
            console.error(
                '[MakeOfferModal] submit failed',
                {
                    message: e?.message,
                    status: e?.response?.status,
                    data: e?.response?.data,
                }
            );

            notify(tx('Could not submit response'), msg);
        }
    };

    if (!request) return null;

    const editorOpen = !!inventoryEditorFor;

    return (
        <>
            <Modal
                visible={visible && !editorOpen}
                transparent
                animationType="fade"
                onRequestClose={onClose}
            >
                <View className="flex-1 bg-black/40 items-center justify-center p-3">
                    <View
                        className="rounded-2xl w-full max-w-2xl max-h-[92%] overflow-hidden"
                        style={{ backgroundColor: theme.panel }}
                    >
                        {/* ============ header ============ */}
                        <View
                            className="px-5 pt-4 pb-3 border-b"
                            style={{
                                borderBottomColor:
                                    theme.textDark + '22',
                            }}
                        >
                            <View className="flex-row items-center">
                                <View className="flex-1">
                                    <Text
                                        style={{
                                            color: theme.textDark,
                                            fontFamily:
                                                theme.font.semibold,
                                            fontSize:
                                                theme.fontSize.xs,
                                            letterSpacing: 0.5,
                                        }}
                                    >
                                        {request.request_number || '—'}
                                    </Text>
                                    <Text
                                        className="mt-0.5"
                                        style={{
                                            color: theme.text,
                                            fontFamily: theme.font.bold,
                                            fontSize:
                                                theme.fontSize.lg,
                                        }}
                                        numberOfLines={1}
                                    >
                                        {tx('Make an Offer')}
                                    </Text>
                                    <Text
                                        className="mt-0.5"
                                        style={{
                                            color: theme.textDark,
                                            fontFamily:
                                                theme.font.regular,
                                            fontSize:
                                                theme.fontSize.sm,
                                        }}
                                        numberOfLines={1}
                                    >
                                        {request.entity_title ||
                                            tx('Unknown retailer')}
                                    </Text>
                                </View>
                                <Pressable
                                    onPress={onClose}
                                    hitSlop={12}
                                    className="w-8 h-8 items-center justify-center rounded-full"
                                    style={{
                                        backgroundColor:
                                            theme.background,
                                    }}
                                >
                                    <Text
                                        style={{
                                            color: theme.textDark,
                                            fontFamily:
                                                theme.font.regular,
                                            fontSize:
                                                theme.fontSize.lg,
                                        }}
                                    >
                                        ✕
                                    </Text>
                                </Pressable>
                            </View>
                        </View>

                        {/* ============ body ============ */}
                        <ScrollView
                            className="flex-1"
                            contentContainerStyle={{ padding: 16 }}
                            keyboardShouldPersistTaps="handled"
                        >
                            {drafts.length === 0 ? (
                                <View className="items-center py-8">
                                    <Text
                                        style={{
                                            color: theme.textDark,
                                            fontFamily:
                                                theme.font.regular,
                                            fontSize:
                                                theme.fontSize.sm,
                                        }}
                                    >
                                        {tx('No line items to respond to.')}
                                    </Text>
                                </View>
                            ) : (
                                drafts.map((d, i) => (
                                    <LineEditor
                                        key={d.item_id}
                                        draft={d}
                                        index={i}
                                        onSetDecision={setDecision}
                                        onSetReceipt={setReceipt}
                                        onSetOfferedQty={
                                            setOfferedQty
                                        }
                                        onCreateInventory={
                                            openInventoryEditor
                                        }
                                    />
                                ))
                            )}

                            {/* note */}
                            <View className="mt-5">
                                <Text
                                    className="mb-1.5"
                                    style={{
                                        color: theme.textDark,
                                        fontFamily:
                                            theme.font.semibold,
                                        fontSize: theme.fontSize.xs,
                                        letterSpacing: 0.5,
                                    }}
                                >
                                    {tx('NOTE (OPTIONAL)')}
                                </Text>
                                <TextInput
                                    value={note}
                                    onChangeText={setNote}
                                    placeholder={tx('Anything the retailer should know…')}
                                    placeholderTextColor={
                                        theme.textDark
                                    }
                                    multiline
                                    numberOfLines={3}
                                    textAlignVertical="top"
                                    className="px-3 py-2 rounded-lg min-h-[72px]"
                                    style={{
                                        backgroundColor:
                                            theme.background,
                                        color: theme.text,
                                        fontFamily:
                                            theme.font.regular,
                                        fontSize: theme.fontSize.sm,
                                    }}
                                />
                            </View>
                        </ScrollView>

                        {/* ============ footer ============ */}
                        <View
                            className="px-5 py-3 border-t"
                            style={{
                                borderTopColor:
                                    theme.textDark + '22',
                            }}
                        >
                            {/* totals row */}
                            <View className="flex-row items-center mb-2">
                                <View className="flex-1">
                                    <Text
                                        style={{
                                            color: theme.textDark,
                                            fontFamily:
                                                theme.font.bold,
                                            fontSize: 11.5,
                                            letterSpacing: 0.5,
                                        }}
                                    >
                                        {tx('OFFERED')}
                                    </Text>
                                    <Text
                                        style={{
                                            color: theme.text,
                                            fontFamily:
                                                theme.font.semibold,
                                            fontSize:
                                                theme.fontSize.sm,
                                        }}
                                    >{tx('{totalOfferedQty} unit{value}', { totalOfferedQty, value: totalOfferedQty === 1
                                            ? ''
                                            : 's' })}
                                    </Text>
                                </View>

                                <View
                                    style={{
                                        alignItems: 'flex-end',
                                    }}
                                >
                                    <Text
                                        style={{
                                            color: theme.textDark,
                                            fontFamily:
                                                theme.font.bold,
                                            fontSize: 11.5,
                                            letterSpacing: 0.5,
                                        }}
                                    >
                                        {tx('TOTAL VALUE')}
                                    </Text>
                                    <Text
                                        style={{
                                            color: theme.primary,
                                            fontFamily:
                                                theme.font.bold,
                                            fontSize:
                                                theme.fontSize.lg,
                                        }}
                                    >
                                        {tx('KES {grandTotal}', { grandTotal: formatMoney(grandTotal) })}
                                    </Text>
                                </View>
                            </View>

                            {/* counts row */}
                            <View className="flex-row items-center mb-2">
                                <Text
                                    className="flex-1"
                                    style={{
                                        color: theme.textDark,
                                        fontFamily:
                                            theme.font.regular,
                                        fontSize:
                                            theme.fontSize.xs,
                                    }}
                                >{tx('{acceptedCount} accepted · {rejectedCount} rejected', { acceptedCount, rejectedCount })}
                                    {undecidedCount > 0
                                        ? tx(' · {undecidedCount} undecided', { undecidedCount })
                                        : ''}{' '}{tx('· {count} total', { count: drafts.length })}
                                </Text>
                            </View>

                            {/* blocker banner */}
                            {blockerMessage ? (
                                <View
                                    className="rounded-lg px-3 py-2 mb-2"
                                    style={{
                                        backgroundColor:
                                            C.a(C.quiet, 0.12),
                                        borderWidth: 1,
                                        borderColor:
                                            C.a(C.quiet, 0.35),
                                    }}
                                >
                                    <Text
                                        style={{
                                            color: C.quiet,
                                            fontFamily:
                                                theme.font.medium,
                                            fontSize:
                                                theme.fontSize.xs,
                                        }}
                                    >
                                        {blockerMessage}
                                    </Text>
                                </View>
                            ) : null}

                            {/* actions row */}
                            <View className="flex-row items-center">
                                <View className="flex-1" />

                                <Pressable
                                    onPress={onClose}
                                    disabled={isSubmitting}
                                    className="px-4 py-2 rounded-lg mr-2"
                                >
                                    <Text
                                        style={{
                                            color: theme.text,
                                            fontFamily:
                                                theme.font.semibold,
                                            fontSize:
                                                theme.fontSize.sm,
                                        }}
                                    >
                                        {tx('Cancel')}
                                    </Text>
                                </Pressable>

                                <Pressable
                                    onPress={handleSubmit}
                                    disabled={
                                        !isValid || isSubmitting
                                    }
                                    className="px-4 py-2 rounded-lg flex-row items-center"
                                    style={{
                                        backgroundColor:
                                            isValid &&
                                                !isSubmitting
                                                ? theme.primary
                                                : theme.primary +
                                                '66',
                                    }}
                                >
                                    {isSubmitting ? (
                                        <ActivityIndicator
                                            size="small"
                                            color="#FFFFFF"
                                        />
                                    ) : (
                                        <Text
                                            style={{
                                                color: '#FFFFFF',
                                                fontFamily:
                                                    theme.font
                                                        .semibold,
                                                fontSize:
                                                    theme.fontSize
                                                        .sm,
                                            }}
                                        >
                                            {tx('Submit Response')}
                                        </Text>
                                    )}
                                </Pressable>
                            </View>
                        </View>
                    </View>
                </View>
            </Modal>

            {/* Create-inventory editor, mounted as a sibling so iOS
                can present it over the offer modal. The offer modal
                is hidden while the editor is open — iOS won't
                present two modals at once. */}
            <WholesalerReceiptEditModal
                visible={editorOpen}
                receipt={null}
                initialProductId={
                    inventoryEditorFor?.productId ?? null
                }
                initialQuantity={
                    inventoryEditorFor?.suggestedQty ?? 0
                }
                onClose={closeInventoryEditor}
                onSave={handleInventorySaved}
            />
        </>
    );
};

export default MakeOfferModal;

/* =========================================================
 * Line editor
 * ======================================================= */

const LineEditor: React.FC<{
    draft: LineDraft;
    index: number;
    onSetDecision: (itemId: string, d: Decision) => void;
    onSetReceipt: (
        itemId: string,
        receipt: WholesalerReceipt | null
    ) => void;
    onSetOfferedQty: (itemId: string, raw: string) => void;
    onCreateInventory: (
        itemId: string,
        productId: string,
        suggestedQty: number
    ) => void;
}> = ({
    draft,
    index,
    onSetDecision,
    onSetReceipt,
    onSetOfferedQty,
    onCreateInventory,
}) => {
        const { theme } = useAuth();
        const { wholesalerReceipts } =
            useWholesalerReceiptsSync();

        const unitPrice = receiptUnitPrice(
            draft.selected_receipt
        );
        const total = lineTotal(draft);
        const qty = parseQty(draft.offered_quantity_input);
        const overRequested =
            qty > draft.requested_quantity &&
            draft.requested_quantity > 0;

        const isAccepted = draft.decision === 'accepted';
        const isRejected = draft.decision === 'rejected';
        const isUndecided = draft.decision === null;

        // Receipts for the same product with positive stock —
        // mirrors what the picker's `inStockOnly` filter shows.
        const matchingReceipts = useMemo(() => {
            if (!draft.product_id) return [];
            const target = String(draft.product_id);
            return wholesalerReceipts.filter(
                (r) =>
                    String(
                        (r as any).product_id ?? ''
                    ) === target &&
                    receiptStock(r) > 0
            );
        }, [wholesalerReceipts, draft.product_id]);

        const selectedAvailable = receiptStock(
            draft.selected_receipt
        );

        const hasNoMatching =
            isAccepted && matchingReceipts.length === 0;

        const hasShortfall =
            isAccepted &&
            !!draft.selected_receipt &&
            selectedAvailable < draft.requested_quantity;

        const showAddInventory =
            isAccepted && (hasNoMatching || hasShortfall);

        const shortfall = Math.max(
            0,
            draft.requested_quantity - selectedAvailable
        );

        // Prefill target for the editor's quantity field.
        // No stock at all → the full requested quantity.
        // Partial stock     → the deficit.
        const suggestedInventoryQty = hasNoMatching
            ? draft.requested_quantity
            : shortfall;

        const shortfallMessage = hasNoMatching
            ? tx('No inventory found for "{product_title}".', { product_title: draft.product_title })
            : tx('Only {selectedAvailable} of {requested_quantity} requested units in stock — short by {shortfall}.', { selectedAvailable, requested_quantity: draft.requested_quantity, shortfall });

        const stepQty = (delta: number) => {
            const next = Math.max(0, qty + delta);
            onSetOfferedQty(draft.item_id, String(next));
        };

        return (
            <View
                className="mb-3 rounded-xl border overflow-hidden"
                style={{
                    borderColor: isUndecided
                        ? C.a(C.danger, 0.4)
                        : theme.textDark + '22',
                    borderWidth: isUndecided ? 1.5 : 1,
                }}
            >
                {/* -------- header + decision -------- */}
                <View
                    className="p-3"
                    style={{ backgroundColor: theme.panel }}
                >
                    <View className="flex-row items-center">
                        <Text
                            className="mr-2"
                            style={{
                                color: theme.textDark,
                                fontFamily: theme.font.bold,
                                fontSize: 12.5,
                            }}
                        >
                            #{index + 1}
                        </Text>
                        <Text
                            className="flex-1"
                            style={{
                                color: theme.text,
                                fontFamily:
                                    theme.font.semibold,
                                fontSize: theme.fontSize.sm,
                            }}
                            numberOfLines={1}
                        >
                            {draft.product_title}
                        </Text>

                        {isUndecided ? (
                            <View
                                className="px-2 py-0.5 rounded-md mr-2"
                                style={{
                                    backgroundColor:
                                        C.a(C.danger, 0.15),
                                }}
                            >
                                <Text
                                    style={{
                                        color: C.danger,
                                        fontFamily:
                                            theme.font.bold,
                                        fontSize: 11.5,
                                        letterSpacing: 0.5,
                                    }}
                                >
                                    {tx('UNDECIDED')}
                                </Text>
                            </View>
                        ) : null}

                        <Text
                            style={{
                                color: theme.textDark,
                                fontFamily:
                                    theme.font.regular,
                                fontSize: theme.fontSize.xs,
                            }}
                        >{tx('{requested_quantity} requested', { requested_quantity: draft.requested_quantity })}
                        </Text>
                    </View>

                    <View className="flex-row mt-3">
                        <Pressable
                            onPress={() =>
                                onSetDecision(
                                    draft.item_id,
                                    'accepted'
                                )
                            }
                            className="flex-1 mr-2 py-2 rounded-lg border items-center"
                            style={{
                                backgroundColor: isAccepted
                                    ? C.primary
                                    : theme.panel,
                                borderColor: isAccepted
                                    ? C.strong
                                    : theme.textDark + '33',
                            }}
                        >
                            <Text
                                style={{
                                    color: isAccepted
                                        ? '#FFFFFF'
                                        : theme.text,
                                    fontFamily:
                                        theme.font.semibold,
                                    fontSize: theme.fontSize.sm,
                                }}
                            >
                                {tx('Accept')}
                            </Text>
                        </Pressable>

                        <Pressable
                            onPress={() =>
                                onSetDecision(
                                    draft.item_id,
                                    'rejected'
                                )
                            }
                            className="flex-1 ml-2 py-2 rounded-lg border items-center"
                            style={{
                                backgroundColor: isRejected
                                    ? C.dangerFill
                                    : theme.panel,
                                borderColor: isRejected
                                    ? C.danger
                                    : theme.textDark + '33',
                            }}
                        >
                            <Text
                                style={{
                                    color: isRejected
                                        ? '#FFFFFF'
                                        : theme.text,
                                    fontFamily:
                                        theme.font.semibold,
                                    fontSize: theme.fontSize.sm,
                                }}
                            >
                                {tx('Reject')}
                            </Text>
                        </Pressable>
                    </View>
                </View>

                {/* -------- accepted details -------- */}
                {isAccepted && (
                    <View
                        className="p-3 border-t gap-3"
                        style={{
                            borderTopColor:
                                theme.textDark + '22',
                            backgroundColor: theme.background,
                        }}
                    >
                        {/* quantity stepper */}
                        <View>
                            <Text
                                className="mb-1.5"
                                style={{
                                    color: theme.textDark,
                                    fontFamily:
                                        theme.font.bold,
                                    fontSize: 12,
                                    letterSpacing: 0.5,
                                }}
                            >
                                {tx('OFFERED QUANTITY')}
                            </Text>

                            <View className="flex-row items-center">
                                <View
                                    className="flex-row items-center rounded-lg border overflow-hidden"
                                    style={{
                                        borderColor:
                                            overRequested
                                                ? C.quiet
                                                : theme.textDark +
                                                '33',
                                    }}
                                >
                                    <Pressable
                                        onPress={() =>
                                            stepQty(-1)
                                        }
                                        disabled={qty <= 0}
                                        className="px-3 py-2 items-center justify-center"
                                        style={{
                                            opacity:
                                                qty <= 0
                                                    ? 0.4
                                                    : 1,
                                        }}
                                    >
                                        <Text
                                            style={{
                                                color: theme.text,
                                                fontFamily:
                                                    theme.font
                                                        .bold,
                                                fontSize: 16,
                                                lineHeight: 18,
                                            }}
                                        >
                                            −
                                        </Text>
                                    </Pressable>

                                    <TextInput
                                        value={
                                            draft.offered_quantity_input
                                        }
                                        onChangeText={(t) =>
                                            onSetOfferedQty(
                                                draft.item_id,
                                                t
                                            )
                                        }
                                        keyboardType="numeric"
                                        inputMode="numeric"
                                        placeholder="0"
                                        placeholderTextColor={
                                            theme.textDark
                                        }
                                        className="px-2 py-1.5"
                                        style={{
                                            width: 72,
                                            textAlign: 'center',
                                            color: theme.text,
                                            fontFamily:
                                                theme.font.bold,
                                            fontSize:
                                                theme.fontSize
                                                    .base,
                                            backgroundColor:
                                                theme.panel,
                                        }}
                                    />

                                    <Pressable
                                        onPress={() => stepQty(1)}
                                        className="px-3 py-2 items-center justify-center"
                                    >
                                        <Text
                                            style={{
                                                color: theme.text,
                                                fontFamily:
                                                    theme.font
                                                        .bold,
                                                fontSize: 16,
                                                lineHeight: 18,
                                            }}
                                        >
                                            +
                                        </Text>
                                    </Pressable>
                                </View>

                                <Text
                                    className="ml-3"
                                    style={{
                                        color: theme.textDark,
                                        fontFamily:
                                            theme.font.regular,
                                        fontSize:
                                            theme.fontSize.xs,
                                    }}
                                >
                                    {tx('of {requested_quantity} requested', { requested_quantity: draft.requested_quantity })}
                                </Text>
                            </View>

                            {overRequested && (
                                <Text
                                    className="mt-1"
                                    style={{
                                        color: C.quiet,
                                        fontFamily:
                                            theme.font.medium,
                                        fontSize:
                                            theme.fontSize.xs,
                                    }}
                                >
                                    {tx('Above the requested quantity.')}
                                </Text>
                            )}
                        </View>

                        {/* receipt picker — scoped by product_id */}
                        <WholesaleInventoryPicker
                            value={draft.selected_receipt}
                            onSelect={(r) =>
                                onSetReceipt(draft.item_id, r)
                            }
                            onClear={() =>
                                onSetReceipt(
                                    draft.item_id,
                                    null
                                )
                            }
                            productId={draft.product_id}
                            placeholder={tx('Search matching inventory…')}
                            label={tx('Wholesaler receipt')}
                            required
                            inStockOnly
                        />

                        {/* Add-inventory affordance — only shown
                            when there's no stock or not enough.
                            The deficit (or full request) is passed
                            through as the editor's prefilled qty. */}
                        {showAddInventory && (
                            <View
                                className="rounded-lg px-3 py-2 -mt-1"
                                style={{
                                    backgroundColor:
                                        C.a(C.quiet, 0.1),
                                    borderWidth: 1,
                                    borderColor:
                                        C.a(C.quiet, 0.3),
                                }}
                            >
                                <Text
                                    style={{
                                        color: C.quiet,
                                        fontFamily:
                                            theme.font.semibold,
                                        fontSize:
                                            theme.fontSize.xs,
                                    }}
                                >
                                    {shortfallMessage}
                                </Text>

                                <Pressable
                                    onPress={() =>
                                        onCreateInventory(
                                            draft.item_id,
                                            draft.product_id,
                                            suggestedInventoryQty
                                        )
                                    }
                                    disabled={!draft.product_id}
                                    className="mt-1.5 self-start"
                                    style={{
                                        opacity: draft.product_id
                                            ? 1
                                            : 0.4,
                                    }}
                                >
                                    <Text
                                        className="uppercase tracking-widest"
                                        style={{
                                            color: theme.primary,
                                            fontFamily:
                                                theme.font.bold,
                                            fontSize: 12,
                                        }}
                                    >
                                        {tx('+ Add Inventory')}
                                    </Text>
                                </Pressable>
                            </View>
                        )}

                        {/* line total */}
                        {draft.selected_receipt && (
                            <View
                                className="rounded-lg px-3 py-2"
                                style={{
                                    backgroundColor:
                                        theme.panel,
                                    borderWidth: 1,
                                    borderColor:
                                        theme.textDark + '22',
                                }}
                            >
                                <View className="flex-row items-center justify-between gap-3">
                                    <View>
                                        <Text
                                            style={{
                                                color: theme.textDark,
                                                fontFamily:
                                                    theme.font
                                                        .bold,
                                                fontSize: 11.5,
                                                letterSpacing: 0.5,
                                            }}
                                        >
                                            {tx('UNIT PRICE')}
                                        </Text>
                                        <Text
                                            style={{
                                                color: theme.text,
                                                fontFamily:
                                                    theme.font
                                                        .semibold,
                                                fontSize:
                                                    theme.fontSize
                                                        .sm,
                                                marginTop: 2,
                                            }}
                                        >
                                            {tx('KES {unitPrice}', { unitPrice: formatMoney(
                                                unitPrice
                                            ) })}
                                        </Text>
                                    </View>

                                    <View
                                        style={{
                                            alignItems: 'flex-end',
                                        }}
                                    >
                                        <Text
                                            style={{
                                                color: theme.textDark,
                                                fontFamily:
                                                    theme.font
                                                        .bold,
                                                fontSize: 11.5,
                                                letterSpacing: 0.5,
                                            }}
                                        >
                                            {tx('LINE TOTAL')}
                                        </Text>
                                        <Text
                                            style={{
                                                color: theme.primary,
                                                fontFamily:
                                                    theme.font
                                                        .bold,
                                                fontSize:
                                                    theme.fontSize
                                                        .base,
                                                marginTop: 2,
                                            }}
                                        >
                                            {tx('KES {total}', { total: formatMoney(total) })}
                                        </Text>
                                    </View>
                                </View>

                                <Text
                                    className="mt-1"
                                    style={{
                                        color: theme.textDark,
                                        fontFamily:
                                            theme.font.regular,
                                        fontSize: 12,
                                    }}
                                >{tx('{qty} × KES {unitPrice}', { qty, unitPrice: formatMoney(unitPrice) })}
                                </Text>
                            </View>
                        )}
                    </View>
                )}
            </View>
        );
    };