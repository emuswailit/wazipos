// components/retailers/dispensing/DispensingPanel.tsx
//
// At the till (pharmacies, agrovets): shown when the cart holds prescription-only (POM)
// or controlled items. Captures the buyer and the prescription; the server checks it and
// writes the dispensing register (backend retailers/dispensing.py). Veterinary items show
// their withdrawal periods so the cashier tells the buyer.

import { C } from '@/utils/looks';
import type { DispensingDetails } from '@/hooks/useCreateOrder';
import { CustomTextField } from '@/components/common/CustomTextField';
import { useListTokens } from '@/components/common/listScreen';
import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import { Text, View } from 'react-native';
import { t as tx } from '@/utils/i18n';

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
    const tone = controlled ? C.danger : C.quiet;
    return (
        <View style={{ marginTop: 12, padding: 14, borderRadius: 18, borderWidth: 1, borderColor: `${tone}55`, backgroundColor: theme.panel, gap: 10 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Ionicons name={controlled ? 'lock-closed' : 'document-text-outline'} size={18} color={tone} />
                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15, flex: 1 }}>
                    {controlled ? tx('Controlled items — register entry required') : tx('Prescription-only items')}
                </Text>
            </View>
            {items.map((i) => (
                <View key={i.title} style={{ gap: 2 }}>
                    <Text style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 14 }}>
                        {i.title} · <Text style={{ color: i.supply_class === 'CONTROLLED' ? C.danger : C.quiet }}>{i.supply_class === 'CONTROLLED' ? tx('Controlled') : tx('Prescription only')}</Text>
                    </Text>
                    {i.withdrawal ? <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>{tx('{withdrawal} — tell the buyer', { withdrawal: i.withdrawal })}</Text> : null}
                </View>
            ))}
            <View style={{ height: 1, backgroundColor: border }} />
            <View style={{ flexDirection: 'row', gap: 8 }}>
                <View style={{ flex: 1 }}>
                    <CustomTextField label={tx('Buyer\'s name')} required value={value.buyer_name} onChangeText={set('buyer_name')} />
                </View>
                <View style={{ flex: 1 }}>
                    <CustomTextField label={tx('Buyer\'s phone')} required value={value.buyer_phone} onChangeText={set('buyer_phone')} keyboardType="phone-pad" />
                </View>
            </View>
            {controlled ? <CustomTextField label={tx('Buyer\'s ID number')} required value={value.buyer_id_number} onChangeText={set('buyer_id_number')} keyboardType="number-pad" /> : null}
            <View style={{ flexDirection: 'row', gap: 8 }}>
                <View style={{ flex: 1.3 }}>
                    <CustomTextField label={vet ? tx('Prescribing vet') : tx('Prescriber')} required={controlled} value={value.prescriber_name} onChangeText={set('prescriber_name')} placeholder={vet ? tx('Dr. …') : ''} />
                </View>
                <View style={{ flex: 1 }}>
                    <CustomTextField label={vet ? tx('KVB reg. no.') : tx('Reg. no.')} required={controlled} value={value.prescriber_reg_no} onChangeText={set('prescriber_reg_no')} />
                </View>
            </View>
            <CustomTextField label={controlled ? tx('Prescription / permit reference') : tx('Prescription reference')} required={controlled} value={value.prescription_ref} onChangeText={set('prescription_ref')} />
            {vet ? (
                <View style={{ flexDirection: 'row', gap: 8 }}>
                    <View style={{ flex: 1 }}>
                        <CustomTextField label={tx('Animals treated')} value={value.species} onChangeText={set('species')} placeholder={tx('e.g. 3 dairy cows')} />
                    </View>
                    <View style={{ flex: 1 }}>
                        <CustomTextField label={tx('For (condition)')} value={value.purpose} onChangeText={set('purpose')} placeholder={tx('e.g. mastitis')} />
                    </View>
                </View>
            ) : null}
            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>
                {controlled ? tx('Every field is needed for controlled items.') : vet ? tx('A vet\'s name and registration number, or a prescription reference, is needed.') : tx('Recorded in your dispensing register.')}
            </Text>
        </View>
    );
}
