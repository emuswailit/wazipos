// components/wholesalers/newWholesaleOrder/ProductManifestTable.tsx

import { SectionTitle } from '@/components/ui/pos';
import { View } from 'react-native';
import WholesaleItemRowItem from './WholesaleItemRowItem';
import type { WholesaleItemRow } from './useWholesaleOrderForm';
import { t } from '@/utils/i18n';

interface ProductManifestTableProps {
    theme: any;
    formRows: WholesaleItemRow[];
    onRemoveRow: (id: string) => void;
    onUpdateRow: (id: string, updatedFields: Partial<WholesaleItemRow>) => void;
    onTriggerScanner: () => void;
}

export default function ProductManifestTable({ formRows, onUpdateRow, onRemoveRow, onTriggerScanner }: ProductManifestTableProps) {
    const picked = formRows.filter((r) => !!r.selectedReceipt).length;
    return (
        <View style={{ marginTop: 18 }}>
            <SectionTitle step={2} title={t('Items')} hint={picked ? t('{picked} {value} on this order', { picked, value: picked === 1 ? t('product') : t('products') }) : t('Pick from your stock or scan barcodes')} />
            <View style={{ gap: 10 }}>
                {formRows.map((row, index) => (
                    <WholesaleItemRowItem key={row.id} row={row} index={index} onUpdateRow={onUpdateRow} onRemoveRow={onRemoveRow} onScanTrigger={onTriggerScanner} />
                ))}
            </View>
        </View>
    );
}
