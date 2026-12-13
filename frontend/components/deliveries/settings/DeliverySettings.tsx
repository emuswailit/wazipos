// components/deliveries/settings/DeliverySettings.tsx
//
// A seller's (or delivery company's) delivery setup, three tabs:
//   Delivery persons - own staff who deliver (an employee + mode + capacity)
//   Rates            - price per mode: base + per km + per kg (min fee, limits);
//                      buyers are quoted from these, and each leg is paid by them
//   WaziPOS providers - delivery companies and couriers whitelisted by WaziPOS
//                      admin (read-only: admin onboards them, their riders and
//                      vehicles); at dispatch you pick their available people
//                      near you, or your own people and fleet
//   Offices          - a courier's offices / collection points (where parcels are
//                      handed over and collected); delivery options route via the
//                      nearest ones, so each needs its GPS location
// Lists use the shared AdminListView; forms the shared AdminFormSheet.

import deliveriesApi, {
    apiError,
    isOk,
    MODE_LABELS,
    type DeliveryAgent,
    type DeliveryMode,
    type PlatformProvider,
    type DeliveryRate,
    type Office,
} from '@/api/deliveriesApi';
import {
    AdminFormSheet,
    AdminListView,
    ChoiceChips,
    FormSection,
    type AdminListConfig,
    type IconName,
} from '@/components/common/listScreen';
import type { PageSize } from '@/components/common/PaginationBar';
import CustomAutocompletePicker from '@/components/common/CustomAutocompletePicker';
import { CustomTextField } from '@/components/common/CustomTextField';
import { SwitchField } from '@/components/common/SwitchField';
import { useAlert } from '@/components/common/AlertProvider';
import { useAuth } from '@/context/AuthContext';
import { useEmployeesSync } from '@/context/EmployeesSyncContext';
import { useEntitiesSync } from '@/context/EntitiesSyncContext';
import { useFocusEffect } from 'expo-router';
import { Formik } from 'formik';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Platform, View } from 'react-native';
import { SheetButton } from '@/components/common/listScreen';
import * as Yup from 'yup';

import { useIsWide } from '@/components/common/listScreen/tokens';
import { getLocationOrExplain } from '@/utils/deviceLocation';
import { t as tx } from '@/utils/i18n';
type Tab = 'AGENTS' | 'RATES' | 'PARTNERS' | 'OFFICES';

const LOCAL_MODES: DeliveryMode[] = ['FOOT', 'BICYCLE', 'MOTORBIKE', 'CAR', 'VAN', 'TRUCK'];
const MODE_ICONS: Record<DeliveryMode, IconName> = {
    FOOT: 'walk-outline',
    BICYCLE: 'bicycle-outline',
    MOTORBIKE: 'speedometer-outline',
    CAR: 'car-outline',
    VAN: 'bus-outline',
    TRUCK: 'cube-outline',
    COURIER: 'airplane-outline',
};
const kes = (v: unknown) => `KES ${Number(v || 0).toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
const num = (v: unknown) => (v === '' || v === null || v === undefined ? null : Number(v));

/* ------------------------------------------------------------------ list configs */

const agentsConfig: AdminListConfig<DeliveryAgent> = {
    title: 'Delivery persons',
    noun: ['delivery person', 'delivery persons'],
    icon: 'bicycle-outline',
    searchPlaceholder: 'Search name, phone, vehicle…',
    addLabel: 'Add delivery person',
    emptyMessage: 'Add the staff who deliver orders, with how they travel.',
    keyOf: (a, i) => `${a.id}-${i}`,
    titleOf: (a) => a.name,
    subtitleOf: (a) => [MODE_LABELS[a.mode], a.vehicle_registration, a.phone].filter(Boolean).join(' · '),
    avatarOf: (a) => ({ label: a.name }),
    badgesOf: (a) => [
        { label: MODE_LABELS[a.mode], tone: 'info', icon: MODE_ICONS[a.mode] },
        a.is_active ? { label: tx('Active'), tone: 'success', icon: 'ellipse' } : { label: tx('Inactive'), tone: 'neutral' },
    ],
    primaryColumn: { label: 'Delivery person', flex: 2.4 },
    columns: [
        { key: 'mode', label: 'Travels by', flex: 1.3, render: (a) => MODE_LABELS[a.mode] },
        { key: 'cap', label: 'Max load', flex: 1, render: (a) => (a.max_weight_kg ? tx("{value} kg", { value: Number(a.max_weight_kg) }) : '—') },
        { key: 'phone', label: 'Phone', flex: 1.3, render: (a) => a.phone || '—' },
        { key: 'status', label: 'Status', flex: 1, render: (a) => (a.is_active ? 'Active' : 'Inactive') },
    ],
};

const ratesConfig: AdminListConfig<DeliveryRate> = {
    title: 'Delivery rates',
    noun: ['rate', 'rates'],
    icon: 'pricetags-outline',
    searchPlaceholder: 'Search mode…',
    addLabel: 'Add rate',
    emptyMessage: 'Set a price per way of travel. Buyers are quoted from these.',
    keyOf: (r, i) => `${r.id}-${i}`,
    titleOf: (r) => MODE_LABELS[r.mode],
    subtitleOf: (r) => tx("{value} + {value2}/km + {value3}/kg", { value: kes(r.base_fee), value2: kes(r.rate_per_km), value3: kes(r.rate_per_kg) }),
    avatarOf: (r) => ({ label: MODE_LABELS[r.mode] }),
    badgesOf: (r) => [r.is_active ? { label: tx('Active'), tone: 'success', icon: 'ellipse' } : { label: tx('Inactive'), tone: 'neutral' }],
    primaryColumn: { label: 'Way of travel', flex: 1.6 },
    columns: [
        { key: 'base', label: 'Base fee', flex: 1, align: 'right', render: (r) => kes(r.base_fee) },
        { key: 'km', label: 'Per km', flex: 1, align: 'right', render: (r) => kes(r.rate_per_km) },
        { key: 'kg', label: 'Per kg', flex: 1, align: 'right', render: (r) => kes(r.rate_per_kg) },
        { key: 'min', label: 'Minimum', flex: 1, align: 'right', render: (r) => kes(r.min_fee) },
        { key: 'limits', label: 'Limits', flex: 1.3, render: (r) => [r.max_distance_km ? `${Number(r.max_distance_km)} km` : '', r.max_weight_kg ? `${Number(r.max_weight_kg)} kg` : ''].filter(Boolean).join(' · ') || '—' },
    ],
};

const partnersConfig: AdminListConfig<PlatformProvider> = {
    title: 'WaziPOS delivery providers',
    noun: ['provider', 'providers'],
    icon: 'business-outline',
    searchPlaceholder: 'Search providers…',
    emptyMessage: 'No delivery companies or couriers are whitelisted yet. WaziPOS admin onboards them; use your own people and fleet meanwhile.',
    keyOf: (p, i) => `${p.id}-${i}`,
    titleOf: (p) => p.title,
    subtitleOf: (p) =>
        p.kind === 'COURIER'
            ? tx("Long-haul courier · {offices} office{value}", { offices: p.offices, value: p.offices === 1 ? '' : 's' })
            : tx("Delivery company · {agents_on_duty}/{agents} on duty · within {value} km", { agents_on_duty: p.agents_on_duty, agents: p.agents, value: Number(p.service_radius_km) }),
    avatarOf: (p) => ({ label: p.title }),
    badgesOf: (p) => [
        p.kind === 'COURIER' ? { label: tx('Courier'), tone: 'violet', icon: 'airplane-outline' } : { label: tx('Riders & drivers'), tone: 'info', icon: 'bicycle-outline' },
        { label: tx('Whitelisted'), tone: 'success', icon: 'shield-checkmark' },
    ],
    primaryColumn: { label: 'Provider', flex: 2.4 },
    columns: [
        { key: 'kind', label: 'Type', flex: 1.4, render: (p) => (p.kind === 'COURIER' ? 'Long-haul courier' : 'Delivery company') },
        { key: 'people', label: 'On duty', flex: 1, render: (p) => (p.kind === 'COURIER' ? tx("{offices} offices", { offices: p.offices }) : `${p.agents_on_duty} / ${p.agents}`) },
        { key: 'radius', label: 'Reach', flex: 1, render: (p) => (p.kind === 'COURIER' ? '—' : tx("{value} km", { value: Number(p.service_radius_km) })) },
    ],
};

const OFFICE_TYPES: { value: Office['point_type']; label: string; icon: IconName }[] = [
    { value: 'POST_OFFICE', label: 'Post office', icon: 'mail-outline' },
    { value: 'COURIER_DEPOT', label: 'Courier depot', icon: 'cube-outline' },
    { value: 'MTAANI_AGENT', label: 'Agent point', icon: 'storefront-outline' },
    { value: 'RETAILER_HUB', label: 'Pickup hub', icon: 'business-outline' },
    { value: 'OTHER', label: 'Other', icon: 'location-outline' },
];
const officeTypeLabel = (t: string) => OFFICE_TYPES.find((o) => o.value === t)?.label ?? t;

const officesConfig: AdminListConfig<Office> = {
    title: 'Offices',
    noun: ['office', 'offices'],
    icon: 'location-outline',
    searchPlaceholder: 'Search offices, county…',
    addLabel: 'Add office',
    emptyMessage: 'Couriers: add each office where parcels are handed over and collected, with its location.',
    keyOf: (o, i) => `${o.id}-${i}`,
    titleOf: (o) => o.title,
    subtitleOf: (o) => [officeTypeLabel(o.point_type), o.county_title, o.physical_address].filter(Boolean).join(' · '),
    avatarOf: (o) => ({ label: o.title }),
    badgesOf: (o) => [
        o.latitude != null ? { label: tx('Located'), tone: 'success', icon: 'location' } : { label: tx('No location'), tone: 'warning', icon: 'alert-circle' },
        o.is_active ? { label: tx('Active'), tone: 'success', icon: 'ellipse' } : { label: tx('Inactive'), tone: 'neutral' },
    ],
    primaryColumn: { label: 'Office', flex: 2.4 },
    columns: [
        { key: 'type', label: 'Kind', flex: 1.2, render: (o) => officeTypeLabel(o.point_type) },
        { key: 'county', label: 'County', flex: 1.2, render: (o) => o.county_title || '—' },
        { key: 'phone', label: 'Phone', flex: 1.2, render: (o) => o.phone_number || '—' },
        { key: 'status', label: 'Status', flex: 1, render: (o) => (o.is_active ? 'Active' : 'Inactive') },
    ],
};

/* ------------------------------------------------------------------ screen */

export default function DeliverySettings() {
    const isLarge = useIsWide();
    const alert = useAlert();

    const [tab, setTab] = useState<Tab>('AGENTS');
    const [agents, setAgents] = useState<DeliveryAgent[]>([]);
    const [rates, setRates] = useState<DeliveryRate[]>([]);
    const [partners, setPartners] = useState<PlatformProvider[]>([]);
    const [offices, setOffices] = useState<Office[]>([]);
    const [refreshing, setRefreshing] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const [query, setQuery] = useState('');
    const [page, setPage] = useState(1);
    const [pageSize, setPageSize] = useState<PageSize>(10);

    const [editing, setEditing] = useState<any | null>(null);
    const [formOpen, setFormOpen] = useState(false);
    const [saving, setSaving] = useState(false);
    const [formError, setFormError] = useState<string | null>(null);

    const load = useCallback(async () => {
        setRefreshing(true);
        setError(null);
        try {
            const [a, r, p, o]: any[] = await Promise.all([
                deliveriesApi.getDeliveryAgents(),
                deliveriesApi.getDeliveryRates(),
                deliveriesApi.getPlatformProviders(),
                deliveriesApi.getMyOffices(),
            ]);
            if (isOk(a)) setAgents(a.data.agents ?? []);
            if (isOk(r)) setRates(r.data.rates ?? []);
            if (isOk(p)) setPartners(p.data.providers ?? []);
            if (isOk(o)) setOffices(o.data.offices ?? []);
            const failed = [a, r, p, o].find((x) => !isOk(x));
            if (failed) setError(apiError(failed, tx("Could not load delivery settings.")));
        } catch (e: any) {
            setError(e?.message || tx('Could not reach the server.'));
        } finally {
            setRefreshing(false);
        }
    }, []);

    useFocusEffect(
        useCallback(() => {
            void load();
        }, [load]),
    );
    useEffect(() => {
        setQuery('');
        setPage(1);
    }, [tab]);

    const source: any[] = tab === 'AGENTS' ? agents : tab === 'RATES' ? rates : tab === 'PARTNERS' ? partners : offices;
    const config: AdminListConfig<any> =
        tab === 'AGENTS' ? agentsConfig : tab === 'RATES' ? ratesConfig : tab === 'PARTNERS' ? partnersConfig : officesConfig;
    const filtered = useMemo(() => {
        const q = query.trim().toLowerCase();
        if (!q) return source;
        return source.filter((x) => [config.titleOf(x), config.subtitleOf?.(x)].filter(Boolean).join(' ').toLowerCase().includes(q));
    }, [source, query, config]);

    const totalItems = filtered.length;
    const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
    const pageStart = (Math.min(page, totalPages) - 1) * pageSize;
    const pageEnd = Math.min(pageStart + pageSize, totalItems);

    const openForm = (item: any | null) => {
        setEditing(item);
        setFormError(null);
        setFormOpen(true);
    };

    const save = async (details: Record<string, any>) => {
        setSaving(true);
        setFormError(null);
        try {
            const body = editing ? { ...details, id: editing.id } : details;
            const res: any =
                tab === 'AGENTS'
                    ? await deliveriesApi.saveDeliveryAgent(body)
                    : tab === 'RATES'
                        ? await deliveriesApi.saveDeliveryRate(body)
                        : await deliveriesApi.saveOffice(body);
            if (isOk(res)) {
                setFormOpen(false);
                setEditing(null);
                alert(tx('Saved'), tx('Delivery settings updated.'), undefined, 'success');
                void load();
            } else setFormError(apiError(res, tx("Could not save.")));
        } catch (e: any) {
            setFormError(e?.message || 'Could not reach the server.');
        } finally {
            setSaving(false);
        }
    };

    const formProps = { visible: formOpen, onClose: () => !saving && setFormOpen(false), initial: editing, saving, error: formError, onSave: save };

    return (
        <View style={{ flex: 1 }}>
            <AdminListView<any, Tab>
                variant={isLarge ? 'web' : 'mobile'}
                config={config}
                query={query}
                setQuery={setQuery}
                onRefresh={load}
                refreshing={refreshing}
                sourceLabel={error ? tx('Not loaded') : tx('Server')}
                sourceTone={error ? 'none' : 'server'}
                error={error}
                items={filtered.slice(pageStart, pageEnd)}
                allItems={filtered}
                onOpenCreate={tab === 'PARTNERS' ? undefined : () => openForm(null)}
                onPressItem={tab === 'PARTNERS' ? () => undefined : openForm}
                onEditItem={tab === 'PARTNERS' ? undefined : openForm}
                stats={[
                    { label: tx('Delivery persons'), value: String(agents.filter((a) => a.is_active).length) },
                    { label: tx('Rates'), value: String(rates.filter((r) => r.is_active).length) },
                    { label: tx('WaziPOS providers'), value: String(partners.length) },
                ]}
                filters={{
                    options: [
                        { key: 'AGENTS', label: tx('Delivery persons'), icon: 'bicycle-outline', count: agents.length },
                        { key: 'RATES', label: tx('Rates'), icon: 'pricetags-outline', count: rates.length },
                        { key: 'PARTNERS', label: tx('WaziPOS providers'), icon: 'shield-checkmark-outline', count: partners.length },
                        { key: 'OFFICES', label: tx('Offices'), icon: 'location-outline', count: offices.length },
                    ],
                    value: tab,
                    onChange: setTab,
                    allKey: 'AGENTS',
                }}
                page={Math.min(page, totalPages)}
                pageSize={pageSize}
                totalItems={totalItems}
                totalPages={totalPages}
                pageStart={pageStart}
                pageEnd={pageEnd}
                onPrev={() => setPage((p) => Math.max(1, p - 1))}
                onNext={() => setPage((p) => Math.min(totalPages, p + 1))}
                onPageSizeChange={(size) => {
                    setPageSize(size);
                    setPage(1);
                }}
            />
            {tab === 'AGENTS' ? (
                <AgentForm {...formProps} />
            ) : tab === 'RATES' ? (
                <RateForm {...formProps} takenModes={rates.map((r) => r.mode)} />
            ) : tab === 'PARTNERS' ? null : (
                <OfficeForm {...formProps} />
            )}
        </View>
    );
}

/* ------------------------------------------------------------------ forms */

export interface FormProps<T> {
    visible: boolean;
    onClose: () => void;
    initial: T | null;
    saving: boolean;
    error: string | null;
    onSave: (details: Record<string, any>) => Promise<void>;
}

const modeOptions = (modes: DeliveryMode[]) => modes.map((m) => ({ value: m, label: MODE_LABELS[m], icon: MODE_ICONS[m] }));

/** Add / edit a delivery person (one of our employees). Also used by the courier dashboard. */
export function AgentForm({ visible, onClose, initial, saving, error, onSave }: FormProps<DeliveryAgent>) {
    const { theme, isDarkMode } = useAuth();
    const { employeesList, forceEmployeesRefresh } = useEmployeesSync();
    useEffect(() => {
        if (visible && employeesList.length === 0) void forceEmployeesRefresh();
    }, [visible, employeesList.length, forceEmployeesRefresh]);
    const employeeOptions = useMemo(
        () => employeesList.filter((e) => e.user_id).map((e) => ({ id: String(e.user_id), title: e.title || tx('Employee') })),
        [employeesList],
    );
    /** The employee's phone on file (pre-fills the delivery person's phone; still editable). */
    const phoneOf = (userId: string) => {
        const e: any = employeesList.find((x) => String(x.user_id) === String(userId));
        const p = String(e?.phone ?? '').trim();
        return p && p !== 'None' ? p : '';
    };

    return (
        <Formik
            key={`${visible}-${initial?.id ?? 'new'}`}
            enableReinitialize
            initialValues={{
                user: initial?.user ?? '',
                mode: (initial?.mode ?? 'MOTORBIKE') as DeliveryMode,
                max_weight_kg: initial?.max_weight_kg ? String(Number(initial.max_weight_kg)) : '',
                vehicle_registration: initial?.vehicle_registration ?? '',
                phone: initial?.phone ?? '',
                is_active: initial?.is_active ?? true,
            }}
            validationSchema={Yup.object({ user: Yup.string().required(tx("Pick the employee who delivers")) })}
            onSubmit={(v) =>
                onSave({
                    ...(initial ? {} : { user: v.user }),
                    mode: v.mode,
                    max_weight_kg: num(v.max_weight_kg),
                    vehicle_registration: v.vehicle_registration.trim() || null,
                    phone: v.phone.trim() || null,
                    is_active: v.is_active,
                })
            }
        >
            {(f) => (
                <AdminFormSheet
                    visible={visible}
                    onClose={onClose}
                    title={initial ? tx('Edit delivery person') : tx('New delivery person')}
                    subtitle={initial?.name ?? tx('One of your employees who delivers')}
                    icon="bicycle-outline"
                    submitLabel={initial ? tx('Save changes') : tx('Add')}
                    submitting={saving}
                    error={error}
                    onSubmit={() => f.handleSubmit()}
                >
                    <FormSection title={tx('Who')} zIndex={20}>
                        {initial ? (
                            <CustomTextField label={tx('Employee')} value={initial.name} editable={false} />
                        ) : (
                            <CustomAutocompletePicker
                                name="user"
                                label={tx('Employee')}
                                options={employeeOptions}
                                theme={theme}
                                isDarkMode={isDarkMode}
                                placeholder={tx('Search employees…')}
                                emptyText={tx('No employees yet. Add the person under Employees first.')}
                                // The list opens inline so it never covers the Phone field below.
                                inline
                                onAfterSelect={(id) => {
                                    if (!f.values.phone.trim()) f.setFieldValue('phone', phoneOf(id));
                                }}
                            />
                        )}
                        <CustomTextField
                            name="phone"
                            label={tx('Phone')}
                            placeholder="e.g. 0712345678"
                            keyboardType="phone-pad"
                            inputMode="tel"
                            autoComplete="tel"
                            editable
                            hint={tx('Customers and your team call this number about deliveries.')}
                        />
                    </FormSection>
                    <FormSection title={tx('How they travel')} hint={tx('Delivery options offer this mode; it is priced by your rate for it.')}>
                        <ChoiceChips<DeliveryMode> options={modeOptions(LOCAL_MODES)} value={f.values.mode} onChange={(m) => f.setFieldValue('mode', m)} />
                        <CustomTextField name="max_weight_kg" label={tx('Most they can carry (kg)')} placeholder={tx('Optional')} keyboardType="decimal-pad" />
                        <CustomTextField name="vehicle_registration" label={tx('Vehicle registration')} placeholder={tx('Optional')} autoCapitalize="characters" />
                        <SwitchField name="is_active" label={tx('Active')} hint={tx('Only active delivery persons can be offered and assigned.')} />
                    </FormSection>
                </AdminFormSheet>
            )}
        </Formik>
    );
}

function RateForm({ visible, onClose, initial, saving, error, onSave, takenModes }: FormProps<DeliveryRate> & { takenModes: DeliveryMode[] }) {
    const free = [...LOCAL_MODES, 'COURIER' as DeliveryMode].filter((m) => m === initial?.mode || !takenModes.includes(m));
    const money = Yup.number().typeError('Enter a number').min(0, "Can't be negative");
    return (
        <Formik
            key={`${visible}-${initial?.id ?? 'new'}`}
            enableReinitialize
            initialValues={{
                mode: (initial?.mode ?? free[0] ?? 'MOTORBIKE') as DeliveryMode,
                base_fee: initial ? String(Number(initial.base_fee)) : '',
                rate_per_km: initial ? String(Number(initial.rate_per_km)) : '',
                rate_per_kg: initial ? String(Number(initial.rate_per_kg)) : '0',
                min_fee: initial ? String(Number(initial.min_fee)) : '0',
                value_percent: initial?.value_percent ? String(Number(initial.value_percent)) : '0',
                max_distance_km: initial?.max_distance_km ? String(Number(initial.max_distance_km)) : '',
                max_weight_kg: initial?.max_weight_kg ? String(Number(initial.max_weight_kg)) : '',
                is_active: initial?.is_active ?? true,
            }}
            validationSchema={Yup.object({
                base_fee: money.required(tx("Enter the base fee")),
                rate_per_km: money.required(tx("Enter the price per km")),
                rate_per_kg: money,
                min_fee: money,
            })}
            onSubmit={(v) =>
                onSave({
                    mode: v.mode,
                    base_fee: num(v.base_fee),
                    rate_per_km: num(v.rate_per_km),
                    rate_per_kg: num(v.rate_per_kg) ?? 0,
                    min_fee: num(v.min_fee) ?? 0,
                    value_percent: num(v.value_percent) ?? 0,
                    max_distance_km: num(v.max_distance_km),
                    max_weight_kg: num(v.max_weight_kg),
                    is_active: v.is_active,
                })
            }
        >
            {(f) => (
                <AdminFormSheet
                    visible={visible}
                    onClose={onClose}
                    title={initial ? tx('Edit {value} rate', { value: MODE_LABELS[initial.mode].toLowerCase() }) : tx('New delivery rate')}
                    subtitle={tx('cost = base fee + per km × distance + per kg × weight (never below the minimum)')}
                    icon="pricetags-outline"
                    submitLabel={initial ? tx('Save changes') : tx('Add rate')}
                    submitting={saving}
                    error={error}
                    onSubmit={() => f.handleSubmit()}
                >
                    <FormSection title={tx('Way of travel')} hint={tx('Courier: what a long-haul leg costs when you are the courier.')}>
                        <ChoiceChips<DeliveryMode>
                            options={modeOptions(initial ? [initial.mode] : free)}
                            value={f.values.mode}
                            onChange={(m) => f.setFieldValue('mode', m)}
                        />
                    </FormSection>
                    <FormSection title={tx('Price (KES)')}>
                        <CustomTextField name="base_fee" label={tx('Base fee')} required keyboardType="decimal-pad" placeholder="e.g. 100" />
                        <CustomTextField name="rate_per_km" label={tx('Per km')} required keyboardType="decimal-pad" placeholder="e.g. 40" />
                        <CustomTextField name="rate_per_kg" label={tx('Per kg')} keyboardType="decimal-pad" placeholder="e.g. 20" />
                        <CustomTextField name="min_fee" label={tx('Minimum fee')} keyboardType="decimal-pad" placeholder="e.g. 150" />
                        <CustomTextField name="value_percent" label={tx('% of goods\' value (insurance)')} keyboardType="decimal-pad" placeholder="e.g. 1" hint={tx('Added to every delivery: this percent of what the goods are worth.')} />
                    </FormSection>
                    <FormSection title={tx('Limits')} hint={tx('Leave blank for no limit. Options beyond a limit aren\'t offered.')}>
                        <CustomTextField name="max_distance_km" label={tx('Furthest (km)')} keyboardType="decimal-pad" placeholder={tx('Optional')} />
                        <CustomTextField name="max_weight_kg" label={tx('Heaviest (kg)')} keyboardType="decimal-pad" placeholder={tx('Optional')} />
                        <SwitchField name="is_active" label={tx('Active')} />
                    </FormSection>
                </AdminFormSheet>
            )}
        </Formik>
    );
}

function OfficeForm({ visible, onClose, initial, saving, error, onSave }: FormProps<Office>) {
    const { theme, isDarkMode } = useAuth();
    const { countiesRaw } = useEntitiesSync();
    const [locating, setLocating] = useState(false);
    const countyOptions = useMemo(() => (countiesRaw ?? []).map((c) => ({ id: String(c.id), title: c.title })), [countiesRaw]);

    const coord = Yup.number().typeError('Enter a number');
    return (
        <Formik
            key={`${visible}-${initial?.id ?? 'new'}`}
            enableReinitialize
            initialValues={{
                title: initial?.title ?? '',
                point_type: (initial?.point_type ?? 'POST_OFFICE') as Office['point_type'],
                county: initial?.county ?? '',
                code: initial?.code ?? '',
                physical_address: initial?.physical_address ?? '',
                landmark: initial?.landmark ?? '',
                phone_number: initial?.phone_number ?? '',
                latitude: initial?.latitude != null ? String(initial.latitude) : '',
                longitude: initial?.longitude != null ? String(initial.longitude) : '',
                is_active: initial?.is_active ?? true,
            }}
            validationSchema={Yup.object({
                title: Yup.string().trim().required(tx("Enter the office name")),
                county: Yup.string().required(tx("Pick the county")),
                latitude: coord.required(tx("Set the location")).min(-90).max(90),
                longitude: coord.required(tx("Set the location")).min(-180).max(180),
            })}
            onSubmit={(v) =>
                onSave({
                    title: v.title.trim(),
                    point_type: v.point_type,
                    county: v.county,
                    code: v.code.trim(),
                    physical_address: v.physical_address.trim(),
                    landmark: v.landmark.trim(),
                    phone_number: v.phone_number.trim(),
                    latitude: Number(v.latitude),
                    longitude: Number(v.longitude),
                    is_active: v.is_active,
                })
            }
        >
            {(f) => {
                // Capture the device's position (stand at the office when you do this).
                const useHere = async () => {
                    setLocating(true);
                    try {
                        const c = await getLocationOrExplain({ purpose: 'set the office location', accuracy: 'high' }, tx("Set office location"));
                        if (c) {
                            f.setFieldValue('latitude', String(c.latitude));
                            f.setFieldValue('longitude', String(c.longitude));
                        }
                    } finally {
                        setLocating(false);
                    }
                };
                return (
                    <AdminFormSheet
                        visible={visible}
                        onClose={onClose}
                        title={initial ? tx('Edit office') : tx('New office')}
                        subtitle={initial?.title ?? tx('Where parcels are handed over and collected')}
                        icon="location-outline"
                        submitLabel={initial ? tx('Save changes') : tx('Add office')}
                        submitting={saving}
                        error={error}
                        onSubmit={() => f.handleSubmit()}
                    >
                        <FormSection title={tx('Office')} zIndex={20}>
                            <CustomTextField name="title" label={tx('Name')} required placeholder={tx('e.g. Nakuru Post Office')} />
                            <ChoiceChips<Office['point_type']> label={tx('Kind')} options={OFFICE_TYPES} value={f.values.point_type} onChange={(t) => f.setFieldValue('point_type', t)} />
                            <CustomAutocompletePicker
                                name="county"
                                label={tx('County')}
                                options={countyOptions}
                                theme={theme}
                                isDarkMode={isDarkMode}
                                placeholder={tx('Search counties…')}
                                initialTitle={initial?.county_title ?? undefined}
                            />
                            <CustomTextField name="code" label={tx('Postal / office code')} placeholder={tx('Optional, e.g. 20100')} />
                        </FormSection>
                        <FormSection title={tx('Location')} hint={tx('Delivery options route parcels through the nearest offices, so this must be accurate.')}>
                            <SheetButton label={tx('Use my current location')} variant="secondary" icon="locate-outline" onPress={useHere} loading={locating} loadingLabel={tx('Locating…')} grow />
                            <CustomTextField name="latitude" label={tx('Latitude')} required keyboardType="numbers-and-punctuation" placeholder="-1.2921" />
                            <CustomTextField name="longitude" label={tx('Longitude')} required keyboardType="numbers-and-punctuation" placeholder="36.8219" />
                            <CustomTextField name="physical_address" label={tx('Address')} placeholder={tx('Optional')} />
                            <CustomTextField name="landmark" label={tx('Landmark')} placeholder={tx('Optional')} />
                            <CustomTextField name="phone_number" label={tx('Phone')} keyboardType="phone-pad" placeholder={tx('Optional')} />
                            <SwitchField name="is_active" label={tx('Active')} hint={tx('Inactive offices aren\'t used for new deliveries.')} />
                        </FormSection>
                    </AdminFormSheet>
                );
            }}
        </Formik>
    );
}
