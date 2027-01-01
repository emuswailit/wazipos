// components/transport/matatu.tsx
//
// Pieces the matatu screens share (crew desk and sacco console):
//   TripTermsSheet   the conductor sets where the trip starts and ends and the fare
//   PayPanel         the paybill and account number passengers pay to, and a big card to show them
//   FareList         payments with how they were paid and whether they match the trip's fare
//   CollectFareSheet cash, or an M-Pesa prompt to the passenger's phone
// Backend: transport/utils/trip_utils.py, matatu.py, payments/utils/offline_callback.py.

import { C } from '@/utils/looks';
import transportApi, { ksh, type FareCheck, type FareKind, type FareRow, type PayDetails, type TripTerms } from '@/api/transportApi';
import { CustomTextField } from '@/components/common/CustomTextField';
import { AdminFormSheet, AdminSheet, ChoiceChips, FormRow, FormSection, SheetButton, useListTokens } from '@/components/common/listScreen';
import { Ionicons } from '@expo/vector-icons';
import React, { useState } from 'react';
import { Text, useWindowDimensions, View } from 'react-native';
import { Muted, PickList, Pill, useFields, useSubmit } from './ui';
import { t } from '@/utils/i18n';

export const isPaid = (s: string) => s === 'SUCCESS' || s === 'SETTLED';
export const tripTitle = (x: TripTerms) => (x.origin && x.destination ? `${x.origin} → ${x.destination}` : x.route_title || t('Trip'));

export const kindLabel = (k: FareKind) =>
    ({ PAYBILL: t('Paybill'), PROMPT: t('M-Pesa prompt'), WALLET: t('WaziPOS wallet'), CASH: t('Cash'), OTHER: t('Other') })[k];
const KIND_ICON: Record<FareKind, React.ComponentProps<typeof Ionicons>['name']> = {
    PAYBILL: 'keypad-outline',
    PROMPT: 'phone-portrait-outline',
    WALLET: 'wallet-outline',
    CASH: 'cash-outline',
    OTHER: 'receipt-outline',
};

/** "2 passengers", "KSh 30 short", "2 passengers + KSh 50"; nothing when the trip had no fare. */
export function checkText(c: FareCheck): { label: string; color: string } | null {
    if (c.status === 'NONE') return null;
    if (c.status === 'UNDER') return { label: t('{amount} short', { amount: ksh(c.difference) }), color: C.danger };
    const people = c.passengers === 1 ? t('1 passenger') : t('{n} passengers', { n: c.passengers ?? 0 });
    return c.status === 'OVER' ? { label: t('{people} + {amount} extra', { people, amount: ksh(c.difference) }), color: C.quiet } : { label: people, color: C.strong };
}

/* ------------------------------------------------------------------ trip */

/**
 * Start a trip, or (`edit`) change the open one. `from` fills the fields: the last trip, or the way back.
 * A saved route is optional: picking one alone sells its own stops and fares.
 */
export function TripTermsSheet({
    vehicle,
    vehicles,
    routes = [],
    from,
    edit,
    tokensFromMe,
    onClose,
    onSaved,
}: {
    vehicle?: { id: string; registration: string };
    vehicles?: { id: string; title: string; sub?: string; routes?: { id: string; title: string }[] }[];
    routes?: { id: string; title: string }[];
    from?: { origin: string | null; destination: string | null; fare: string | null } | null;
    edit?: string;
    /** The trip's tokens are the crew member's own (TripTokens.tsx). */
    tokensFromMe?: boolean;
    onClose: () => void;
    onSaved: () => void;
}) {
    const { v, set, bind } = useFields({
        vehicle: vehicle?.id ?? '',
        origin: from?.origin ?? '',
        destination: from?.destination ?? '',
        fare: from?.fare ? String(Number(from.fare)) : '',
        route: '',
    });
    const s = useSubmit();
    const picked = vehicles?.find((x) => x.id === v.vehicle);
    const saved = picked?.routes ?? routes;
    const any = !!(v.origin.trim() || v.destination.trim() || v.fare.trim());
    const save = () => {
        if (!v.vehicle) return s.setError(t('Pick the vehicle.'));
        if (any || !v.route) {
            if (!v.origin.trim() || !v.destination.trim()) return s.setError(t('Enter where the trip starts and where it ends.'));
            const fare = Number(v.fare);
            if (!Number.isInteger(fare) || fare < 1) return s.setError(t('Enter the fare in whole shillings.'));
        }
        const terms = any ? { origin: v.origin.trim(), destination: v.destination.trim(), fare: v.fare.trim() } : {};
        // REPLACED 2026-12-31 (independent matatus and trip tokens): earlier code, kept for reference
        // void s.run(() => transportApi.saveTrip(edit ? { trip_id: edit, ...terms } : { vehicle: v.vehicle, ...(v.route ? { route: v.route } : {}), ...terms }), onSaved);
        void s.run(() => transportApi.saveTrip(edit ? { trip_id: edit, ...terms } : { vehicle: v.vehicle, ...(v.route ? { route: v.route } : {}), ...(tokensFromMe ? { tokens_from: 'ME' } : {}), ...terms }), onSaved);
    };
    return (
        <AdminFormSheet
            visible
            onClose={onClose}
            title={edit ? t('Change this trip') : t('Start a trip')}
            subtitle={vehicle?.registration ?? t('The vehicle’s open trip, if any, is closed.')}
            icon={edit ? 'create-outline' : 'play-outline'}
            submitLabel={edit ? t('Save') : t('Start trip')}
            submitting={s.saving}
            onSubmit={save}
            error={s.error}
            width={560}
        >
            {vehicles ? (
                <FormSection title={t('Vehicle')}>
                    <PickList label={t('Vehicle')} options={vehicles} value={v.vehicle} onChange={(x: string) => { set('vehicle', x); set('route', ''); }} empty={t('No active vehicles.')} />
                </FormSection>
            ) : null}
            <FormSection title={t('Where and how much')} hint={edit ? t('Fares already paid keep the old fare.') : undefined}>
                <FormRow>
                    <CustomTextField label={t('From')} placeholder={t('e.g. Nairobi CBD')} autoCapitalize="words" {...bind('origin')} />
                    <CustomTextField label={t('To')} placeholder={t('e.g. Rongai')} autoCapitalize="words" {...bind('destination')} />
                </FormRow>
                <SheetButton label={t('Swap')} icon="swap-horizontal-outline" variant="ghost" onPress={() => { const a = v.origin; set('origin', v.destination); set('destination', a); }} />
                <CustomTextField label={t('Fare per passenger (KSh)')} keyboardType="number-pad" value={v.fare} onChangeText={(x: string) => set('fare', x.replace(/[^\d]/g, ''))} />
            </FormSection>
            {!edit && saved.length ? (
                <FormSection title={t('Saved route')} hint={t('Optional. A route on its own uses the stops and fares your sacco set.')}>
                    <PickList label={t('Route')} options={saved} value={v.route} onChange={(x: string) => set('route', x)} allowNone />
                </FormSection>
            ) : null}
        </AdminFormSheet>
    );
}

/* ------------------------------------------------------------------ paying */

/** Never cut short: a passenger copies it. Long numbers get their own line and shrink to the width there is. */
function BigNumber({ label, value, size = 26 }: { label: string; value: string; size?: number }) {
    const { theme } = useListTokens();
    const room = Math.min(useWindowDimensions().width, 620) - 90;
    const fits = Math.min(size, room / (value.length * 0.68));
    return (
        <View style={{ flexGrow: 1, flexBasis: Math.min(room, value.length * fits * 0.68), gap: 2 }}>
            <Text style={{ color: theme.textDark, fontFamily: theme.font.bold, fontSize: 12.5 }}>{label}</Text>
            <Text selectable style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: fits, letterSpacing: 0.5 }}>
                {value}
            </Text>
        </View>
    );
}

/** How passengers pay this vehicle from any phone, without the app. */
// REPLACED 2026-12-31 (independent matatus and trip tokens): earlier code, kept for reference
// export function PayPanel({ pay, registration, fare, sacco }: { pay: PayDetails; registration: string; fare?: string | null; sacco?: string }) {
export function PayPanel({ pay, registration, fare, sacco, note }: { note?: string; pay: PayDetails; registration: string; fare?: string | null; sacco?: string }) {
    const { theme } = useListTokens();
    const [show, setShow] = useState(false);
    if (!pay.account)
        return (
            <View className="rounded-xl p-3" style={{ backgroundColor: C.a(C.quiet, 0.1), gap: 2 }}>
                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{t('Cash only for now')}</Text>
                {
                // REPLACED 2026-12-31 (independent matatus and trip tokens): earlier code, kept for reference
                // <Muted>{t('{registration} has no wallet, so M-Pesa has nowhere to go. The vehicle’s owner opens it from their own crew desk.', { registration })}</Muted>
                }
                <Muted>{note ?? t('{registration} has no wallet, so M-Pesa has nowhere to go. The vehicle’s owner opens it from their own crew desk.', { registration })}</Muted>
            </View>
        );
    const numbers = (size?: number) => (
        <View className="flex-row flex-wrap" style={{ gap: 14 }}>
            {pay.paybill ? <BigNumber label={t('Paybill')} value={pay.paybill} size={size} /> : null}
            <BigNumber label={t('Account number')} value={pay.account!} size={size} />
            {fare ? <BigNumber label={t('Fare')} value={ksh(fare)} size={size} /> : null}
        </View>
    );
    return (
        <View className="rounded-xl p-3" style={{ backgroundColor: `${theme.primary}12`, gap: 10 }}>
            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{pay.paybill ? t('Lipa na M-Pesa') : t('Pay number')}</Text>
            {numbers()}
            {!pay.paybill ? <Muted>{t('The paybill number isn’t set on WaziPOS yet. Passengers can use this pay number in the WaziPOS app or on USSD.')}</Muted> : null}
            {pay.pays === 'SACCO' ? <Muted>{t('This account is {sacco}’s wallet: the vehicle has none of its own.', { sacco: sacco ?? t('the sacco') })}</Muted> : null}
            <SheetButton label={t('Show passengers')} icon="expand-outline" variant="secondary" onPress={() => setShow(true)} />
            {show ? (
                <AdminSheet visible onClose={() => setShow(false)} title={t('Pay your fare · {registration}', { registration })} icon="phone-portrait-outline" width={620}>
                    <View style={{ gap: 22, paddingVertical: 10 }}>
                        {numbers(46)}
                        {pay.paybill ? <Muted>{t('M-Pesa → Lipa na M-Pesa → Pay Bill. Enter the paybill, the account number and the fare.')}</Muted> : <Muted>{t('WaziPOS app → Pay fare, then type this number.')}</Muted>}
                    </View>
                </AdminSheet>
            ) : null}
        </View>
    );
}

/* ------------------------------------------------------------------ payments */

export function FareList({ rows, showVehicle, onPress }: { rows: FareRow[]; showVehicle?: boolean; onPress?: (r: FareRow) => void }) {
    const { theme, cardBorder } = useListTokens();
    return (
        <View>
            {rows.map((r, i) => {
                const check = isPaid(r.status) ? checkText(r.check) : null;
                const time = new Date(r.created).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
                return (
                    <View key={r.id} className="flex-row items-center" style={{ gap: 10, paddingVertical: 9, borderTopWidth: i ? 1 : 0, borderTopColor: cardBorder }}>
                        <Ionicons name={KIND_ICON[r.kind]} size={18} color={isPaid(r.status) ? C.strong : r.status === 'FAILED' ? C.danger : C.quiet} />
                        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                            <Text numberOfLines={1} style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>
                                {[showVehicle ? r.registration : null, kindLabel(r.kind), r.phone].filter(Boolean).join(' · ')}
                            </Text>
                            <Muted>{[time, r.kind === 'CASH' ? null : r.reference].filter(Boolean).join(' · ')}</Muted>
                        </View>
                        <View style={{ alignItems: 'flex-end', gap: 3 }}>
                            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{ksh(r.amount)}</Text>
                            {r.status === 'FAILED' ? <Pill label={t('Not paid')} color={C.danger} /> : !isPaid(r.status) ? <Pill label={t('Waiting')} color={C.quiet} /> : check ? <Pill label={check.label} color={check.color} /> : null}
                        </View>
                        {onPress ? <SheetButton label={t('Assign')} variant="secondary" onPress={() => onPress(r)} /> : null}
                    </View>
                );
            })}
        </View>
    );
}

/** Take a fare on the open trip. Paybill payments record themselves, so they are never entered here. */
export function CollectFareSheet({ vehicle, trip, canPrompt, onClose, onDone }: { vehicle: { id: string; registration: string }; trip: TripTerms; canPrompt: boolean; onClose: () => void; onDone: (msg: string) => void }) {
    const { v, set, bind } = useFields({ passengers: '1', method: 'CASH' as 'CASH' | 'MOBILE', phone: '', amount: '' });
    const s = useSubmit();
    const n = Math.max(0, Math.floor(Number(v.passengers) || 0));
    const total = v.amount.trim() ? Number(v.amount) : n * Number(trip.fare ?? 0);
    const save = () => {
        if (n < 1) return s.setError(t('Enter how many passengers.'));
        if (!(total > 0)) return s.setError(t('Enter the amount.'));
        if (v.method === 'MOBILE' && !/^(\+?254|0)?[17]\d{8}$/.test(v.phone.replace(/\s+/g, ''))) return s.setError(t('Enter the passenger’s M-Pesa number.'));
        void s.run(async () => {
            await transportApi.collectFare({ vehicle: vehicle.id, method: v.method, passengers: n, ...(v.method === 'MOBILE' ? { phone: v.phone.replace(/\s+/g, '') } : {}), ...(v.amount.trim() ? { amount: Number(v.amount) } : {}) });
            return v.method === 'MOBILE' ? t('A prompt for {amount} went to {phone}. It counts once they enter their PIN.', { amount: ksh(total), phone: v.phone }) : t('{amount} cash recorded.', { amount: ksh(total) });
        }, onDone);
    };
    return (
        <AdminFormSheet visible onClose={onClose} title={t('Take a fare · {registration}', { registration: vehicle.registration })} subtitle={tripTitle(trip)} icon="cash-outline" submitLabel={total > 0 ? (v.method === 'CASH' ? t('Record {amount}', { amount: ksh(total) }) : t('Ask for {amount}', { amount: ksh(total) })) : t('Record')} submitting={s.saving} onSubmit={save} error={s.error} width={520}>
            <FormSection title={t('Passengers')}>
                <ChoiceChips options={['1', '2', '3', '4', '5'].map((x) => ({ value: x, label: x }))} value={v.passengers} onChange={(x) => set('passengers', x)} />
                <FormRow>
                    <CustomTextField label={t('How many')} keyboardType="number-pad" {...bind('passengers')} />
                    <CustomTextField label={t('Different amount (KSh)')} placeholder={trip.fare ? ksh(n * Number(trip.fare)) : ''} keyboardType="number-pad" value={v.amount} onChangeText={(x: string) => set('amount', x.replace(/[^\d]/g, ''))} />
                </FormRow>
            </FormSection>
            <FormSection title={t('Payment')}>
                <ChoiceChips<'CASH' | 'MOBILE'> options={[{ value: 'CASH', label: t('Cash') }, ...(canPrompt ? [{ value: 'MOBILE' as const, label: t('M-Pesa prompt') }] : [])]} value={v.method} onChange={(x) => set('method', x)} />
                {v.method === 'MOBILE' ? (
                    <CustomTextField label={t('Passenger’s M-Pesa number')} keyboardType="phone-pad" placeholder={t('07XX XXX XXX')} {...bind('phone')} />
                ) : (
                    <Muted>{t('Record only cash you are holding. Paybill payments appear on their own: adding them here would count them twice.')}</Muted>
                )}
            </FormSection>
        </AdminFormSheet>
    );
}
