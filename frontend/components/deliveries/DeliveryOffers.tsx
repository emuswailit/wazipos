// components/deliveries/DeliveryOffers.tsx
//
// Delivery jobs the platform is offering this rider / driver (GetMyDeliveryOffers):
// a seller marked a paid order ready nearby and it fits their mode (weight / volume,
// distance). The first to accept is dispatched; offers lapse after a few minutes.
// Pay is the leg's quote; the seller pays it into their WaziPOS wallet after delivery.

import { C } from '@/utils/looks';
import deliveriesApi, { apiError, isOk, MODE_LABELS, type DeliveryOffer } from '@/api/deliveriesApi';
import { Button } from '@/components/common/Button';
import { useListTokens } from '@/components/common/listScreen';
import { formatKES } from '@/components/retailers/retailerRequisitions/primitives';
import { Ionicons } from '@expo/vector-icons';
import React, { useCallback, useEffect, useState } from 'react';
import { Linking, Text, View } from 'react-native';
import { t as tx } from '@/utils/i18n';

function minutesLeft(iso: string) {
    const ms = new Date(iso).getTime() - Date.now();
    return Math.max(0, Math.ceil(ms / 60000));
}

export default function DeliveryOffers({ onAccepted }: { onAccepted: () => void }) {
    const { theme, border } = useListTokens();
    const [offers, setOffers] = useState<DeliveryOffer[]>([]);
    const [busy, setBusy] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);

    const load = useCallback(async () => {
        try {
            const res: any = await deliveriesApi.getMyDeliveryOffers();
            if (isOk(res)) setOffers(res.data?.offers ?? []);
        } catch {
            // quiet: the list below still works
        }
    }, []);

    useEffect(() => {
        void load();
        const t = setInterval(() => void load(), 20000); // new offers and expiries
        return () => clearInterval(t);
    }, [load]);

    const respond = async (offer: DeliveryOffer, accept: boolean) => {
        setBusy(offer.id);
        setError(null);
        try {
            const res: any = accept ? await deliveriesApi.acceptDeliveryOffer(offer.id) : await deliveriesApi.declineDeliveryOffer(offer.id);
            if (!isOk(res)) setError(apiError(res, accept ? tx("Could not accept this job.") : tx("Could not decline this job.")));
            else if (accept) onAccepted();
        } finally {
            setBusy(null);
            void load();
        }
    };

    if (!offers.length && !error) return null;

    return (
        <View style={{ gap: 10 }}>
            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 16 }}>{tx('New delivery jobs')}</Text>
            {error ? <Text style={{ color: C.danger, fontFamily: theme.font.medium, fontSize: 13.5 }}>{error}</Text> : null}
            {offers.map((o) => (
                <View key={o.id} className="rounded-2xl p-3" style={{ borderWidth: 1.5, borderColor: theme.primary, gap: 8, backgroundColor: theme.panel }}>
                    <View className="flex-row items-start gap-2">
                        <Ionicons name="flash-outline" size={20} color={theme.primary} />
                        <View className="flex-1 min-w-0">
                            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15 }} numberOfLines={1}>
                                {o.seller ?? tx('Seller')} → {o.drop_off}
                            </Text>
                            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>
                                {[
                                    `Order ${o.order_reference}`,
                                    MODE_LABELS[o.mode],
                                    `${Number(o.distance_km).toLocaleString()} km`,
                                    `${Number(o.weight_kg).toLocaleString()} kg`,
                                    o.km_away ? `${Number(o.km_away).toLocaleString()} km from you` : null,
                                    o.vehicle,
                                ]
                                    .filter(Boolean)
                                    .join(' · ')}
                            </Text>
                        </View>
                        <View className="items-end">
                            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15 }}>{tx('KES {amount}', { amount: formatKES(o.amount) })}</Text>
                            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12.5 }}>{minutesLeft(o.expires_at)} {tx('min left')}</Text>
                        </View>
                    </View>
                    <View className="flex-row gap-2">
                        {o.pickup_map ? (
                            <Button variant="ghost" size="sm" icon="map-outline" fullWidth={false} onPress={() => void Linking.openURL(o.pickup_map)}>
                                {tx('Pickup')}
                            </Button>
                        ) : null}
                        {o.drop_off_map ? (
                            <Button variant="ghost" size="sm" icon="flag-outline" fullWidth={false} onPress={() => void Linking.openURL(o.drop_off_map)}>
                                {tx('Drop-off')}
                            </Button>
                        ) : null}
                    </View>
                    <View className="flex-row gap-2" style={{ borderTopWidth: 1, borderColor: border, paddingTop: 8 }}>
                        <View className="flex-1">
                            <Button variant="outline" icon="close" disabled={!!busy} onPress={() => void respond(o, false)}>
                                {tx('Decline')}
                            </Button>
                        </View>
                        <View className="flex-1">
                            <Button icon="checkmark" loading={busy === o.id} disabled={!!busy} onPress={() => void respond(o, true)}>
                                {tx('Accept')}
                            </Button>
                        </View>
                    </View>
                </View>
            ))}
        </View>
    );
}
