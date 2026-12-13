// components/retailers/retailerPrescriptions/AddPrescriptionItemForm.tsx
//
// Digitizing form for one prescription item, shared by admins and pharmacy staff.
//   - Preparation and/or product (at least one).
//   - Prescribed quantity (only with a product) + "allow partial purchase" switch.
//   - Dose, duration, frequency, route, unit, instructions (optional).
//   - Pharmacy mode only: pick one of your stock batches to quote it in the same
//     step (admins have no inventory, so they never quote).
// Adding a medicine that is already on the prescription offers to update it.
// Edit mode (editItem): correct any item — an AI draft or one typed earlier. A medicine may be
// just a preparation or a product; swapping or clearing either is sent as clear_product /
// clear_preparation, and saving verifies the item under the pharmacist's name.

import { pharmacyRxClient, type PrescriptionsClient } from '@/api/retailerPrescriptionsApi';
import ApiErrorModal, { FlatFieldError } from '@/components/common/ApiErrorModal';
import CustomTextField from '@/components/common/CustomTextField';
import { ProductPickerAutocomplete } from '@/components/common/ProductPickerAutocomplete';
import { SelectDropdown } from '@/components/common/SelectDropdown';
import { useAuth } from '@/context/AuthContext';
import { useFrequenciesSync } from '@/context/FrequenciesSyncContext';
import { usePreparationsSync } from '@/context/PreparationsSyncContext';
import { useProductsSync } from '@/context/ProductsSyncContext';
import { useRoutesSync } from '@/context/RoutesSyncContext';
import { Formik, FormikHelpers } from 'formik';
import React, { useMemo, useState } from 'react';
import { StockAdviceCard, useLiveAdvice } from './StockAdvice';
import { ActivityIndicator, Alert, Platform, Pressable, ScrollView, Switch, Text, View } from 'react-native';
import * as Yup from 'yup';

import type { PrescriptionNormalized } from './RetailerPrescriptionsList';
import { StockBatchSelect, type StockBatch } from './StockBatchSelect';
import { t } from '@/utils/i18n';

const UNIT_OF_ISSUE_OPTIONS = ['Piece', 'Pack', 'Box', 'Carton', 'Bottle', 'Tube', 'Sachet', 'Ampoule', 'Vial', 'Roll', 'Dozen', 'Gram', 'Kilogram', 'Litre', 'Millilitre'].map(
    (v) => ({ value: v, label: v })
);

interface FormValues {
    preparation: string;
    product: any | null;
    dose: string;
    days: string;
    frequency: string;
    route: string;
    required_unit_quantity: string;
    instruction: string;
    unit_of_issue: string;
    allow_partial_purchase: boolean;
    retailer_receipt: string;
    quote_quantity: string;
}

const INITIAL_VALUES: FormValues = {
    preparation: '',
    product: null,
    dose: '',
    days: '',
    frequency: '',
    route: '',
    required_unit_quantity: '',
    instruction: '',
    unit_of_issue: 'Piece',
    allow_partial_purchase: false,
    retailer_receipt: '',
    quote_quantity: '',
};

const PICK_ONE_MESSAGE = 'Pick a preparation, a product, or both.';

const VALIDATION_SCHEMA = Yup.object().shape({
    product: Yup.mixed().nullable().test('product-or-preparation', PICK_ONE_MESSAGE, function (value) {
        return !!value || !!this.parent.preparation;
    }),
    required_unit_quantity: Yup.string()
        .matches(/^\d*$/, 'Quantity must be a whole number.')
        .test('needs-product', 'Select a product to set a quantity.', function (value) {
            return !value || !!this.parent.product;
        })
        .test('needs-qty-for-batch', 'Enter the prescribed quantity to quote from a batch.', function (value) {
            return !this.parent.retailer_receipt || (!!value && parseInt(value, 10) > 0);
        }),
    quote_quantity: Yup.string()
        .matches(/^\d*$/, 'Quantity must be a whole number.')
        .test('within-prescribed', 'Quote between 1 and the prescribed quantity.', function (value) {
            if (!value || !this.parent.retailer_receipt) return true;
            const q = parseInt(value, 10);
            const max = parseInt(this.parent.required_unit_quantity || '0', 10);
            return q > 0 && (!max || q <= max);
        }),
});

interface Props {
    prescription: PrescriptionNormalized;
    /** Items already on the prescription — used to offer "update" instead of a duplicate. */
    existingItems?: any[];
    /** Where to post (pharmacy remote API or the admin API). */
    client?: PrescriptionsClient;
    onSuccess: () => void;
    onCancel?: () => void;
    /** Edit this item instead of adding a new one. */
    editItem?: any | null;
}

const idOf = (v: any): string => (v && typeof v === 'object' ? String(v.remote_id ?? v.id ?? '') : v ? String(v) : '');

/** The existing line for the same product (or, with no product, the same preparation). */
function findExistingItem(items: any[], productId?: string, preparationId?: string): any | null {
    if (productId) return items.find((it) => idOf(it.product) === productId) ?? null;
    if (preparationId) return items.find((it) => !idOf(it.product) && idOf(it.preparation) === preparationId) ?? null;
    return null;
}

/** Cross-platform yes/no prompt (Alert has no web implementation). */
function confirmAsync(title: string, message: string, confirmLabel: string): Promise<boolean> {
    if (Platform.OS === 'web') return Promise.resolve(window.confirm(`${title}\n\n${message}`));
    return new Promise((resolve) => {
        Alert.alert(title, message, [
            { text: t('Cancel'), style: 'cancel', onPress: () => resolve(false) },
            { text: confirmLabel, onPress: () => resolve(true) },
        ], { cancelable: true, onDismiss: () => resolve(false) });
    });
}

function notify(title: string, message: string) {
    if (Platform.OS === 'web') window.alert(message);
    else Alert.alert(title, message);
}

/** Form values for an existing item. A quantity only goes with a product. */
function valuesFromItem(item: any, productsList: any[]): FormValues {
    const productId = idOf(item.product);
    const product = productId
        ? productsList.find((p: any) => String(p.remote_id ?? p.id) === productId) ?? {
              id: productId,
              remote_id: productId,
              title: item.product_title || t('Product'),
              preparation: idOf(item.preparation) || null,
          }
        : null;
    const qty = Number(item.required_unit_quantity) || 0;
    return {
        ...INITIAL_VALUES,
        preparation: idOf(item.preparation),
        product,
        dose: item.dose ? String(item.dose) : '',
        days: item.days ? String(item.days) : '',
        frequency: idOf(item.frequency),
        route: idOf(item.route),
        required_unit_quantity: product && qty > 0 ? String(qty) : '',
        instruction: item.instruction ? String(item.instruction) : '',
        unit_of_issue: item.unit_of_issue || 'Piece',
        allow_partial_purchase: String(item.allow_partial_purchase) === 'true' || item.allow_partial_purchase === true,
    };
}

export function AddPrescriptionItemForm({ prescription, existingItems = [], client = pharmacyRxClient, onSuccess, onCancel, editItem = null }: Props) {
    const { theme } = useAuth();
    const isAdmin = client.scope === 'admin';

    const rawId = prescription?.id || (prescription as any)?.remote_id || (prescription as any)?.key || (prescription as any)?._id;
    const prescriptionId = rawId ? String(rawId) : null;

    const { productsList, isProductsSyncing } = useProductsSync();
    const { preparationsList, isPreparationsSyncing } = usePreparationsSync();
    const { routesList, isRoutesSyncing } = useRoutesSync();
    const { frequenciesList, isFrequenciesSyncing } = useFrequenciesSync();

    const [isErrorModalVisible, setIsErrorModalVisible] = useState(false);
    const [apiErrorMessage, setApiErrorMessage] = useState<string | null>(null);
    const [apiErrors, setApiErrors] = useState<FlatFieldError[]>([]);
    const [batches, setBatches] = useState<StockBatch[]>([]);

    const initialValues = useMemo(
        () => (editItem ? valuesFromItem(editItem, productsList) : INITIAL_VALUES),
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [editItem?.id, editItem?.updated, productsList.length > 0]
    );

    const preparationOptions = useMemo(() => preparationsList.map((p) => ({ value: p.remote_id, label: p.long_title || p.title })), [preparationsList]);
    const routeOptions = useMemo(() => routesList.map((r) => ({ value: r.remote_id, label: r.title })), [routesList]);
    const frequencyOptions = useMemo(() => frequenciesList.map((f) => ({ value: f.remote_id, label: f.title })), [frequenciesList]);

    const showError = (message: string, errors: string[] = []) => {
        setApiErrorMessage(message);
        setApiErrors(
            errors.map((err) => {
                const parts = String(err).split(':');
                return parts.length > 1 ? { field: parts[0].trim(), message: parts.slice(1).join(':').trim() } : { field: '', message: String(err) };
            })
        );
        setIsErrorModalVisible(true);
    };

    const buildFields = (values: FormValues, productId?: string) => {
        const qty = productId && values.required_unit_quantity ? parseInt(values.required_unit_quantity, 10) : undefined;
        const receipt = !isAdmin && productId && values.retailer_receipt ? values.retailer_receipt : undefined;
        const quoteQty = receipt ? (values.allow_partial_purchase && values.quote_quantity ? parseInt(values.quote_quantity, 10) : qty) : undefined;
        return {
            product_id: productId,
            preparation_id: values.preparation || undefined,
            route_id: values.route || undefined,
            frequency_id: values.frequency || undefined,
            dose: values.dose.trim() || undefined,
            days: values.days ? parseInt(values.days, 10) : undefined,
            required_unit_quantity: qty,
            instruction: values.instruction.trim() || undefined,
            unit_of_issue: productId ? values.unit_of_issue : undefined,
            allow_partial_purchase: values.allow_partial_purchase ? 'true' : 'false',
            retailer_receipt: receipt,
            quote_quantity: quoteQty,
        };
    };

    const handleSubmit = async (values: FormValues, { setSubmitting, resetForm }: FormikHelpers<FormValues>) => {
        if (!prescriptionId) {
            showError(t('Prescription ID is missing from the selected prescription.'));
            setSubmitting(false);
            return;
        }
        const productId = values.product ? String(values.product.remote_id || values.product.id) : undefined;
        if (!productId && !values.preparation) {
            showError(PICK_ONE_MESSAGE);
            setSubmitting(false);
            return;
        }
        const fields = buildFields(values, productId);
        if (fields.retailer_receipt) {
            const batch = batches.find((b) => b.id === fields.retailer_receipt);
            if (batch && fields.quote_quantity && fields.quote_quantity > batch.current_unit_quantity) {
                showError(t('Only {current_unit_quantity} in stock for this batch.', { current_unit_quantity: batch.current_unit_quantity }));
                setSubmitting(false);
                return;
            }
        }

        try {
            if (editItem) {
                const hadProduct = !!idOf(editItem.product);
                const hadPreparation = !!idOf(editItem.preparation);
                const res = await client.post({
                    action: 'UpdateRetailPrescriptionItem',
                    prescription_item_id: String(editItem.id),
                    ...fields,
                    ...(hadProduct && !productId ? { clear_product: 'true' } : {}),
                    ...(hadPreparation && !values.preparation && productId ? { clear_preparation: 'true' } : {}),
                });
                if (!res.ok) throw new Error(t('Network request failed'));
                if (res.data?.response_code === 0) {
                    notify(t('Saved'), fields.retailer_receipt ? t('Saved, verified and added to your quotation.') : t('Saved and verified.'));
                    resetForm();
                    onSuccess();
                } else {
                    showError(res.data?.response_message || t('Failed to save the item.'), Array.isArray(res.data?.errors) ? res.data.errors : []);
                }
                return;
            }
            const existing = findExistingItem(existingItems, productId, values.preparation || undefined);
            let res;
            if (existing) {
                const name = existing.product_title || existing.preparation_title || t("This medicine");
                const ok = await confirmAsync(t("Already on this prescription"), t("{name} is already added. Update it with the new details?", { name }), 'Update');
                if (!ok) return;
                res = await client.post({ action: 'UpdateRetailPrescriptionItem', prescription_item_id: String(existing.id), ...fields });
            } else {
                res = await client.post({ action: 'CreateRetailPrescriptionItem', prescription_id: prescriptionId, ...fields });
            }
            if (!res.ok) throw new Error(t('Network request failed'));
            if (res.data?.response_code === 0) {
                const verb = existing ? 'Updated' : 'Added';
                notify(verb, fields.retailer_receipt ? t('{verb} and added to your quotation.', { verb }) : res.data?.response_message || `${verb}.`);
                resetForm();
                onSuccess();
            } else {
                showError(res.data?.response_message || t('Failed to save the item.'), Array.isArray(res.data?.errors) ? res.data.errors : []);
            }
        } catch (e: any) {
            showError(e?.message || t('An unexpected error occurred.'));
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <>
            <Formik
                key={editItem ? `edit-${editItem.id}` : 'add'}
                initialValues={initialValues}
                enableReinitialize
                validationSchema={VALIDATION_SCHEMA}
                onSubmit={handleSubmit}
                validateOnMount
            >
                {(formik) => {
                    const isSubmitDisabled = formik.isSubmitting || isProductsSyncing || !prescriptionId;
                    const hasProduct = !!formik.values.product;
                    const partial = formik.values.allow_partial_purchase;
                    const filteredProducts = formik.values.preparation ? productsList.filter((p) => String(p.preparation) === formik.values.preparation) : productsList;

                    return (
                        <View className="flex-1">
                            <ScrollView className="p-3" keyboardShouldPersistTaps="handled">
                                {/* Patient */}
                                <View className="p-3 rounded-xl border mb-4" style={{ backgroundColor: theme.surfaceAlt, borderColor: theme.border }}>
                                    <Text className="uppercase tracking-widest font-bold text-[11px] mb-1" style={{ color: theme.textDark, fontFamily: theme.font.bold }}>
                                        {t('Patient')}
                                    </Text>
                                    <Text className="font-bold text-[15px]" style={{ color: theme.text, fontFamily: theme.font.bold }}>
                                        {prescription.patient_name || t('Unknown patient')}
                                    </Text>
                                    <Text className="text-[11px] mt-1" style={{ color: theme.textDark, fontFamily: theme.font.medium }}>{t('{value} · DOB: {value2}{value3}', { value: prescription.patient_gender || 'N/A', value2: prescription.patient_date_of_birth || 'N/A', value3: prescription.nature ? ` · ${prescription.nature}` : '' })}
                                    </Text>
                                </View>

                                {editItem ? (
                                    <View className="p-3 rounded-xl border mb-3" style={{ borderColor: theme.primary, backgroundColor: theme.surfaceAlt }}>
                                        <Text className="uppercase tracking-widest font-bold text-[11px]" style={{ color: theme.primary, fontFamily: theme.font.bold }}>
                                            {t('Editing')} {editItem.source === 'AI' ? t('AI draft') : t('medicine')}
                                        </Text>
                                        <Text className="font-bold text-[14px] mt-0.5" style={{ color: theme.text, fontFamily: theme.font.bold }}>
                                            {editItem.product_title || editItem.preparation_title || t('Not matched yet')}
                                        </Text>
                                        {editItem.ai_written ? (
                                            <Text className="text-[12px] mt-1" style={{ color: theme.textDark, fontFamily: theme.font.medium }}>
                                                {t('Written on the prescription: “{ai_written}”', { ai_written: editItem.ai_written })}
                                            </Text>
                                        ) : null}
                                        {editItem.ai_note ? (
                                            <Text className="text-[11.5px] mt-1" style={{ color: theme.textDark, fontFamily: theme.font.medium }}>
                                                {t('AI: {ai_note}', { ai_note: editItem.ai_note })}
                                            </Text>
                                        ) : null}
                                        <Text className="text-[11px] mt-1" style={{ color: theme.textDark, fontFamily: theme.font.medium }}>
                                            {t('Choose a preparation, a product, or both. Saving verifies it under your name.')}
                                        </Text>
                                    </View>
                                ) : null}

                                <View className="mb-3" style={{ zIndex: 40 }}>
                                    <SelectDropdown
                                        name="preparation"
                                        label={t('Preparation form')}
                                        options={preparationOptions}
                                        placeholder={isPreparationsSyncing ? t('Loading preparations…') : t('Filter by preparation…')}
                                        disabled={formik.isSubmitting || isPreparationsSyncing}
                                    />
                                    {formik.values.preparation ? (
                                        <Pressable
                                            onPress={() => formik.setFieldValue('preparation', '')}
                                            disabled={formik.isSubmitting}
                                            hitSlop={8}
                                            className="self-end mt-1"
                                            accessibilityLabel={t('Clear preparation')}
                                        >
                                            <Text className="text-[11px] font-bold" style={{ color: theme.primary, fontFamily: theme.font.bold }}>
                                                {t('Clear preparation')}
                                            </Text>
                                        </Pressable>
                                    ) : null}
                                </View>

                                <Text className="text-[11px] mb-3 -mt-1" style={{ color: theme.textDark, fontFamily: theme.font.medium }}>
                                    {isAdmin
                                        ? t('Pick a preparation, a product, or both. The pharmacy quotes it from its own stock.')
                                        : t('Pick a preparation, a product, or both. With a product you can quote it from one of your stock batches.')}
                                </Text>

                                <View className="mb-3" style={{ zIndex: 30 }}>
                                    <ProductPickerAutocomplete
                                        products={filteredProducts}
                                        value={formik.values.product}
                                        onSelect={(product) => {
                                            formik.setFieldValue('product', product);
                                            formik.setFieldTouched('product', true);
                                            if (!formik.values.preparation && product.preparation) formik.setFieldValue('preparation', String(product.preparation));
                                        }}
                                        onClear={() => {
                                            formik.setFieldValue('product', null);
                                            formik.setFieldTouched('product', true);
                                            formik.setFieldValue('required_unit_quantity', '');
                                            formik.setFieldValue('retailer_receipt', '');
                                            formik.setFieldValue('quote_quantity', '');
                                        }}
                                        label={t('Product / medication')}
                                        error={formik.submitCount > 0 || formik.touched.product ? (formik.errors.product as string | undefined) : undefined}
                                        placeholder={isProductsSyncing ? t('Loading catalog…') : t('Search products…')}
                                        disabled={formik.isSubmitting || isProductsSyncing}
                                    />
                                </View>

                                {/* Pharmacy: stock + cost as you pick; alternatives and wholesalers when short */}
                                {!isAdmin ? (
                                    <LiveStock
                                        product={formik.values.product ? String(formik.values.product?.remote_id || formik.values.product?.id || '') : null}
                                        preparation={formik.values.preparation || null}
                                        quantity={parseInt(formik.values.required_unit_quantity || '0', 10) || 0}
                                        onPick={(productId) => {
                                            const hit = productsList.find((p: any) => String(p.remote_id || p.id) === productId);
                                            if (hit) {
                                                formik.setFieldValue('product', hit);
                                                if (hit.preparation) formik.setFieldValue('preparation', String(hit.preparation));
                                                formik.setFieldValue('retailer_receipt', '');
                                            }
                                        }}
                                    />
                                ) : null}

                                {/* Quantity + partial purchase */}
                                <View className="flex-row gap-3 mb-3">
                                    <View className="flex-1">
                                        <CustomTextField
                                            name="required_unit_quantity"
                                            label={hasProduct ? t('Prescribed quantity') : t('Quantity (needs a product)')}
                                            placeholder={hasProduct ? 'e.g. 14' : t('Select product first')}
                                            keyboardType="number-pad"
                                            editable={!formik.isSubmitting && hasProduct}
                                            style={{ minHeight: 40, paddingVertical: 10, opacity: hasProduct ? 1 : 0.5 }}
                                        />
                                    </View>
                                    <View className="flex-1">
                                        <SelectDropdown name="unit_of_issue" label={t('Unit')} options={UNIT_OF_ISSUE_OPTIONS} disabled={formik.isSubmitting || !hasProduct} />
                                    </View>
                                </View>

                                <View className="flex-row items-center rounded-xl border px-3 py-2.5 mb-3" style={{ borderColor: theme.border, backgroundColor: theme.surfaceAlt }}>
                                    <View className="flex-1 pr-3">
                                        <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 13 }}>{t('Allow partial purchase')}</Text>
                                        <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 11.5, marginTop: 1 }}>
                                            {partial
                                                ? t('The customer may buy part now and the rest later.')
                                                : t('The full prescribed quantity must be bought at once.')}
                                        </Text>
                                    </View>
                                    <Switch
                                        value={partial}
                                        onValueChange={(v) => {
                                            formik.setFieldValue('allow_partial_purchase', v);
                                            if (!v) formik.setFieldValue('quote_quantity', '');
                                        }}
                                        disabled={formik.isSubmitting}
                                        accessibilityLabel={t('Allow partial purchase')}
                                    />
                                </View>

                                {/* Pharmacy only: quote from a stock batch */}
                                {!isAdmin && hasProduct ? (
                                    <View className="mb-3" style={{ zIndex: 25 }}>
                                        <StockBatchSelect
                                            productId={String(formik.values.product?.remote_id || formik.values.product?.id || '') || null}
                                            disabled={formik.isSubmitting}
                                            onBatchesChange={setBatches}
                                        />
                                    </View>
                                ) : null}
                                {!isAdmin && hasProduct && formik.values.retailer_receipt && partial ? (
                                    <View className="mb-3">
                                        <CustomTextField
                                            name="quote_quantity"
                                            label={t('Quantity you can supply')}
                                            placeholder={formik.values.required_unit_quantity || '1'}
                                            keyboardType="number-pad"
                                            editable={!formik.isSubmitting}
                                            hint={t('Leave empty to quote the full prescribed quantity.')}
                                            style={{ minHeight: 40, paddingVertical: 10 }}
                                        />
                                    </View>
                                ) : null}

                                {/* Dosing (optional) */}
                                <View className="flex-row gap-3 mb-3">
                                    <View className="flex-1">
                                        <CustomTextField name="dose" label={t('Dose')} placeholder="500mg" editable={!formik.isSubmitting} style={{ minHeight: 40, paddingVertical: 10 }} />
                                    </View>
                                    <View className="flex-1">
                                        <CustomTextField name="days" label={t('Duration (days)')} placeholder="7" keyboardType="number-pad" editable={!formik.isSubmitting} style={{ minHeight: 40, paddingVertical: 10 }} />
                                    </View>
                                </View>
                                <View className="flex-row gap-3 mb-3">
                                    <View className="flex-1" style={{ zIndex: 10 }}>
                                        <SelectDropdown
                                            name="frequency"
                                            label={t('Frequency')}
                                            options={frequencyOptions}
                                            placeholder={isFrequenciesSyncing ? t('Loading…') : t('Select…')}
                                            disabled={formik.isSubmitting || isFrequenciesSyncing}
                                        />
                                    </View>
                                    <View className="flex-1" style={{ zIndex: 5 }}>
                                        <SelectDropdown
                                            name="route"
                                            label={t('Route')}
                                            options={routeOptions}
                                            placeholder={isRoutesSyncing ? t('Loading…') : t('Select…')}
                                            disabled={formik.isSubmitting || isRoutesSyncing}
                                        />
                                    </View>
                                </View>
                                <View className="mb-2">
                                    <CustomTextField name="instruction" label={t('Instructions (optional)')} placeholder={t('Take after meals')} editable={!formik.isSubmitting} style={{ minHeight: 50, paddingVertical: 10 }} />
                                </View>
                            </ScrollView>

                            {/* Footer */}
                            <View className="flex-row justify-end gap-2 p-3 border-t" style={{ borderTopColor: theme.border }}>
                                {onCancel ? (
                                    <Pressable onPress={onCancel} disabled={formik.isSubmitting} className="px-4 py-2 rounded-xl border" style={{ borderColor: theme.border }}>
                                        <Text className="uppercase tracking-wide font-bold text-[11px]" style={{ color: theme.textDark, fontFamily: theme.font.bold }}>
                                            {t('Cancel')}
                                        </Text>
                                    </Pressable>
                                ) : null}
                                <Pressable
                                    onPress={() => formik.handleSubmit()}
                                    disabled={isSubmitDisabled}
                                    className="px-5 py-2 rounded-xl flex-row items-center justify-center gap-2"
                                    style={{ backgroundColor: theme.primary, opacity: isSubmitDisabled ? 0.7 : 1, minWidth: 120 }}
                                >
                                    {formik.isSubmitting ? <ActivityIndicator size="small" color="#ffffff" /> : null}
                                    <Text className="uppercase tracking-wide font-bold text-[11px]" style={{ color: '#ffffff', fontFamily: theme.font.bold }}>
                                        {formik.isSubmitting ? t('Saving…') : editItem ? t('Save & verify') : t('Add item')}
                                    </Text>
                                </Pressable>
                            </View>
                        </View>
                    );
                }}
            </Formik>

            <ApiErrorModal visible={isErrorModalVisible} message={apiErrorMessage} errors={apiErrors} onClose={() => setIsErrorModalVisible(false)} />
        </>
    );
}

/** Live stock for the medicine being added (StockAdvice.tsx). */
function LiveStock({ product, preparation, quantity, onPick }: { product: string | null; preparation: string | null; quantity: number; onPick: (productId: string) => void }) {
    const { advice, loading } = useLiveAdvice(product, preparation, quantity);
    if (!product && !preparation) return null;
    return (
        <View className="mb-3">
            <StockAdviceCard advice={advice} loading={loading} onPickAlternative={(a) => a.product && onPick(a.product)} defaultOpen />
        </View>
    );
}
