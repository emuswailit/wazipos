// components/admin/entities/AdminEntityEditModal.tsx
//
// Register / edit an entity (shop, hospital, bank, …).
// Bank code only for banks, level only for hospitals; county + town are required in
// Kenya; the GPS location is required for new shops, groceries, wholesalers,
// restaurants and hotels (utils/entityLocation; the backend checks it too); categories only for retailers / wholesalers.
// Agents pass ownerOptions (the users they registered): the owner is then
// picked from that list and is required.

import { C } from '@/utils/looks';
import { TAXES_ACTIVE } from '@/utils/taxes';
import usersApi, { SearchUserResult } from '@/api/usersApi';
import { AdminFormSheet, FormRow, FormSection } from '@/components/admin/kit';
import CustomAutocompletePicker from '@/components/common/CustomAutocompletePicker';
import CustomMultiselectAutocompletePicker from '@/components/common/CustomMultiselectAutocompletePicker';
import { CustomTextField } from '@/components/common/CustomTextField';
import LiveSearchAutocompletePicker from '@/components/common/LiveSearchAutocompletePicker';
import { SelectDropdown } from '@/components/common/SelectDropdown';
import { SaccoActivityPicker } from '@/components/saccos/SaccoActivityPicker';
import OwnerIdentityCard, { type IdentityCalls } from '@/components/identity/OwnerIdentityCard';
import { ownerIdentityApi } from '@/api/adminUsersApi';
import { PICK_ACTIVITY } from '@/utils/saccoActivities';
import { locationRequired } from '@/utils/entityLocation';
import CollectionWalletField, { COLLECTION_WALLET_INITIAL, toCollectionWallet } from '@/components/payouts/CollectionWalletField';
import EntityPayoutFields, { PAYOUT_INITIAL_VALUES, PAYOUT_REQUIRED_TYPES, payoutSchema, toPayoutAccount } from '@/components/payouts/EntityPayoutFields';
import TaxIdentityFields, { TAX_INITIAL, taxSchema, toTaxDetails } from '@/components/taxes/TaxIdentityFields';
import { useListTokens, webPointer } from '@/components/common/listScreen/tokens';
import { useAuth } from '@/context/AuthContext';
import { useEntitiesSync } from '@/context/EntitiesSyncContext';
import useApi from '@/hooks/useApi';
import { useCategories } from '@/hooks/useCategories';
import { Ionicons } from '@expo/vector-icons';
import { Formik, type FormikProps } from 'formik';
import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { ActivityIndicator, Alert, Platform, Text, View } from 'react-native';
import { Pressable } from '@/components/common/StablePressable';
import * as Yup from 'yup';
import { getLocationOrExplain } from '@/utils/deviceLocation';
import { t as tx } from '@/utils/i18n';

interface Props {
    visible: boolean;
    onClose: () => void;
    isDarkMode?: boolean;
    theme?: any;
    isSubmittingRemote: boolean;
    onSubmitTrigger: (values: any, formikHelpers: any) => Promise<void>;
    initialData?: any;
    /** Owners to pick from (agents: their own users). Default: search every user. */
    ownerOptions?: { id: string; title: string }[];
    /** Agents: their own calls for the owner's ID or passport. Default: WaziPOS admins' calls. */
    identityApi?: IdentityCalls;
    /** Only these entity types (agents: AGENT_ENTITY_TYPES). */
    allowedTypes?: string[];
    /** Extra form fields (agents: subscription and onboarding terms), shown after Owner. */
    extraInitialValues?: Record<string, any>;
    extraSchema?: Record<string, Yup.AnySchema>;
    renderExtra?: (formik: FormikProps<any>) => ReactNode;
}

/** What agents may register (backend authentication/utils/agents.py AGENT_ENTITY_TYPES). */
export const AGENT_ENTITY_TYPES = ['GeneralRetailer', 'PharmaceuticalRetailer', 'AgrovetRetailer', 'Boutique', 'GeneralWholesaler', 'PharmaceuticalWholesaler', 'AgrovetWholesaler', 'Restaurant', 'Hotel', 'Bar', 'Barbershop', 'Salon', 'Garage', 'CarWash', 'Delivery', 'Courier'];

/** The `entity_details` the backend expects (CreateLocalEntity / UpdateEntity and the agent versions). */
export function toEntityDetails(values: any, editingRemoteId?: string | null) {
    return {
        title: values.title || '',
        entity_type: values.entity_type || '',
        entity_ownership: values.entity_ownership || 'PRIVATE',
        country: values.country || '',
        county: values.county || null,
        town: values.town || null,
        road: values.road || null,
        building: values.building || null,
        categories: Array.isArray(values.categories) ? values.categories : [],
        entity_level: values.entity_level || '0',
        expanded: false,
        plan: '',
        code: values.code || null,
        // Saccos: savings, matatus, bodabodas. Left out when nobody picked (older saccos): unchanged.
        ...(values.entity_type === 'Sacco' && values.sacco_activities?.length ? { sacco: { activities: values.sacco_activities } } : {}),
        latitude: values.latitude || null,
        longitude: values.longitude || null,
        // New entities: optional payout account (mobile / till / paybill / bank).
        ...(!editingRemoteId && toPayoutAccount(values) ? { payout_account: toPayoutAccount(values) } : {}),
        // New entities: their own collection wallet (optional or required by type).
        ...(!editingRemoteId ? toCollectionWallet(values) : {}),
        // New entities: legal form, registration number, KRA PIN (optional; later on the Tax screen).
        ...(!editingRemoteId && toTaxDetails(values) ? { tax: toTaxDetails(values) } : {}),
        ...(values.owner ? { owner: values.owner } : {}),
        ...(editingRemoteId ? { id: editingRemoteId } : {}),
    };
}

const RAW_ENTITY_TYPES = [
    'AgrovetRetailer', 'AgrovetWholesaler', 'AgrovetDistributor', 'AgrovetManufacturer', 'Bar', 'Bank', 'Barbershop', 'Boutique', 'Charity', 'Church', 'Clinic', 'Courier', 'Default', 'Delivery', 'Dispensary', 'EventOrganizer', 'Facilitator',
    'GeneralDistributor', 'PharmaceuticalDistributor', 'Farm', 'Grocery',
    'Hospital', 'Hotel', 'InternetServiceProvider', 'Insurance',
    'GeneralManufacturer', 'PharmaceuticalManufacturer', 'Park', 'Parking',
    'GeneralRetailer', 'PharmaceuticalRetailer', 'Publisher', 'Realty', 'Restaurant',
    'Sacco', 'Salon', 'Garage', 'CarWash', 'TransportCompany', 'Telco', 'GeneralWholesaler', 'PharmaceuticalWholesaler',
];

const RETAIL_WHOLESALE_TYPES = ['GeneralRetailer', 'PharmaceuticalRetailer', 'GeneralWholesaler', 'PharmaceuticalWholesaler'];

const KENYA_COUNTRY_ID = 'b4d0e91b-1600-4e1d-b147-f3f1c7e2f35f';

const humanizeEntityType = (val: string) => val.replace(/([a-z])([A-Z])/g, '$1 $2');

const ENTITY_TYPE_OPTIONS = RAW_ENTITY_TYPES.map((val) => ({ id: val, title: humanizeEntityType(val) }));

const OWNERSHIP_OPTIONS = [
    { value: 'PRIVATE', label: 'Private' },
    { value: 'PUBLIC', label: 'Public' },
];

const LEVEL_OPTIONS = ['0', '1', '2', '3'].map((v) => ({ value: v, label: tx('Level {v}', { v }) }));

const schema = Yup.object({
    title: Yup.string().trim().min(2, 'At least 2 characters').required('Enter the entity name'),
    entity_type: Yup.string().required('Pick the entity type'),
    country: Yup.string().required('Pick the country'),
    county: Yup.string().when('country', {
        is: (val: string) => val === KENYA_COUNTRY_ID,
        then: (s) => s.required(tx("Pick the county")),
        otherwise: (s) => s.notRequired().nullable(),
    }),
    town: Yup.string().when('country', {
        is: (val: string) => val === KENYA_COUNTRY_ID,
        then: (s) => s.required('Enter the town'),
        otherwise: (s) => s.notRequired().nullable(),
    }),
    ...taxSchema,
});

export default function AdminEntityEditModal({ visible, onClose, isSubmittingRemote, onSubmitTrigger, initialData, ownerOptions, identityApi, allowedTypes, extraInitialValues, extraSchema, renderExtra }: Props) {
    const { theme, isDarkMode } = useAuth();
    const isEdit = !!initialData;
    const { countriesRaw, getCountiesByCountry } = useEntitiesSync();
    const { categories, loading: categoriesLoading } = useCategories();
    const searchUsersApi = useApi(usersApi.searchUsers);
    const [isFetchingLocation, setIsFetchingLocation] = useState(false);
    // Categories is the last section; its list opens upward over the sections
    // above, so it must be on top while open (sections stack by zIndex).
    const [categoriesOpen, setCategoriesOpen] = useState(false);

    const handleUserSearch = useCallback(
        (query: string) => {
            if (query.trim().length > 0) searchUsersApi.request(query);
        },
        [searchUsersApi]
    );

    const categoryOptions = useMemo(() => {
        const fetched = categories.map((c) => ({ id: c.id, title: c.title }));
        for (const cat of Array.isArray(initialData?.categories_array) ? initialData.categories_array : []) {
            if (!fetched.find((f) => f.id === cat.id)) fetched.push({ id: cat.id, title: cat.title });
        }
        return fetched;
    }, [categories, initialData]);


    const userOptions = useMemo(() => {
        if (!Array.isArray(searchUsersApi.data)) return [];
        return (searchUsersApi.data as SearchUserResult[]).map((user) => {
            const f: any = user.fields ?? user;
            const name = f.title || [f.first_name, f.last_name].filter(Boolean).join(' ') || tx("Unknown user");
            const phone = f.phone || 'no phone';
            const identifier = f.identifier_number || f.identifier || f.id_number || '';
            return { id: user.pk || user.id, title: identifier ? `${name} · ${phone} (${identifier})` : `${name} · ${phone}` };
        });
    }, [searchUsersApi.data]);

    const countryOptions = useMemo(() => countriesRaw.map((c) => ({ id: c.id, title: c.title })), [countriesRaw]);
    const typeOptions = useMemo(
        () => (allowedTypes ? ENTITY_TYPE_OPTIONS.filter((o) => allowedTypes.includes(o.id)) : ENTITY_TYPE_OPTIONS),
        [allowedTypes],
    );
    const validationSchema = useMemo(
        () =>
            schema.shape({
                ...(ownerOptions ? { owner: Yup.string().required(tx("Pick the owner")) } : {}),
                // A sacco says what it does; one from before this may stay without until someone picks.
                ...(!isEdit || initialData?.sacco_activities?.length
                    ? { sacco_activities: Yup.array().when('entity_type', { is: 'Sacco', then: (s) => s.min(1, PICK_ACTIVITY) }) }
                    : {}),
                // Every new entity: capture the GPS location at the premises.
                // New shops, groceries, wholesalers, restaurants and hotels: GPS at the premises.
                ...(isEdit
                    ? {}
                    : {
                          latitude: Yup.number()
                              .nullable()
                              .when('entity_type', {
                                  is: (t: string) => locationRequired(t),
                                  then: (x) => x.required(tx("Capture the business location at its premises")),
                                  otherwise: (x) => x.notRequired(),
                              }),
                          ...payoutSchema,
                      }),
                ...(extraSchema ?? {}),
            }),
        [ownerOptions, extraSchema, isEdit, initialData?.sacco_activities],
    );

    const captureLocation = (setFieldValue: (k: string, v: any) => void) => {
        const warning =
            tx("Make sure you are physically at the business premises before capturing its location — it is used for deliveries and \"near me\".\n\nCapture now?");

        const capture = async () => {
            setIsFetchingLocation(true);
            try {
                const c = await getLocationOrExplain({ purpose: 'set the business location', accuracy: 'high' }, 'Set business location');
                if (!c) return;
                setFieldValue('latitude', c.latitude);
                setFieldValue('longitude', c.longitude);
            } finally {
                setIsFetchingLocation(false);
            }
        };

        if (Platform.OS === 'web') {
            if (!window.confirm(warning)) return;
            void capture();
        } else {
            Alert.alert(tx('Set business location'), warning, [
                { text: tx('Cancel'), style: 'cancel' },
                { text: tx('Capture'), onPress: () => void capture() },
            ]);
        }
    };

    return (
        <Formik
            key={`${visible}-${initialData?.id ?? initialData?.remote_id ?? 'new'}`}
            enableReinitialize
            initialValues={{
                title: initialData?.title || '',
                entity_type: initialData?.entity_type || '',
                sacco_activities: Array.isArray(initialData?.sacco_activities) ? initialData.sacco_activities : [],
                entity_ownership: initialData?.entity_ownership || 'PRIVATE',
                entity_level: initialData?.entity_level || '0',
                country: initialData?.country || KENYA_COUNTRY_ID,
                county: initialData?.county || '',
                town: initialData?.town || '',
                road: initialData?.road || '',
                building: initialData?.building || '',
                latitude: initialData?.latitude || null,
                longitude: initialData?.longitude || null,
                code: initialData?.code || initialData?.bank_code || '',
                categories: Array.isArray(initialData?.categories) ? initialData.categories : [],
                ...PAYOUT_INITIAL_VALUES,
                ...COLLECTION_WALLET_INITIAL,
                ...TAX_INITIAL,
                owner: initialData?.owner || '',
                expanded: false,
                plan: '',
                ...(extraInitialValues ?? {}),
            }}
            validationSchema={validationSchema}
            onSubmit={(values, helpers) => onSubmitTrigger(values, helpers)}
        >
            {(f) => {
                const { values, setFieldValue } = f;
                const isKenya = values.country === KENYA_COUNTRY_ID;
                const countyOpts = getCountiesByCountry(values.country).map((c) => ({ id: c.value, title: c.label }));
                const isRetailWholesale = RETAIL_WHOLESALE_TYPES.includes(values.entity_type);
                const isHospital = values.entity_type === 'Hospital';
                const isBank = values.entity_type === 'Bank';

                return (
                    <AdminFormSheet
                        visible={visible}
                        onClose={onClose}
                        title={isEdit ? tx('Edit entity') : tx('New entity')}
                        subtitle={isEdit ? initialData?.title : tx('Shop, facility or partner')}
                        icon="storefront-outline"
                        submitLabel={isEdit ? tx('Save changes') : tx('Create entity')}
                        submitting={f.isSubmitting || isSubmittingRemote}
                        onSubmit={() => f.handleSubmit()}
                        width={760}
                    >
                        <FormSection title={tx('Entity')} zIndex={80}>
                            <FormRow zIndex={80}>
                                <CustomTextField name="title" label={tx('Name')} required placeholder={tx('e.g. Chaka Pharmacy')} autoCapitalize="words" />
                                <CustomAutocompletePicker
                                    name="entity_type"
                                    label={tx('Type')}
                                    options={typeOptions}
                                    theme={theme}
                                    isDarkMode={isDarkMode}
                                    placeholder={tx('Search entity type…')}
                                    initialTitle={humanizeEntityType(initialData?.entity_type || '')}
                                    onAfterSelect={(id) => {
                                        if (!RETAIL_WHOLESALE_TYPES.includes(id)) setFieldValue('categories', []);
                                        if (id !== 'Hospital') setFieldValue('entity_level', '0');
                                    }}
                                />
                            </FormRow>
                            <FormRow zIndex={70}>
                                <SelectDropdown name="entity_ownership" label={tx('Ownership')} options={OWNERSHIP_OPTIONS} placeholder={tx('Select ownership…')} required />
                                {isHospital ? <SelectDropdown name="entity_level" label={tx('Level')} options={LEVEL_OPTIONS} placeholder={tx('Select level…')} required /> : null}
                                {isBank ? <CustomTextField name="code" label={tx('Bank code (routing / SWIFT)')} required placeholder="e.g. 01-123-456" /> : null}
                            </FormRow>
                        </FormSection>

                        {values.entity_type === 'Sacco' ? (
                            <FormSection title={tx('Sacco')} zIndex={66}>
                                <SaccoActivityPicker
                                    value={values.sacco_activities}
                                    onChange={(v) => setFieldValue('sacco_activities', v)}
                                    error={f.submitCount > 0 && f.errors.sacco_activities ? String(f.errors.sacco_activities) : undefined}
                                    hint={isEdit ? tx('Pick one or more. Turning one off keeps the riders, vehicles and money already there.') : undefined}
                                />
                            </FormSection>
                        ) : null}

                        {!isEdit ? (
                            <FormSection
                                title={TAXES_ACTIVE ? tx('Tax (optional)') : tx('Registration (optional)')}
                                hint={TAXES_ACTIVE ? tx('What kind of business it is and its KRA PIN. Certificates and VAT registration go on the business\'s Tax screen.') : tx('What kind of business it is.')}
                                zIndex={65}
                            >
                                <TaxIdentityFields />
                            </FormSection>
                        ) : null}

                        <FormSection
                            title={tx('Owner')}
                            hint={ownerOptions ? tx('One of the users you registered. Register them under My users first.') : tx('Search by name, phone or ID number.')}
                            zIndex={60}
                        >
                            {ownerOptions ? (
                                <CustomAutocompletePicker
                                    name="owner"
                                    label={tx('Owner')}
                                    options={ownerOptions}
                                    theme={theme}
                                    isDarkMode={isDarkMode}
                                    placeholder={tx('Search your users…')}
                                    initialTitle={initialData?.owner_details}
                                />
                            ) : (
                            <LiveSearchAutocompletePicker
                                name="owner"
                                label={tx('Owner')}
                                options={userOptions}
                                theme={theme}
                                isDarkMode={isDarkMode}
                                loading={searchUsersApi.loading}
                                placeholder={tx('Type phone, ID or name…')}
                                loadingPlaceholder={tx('Searching users…')}
                                noMatchText={tx('No users found.')}
                                emptyText={tx('Start typing to search users.')}
                                onSearch={handleUserSearch}
                                initialTitle={initialData?.owner_details}
                            />
                            )}
                            {/* A new business needs its owner's ID or passport, with photos. */}
                            {!isEdit && f.values.owner ? (
                                <OwnerIdentityCard key={String(f.values.owner)} owner={String(f.values.owner)} api={identityApi ?? ownerIdentityApi} canConfirm={!identityApi} />
                            ) : null}
                        </FormSection>

                        {renderExtra ? renderExtra(f) : null}

                        <FormSection
                            title={tx('Location')}
                            hint={isEdit || locationRequired(values.entity_type) ? undefined : tx('GPS location is optional for this type of entity.')}
                            zIndex={50}
                        >
                            <FormRow zIndex={50}>
                                <CustomAutocompletePicker
                                    name="country"
                                    label={tx('Country')}
                                    options={countryOptions}
                                    theme={theme}
                                    isDarkMode={isDarkMode}
                                    placeholder={tx('Search country…')}
                                    initialTitle={initialData?.country_title}
                                    onAfterSelect={() => setFieldValue('county', '')}
                                />
                                <CustomAutocompletePicker
                                    name="county"
                                    label={isKenya ? tx('County') : tx('County (optional)')}
                                    options={countyOpts}
                                    theme={theme}
                                    isDarkMode={isDarkMode}
                                    placeholder={values.country ? tx('Search county…') : tx('Pick a country first')}
                                    initialTitle={initialData?.county_title}
                                />
                            </FormRow>
                            <FormRow zIndex={40}>
                                <CustomTextField name="town" label={isKenya ? tx('Town / city') : tx('Town / city (optional)')} required={isKenya} placeholder={tx('e.g. Nairobi')} />
                                <CustomTextField name="road" label={tx('Road / street')} placeholder={tx('e.g. Chaka Road, Kilimani')} />
                            </FormRow>
                            <CustomTextField name="building" label={tx('Building / exact spot')} placeholder={tx('e.g. Hospihome, House 1')} />
                            <GpsButton
                                latitude={values.latitude}
                                longitude={values.longitude}
                                busy={isFetchingLocation}
                                onPress={() => captureLocation(setFieldValue)}
                                error={f.submitCount > 0 && typeof f.errors.latitude === 'string' ? f.errors.latitude : undefined}
                            />
                        </FormSection>

                        {/* New entities only: an existing entity's accounts are managed under Payout accounts. */}
                        {!isEdit ? <CollectionWalletField zIndex={31} /> : null}
                        {!isEdit && isKenya ? <EntityPayoutFields zIndex={30} required={PAYOUT_REQUIRED_TYPES.has(values.entity_type)} /> : null}

                        {isRetailWholesale ? (
                            <FormSection title={tx('Categories')} hint={tx('What the shop sells — used in the shopper directory.')} zIndex={categoriesOpen ? 100 : 20}>
                                <CustomMultiselectAutocompletePicker
                                    name="categories"
                                    label={tx('Categories')}
                                    options={categoryOptions}
                                    theme={theme}
                                    isDarkMode={isDarkMode}
                                    loading={categoriesLoading}
                                    placeholder={tx('Select categories…')}
                                    loadingPlaceholder={tx('Loading categories…')}
                                    noMatchText={tx('No categories match.')}
                                    onDropdownOpenChange={setCategoriesOpen}
                                />
                            </FormSection>
                        ) : null}
                    </AdminFormSheet>
                );
            }}
        </Formik>
    );
}

function GpsButton({ latitude, longitude, busy, onPress, error }: { latitude: number | null; longitude: number | null; busy: boolean; onPress: () => void; error?: string }) {
    const { theme, chipBg } = useListTokens();
    const set = latitude !== null && latitude !== undefined;
    const color = set ? C.strong : error ? C.danger : theme.primary;
    return (
        <View style={{ gap: 4 }}>
        <Pressable
            onPress={onPress}
            disabled={busy}
            accessibilityRole="button"
            accessibilityLabel={set ? tx('Recapture business location') : tx('Capture business location')}
            style={({ pressed }) => ({
                flexDirection: 'row',
                alignItems: 'center',
                gap: 12,
                borderRadius: 16,
                paddingHorizontal: 14,
                paddingVertical: 12,
                backgroundColor: set ? C.a(C.strong, 0.1) : chipBg,
                borderWidth: error && !set ? 1 : 0,
                borderColor: C.danger,
                opacity: busy ? 0.7 : pressed ? 0.85 : 1,
                ...webPointer,
            })}
        >
            <View className="w-10 h-10 rounded-xl items-center justify-center" style={{ backgroundColor: `${color}1a` }}>
                {busy ? <ActivityIndicator size="small" color={color} /> : <Ionicons name={set ? 'checkmark-circle' : 'locate-outline'} size={20} color={color} />}
            </View>
            <View className="flex-1 min-w-0">
                <Text style={{ color: set ? C.strong : theme.text, fontFamily: theme.font.bold, fontSize: 14.5 }}>
                    {busy ? tx('Getting location…') : set ? tx('Business location set') : tx('Capture business location *')}
                </Text>
                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13, marginTop: 1 }} numberOfLines={1}>
                    {set ? tx('{latitude}, {longitude} · tap to recapture', { latitude: Number(latitude).toFixed(5), longitude: Number(longitude).toFixed(5) }) : tx('Stand at the premises, then tap — used for deliveries and "near me".')}
                </Text>
            </View>
        </Pressable>
        {error && !set ? <Text style={{ color: C.danger, fontFamily: theme.font.medium, fontSize: 13 }}>{error}</Text> : null}
        </View>
    );
}
