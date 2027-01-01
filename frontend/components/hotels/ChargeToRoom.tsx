// components/hotels/ChargeToRoom.tsx
//
// Hotels: put a food order or a bar tab on an in-house guest's room bill instead
// of paying for it now. The guest then pays everything once — room, services,
// food and drinks — before check-out (components/hotels/HotelBookings.tsx).

import { C } from '@/utils/looks';
import { errorText, isOk } from '@/api/diningApi';
import hotelApi, { type RoomBooking } from '@/api/hotelApi';
import { SheetButton, useListTokens } from '@/components/common/listScreen';
import { Pressable } from '@/components/common/StablePressable';
import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';
import { t } from '@/utils/i18n';

export default function ChargeToRoom({ kind, id, onDone }: { kind: 'food' | 'tab'; id: string; onDone: (b: RoomBooking) => void }) {
    const { theme, border } = useListTokens();
    const [open, setOpen] = useState(false);
    const [stays, setStays] = useState<RoomBooking[] | null>(null);
    const [pick, setPick] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        if (!open || stays) return;
        hotelApi
            .inHouse()
            .then((res: any) => (isOk(res) ? setStays(res.data.room_bookings ?? []) : setError(errorText(res, t("Could not load guests in house.")))))
            .catch(() => setError(t('Could not reach the server.')));
    }, [open, stays]);

    const charge = async () => {
        if (!pick) return;
        setBusy(true);
        setError(null);
        try {
            const res: any = kind === 'food' ? await hotelApi.chargeFoodToRoom(id, pick) : await hotelApi.chargeTabToRoom(id, pick);
            if (isOk(res)) onDone(res.data.room_booking);
            else setError(errorText(res, t("Could not charge it to the room.")));
        } catch {
            setError(t('Could not reach the server.'));
        } finally {
            setBusy(false);
        }
    };

    if (!open) return <SheetButton label={t('Charge to a room')} icon="bed-outline" variant="secondary" onPress={() => setOpen(true)} />;
    return (
        <View className="rounded-2xl p-3" style={{ gap: 10, borderWidth: 1, borderColor: border }}>
            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{t('Charge to a room')}</Text>
            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5 }}>{t('The guest pays it with the room at check-out — one bill.')}</Text>
            {!stays && !error ? <ActivityIndicator color={theme.primary} /> : null}
            {stays && !stays.length ? <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 14 }}>{t('No guests are checked in.')}</Text> : null}
            {(stays ?? []).map((b) => (
                <Pressable
                    key={b.id}
                    onPress={() => setPick(b.id)}
                    style={{ flexDirection: 'row', alignItems: 'center', gap: 10, padding: 10, borderRadius: 12, borderWidth: 1.5, borderColor: pick === b.id ? theme.primary : border }}
                >
                    <Ionicons name={pick === b.id ? 'radio-button-on' : 'radio-button-off'} size={18} color={pick === b.id ? theme.primary : theme.textDark} />
                    <Text className="flex-1" style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 14.5 }}>
                        {b.room_title || t('Room')} · {b.guest_name || t('Guest')}
                    </Text>
                </Pressable>
            ))}
            {error ? <Text style={{ color: C.danger, fontFamily: theme.font.medium, fontSize: 13.5 }}>{error}</Text> : null}
            <View className="flex-row" style={{ gap: 8 }}>
                <View style={{ flex: 1 }}>
                    <SheetButton label={t('Charge it')} icon="checkmark" disabled={!pick} loading={busy} onPress={() => void charge()} />
                </View>
                <View style={{ flex: 1 }}>
                    <SheetButton label={t('Back')} variant="ghost" onPress={() => setOpen(false)} />
                </View>
            </View>
        </View>
    );
}
