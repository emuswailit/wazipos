// components/payouts/CollectionWalletField.tsx
//
// "Collection wallet" step when a business is created (Start selling, Admin Panel,
// agents). What it offers depends on the entity type (backend payments/utils/entity_wallets.py):
//   shops, pharmacies, wholesalers, groceries, restaurants, hotels — OPTIONAL: their own
//     JamboPay wallet receives customer payments; without it WaziPOS collects and pays
//     their payout account.
//   transport companies (intercity operators) — REQUIRED, opened automatically: every
//     ticket and booking payment ends in the company wallet (tickets still name the vehicle).
//   charities — their own wallet is opened automatically (donations).
//   saccos — members pay into the payout account below (required).
// Formik field: collection_wallet (boolean), sent as entity_details.collection_wallet.

import { FormSection } from '@/components/admin/kit';
import { useListTokens } from '@/components/common/listScreen';
import { Ionicons } from '@expo/vector-icons';
import { useFormikContext } from 'formik';
import { Switch, Text, View } from 'react-native';

export const WALLET_OPTIONAL_TYPES = new Set(['GeneralRetailer', 'PharmaceuticalRetailer', 'GeneralWholesaler', 'PharmaceuticalWholesaler', 'Grocery', 'Restaurant', 'Hotel']);
export const WALLET_REQUIRED_TYPES = new Set(['TransportCompany']);

export const COLLECTION_WALLET_INITIAL = { collection_wallet: false };

export function walletRule(entityType?: string | null): 'OPTIONAL' | 'REQUIRED' | 'CHARITY' | 'SACCO' | null {
    const t = String(entityType || '');
    if (WALLET_REQUIRED_TYPES.has(t)) return 'REQUIRED';
    if (WALLET_OPTIONAL_TYPES.has(t)) return 'OPTIONAL';
    if (t === 'Charity') return 'CHARITY';
    if (t === 'Sacco') return 'SACCO';
    return null;
}

export default function CollectionWalletField({ zIndex = 31 }: { zIndex?: number }) {
    const { theme } = useListTokens();
    const f = useFormikContext<{ entity_type?: string; collection_wallet?: boolean }>();
    const rule = walletRule(f.values.entity_type);
    if (!rule) return null;

    const Note = ({ icon, text }: { icon: any; text: string }) => (
        <View className="flex-row items-start rounded-xl p-3" style={{ gap: 10, backgroundColor: `${theme.primary}0f` }}>
            <Ionicons name={icon} size={18} color={theme.primary} />
            <Text style={{ flex: 1, color: theme.text, fontFamily: theme.font.medium, fontSize: 12.5, lineHeight: 18 }}>{text}</Text>
        </View>
    );

    return (
        <FormSection title="Collection wallet" zIndex={zIndex}>
            {rule === 'OPTIONAL' ? (
                <>
                    <View className="flex-row items-center" style={{ gap: 12 }}>
                        <View style={{ flex: 1 }}>
                            <Text style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 13.5 }}>Open a collection wallet (optional)</Text>
                            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12, lineHeight: 17 }}>
                                Customers' mobile-money payments land straight in your own JamboPay wallet. Without it, WaziPOS collects them and pays your payout account (orders being delivered always go through WaziPOS).
                            </Text>
                        </View>
                        <Switch value={!!f.values.collection_wallet} onValueChange={(v) => void f.setFieldValue('collection_wallet', v)} trackColor={{ true: theme.primary, false: undefined }} />
                    </View>
                </>
            ) : null}
            {rule === 'REQUIRED' ? (
                <Note icon="bus-outline" text="Transport companies get a collection wallet automatically: every ticket and booking payment ends in it, and each ticket still names its vehicle. Intracity vehicles and bodabodas get their own vehicle wallets when you add them." />
            ) : null}
            {rule === 'CHARITY' ? <Note icon="heart-outline" text="The charity gets its own wallet automatically: donations land in it, and you pay out from it." /> : null}
            {rule === 'SACCO' ? <Note icon="business-outline" text="Members pay into the sacco's payout account below, from their WaziPOS wallets." /> : null}
            <Text style={{ color: theme.textDark, fontFamily: theme.font.regular, fontSize: 11 }}>Wallets are opened on the owner's JamboPay profile: ID, date of birth, gender and a confirmed phone are needed.</Text>
        </FormSection>
    );
}
