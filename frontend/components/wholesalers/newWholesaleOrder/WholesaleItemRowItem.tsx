// components/wholesalers/newWholesaleOrder/WholesaleItemRowItem.tsx

import {
    useFocusClear,
    WholesaleInventoryPicker,
} from '@/components/common';
import { useAuth } from '@/context/AuthContext';
import type { WholesalerReceipt } from '@/databases/types';
import { AmountField, money, PosCard, QtyStepper, Segmented, ValueTile } from '@/components/ui/pos';
import { ScanLine, Trash2 } from 'lucide-react-native';
import React from 'react';
import { Platform, Pressable, Text, View } from 'react-native';

const pointer = Platform.OS === 'web' ? ({ cursor: 'pointer' } as any) : null;
import { type SaleUnit, partLabel, plural, sellsInParts, stockLabel, totalParts } from '@/utils/parts';
import { rungTerms, sellRungs, stockRung } from '@/utils/units';
import type { WholesaleItemRow } from './useWholesaleOrderForm';
import { t } from '@/utils/i18n';

interface WholesaleItemRowItemProps {
    row: WholesaleItemRow;
    index: number;
    onUpdateRow: (
        id: string,
        updatedFields: Partial<WholesaleItemRow>
    ) => void;
    onRemoveRow: (id: string) => void;
    onScanTrigger: () => void;
}

export default function WholesaleItemRowItem({
    row,
    index,
    onUpdateRow,
    onRemoveRow,
    onScanTrigger,
}: WholesaleItemRowItemProps) {
    const { theme } = useAuth();

    /* -------- Derived -------- */
    const qty = Number(row.purchased_quantity) || 0;
    const price = Number(row.item_price) || 0;
    const total = Number(row.item_price_total) || 0;
    const stock = Number(row.available);

    /* -------- Focus-clear -------- */
    const qtyFocus = useFocusClear({
        value: String(row.purchased_quantity ?? ''),
        setValue: (next) =>
            onUpdateRow(row.id, {
                purchased_quantity: next,
            }),
    });

    const discFocus = useFocusClear({
        value: String(row.item_price_discount ?? ''),
        setValue: (next) =>
            onUpdateRow(row.id, {
                item_price_discount: next,
            }),
    });

    /* -------- Whole units or parts (products sold in parts) -------- */
    const receipt: any = row.selectedReceipt;
    const canPart = !!receipt && sellsInParts(receipt);
    const inParts = row.sale_unit === 'PART';
    const part = canPart ? partLabel(receipt) : 'part';
    const [partsNote, setPartsNote] = React.useState<string | null>(null);

    // Every unit the product is sold in (utils/units.ts): bottle / carton, kg / bag…
    const rungChoices = receipt ? sellRungs(receipt) : [];
    const stockCode = receipt ? stockRung(receipt)?.code ?? null : null;
    const setRung = (code: string) => {
        if (!receipt) return;
        if (code === stockCode) {
            setSaleUnit('FULL');
            return;
        }
        const { mode, ratio, rung } = rungTerms(receipt, code);
        if (!rung) return;
        const price = Number(rung.price ?? 0);
        if (mode === 'PART' && !(price > 0)) {
            setPartsNote(t("Set a price per {name} in Items & prices first.", { name: rung.name }));
            return;
        }
        setPartsNote(null);
        const stockPrice = Number(receipt.final_unit_selling_price ?? receipt.unit_selling_price ?? 0);
        onUpdateRow(row.id, {
            sale_unit: mode,
            unit_code: rung.code,
            unit_ratio: ratio,
            item_price: price > 0 ? price : stockPrice * ratio,
            purchased_quantity: '1',
            item_price_discount: '0.00',
            available: Math.floor((mode === 'PART' ? totalParts(receipt) : Number(receipt.current_unit_quantity ?? 0)) / ratio),
        } as any);
    };

    const setSaleUnit = (unit: SaleUnit) => {
        if (!receipt) return;
        if (unit === 'PART') {
            const partPrice = Number(receipt.part_selling_price) || 0;
            if (partPrice <= 0) {
                setPartsNote(t("Set a price per {part} in Inventory first.", { part }));
                return;
            }
            setPartsNote(null);
            onUpdateRow(row.id, { sale_unit: 'PART', unit_code: null, unit_ratio: 1, item_price: partPrice, purchased_quantity: '1', item_price_discount: '0.00', available: totalParts(receipt) } as any);
        } else {
            setPartsNote(null);
            onUpdateRow(row.id, {
                sale_unit: 'FULL',
                unit_code: null,
                unit_ratio: 1,
                item_price: Number(receipt.final_unit_selling_price ?? receipt.unit_selling_price ?? 0),
                purchased_quantity: '1',
                item_price_discount: '0.00',
                available: Number(receipt.current_unit_quantity ?? 0),
            });
        }
    };

    /* -------- Stepper -------- */
    const bump = (delta: number) => {
        const next = Math.max(0, qty + delta);
        onUpdateRow(row.id, {
            purchased_quantity: String(next),
        });
    };

    /* -------- Picker -------- */
    const handleSelect = (r: WholesalerReceipt) => {
        const resolvedId = String(
            (r as any).remote_id ||
            (r as any).remote_key ||
            (r as any).id ||
            ''
        );

        if (!resolvedId) {
            console.warn(
                '[WholesaleItemRowItem] picked receipt has no id',
                r
            );
        }

        setPartsNote(null);
        onUpdateRow(row.id, {
            selectedReceipt: r,
            sale_unit: 'FULL',
            wholesaler_receipt_id: resolvedId,
            item_price: Number(
                r.final_unit_selling_price ??
                r.unit_selling_price ??
                0
            ),
            available: Number(
                r.current_unit_quantity ?? 0
            ),
        });
    };

    const handleClear = () => {
        onUpdateRow(row.id, {
            selectedReceipt: null,
            sale_unit: 'FULL',
            wholesaler_receipt_id: undefined,
            item_price: 0,
            available: undefined,
        });
    };

    const stockTone = !Number.isFinite(stock) ? 'muted' : stock <= 0 ? 'danger' : stock <= 5 ? 'warning' : 'success';
    const overStock = Number.isFinite(stock) && qty > stock;

    return (
        <PosCard style={{ gap: 12 }}>
            {/* Number · product picker · scan · remove */}
            <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10 }}>
                <View style={{ width: 28, height: 28, borderRadius: 9, backgroundColor: theme.primarySoft, alignItems: 'center', justifyContent: 'center', marginTop: 8 }}>
                    <Text style={{ fontFamily: theme.font.bold, fontSize: 12, color: theme.primary }}>{index + 1}</Text>
                </View>
                <View style={{ flex: 1, minWidth: 0 }}>
                    <WholesaleInventoryPicker
                        value={row.selectedReceipt}
                        onSelect={handleSelect}
                        onClear={handleClear}
                        inStockOnly
                        filter={(r) => !!r.remote_id}
                        placeholder={t('Search your stock…')}
                    />
                </View>
                <Pressable onPress={onScanTrigger} accessibilityRole="button" accessibilityLabel={t('Scan a barcode')} style={{ width: 40, height: 40, marginTop: 2, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.primarySoft, ...pointer }}>
                    <ScanLine size={17} color={theme.primary} strokeWidth={2.3} />
                </Pressable>
                <Pressable onPress={() => onRemoveRow(row.id)} accessibilityRole="button" accessibilityLabel={t('Remove item {value}', { value: index + 1 })} style={{ width: 40, height: 40, marginTop: 2, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.dangerSoft, ...pointer }}>
                    <Trash2 size={16} color={theme.danger} strokeWidth={2.2} />
                </Pressable>
            </View>

            {/* The unit it's sold in: every sellable unit of the product (bottle / carton, kg / bag) */}
            {rungChoices.length > 1 ? (
                <View style={{ gap: 6 }}>
                    <Segmented<string>
                        options={rungChoices.map((r) => [r.code, r.name] as [string, string])}
                        value={((row as any).unit_code || (row.sale_unit === 'PART' ? rungChoices[0]?.code : stockCode) || stockCode || '') as string}
                        onChange={setRung}
                    />
                    <Text style={{ color: partsNote ? theme.danger : theme.textMuted, fontFamily: theme.font.medium, fontSize: 11.5 }}>
                        {partsNote ?? stockLabel(receipt)}
                    </Text>
                </View>
            ) : null}
            {/* Whole units or parts (products without a unit ladder) */}
            {rungChoices.length <= 1 && canPart ? (
                <View style={{ gap: 6 }}>
                    <Segmented<SaleUnit> options={[['FULL', t("Whole units")], ['PART', t("By the {part}", { part })]]} value={(row.sale_unit || 'FULL') as SaleUnit} onChange={setSaleUnit} />
                    <Text style={{ color: partsNote ? theme.danger : theme.textMuted, fontFamily: theme.font.medium, fontSize: 11.5 }}>
                        {partsNote ?? `${stockLabel(receipt)}${inParts ? ` · quantity in ${plural(part, 2)}` : ''}`}
                    </Text>
                </View>
            ) : null}

            {/* Qty · price · discount · total */}
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-end', gap: 10 }}>
                <QtyStepper
                    label={inParts ? plural(part, 2) : t('Qty')}
                    value={qtyFocus.displayValue}
                    onChangeText={qtyFocus.onChange}
                    onFocus={qtyFocus.onFocus}
                    onBlur={qtyFocus.onBlur}
                    onStep={bump}
                    decimal={inParts}
                    danger={overStock}
                />
                <AmountField
                    label={t('Discount')}
                    style={{ flex: 1, minWidth: 104 }}
                    value={discFocus.displayValue}
                    onChangeText={discFocus.onChange}
                    onFocus={discFocus.onFocus}
                    onBlur={() => {
                        discFocus.onBlur();
                        const v = parseFloat(row.item_price_discount) || 0;
                        onUpdateRow(row.id, { item_price_discount: v.toFixed(2) });
                    }}
                    placeholder="0.00"
                    tone={(parseFloat(row.item_price_discount) || 0) > 0 ? 'danger' : 'default'}
                />
                <View style={{ flexDirection: 'row', gap: 14, marginLeft: 'auto' }}>
                    <ValueTile label={inParts ? t('Per {part}', { part }) : t('Unit price')} value={money(price)} tone="muted" />
                    <ValueTile label={t('Line total')} value={money(total)} strong />
                </View>
            </View>

            {row.selectedReceipt && Number.isFinite(stock) ? (
                <Text style={{ fontFamily: theme.font.medium, fontSize: 11.5, color: stockTone === 'danger' ? theme.danger : stockTone === 'warning' ? theme.warning : theme.textMuted }}>
                    {overStock ? t('Only {stock} in stock', { stock }) : `${stock} ${inParts ? plural(part, 2) : 'in stock'}`}
                </Text>
            ) : null}
        </PosCard>
    );
}
