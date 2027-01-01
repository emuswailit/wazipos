// components/deliveries/DeliveryOptionsPicker.tsx
//
// Buyer, before paying a retailer order: how to get it. Lists every option the
// server priced for the buyer's location — a delivery person straight to them,
// or a delivery person to a courier's office then the courier onward — with
// each leg's cost and the total, plus "I'll collect it". Choosing saves the
// option; its total becomes the order's delivery fee, paid with the order.

import { C } from '@/utils/looks';
import deliveriesApi, { apiError, isOk, type DeliveryOption, type DeliveryOptionsResult } from '@/api/deliveriesApi';
import { useListTokens } from '@/components/common/listScreen';
import { useRetailerOrdersSync } from '@/context/RetailerOrdersSyncContext';
import type { RetailerOrder } from '@/databases/types';
import { Ionicons } from '@expo/vector-icons';
import React, { useCallback, useEffect, useState } from 'react';

import CourierOfficePicker from './CourierOfficePicker';
import { priceBasis } from './DeliveryOptionList';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';

import { formatKES } from '@/components/retailers/retailerRequisitions/primitives';
import { t } from '@/utils/i18n';

const PICKUP = 'PICKUP';

const LEG_ICONS: Record<string, React.ComponentProps<typeof Ionicons>['name']> = {
    LOCAL: 'bicycle-outline',
    HANDOVER: 'bicycle-outline',
    TRANSIT: 'bus-outline',
    LAST_MILE: 'walk-outline',
};

interface Props {
    order: RetailerOrder;
    /** False once a payment exists: the choice is then fixed. */
    editable: boolean;
}

export function DeliveryOptionsPicker({ order, editable }: Props) {
    const { theme, border, chipBg } = useListTokens();
    const { applyServerOrder } = useRetailerOrdersSync();
    const [data, setData] = useState<DeliveryOptionsResult | null>(null);
    const [loading, setLoading] = useState(false);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [saving, setSaving] = useState<string | null>(null);
    const [saveError, setSaveError] = useState<string | null>(null);
    const [selected, setSelected] = useState<string | null>(null);
    // Long-haul: the courier office the retailer picked to collect from.
    const [office, setOffice] = useState<string | undefined>(undefined);

    const load = useCallback(async () => {
        setLoading(true);
        setLoadError(null);
        try {
            const res: any = await deliveriesApi.getRetailerOrderDeliveryOptions(order.remote_id, office);
            if (isOk(res)) {
                const result: DeliveryOptionsResult = res.data.delivery;
                setData(result);
                // Which option is the current choice (the server keeps the plan, not the key).
                if (result.chosen_method === PICKUP) setSelected(PICKUP);
                else if (result.chosen_method) {
                    const match = result.options.find((o) => o.method === result.chosen_method && Number(o.total) === Number(result.shipping_amount));
                    setSelected(match?.key ?? null);
                } else setSelected(null);
            } else {
                setLoadError(apiError(res, t("Could not load delivery options.")));
            }
        } catch (e: any) {
            setLoadError(e?.message || 'Could not reach the server.');
        } finally {
            setLoading(false);
        }
    }, [order.remote_id, office]);

    useEffect(() => {
        void load();
    }, [load]);

    const choose = async (key: string) => {
        if (!editable || saving) return;
        setSaving(key);
        setSaveError(null);
        try {
            const res: any = await deliveriesApi.chooseRetailerOrderDelivery(order.remote_id, key);
            if (isOk(res)) {
                setSelected(key);
                if (res.data?.retailer_order) await applyServerOrder(res.data.retailer_order);
            } else {
                setSaveError(apiError(res, t("Could not save your choice.")));
                if (/no longer available/i.test(apiError(res, ''))) void load();
            }
        } catch (e: any) {
            setSaveError(e?.message || 'Could not reach the server.');
        } finally {
            setSaving(null);
        }
    };

    /** Pick another office for the chosen courier: re-price, then save that option. */
    const pickOffice = async (opt: DeliveryOption, officeId: string) => {
        if (!editable || saving) return;
        setSaving(opt.key);
        setSaveError(null);
        try {
            const res: any = await deliveriesApi.getRetailerOrderDeliveryOptions(order.remote_id, officeId);
            if (!isOk(res)) return setSaveError(apiError(res, t("Could not price that office.")));
            const next: DeliveryOption | undefined = (res.data.delivery?.options ?? []).find((o: DeliveryOption) => o.courier === opt.courier);
            if (!next) return setSaveError(t("That office is no longer available."));
            setOffice(officeId);
            setData(res.data.delivery);
            setSaving(null);
            await choose(next.key);
        } finally {
            setSaving(null);
        }
    };

    const card = (key: string, active: boolean, children: React.ReactNode) => (
        <Pressable
            key={key}
            onPress={() => choose(key)}
            disabled={!editable || !!saving}
            accessibilityRole="radio"
            accessibilityState={{ selected: active, disabled: !editable }}
            className="rounded-2xl p-3"
            style={{ borderWidth: 1.5, borderColor: active ? theme.primary : border, backgroundColor: active ? `${theme.primary}0d` : 'transparent', gap: 8, opacity: !editable && !active ? 0.5 : 1 }}
        >
            {children}
        </Pressable>
    );

    const radio = (active: boolean, key: string) =>
        saving === key ? (
            <ActivityIndicator size="small" color={theme.primary} />
        ) : (
            <Ionicons name={active ? 'radio-button-on' : 'radio-button-off'} size={20} color={active ? theme.primary : theme.textDark} />
        );

    const renderOption = (opt: DeliveryOption) => {
        const active = selected === opt.key;
        const courier = opt.method === 'COURIER';
        const via = courier ? opt.legs.find((l) => l.kind === 'TRANSIT')?.provider_title : opt.legs[0]?.provider_title;
        return card(
            opt.key,
            active,
            <>
                <View className="flex-row items-center gap-2">
                    {radio(active, opt.key)}
                    <View className="flex-1 min-w-0">
                        <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>
                            {courier ? t('Courier · {value}', { value: via || t('courier') }) : t('Delivered to you · {value}', { value: via || t('delivery') })}
                        </Text>
                        <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>
                            {courier ? t('Collect at {value}', { value: opt.collection_point?.title ?? t('the courier office nearest you') }) : t('Straight to your shop')}
                            {priceBasis(opt) ? ` · ${priceBasis(opt)}` : ''}
                        </Text>
                    </View>
                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15 }}>{t('KES {total}', { total: formatKES(opt.total) })}</Text>
                </View>
                <View style={{ gap: 4, paddingLeft: 28 }}>
                    {opt.legs.map((leg, i) => (
                        <View key={i} className="flex-row items-center gap-2">
                            <Ionicons name={LEG_ICONS[leg.kind] ?? 'navigate-outline'} size={14} color={theme.textDark} />
                            <Text className="flex-1" style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }} numberOfLines={2}>
                                {/* Long haul: the buyer picks only where to collect; the seller decides how it reaches the courier. */}
                                {leg.kind === 'LOCAL'
                                        ? t('The seller arranges it (walking, rider or vehicle) · {distance_km} km', { distance_km: Number(leg.distance_km).toLocaleString() })
                                        : leg.kind === 'HANDOVER'
                                    ? t('The seller gets it to the courier\'s dispatch office')
                                    : leg.kind === 'TRANSIT'
                                        ? t('{value} to {value2} · {distance_km} km', { value: leg.provider_title ?? t('Courier'), value2: leg.to_title ?? t('your office'), distance_km: Number(leg.distance_km).toLocaleString() })
                                        : t('{label}{value} · {provider_title} · {mode_label} · {distance_km} km', { label: leg.label, value: leg.to_title ? ` (${leg.to_title})` : '', provider_title: leg.provider_title, mode_label: leg.mode_label.toLowerCase(), distance_km: Number(leg.distance_km).toLocaleString() })}
                            </Text>
                            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 13 }}>{t('KES {cost}', { cost: formatKES(leg.cost) })}</Text>
                        </View>
                    ))}
                </View>
                {active && editable ? <CourierOfficePicker option={opt} busy={!!saving} onPick={(id) => void pickOffice(opt, id)} /> : null}
            </>,
        );
    };

    return (
        <View style={{ gap: 8 }}>
            <View className="flex-row items-center justify-between gap-3">
                <Text style={{ flexShrink: 1, color: theme.textDark, fontFamily: theme.font.bold, fontSize: 12.5, letterSpacing: 0.6 }}>{t('HOW DO YOU WANT IT?')}</Text>
                {data?.chargeable_weight_kg ? (
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12.5 }}>{t('{chargeable_weight_kg} kg', { chargeable_weight_kg: Number(data.chargeable_weight_kg).toLocaleString() })}</Text>
                ) : null}
            </View>

            {card(
                PICKUP,
                selected === PICKUP,
                <View className="flex-row items-center gap-2">
                    {radio(selected === PICKUP, PICKUP)}
                    <View className="flex-1 min-w-0">
                        <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{t('I\'ll collect it')}</Text>
                        <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>{t('From')} {order.wholesaler_title || t('the wholesaler')}</Text>
                    </View>
                    <Text style={{ color: C.strong, fontFamily: theme.font.bold, fontSize: 14 }}>{t('Free')}</Text>
                </View>,
            )}

            {loading ? (
                <View className="flex-row items-center gap-2 py-2">
                    <ActivityIndicator size="small" color={theme.primary} />
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5 }}>{t('Finding delivery options for your location…')}</Text>
                </View>
            ) : loadError ? (
                <View className="rounded-xl px-3 py-2.5" style={{ backgroundColor: chipBg }}>
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5 }}>{loadError}</Text>
                </View>
            ) : data && data.options.length === 0 ? (
                <View className="rounded-xl px-3 py-2.5" style={{ backgroundColor: chipBg }}>
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5 }}>
                        {data.unavailable_reason || t('No delivery to your location yet. You can collect the order.')}
                    </Text>
                </View>
            ) : (
                data?.options.map(renderOption)
            )}

            {saveError ? <Text style={{ color: C.danger, fontFamily: theme.font.medium, fontSize: 13 }}>{saveError}</Text> : null}
            {!editable ? (
                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>{t('The delivery choice is fixed once payment starts.')}</Text>
            ) : null}
        </View>
    );
}
