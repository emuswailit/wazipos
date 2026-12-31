// app/businessWallet/index.tsx — the current business's wallet (components/wallet/BusinessWallet):
// balance, payouts, payout accounts and approvals; opening it when it isn't open yet.

import BusinessWallet from '@/components/wallet/BusinessWallet';

export default BusinessWallet;

// REPLACED 2026-12-31 (one Business wallet screen; opening it is its first step): earlier code, kept for reference
// // app/businessWallet/index.tsx — open the current business's JamboPay collection wallet (from the Business
// // tab prompt, components/business/CollectionWalletPrompt). The same steps as the sign-up wizard
// // (GetStartedWizard CollectionStep): national ID checked with IPRS + mobile-money number → SMS code → open.
//
// import walletApi, { isOk, type BusinessWallet } from '@/api/walletApi';
// import { CollectionStep } from '@/components/onboarding/GetStartedWizard';
// import { useAuth } from '@/context/AuthContext';
// import { useRouter } from 'expo-router';
// import React, { useEffect, useState } from 'react';
// import { ActivityIndicator, KeyboardAvoidingView, Platform, ScrollView, Text, View } from 'react-native';
// import { t } from '@/utils/i18n';
//
// export default function BusinessWalletRoute() {
//     const { theme, user } = useAuth() as any;
//     const router = useRouter();
//     const [status, setStatus] = useState<BusinessWallet | null>(null);
//     const [error, setError] = useState<string | null>(null);
//
//     useEffect(() => {
//         walletApi
//             .businessWallet()
//             .then((res: any) => (isOk(res) ? setStatus(res.data.collection_wallet) : setError(res?.data?.response_message || t('Could not load the business wallet.'))))
//             .catch(() => setError(t('Could not reach the server.')));
//     }, []);
//
//     const done = () => (router.canGoBack() ? router.back() : router.replace('/(tabs)/business' as any));
//
//     return (
//         <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1, backgroundColor: theme.background }}>
//             <ScrollView contentContainerStyle={{ flexGrow: 1, alignItems: 'center', padding: 16, paddingBottom: 48 }} keyboardShouldPersistTaps="handled">
//                 <View
//                     className="w-full rounded-3xl p-5 md:p-8"
//                     style={{ maxWidth: 560, gap: 16, backgroundColor: theme.panel, ...(Platform.OS === 'web' ? ({ boxShadow: '0 10px 40px rgba(15,23,42,0.08)' } as any) : { elevation: 3 }) }}
//                 >
//                     {error ? <Text style={{ color: '#f43f5e', fontFamily: theme.font.medium, fontSize: 13 }}>{error}</Text> : null}
//                     {!status && !error ? <ActivityIndicator color={theme.primary} /> : null}
//                     {status && !status.rule ? (
//                         <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5 }}>
//                             {status.entity?.title || t('This business')} {t('collects through WaziPOS: this kind of business has no collection wallet.')}
//                         </Text>
//                     ) : null}
//                     {status && status.rule ? (
//                         <CollectionStep status={status} business={status.entity?.title} defaultPhone={user?.phone || ''} onDone={done} direct />
//                     ) : null}
//                 </View>
//             </ScrollView>
//         </KeyboardAvoidingView>
//     );
// }
// END REPLACED
