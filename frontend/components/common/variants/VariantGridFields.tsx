// components/common/variants/VariantGridFields.tsx — pick the sizes and colours a product comes
// in (Formik fields `size_scale`, `sizes: string[]`, `colors: {name, hex}[]`). Used on product
// forms (WaziPOS admin, manufacturers). Saving adds the missing size x colour variants
// (backend products/variants.py); existing ones are kept. Prices and stock are per business.

import { COLOR_SWATCHES } from '@/api/boutiqueApi';
import { CustomTextField } from '@/components/common/CustomTextField';
import { useListTokens } from '@/components/common/listScreen';
import { Pressable } from '@/components/common/StablePressable';
import { useFormikContext } from 'formik';
import React, { useState } from 'react';
import { Text, View } from 'react-native';
import { t } from '@/utils/i18n';

export const SIZE_SCALE_SIZES: Record<string, string[]> = {
    CLOTHING: ['XS', 'S', 'M', 'L', 'XL', 'XXL', 'XXXL'],
    SHOES_EU: ['35', '36', '37', '38', '39', '40', '41', '42', '43', '44', '45', '46', '47'],
    WAIST: ['28', '30', '32', '34', '36', '38', '40', '42'],
    KIDS: ['0-3M', '3-6M', '6-12M', '1-2Y', '3-4Y', '5-6Y', '7-8Y', '9-10Y', '11-12Y', '13Y'],
    ONE_SIZE: ['ONE SIZE'],
    CUSTOM: [],
};

function Pill({ label, active, onPress, hex }: { label: string; active: boolean; onPress: () => void; hex?: string }) {
    const { theme, border } = useListTokens();
    return (
        <Pressable onPress={onPress} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10, height: 32, borderRadius: 999, borderWidth: 1, borderColor: active ? theme.primary : border, backgroundColor: active ? `${theme.primary}14` : theme.panel }}>
            {hex !== undefined ? <View style={{ width: 13, height: 13, borderRadius: 7, borderWidth: 1, borderColor: border, backgroundColor: hex || '#ccc' }} /> : null}
            <Text style={{ color: active ? theme.primary : theme.text, fontFamily: theme.font.semibold, fontSize: 12.5 }}>{label}</Text>
        </Pressable>
    );
}

export default function VariantGridFields() {
    const { theme } = useListTokens();
    const f = useFormikContext<any>();
    const scale = String(f.values.size_scale || '');
    const sizes: string[] = f.values.sizes ?? [];
    const colors: { name: string; hex: string }[] = f.values.colors ?? [];
    const [customSize, setCustomSize] = useState('');
    const [customColor, setCustomColor] = useState('');
    if (!scale) return null;
    const allSizes = Array.from(new Set([...(SIZE_SCALE_SIZES[scale] ?? []), ...sizes]));
    const toggleSize = (s: string) => f.setFieldValue('sizes', sizes.includes(s) ? sizes.filter((x) => x !== s) : [...sizes, s]);
    const toggleColor = (c: { name: string; hex: string }) =>
        f.setFieldValue('colors', colors.some((x) => x.name === c.name) ? colors.filter((x) => x.name !== c.name) : [...colors, c]);
    const combos = Math.max(1, sizes.length) * Math.max(1, colors.length);
    return (
        <View style={{ gap: 8 }}>
            <Text style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 13 }}>{t('Sizes')}</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                {allSizes.map((s) => <Pill key={s} label={s} active={sizes.includes(s)} onPress={() => toggleSize(s)} />)}
            </View>
            <CustomTextField
                value={customSize}
                onChangeText={setCustomSize}
                placeholder={t('Another size, then Enter (e.g. 44 or 32x34)')}
                onSubmitEditing={() => {
                    const s = customSize.trim().toUpperCase();
                    if (s && !sizes.includes(s)) f.setFieldValue('sizes', [...sizes, s]);
                    setCustomSize('');
                }}
            />
            <Text style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 13 }}>{t('Colours')}</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                {[...COLOR_SWATCHES, ...colors.filter((c) => !COLOR_SWATCHES.some((s) => s.name === c.name))].map((c) => (
                    <Pill key={c.name} label={c.name} hex={c.hex} active={colors.some((x) => x.name === c.name)} onPress={() => toggleColor(c)} />
                ))}
            </View>
            <CustomTextField
                value={customColor}
                onChangeText={setCustomColor}
                placeholder={t('Another colour, then Enter (e.g. Mustard)')}
                onSubmitEditing={() => {
                    const c = customColor.trim();
                    if (c && !colors.some((x) => x.name.toLowerCase() === c.toLowerCase())) f.setFieldValue('colors', [...colors, { name: c, hex: '' }]);
                    setCustomColor('');
                }}
            />
            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12 }}>
                {sizes.length || colors.length ? t('{combos} size / colour combination{value} will be added (existing ones are kept).', { combos, value: combos === 1 ? '' : 's' }) : t('Pick sizes and / or colours — or add them later under Sizes & colours.')}
            </Text>
        </View>
    );
}
