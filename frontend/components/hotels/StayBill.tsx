// components/hotels/StayBill.tsx
//
// The guest's ONE bill for a stay: the room, hotel services (laundry, transfers…),
// food orders and bar tabs put on the room. Front-desk staff add a service or
// remove one (with a reason) while the guest is in house; the guest pays the
// whole bill once, before check-out.

import { C } from '@/utils/looks';
import { BillTaxNote } from '@/components/taxes/SaleTax';
import { errorText, isOk } from '@/api/diningApi';
import hotelApi, { type HotelService, type RoomBooking, type StayBillLine } from '@/api/hotelApi';
import { CustomTextField } from '@/components/common/CustomTextField';
import { SheetButton, useListTokens } from '@/components/common/listScreen';
import { Pressable } from '@/components/common/StablePressable';
import { kes } from '@/components/restaurants/shared';
import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';
import { t, tr } from '@/utils/i18n';

const ICON: Record<StayBillLine['kind'], keyof typeof Ionicons.glyphMap> = {
    ROOM: 'bed-outline',
    SERVICE: 'shirt-outline',
    FOOD: 'restaurant-outline',
    DRINKS: 'wine-outline',
};
const newDraft = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;

export default function StayBill({ booking, staff, onChanged }: { booking: RoomBooking; staff?: boolean; onChanged?: (b: RoomBooking) => void }) {
    const { theme, border } = useListTokens();
    const bill = booking.bill;
    const inHouse = booking.status === 'CHECKED_IN';
    const [adding, setAdding] = useState(false);
    const [voiding, setVoiding] = useState<StayBillLine | null>(null);
    const [reason, setReason] = useState('');
    const [busy, setBusy] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);

    const run = async (key: string, fn: () => Promise<any>, after?: () => void) => {
        setBusy(key);
        setError(null);
        try {
            const res: any = await fn();
            if (isOk(res)) {
                onChanged?.(res.data.room_booking);
                after?.();
            } else setError(errorText(res, t("That did not work.")));
        } catch {
            setError(t('Could not reach the server.'));
        } finally {
            setBusy(null);
        }
    };

    if (!bill) return null;
    const row = (label: string, value: string, bold = false) => (
        <View className="flex-row justify-between gap-3" style={{ gap: 12 }}>
            <Text style={{ flexShrink: 1, color: theme.textDark, fontFamily: theme.font.medium, fontSize: 14 }}>{label}</Text>
            <Text style={{ color: theme.text, fontFamily: bold ? theme.font.bold : theme.font.semibold, fontSize: bold ? 14.5 : 13 }}>{value}</Text>
        </View>
    );

    return (
        <View className="rounded-2xl p-3" style={{ gap: 8, borderWidth: 1, borderColor: border }}>
            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{t('The bill')}</Text>
            {bill.lines.map((l) => (
                <View key={`${l.kind}${l.id}`} className="flex-row items-center" style={{ gap: 8, opacity: l.is_void ? 0.45 : 1 }}>
                    <Ionicons name={tr(ICON[l.kind])} size={15} color={theme.textDark} />
                    <Text className="flex-1" style={{ color: theme.text, fontFamily: theme.font.medium, fontSize: 14, textDecorationLine: l.is_void ? 'line-through' : 'none' }} numberOfLines={2}>
                        {l.title}
                        {l.kind === 'SERVICE' && Number(l.quantity) !== 1 ? ` × ${Number(l.quantity)}` : ''}
                    </Text>
                    <Text style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 14 }}>{kes(l.amount)}</Text>
                    {staff && inHouse && l.kind === 'SERVICE' && !l.is_void ? (
                        <Pressable onPress={() => setVoiding(l)} hitSlop={8} accessibilityLabel={t('Remove {title}', { title: l.title })}>
                            <Ionicons name="close-circle-outline" size={18} color={C.danger} />
                        </Pressable>
                    ) : null}
                </View>
            ))}
            <View style={{ height: 1, backgroundColor: border, marginVertical: 2 }} />
            {row('Room', kes(bill.room))}
            {Number(bill.services) > 0 ? row('Services', kes(bill.services)) : null}
            {Number(bill.food) > 0 ? row('Food', kes(bill.food)) : null}
            {Number(bill.drinks) > 0 ? row('Drinks', kes(bill.drinks)) : null}
            {row('Total', kes(bill.total), true)}
            <BillTaxNote tax={(booking as any).tax} />
            {Number(booking.paid) > 0 ? row('Paid', kes(booking.paid)) : null}

            {voiding ? (
                <View style={{ gap: 8, marginTop: 4 }}>
                    <CustomTextField label={t('Why remove "{title}"?', { title: voiding.title })} value={reason} onChangeText={setReason} placeholder={t('e.g. Charged twice')} />
                    <View className="flex-row" style={{ gap: 8 }}>
                        <View style={{ flex: 1 }}>
                            <SheetButton
                                label={t('Remove')}
                                variant="danger"
                                disabled={reason.trim().length < 3}
                                loading={busy === 'void'}
                                onPress={() => void run('void', () => hotelApi.voidCharge(voiding.id, reason.trim()), () => (setVoiding(null), setReason('')))}
                            />
                        </View>
                        <View style={{ flex: 1 }}>
                            <SheetButton label={t('Keep it')} variant="ghost" onPress={() => setVoiding(null)} />
                        </View>
                    </View>
                </View>
            ) : null}

            {staff && inHouse && !voiding ? (
                adding ? (
                    <AddCharge booking={booking} onDone={(b) => (onChanged?.(b), setAdding(false))} onCancel={() => setAdding(false)} />
                ) : (
                    <SheetButton label={t('Add a service (laundry, transfer…)')} icon="add-circle-outline" variant="secondary" onPress={() => setAdding(true)} />
                )
            ) : null}
            {error ? <Text style={{ color: C.danger, fontFamily: theme.font.medium, fontSize: 13.5 }}>{error}</Text> : null}
        </View>
    );
}

function AddCharge({ booking, onDone, onCancel }: { booking: RoomBooking; onDone: (b: RoomBooking) => void; onCancel: () => void }) {
    const { theme, border } = useListTokens();
    const [services, setServices] = useState<HotelService[] | null>(null);
    const [pick, setPick] = useState<HotelService | null>(null);
    const [title, setTitle] = useState('');
    const [price, setPrice] = useState('');
    const [qty, setQty] = useState('1');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [draft] = useState(newDraft);

    useEffect(() => {
        hotelApi
            .services()
            .then((res: any) => setServices(isOk(res) ? (res.data.services ?? []).filter((s: HotelService) => s.is_available) : []))
            .catch(() => setServices([]));
    }, []);

    const save = async () => {
        setBusy(true);
        setError(null);
        try {
            const res: any = await hotelApi.addCharge(booking.id, pick ? { service: pick.id, quantity: qty, draft_id: draft } : { title: title.trim(), unit_price: price, quantity: qty, draft_id: draft });
            if (isOk(res)) onDone(res.data.room_booking);
            else setError(errorText(res, t("Not added.")));
        } catch {
            setError(t('Could not reach the server.'));
        } finally {
            setBusy(false);
        }
    };
    const amount = (pick ? Number(pick.price) : Number(price || 0)) * Number(qty || 0);

    return (
        <View style={{ gap: 10, marginTop: 4 }}>
            {!services ? <ActivityIndicator color={theme.primary} /> : null}
            <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                {(services ?? []).map((s) => (
                    <Pressable
                        key={s.id}
                        onPress={() => setPick(pick?.id === s.id ? null : s)}
                        style={{ paddingHorizontal: 12, height: 34, borderRadius: 999, justifyContent: 'center', borderWidth: 1, borderColor: pick?.id === s.id ? theme.primary : border, backgroundColor: pick?.id === s.id ? `${theme.primary}14` : 'transparent' }}
                    >
                        <Text style={{ color: pick?.id === s.id ? theme.primary : theme.text, fontFamily: theme.font.semibold, fontSize: 13.5 }}>
                            {s.title} · {kes(s.price)}
                            {s.unit_label && s.unit_label !== 'each' ? ` ${s.unit_label}` : ''}
                        </Text>
                    </Pressable>
                ))}
            </View>
            {services && !services.length ? <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5 }}>{t('No services listed yet (Hotel → Services). Type one below.')}</Text> : null}
            {!pick ? (
                <View className="flex-row" style={{ gap: 8 }}>
                    <View style={{ flex: 2 }}>
                        <CustomTextField label={t('Charge for')} value={title} onChangeText={setTitle} placeholder={t('e.g. Laundry — 3 shirts')} />
                    </View>
                    <View style={{ flex: 1 }}>
                        <CustomTextField label={t('Price (KES)')} value={price} onChangeText={setPrice} keyboardType="decimal-pad" />
                    </View>
                </View>
            ) : null}
            <CustomTextField label={pick ? t('How many ({unit_label})', { unit_label: pick.unit_label }) : t('How many')} value={qty} onChangeText={setQty} keyboardType="decimal-pad" />
            {error ? <Text style={{ color: C.danger, fontFamily: theme.font.medium, fontSize: 13.5 }}>{error}</Text> : null}
            <View className="flex-row" style={{ gap: 8 }}>
                <View style={{ flex: 1 }}>
                    <SheetButton label={amount > 0 ? t('Add {amount}', { amount: kes(amount) }) : t('Add')} icon="checkmark" disabled={!(amount > 0) || (!pick && title.trim().length < 2)} loading={busy} onPress={() => void save()} />
                </View>
                <View style={{ flex: 1 }}>
                    <SheetButton label={t('Cancel')} variant="ghost" onPress={onCancel} />
                </View>
            </View>
        </View>
    );
}
