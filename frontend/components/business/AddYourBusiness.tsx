// components/business/AddYourBusiness.tsx
//
// Business tab for people who don't own a business yet: why to bring it onto WaziPOS,
// what it takes, and one button that starts the setup checklist (SetupWizard).
// Sketch profiles (email-only sign-ups) see "Complete your profile" first.

import { C } from '@/utils/looks';
import { Button } from '@/components/common/Button';
import { useListTokens } from '@/components/common/listScreen';
import { Pressable } from '@/components/common/StablePressable';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import React from 'react';
import { ScrollView, Text, View } from 'react-native';

import ProfileGapsCard from './ProfileGapsCard';
import { t as tx, tr } from '@/utils/i18n';

const PERKS: { icon: React.ComponentProps<typeof Ionicons>['name']; title: string; text: string }[] = [
    { icon: 'storefront-outline', title: 'Buyers near you find you', text: 'Shoppers see the nearest businesses first, with your products, prices and opening status.' },
    { icon: 'cash-outline', title: 'Get paid by mobile money', text: 'Buyers pay once, straight into your own business wallet.' },
    { icon: 'bicycle-outline', title: 'Deliveries handled', text: 'Build your own delivery team from verified riders and transporters near you.' },
    { icon: 'stats-chart-outline', title: 'Run it from your phone', text: 'Point of sale, stock, staff, orders and reports in one app, online or offline.' },
];

export default function AddYourBusiness({ onStart }: { onStart: () => void }) {
    const { theme, border } = useListTokens();
    const router = useRouter();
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

                {/* Pickup and lorry owners register their vehicle, not a shop (components/haulage). */}
                <Pressable onPress={() => router.push('/haulage' as any)} accessibilityRole="button" style={{ flexDirection: 'row', alignItems: 'center', gap: 14, padding: 16, borderRadius: 18, borderWidth: 1, borderColor: border, backgroundColor: theme.panel }}>
                    <View style={{ width: 46, height: 46, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: `${theme.primary}14` }}>
                        <MaterialCommunityIcons name="truck" size={26} color={theme.primary} />
                    </View>
                    <View style={{ flex: 1, gap: 2 }}>
                        <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15 }}>{tx('Have a pickup or lorry?')}</Text>
                        <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 14, lineHeight: 18 }}>{tx('Register it to be hired for house moves, goods, sand and stones.')}</Text>
                    </View>
                    <Ionicons name="chevron-forward" size={18} color={theme.textDark} />
                </Pressable>

                {/* A matatu's owner registers it on their own, or under a sacco. */}
                <Pressable onPress={() => router.push('/myMatatu' as any)} accessibilityRole="button" style={{ flexDirection: 'row', alignItems: 'center', gap: 14, padding: 16, borderRadius: 18, borderWidth: 1, borderColor: border, backgroundColor: theme.panel }}>
                    <View style={{ width: 46, height: 46, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: `${theme.primary}14` }}>
                        <MaterialCommunityIcons name="van-passenger" size={26} color={theme.primary} />
                    </View>
                    <View style={{ flex: 1, gap: 2 }}>
                        <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15 }}>{tx('Have a matatu?')}</Text>
                        <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 14, lineHeight: 18 }}>{tx('Run it on your own or under a sacco. Passengers pay by phone into its own wallet.')}</Text>
                    </View>
                    <Ionicons name="chevron-forward" size={18} color={theme.textDark} />
                </Pressable>

                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
                    {PERKS.map((p) => (
                        <View key={p.title} style={{ flexGrow: 1, flexBasis: 260, padding: 16, gap: 6, borderRadius: 18, borderWidth: 1, borderColor: border, backgroundColor: theme.panel }}>
                            <Ionicons name={p.icon} size={22} color={theme.primary} />
                            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15 }}>{tr(p.title)}</Text>
                            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 14, lineHeight: 18 }}>{tr(p.text)}</Text>
                        </View>
                    ))}
                </View>

                <View style={{ padding: 16, gap: 8, borderRadius: 18, borderWidth: 1, borderColor: border, backgroundColor: theme.panel }}>
                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15 }}>{tx('What you\'ll need')}</Text>
                    {[tx("Your phone number (we text you a code)"), tx("Your business's name, kind and address"), tx("Its location, ideally taken on the premises"), tx("An account to receive your money")].map((t) => (
                        <View key={t} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                            <Ionicons name="checkmark-circle-outline" size={16} color={C.strong} />
                            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 14 }}>{t}</Text>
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
