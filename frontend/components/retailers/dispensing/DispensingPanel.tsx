// components/retailers/dispensing/DispensingPanel.tsx
//
// At the till (pharmacies, agrovets): shown when the cart holds prescription-only (POM)
// or controlled items. Captures the buyer and the prescription; the server checks it and
// writes the dispensing register (backend retailers/dispensing.py). Veterinary items show
// their withdrawal periods so the cashier tells the buyer.

import type { DispensingDetails } from '@/hooks/useCreateOrder';
import { CustomTextField } from '@/components/common/CustomTextField';
import { useListTokens } from '@/components/common/listScreen';
import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import { Text, View } from 'react-native';

export default function DispensingPanel({ items, value, onChange, entityType }: {
    items: { title: string; supply_class: 'POM' | 'CONTROLLED'; withdrawal: string | null }[];
    value: DispensingDetails;
    onChange: (v: DispensingDetails) => void;
    entityType?: string | null;
}) {
    const { theme, border } = useListTokens();
    if (!items.length) return null;
    const controlled = items.some((i) => i.supply_class === 'CONTROLLED');
    const vet = entityType === 'AgrovetRetailer';
    const set = (k: keyof DispensingDetails) => (t: string) => onChange({ ...value, [k]: t });
    const tone = controlled ? '#dc2626' : '#d97706';
    return (
        <View style={{ marginTop: 12, padding: 14, borderRadius: 18, borderWidth: 1, borderColor: `${tone}55`, backgroundColor: theme.panel, gap: 10 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Ionicons name={controlled ? 'lock-closed' : 'document-text-outline'} size={18} color={tone} />
                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15, flex: 1 }}>
                    {controlled ? 'Controlled items — register entry required' : 'Prescription-only items'}
                </Text>
            </View>
            {items.map((i) => (
                <View key={i.title} style={{ gap: 2 }}>
                    <Text style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 13 }}>
                        {i.title} · <Text style={{ color: i.supply_class === 'CONTROLLED' ? '#dc2626' : '#d97706' }}>{i.supply_class === 'CONTROLLED' ? 'Controlled' : 'Prescription only'}</Text>
                    </Text>
                    {i.withdrawal ? <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12 }}>{i.withdrawal} — tell the buyer</Text> : null}
                </View>
            ))}
            <View style={{ height: 1, backgroundColor: border }} />
            <View style={{ flexDirection: 'row', gap: 8 }}>
                <View style={{ flex: 1 }}>
                    <CustomTextField label="Buyer's name" required value={value.buyer_name} onChangeText={set('buyer_name')} />
                </View>
                <View style={{ flex: 1 }}>
                    <CustomTextField label="Buyer's phone" required value={value.buyer_phone} onChangeText={set('buyer_phone')} keyboardType="phone-pad" />
                </View>
            </View>
            {controlled ? <CustomTextField label="Buyer's ID number" required value={value.buyer_id_number} onChangeText={set('buyer_id_number')} keyboardType="number-pad" /> : null}
            <View style={{ flexDirection: 'row', gap: 8 }}>
                <View style={{ flex: 1.3 }}>
                    <CustomTextField label={vet ? 'Prescribing vet' : 'Prescriber'} required={controlled} value={value.prescriber_name} onChangeText={set('prescriber_name')} placeholder={vet ? 'Dr. …' : ''} />
                </View>
                <View style={{ flex: 1 }}>
                    <CustomTextField label={vet ? 'KVB reg. no.' : 'Reg. no.'} required={controlled} value={value.prescriber_reg_no} onChangeText={set('prescriber_reg_no')} />
                </View>
            </View>
            <CustomTextField label={controlled ? 'Prescription / permit reference' : 'Prescription reference'} required={controlled} value={value.prescription_ref} onChangeText={set('prescription_ref')} />
            {vet ? (
                <View style={{ flexDirection: 'row', gap: 8 }}>
                    <View style={{ flex: 1 }}>
                        <CustomTextField label="Animals treated" value={value.species} onChangeText={set('species')} placeholder="e.g. 3 dairy cows" />
                    </View>
                    <View style={{ flex: 1 }}>
                        <CustomTextField label="For (condition)" value={value.purpose} onChangeText={set('purpose')} placeholder="e.g. mastitis" />
                    </View>
                </View>
            ) : null}
            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 11.5 }}>
                {controlled ? 'Every field is needed for controlled items.' : vet ? "A vet's name and registration number, or a prescription reference, is needed." : 'Recorded in your dispensing register.'}
            </Text>
        </View>
    );
}
