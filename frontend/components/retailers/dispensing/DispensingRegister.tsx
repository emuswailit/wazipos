// components/retailers/dispensing/DispensingRegister.tsx — the dispensing register
// (pharmacies, agrovets): every prescription-only and controlled item sold, who bought it,
// on whose prescription, the batch and who sold it. Read-only; for inspections.

import { C } from '@/utils/looks';
import boutiqueApi, { errorText, isOk, type DispensingRow } from '@/api/boutiqueApi';
import { DateField } from '@/components/common/DateField';
import { AdminBadgePill, ResponsiveRecords, SearchField, useListTokens, type RecordColumn } from '@/components/common/listScreen';
import { Chip, Notice } from '@/components/salons/shared';
import { useFocusEffect } from 'expo-router';
import React, { useCallback, useState } from 'react';
import { ActivityIndicator, ScrollView, Text, View } from 'react-native';
import { t as tx } from '@/utils/i18n';

const monthAgo = () => {
    const d = new Date();
    d.setDate(d.getDate() - 30);
    return d.toISOString().slice(0, 10);
};

const classBadge = (r: DispensingRow) => (
    <AdminBadgePill badge={{ label: r.supply_class === 'CONTROLLED' ? tx('Controlled') : tx('Prescription'), tone: r.supply_class === 'CONTROLLED' ? 'danger' : 'warning' } as any} />
);
const join = (parts: (string | null | undefined | false)[]) => parts.filter(Boolean).join(' · ') || '—';

/** Wide screens: one register line per row. */
const COLUMNS: RecordColumn<DispensingRow>[] = [
    { key: 'when', label: 'Date', flex: 1.1, render: (r) => new Date(r.created).toLocaleString() },
    { key: 'item', label: 'Item', flex: 1.6, render: (r) => `${r.product_title} × ${Number(r.quantity)}` },
    { key: 'class', label: 'Class', flex: 0.9, render: classBadge },
    { key: 'buyer', label: 'Buyer', flex: 1.6, render: (r) => join([r.buyer_name, r.buyer_phone, r.buyer_id_number ? `ID ${r.buyer_id_number}` : null]) },
    { key: 'rx', label: 'Prescription', flex: 1.6, render: (r) => join([r.prescriber_name, r.prescriber_reg_no ? `reg ${r.prescriber_reg_no}` : null, r.prescription_ref ? `ref ${r.prescription_ref}` : null, r.species, r.purpose, r.withdrawal_note]) },
    { key: 'order', label: 'Order / batch', flex: 1.1, render: (r) => join([r.order_number, r.batch ? `batch ${r.batch}` : null]) },
    { key: 'by', label: 'Sold by', flex: 1, render: (r) => r.dispensed_by || '—' },
];

export default function DispensingRegister() {
    const { theme, border } = useListTokens();
    const [rows, setRows] = useState<DispensingRow[]>([]);
    const [q, setQ] = useState('');
    const [cls, setCls] = useState<'' | 'POM' | 'CONTROLLED'>('');
    const [from, setFrom] = useState(monthAgo());
    const [to, setTo] = useState('');
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);

    const load = useCallback(async () => {
        setLoading(true);
        const res: any = await boutiqueApi.register({ q: q.trim() || undefined, supply_class: cls || undefined, from: from || undefined, to: to || undefined }).catch(() => null);
        setLoading(false);
        if (isOk(res)) {
            setRows(res.data.records ?? []);
            setError(null);
        } else setError(errorText(res, tx("Could not load the register.")));
    }, [q, cls, from, to]);
    useFocusEffect(
        useCallback(() => {
            const t = setTimeout(() => void load(), 250);
            return () => clearTimeout(t);
        }, [load]),
    );

    return (
        <ScrollView style={{ flex: 1, backgroundColor: theme.background }} contentContainerStyle={{ padding: 14, gap: 12, maxWidth: 1400, width: '100%', alignSelf: 'center' }}>
            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 22 }}>{tx('Dispensing register')}</Text>
            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 14 }}>
                {tx('Prescription-only and controlled items sold at the counter — recorded automatically at each sale.')}
            </Text>
            <SearchField value={q} onChangeText={setQ} placeholder={tx('Item, buyer or prescriber')} />
            <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                <Chip label={tx('All')} active={!cls} onPress={() => setCls('')} />
                <Chip label={tx('Prescription only')} active={cls === 'POM'} onPress={() => setCls('POM')} />
                <Chip label={tx('Controlled')} icon="lock-closed-outline" active={cls === 'CONTROLLED'} onPress={() => setCls('CONTROLLED')} />
            </View>
            <View className="flex-row" style={{ gap: 10 }}>
                <View style={{ flex: 1 }}>
                    <DateField label={tx('From')} value={from} onChangeText={setFrom} />
                </View>
                <View style={{ flex: 1 }}>
                    <DateField label={tx('To')} value={to} onChangeText={setTo} />
                </View>
            </View>
            {error ? <Notice text={error} /> : null}
            {loading ? <ActivityIndicator color={theme.primary} /> : null}
            {!loading && !rows.length && !error ? <Notice tone="info" text={tx('Nothing recorded for these filters.')} /> : null}
            <ResponsiveRecords
                rows={rows}
                keyOf={(r) => r.id}
                columns={COLUMNS}
                renderCard={(r) => (
                    <View style={{ padding: 12, borderRadius: 14, borderWidth: 1, borderColor: border, backgroundColor: theme.panel, gap: 4 }}>
                        <View className="flex-row items-center" style={{ gap: 8 }}>
                            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14, flex: 1 }}>{r.product_title} × {Number(r.quantity)}</Text>
                            <AdminBadgePill badge={{ label: r.supply_class === 'CONTROLLED' ? tx('Controlled') : tx('Prescription'), tone: r.supply_class === 'CONTROLLED' ? 'danger' : 'warning' } as any} />
                        </View>
                        <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>
                            {new Date(r.created).toLocaleString()} · {r.order_number || tx('order')}{r.batch ? tx(' · batch {batch}', { batch: r.batch }) : ''}{r.dispensed_by ? tx(' · by {dispensed_by}', { dispensed_by: r.dispensed_by }) : ''}
                        </Text>
                        <Text style={{ color: theme.text, fontFamily: theme.font.medium, fontSize: 13.5 }}>
                            {tx('Buyer:')} {[r.buyer_name, r.buyer_phone, r.buyer_id_number ? `ID ${r.buyer_id_number}` : null].filter(Boolean).join(' · ')}
                        </Text>
                        {r.prescriber_name || r.prescription_ref ? (
                            <Text style={{ color: theme.text, fontFamily: theme.font.medium, fontSize: 13.5 }}>
                                {tx('Prescription:')} {[r.prescriber_name, r.prescriber_reg_no ? `reg ${r.prescriber_reg_no}` : null, r.prescription_ref ? `ref ${r.prescription_ref}` : null].filter(Boolean).join(' · ')}
                            </Text>
                        ) : null}
                        {r.species || r.purpose ? <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>{[r.species, r.purpose].filter(Boolean).join(' · ')}</Text> : null}
                        {r.withdrawal_note ? <Text style={{ color: C.quiet, fontFamily: theme.font.semibold, fontSize: 13 }}>{r.withdrawal_note}</Text> : null}
                    </View>
                )}
            />
        </ScrollView>
    );
}
