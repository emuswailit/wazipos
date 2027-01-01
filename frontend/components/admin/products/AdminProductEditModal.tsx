// components/admin/products/AdminProductEditModal.tsx
//
// Create / edit a catalogue product (web + native — one form for every screen size).

import { C } from '@/utils/looks';
import { TAXES_ACTIVE } from '@/utils/taxes';
import drugsApi from '@/api/drugsApi';
import { AdminFormSheet, FormPanel, FormRow, FormSection, useLookupOptions } from '@/components/admin/kit';
import { BarcodeScannerInput } from '@/components/common/BarcodeScannerInput';
import CustomAutocompletePicker from '@/components/common/CustomAutocompletePicker';
import CustomMultiselectAutocompletePicker from '@/components/common/CustomMultiselectAutocompletePicker';
import { CustomTextField } from '@/components/common/CustomTextField';
import UnitLadderFields, { ladderInitialValues } from '@/components/common/units/UnitLadderFields';
import ProductImagesPicker from '@/components/common/ProductImagesPicker';
import { SelectDropdown } from '@/components/common/SelectDropdown';
import { SwitchField } from '@/components/common/SwitchField';
import VariantGridFields from '@/components/common/variants/VariantGridFields';
import { useAuth } from '@/context/AuthContext';
import { useEntitiesSync } from '@/context/EntitiesSyncContext';
import { useCategories } from '@/hooks/useCategories';
import { Formik } from 'formik';
import { useMemo } from 'react';
import * as Yup from 'yup';
import { t as tx } from '@/utils/i18n';

interface Props {
    visible: boolean;
    onClose: () => void;
    isDarkMode?: boolean;
    theme?: any;
    isSubmittingRemote: boolean;
    onSubmitTrigger: (values: any, formikHelpers: any) => Promise<void>;
    initialData?: any;
    remoteErrors?: any;
    /** Why the last save failed, shown inside the form (not in a separate popup). */
    formError?: string | null;
}

const ENTITY_TYPES: readonly string[] = [
    'Bar', 'Bank', 'Clinic', 'Courier', 'Default', 'Delivery', 'Dispensary',
    'GeneralDistributor', 'PharmaceuticalDistributor', 'Farm',
    'Grocery', 'Hospital', 'Hotel', 'InternetServiceProvider',
    'Insurance', 'GeneralManufacturer', 'PharmaceuticalManufacturer',
    'Park', 'Parking', 'GeneralRetailer', 'PharmaceuticalRetailer', 'Publisher',
    'Realty', 'Restaurant', 'Sacco', 'TransportCompany', 'Telco',
    'GeneralWholesaler', 'PharmaceuticalWholesaler',
    'AgrovetRetailer', 'AgrovetWholesaler', 'AgrovetDistributor', 'AgrovetManufacturer', 'Boutique', 'Barbershop', 'Salon', 'Garage', 'CarWash',
];

const SUPPLY_OPTIONS = [
    { value: '', label: 'Worked out (drugs follow prescription flag, else over the counter)' },
    { value: 'OTC', label: 'Over the counter' },
    { value: 'POM', label: 'Prescription only' },
    { value: 'CONTROLLED', label: 'Controlled (register + prescription / permit)' },
];
const USE_OPTIONS = [
    { value: '', label: 'Worked out (drugs = human, else general)' },
    { value: 'HUMAN', label: 'Human medicine' },
    { value: 'VETERINARY', label: 'Veterinary medicine' },
    { value: 'AGROCHEMICAL', label: 'Agrochemical' },
    { value: 'GENERAL', label: 'General goods' },
];
const SIZE_SCALE_OPTIONS = [
    { value: '', label: 'No sizes / colours' },
    { value: 'CLOTHING', label: 'Clothing XS–XXXL' },
    { value: 'SHOES_EU', label: 'Shoes EU 35–47' },
    { value: 'WAIST', label: 'Waist 28–42' },
    { value: 'KIDS', label: 'Kids' },
    { value: 'ONE_SIZE', label: 'One size (colours only)' },
    { value: 'CUSTOM', label: 'Custom sizes' },
];

const ENTITY_TYPE_OPTIONS = ENTITY_TYPES.map((v) => ({ id: v, title: v.replace(/([a-z])([A-Z])/g, '$1 $2') }));

const DEFAULT_CATEGORY_ID = '4cadab9a-a116-44b4-b25a-3aea006119f9';

const normalizeType = (v: any) => String(v ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
// Who can own a product in the master: manufacturers and book publishers.
const MANUFACTURER_TYPES = new Set(['GeneralManufacturer', 'PharmaceuticalManufacturer', 'AgrovetManufacturer', 'Publisher'].map(normalizeType));

const schema = Yup.object({
    title: Yup.string().trim().min(2, 'At least 2 characters').required('Enter the brand name'),
    description: Yup.string().ensure(),
    preparation: Yup.string().ensure(),
    units_per_pack: Yup.number().typeError('Enter a whole number').positive('Must be more than 0').integer('Enter a whole number').required('Enter units per pack'),
    // Optional: blank leaves the product "not yet weighed" (deliveries then use the default weight).
    weight_kg: Yup.number().typeError('Enter kg, e.g. 0.25').moreThan(0, 'Above 0').max(5000).nullable().transform((v, o) => (o === '' ? null : v)),
    pack_weight_kg: Yup.number().typeError('Enter kg').moreThan(0, 'Above 0').nullable().transform((v, o) => (o === '' ? null : v)),
    length_cm: Yup.number().typeError('cm').moreThan(0).nullable().transform((v, o) => (o === '' ? null : v)),
    width_cm: Yup.number().typeError('cm').moreThan(0).nullable().transform((v, o) => (o === '' ? null : v)),
    height_cm: Yup.number().typeError('cm').moreThan(0).nullable().transform((v, o) => (o === '' ? null : v)),
    pack_tag: Yup.string().trim().required("Enter the pack tag, e.g. 100'S"),
    manufacturer_title: Yup.string().required('Pick the manufacturer'),
    category: Yup.string().required('Pick a category'),
    is_vatable: Yup.string().required(),
    allowed_entities: Yup.array().of(Yup.string()).min(1, 'Pick at least one entity type'),
    content_per_unit: Yup.string().when('sold_in_parts', { is: 'true', then: (s) => s.required(tx("What does one whole unit hold?")) }),
    part_size: Yup.string().when('sold_in_parts', { is: 'true', then: (s) => s.required(tx("How big is one part?")) }),
});

export default function AdminProductEditModal({ visible, onClose, isSubmittingRemote, onSubmitTrigger, initialData, formError }: Props) {
    const { theme, isDarkMode } = useAuth();
    const isEdit = !!initialData;
    const { entitiesList, isEntitiesSyncing } = useEntitiesSync();
    const { categories } = useCategories();
    const preparations = useLookupOptions(drugsApi.preparationsAction, 'GetPreparations', visible, {
        titleOf: (f) => f?.long_title || f?.title || tx('Untitled'),
    });

    const categoryOptions = useMemo(() => {
        const fetched = categories.map((c) => ({ value: c.id, label: c.title }));
        if (initialData?.category && initialData?.category_title && !fetched.find((f) => f.value === initialData.category)) {
            fetched.push({ value: initialData.category, label: initialData.category_title });
        }
        return fetched;
    }, [categories, initialData]);

    const manufacturerOptions = useMemo(
        () =>
            (Array.isArray(entitiesList) ? entitiesList : [])
                .filter((e: any) => MANUFACTURER_TYPES.has(normalizeType(e.entity_type)))
                .map((e: any) => ({ id: String(e.remote_id ?? e.id ?? ''), title: e.title ?? tx('Untitled') }))
                .filter((o) => !!o.id),
        [entitiesList]
    );

    return (
        <Formik
            key={`${visible}-${initialData?.id ?? 'new'}`}
            enableReinitialize
            initialValues={{
                title: initialData?.title || '',
                description: initialData?.description || '',
                preparation: initialData?.preparation || '',
                units_per_pack: initialData?.units_per_pack !== undefined ? String(initialData.units_per_pack) : '',
                pack_tag: initialData?.pack_tag || "", // no default: the field shows a hint
                // An unconfirmed (default 0.5 kg) weight starts empty so it gets entered.
                // Optional. A new product starts at 0.100 kg; an existing one shows its weighed value
                // (blank when never captured).
                weight_kg: initialData?.weight_kg && initialData?.weight_captured !== false ? String(Number(initialData.weight_kg)) : initialData ? '' : '0.100',
                pack_weight_kg: initialData?.pack_weight_kg ? String(Number(initialData.pack_weight_kg)) : '',
                length_cm: initialData?.length_cm ? String(Number(initialData.length_cm)) : '',
                width_cm: initialData?.width_cm ? String(Number(initialData.width_cm)) : '',
                height_cm: initialData?.height_cm ? String(Number(initialData.height_cm)) : '',
                manufacturer: initialData?.manufacturer || '',
                manufacturer_title: initialData?.manufacturer_title || '',
                category: initialData?.category || DEFAULT_CATEGORY_ID,
                is_vatable: initialData?.is_vatable !== undefined ? String(initialData.is_vatable) : 'false',
                // VAT class (backend core/tax.py); unset products follow is_vatable (B or A).
                tax_code: initialData?.tax_code || (String(initialData?.is_vatable) === 'true' ? 'B' : 'A'),
                allowed_entities: Array.isArray(initialData?.allowed_entities) ? initialData.allowed_entities : [],
                bar_code: initialData?.bar_code || '',
                supply_class: initialData?.supply_class || '',
                use_domain: initialData?.use_domain || '',
                target_species: initialData?.target_species || '',
                withdrawal_meat_days: initialData?.withdrawal_meat_days != null ? String(initialData.withdrawal_meat_days) : '',
                withdrawal_milk_days: initialData?.withdrawal_milk_days != null ? String(initialData.withdrawal_milk_days) : '',
                withdrawal_eggs_days: initialData?.withdrawal_eggs_days != null ? String(initialData.withdrawal_eggs_days) : '',
                size_scale: initialData?.size_scale || '',
                sizes: [] as string[],
                colors: [] as { name: string; hex: string }[],
                images: Array.isArray(initialData?.images) ? initialData.images : [],
                ...ladderInitialValues(initialData),
            }}
            validationSchema={schema}
            onSubmit={(values, helpers) => onSubmitTrigger(values, helpers)}
        >
            {(f) => (
                <AdminFormSheet
                    visible={visible}
                    onClose={onClose}
                    title={isEdit ? tx('Edit product') : tx('New product')}
                    subtitle={isEdit ? initialData?.title : tx('Catalogue product')}
                    icon="cube-outline"
                    submitLabel={isEdit ? tx('Save changes') : tx('Create product')}
                    submitting={f.isSubmitting || isSubmittingRemote}
                    onSubmit={() => f.handleSubmit()}
                    error={formError || undefined}
                    width={720}
                >
                    <FormSection title={tx('Product')} zIndex={40}>
                        <CustomTextField name="title" label={tx('Brand name')} required placeholder={tx('e.g. AMPIMOX')} autoCapitalize="characters" />
                        <FormRow zIndex={30}>
                            <SelectDropdown name="category" label={tx('Category')} options={categoryOptions} placeholder={tx('Select category…')} required />
                            <CustomAutocompletePicker
                                name="manufacturer"
                                label={tx('Manufacturer')}
                                options={manufacturerOptions}
                                theme={theme}
                                isDarkMode={isDarkMode}
                                initialTitle={initialData?.manufacturer_title}
                                loading={isEntitiesSyncing}
                                placeholder={tx('Search manufacturers…')}
                                onAfterSelect={(_id, title) => f.setFieldValue('manufacturer_title', title)}
                            />
                        </FormRow>
                        <CustomAutocompletePicker
                            name="preparation"
                            label={tx('Preparation')}
                            options={preparations.options}
                            theme={theme}
                            isDarkMode={isDarkMode}
                            initialTitle={initialData?.long_preparation_title || initialData?.preparation_title}
                            loading={preparations.loading}
                            placeholder={tx('Search preparations…')}
                        />
                        <CustomTextField name="description" label={tx('Description')} placeholder={tx('Optional…')} multiline numberOfLines={3} />
                    </FormSection>

                    <FormSection title={tx('Packaging')} zIndex={20}>
                        <FormRow>
                            <CustomTextField name="units_per_pack" label={tx('Units per pack')} required placeholder="100" keyboardType="number-pad" transform={(t: string) => t.replace(/[^0-9]/g, '')} />
                            <CustomTextField name="pack_tag" label={tx('Pack tag')} required placeholder={tx("e.g. 100'S")} autoCapitalize="characters" />
                        </FormRow>
                        <BarcodeScannerInput name="bar_code" label={tx('Barcode (SKU / GTIN)')} placeholder={tx('Scan or type…')} />
                    </FormSection>

                    <FormSection title={tx('Weight & size')} hint={tx('Weigh it — orders are weighed from this to choose walking, riders, vehicles or couriers.')} zIndex={18}>
                        <FormRow>
                            <CustomTextField name="weight_kg" label={tx('Weight of one unit (kg)')} placeholder={tx('e.g. 0.25 for 250 g')} keyboardType="decimal-pad" />
                            <CustomTextField name="pack_weight_kg" label={tx('Weight of a full pack (kg)')} placeholder={tx('Blank = unit × units per pack')} keyboardType="decimal-pad" />
                        </FormRow>
                        <FormRow>
                            <CustomTextField name="length_cm" label={tx('Length (cm)')} keyboardType="decimal-pad" />
                            <CustomTextField name="width_cm" label={tx('Width (cm)')} keyboardType="decimal-pad" />
                            <CustomTextField name="height_cm" label={tx('Height (cm)')} keyboardType="decimal-pad" />
                        </FormRow>
                    </FormSection>

                    <FormSection title={tx('Units')} hint={tx('How it is counted, bought and sold everywhere: e.g. tot → bottle → carton, kg → bag, tablet → strip → box.')} zIndex={15}>
                        <UnitLadderFields />
                    </FormSection>

                    <FormSection title={tx('Who can stock it')} hint={tx('Entity types allowed to list this product.')} zIndex={10}>
                        <CustomMultiselectAutocompletePicker
                            name="allowed_entities"
                            label={tx('Allowed entity types')}
                            options={ENTITY_TYPE_OPTIONS}
                            theme={theme}
                            isDarkMode={isDarkMode}
                            placeholder={tx('Search entity types…')}
                            noMatchText={tx('No entity types match.')}
                        />
                        {/* VAT class: hidden while WaziPOS is silent on taxes (utils/taxes.ts); prices include VAT. */}
                        {TAXES_ACTIVE ? (
                            <FormPanel tint={f.values.tax_code === 'B' || f.values.tax_code === 'E' ? C.strong : undefined}>
                                <SelectDropdown
                                    name="tax_code"
                                    label={tx('VAT class')}
                                    options={[
                                        { value: 'B', label: tx('Standard rate VAT (16%)') },
                                        { value: 'E', label: tx('Reduced rate VAT (8%): fuel') },
                                        { value: 'C', label: tx('Zero-rated (0%)') },
                                        { value: 'A', label: tx('Exempt from VAT') },
                                    ]}
                                    placeholder={tx('Pick the VAT class')}
                                />
                            </FormPanel>
                        ) : null}
                    </FormSection>

                    <FormSection title={tx('How it\'s sold')} hint={tx('Pharmacies and agrovets: prescription-only and controlled items need the buyer and prescription at the till, go in the dispensing register and are never sold online.')} zIndex={8}>
                        <SelectDropdown name="supply_class" label={tx('Supply class')} options={SUPPLY_OPTIONS} placeholder={tx('Worked out')} />
                        <SelectDropdown name="use_domain" label={tx('For')} options={USE_OPTIONS} placeholder={tx('Worked out')} />
                        {f.values.use_domain === 'VETERINARY' || f.values.use_domain === 'AGROCHEMICAL' ? (
                            <>
                                <CustomTextField name="target_species" label={tx('Animals')} placeholder={tx('e.g. Cattle, sheep, goats')} />
                                <FormRow>
                                    <CustomTextField name="withdrawal_meat_days" label={tx('Meat withdrawal (days)')} keyboardType="number-pad" />
                                    <CustomTextField name="withdrawal_milk_days" label={tx('Milk withdrawal (days)')} keyboardType="number-pad" />
                                    <CustomTextField name="withdrawal_eggs_days" label={tx('Eggs withdrawal (days)')} keyboardType="number-pad" />
                                </FormRow>
                            </>
                        ) : null}
                    </FormSection>

                    <FormSection title={tx('Sizes & colours')} hint={tx('Clothes, shoes, bags: the product stays generic; shops add sizes / colours and price each one (Sizes & colours).')} zIndex={6}>
                        <SelectDropdown name="size_scale" label={tx('Sized as')} options={SIZE_SCALE_OPTIONS} placeholder={tx('No sizes / colours')} />
                        <VariantGridFields />
                    </FormSection>

                    <FormSection title={tx('Images')}>
                        <ProductImagesPicker theme={theme} isDarkMode={isDarkMode} images={f.values.images} onImagesChange={(next) => f.setFieldValue('images', next)} />
                    </FormSection>
                </AdminFormSheet>
            )}
        </Formik>
    );
}
