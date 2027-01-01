// components/deliveries/CheckoutDeliveryOptions.tsx
//
// Shopper checkout (retailer -> customer): once the shopper shares their
// location, lists every way the shop can deliver to them — a delivery person
// straight to them, or via a courier to the office nearest them — with each
// leg's cost and the total. The chosen option key goes with the order; the
// server re-prices it and that total is the delivery fee paid with the order.

import { C } from '@/utils/looks';
import deliveriesApi, { apiError, isOk, type DeliveryOption } from '@/api/deliveriesApi';
import { useListTokens } from '@/components/common/listScreen';
import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useMemo, useState } from 'react';

import CourierOfficePicker from './CourierOfficePicker';
import { priceBasis } from './DeliveryOptionList';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { t } from '@/utils/i18n';

const kes = (v: unknown) => `KES ${Number(v || 0).toLocaleString(undefined, { maximumFractionDigits: 2 })}`;

interface Props {
    retailerId: string;
    latitude: number | null | undefined;
    longitude: number | null | undefined;
    lines: { receiptId: string; quantity: number }[];
    selectedKey: string | null;
    onSelect: (key: string | null, total: number | null) => void;
}

export function CheckoutDeliveryOptions({ retailerId, latitude, longitude, lines, selectedKey, onSelect }: Props) {
    const { theme, border, chipBg } = useListTokens();
    const [options, setOptions] = useState<DeliveryOption[] | null>(null);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    // Long-haul: the courier office the shopper picked to collect from, and that courier.
    const [office, setOffice] = useState<{ id: string; courier?: string } | null>(null);

    const hasPin = Number.isFinite(latitude) && Number.isFinite(longitude);
    // Re-price when the location or the cart changes.
    const cartKey = useMemo(() => lines.map((l) => `${l.receiptId}:${l.quantity}`).join('|'), [lines]);

    useEffect(() => {
        if (!hasPin || !retailerId || !lines.length) {
            setOptions(null);
            return;
        }
        let alive = true;
        setLoading(true);
        setError(null);
        const timer = setTimeout(async () => {
            try {
                const res: any = await deliveriesApi.getCustomerDeliveryOptions({
                    entity: retailerId,
                    destination_latitude: Number(latitude),
                    destination_longitude: Number(longitude),
                    order_items: lines.map((l) => ({ retailer_receipt: l.receiptId, purchased_quantity: l.quantity })),
                    ...(office ? { collection_point: office.id } : {}),
                });
                if (!alive) return;
                if (isOk(res)) {
                    const next: DeliveryOption[] = res.data.delivery?.options ?? [];
                    setOptions(next);
                    // Keep the choice only if it's still offered (prices may have changed).
                    const still = next.find((o) => o.key === selectedKey) ?? (office?.courier ? next.find((o) => o.courier === office.courier) : undefined);
                    onSelect(still ? still.key : null, still ? Number(still.total) : null);
                } else {
                    setOptions([]);
                    setError(apiError(res, t("Could not load delivery options.")));
                    onSelect(null, null);
                }
            } catch (e: any) {
                if (alive) setError(e?.message || t('Could not reach the server.'));
            } finally {
                if (alive) setLoading(false);
            }
        }, 350);
        return () => {
            alive = false;
            clearTimeout(timer);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [retailerId, latitude, longitude, cartKey, hasPin, office?.id]);

    if (!hasPin) {
        return (
            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>
                {t('Share your location to see delivery options and prices.')}
            </Text>
        );
    }
    if (loading && !options) {
        return (
            <View className="flex-row items-center gap-2 py-2">
                <ActivityIndicator size="small" color={theme.primary} />
                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5 }}>{t('Finding delivery options…')}</Text>
            </View>
        );
    }
    if (error) return <Text style={{ color: C.danger, fontFamily: theme.font.medium, fontSize: 13 }}>{error}</Text>;

    // ---------------------------------------------------------
    // NOTE: If you see this block, it means the backend 
    // successfully responded, but returned an empty array []
    // because no riders/couriers met the distance/weight logic.
    // ---------------------------------------------------------
    if (options && options.length === 0) {
        return (
            <View className="rounded-xl px-3 py-2.5" style={{ backgroundColor: chipBg }}>
                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5 }}>
                    {t('This shop can\'t deliver to your location yet. Choose pickup instead.')}
                </Text>
            </View>
        );
    }

    // How far the shopper is, and what that distance allows (backend logistics tiers).
    const km = Number((options ?? [])[0]?.distance_km);
    const tier = !Number.isFinite(km)
        ? null
        : km < 5
            ? t("Walking delivery or a rider")
            : km <= 20
                ? t("A rider")
                : t("A rider or a long-haul courier");

    return (
        <View style={{ gap: 8 }}>
            {tier ? (
                <View className="flex-row items-center gap-1.5">
                    <Ionicons name="navigate-outline" size={14} color={theme.textDark} />
                    <Text className="flex-1" style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>
                        {t('You\'re')} {km < 1 ? `${Math.round(km * 1000)} m` : t('{km} km', { km: km.toFixed(1) })} {t('away: {tier} can bring it.', { tier: tier.toLowerCase() })}
                    </Text>
                </View>
            ) : null}
            {(options ?? []).map((opt) => {
                const active = selectedKey === opt.key;
                const courier = opt.method === 'COURIER';
                const via = courier ? opt.legs.find((l) => l.kind === 'TRANSIT')?.provider_title : opt.legs[0]?.provider_title;
                const icon = opt.group === 'WALK' ? 'walk-outline' : opt.group === 'VEHICLE' ? 'car-outline' : opt.group === 'COURIER' || courier ? 'airplane-outline' : 'bicycle-outline';
                return (
                    <Pressable
                        key={opt.key}
                        onPress={() => onSelect(opt.key, Number(opt.total))}
                        accessibilityRole="radio"
                        accessibilityState={{ selected: active }}
                        className="rounded-2xl p-3"
                        style={{ borderWidth: 1.5, borderColor: active ? theme.primary : border, backgroundColor: active ? `${theme.primary}0d` : 'transparent', gap: 6 }}
                    >
                        <View className="flex-row items-center gap-2">
                            <Ionicons name={active ? 'radio-button-on' : 'radio-button-off'} size={20} color={active ? theme.primary : theme.textDark} />
                            <Ionicons name={icon as any} size={18} color={active ? theme.primary : theme.textDark} />
                            <View className="flex-1 min-w-0">
                                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14.5 }} numberOfLines={1}>
                                    {opt.group_label ?? (courier ? t('Courier') : t('Delivered to you'))} · {via || (courier ? t('courier') : t('delivery'))}
                                </Text>
                                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>
                                    {courier ? t('Collect at {value}', { value: opt.legs[opt.legs.length - 1]?.to_title ?? t('the office nearest you') }) : t('Straight to your location')}
                                    {priceBasis(opt) ? ` · ${priceBasis(opt)}` : ''}
                                </Text>
                            </View>
                            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{kes(opt.total)}</Text>
                        </View>
                        {opt.legs.map((leg, i) => (
                            <View key={i} className="flex-row items-center gap-2" style={{ paddingLeft: 28 }}>
                                <Text className="flex-1" style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }} numberOfLines={2}>
                                    {/* Long haul: the buyer picks only where to collect; the seller decides how it reaches the courier. */}
                                    {leg.kind === 'LOCAL'
                                        ? t('The seller arranges it (walking, rider or vehicle) · {distance_km} km', { distance_km: Number(leg.distance_km).toLocaleString() })
                                        : leg.kind === 'HANDOVER'
                                        ? t('The seller gets it to the courier\'s dispatch office')
                                        : leg.kind === 'TRANSIT'
                                            ? t('{value} to {value2} · {distance_km} km', { value: leg.provider_title ?? t('Courier'), value2: leg.to_title ?? t('your office'), distance_km: Number(leg.distance_km).toLocaleString() })
                                            : t('{label} · {provider_title} · {mode_label} · {distance_km} km', { label: leg.label, provider_title: leg.provider_title, mode_label: leg.mode_label.toLowerCase(), distance_km: Number(leg.distance_km).toLocaleString() })}
                                </Text>
                                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 13 }}>{kes(leg.cost)}</Text>
                            </View>
                        ))}
                        {active ? <CourierOfficePicker option={opt} busy={loading} onPick={(id) => setOffice({ id, courier: opt.courier })} /> : null}
                    </Pressable>
                );
            })}
            {loading ? <ActivityIndicator size="small" color={theme.primary} /> : null}
        </View>
    );
}