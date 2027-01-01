// components/wifi/WifiManager.tsx
//
// Wi-Fi hotspot business (entity type InternetServiceProvider). One component, one
// route per model (app/(hotspots)/wifiRouters, wifiTarrifs, wifiSubscriptions,
// wifiPayments). Routers and packages: add / edit / delete. Subscriptions and
// payments come from customers paying for packages: view only.
//   Routers        hotspots (IP, NAS id, brand / model, contact) — add / edit / switch off
//   Packages       what customers buy: price for a length of time on a router
//   Subscriptions  who is connected, until when
//   Payments       mobile money payments for packages
// Shared list kit (cards on phones, table on wide screens), details beside the
// list on wide screens, each list kept on the device for offline viewing.

import { C } from '@/utils/looks';
import { apiError, isOk } from '@/api/deliveriesApi';
import wifiApi, { DURATION_LABELS, lengthLabel, type Duration, type WifiPayment, type WifiRouter, type WifiSubscription, type WifiTariff } from '@/api/wifiApi';
import { useAlert } from '@/components/common/AlertProvider';
import { CustomTextField } from '@/components/common/CustomTextField';
import {
    AdminFormSheet,
    AdminListView,
    ChoiceChips,
    ConfigDetailsSheet,
    DetailsDock,
    formatDateTime,
    FormRow,
    FormSection,
    SheetButton,
    type AdminListConfig,
    type BadgeTone,
} from '@/components/common/listScreen';
import { SelectDropdown } from '@/components/common/SelectDropdown';
import { SwitchField } from '@/components/common/SwitchField';
import { useCachedList, usePaged } from '@/hooks/useCachedList';
import { useWifiPaymentsLive } from '@/hooks/useWifiPaymentsLive';
import { Formik } from 'formik';
import React, { useMemo, useState } from 'react';
import { View } from 'react-native';
import * as Yup from 'yup';

import { useListVariant } from '@/components/common/listScreen/tokens';
import { t as tx } from '@/utils/i18n';
export type WifiTab = 'ROUTERS' | 'PACKAGES' | 'SUBSCRIPTIONS' | 'PAYMENTS';
type Tab = WifiTab;

const kes = (v: unknown) => `KES ${Number(v || 0).toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
const on = (v?: string) => String(v ?? 'true').toLowerCase() === 'true';
const when = (v?: string | null) => (v ? formatDateTime(v) : '—');
const rows = (d: any) => (Array.isArray(d) ? d : d?.results ?? []);

const PAY_TONE: Record<string, BadgeTone> = { SUCCESS: 'success', PENDING: 'warning', FAILED: 'danger', CANCELLED: 'neutral' };
const PAY_LABEL: Record<string, string> = { SUCCESS: 'Received', PENDING: 'Pending', FAILED: 'Failed', CANCELLED: 'Cancelled' };
// The owner's share of a paid package, on its way to the business's payout account.
// Payout stage from the server (wifi/payments.payout_stage): the ledger status plus
// BELOW_MINIMUM (under JamboPay's KES 10, never sent automatically) and SENDING (handed over, no reference yet).
const PAYOUT_TONE: Record<string, BadgeTone> = {
    PAID: 'success', PROCESSING: 'info', SENDING: 'info', DUE: 'info', NO_ACCOUNT: 'warning', BELOW_MINIMUM: 'warning', FAILED: 'danger',
};
const PAYOUT_LABEL: Record<string, string> = {
    PAID: 'Paid out', PROCESSING: 'Paying out', SENDING: 'Sending payout', DUE: 'Payout queued', NO_ACCOUNT: 'Add payout account',
    BELOW_MINIMUM: 'Below KES 10 minimum', FAILED: 'Payout failed',
};
const shortWhen = (iso: string) => new Date(iso).toLocaleString('en-KE', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
/** The owner has the money: paid straight into the business wallet, or (older payments) paid out. */
const isWithOwner = (p: WifiPayment) => p.status === 'SUCCESS' && (!!p.paid_direct || p.payout?.status === 'PAID');
type PayFilter = 'ALL' | 'SUCCESS' | 'PENDING' | 'FAILED' | 'PAID_OUT' | 'NOT_PAID_OUT';
const PAY_FILTERS: { key: PayFilter; label: string; test: (p: WifiPayment) => boolean }[] = [
    { key: 'ALL', label: 'All', test: () => true },
    { key: 'SUCCESS', label: 'Received', test: (p) => p.status === 'SUCCESS' },
    { key: 'PENDING', label: 'Pending', test: (p) => p.status === 'PENDING' },
    { key: 'FAILED', label: 'Failed', test: (p) => p.status === 'FAILED' || p.status === 'CANCELLED' },
    { key: 'PAID_OUT', label: 'Paid to you', test: (p) => isWithOwner(p) },
    { key: 'NOT_PAID_OUT', label: 'Not paid out', test: (p) => p.status === 'SUCCESS' && !isWithOwner(p) },
];
const stageOf = (po: NonNullable<WifiPayment['payout']>) => po.stage || po.status;
const payoutLabel = (po: NonNullable<WifiPayment['payout']>) => PAYOUT_LABEL[stageOf(po)] ?? po.status_label;
const payoutText = (p: WifiPayment) => {
    if (p.paid_direct && p.status === 'SUCCESS') return tx('In your business wallet');
    if (!p.payout) return p.status === 'SUCCESS' ? tx('Not paid out yet') : '—';
    const st = stageOf(p.payout);
    const paidAt = st === 'PAID' && p.payout.paid_at ? ` · ${shortWhen(p.payout.paid_at)}` : '';
    // In flight: what JamboPay itself last said (e.g. "JamboPay: PENDING").
    const jp = (st === 'PROCESSING' || st === 'SENDING') && p.payout.note?.startsWith('JamboPay:') ? ` · ${p.payout.note}` : '';
    return ['PAID', 'PROCESSING', 'SENDING', 'DUE', 'BELOW_MINIMUM'].includes(st) ? `${payoutLabel(p.payout)} · ${kes(p.payout.amount)}${paidAt}${jp}` : payoutLabel(p.payout);
};

const routersConfig: AdminListConfig<WifiRouter> = {
    title: 'Routers',
    noun: ['router', 'routers'],
    icon: 'wifi-outline',
    searchPlaceholder: 'Search name, IP, NAS id…',
    addLabel: 'Add router',
    emptyMessage: 'Add the routers (hotspots) customers connect to.',
    keyOf: (r) => r.id,
    titleOf: (r) => r.title,
    subtitleOf: (r) => [r.router_ip, r.brand && `${r.brand} ${r.model ?? ''}`.trim()].filter(Boolean).join(' · '),
    avatarOf: () => ({ icon: 'wifi-outline' }),
    badgesOf: (r) => [on(r.is_active) ? { label: tx('Online'), tone: 'success' } : { label: tx('Off'), tone: 'neutral' }],
    metaOf: (r) => (r.nas_id ? `NAS ${r.nas_id}` : null),
    metaIcon: 'hardware-chip-outline',
    primaryColumn: { label: 'Router', flex: 1.8 },
    columns: [
        { key: 'ip', label: 'IP address', flex: 1.1, render: (r) => r.router_ip || '—' },
        { key: 'nas', label: 'NAS id', flex: 1, render: (r) => r.nas_id || '—' },
        { key: 'device', label: 'Device', flex: 1.3, render: (r) => `${r.brand ?? ''} ${r.model ?? ''}`.trim() || '—' },
        { key: 'contact', label: 'Contact', flex: 1, render: (r) => r.contact || '—' },
        { key: 'status', label: 'Status', flex: 0.7, render: (r) => (on(r.is_active) ? 'Online' : 'Off') },
    ],
};

const packagesConfig: AdminListConfig<WifiTariff> = {
    title: 'Packages',
    noun: ['package', 'packages'],
    icon: 'pricetags-outline',
    searchPlaceholder: 'Search packages…',
    addLabel: 'Add package',
    emptyMessage: 'Add what customers can buy, e.g. 1 hour for KES 20 or 1 day for KES 50.',
    keyOf: (t) => t.id,
    titleOf: (t) => t.title,
    subtitleOf: (t) => [lengthLabel(t), t.router_title].filter(Boolean).join(' · '),
    avatarOf: () => ({ icon: 'time-outline' }),
    badgesOf: (t) => [on(t.is_active) ? { label: tx('On sale'), tone: 'success' } : { label: tx('Off'), tone: 'neutral' }],
    metricOf: (t) => ({ value: kes(t.price), label: `for ${lengthLabel(t)}` }),
    primaryColumn: { label: 'Package', flex: 1.6 },
    columns: [
        { key: 'length', label: 'Time', flex: 1, render: lengthLabel },
        { key: 'router', label: 'Router', flex: 1.3, render: (t) => t.router_title || 'Any' },
        { key: 'status', label: 'Status', flex: 0.8, render: (t) => (on(t.is_active) ? 'On sale' : 'Off') },
        { key: 'price', label: 'Price', flex: 0.9, align: 'right', render: (t) => kes(t.price) },
    ],
};

const subsConfig: AdminListConfig<WifiSubscription> = {
    title: 'Subscriptions',
    noun: ['subscription', 'subscriptions'],
    icon: 'people-outline',
    searchPlaceholder: 'Search device, username…',
    emptyMessage: 'Customers appear here when they pay for a package.',
    keyOf: (s) => s.id,
    titleOf: (s) => s.username || s.mac_address || 'Device',
    subtitleOf: (s) => [s.mac_address, `until ${when(s.valid_to)}`].filter(Boolean).join(' · '),
    avatarOf: () => ({ icon: 'phone-portrait-outline' }),
    badgesOf: (s) => [on(s.is_active) ? { label: tx('Connected'), tone: 'success' } : { label: tx('Expired'), tone: 'neutral' }],
    metaOf: (s) => tx("From {value}", { value: when(s.valid_from) }),
    metaIcon: 'time-outline',
    primaryColumn: { label: 'Customer', flex: 1.6 },
    columns: [
        { key: 'mac', label: 'Device (MAC)', flex: 1.4, render: (s) => s.mac_address || '—' },
        { key: 'from', label: 'From', flex: 1.2, render: (s) => when(s.valid_from) },
        { key: 'to', label: 'Until', flex: 1.2, render: (s) => when(s.valid_to) },
        { key: 'status', label: 'Status', flex: 0.8, render: (s) => (on(s.is_active) ? 'Connected' : 'Expired') },
    ],
};

const paymentsConfig: AdminListConfig<WifiPayment> = {
    title: 'Payments',
    noun: ['payment', 'payments'],
    icon: 'wallet-outline',
    searchPlaceholder: 'Package or account',
    emptyMessage: 'Customers’ package payments appear here.',
    keyOf: (p) => p.id,
    titleOf: (p) => p.tariff_title || 'Package',
    subtitleOf: (p) => [p.mac_address, p.provider_reference_number || p.reference_number].filter(Boolean).join(' · '),
    avatarOf: () => ({ icon: 'phone-portrait-outline' }),
    badgesOf: (p) => [
        { label: PAY_LABEL[p.status] ?? p.status, tone: PAY_TONE[p.status] ?? 'neutral' },
        ...(p.status === 'SUCCESS' && p.connected === false ? [{ label: tx('Not connected yet'), tone: 'warning' as BadgeTone }] : []),
        ...(p.payout ? [{ label: payoutLabel(p.payout), tone: PAYOUT_TONE[stageOf(p.payout)] ?? ('neutral' as BadgeTone) }] : []),
    ],
    metaOf: (p) => when(p.created),
    metaIcon: 'time-outline',
    metricOf: (p) => ({ value: kes(p.amount), label: p.telco || tx('Mobile money'), color: p.status === 'SUCCESS' ? C.strong : undefined }),
    primaryColumn: { label: 'Package', flex: 1.4 },
    columns: [
        { key: 'device', label: 'Device', flex: 1.1, render: (p) => p.mac_address || '—' },
        { key: 'ref', label: 'Reference', flex: 1.3, render: (p) => p.provider_reference_number || p.reference_number || '—' },
        { key: 'status', label: 'Status', flex: 0.8, render: (p) => PAY_LABEL[p.status] ?? p.status },
        { key: 'payout', label: 'Payout', flex: 1.2, render: payoutText },
        { key: 'when', label: 'When', flex: 1.2, render: (p) => when(p.created) },
        { key: 'amount', label: 'Amount', flex: 0.9, align: 'right', render: (p) => kes(p.amount) },
    ],
};

export default function WifiManager({ tab }: { tab: Tab }) {
    const alert = useAlert();
    const listVariant = useListVariant();
    const [query, setQuery] = useState('');
    const [viewing, setViewing] = useState<any | null>(null);
    const [editing, setEditing] = useState<any | null>(null);
    const [formOpen, setFormOpen] = useState(false);
    const [saving, setSaving] = useState(false);
    const [formError, setFormError] = useState<string | null>(null);
    const [rechecking, setRechecking] = useState(false);

    // Only what this screen needs: its own list, plus routers (for packages) or packages (for subscriptions / payments).
    const routers = useCachedList<WifiRouter>({ key: 'wifi_routers', fetch: wifiApi.routers, pick: rows, enabled: tab === 'ROUTERS' || tab === 'PACKAGES' });
    const tariffs = useCachedList<WifiTariff>({ key: 'wifi_tariffs', fetch: wifiApi.tariffs, pick: rows, enabled: tab !== 'ROUTERS' });
    const subs = useCachedList<WifiSubscription>({ key: 'wifi_subscriptions', fetch: wifiApi.subscriptions, pick: rows, pollMs: 60000, enabled: tab === 'SUBSCRIPTIONS' });
    const paysCached = useCachedList<WifiPayment>({ key: 'wifi_payments', fetch: wifiApi.payments, pick: rows, pollMs: 60000, enabled: tab === 'PAYMENTS' });
    // Live: every status, connection and payout change is pushed (ws/wifi/payments/).
    const paysLive = useWifiPaymentsLive(paysCached.items, tab === 'PAYMENTS');
    const pays = { ...paysCached, items: paysLive.items };

    /** Ask the server to confirm a payment, connect the device and queue the owner's payout now. */
    const recheck = async (p: WifiPayment) => {
        setRechecking(true);
        try {
            const res: any = await wifiApi.recheckPayment(p.id).catch(() => null);
            if (res?.ok && String(res.data?.response_code) === '0') {
                const fresh: WifiPayment = res.data.payment;
                setViewing(fresh);
                const po = fresh.payout;
                alert(
                    tx('Payment checked'),
                    fresh.status !== 'SUCCESS'
                        ? tx('Status: {value}.', { value: PAY_LABEL[fresh.status] ?? fresh.status })
                        : fresh.paid_direct
                          ? tx('Paid. The money is in your business wallet.')
                        : !po
                          ? tx('Paid, but the payout could not be queued. Check the server log for [wifi-payout].')
                          : stageOf(po) === 'NO_ACCOUNT'
                            ? tx('Paid. Add an active payout account for this business — the payout is sent as soon as you do.')
                            : stageOf(po) === 'BELOW_MINIMUM'
                              ? tx('Received {amount}, below JamboPay\'s KES {number} minimum payout, so it can\'t be sent automatically. Pay it by hand, or it waits.', { amount: kes(po.amount), number: Number(po.min_payout || 10) })
                              : stageOf(po) === 'PAID'
                                ? tx('Paid out {amount}{value}{value2}.', { amount: kes(po.amount), value: po.account ? ` to ${po.account}` : '', value2: po.psp_reference ? ` (ref ${po.psp_reference})` : '' })
                                : tx('Payout {payoutLabel}: {amount}{value}.{value2}', { payoutLabel: payoutLabel(po).toLowerCase(), amount: kes(po.amount), value: po.account ? ` to ${po.account}` : '', value2: po.note ? ` ${po.note}` : '' }),
                );
                void paysCached.refresh();
            } else {
                alert(tx('Could not check the payment'), apiError(res, 'Please try again.'));
            }
        } finally {
            setRechecking(false);
        }
    };

    const list: any = tab === 'ROUTERS' ? routers : tab === 'PACKAGES' ? tariffs : tab === 'SUBSCRIPTIONS' ? subs : pays;
    const config: AdminListConfig<any> = tab === 'ROUTERS' ? routersConfig : tab === 'PACKAGES' ? packagesConfig : tab === 'SUBSCRIPTIONS' ? subsConfig : paymentsConfig;

    // Payments: filter by payment / payout status (filters sheet on phones, chips on web).
    const [payFilter, setPayFilter] = useState<PayFilter>('ALL');
    const payFilterOptions = useMemo(
        () =>
            tab === 'PAYMENTS'
                ? PAY_FILTERS.map((f) => ({ key: f.key, label: f.label, count: f.key === 'ALL' ? pays.items.length : pays.items.filter(f.test).length }))
                : [],
        [tab, pays.items],
    );

    const filtered = useMemo(() => {
        const q = query.trim().toLowerCase();
        let items: any[] = list.items;
        if (tab === 'PAYMENTS' && payFilter !== 'ALL') {
            const f = PAY_FILTERS.find((x) => x.key === payFilter);
            if (f) items = items.filter(f.test);
        }
        return q ? items.filter((x) => [config.titleOf(x), config.subtitleOf?.(x)].filter(Boolean).join(' ').toLowerCase().includes(q)) : items;
    }, [list.items, query, config, tab, payFilter]);
    const paged = usePaged(filtered, `${tab}|${query}|${payFilter}`);

    // Payments and the subscriptions they create come from customers: view only.
    const readOnly = tab === 'SUBSCRIPTIONS' || tab === 'PAYMENTS';
    const editable = (_x?: any | null) => !readOnly;
    const openForm = (item: any | null) => {
        if (!list.isOnline) return alert(tx('You’re offline'), tx('Changes need an internet connection.'));
        setViewing(null);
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
                tab === 'ROUTERS'
                    ? await (editing ? wifiApi.updateRouter(body) : wifiApi.createRouter(body))
                    : await (editing ? wifiApi.updateTariff(body) : wifiApi.createTariff(body));
            if (!isOk(res)) return setFormError(apiError(res, tx("Could not save.")));
            setFormOpen(false);
            setEditing(null);
            await list.refresh();
        } catch (e: any) {
            setFormError(e?.message || 'Could not reach the server.');
        } finally {
            setSaving(false);
        }
    };

    /** Delete the open record (after confirming). */
    const remove = (x: any) => {
        const noun = config.noun[0];
        const what = config.titleOf(x);
        const warn: Record<Tab, string> = {
            ROUTERS: tx("Packages on it must be deleted first."),
            PACKAGES: tx("Customers can no longer buy it."),
            SUBSCRIPTIONS: '',
            PAYMENTS: '',
        };
        alert(tx('Delete {noun}', { noun }), tx('Delete “{what}”? {value}', { what, value: warn[tab] }), [
            { text: tx('Keep'), style: 'cancel' },
            {
                text: tx('Delete'),
                style: 'destructive',
                onPress: async () => {
                    const fn = tab === 'ROUTERS' ? wifiApi.deleteRouter : wifiApi.deleteTariff;
                    const res: any = await fn(x.id).catch(() => null);
                    if (isOk(res)) {
                        setViewing(null);
                        list.patch((items: any[]) => items.filter((i) => i.id !== x.id));
                    } else alert(tx('Not deleted'), apiError(res, tx("Could not delete the {noun}.", { noun })), undefined, 'danger');
                },
            },
        ], 'danger');
    };

    const live = (s: WifiSubscription) => on(s.is_active);
    const today = new Date().toDateString();
    const received = pays.items.filter((p) => p.status === 'SUCCESS');
    const stats =
        tab === 'ROUTERS'
            ? [{ label: tx('Online'), value: String(routers.items.filter((r) => on(r.is_active)).length) }, { label: tx('Routers'), value: String(routers.items.length) }]
            : tab === 'PACKAGES'
              ? [{ label: tx('On sale'), value: String(tariffs.items.filter((t) => on(t.is_active)).length) }, { label: tx('Packages'), value: String(tariffs.items.length) }]
              : tab === 'SUBSCRIPTIONS'
                ? [{ label: tx('Connected'), value: String(subs.items.filter(live).length), color: C.strong }, { label: tx('All time'), value: String(subs.items.length) }]
                : [
                      { label: tx('Today'), value: kes(received.filter((p) => new Date(p.created).toDateString() === today).reduce((s, p) => s + Number(p.amount || 0), 0)), color: C.strong },
                      { label: tx('All received'), value: kes(received.reduce((s, p) => s + Number(p.amount || 0), 0)) },
                      { label: tx('Paid to you'), value: kes(received.filter(isWithOwner).reduce((s, p) => s + Number((p.paid_direct ? p.amount : p.payout?.amount) || 0), 0)) },
                      { label: paysLive.connected ? tx('Live') : tx('Offline'), value: paysLive.connected ? '●' : '○', color: paysLive.connected ? C.strong : undefined },
                  ];

    return (
        <View style={{ flex: 1 }}>
            <DetailsDock
                placeholder={tx('Pick an item to see its details here.')}
                pane={
                    <ConfigDetailsSheet
                        config={config}
                        item={viewing}
                        onClose={() => setViewing(null)}
                        onEdit={viewing && editable(viewing) ? (x) => openForm(x) : undefined}
                        actions={
                            viewing && editable(viewing) ? (
                                <DeleteButton onPress={() => remove(viewing)} />
                            ) : tab === 'PAYMENTS' && viewing && (viewing.status === 'PENDING' || (viewing.status === 'SUCCESS' && (viewing.connected === false || !isWithOwner(viewing)))) ? (
                                <SheetButton
                                    label={
                                        viewing.status === 'PENDING' || isWithOwner(viewing)
                                            ? tx('Check payment now')
                                            : viewing.payout && ['PROCESSING', 'DUE'].includes(viewing.payout.status)
                                              ? tx('Check payout status')
                                              : tx('Pay out now')
                                    }
                                    icon="cash-outline"
                                    loading={rechecking}
                                    loadingLabel={tx('Checking…')}
                                    onPress={() => void recheck(viewing)}
                                />
                            ) : null
                        }
                    />
                }
            >
                <AdminListView<any, PayFilter>
                    variant={listVariant}
                    config={config}
                    query={query}
                    setQuery={setQuery}
                    onRefresh={list.refresh}
                    refreshing={list.refreshing}
                    sourceLabel={list.sourceLabel}
                    sourceTone={list.source}
                    lastSyncedTime={list.lastSynced}
                    error={list.error}
                    {...paged}
                    onOpenCreate={readOnly ? undefined : () => openForm(null)}
                    onPressItem={setViewing}
                    onEditItem={(x) => (editable(x) ? openForm(x) : setViewing(x))}
                    rowActions={(x) => [
                        { icon: 'eye-outline', label: tx('View'), onPress: () => setViewing(x) },
                        ...(editable(x)
                            ? [
                                  { icon: 'create-outline' as const, label: tx('Edit'), onPress: () => openForm(x), tone: 'primary' as const },
                                  { icon: 'trash-outline' as const, label: tx('Delete'), onPress: () => remove(x), tone: 'danger' as const },
                              ]
                            : []),
                    ]}
                    stats={stats}
                    filters={tab === 'PAYMENTS' ? { options: payFilterOptions, value: payFilter, onChange: setPayFilter, allKey: 'ALL' } : undefined}
                />
            </DetailsDock>
            {tab === 'ROUTERS' ? (
                <RouterForm visible={formOpen} initial={editing} saving={saving} error={formError} onClose={() => !saving && setFormOpen(false)} onSave={save} />
            ) : tab === 'PACKAGES' ? (
                <PackageForm visible={formOpen} initial={editing} routers={routers.items} saving={saving} error={formError} onClose={() => !saving && setFormOpen(false)} onSave={save} />
            ) : null}
        </View>
    );
}

function DeleteButton({ onPress }: { onPress: () => void }) {
    return <SheetButton label={tx('Delete')} icon="trash-outline" variant="danger" onPress={onPress} />;
}

interface FormProps<T> {
    visible: boolean;
    initial: T | null;
    saving: boolean;
    error: string | null;
    onClose: () => void;
    onSave: (d: Record<string, any>) => void;
}

function RouterForm({ visible, initial, saving, error, onClose, onSave }: FormProps<WifiRouter>) {
    return (
        <Formik
            key={`${visible}-${initial?.id ?? 'new'}`}
            initialValues={{
                title: initial?.title ?? '',
                router_ip: initial?.router_ip ?? '',
                nas_id: initial?.nas_id ?? '',
                brand: initial?.brand ?? '',
                model: initial?.model ?? '',
                contact: initial?.contact ?? '',
                description: initial?.description ?? '',
                is_active: initial ? on(initial.is_active) : true,
            }}
            validationSchema={Yup.object({
                title: Yup.string().trim().required(tx("Name the router, e.g. Shop front")),
                router_ip: Yup.string().trim().required(tx("Enter its IP address")),
                brand: Yup.string().trim().required(tx("Enter the brand, e.g. MikroTik")),
                model: Yup.string().trim().required(tx("Enter the model")),
                contact: Yup.string().trim().required(tx("A phone number for this hotspot")),
            })}
            onSubmit={(v) => onSave({ ...v, is_active: v.is_active ? 'true' : 'false' })}
        >
            {(f) => (
                <AdminFormSheet
                    visible={visible}
                    onClose={onClose}
                    title={initial ? tx('Edit router') : tx('New router')}
                    subtitle={initial?.title ?? tx('A hotspot customers connect to')}
                    icon="wifi-outline"
                    submitLabel={initial ? tx('Save changes') : tx('Add router')}
                    submitting={saving}
                    error={error}
                    onSubmit={() => f.handleSubmit()}
                >
                    <FormSection title={tx('Router')}>
                        <CustomTextField name="title" label={tx('Name')} required placeholder={tx('e.g. Shop front')} autoCapitalize="words" />
                        <FormRow>
                            <CustomTextField name="router_ip" label={tx('IP address')} required placeholder="e.g. 192.168.88.1" autoCapitalize="none" keyboardType="numbers-and-punctuation" />
                            <CustomTextField name="nas_id" label={tx('NAS id')} placeholder={tx('RADIUS NAS identifier')} autoCapitalize="none" />
                        </FormRow>
                        <FormRow>
                            <CustomTextField name="brand" label={tx('Brand')} required placeholder={tx('e.g. MikroTik')} autoCapitalize="words" />
                            <CustomTextField name="model" label={tx('Model')} required placeholder={tx('e.g. hAP ac2')} />
                        </FormRow>
                        <CustomTextField name="contact" label={tx('Contact phone')} required placeholder="07…" keyboardType="phone-pad" inputMode="tel" />
                        <CustomTextField name="description" label={tx('Notes')} placeholder={tx('Where it is, coverage… (optional)')} multiline />
                    </FormSection>
                    {initial ? (
                        <FormSection title={tx('Status')}>
                            <SwitchField name="is_active" label={tx('Online')} hint={tx('Switch off while the router is down or moved.')} />
                        </FormSection>
                    ) : null}
                </AdminFormSheet>
            )}
        </Formik>
    );
}

const DURATIONS = Object.keys(DURATION_LABELS) as Duration[];

function PackageForm({ visible, initial, routers, saving, error, onClose, onSave }: FormProps<WifiTariff> & { routers: WifiRouter[] }) {
    return (
        <Formik
            key={`${visible}-${initial?.id ?? 'new'}`}
            initialValues={{
                title: initial?.title ?? '',
                price: initial ? String(Number(initial.price)) : '',
                length: initial ? String(initial.length) : '1',
                duration: (initial?.duration ?? 'HOUR') as Duration,
                router_id: initial?.router ?? (routers[0]?.id ?? ''),
                is_active: initial ? on(initial.is_active) : true,
            }}
            validationSchema={Yup.object({
                title: Yup.string().trim().required(tx("Name the package, e.g. 1 hour")),
                price: Yup.number().typeError('Enter a price').moreThan(0, 'Enter a price').required('Enter a price'),
                length: Yup.number().typeError('Enter a number').integer().min(1, tx("At least 1")).required(tx("How long?")),
                router_id: initial ? Yup.string() : Yup.string().required(tx("Pick the router")),
            })}
            onSubmit={(v) =>
                onSave({
                    title: v.title.trim(),
                    price: Number(v.price),
                    length: Number(v.length),
                    duration: v.duration,
                    router_id: v.router_id,
                    is_active: v.is_active ? 'true' : 'false',
                })
            }
        >
            {(f) => (
                <AdminFormSheet
                    visible={visible}
                    onClose={onClose}
                    title={initial ? tx('Edit package') : tx('New package')}
                    subtitle={initial?.title ?? tx('What customers buy')}
                    icon="pricetags-outline"
                    submitLabel={initial ? tx('Save changes') : tx('Add package')}
                    submitting={saving}
                    error={error}
                    onSubmit={() => f.handleSubmit()}
                >
                    <FormSection title={tx('Package')}>
                        <CustomTextField name="title" label={tx('Name')} required placeholder={tx('e.g. 1 hour, Daily, Weekly')} autoCapitalize="words" />
                        <FormRow>
                            <CustomTextField name="price" label={tx('Price (KES)')} required placeholder="20" keyboardType="decimal-pad" />
                            <CustomTextField name="length" label={tx('How long')} required placeholder="1" keyboardType="number-pad" />
                        </FormRow>
                        <ChoiceChips<Duration>
                            label={tx('Per')}
                            options={DURATIONS.map((d) => ({ value: d, label: DURATION_LABELS[d][Number(f.values.length) === 1 ? 0 : 1] }))}
                            value={f.values.duration}
                            onChange={(d) => f.setFieldValue('duration', d)}
                        />
                    </FormSection>
                    {!initial ? (
                        <FormSection title={tx('Router')} zIndex={30}>
                            <SelectDropdown
                                name="router_id"
                                label={tx('Sold on')}
                                required
                                options={routers.map((r) => ({ value: r.id, label: r.title, description: r.router_ip }))}
                                placeholder={routers.length ? tx('Select a router…') : tx('No routers yet')}
                                helperText={routers.length ? undefined : tx('Add a router first under Wi-Fi Hotspots → Routers.')}
                                disabled={!routers.length}
                            />
                        </FormSection>
                    ) : null}
                    <FormSection title={tx('Status')}>
                        <SwitchField name="is_active" label={tx('On sale')} hint={tx('Switch off to stop selling it without deleting it.')} />
                    </FormSection>
                </AdminFormSheet>
            )}
        </Formik>
    );
}
