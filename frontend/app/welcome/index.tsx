// app/welcome/index.tsx
//
// The WaziPOS landing page, kept short on purpose: what it is, shop or sell, who it's for,
// what it costs, how the money is kept safe, and how to reach us (email and phone).
// Write the copy the way you'd explain it to a neighbour: short sentences, plain words.
//
// Returning users who are signed out go straight to login; signed-in users get a
// "Go to your dashboard" shortcut. Colours come from the theme (context/AuthContext.tsx
// PALETTE). Photos are free Unsplash images (hotlinked, as Unsplash asks).

import { LanguagePicker } from '@/components/common/LocalePicker';
import { t as tx } from '@/utils/i18n';
import { BRAND_GRADIENT, PALETTE, useAuth } from '@/context/AuthContext';
import { readHasAccount } from '@/utils/hasAccountFlag';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import React, { useEffect, useRef, useState } from 'react';
import { Image, Linking, Platform, ScrollView, Text, useWindowDimensions, View } from 'react-native';
import { Pressable } from '@/components/common/StablePressable';
import { CHARITY_MODULE_ENABLED } from '@/utils/navigationData';

type IconName = keyof typeof Ionicons.glyphMap;

const isWeb = Platform.OS === 'web';
const NAVY = PALETTE.navy;
const [G1, G2] = BRAND_GRADIENT;

/** How to reach WaziPOS. Shown in the contact section and the footer. */
const CONTACT = {
    email: 'info@wazipos.co.ke',
    phone: '+254 700 829 309',
    tel: '+254700829309',
    facebook: '@wazipos',
    facebookUrl: 'https://www.facebook.com/profile.php?id=61597339634011',
    instagram: '@wazipos2025',
    instagramUrl: 'https://www.instagram.com/wazipos2025/',
    tiktok: '@wazipos',
    tiktokUrl: 'https://www.tiktok.com/@wazipos',
    whatsappUrl: 'https://wa.me/254700829309',
};

const photo = (id: string, w = 1200) => ({ uri: `https://images.unsplash.com/${id}?w=${w}&q=75&auto=format&fit=crop` });
const HERO_PHOTO = 'photo-1687422808311-a776f467a468'; // shopkeeper at her counter

const gradient = (a: string, b: string, angle = 135): any => (isWeb ? { backgroundImage: `linear-gradient(${angle}deg, ${a}, ${b})` } : { backgroundColor: a });
const gradientText = (fallback: string): any =>
    isWeb ? { backgroundImage: `linear-gradient(90deg, ${G1}, ${G2})`, WebkitBackgroundClip: 'text', backgroundClip: 'text', color: 'transparent' } : { color: fallback };
const glass = (dark: boolean): any =>
    isWeb
        ? { backgroundColor: dark ? 'rgba(8,18,43,0.72)' : 'rgba(255,255,255,0.75)', backdropFilter: 'blur(14px)', WebkitBackdropFilter: 'blur(14px)' }
        : { backgroundColor: dark ? '#0f1d40' : '#ffffff' };
const shadow = (strength = 0.1, color = '11,23,51'): any =>
    isWeb
        ? { boxShadow: `0 18px 50px rgba(${color},${strength})` }
        : { shadowColor: '#0b1733', shadowOpacity: strength, shadowRadius: 18, shadowOffset: { width: 0, height: 10 }, elevation: 5 };

/** JamboPay logo on a white chip (readable on light and dark backgrounds). */
function JamboPayBadge() {
    return (
        <View style={{ backgroundColor: '#ffffff', borderRadius: 8, paddingHorizontal: 8, paddingVertical: 4, borderWidth: 1, borderColor: '#e2e8f0' }}>
            <Image source={require('@/assets/images/jambopay_logo.png')} style={{ width: 96, height: 26 }} resizeMode="contain" accessibilityLabel="JamboPay" />
        </View>
    );
}

/** Each contact in its company's own colours: the badge behind the logo and the button's outline. */
type Brand = { icon: IconName; iconColor: string; badge: [string, string]; ring: string };
const BRANDS: Record<'phone' | 'whatsapp' | 'email' | 'facebook' | 'instagram' | 'tiktok', Brand> = {
    phone: { icon: 'call', iconColor: '#ffffff', badge: ['#22c55e', '#16a34a'], ring: 'rgba(34,197,94,0.75)' },
    whatsapp: { icon: 'logo-whatsapp', iconColor: '#ffffff', badge: ['#25D366', '#128C7E'], ring: 'rgba(37,211,102,0.8)' },
    email: { icon: 'mail', iconColor: '#ffffff', badge: ['#EA4335', '#C5221F'], ring: 'rgba(234,67,53,0.75)' },
    // Facebook blue sits on a white disc: blue on the blue panel would disappear.
    facebook: { icon: 'logo-facebook', iconColor: '#1877F2', badge: ['#ffffff', '#ffffff'], ring: 'rgba(255,255,255,0.7)' },
    instagram: { icon: 'logo-instagram', iconColor: '#ffffff', badge: ['#F58529', '#DD2A7B'], ring: 'rgba(221,42,123,0.8)' },
    tiktok: { icon: 'logo-tiktok', iconColor: '#ffffff', badge: ['#010101', '#010101'], ring: 'rgba(37,244,238,0.75)' },
};

/* ------------------------------------------------------------------ content */

const PATHS: { key: 'shop' | 'sell'; icon: IconName; title: string; colors: [string, string]; steps: string[]; cta: string }[] = [
    {
        key: 'shop',
        icon: 'bag-handle',
        title: 'I want to shop',
        colors: ['#2a6ff3', '#22b8f0'],
        steps: ['Sign up with your phone number.', 'Find shops, pharmacies, food and more near you.', 'Pay by M-Pesa or Airtel Money. We hold the money until your order reaches you.'],
        cta: 'Start shopping',
    },
    {
        key: 'sell',
        icon: 'storefront',
        title: 'I want to sell',
        colors: ['#7c3aed', '#2a6ff3'],
        steps: ['Sign up and add your business.', 'Add what you sell and set your prices.', 'Sell in the shop and online. Customers pay by M-Pesa and the money comes to you.'],
        cta: 'Add my business',
    },
];

/** Every kind of business that can join (titles only; details live in the app). */
const KINDS: { icon: IconName; title: string; color: string }[] = [
    { icon: 'storefront', title: 'Shops & supermarkets', color: '#2a6ff3' },
    { icon: 'medkit', title: 'Pharmacies', color: '#0ea5e9' },
    { icon: 'leaf', title: 'Agrovets', color: '#16a34a' },
    { icon: 'cube', title: 'Wholesalers', color: '#f59e0b' },
    { icon: 'business', title: 'Distributors', color: '#ea580c' },
    { icon: 'construct', title: 'Manufacturers', color: '#64748b' },
    { icon: 'restaurant', title: 'Restaurants & bars', color: '#ef4444' },
    { icon: 'bed', title: 'Hotels', color: '#8b5cf6' },
    { icon: 'cut', title: 'Salons & barbershops', color: '#ec4899' },
    { icon: 'flower', title: 'Farms', color: '#65a30d' },
    { icon: 'bus', title: 'Transport & boda saccos', color: '#0891b2' },
    { icon: 'bicycle', title: 'Couriers & delivery', color: '#2563eb' },
    { icon: 'calendar', title: 'Event organisers', color: '#d946ef' },
    ...(CHARITY_MODULE_ENABLED ? [{ icon: 'heart' as const, title: 'Charities', color: '#e11d48' }] : []),
    { icon: 'people', title: 'Saccos & groups', color: '#0d9488' },
    { icon: 'wifi', title: 'WiFi hotspots', color: '#4f46e5' },
];

// Figures mirror backend billing/pricing.py (1 token = KES 1; a shop sale is 0.4% of its value,
// 1 token min, 40 max; a shop's monthly ceiling is 3,000 tokens).
const PRICE_EXAMPLES: { sale: string; cost: string }[] = [
    { sale: 'KES 80 sale', cost: 'KES 1' },
    { sale: 'KES 500 sale', cost: 'KES 2' },
    { sale: 'KES 5,000 sale', cost: 'KES 20' },
    { sale: 'KES 10,000 sale or more', cost: 'KES 40' },
];
const PRICE_NOTES: { icon: IconName; text: string }[] = [
    { icon: 'gift', text: 'Free tokens to start, once we approve your business.' },
    { icon: 'shield-checkmark', text: 'A shop never pays more than KES 3,000 in a month.' },
    { icon: 'cloud-offline', text: 'Cash sales made offline are free.' },
    { icon: 'happy', text: 'Shopping on WaziPOS is free.' },
];

/** WaziPOS AI: the console for everyone (aiconsole) and the assistant for business owners. */
const AI_CARDS: { icon: IconName; title: string; colors: [string, string]; points: string[] }[] = [
    {
        icon: 'chatbubbles',
        title: 'For everyone',
        colors: ['#7c3aed', '#2a6ff3'],
        points: ['Ask anything, in English or Swahili.', 'Get help with a CV, a letter or homework.', 'Send it a PDF, a photo or a spreadsheet and ask about it.'],
    },
    {
        icon: 'storefront',
        title: 'For business owners',
        colors: ['#2a6ff3', '#22b8f0'],
        points: ['Put your business data to work: cut waste, save time and grow your sales.', 'The AI sees tidy figures from your business. Never your customers’ full names or phone numbers.', 'See what to restock before it runs out.', 'It only reads. Nothing changes unless you say so.'],
    },
];

/** Other things people use WaziPOS for. Names only, to keep the page short. */
const ALSO: { icon: IconName; title: string }[] = [
    { icon: 'wallet', title: 'Your own wallet' },
    { icon: 'bicycle', title: 'Deliveries' },
    { icon: 'time', title: 'Lipa Baadaye' },
    { icon: 'briefcase', title: 'Jobs' },
    { icon: 'bus', title: 'Cashless fares' },
];

/* ------------------------------------------------------------------ screen */

export default function WelcomeScreen() {
    const { user, theme, isDarkMode } = useAuth();
    const router = useRouter();
    const { width } = useWindowDimensions();
    const wide = width >= 980;
    const mid = width >= 680;
    const isAuthed = !!user;
    const [hasAccount, setHasAccount] = useState<boolean | null>(null);
    const scroll = useRef<ScrollView>(null);
    const anchors = useRef<Record<string, number>>({});

    useEffect(() => {
        let cancelled = false;
        readHasAccount()
            .then((v) => !cancelled && setHasAccount(v))
            .catch(() => !cancelled && setHasAccount(false));
        return () => {
            cancelled = true;
        };
    }, []);
    // Returning user, signed out: straight to login.
    useEffect(() => {
        if (hasAccount && !isAuthed) router.replace('/(auth)/login');
    }, [hasAccount, isAuthed, router]);

    if (hasAccount === null) return <View style={{ flex: 1, backgroundColor: theme.background }} />;

    const register = (role = 'customer') => router.push(`/(auth)/register?role=${role}` as any);
    const login = () => router.push('/(auth)/login');
    const dashboard = () => router.push('/(tabs)');
    const shop = () => (isAuthed ? dashboard() : register('customer'));
    const sell = () => (isAuthed ? dashboard() : register('retailer'));
    const goTo = (key: string) => scroll.current?.scrollTo({ y: Math.max(0, (anchors.current[key] ?? 0) - 70), animated: true });
    const anchor = (key: string) => ({ onLayout: (e: any) => (anchors.current[key] = e.nativeEvent.layout.y) });
    const open = (url: string) => Linking.openURL(url).catch(() => undefined);

    const border = theme.border;
    const muted = { color: theme.textDark, fontFamily: theme.font.medium } as const;
    const section = { maxWidth: 1100, width: '100%' as const, alignSelf: 'center' as const, paddingHorizontal: 20 };
    const h2 = wide ? 36 : 26;

    const PrimaryButton = ({ label, onPress, icon = 'arrow-forward', light }: { label: string; onPress: () => void; icon?: IconName; light?: boolean }) => (
        <Pressable
            onPress={onPress}
            accessibilityRole="button"
            style={({ pressed }) => [
                { height: 50, paddingHorizontal: 24, borderRadius: 999, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 8, opacity: pressed ? 0.88 : 1 },
                light ? { backgroundColor: '#ffffff' } : gradient(G1, G2, 100),
                shadow(light ? 0.18 : 0.22, light ? '0,0,0' : '42,111,243'),
            ]}
        >
            <Text style={{ color: light ? NAVY : '#fff', fontFamily: theme.font.bold, fontSize: 15 }}>{label}</Text>
            <Ionicons name={icon} size={17} color={light ? NAVY : '#fff'} />
        </Pressable>
    );
    const GhostButton = ({ label, onPress, icon, dark }: { label: string; onPress: () => void; icon?: IconName; dark?: boolean }) => (
        <Pressable
            onPress={onPress}
            accessibilityRole="button"
            style={({ pressed }) => ({ height: 50, paddingHorizontal: 22, borderRadius: 999, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 8, borderWidth: 1.5, borderColor: dark ? 'rgba(255,255,255,0.25)' : border, backgroundColor: dark ? 'rgba(255,255,255,0.06)' : theme.panel, opacity: pressed ? 0.85 : 1 })}
        >
            <Text style={{ color: dark ? '#fff' : theme.text, fontFamily: theme.font.bold, fontSize: 15 }}>{label}</Text>
            {icon ? <Ionicons name={icon} size={17} color={dark ? '#fff' : theme.text} /> : null}
        </Pressable>
    );
    /** A see-through contact button wearing the company's colours (BRANDS). */
    const ContactButton = ({ brand, label, onPress }: { brand: Brand; label: string; onPress: () => void }) => (
        <Pressable
            onPress={onPress}
            accessibilityRole="link"
            accessibilityLabel={label}
            style={({ pressed }) => ({ height: 48, paddingLeft: 6, paddingRight: 18, borderRadius: 999, flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1.5, borderColor: brand.ring, backgroundColor: pressed ? 'rgba(255,255,255,0.16)' : 'rgba(255,255,255,0.07)' })}
        >
            <View style={[{ width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', borderWidth: brand.badge[0] === '#010101' ? 1 : 0, borderColor: '#FE2C55' }, gradient(brand.badge[0], brand.badge[1], 135)]}>
                <Ionicons name={brand.icon} size={19} color={brand.iconColor} />
            </View>
            <Text style={{ color: '#fff', fontFamily: theme.font.bold, fontSize: 14.5 }}>{label}</Text>
        </Pressable>
    );
    const Heading = ({ title, sub }: { title: string; sub?: string }) => (
        <View style={{ gap: 8, alignItems: 'center', marginBottom: 26 }}>
            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: h2, lineHeight: h2 * 1.2, letterSpacing: -0.8, textAlign: 'center', maxWidth: 760 }}>{title}</Text>
            {sub ? <Text style={[muted, { fontSize: 16, lineHeight: 24, textAlign: 'center', maxWidth: 640 }]}>{sub}</Text> : null}
        </View>
    );

    const NAV: { key: string; label: string }[] = [
        { key: 'start', label: tx('Shop or sell') },
        { key: 'who', label: tx('Who it’s for') },
        { key: 'ai', label: tx('WaziPOS AI') },
        { key: 'pricing', label: tx('Pricing') },
        { key: 'contact', label: tx('Contact us') },
    ];

    return (
        <View style={{ flex: 1, backgroundColor: theme.background }}>
            <ScrollView ref={scroll} style={{ flex: 1 }} showsVerticalScrollIndicator={false} stickyHeaderIndices={[0]}>
                {/* ================= top bar (sticky) */}
                <View style={[{ borderBottomWidth: 1, borderBottomColor: isDarkMode ? '#13244d' : 'rgba(225,232,245,0.8)' }, glass(isDarkMode)]}>
                    <View style={[section, { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 12, gap: 12 }]}>
                        <Pressable onPress={() => scroll.current?.scrollTo({ y: 0, animated: true })} style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                            <Image source={require('@/assets/images/wazipos_icon.png')} style={{ width: 34, height: 34, borderRadius: 10 }} />
                            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 20, letterSpacing: -0.6 }}>{tx('WaziPOS')}</Text>
                        </Pressable>
                        {wide ? (
                            <View style={{ flexDirection: 'row', gap: 22 }}>
                                {NAV.map((n) => (
                                    <Pressable key={n.key} onPress={() => goTo(n.key)} hitSlop={8}>
                                        <Text style={{ color: theme.textDark, fontFamily: theme.font.semibold, fontSize: 14 }}>{n.label}</Text>
                                    </Pressable>
                                ))}
                            </View>
                        ) : null}
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                            <LanguagePicker compact />
                            {isAuthed ? (
                                <PrimaryButton label={tx('Dashboard')} icon="grid" onPress={dashboard} />
                            ) : (
                                <>
                                    <Pressable onPress={login} hitSlop={8}>
                                        <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{tx('Sign in')}</Text>
                                    </Pressable>
                                    {mid ? (
                                        <Pressable onPress={() => register()} style={[{ height: 40, paddingHorizontal: 18, borderRadius: 999, justifyContent: 'center' }, gradient(G1, G2, 100)]}>
                                            <Text style={{ color: '#fff', fontFamily: theme.font.bold, fontSize: 14 }}>{tx('Sign up')}</Text>
                                        </Pressable>
                                    ) : null}
                                </>
                            )}
                        </View>
                    </View>
                </View>

                {/* ================= hero */}
                <View style={{ overflow: 'hidden' }}>
                    <View style={[{ position: 'absolute', width: 620, height: 620, borderRadius: 310, top: -260, right: -180, opacity: isDarkMode ? 0.22 : 0.14 }, gradient(G1, G2)]} />
                    <View style={[section, { flexDirection: wide ? 'row' : 'column', alignItems: 'center', gap: wide ? 48 : 28, paddingTop: wide ? 64 : 30, paddingBottom: wide ? 72 : 40 }]}>
                        <View style={{ flex: wide ? 1.05 : undefined, gap: 20, alignItems: wide ? 'flex-start' : 'center' }}>
                            <Pressable onPress={() => goTo('ai')} accessibilityRole="button" style={[{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingLeft: 6, paddingRight: 14, paddingVertical: 6, borderRadius: 999, maxWidth: '100%' }, gradient('#1e0b4b', '#6d28d9'), shadow(0.18)]}>
                                <View style={[{ paddingHorizontal: 9, paddingVertical: 3, borderRadius: 999 }, gradient('#facc15', '#f59e0b')]}>
                                    <Text style={{ color: '#1e0b4b', fontFamily: theme.font.bold, fontSize: 11.5, letterSpacing: 0.5 }}>{tx('NEW')}</Text>
                                </View>
                                <Text style={{ flexShrink: 1, color: '#fff', fontFamily: theme.font.bold, fontSize: 13 }}>{tx('WaziPOS AI: ask anything, pay by M-Pesa')}</Text>
                                <Ionicons name="arrow-forward" size={15} color="#facc15" />
                            </Pressable>
                            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: wide ? 56 : 36, lineHeight: wide ? 62 : 42, letterSpacing: wide ? -1.8 : -1, textAlign: wide ? 'left' : 'center' }}>
                                {tx('Your business,')}
                                <Text style={gradientText(theme.primary)}> {tx('on your phone.')}</Text>
                            </Text>
                            <Text style={[muted, { fontSize: 17.5, lineHeight: 27, maxWidth: 560, textAlign: wide ? 'left' : 'center' }]}>
                                {tx('Sell in your shop and online, keep an eye on your stock, and get paid by M-Pesa. Shoppers can order from businesses near them.')}
                            </Text>
                            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12, justifyContent: wide ? 'flex-start' : 'center' }}>
                                {isAuthed ? (
                                    <PrimaryButton label={tx('Go to your dashboard')} icon="grid" onPress={dashboard} />
                                ) : (
                                    <>
                                        <PrimaryButton label={tx('I want to sell')} icon="storefront" onPress={sell} />
                                        <GhostButton label={tx('I want to shop')} icon="bag-handle-outline" onPress={shop} />
                                    </>
                                )}
                            </View>
                            <Text style={[muted, { fontSize: 14, textAlign: wide ? 'left' : 'center' }]}>
                                {tx('No monthly fee. You only pay a little when you make a sale.')}
                            </Text>
                        </View>
                        <View style={{ flex: wide ? 0.95 : undefined, width: wide ? undefined : '100%', maxWidth: 520, alignSelf: 'center' }}>
                            <View style={[{ height: wide ? 460 : 340, borderRadius: 32, overflow: 'hidden', backgroundColor: isDarkMode ? '#13244d' : '#dfe8fb' }, shadow(0.22)]}>
                                <Image source={photo(HERO_PHOTO)} style={{ width: '100%', height: '100%' }} resizeMode="cover" accessibilityIgnoresInvertColors />
                            </View>
                            <View style={[{ position: 'absolute', bottom: 18, left: wide ? -24 : 12, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, paddingVertical: 12, borderRadius: 18, borderWidth: 1, borderColor: isDarkMode ? '#1e2e57' : 'rgba(255,255,255,0.9)' }, glass(isDarkMode), shadow(0.16)]}>
                                <Ionicons name="checkmark-circle" size={24} color={PALETTE.success} />
                                <View>
                                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{tx('KES 4,850 received')}</Text>
                                    <Text style={[muted, { fontSize: 12 }]}>{tx('M-Pesa · paid')}</Text>
                                </View>
                            </View>
                        </View>
                    </View>
                </View>

                {/* ================= WaziPOS AI (highlighted: dark band right after the hero) */}
                <View {...anchor('ai')} style={[section, { paddingTop: wide ? 10 : 4, paddingBottom: wide ? 60 : 40 }]}>
                    <View style={[{ borderRadius: 32, overflow: 'hidden', padding: wide ? 40 : 22, gap: wide ? 26 : 20, borderWidth: 2, borderColor: '#facc15' }, gradient('#1e0b4b', '#4c1d95', 135), shadow(0.28)]}>
                        <View style={[{ position: 'absolute', width: 460, height: 460, borderRadius: 230, top: -220, right: -160, opacity: 0.4 }, gradient('#a78bfa', '#22b8f0')]} />
                        <View style={{ gap: 12, alignItems: wide ? 'flex-start' : 'center' }}>
                            <View style={[{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999 }, gradient('#facc15', '#f59e0b')]}>
                                <Ionicons name="sparkles" size={14} color="#1e0b4b" />
                                <Text style={{ color: '#1e0b4b', fontFamily: theme.font.bold, fontSize: 12.5, letterSpacing: 0.6 }}>{tx('NEW')}</Text>
                            </View>
                            <Text style={{ color: '#fff', fontFamily: theme.font.bold, fontSize: wide ? 44 : 30, lineHeight: wide ? 50 : 36, letterSpacing: wide ? -1.4 : -0.8, textAlign: wide ? 'left' : 'center' }}>
                                {tx('WaziPOS AI.')} <Text style={{ color: '#facc15' }}>{tx('Pay with M-Pesa.')}</Text>
                            </Text>
                            <Text style={{ color: '#e9e3ff', fontFamily: theme.font.medium, fontSize: 16.5, lineHeight: 25, maxWidth: 640, textAlign: wide ? 'left' : 'center' }}>
                                {tx('A smart helper you pay for per answer, in shillings, by M-Pesa. No subscription and no dollar card.')}
                            </Text>
                        </View>
                        <View style={{ flexDirection: wide ? 'row' : 'column', gap: 14 }}>
                            {AI_CARDS.map((c) => (
                                <View key={c.title} style={{ flex: wide ? 1 : undefined, padding: wide ? 22 : 18, gap: 12, borderRadius: 22, backgroundColor: 'rgba(255,255,255,0.08)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.16)' }}>
                                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                                        <View style={[{ width: 40, height: 40, borderRadius: 13, alignItems: 'center', justifyContent: 'center' }, gradient(c.colors[0], c.colors[1])]}>
                                            <Ionicons name={c.icon} size={19} color="#fff" />
                                        </View>
                                        <Text style={{ color: '#fff', fontFamily: theme.font.bold, fontSize: 18 }}>{tx(c.title)}</Text>
                                    </View>
                                    {c.points.map((pt) => (
                                        <View key={pt} style={{ flexDirection: 'row', gap: 10, alignItems: 'flex-start' }}>
                                            <Ionicons name="checkmark-circle" size={18} color="#facc15" style={{ marginTop: 2 }} />
                                            <Text style={{ flex: 1, color: '#f1edff', fontFamily: theme.font.regular, fontSize: 15, lineHeight: 22 }}>{tx(pt)}</Text>
                                        </View>
                                    ))}
                                </View>
                            ))}
                        </View>
                        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 14, justifyContent: wide ? 'flex-start' : 'center' }}>
                            <Pressable
                                onPress={() => (isAuthed ? router.push('/aiConsole' as any) : register('customer'))}
                                accessibilityRole="button"
                                style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', gap: 9, paddingHorizontal: 24, height: 52, borderRadius: 999, opacity: pressed ? 0.88 : 1 }, gradient('#facc15', '#f59e0b'), shadow(0.3)]}
                            >
                                <Ionicons name="sparkles" size={18} color="#1e0b4b" />
                                <Text style={{ color: '#1e0b4b', fontFamily: theme.font.bold, fontSize: 16 }}>{isAuthed ? tx('Open WaziPOS AI') : tx('Try WaziPOS AI')}</Text>
                            </Pressable>
                            <Text style={{ color: '#e9e3ff', fontFamily: theme.font.semibold, fontSize: 14 }}>{tx('Top up from KES 20. You only pay for the answers you get.')}</Text>
                        </View>
                    </View>
                </View>

                {/* ================= shop or sell */}
                <View {...anchor('start')} style={[section, { paddingTop: wide ? 30 : 10, paddingBottom: wide ? 70 : 44 }]}>
                    <Heading title={tx('Here to shop or to sell?')} sub={tx('It’s the same app. Many people do both.')} />
                    <View style={{ flexDirection: wide ? 'row' : 'column', gap: 18 }}>
                        {PATHS.map((p) => (
                            <View key={p.key} style={[{ flex: wide ? 1 : undefined, padding: wide ? 28 : 20, gap: 16, borderRadius: 26, borderWidth: 1, borderColor: border, backgroundColor: theme.panel }, shadow(0.06)]}>
                                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
                                    <View style={[{ width: 50, height: 50, borderRadius: 16, alignItems: 'center', justifyContent: 'center' }, gradient(p.colors[0], p.colors[1])]}>
                                        <Ionicons name={p.icon} size={24} color="#fff" />
                                    </View>
                                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 22, letterSpacing: -0.5 }}>{tx(p.title)}</Text>
                                </View>
                                <View style={{ gap: 12 }}>
                                    {p.steps.map((s, i) => (
                                        <View key={s} style={{ flexDirection: 'row', gap: 12, alignItems: 'flex-start' }}>
                                            <View style={{ width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: `${p.colors[0]}1a` }}>
                                                <Text style={{ color: p.colors[0], fontFamily: theme.font.bold, fontSize: 13 }}>{i + 1}</Text>
                                            </View>
                                            <Text style={{ flex: 1, color: theme.text, fontFamily: theme.font.regular, fontSize: 15, lineHeight: 22, paddingTop: 3 }}>{tx(s)}</Text>
                                        </View>
                                    ))}
                                </View>
                                <View style={{ flexDirection: 'row', marginTop: 'auto' as any }}>
                                    <PrimaryButton label={isAuthed ? tx('Go to your dashboard') : tx(p.cta)} icon={p.key === 'shop' ? 'bag-handle' : 'arrow-forward'} onPress={p.key === 'shop' ? shop : sell} />
                                </View>
                            </View>
                        ))}
                    </View>
                </View>

                {/* ================= who it's for */}
                <View {...anchor('who')} style={{ backgroundColor: theme.colors.surfaceAlt, paddingVertical: wide ? 70 : 44 }}>
                    <View style={section}>
                        <Heading title={tx('Who it’s for')} sub={tx('Most kinds of business. Pick yours when you sign up.')} />
                        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10, justifyContent: 'center' }}>
                            {KINDS.map((k) => (
                                <View key={k.title} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 14, paddingVertical: 10, borderRadius: 999, borderWidth: 1, borderColor: border, backgroundColor: theme.panel }}>
                                    <Ionicons name={k.icon} size={17} color={k.color} />
                                    <Text style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 14 }}>{tx(k.title)}</Text>
                                </View>
                            ))}
                        </View>
                        <Text style={[muted, { fontSize: 14, textAlign: 'center', marginTop: 22 }]}>{tx('Not sure? Call us and we’ll help you set up.')}</Text>
                    </View>
                </View>

                {/* ================= pricing */}
                <View {...anchor('pricing')} style={[section, { paddingVertical: wide ? 70 : 44 }]}>
                    <Heading title={tx('What it costs')} sub={tx('No monthly fee and no contract. Each sale costs 0.4% of its value, from KES 1 up to KES 40.')} />
                    <View style={{ flexDirection: wide ? 'row' : 'column', gap: 18 }}>
                        <View style={[{ flex: wide ? 1 : undefined, padding: wide ? 26 : 20, gap: 8, borderRadius: 26 }, gradient('#2a6ff3', '#22b8f0', 135), shadow(0.16)]}>
                            {PRICE_EXAMPLES.map((x) => (
                                <View key={x.sale} style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 10, paddingVertical: 11, paddingHorizontal: 14, borderRadius: 14, backgroundColor: 'rgba(255,255,255,0.16)' }}>
                                    <Text style={{ color: '#fff', fontFamily: theme.font.medium, fontSize: 15 }}>{tx(x.sale)}</Text>
                                    <Text style={{ color: '#fff', fontFamily: theme.font.bold, fontSize: 15 }}>{tx(x.cost)}</Text>
                                </View>
                            ))}
                            <Text style={{ color: '#e6f0ff', fontFamily: theme.font.regular, fontSize: 12.5, lineHeight: 18, marginTop: 4 }}>
                                {tx('Restaurants, hotels, salons and transport have their own small rates. The app shows them before you pay.')}
                            </Text>
                        </View>
                        <View style={{ flex: wide ? 1 : undefined, gap: 12, justifyContent: 'center' }}>
                            {PRICE_NOTES.map((n) => (
                                <View key={n.text} style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                                    <View style={{ width: 38, height: 38, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.colors.primarySoft }}>
                                        <Ionicons name={n.icon} size={18} color={theme.primary} />
                                    </View>
                                    <Text style={{ flex: 1, color: theme.text, fontFamily: theme.font.medium, fontSize: 15, lineHeight: 22 }}>{tx(n.text)}</Text>
                                </View>
                            ))}
                        </View>
                    </View>
                </View>

                {/* ================= money kept safe */}
                <View style={{ backgroundColor: theme.colors.surfaceAlt, paddingVertical: wide ? 70 : 44 }}>
                    <View style={[section, { alignItems: 'center', gap: 14 }]}>
                        <Heading title={tx('Your money is safe')} sub={tx('When a customer pays, we hold the money until the order is handed over. Then it’s yours. Every payout needs a code sent to your phone.')} />
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: -10 }}>
                            <Text style={[muted, { fontSize: 13.5 }]}>{tx('Payments by')}</Text>
                            <JamboPayBadge />
                        </View>
                        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10, justifyContent: 'center', marginTop: 18 }}>
                            <Text style={[muted, { width: '100%', textAlign: 'center', fontSize: 14 }]}>{tx('You can also use WaziPOS for:')}</Text>
                            {ALSO.map((a) => (
                                <View key={a.title} style={{ flexDirection: 'row', alignItems: 'center', gap: 7, paddingHorizontal: 13, paddingVertical: 8, borderRadius: 999, backgroundColor: theme.panel, borderWidth: 1, borderColor: border }}>
                                    <Ionicons name={a.icon} size={15} color={theme.primary} />
                                    <Text style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 13.5 }}>{tx(a.title)}</Text>
                                </View>
                            ))}
                        </View>
                    </View>
                </View>

                {/* ================= contact */}
                <View {...anchor('contact')} style={[section, { paddingVertical: wide ? 70 : 44 }]}>
                    <View style={[{ borderRadius: 32, padding: wide ? 48 : 24, gap: 18, alignItems: 'center', overflow: 'hidden' }, gradient(G1, '#0f4bd1', 120), shadow(0.22, '42,111,243')]}>
                        <Text style={{ color: '#fff', fontFamily: theme.font.bold, fontSize: wide ? 36 : 26, lineHeight: wide ? 42 : 32, letterSpacing: -0.8, textAlign: 'center' }}>{tx('Talk to us')}</Text>
                        <Text style={{ color: 'rgba(255,255,255,0.88)', fontFamily: theme.font.medium, fontSize: 16, lineHeight: 24, textAlign: 'center', maxWidth: 560 }}>
                            {tx('Got a question, or want help getting started? Call, WhatsApp, email or message us on social media. A real person will answer.')}
                        </Text>
                        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12, justifyContent: 'center' }}>
                            <ContactButton brand={BRANDS.phone} label={CONTACT.phone} onPress={() => open(`tel:${CONTACT.tel}`)} />
                            <ContactButton brand={BRANDS.whatsapp} label={tx('WhatsApp')} onPress={() => open(CONTACT.whatsappUrl)} />
                            <ContactButton brand={BRANDS.email} label={CONTACT.email} onPress={() => open(`mailto:${CONTACT.email}`)} />
                            <ContactButton brand={BRANDS.facebook} label={tx('Facebook')} onPress={() => open(CONTACT.facebookUrl)} />
                            <ContactButton brand={BRANDS.instagram} label={tx('Instagram')} onPress={() => open(CONTACT.instagramUrl)} />
                            <ContactButton brand={BRANDS.tiktok} label={tx('TikTok')} onPress={() => open(CONTACT.tiktokUrl)} />
                        </View>
                        {!isAuthed ? (
                            <Pressable onPress={() => register()} hitSlop={8} style={{ marginTop: 6 }}>
                                <Text style={{ color: '#fff', fontFamily: theme.font.bold, fontSize: 15, textDecorationLine: 'underline' }}>{tx('Or sign up now, it’s free')}</Text>
                            </Pressable>
                        ) : null}
                    </View>
                </View>

                {/* ================= footer */}
                <View style={{ backgroundColor: NAVY, paddingVertical: 32 }}>
                    <View style={[section, { flexDirection: wide ? 'row' : 'column', alignItems: wide ? 'center' : 'flex-start', justifyContent: 'space-between', gap: 20 }]}>
                        <View style={{ gap: 8 }}>
                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                                <Image source={require('@/assets/images/wazipos_icon.png')} style={{ width: 30, height: 30, borderRadius: 9 }} />
                                <Text style={{ color: '#fff', fontFamily: theme.font.bold, fontSize: 18 }}>{tx('WaziPOS')}</Text>
                            </View>
                            <Pressable onPress={() => open(`tel:${CONTACT.tel}`)} accessibilityRole="link" style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                                <Ionicons name="call-outline" size={15} color="#9fb0d6" />
                                <Text style={{ color: '#dbe4f8', fontFamily: theme.font.semibold, fontSize: 13.5 }}>{CONTACT.phone}</Text>
                            </Pressable>
                            <Pressable onPress={() => open(CONTACT.whatsappUrl)} accessibilityRole="link" style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                                <Ionicons name="logo-whatsapp" size={15} color="#9fb0d6" />
                                <Text style={{ color: '#dbe4f8', fontFamily: theme.font.semibold, fontSize: 13.5 }}>{tx('WhatsApp: {phone}', { phone: CONTACT.phone })}</Text>
                            </Pressable>
                            <Pressable onPress={() => open(`mailto:${CONTACT.email}`)} accessibilityRole="link" style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                                <Ionicons name="mail-outline" size={15} color="#9fb0d6" />
                                <Text style={{ color: '#dbe4f8', fontFamily: theme.font.semibold, fontSize: 13.5 }}>{CONTACT.email}</Text>
                            </Pressable>
                            <Pressable onPress={() => open(CONTACT.facebookUrl)} accessibilityRole="link" style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                                <Ionicons name="logo-facebook" size={15} color="#9fb0d6" />
                                <Text style={{ color: '#dbe4f8', fontFamily: theme.font.semibold, fontSize: 13.5 }}>{tx('Facebook: {handle}', { handle: CONTACT.facebook })}</Text>
                            </Pressable>
                            <Pressable onPress={() => open(CONTACT.instagramUrl)} accessibilityRole="link" style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                                <Ionicons name="logo-instagram" size={15} color="#9fb0d6" />
                                <Text style={{ color: '#dbe4f8', fontFamily: theme.font.semibold, fontSize: 13.5 }}>{tx('Instagram: {handle}', { handle: CONTACT.instagram })}</Text>
                            </Pressable>
                            <Pressable onPress={() => open(CONTACT.tiktokUrl)} accessibilityRole="link" style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                                <Ionicons name="logo-tiktok" size={15} color="#9fb0d6" />
                                <Text style={{ color: '#dbe4f8', fontFamily: theme.font.semibold, fontSize: 13.5 }}>{tx('TikTok: {handle}', { handle: CONTACT.tiktok })}</Text>
                            </Pressable>
                        </View>
                        <View style={{ gap: 10, alignItems: wide ? 'flex-end' : 'flex-start' }}>
                            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 16 }}>
                                {[
                                    { label: tx('Privacy'), path: '/privacy' },
                                    { label: tx('Terms'), path: '/terms' },
                                    { label: tx('Data deletion'), path: '/data-deletion' },
                                ].map((l) => (
                                    <Pressable key={l.path} onPress={() => router.push(l.path as any)} accessibilityRole="link" hitSlop={6}>
                                        <Text style={{ color: '#dbe4f8', fontFamily: theme.font.semibold, fontSize: 12.5 }}>{l.label}</Text>
                                    </Pressable>
                                ))}
                            </View>
                            <Text style={{ color: '#7584a8', fontFamily: theme.font.medium, fontSize: 12 }}>{tx('© {fullYear} WaziPOS · Photos: Unsplash', { fullYear: new Date().getFullYear() })}</Text>
                        </View>
                    </View>
                </View>
            </ScrollView>
        </View>
    );
}
