// components/payouts/CollectionWalletField.tsx
//
// "Collection wallet" step when a business is created (Start selling, Admin Panel, agents).
// Backend: payments/utils/entity_wallets.py.
//   Every business type except manufacturers — OPTIONAL (transport companies included): its
//     own JamboPay wallet, named after the business, receives customer payments; without it
//     WaziPOS collects and pays the payout account. It can also be opened any time later
//     (Profile → Business wallet).
//   The owner administers it: their national ID is verified with IPRS, and a code is SMSed to
//     the mobile-money number below, entered on Profile → Business wallet to open the wallet.
//     Payouts from it are released with an OTP JamboPay sends to that number (no PINs).
//   charities — their own wallet is opened automatically (donations).
//   saccos — members pay into the payout account below (required); a wallet is optional.
// Formik fields: collection_wallet (boolean) and collection_wallet_phone, sent as
// entity_details.collection_wallet / collection_wallet_phone (toCollectionWallet).

import { FormSection } from '@/components/admin/kit';
import { CustomTextField } from '@/components/common/CustomTextField';
import { useListTokens } from '@/components/common/listScreen';
import { Ionicons } from '@expo/vector-icons';
import { useFormikContext } from 'formik';
import { Switch, Text, View } from 'react-native';
import { t as tx } from '@/utils/i18n';

/** Types that never get a collection wallet (manufacturers; the platform, banks; charities have their own). */
export const NO_WALLET_TYPES = new Set(['GeneralManufacturer', 'PharmaceuticalManufacturer', 'AgrovetManufacturer', 'Default', 'Bank', 'Charity']);

export const COLLECTION_WALLET_INITIAL = { collection_wallet: false, collection_wallet_phone: '' };

export function walletRule(entityType?: string | null): 'OPTIONAL' | 'CHARITY' | null {
    const t = String(entityType || '');
    if (!t) return null;
    if (t === 'Charity') return 'CHARITY';
    if (NO_WALLET_TYPES.has(t)) return null;
    return 'OPTIONAL';
}

/** entity_details fields for the wallet (the number only when a wallet is asked for). */
export function toCollectionWallet(v: { collection_wallet?: boolean; collection_wallet_phone?: string }) {
    if (!v.collection_wallet) return { collection_wallet: false };
    const phone = String(v.collection_wallet_phone || '').trim();
    return { collection_wallet: true, ...(phone ? { collection_wallet_phone: phone } : {}) };
}

export default function CollectionWalletField({ zIndex = 31 }: { zIndex?: number }) {
    const { theme } = useListTokens();
    const f = useFormikContext<{ entity_type?: string; collection_wallet?: boolean; collection_wallet_phone?: string }>();
    const rule = walletRule(f.values.entity_type);
    if (!rule) return null;

    const Note = ({ icon, text }: { icon: any; text: string }) => (
        <View className="flex-row items-start rounded-xl p-3" style={{ gap: 10, backgroundColor: `${theme.primary}0f` }}>
            <Ionicons name={icon} size={18} color={theme.primary} />
            <Text style={{ flex: 1, color: theme.text, fontFamily: theme.font.medium, fontSize: 13.5, lineHeight: 18 }}>{text}</Text>
        </View>
    );

    return (
        <FormSection title={tx('Collection wallet')} zIndex={zIndex}>
            {rule === 'OPTIONAL' ? (
                <>
                    <View className="flex-row items-center" style={{ gap: 12 }}>
                        <View style={{ flex: 1 }}>
                            <Text style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 14.5 }}>{tx('Open a collection wallet (optional)')}</Text>
                            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13, lineHeight: 17 }}>
                                {tx('Customers\' mobile-money payments land straight in the business\'s own JamboPay wallet. Without it, WaziPOS collects them and pays your payout account (orders being delivered always go through WaziPOS). You can also open it later from Profile → Business wallet.')}
                            </Text>
                        </View>
                        <Switch value={!!f.values.collection_wallet} onValueChange={(v) => void f.setFieldValue('collection_wallet', v)} trackColor={{ true: theme.primary, false: undefined }} />
                    </View>
                    {f.values.collection_wallet ? (
                        <>
                            <CustomTextField
                                name="collection_wallet_phone"
                                label={tx('Administrator\'s mobile-money number')}
                                placeholder={tx('Safaricom or Airtel, e.g. 0712345678 (blank: the owner\'s phone)')}
                                keyboardType="phone-pad"
                            />
                            <Note
                                icon="shield-checkmark-outline"
                                text={tx('The owner administers the wallet. Their ID or passport and photos of it must be in, and we SMS a code to this number: enter it on Profile → Business wallet to open the wallet. Payouts are released with an OTP sent to this number.')}
                            />
                        </>
                    ) : null}
                </>
            ) : null}
            {rule === 'CHARITY' ? <Note icon="heart-outline" text={tx('The charity gets its own wallet automatically: donations land in it, and you pay out from it.')} /> : null}
            {f.values.entity_type === 'Sacco' ? <Note icon="business-outline" text={tx('Members pay into the sacco\'s payout account below, from their WaziPOS wallets.')} /> : null}
        </FormSection>
    );
}
