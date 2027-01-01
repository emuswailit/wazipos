// end/components/retailers/retailerInventory/RetailerInventoryAddModal.tsx

import { C } from '@/utils/looks';
import ReceiveAsPicker, { receiveInStock } from '@/components/common/units/ReceiveAsPicker';
import retailersApi from '@/api/retailersApi';
import { DateField } from '@/components/common/DateField';
import { EntityAutocomplete } from '@/components/common/EntityAutocomplete';
import { ProductPickerAutocomplete } from '@/components/common/ProductPickerAutocomplete';
import {
    SelectDropdown,
    type SelectOption,
} from '@/components/common/SelectDropdown';
import { useAuth } from '@/context/AuthContext';
import { useEntitiesSync } from '@/context/EntitiesSyncContext';
import { useInventorySync } from '@/context/InventorySyncContext';
import { useProductsSync } from '@/context/ProductsSyncContext';
import { partLabel, sellsInParts } from '@/utils/parts';
import { useApi } from '@/hooks/useApi';
import { Camera } from 'expo-camera';
import { FormikProvider, useFormik } from 'formik';
import React, {
    useCallback,
    useEffect,
    useMemo,
    useRef,
    useState,
} from 'react';
import {
    Alert, // 🟢 Restored native Alert
    Platform,
    ScrollView,
    Text,
    TextInput,
    TouchableOpacity,
    Vibration,
    View,
    type TextInputProps,
} from 'react-native';
import * as Yup from 'yup';

import { AdminSheet, SheetButton, SheetScrollView, useSheetIsWide } from '@/components/common/listScreen';
import ScannerViewfinder from './ScannerViewfinder';
import { t } from '@/utils/i18n';

/* =========================================================
 * Sanitizers and platform keyboard mapping
 * ======================================================= */

type InputMode = 'text' | 'int' | 'decimal';

function sanitize(raw: string, mode: InputMode): string {
    if (mode === 'int') {
        return raw.replace(/[^0-9]/g, '');
    }
    if (mode === 'decimal') {
        let cleaned = raw.replace(/[^0-9.]/g, '');
        const firstDot = cleaned.indexOf('.');
        if (firstDot !== -1) {
            cleaned =
                cleaned.slice(0, firstDot + 1) +
                cleaned
                    .slice(firstDot + 1)
                    .replace(/\./g, '');
        }
        return cleaned;
    }
    return raw;
}

function keyboardProps(
    mode: InputMode
): Partial<TextInputProps> {
    if (Platform.OS === 'web') {
        if (mode === 'int') return { inputMode: 'numeric' };
        if (mode === 'decimal') return { inputMode: 'decimal' };
        return {};
    }
    if (mode === 'int') return { keyboardType: 'number-pad' };
    if (mode === 'decimal')
        return { keyboardType: 'decimal-pad' };
    return {};
}

/* =========================================================
 * UniversalInput — local mirror, no clear-on-focus
 * ======================================================= */

interface UniversalInputProps {
    name: string;
    formik: any;
    label: string;
    theme: any;
    isDarkMode: boolean;
    required?: boolean;
    placeholder?: string;
    mode?: InputMode;
    editable?: boolean;
    autoCapitalize?: TextInputProps['autoCapitalize'];
    rightAdornment?: React.ReactNode;
}

function UniversalInput({
    name,
    formik,
    label,
    theme,
    isDarkMode,
    required,
    placeholder,
    mode = 'text',
    editable = true,
    autoCapitalize = 'sentences',
    rightAdornment,
}: UniversalInputProps) {
    const formikValue = formik.values?.[name];
    const externalValue =
        formikValue === undefined || formikValue === null
            ? ''
            : String(formikValue);

    const [localValue, setLocalValue] = useState<string>(
        externalValue
    );
    const focusedRef = useRef(false);

    useEffect(() => {
        if (!focusedRef.current) {
            setLocalValue(externalValue);
        }
    }, [externalValue]);

    const touched = formik.touched?.[name];
    const submitted = formik.submitCount > 0;
    const errMsg =
        (touched || submitted) && formik.errors?.[name]
            ? String(formik.errors[name])
            : null;

    const handleChangeText = (raw: string) => {
        const next = sanitize(raw, mode);
        setLocalValue(next);
        formik.setFieldValue(name, next);
    };

    const handleFocus = () => {
        focusedRef.current = true;
    };

    const handleBlur = () => {
        focusedRef.current = false;
        formik.setFieldTouched(name, true, false);
        const current = formik.values?.[name];
        setLocalValue(
            current === undefined || current === null
                ? ''
                : String(current)
        );
    };

    const borderColor = errMsg
        ? C.danger
        : isDarkMode
            ? C.nightLine
            : C.line;

    return (
        <View className="w-full">
            {label ? (
                <View className="flex-row items-center mb-1">
                    <Text
                        className="uppercase tracking-wide"
                        style={{
                            color: theme.textDark,
                            fontFamily: theme.font.bold,
                            fontSize: 12,
                        }}
                    >
                        {label}
                    </Text>
                    {required ? (
                        <Text
                            style={{
                                color: C.danger,
                                fontFamily: theme.font.bold,
                                fontSize: 12,
                                marginLeft: 4,
                            }}
                        >
                            *
                        </Text>
                    ) : null}
                </View>
            ) : null}

            <View
                className="flex-row items-center rounded-xl border"
                style={{
                    borderColor,
                    backgroundColor: isDarkMode
                        ? C.nightPanel
                        : C.mist,
                    opacity: editable ? 1 : 0.55,
                }}
            >
                <TextInput
                    value={localValue}
                    onChangeText={handleChangeText}
                    onFocus={handleFocus}
                    onBlur={handleBlur}
                    placeholder={placeholder}
                    placeholderTextColor={C.subtle}
                    autoCorrect={false}
                    autoCapitalize={autoCapitalize}
                    editable={editable}
                    className={`flex-1 py-2.5 pl-3 ${rightAdornment ? 'pr-2' : 'pr-3'
                        }`}
                    style={{
                        color: theme.text,
                        fontFamily: theme.font.medium,
                        fontSize: theme.fontSize.sm,
                        minHeight: 42,
                        ...(Platform.OS === 'web'
                            ? ({ outlineStyle: 'none' } as any)
                            : null),
                    }}
                    {...keyboardProps(mode)}
                />

                {rightAdornment ? (
                    <View className="pr-1.5">
                        {rightAdornment}
                    </View>
                ) : null}
            </View>

            {errMsg ? (
                <Text
                    className="mt-1"
                    style={{
                        color: C.danger,
                        fontFamily: theme.font.medium,
                        fontSize: 12.5,
                    }}
                >
                    {errMsg}
                </Text>
            ) : null}
        </View>
    );
}

/* =========================================================
 * Locked
 * ======================================================= */

function Locked({
    isEdit,
    allow,
    children,
}: {
    isEdit: boolean;
    allow?: boolean;
    children: React.ReactNode;
}) {
    if (!isEdit || allow) return <>{children}</>;
    return (
        <View pointerEvents="none" style={{ opacity: 0.6 }}>
            {children}
        </View>
    );
}

/* =========================================================
 * Roles, alert, theme
 * ======================================================= */

const PRICING_ROLES = new Set<string>([
    'GeneralRetailerSuperAdmin',
    'PharmaceuticalRetailerSuperAdmin',
]);

function hasPricingRole(user: any): boolean {
    const roles = user?.roles;
    if (!Array.isArray(roles)) return false;
    return roles.some(
        (r: any) =>
            r &&
            (PRICING_ROLES.has(String(r.value ?? '')) ||
                PRICING_ROLES.has(String(r.title ?? '')))
    );
}

// 🟢 Restored simple notify function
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

const FALLBACK_THEME = {
    get primary() { return C.strong; },
    get text() { return C.ink; },
    get textDark() { return C.quiet; },
    panel: '#ffffff',
    get border() { return C.line; },
    font: {
        light: 'Rubik-Light',
        regular: 'Rubik-Regular',
        medium: 'Rubik-Medium',
        semibold: 'Rubik-SemiBold',
        bold: 'Rubik-Bold',
        italic: 'Rubik-Italic',
        mono: 'JetBrainsMono',
    },
    fontSize: {
        xs: 11,
        sm: 13,
        base: 15,
        lg: 17,
        xl: 21,
        xxl: 26,
    },
};

/* =========================================================
 * Validation, initial values, options
 * ======================================================= */

function buildValidationSchema(isEdit: boolean) {
    const dateField = Yup.date()
        .transform((value, originalValue) =>
            String(originalValue ?? '').trim() === ''
                ? null
                : value
        )
        .typeError('Invalid date')
        .nullable()
        .notRequired();

    if (isEdit) {
        return Yup.object().shape({
            manufacture_date: dateField,
            expiry_date: dateField,
        });
    }

    return Yup.object().shape({
        product: Yup.string().required('Required'),
        received_from: Yup.string().nullable().notRequired(),
        unit_quantity: Yup.number()
            .typeError(t("Must be a number"))
            .positive(t("Must be > 0"))
            .required('Required'),
        unit_buying_price: Yup.number()
            .typeError(t("Must be a number"))
            .min(0, t("Cannot be negative"))
            .required('Required'),
        unit_selling_price: Yup.number()
            .typeError(t("Must be a number"))
            .positive(t("Must be > 0"))
            .required('Required'),
        unit_price_discount: Yup.number()
            .typeError(t("Must be a number"))
            .min(0, t("Cannot be negative"))
            .nullable()
            .notRequired(),
        unit_of_receipt: Yup.string().required('Required'),
        manufacture_date: dateField,
        expiry_date: dateField,
    });
}

const INITIAL_VALUES = {
    product: '',
    product_title: '',
    received_from: '',
    received_from_title: '',
    unit_quantity: '',
    unit_of_receipt: '',
    unit_buying_price: '',
    unit_selling_price: '',
    part_selling_price: '',
    unit_price_discount: '0.00',
    bar_code: '',
    batch: '',
    manufacture_date: '',
    expiry_date: '',
};

const UNIT_OF_RECEIPT_OPTIONS: SelectOption[] = [
    { value: 'Piece', label: 'Piece' },
    { value: 'Gram', label: 'Gram' },
    { value: 'Kilogram', label: 'Kilogram' },
    { value: 'Milligram', label: 'Milligram' },
    { value: 'Millilitre', label: 'Millilitre' },
    { value: 'Litre', label: 'Litre' },
];

function buildDraftId(
    userId: string,
    productId: string
): string {
    return `${userId}:${productId}:${Date.now()}`;
}

/* =========================================================
 * Modal shell
 * ======================================================= */

interface RetailerInventoryAddModalProps {
    isOpen: boolean;
    onClose: () => void;
    onSuccess?: () => void;
    isDarkMode?: boolean;
    theme?: any;
    inventoryToEdit?: any | null;
}

export default function RetailerInventoryAddModal({
    isOpen,
    onClose,
    onSuccess,
    inventoryToEdit = null,
}: RetailerInventoryAddModalProps) {
    const { productsList } = useProductsSync();
    const { entitiesList } = useEntitiesSync();

    const body = isOpen ? (
        <ModalBody
            onClose={onClose}
            onSuccess={onSuccess}
            products={productsList}
            entities={entitiesList}
            inventoryToEdit={inventoryToEdit}
        />
    ) : null;

    return body;
}

/* =========================================================
 * Body
 * ======================================================= */

interface ModalBodyProps {
    onClose: () => void;
    onSuccess?: () => void;
    products: any[];
    entities: any[];
    inventoryToEdit: any | null;
}

function ModalBody({
    onClose,
    onSuccess,
    products,
    entities,
    inventoryToEdit,
}: ModalBodyProps) {
    const auth = useAuth();
    const theme = auth?.theme ?? FALLBACK_THEME;
    const isDarkMode = auth?.isDarkMode ?? false;
    const user = auth?.user;

    const { isOnline, applyServerReceipt } = useInventorySync();

    const writeApi = useApi(
        retailersApi.retailerReceiptsAction
    );

    const currentUserId = String(user?.id ?? '');
    const isEdit = !!inventoryToEdit;
    const isSuperAdmin = hasPricingRole(user);
    const canEditPricing = !isEdit || isSuperAdmin;

    // Sold in parts (utils/parts.ts): the picked product, or the receipt being edited.
    const partsSource = (productId: string) => {
        if (inventoryToEdit?.parts?.sold_in_parts) return inventoryToEdit;
        const p = (products || []).find((x: any) => String(x?.remote_id ?? x?.id) === String(productId));
        return p && sellsInParts(p) ? p : null;
    };

    const [isSaving, setIsSaving] = useState(false);
    const [isScanning, setIsScanning] = useState(false);
    const sheetWide = useSheetIsWide();
    const [hasPermission, setHasPermission] = useState<
        boolean | null
    >(null);
    const [scanned, setScanned] = useState(false);

    const formInitialValues = useMemo(
        () =>
            inventoryToEdit
                ? {
                    ...INITIAL_VALUES,
                    product: String(
                        inventoryToEdit.product ?? ''
                    ),
                    product_title:
                        inventoryToEdit.title ??
                        inventoryToEdit.product_title ??
                        '',
                    received_from: String(
                        inventoryToEdit.received_from ?? ''
                    ),
                    received_from_title:
                        inventoryToEdit.received_from_title ??
                        '',
                    unit_quantity: String(
                        inventoryToEdit.received_unit_quantity ??
                        inventoryToEdit.current_unit_quantity ??
                        ''
                    ),
                    unit_of_receipt:
                        inventoryToEdit.unit_of_receipt ?? '',
                    unit_buying_price: String(
                        inventoryToEdit.unit_buying_price ?? ''
                    ),
                    unit_selling_price: String(
                        inventoryToEdit.unit_selling_price ?? ''
                    ),
                    part_selling_price: String(
                        inventoryToEdit.part_selling_price ?? ''
                    ),
                    unit_price_discount: String(
                        inventoryToEdit.unit_price_discount ??
                        '0.00'
                    ),
                    bar_code:
                        inventoryToEdit.bar_code ?? '',
                    batch: inventoryToEdit.batch ?? '',
                    manufacture_date:
                        inventoryToEdit.manufacture_date ??
                        '',
                    expiry_date:
                        inventoryToEdit.expiry_date ??
                        '',
                }
                : INITIAL_VALUES,
        [inventoryToEdit]
    );

    const validationSchema = useMemo(
        () => buildValidationSchema(isEdit),
        [isEdit]
    );

    const handleSubmit = useCallback(
        async (values: typeof INITIAL_VALUES) => {
            setIsSaving(true);
            try {
                if (!isOnline) {
                    notify(
                        t('Cannot Save'),
                        t('You must be online to save inventory. Please check your connection and try again.')
                    );
                    return;
                }

                if (isEdit && !inventoryToEdit?.remote_id) {
                    notify(
                        t('Cannot Save'),
                        t('This record has not been synced with the server yet. Please refresh and try again.')
                    );
                    return;
                }

                const draftId = isEdit
                    ? inventoryToEdit?.draft_id ??
                    buildDraftId(
                        currentUserId,
                        inventoryToEdit?.product ?? ''
                    )
                    : buildDraftId(
                        currentUserId,
                        values.product || ''
                    );

                // The unit it arrived in (utils/units.ts): quantity / prices per that unit -> stock units.
                const pickedProduct: any = (products || []).find((x: any) => String(x?.remote_id ?? x?.id) === String(values.product));
                const receivedAs = isEdit
                    ? { quantity: Number(values.unit_quantity || 0), prices: {} as Record<string, string> }
                    : receiveInStock(pickedProduct, (values as any).receive_unit, Number(values.unit_quantity || 0), { buy: values.unit_buying_price, sell: values.unit_selling_price });
                const lockedFields = isEdit
                    ? {
                        product:
                            inventoryToEdit.product || '',
                        received_from:
                            inventoryToEdit.received_from || '',
                        unit_of_receipt: String(
                            inventoryToEdit.unit_of_receipt ??
                            ''
                        ),
                        received_unit_quantity: Number(
                            inventoryToEdit.received_unit_quantity ??
                            0
                        ),
                        current_unit_quantity: Number(
                            inventoryToEdit.current_unit_quantity ??
                            0
                        ),
                    }
                    : {
                        product: values.product || '',
                        received_from:
                            values.received_from || '',
                        unit_of_receipt: String(
                            values.unit_of_receipt || ''
                        ),
                        // Received as a bigger unit (carton, bag…): counted in stock units.
                        received_unit_quantity: receivedAs.quantity,
                        current_unit_quantity: receivedAs.quantity,
                    };

                const pricingFields = canEditPricing
                    ? {
                        unit_buying_price: String(
                            (receivedAs.prices.buy ?? values.unit_buying_price) || ''
                        ),
                        unit_selling_price: String(
                            (receivedAs.prices.sell ?? values.unit_selling_price) || ''
                        ),
                        // Sold in parts: price of one part (tot, kg …)
                        part_selling_price: String(
                            values.part_selling_price || ''
                        ),
                        unit_price_discount: String(
                            values.unit_price_discount ||
                            '0.00'
                        ),
                    }
                    : {
                        unit_buying_price: String(
                            inventoryToEdit?.unit_buying_price ??
                            ''
                        ),
                        unit_selling_price: String(
                            inventoryToEdit?.unit_selling_price ??
                            ''
                        ),
                        part_selling_price: String(
                            inventoryToEdit?.part_selling_price ??
                            ''
                        ),
                        unit_price_discount: String(
                            inventoryToEdit?.unit_price_discount ??
                            '0.00'
                        ),
                    };

                const details = {
                    bar_code: values.bar_code || '',
                    batch: values.batch || '',
                    bulk_buying_price: '',
                    expiry_date: values.expiry_date || '',
                    manufacture_date:
                        values.manufacture_date || '',
                    quantity_discount: '',
                    supplier_invoice: '',
                    draft_id: draftId,
                    ...lockedFields,
                    ...pricingFields,
                };

                const body: any = {
                    action: isEdit
                        ? 'UpdateRetailerReceipt'
                        : 'CreateRetailerReceipt',
                    user_id: currentUserId,
                    retailer_receipt_details: details,
                };

                if (isEdit) {
                    body.retailer_receipt = String(
                        inventoryToEdit.remote_id
                    );
                }

                const res = await writeApi.request(body);

                if (!res?.ok) {
                    // Log the raw JSON so you can inspect it in the console
                    console.log('--- RAW SERVER ERROR RESPONSE ---');
                    if (typeof res?.data === 'object' && res?.data !== null) {
                        console.dir(res.data, { depth: null });
                    } else {
                        console.log(res?.data);
                    }

                    let errorText = '';
                    const rawData = res?.data;

                    if (typeof rawData === 'string') {
                        // Handle raw string errors (like Django 500 errors)
                        errorText = rawData.split('\n').slice(0, 3).join('\n');
                        if (errorText.length > 300) {
                            errorText = errorText.substring(0, 300) + '...';
                        }
                    } else if (rawData && typeof rawData === 'object') {
                        const excludedKeys = ['message', 'response_message', 'errors', 'problem', 'status'];
                        const errorEntries = Object.entries(rawData).filter(
                            ([key]) => !excludedKeys.includes(key)
                        );

                        if (errorEntries.length > 0) {
                            errorText = errorEntries
                                .map(([key, val]) => {
                                    const message = Array.isArray(val) ? val.join(', ') : String(val);
                                    return `${key}: ${message}`;
                                })
                                .join('\n');
                        }
                    }

                    if (!errorText) {
                        const responseErrors = res?.data?.errors ?? null;
                        const responseMessage = res?.data?.response_message ?? res?.data?.message ?? null;

                        if (responseErrors) {
                            if (Array.isArray(responseErrors)) {
                                errorText = responseErrors
                                    .map((e: any) =>
                                        typeof e === 'string'
                                            ? e
                                            : e?.message ??
                                            e?.detail ??
                                            JSON.stringify(e)
                                    )
                                    .join('\n');
                            } else if (typeof responseErrors === 'object') {
                                errorText = Object.entries(responseErrors)
                                    .map(([k, v]) => `${k}: ${String(v)}`)
                                    .join('\n');
                            } else {
                                errorText = String(responseErrors);
                            }
                        }

                        if (!errorText) {
                            errorText = responseMessage || res?.problem || 'Server rejected the request.';
                        }
                    }

                    notify(t('Save Failed'), errorText);
                    return;
                }

                const responseMessage =
                    res?.data?.response_message ??
                    res?.data?.message ??
                    null;

                if (responseMessage) {
                    notify(t('Saved'), String(responseMessage));
                }

                const serverRecord =
                    res?.data?.retailer_receipt ??
                    res?.data?.retailerReceipt ??
                    res?.data?.receipt ??
                    null;

                if (serverRecord) {
                    try {
                        await applyServerReceipt(
                            serverRecord,
                            draftId
                        );
                    } catch (e) {
                        console.warn(
                            '[RetailerInventoryAddModal] applyServerReceipt failed:',
                            e
                        );
                    }
                }

                onSuccess?.();
                onClose?.();
            } catch (err: any) {
                console.error(
                    '[RetailerInventoryAddModal] Save threw:',
                    err?.message ?? err
                );
                notify(
                    t('Save Failed'),
                    err?.message || t('Unexpected error. Please try again.')
                );
            } finally {
                setIsSaving(false);
            }
        },
        [
            isOnline,
            isEdit,
            inventoryToEdit,
            currentUserId,
            canEditPricing,
            writeApi,
            applyServerReceipt,
            onSuccess,
            onClose,
        ]
    );

    const formik = useFormik({
        initialValues: formInitialValues,
        validationSchema,
        onSubmit: handleSubmit,
    });

    const openScanner = async () => {
        if (Platform.OS !== 'web') {
            try {
                const { status } =
                    await Camera.requestCameraPermissionsAsync();
                setHasPermission(status === 'granted');
                if (status !== 'granted') return;
            } catch (err) {
                console.warn(
                    'Camera permission request failed:',
                    err
                );
                return;
            }
        } else {
            setHasPermission(true);
        }
        setScanned(false);
        setIsScanning(true);
    };

    const closeScanner = () => {
        setIsScanning(false);
        setScanned(false);
    };

    const handleBarcodeScanned = ({
        data,
    }: {
        type: string;
        data: string;
    }) => {
        if (Platform.OS === 'web') {
            const nav: any =
                typeof navigator !== 'undefined'
                    ? navigator
                    : null;
            if (nav && typeof nav.vibrate === 'function') {
                try {
                    nav.vibrate(60);
                } catch { }
            }
        } else {
            Vibration.vibrate(60);
        }

        setScanned(true);
        formik.setFieldValue('bar_code', data);
        formik.setFieldTouched('bar_code', true, false);

        setTimeout(() => {
            setIsScanning(false);
            setScanned(false);
        }, 400);
    };

    const saveButtonBg =
        theme?.primary ?? FALLBACK_THEME.primary;

    const bannerText = isEdit
        ? isSuperAdmin
            ? t('Quantity, product, supplier and unit are locked. Prices and discount can be adjusted.')
            : t('Quantity, product, supplier, unit and pricing are locked. Only barcode, batch, and dates can be changed.')
        : null;

    const errorEntries = useMemo(() => {
        if (formik.submitCount === 0) return [];
        return Object.entries(formik.errors).filter(
            ([, v]) => !!v
        );
    }, [formik.submitCount, formik.errors]);

    return (
        <FormikProvider value={formik}>
            <AdminSheet
                visible
                onClose={isSaving ? () => {} : onClose}
                title={isEdit ? t('Edit inventory item') : t('Add inventory item')}
                subtitle={isEdit ? bannerText || t('Update batch, stock and pricing') : t('Saved online · Synced automatically')}
                icon={isEdit ? 'create-outline' : 'add-circle-outline'}
                width={880}
                scroll={false}
                dismissible={!isSaving}
                footer={
                    <>
                        <SheetButton label={t('Cancel')} variant="secondary" onPress={onClose} disabled={isSaving} grow={!sheetWide} />
                        <SheetButton
                            label={isEdit ? t('Update item') : t('Save item')}
                            icon="checkmark"
                            onPress={() => formik.handleSubmit()}
                            loading={isSaving}
                            grow={!sheetWide}
                        />
                    </>
                }
            >
            {/* Form body */}
            <SheetScrollView
                keyboardShouldPersistTaps="handled"
                nestedScrollEnabled
                showsVerticalScrollIndicator={false}
                contentContainerStyle={{
                    paddingHorizontal: 20,
                    paddingTop: 16,
                    paddingBottom: 24,
                }}
                // SheetScrollView: capped in pixels by the sheet, so the footer
                // (Update / Save item) stays on screen on native however long the form is.
                className="w-full"
            >
                <View className="w-full gap-y-4">
                    {errorEntries.length > 0 ? (
                        <View
                            className="rounded-xl px-3 py-2"
                            style={{
                                backgroundColor:
                                    C.a(C.danger, 0.1),
                                borderWidth: 1,
                                borderColor:
                                    C.a(C.danger, 0.35),
                            }}
                        >
                            <Text
                                style={{
                                    color: C.danger,
                                    fontFamily: theme.font.bold,
                                    fontSize: 12.5,
                                    marginBottom: 4,
                                }}
                            >
                                {t('Please fix the following:')}
                            </Text>
                            {errorEntries.map(([k, v]) => (
                                <Text
                                    key={k}
                                    style={{
                                        color: C.danger,
                                        fontFamily:
                                            theme.font.medium,
                                        fontSize: 12.5,
                                    }}
                                >
                                    • {k}: {String(v)}
                                </Text>
                            ))}
                        </View>
                    ) : null}

                    {isEdit && bannerText ? (
                        <View
                            className="rounded-xl px-3 py-2"
                            style={{
                                backgroundColor: `${theme.primary}15`,
                                borderWidth: 1,
                                borderColor: `${theme.primary}33`,
                            }}
                        >
                            <Text
                                style={{
                                    color: theme.primary,
                                    fontFamily: theme.font.bold,
                                    fontSize: 12.5,
                                }}
                            >
                                {bannerText}
                            </Text>
                        </View>
                    ) : null}

                    {/* PRODUCT */}
                    <View
                        className="w-full"
                        style={{ zIndex: 100 }}
                    >
                        <Locked isEdit={isEdit}>
                            <ProductPickerAutocomplete
                                name="product"
                                fieldMap={{
                                    id: 'product',
                                    title: 'product_title',
                                    bar_code: 'bar_code',
                                    thumbnail_url:
                                        'thumbnail_url',
                                }}
                                products={products}
                                label={t('Product')}
                                required
                                disabled={isEdit}
                                placeholder={t('Search products…')}
                                debounceMs={250}
                                maxDropdownHeight={320}
                                testID="inventory.product"
                            />
                        </Locked>
                    </View>

                    {/* RECEIVED FROM */}
                    <View
                        className="w-full"
                        style={{ zIndex: 90 }}
                    >
                        <Locked isEdit={isEdit}>
                            <EntityAutocomplete
                                name="received_from"
                                fieldMap={{
                                    id: 'received_from',
                                    title: 'received_from_title',
                                }}
                                entities={entities}
                                entityTypes={[
                                    'GeneralWholesaler',
                                ]}
                                disabled={isEdit}
                                label={t('Received From (optional)')}
                                placeholder={t('Search wholesalers…')}
                                testID="inventory.received_from"
                            />
                        </Locked>
                    </View>

                    {/* UNIT / QTY / BUY PRICE */}
                    <View className="w-full flex-col md:flex-row gap-3 items-start">
                        <View className="w-full md:flex-1">
                            <Locked isEdit={isEdit}>
                                <SelectDropdown
                                    name="unit_of_receipt"
                                    label={t('Unit of Receipt')}
                                    required
                                    options={
                                        UNIT_OF_RECEIPT_OPTIONS
                                    }
                                    placeholder={t('Select unit...')}
                                    disabled={isEdit}
                                />
                            </Locked>
                            {!isEdit ? (
                                <ReceiveAsPicker
                                    product={(products || []).find((x: any) => String(x?.remote_id ?? x?.id) === String(formik.values.product))}
                                    value={(formik.values as any).receive_unit}
                                    onChange={(code) => formik.setFieldValue('receive_unit', code)}
                                    quantity={(formik.values as any).unit_quantity}
                                />
                            ) : null}
                        </View>

                        <View className="w-full md:flex-1">
                            <Locked isEdit={isEdit}>
                                <UniversalInput
                                    name="unit_quantity"
                                    formik={formik}
                                    theme={theme}
                                    isDarkMode={isDarkMode}
                                    label={t('Qty')}
                                    required
                                    mode="int"
                                    editable={!isEdit}
                                    placeholder={t('Enter quantity')}
                                />
                            </Locked>
                        </View>

                        <View className="w-full md:flex-1">
                            <Locked
                                isEdit={isEdit}
                                allow={canEditPricing}
                            >
                                <UniversalInput
                                    name="unit_buying_price"
                                    formik={formik}
                                    theme={theme}
                                    isDarkMode={isDarkMode}
                                    label={t('Unit Buying Price')}
                                    required
                                    mode="decimal"
                                    editable={canEditPricing}
                                    placeholder="0.00"
                                />
                            </Locked>
                        </View>
                    </View>

                    {/* SELL PRICE / DISCOUNT / BARCODE / BATCH */}
                    <View className="w-full flex-col md:flex-row gap-3 items-start">
                        <View className="w-full md:flex-1">
                            <Locked
                                isEdit={isEdit}
                                allow={canEditPricing}
                            >
                                <UniversalInput
                                    name="unit_selling_price"
                                    formik={formik}
                                    theme={theme}
                                    isDarkMode={isDarkMode}
                                    label={t('Unit Selling Price')}
                                    required
                                    mode="decimal"
                                    editable={canEditPricing}
                                    placeholder="0.00"
                                />
                            </Locked>
                        </View>

                        {partsSource(formik.values.product) ? (
                            <View className="w-full md:flex-1">
                                <Locked
                                    isEdit={isEdit}
                                    allow={canEditPricing}
                                >
                                    <UniversalInput
                                        name="part_selling_price"
                                        formik={formik}
                                        theme={theme}
                                        isDarkMode={isDarkMode}
                                        label={t('Price per {partLabel}', { partLabel: partLabel(partsSource(formik.values.product)) })}
                                        mode="decimal"
                                        editable={canEditPricing}
                                        placeholder="0.00"
                                    />
                                </Locked>
                            </View>
                        ) : null}

                        <View className="w-full md:flex-1">
                            <Locked
                                isEdit={isEdit}
                                allow={canEditPricing}
                            >
                                <UniversalInput
                                    name="unit_price_discount"
                                    formik={formik}
                                    theme={theme}
                                    isDarkMode={isDarkMode}
                                    label={t('Unit Discount')}
                                    mode="decimal"
                                    editable={canEditPricing}
                                    placeholder="0.00"
                                />
                            </Locked>
                        </View>

                        <View className="w-full md:flex-1">
                            <UniversalInput
                                name="bar_code"
                                formik={formik}
                                theme={theme}
                                isDarkMode={isDarkMode}
                                label={t('Barcode')}
                                mode="text"
                                autoCapitalize="none"
                                placeholder={t('Optional barcode...')}
                                rightAdornment={
                                    <TouchableOpacity
                                        onPress={openScanner}
                                        activeOpacity={0.7}
                                        style={{
                                            backgroundColor:
                                                saveButtonBg,
                                            width: 36,
                                            height: 36,
                                            borderRadius: 10,
                                            alignItems:
                                                'center',
                                            justifyContent:
                                                'center',
                                        }}
                                        accessibilityRole="button"
                                        accessibilityLabel={t('Scan barcode')}
                                    >
                                        <Text
                                            style={{
                                                color: '#ffffff',
                                                fontSize: 16,
                                            }}
                                        >
                                            📷
                                        </Text>
                                    </TouchableOpacity>
                                }
                            />

                            {isScanning && (
                                <View className="mt-3">
                                    <ScannerViewfinder
                                        isScanning={isScanning}
                                        hasPermission={
                                            hasPermission
                                        }
                                        scanned={scanned}
                                        onBarcodeScanned={
                                            handleBarcodeScanned
                                        }
                                        onCancel={closeScanner}
                                    />
                                </View>
                            )}
                        </View>

                        <View className="w-full md:flex-1">
                            <UniversalInput
                                name="batch"
                                formik={formik}
                                theme={theme}
                                isDarkMode={isDarkMode}
                                label={t('Batch Ref No.')}
                                mode="text"
                                autoCapitalize="characters"
                                placeholder={t('Optional batch code...')}
                            />
                        </View>
                    </View>

                    {/* DATES */}
                    <View className="w-full flex-col md:flex-row gap-3 items-start">
                        <View className="w-full md:flex-1">
                            <DateField
                                name="manufacture_date"
                                label={t('Manufacture Date')}
                                placeholder="YYYY-MM-DD"
                            />
                        </View>

                        <View className="w-full md:flex-1">
                            <DateField
                                name="expiry_date"
                                label={t('Expiry Date')}
                                placeholder="YYYY-MM-DD"
                            />
                        </View>
                    </View>
                </View>
            </SheetScrollView>
            </AdminSheet>
        </FormikProvider>
    );
}