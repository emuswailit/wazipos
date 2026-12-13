// components/business/AddYourBusiness.tsx
//
// Business tab for people who don't own a business yet: why to bring it onto WaziPOS,
// what it takes, and one button that starts the setup checklist (SetupWizard).
// Sketch profiles (email-only sign-ups) see "Complete your profile" first.

import { Button } from '@/components/common/Button';
import { useListTokens } from '@/components/common/listScreen';
import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import { ScrollView, Text, View } from 'react-native';

import ProfileGapsCard from './ProfileGapsCard';
import { t as tx, tr } from '@/utils/i18n';

const PERKS: { icon: React.ComponentProps<typeof Ionicons>['name']; title: string; text: string }[] = [
    { icon: 'storefront-outline', title: 'Buyers near you find you', text: 'Shoppers see the nearest businesses first, with your products, prices and opening status.' },
    { icon: 'cash-outline', title: 'Get paid by mobile money', text: 'Buyers pay once; your money goes to your own collection account, safely held until the goods leave.' },
    { icon: 'bicycle-outline', title: 'Deliveries handled', text: 'Your own staff or WaziPOS riders and couriers carry orders across town or across the country.' },
    { icon: 'stats-chart-outline', title: 'Run it from your phone', text: 'Point of sale, stock, staff, orders and reports in one app, online or offline.' },
];

export default function AddYourBusiness({ onStart }: { onStart: () => void }) {
    const { theme, border } = useListTokens();
    return (
        <ScrollView style={{ flex: 1, backgroundColor: theme.background }} contentContainerStyle={{ padding: 16, paddingBottom: 48, alignItems: 'center' }}>
            <View style={{ width: '100%', maxWidth: 640, gap: 16 }}>
                <View style={{ borderRadius: 24, padding: 22, gap: 10, backgroundColor: theme.navy ?? theme.primary }}>
                    <View style={{ width: 48, height: 48, borderRadius: 16, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.14)' }}>
                        <Ionicons name="briefcase-outline" size={24} color="#fff" />
                    </View>
                    <Text style={{ color: '#fff', fontFamily: theme.font.bold, fontSize: 24, lineHeight: 30 }}>{tx('Bring your business to WaziPOS')}</Text>
                    <Text style={{ color: 'rgba(255,255,255,0.82)', fontFamily: theme.font.medium, fontSize: 14, lineHeight: 20 }}>
                        {tx('Shop, pharmacy, restaurant, hotel, salon, wholesaler and more. Set up in a few minutes; your first month is free.')}
                    </Text>
                    <View style={{ marginTop: 6 }}>
                        <Button size="lg" variant="secondary" icon="add-circle-outline" onPress={onStart}>
                            {tx('Add your business')}
                        </Button>
                    </View>
                </View>

                <ProfileGapsCard />

                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
                    {PERKS.map((p) => (
                        <View key={p.title} style={{ flexGrow: 1, flexBasis: 260, padding: 16, gap: 6, borderRadius: 18, borderWidth: 1, borderColor: border, backgroundColor: theme.panel }}>
                            <Ionicons name={p.icon} size={22} color={theme.primary} />
                            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15 }}>{tr(p.title)}</Text>
                            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13, lineHeight: 18 }}>{tr(p.text)}</Text>
                        </View>
                    ))}
                </View>

                <View style={{ padding: 16, gap: 8, borderRadius: 18, borderWidth: 1, borderColor: border, backgroundColor: theme.panel }}>
                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15 }}>{tx('What you\'ll need')}</Text>
                    {[tx("Your phone number (we text you a code)"), tx("Your business's name, kind and address"), tx("Its location, ideally taken on the premises"), tx("An account to receive your money")].map((t) => (
                        <View key={t} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                            <Ionicons name="checkmark-circle-outline" size={16} color="#10b981" />
                            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>{t}</Text>
                        </View>
                    ))}
                    <Button variant="outline" icon="arrow-forward" onPress={onStart} style={{ marginTop: 6 }}>
                        {tx('Get started')}
                    </Button>
                </View>
            </View>
        </ScrollView>
    );
}
