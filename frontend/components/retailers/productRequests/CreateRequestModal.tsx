// components/retailers/productRequests/CreateRequestModal.tsx
//
// Compose a new product request as a list of lines.
//
// Each line must be complete before the request can be sent:
//   - a product is picked
//   - a positive quantity is entered
//   - at least one target wholesaler is selected
//
// On submit, a confirmation alert warns that the quantities are
// manually entered (no forecast basis) and asks the user to
// confirm before the request goes out.
//
// Empty lines (no product AND no wholesalers) are ignored on
// submit; the request needs at least one complete line to send.
//
// Submit shows a spinner and alerts the server's response_message.

import { C } from '@/utils/looks';
import {
    EntitiesMultiselectPicker,
    ProductPickerAutocomplete,
    type EntityPickerOption,
} from '@/components/common';
import { CustomTextField } from '@/components/common/CustomTextField';
import { AdminSheet, ChoiceChips, FormRow, FormSection, SheetButton, useListTokens, useSheetIsWide, webPointer, type ChoiceOption } from '@/components/common/listScreen';
import { Ionicons } from '@expo/vector-icons';
import { useEntitiesSync } from '@/context/EntitiesSyncContext';
import { useProductsSync } from '@/context/ProductsSyncContext';
import type {
    EntityItem,
    Product,
    ProductImage,
    ProductItem,
} from '@/databases/types';
import React, {
    useCallback,
    useEffect,
    useMemo,
    useRef,
    useState,
} from 'react';
import { Alert, Platform, Text, View } from 'react-native';
import { Pressable } from '@/components/common/StablePressable';
import { t as tx, tr } from '@/utils/i18n';

/* =========================================================
 * Shapes
 * ======================================================= */

interface PickableProduct {
    id: string;
    title: string;
    bar_code?: string;
    units_per_pack?: number;
    thumbnail_url?: string;
}

interface PickableWholesaler {
    id: string;
    title: string;
}

interface DraftLine {
    product_id: string;
    product_title?: string;
    thumbnail_url?: string;
    bar_code?: string;
    requested_quantity: string;
    urgency?: 'low' | 'medium' | 'high';
    note?: string;
    target_wholesaler_ids: string[];
    target_wholesaler_titles?: string[];
}

interface SubmitLine {
    product_id: string;
    product_title?: string;
    requested_quantity: number;
    urgency?: 'low' | 'medium' | 'high';
    note?: string;
    target_wholesaler_ids: string[];
}

interface CreateRequestResult {
    ok: boolean;
    message?: string;
}

interface Props {
    visible: boolean;
    onClose: () => void;
    onSubmit: (payload: {
        items: SubmitLine[];
        urgency?: 'low' | 'medium' | 'high';
        note?: string;
    }) => Promise<CreateRequestResult>;
}

interface LineErrors {
    product?: string;
    quantity?: string;
    wholesalers?: string;
}

interface LineTouched {
    product?: boolean;
    quantity?: boolean;
    wholesalers?: boolean;
}

const DEFAULT_QUANTITY = '1';

/* =========================================================
 * Alert helpers
 * ======================================================= */

function notify(title: string, message: string) {
    if (Platform.OS === 'web') {
        if (typeof window !== 'undefined') {
            window.alert(`${title}\n\n${message}`);
        } else {
            console.log(`[NOTIFY] ${title} — ${message}`);
        }
        return;
    }
    Alert.alert(title, message, [{ text: 'OK' }], {
        cancelable: true,
    });
}

/**
 * Cross-platform OK / Cancel confirmation. Resolves `true` when
 * the user picks the affirmative option.
 *
 * Web: blocking `window.confirm` inside a try/catch.
 * Native: `Alert.alert` wrapped in a Promise.
 */
function confirmSubmitWithoutBasis(
    linesCount: number,
    totalUnits: number
): Promise<boolean> {
    const title = tx('Quantities are manually entered');
    const body =
        tx("You entered {totalUnits} unit{value} across {linesCount} line{value2} without a forecast basis.\n\n", { totalUnits, value: totalUnits === 1 ? '' : 's', linesCount, value2: linesCount === 1 ? '' : 's' }) +
        tx("Wholesalers will treat these numbers as your committed request. ") +
        tx("There is no demand signal, stock-out history, or prediction behind them.\n\n") +
        tx("Send this request anyway?");

    if (Platform.OS === 'web') {
        if (typeof window === 'undefined') return Promise.resolve(true);
        try {
            return Promise.resolve(
                window.confirm(`${title}\n\n${body}`)
            );
        } catch {
            // Some embedded WebViews disable confirm(). Treat as
            // accepted so the flow doesn't dead-end.
            return Promise.resolve(true);
        }
    }

    return new Promise<boolean>((resolve) => {
        let settled = false;
        const settle = (v: boolean) => {
            if (settled) return;
            settled = true;
            resolve(v);
        };

        Alert.alert(
            title,
            body,
            [
                {
                    text: tx('Cancel'),
                    style: 'cancel',
                    onPress: () => settle(false),
                },
                {
                    text: tx('Send anyway'),
                    onPress: () => settle(true),
                },
            ],
            {
                cancelable: true,
                onDismiss: () => settle(false),
            }
        );
    });
}

/* =========================================================
 * Adapters
 * ======================================================= */

function isUsableId(id: unknown): boolean {
    if (id === undefined || id === null) return false;
    const s = String(id).trim().toLowerCase();
    return s !== '' && s !== 'undefined' && s !== 'null';
}

function productId(p: ProductItem): string {
    if (isUsableId(p.remote_id)) return String(p.remote_id);
    if (isUsableId(p.id)) return String(p.id);
    return '';
}

function pickProductImage(p: ProductItem): string | undefined {
    const first: ProductImage | undefined = p.images?.[0];
    if (!first) return undefined;
    const thumb = (first.thumbnail || '').trim();
    if (thumb) return thumb;
    const full = (first.image || '').trim();
    if (full) return full;
    return undefined;
}

function entityId(e: EntityItem): string {
    if (isUsableId(e.remote_id)) return String(e.remote_id);
    if (isUsableId(e.id)) return String(e.id);
    return '';
}

function parseQty(input: string): number {
    const n = Number(String(input).replace(/[^0-9]/g, ''));
    return Number.isFinite(n) && n > 0 ? n : 0;
}

function isEmptyLine(line: DraftLine): boolean {
    return (
        line.product_id.trim() === '' &&
        (line.target_wholesaler_ids ?? []).length === 0
    );
}

function lineErrors(line: DraftLine): LineErrors {
    const errs: LineErrors = {};
    if (!line.product_id.trim()) {
        errs.product = 'Pick a product';
    }
    if (parseQty(line.requested_quantity) <= 0) {
        errs.quantity = tx("Enter a quantity");
    }
    if (
        !line.target_wholesaler_ids ||
        line.target_wholesaler_ids.length === 0
    ) {
        errs.wholesalers = tx("Select at least one wholesaler");
    }
    return errs;
}

/* =========================================================
 * Component
 * ======================================================= */

export function CreateRequestModal({
    visible,
    onClose,
    onSubmit,
}: Props) {
    const { theme, chipBg, divider } = useListTokens();
    const sheetWide = useSheetIsWide();
    const { productsList } = useProductsSync();
    const { allWholesalers } = useEntitiesSync();


    const [lines, setLines] = useState<DraftLine[]>([]);
    const [touched, setTouched] = useState<
        Record<number, LineTouched>
    >({});
    const [overallNote, setOverallNote] = useState('');
    const [isSubmitting, setIsSubmitting] = useState(false);

    const preFocusQtyRef = useRef<Record<number, string>>({});

    /* -------- Products adapter -------- */
    const products: PickableProduct[] = useMemo(() => {
        const seen = new Set<string>();
        return (productsList ?? [])
            .filter((p: ProductItem) => p.active !== false)
            .map((p: ProductItem) => ({
                id: productId(p),
                title: String(p.title || p.product_name || '—'),
                bar_code: p.bar_code || undefined,
                units_per_pack:
                    Number(p.units_per_pack) || 1,
                thumbnail_url: pickProductImage(p),
            }))
            .filter((p) => {
                if (!isUsableId(p.id) || !p.title)
                    return false;
                if (seen.has(p.id)) return false;
                seen.add(p.id);
                return true;
            });
    }, [productsList]);

    /* -------- Wholesalers adapter -------- */
    const wholesalers: PickableWholesaler[] = useMemo(() => {
        const seen = new Set<string>();
        return (allWholesalers ?? [])
            .filter((e: EntityItem) => {
                const t = String(
                    e.entity_type ?? ''
                ).toLowerCase();
                return (
                    t.includes('wholesal') ||
                    t.includes('distributor') ||
                    t.includes('manufactur')
                );
            })
            .map((e: EntityItem) => ({
                id: entityId(e),
                title: String(e.title || '—'),
            }))
            .filter((w) => {
                if (!isUsableId(w.id) || !w.title)
                    return false;
                if (seen.has(w.id)) return false;
                seen.add(w.id);
                return true;
            });
    }, [allWholesalers]);

    const wholesalerOptions: EntityPickerOption[] = useMemo(
        () =>
            wholesalers.map((w) => ({
                id: w.id,
                label: w.title,
            })),
        [wholesalers]
    );

    /* -------- Reset on open -------- */
    useEffect(() => {
        if (!visible) return;
        setLines([]);
        setTouched({});
        setOverallNote('');
        setIsSubmitting(false);
        preFocusQtyRef.current = {};
    }, [visible]);

    /* -------- Line mutation -------- */
    const addEmptyLine = useCallback(() => {
        setLines((prev) => [
            ...prev,
            {
                product_id: '',
                product_title: '',
                thumbnail_url: undefined,
                bar_code: undefined,
                requested_quantity: DEFAULT_QUANTITY,
                urgency: 'medium',
                note: '',
                target_wholesaler_ids: [],
                target_wholesaler_titles: [],
            },
        ]);
    }, []);

    const removeLine = useCallback((index: number) => {
        setLines((prev) =>
            prev.filter((_, i) => i !== index)
        );
        setTouched((prev) => {
            const next: Record<number, LineTouched> = {};
            Object.keys(prev).forEach((k) => {
                const i = Number(k);
                if (i < index) next[i] = prev[i];
                else if (i > index) next[i - 1] = prev[i];
            });
            return next;
        });
    }, []);

    const updateLine = useCallback(
        (index: number, patch: Partial<DraftLine>) => {
            setLines((prev) =>
                prev.map((l, i) =>
                    i === index ? { ...l, ...patch } : l
                )
            );
        },
        []
    );

    const markTouched = useCallback(
        (index: number, field: keyof LineTouched) => {
            setTouched((prev) => ({
                ...prev,
                [index]: {
                    ...(prev[index] ?? {}),
                    [field]: true,
                },
            }));
        },
        []
    );

    /* -------- Wholesaler selection -------- */
    const handleWholesalersChange = useCallback(
        (index: number, ids: string[]) => {
            const titles = ids
                .map(
                    (id) =>
                        wholesalers.find((w) => w.id === id)
                            ?.title
                )
                .filter((t): t is string => !!t);
            updateLine(index, {
                target_wholesaler_ids: ids,
                target_wholesaler_titles: titles,
            });
            markTouched(index, 'wholesalers');
        },
        [wholesalers, updateLine, markTouched]
    );

    /* -------- Quantity focus / blur -------- */
    const handleQtyFocus = useCallback(
        (index: number, currentValue: string) => {
            if (currentValue) {
                preFocusQtyRef.current[index] = currentValue;
            }
            updateLine(index, { requested_quantity: '' });
        },
        [updateLine]
    );

    const handleQtyBlur = useCallback(
        (index: number, currentValue: string) => {
            if (currentValue.trim() === '') {
                const restore =
                    preFocusQtyRef.current[index] ??
                    DEFAULT_QUANTITY;
                updateLine(index, {
                    requested_quantity: restore,
                });
            }
            delete preFocusQtyRef.current[index];
            markTouched(index, 'quantity');
        },
        [updateLine, markTouched]
    );

    /* -------- Derived: line validity -------- */
    const perLineErrors = useMemo(
        () => lines.map(lineErrors),
        [lines]
    );

    const allLineIndices = useMemo(
        () => lines.map((_, i) => i),
        [lines.length]
    );

    const requiredLineIndices = useMemo(() => {
        return allLineIndices.filter(
            (i) => !isEmptyLine(lines[i])
        );
    }, [allLineIndices, lines]);

    const invalidRequiredIndices = useMemo(
        () =>
            requiredLineIndices.filter((i) => {
                const e = perLineErrors[i];
                return !!(
                    e &&
                    (e.product || e.quantity || e.wholesalers)
                );
            }),
        [requiredLineIndices, perLineErrors]
    );

    const canSubmit =
        !isSubmitting &&
        requiredLineIndices.length > 0 &&
        invalidRequiredIndices.length === 0;

    /* -------- Footer hint -------- */
    const footerHint = useMemo<string | null>(() => {
        if (requiredLineIndices.length === 0) {
            return tx("Add at least one line with a product and a wholesaler.");
        }
        if (invalidRequiredIndices.length === 0) return null;

        let missingProduct = 0;
        let missingQty = 0;
        let missingWholesalers = 0;
        for (const i of invalidRequiredIndices) {
            const e = perLineErrors[i];
            if (e?.product) missingProduct += 1;
            if (e?.quantity) missingQty += 1;
            if (e?.wholesalers) missingWholesalers += 1;
        }

        const parts: string[] = [];
        if (missingWholesalers > 0) {
            parts.push(
                tx("{missingWholesalers} line{value} need a wholesaler", { missingWholesalers, value: missingWholesalers === 1 ? '' : 's' })
            );
        }
        if (missingProduct > 0) {
            parts.push(
                tx("{missingProduct} line{value} need a product", { missingProduct, value: missingProduct === 1 ? '' : 's' })
            );
        }
        if (missingQty > 0) {
            parts.push(
                tx("{missingQty} line{value} need a quantity", { missingQty, value: missingQty === 1 ? '' : 's' })
            );
        }
        return parts.join(' · ');
    }, [
        requiredLineIndices.length,
        invalidRequiredIndices,
        perLineErrors,
    ]);

    /* -------- Submit -------- */
    const handleSubmit = useCallback(async () => {
        if (isSubmitting || !canSubmit) return;

        const cleaned: SubmitLine[] = [];
        for (const i of requiredLineIndices) {
            const line = lines[i];
            const errs = perLineErrors[i];
            if (errs.product || errs.quantity || errs.wholesalers) {
                continue;
            }
            cleaned.push({
                product_id: line.product_id,
                product_title: line.product_title,
                requested_quantity: parseQty(
                    line.requested_quantity
                ),
                urgency: line.urgency,
                note: line.note,
                target_wholesaler_ids:
                    line.target_wholesaler_ids,
            });
        }

        if (cleaned.length === 0) return;

        const totalUnits = cleaned.reduce(
            (s, l) => s + l.requested_quantity,
            0
        );

        // ---- Confirmation gate -------------------------------
        // The quantities are user-entered, not derived from any
        // forecast. Make sure that's an explicit choice, not an
        // accidental one.
        const proceed = await confirmSubmitWithoutBasis(
            cleaned.length,
            totalUnits
        );
        if (!proceed) {
            if (__DEV__) {
                console.log(
                    '[CreateRequestModal] submit cancelled at confirmation'
                );
            }
            return;
        }

        setIsSubmitting(true);
        try {
            const result = await onSubmit({
                items: cleaned,
                note: overallNote || undefined,
            });

            if (result?.ok) {
                notify(
                    tx('Request sent'),
                    result.message ||
                    tx('{count} line{value} sent to wholesalers.', { count: cleaned.length, value: cleaned.length === 1 ? '' : 's' })
                );
                onClose();
            } else {
                notify(
                    tx('Request rejected'),
                    result?.message ||
                    tx('The server rejected the request.')
                );
            }
        } catch (e: any) {
            notify(
                tx('Could not send request'),
                e?.message ??
                tx('Unexpected error. Please try again.')
            );
        } finally {
            setIsSubmitting(false);
        }
    }, [
        isSubmitting,
        canSubmit,
        requiredLineIndices,
        lines,
        perLineErrors,
        overallNote,
        onSubmit,
        onClose,
    ]);

    const totalUnits = requiredLineIndices.reduce((s, i) => s + parseQty(lines[i].requested_quantity), 0);

    return (
        <AdminSheet
            visible={visible}
            onClose={isSubmitting ? () => { } : onClose}
            dismissible={!isSubmitting}
            title={tx('New product request')}
            subtitle={tx('Ask wholesalers for products you can\'t find')}
            icon="search-circle-outline"
            width={760}
            footer={
                <>
                    {sheetWide ? (
                        <Text style={{ flex: 1, color: footerHint ? C.quiet : theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }} numberOfLines={2}>
                            {footerHint ?? tx('{count} product{value} · {totalUnits} units', { count: requiredLineIndices.length, value: requiredLineIndices.length === 1 ? '' : 's', totalUnits: totalUnits.toLocaleString() })}
                        </Text>
                    ) : null}
                    <SheetButton label={tx('Cancel')} variant="secondary" onPress={onClose} disabled={isSubmitting} grow={!sheetWide} />
                    <SheetButton label={tx('Send request')} icon="paper-plane-outline" onPress={handleSubmit} disabled={!canSubmit} loading={isSubmitting} loadingLabel={tx('Sending…')} grow={!sheetWide} />
                </>
            }
        >
            {!sheetWide && footerHint && lines.length > 0 ? (
                <View style={{ borderRadius: 14, paddingHorizontal: 12, paddingVertical: 10, backgroundColor: C.a(C.quiet, 0.1) }}>
                    <Text style={{ color: C.quiet, fontFamily: theme.font.medium, fontSize: 13.5 }}>{footerHint}</Text>
                </View>
            ) : null}

            {lines.length === 0 ? (
                <Pressable
                    onPress={addEmptyLine}
                    disabled={isSubmitting}
                    accessibilityRole="button"
                    style={({ pressed }) => ({ alignItems: 'center', gap: 8, borderRadius: 18, paddingVertical: 28, paddingHorizontal: 16, borderWidth: 1.5, borderStyle: 'dashed', borderColor: divider, opacity: pressed ? 0.8 : 1, ...webPointer })}
                >
                    <View style={{ width: 48, height: 48, borderRadius: 16, alignItems: 'center', justifyContent: 'center', backgroundColor: `${theme.primary}14` }}>
                        <Ionicons name="add" size={24} color={theme.primary} />
                    </View>
                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15 }}>{tx('Add a product')}</Text>
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5, textAlign: 'center' }}>{tx('Pick the product, how many you need and which wholesalers to ask.')}</Text>
                </Pressable>
            ) : (
                lines.map((line, idx) => {
                    const errs = perLineErrors[idx];
                    const t = touched[idx] ?? {};
                    const productError = t.product && errs.product ? errs.product : undefined;
                    const qtyError = t.quantity && errs.quantity ? errs.quantity : undefined;
                    const wholesalerError = t.wholesalers && errs.wholesalers ? errs.wholesalers : undefined;
                    return (
                        <View key={idx} style={{ borderRadius: 18, padding: 14, gap: 12, backgroundColor: chipBg, zIndex: lines.length - idx }}>
                            <View style={{ flexDirection: 'row', gap: 12, alignItems: 'center', justifyContent: 'space-between' }}>
                                <Text style={{ flexShrink: 1, color: theme.textDark, fontFamily: theme.font.bold, fontSize: 12.5, letterSpacing: 0.6, textTransform: 'uppercase' }}>{tx('Product {value}', { value: idx + 1 })}</Text>
                                <Pressable
                                    onPress={() => removeLine(idx)}
                                    disabled={isSubmitting}
                                    hitSlop={8}
                                    accessibilityRole="button"
                                    accessibilityLabel={tx('Remove product {value}', { value: idx + 1 })}
                                    style={{ flexDirection: 'row', alignItems: 'center', gap: 4, opacity: isSubmitting ? 0.5 : 1, ...webPointer }}
                                >
                                    <Ionicons name="trash-outline" size={14} color={C.danger} />
                                    <Text style={{ color: C.danger, fontFamily: theme.font.bold, fontSize: 13 }}>{tx('Remove')}</Text>
                                </Pressable>
                            </View>

                            <View style={{ zIndex: 30 }}>
                                <ProductPickerAutocomplete
                                    label={tx('Product')}
                                    products={products as unknown as Product[]}
                                    titleKey="title"
                                    subtitleKey="bar_code"
                                    imageKey="thumbnail_url"
                                    value={
                                        line.product_id
                                            ? ({ id: line.product_id, title: line.product_title ?? '', bar_code: line.bar_code, thumbnail_url: line.thumbnail_url } as unknown as Product)
                                            : null
                                    }
                                    onSelect={(p: any) => {
                                        updateLine(idx, {
                                            product_id: String(p?.id ?? ''),
                                            product_title: String(p?.title ?? ''),
                                            bar_code: p?.bar_code ? String(p.bar_code) : undefined,
                                            thumbnail_url: p?.thumbnail_url ? String(p.thumbnail_url) : undefined,
                                        });
                                        markTouched(idx, 'product');
                                    }}
                                    onClear={() => {
                                        updateLine(idx, { product_id: '', product_title: '', bar_code: undefined, thumbnail_url: undefined });
                                        markTouched(idx, 'product');
                                    }}
                                    error={productError}
                                    placeholder={tx('Search products…')}
                                />
                            </View>

                            <FormRow>
                                <CustomTextField
                                    label={tx('Quantity')}
                                    required
                                    value={line.requested_quantity}
                                    onChangeText={(v) => updateLine(idx, { requested_quantity: v.replace(/[^0-9]/g, '') })}
                                    onFocus={() => handleQtyFocus(idx, line.requested_quantity)}
                                    onBlur={() => handleQtyBlur(idx, line.requested_quantity)}
                                    editable={!isSubmitting}
                                    keyboardType="number-pad"
                                    inputMode="numeric"
                                    placeholder={tr(DEFAULT_QUANTITY)}
                                    error={qtyError}
                                />
                                <ChoiceChips
                                    label={tx('Urgency')}
                                    options={URGENCY_CHOICES}
                                    value={line.urgency ?? 'medium'}
                                    onChange={(v) => updateLine(idx, { urgency: v })}
                                    disabled={isSubmitting}
                                />
                            </FormRow>

                            <View style={{ zIndex: 20 }}>
                                <EntitiesMultiselectPicker
                                    label={tx('Wholesalers')}
                                    options={wholesalerOptions}
                                    value={line.target_wholesaler_ids}
                                    onChange={(ids) => handleWholesalersChange(idx, ids)}
                                    disabled={isSubmitting}
                                    required
                                    error={wholesalerError}
                                    placeholder={tx('Select at least one wholesaler…')}
                                    searchPlaceholder={tx('Search wholesalers…')}
                                    emptyText={tx('No wholesalers available')}
                                />
                            </View>
                        </View>
                    );
                })
            )}

            {lines.length > 0 ? <SheetButton label={tx('Add another product')} variant="secondary" icon="add" onPress={addEmptyLine} disabled={isSubmitting} /> : null}

            <FormSection title={tx('Note')}>
                <CustomTextField
                    label={tx('Note to wholesalers')}
                    value={overallNote}
                    onChangeText={setOverallNote}
                    placeholder={tx('Anything you want wholesalers to know')}
                    multiline
                    numberOfLines={3}
                    editable={!isSubmitting}
                />
            </FormSection>
        </AdminSheet>
    );
}

const URGENCY_CHOICES: ChoiceOption<'low' | 'medium' | 'high'>[] = [
    { value: 'low', label: 'Low' },
    { value: 'medium', label: 'Medium', get color() { return C.quiet; } },
    { value: 'high', label: 'High', icon: 'flame-outline', get color() { return C.danger; } },
];

