// components/salons/shared.tsx — pieces shared by the barbershop / salon screens:
// a chip, the one bill (services + products), and the mobile money payment box.

import { C } from '@/utils/looks';
import { BillTaxNote } from '@/components/taxes/SaleTax';
import salonsApi, { errorText, isOk, kes, type SalonInvoice } from '@/api/salonsApi';
import { MobileMoneyGate } from '@/components/common/MobileMoneyGate';
import { CustomTextField } from '@/components/common/CustomTextField';
import { SheetButton, useListTokens } from '@/components/common/listScreen';
import { Pressable } from '@/components/common/StablePressable';
import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';
import { t } from '@/utils/i18n';

export function Chip({ label, active, onPress, icon }: { label: string; active?: boolean; onPress: () => void; icon?: keyof typeof Ionicons.glyphMap }) {
    const { theme, border } = useListTokens();
    return (
        <Pressable
            onPress={onPress}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, height: 36, borderRadius: 999, borderWidth: 1, borderColor: active ? theme.primary : border, backgroundColor: active ? `${theme.primary}14` : theme.panel }}
        >
            {icon ? <Ionicons name={icon} size={15} color={active ? theme.primary : theme.textDark} /> : null}
            <Text style={{ color: active ? theme.primary : theme.text, fontFamily: theme.font.semibold, fontSize: 14 }}>{label}</Text>
        </Pressable>
    );
}

export function Notice({ text, tone = 'danger' }: { text: string; tone?: 'danger' | 'success' | 'info' }) {
    const { theme } = useListTokens();
    const c = tone === 'danger' ? C.danger : tone === 'success' ? C.strong : theme.primary;
    return (
        <View className="flex-row items-center rounded-xl px-3 py-2" style={{ gap: 6, backgroundColor: `${c}1a` }}>
            <Ionicons name={tone === 'danger' ? 'alert-circle' : tone === 'success' ? 'checkmark-circle' : 'information-circle'} size={15} color={c} />
            <Text className="flex-1" style={{ color: c, fontFamily: theme.font.medium, fontSize: 13.5 }}>{text}</Text>
        </View>
    );
}

export function Row({ label, value, bold }: { label: string; value: string; bold?: boolean }) {
    const { theme } = useListTokens();
    return (
        <View className="flex-row justify-between gap-3" style={{ gap: 12 }}>
            <Text style={{ flexShrink: 1, color: theme.textDark, fontFamily: theme.font.medium, fontSize: 14 }}>{label}</Text>
            <Text className="flex-1 text-right" style={{ color: theme.text, fontFamily: bold ? theme.font.bold : theme.font.semibold, fontSize: bold ? 14.5 : 13 }}>{value}</Text>
        </View>
    );
}

/** The one bill: services and products, with totals. Staff may remove a line. */
export function InvoiceView({ invoice, onVoid, busyLine }: { invoice: SalonInvoice; onVoid?: (lineId: string) => void; busyLine?: string | null }) {
    const { theme, border } = useListTokens();
    const live = invoice.lines.filter((l) => !l.is_void);
    return (
        <View className="rounded-2xl p-3" style={{ gap: 8, borderWidth: 1, borderColor: border }}>
            <View className="flex-row items-center justify-between gap-3">
                <Text style={{ flexShrink: 1, color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{t('Bill {reference}', { reference: invoice.reference })}</Text>
                <Text style={{ color: invoice.is_paid ? C.strong : C.quiet, fontFamily: theme.font.bold, fontSize: 13.5 }}>
                    {invoice.status === 'CANCELLED' ? t('Cancelled') : invoice.is_paid ? t('Paid') : t('Due {amount_due}', { amount_due: kes(invoice.amount_due) })}
                </Text>
            </View>
            {live.length === 0 ? <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5 }}>{t('Nothing on the bill yet.')}</Text> : null}
            {live.map((l) => (
                <View key={l.id} className="flex-row items-center" style={{ gap: 8 }}>
                    <Ionicons name={l.kind === 'SERVICE' ? 'cut-outline' : 'cube-outline'} size={15} color={theme.textDark} />
                    <Text className="flex-1" style={{ color: theme.text, fontFamily: theme.font.medium, fontSize: 14 }} numberOfLines={1}>
                        {l.title}
                        {l.kind === 'PRODUCT' ? ` × ${Number(l.quantity)}` : ''}
                    </Text>
                    <Text style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 14 }}>{kes(l.amount)}</Text>
                    {onVoid && invoice.status !== 'CANCELLED' ? (
                        busyLine === l.id ? (
                            <ActivityIndicator size="small" color={theme.textDark} />
                        ) : (
                            <Pressable onPress={() => onVoid(l.id)} hitSlop={8} accessibilityLabel={t('Remove {title}', { title: l.title })}>
                                <Ionicons name="close-circle-outline" size={18} color={C.danger} />
                            </Pressable>
                        )
                    ) : null}
                </View>
            ))}
            <View style={{ height: 1, backgroundColor: border, marginVertical: 2 }} />
            {Number(invoice.services_total) > 0 && Number(invoice.products_total) > 0 ? (
                <>
                    <Row label={t('Services')} value={kes(invoice.services_total)} />
                    <Row label={t('Products')} value={kes(invoice.products_total)} />
                </>
            ) : null}
            <Row label={t('Total')} value={kes(invoice.total)} bold />
            <BillTaxNote tax={(invoice as any).tax} />
            {Number(invoice.paid) > 0 ? <Row label={t('Paid')} value={kes(invoice.paid)} /> : null}
        </View>
    );
}

/** Mobile money prompt for what's due on a bill, then waits for the PIN. */
export function InvoicePayment({ invoice, defaultPhone, onPaid, label }: { invoice: SalonInvoice; defaultPhone?: string | null; onPaid: (inv: SalonInvoice) => void; label?: string }) {
    const { theme } = useListTokens();
    const [phone, setPhone] = useState(defaultPhone || '');
    const [waiting, setWaiting] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const timer = useRef<ReturnType<typeof setInterval> | null>(null);
    const stop = () => {
        if (timer.current) clearInterval(timer.current);
        timer.current = null;
    };
    useEffect(() => stop, []);

    const poll = (reference: string) => {
        stop();
        let tries = 0;
        timer.current = setInterval(async () => {
            tries += 1;
            const res: any = await salonsApi.refreshPayment(reference).catch(() => null);
            if (isOk(res)) {
                const p = res.data.payment;
                if (p.status === 'SUCCESS') {
                    stop();
                    setWaiting(false);
                    onPaid(p.invoice);
                } else if (p.status === 'FAILED') {
                    stop();
                    setWaiting(false);
                    setError(p.description || t('The payment did not go through.'));
                }
            }
            if (tries > 45) {
                stop();
                setWaiting(false);
                setError(t('Still waiting for the payment. Check the mobile money messages, then refresh.'));
            }
        }, 4000);
    };

    const pay = async () => {
        setBusy(true);
        setError(null);
        try {
            const res: any = await salonsApi.pay(invoice.id, phone.replace(/\s+/g, ''));
            if (isOk(res)) {
                setWaiting(true);
                poll(res.data.payment.reference);
            } else setError(errorText(res, t("Could not start the payment.")));
        } catch {
            setError(t('Could not reach the server.'));
        } finally {
            setBusy(false);
        }
    };

    if (waiting) {
        return (
            <View className="items-center rounded-2xl p-4" style={{ gap: 8, backgroundColor: `${theme.primary}0d` }}>
                <ActivityIndicator color={theme.primary} />
                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15 }}>{t('Check the phone')}</Text>
                <Text className="text-center" style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5 }}>
                    {t('Enter the mobile money PIN to pay {amount_due}. This updates by itself.', { amount_due: kes(invoice.amount_due) })}
                </Text>
            </View>
        );
    }
    return (
        <MobileMoneyGate seller={invoice.salon}>
            <View style={{ gap: 10 }}>
                <CustomTextField label={t('Mobile money number')} value={phone} onChangeText={setPhone} placeholder="0712345678" keyboardType="phone-pad" />
                {error ? <Notice text={error} /> : null}
                <SheetButton
                    label={label ?? t('Pay {amount_due} with mobile money', { amount_due: kes(invoice.amount_due) })}
                    icon="phone-portrait-outline"
                    loading={busy}
                    loadingLabel={t('Sending prompt…')}
                    disabled={phone.replace(/\D/g, '').length < 9}
                    onPress={() => void pay()}
                />
            </View>
        </MobileMoneyGate>
    );
}
