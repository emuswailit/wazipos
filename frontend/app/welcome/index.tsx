// app/welcome/index.tsx
//
// The WaziPOS landing page, kept short on purpose: what it is, shop or sell, who it's for,
// what it costs, how the money is kept safe, and how to reach us (email and phone).
// Write the copy the way you'd explain it to a neighbour: short sentences, plain words.
//
// Returning users who are signed out go straight to login; signed-in users get a
// "Go to your dashboard" shortcut. Colours come from the theme (context/AuthContext.tsx
// the person's look, utils/looks). Photos are free Unsplash images (hotlinked, as Unsplash asks).

import { LanguagePicker } from '@/components/common/LocalePicker';
import { t as tx } from '@/utils/i18n';
import { useAuth } from '@/context/AuthContext';
import { readHasAccount } from '@/utils/hasAccountFlag';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import React, { useEffect, useRef, useState } from 'react';
import { Image, Linking, Platform, ScrollView, Text, useWindowDimensions, View } from 'react-native';
import { Pressable } from '@/components/common/StablePressable';
import ContactLinks, { CONTACT } from '@/components/common/ContactLinks';
import { CHARITY_MODULE_ENABLED } from '@/utils/navigationData';

type IconName = keyof typeof Ionicons.glyphMap;

const isWeb = Platform.OS === 'web';

const photo = (id: string, w = 1200) => ({ uri: `https://images.unsplash.com/${id}?w=${w}&q=75&auto=format&fit=crop` });
/* Brand tagline; the middle phrase is the emphasised one. */
const TAGLINE = ['Everyone buys.', 'Anyone sells.', 'Even offline.'] as const;
const HERO_PHOTO = 'photo-1687422808311-a776f467a468'; // shopkeeper at her counter

/** JamboPay logo on a white chip (readable on light and dark backgrounds). */
function JamboPayBadge() {
    return (
        <View style={{ backgroundColor: '#ffffff', borderRadius: 8, paddingHorizontal: 8, paddingVertical: 4, borderWidth: 1, borderColor: '#e2e8f0' }}>
            <Image source={require('@/assets/images/jambopay_logo.png')} style={{ width: 96, height: 26 }} resizeMode="contain" accessibilityLabel="JamboPay" />
        </View>
    );
}

/* ------------------------------------------------------------------ content */

const PATHS: { key: 'shop' | 'sell'; icon: IconName; title: string; steps: string[]; cta: string }[] = [
    {
        key: 'shop',
        icon: 'bag-handle',
        title: 'I want to shop',
        steps: ['Sign up with your phone number.', 'Find shops, pharmacies, food and more near you.', 'Pay the shop by M-Pesa or Airtel Money, then collect your order or have it delivered.'],
        cta: 'Start shopping',
    },
    {
        key: 'sell',
        icon: 'storefront',
        title: 'I want to sell',
        steps: ['Sign up and add your business.', 'Add what you sell and set your prices.', 'Sell in the shop and online. Customers pay by M-Pesa and the money comes to you.'],
        cta: 'Add my business',
    },
];

/** Every kind of business that can join (titles only; details live in the app). */
const KINDS: { icon: IconName; title: string }[] = [
    { icon: 'storefront', title: 'Shops & supermarkets' },
    { icon: 'medkit', title: 'Pharmacies' },
    { icon: 'leaf', title: 'Agrovets' },
    { icon: 'cube', title: 'Wholesalers' },
    { icon: 'business', title: 'Distributors' },
    { icon: 'construct', title: 'Manufacturers' },
    { icon: 'restaurant', title: 'Restaurants & bars' },
    { icon: 'bed', title: 'Hotels' },
    { icon: 'cut', title: 'Salons & barbershops' },
    { icon: 'flower', title: 'Farms' },
    { icon: 'bus', title: 'Transport & boda saccos' },
    { icon: 'bicycle', title: 'Couriers & delivery' },
    { icon: 'calendar', title: 'Event organisers' },
    ...(CHARITY_MODULE_ENABLED ? [{ icon: 'heart' as const, title: 'Charities' }] : []),
    { icon: 'people', title: 'Saccos & groups' },
    { icon: 'wifi', title: 'WiFi hotspots' },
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
const AI_CARDS: { icon: IconName; title: string; points: string[] }[] = [
    {
        icon: 'chatbubbles',
        title: 'For everyone',
        points: ['Ask anything, in English or Swahili.', 'Get help with a CV, a letter or homework.', 'Send it a PDF, a photo or a spreadsheet and ask about it.'],
    },
    {
        icon: 'storefront',
        title: 'For business owners',
        points: ['Put your business data to work: cut waste, save time and grow your sales.', 'The AI sees tidy figures from your business. Never your customers’ full names or phone numbers.', 'See what to restock before it runs out.', 'It only reads. Nothing changes unless you say so.'],
    },
];

/** Other things people use WaziPOS for. Names only, to keep the page short. */
const ALSO: { icon: IconName; title: string }[] = [
    { icon: 'wallet', title: 'Your own wallet' },
    { icon: 'bicycle', title: 'Deliveries' },
    // SHELVED 2026-12-30: original code, kept to restore
    // { icon: 'time', title: 'Lipa Baadaye' },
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
    const muted = { color: theme.textDark, fontFamily: theme.font.regular } as const;
    const section = { maxWidth: 1200, width: '100%' as const, alignSelf: 'center' as const, paddingHorizontal: 20 };
    const h2 = wide ? 48 : 32;

    /** main: the page's one yellow button. onColor: white, on a block of colour. Otherwise the look's colour. */
    const PrimaryButton = ({ label, onPress, icon = 'arrow-forward', main, onColor }: { label: string; onPress: () => void; icon?: IconName; main?: boolean; onColor?: boolean }) => {
        const fg = main ? theme.ctaText : onColor ? theme.navy : '#fff';
        return (
            <Pressable
                onPress={onPress}
                accessibilityRole="button"
                style={({ pressed }) => ({ minHeight: 58, paddingHorizontal: 26, paddingVertical: 10, borderRadius: 18, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 10, opacity: pressed ? 0.88 : 1, flexGrow: mid ? 0 : 1, backgroundColor: main ? theme.cta : onColor ? '#fff' : theme.primary })}
            >
                <Text style={{ flexShrink: 1, color: fg, fontFamily: theme.font.bold, fontSize: 17.5 }}>{label}</Text>
                <Ionicons name={icon} size={20} color={fg} />
            </Pressable>
        );
    };
    /** Second choice beside the yellow button, on colour. */
    const GhostButton = ({ label, onPress, icon }: { label: string; onPress: () => void; icon?: IconName }) => (
        <Pressable
            onPress={onPress}
            accessibilityRole="button"
            style={({ pressed }) => ({ minHeight: 58, paddingHorizontal: 24, paddingVertical: 10, borderRadius: 18, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 10, flexGrow: mid ? 0 : 1, borderWidth: 2, borderColor: '#fff', opacity: pressed ? 0.85 : 1 })}
        >
            <Text style={{ flexShrink: 1, color: '#fff', fontFamily: theme.font.bold, fontSize: 17.5 }}>{label}</Text>
            {icon ? <Ionicons name={icon} size={20} color="#fff" /> : null}
        </Pressable>
    );
    const Heading = ({ title, sub }: { title: string; sub?: string }) => (
        <View style={{ gap: 10, alignItems: 'flex-start', marginBottom: 28 }}>
            <Text style={{ color: theme.text, fontFamily: theme.font.black, fontSize: h2, lineHeight: h2 * 1.08, letterSpacing: -1, maxWidth: 760 }}>{title}</Text>
            {sub ? <Text style={[muted, { fontSize: 18, lineHeight: 27, maxWidth: 640 }]}>{sub}</Text> : null}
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
                <View style={{ backgroundColor: theme.panel, borderBottomWidth: 1, borderBottomColor: border }}>
                    <View style={[section, { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 12, gap: 12 }]}>
                        <Pressable onPress={() => scroll.current?.scrollTo({ y: 0, animated: true })} style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                            <Image source={require('@/assets/images/wazipos_icon.png')} style={{ width: 34, height: 34, borderRadius: 10 }} />
                            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 20, letterSpacing: -0.6 }}>{tx('WaziPOS')}</Text>
                        </Pressable>
                        {wide ? (
                            <View style={{ flexDirection: 'row', gap: 22 }}>
                                {NAV.map((n) => (
                                    <Pressable key={n.key} onPress={() => goTo(n.key)} hitSlop={8}>
                                        <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 16 }}>{n.label}</Text>
                                    </Pressable>
                                ))}
                            </View>
                        ) : null}
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                            <View style={{ justifyContent: 'center' }}><LanguagePicker compact /></View>
                            {isAuthed ? (
                                <Pressable onPress={dashboard} accessibilityRole="button" style={{ height: 44, paddingHorizontal: 18, borderRadius: 14, justifyContent: 'center', backgroundColor: theme.primary }}>
                                    <Text style={{ color: '#fff', fontFamily: theme.font.bold, fontSize: 15.5 }}>{tx('Dashboard')}</Text>
                                </Pressable>
                            ) : (
                                <>
                                    <Pressable onPress={login} hitSlop={8}>
                                        <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 16 }}>{tx('Sign in')}</Text>
                                    </Pressable>
                                    {mid ? (
                                        <Pressable onPress={() => register()} style={{ height: 44, paddingHorizontal: 20, borderRadius: 14, justifyContent: 'center', backgroundColor: theme.primary }}>
                                            <Text style={{ color: '#fff', fontFamily: theme.font.bold, fontSize: 16 }}>{tx('Sign up')}</Text>
                                        </Pressable>
                                    ) : null}
                                </>
                            )}
                        </View>
                    </View>
                </View>

                {/* ================= hero: the tagline, big, one phrase a line */}
                <View style={{ backgroundColor: theme.hero }}>
                    <View style={[section, { flexDirection: wide ? 'row' : 'column', alignItems: wide ? 'center' : 'stretch', gap: wide ? 56 : 30, paddingTop: wide ? 64 : 34, paddingBottom: wide ? 64 : 24 }]}>
                        <View style={{ flex: wide ? 1.15 : undefined, gap: wide ? 24 : 18 }}>
                            <View accessible accessibilityRole="header" accessibilityLabel={TAGLINE.map((p) => tx(p)).join(' ')}>
                                {TAGLINE.map((phrase) => (
                                    <Text key={phrase} style={{ color: '#fff', fontFamily: theme.font.black, fontSize: wide ? Math.min(86, width * 0.06) : Math.min(60, width * 0.114), lineHeight: wide ? Math.min(86, width * 0.06) * 1.02 : Math.min(60, width * 0.114) * 1.04, letterSpacing: wide ? -2.6 : -1.6 }}>
                                        {tx(phrase)}
                                    </Text>
                                ))}
                            </View>
                            <Text style={{ color: '#fff', fontFamily: theme.font.regular, fontSize: wide ? 20 : 18, lineHeight: wide ? 30 : 26, maxWidth: 560 }}>
                                <Text style={{ fontFamily: theme.font.bold }}>{tx('Your business,')} {tx('on your phone.')} </Text>
                                {tx('Sell in your shop and online, keep an eye on your stock, and get paid by M-Pesa. Shoppers can order from businesses near them.')}
                            </Text>
                            <View style={{ flexDirection: mid ? 'row' : 'column', flexWrap: mid ? 'wrap' : 'nowrap', gap: 12, marginTop: 4 }}>
                                {isAuthed ? (
                                    <PrimaryButton main label={tx('Go to your dashboard')} icon="grid" onPress={dashboard} />
                                ) : (
                                    <>
                                        <PrimaryButton main label={tx('I want to sell')} icon="storefront" onPress={sell} />
                                        <GhostButton label={tx('I want to shop')} icon="bag-handle-outline" onPress={shop} />
                                    </>
                                )}
                            </View>
                            <Text style={{ color: '#fff', opacity: 0.88, fontFamily: theme.font.regular, fontSize: 16, lineHeight: 23 }}>
                                {tx('No monthly fee. You only pay a little when you make a sale.')}
                            </Text>
                        </View>
                        <View style={{ flex: wide ? 0.85 : undefined }}>
                            <View style={{ height: wide ? 520 : 320, borderRadius: 28, overflow: 'hidden', backgroundColor: theme.primaryDark }}>
                                <Image source={photo(HERO_PHOTO)} style={{ width: '100%', height: '100%' }} resizeMode="cover" accessibilityIgnoresInvertColors />
                            </View>
                            <View style={{ position: 'absolute', bottom: 16, left: 16, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 12, borderRadius: 18, backgroundColor: theme.panel }}>
                                <Ionicons name="checkmark-circle" size={28} color={theme.isDarkMode ? theme.primaryLight : theme.primary} />
                                <View>
                                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 18 }}>{tx('KES 4,850 received')}</Text>
                                    <Text style={[muted, { fontSize: 14.5 }]}>{tx('M-Pesa · paid')}</Text>
                                </View>
                            </View>
                        </View>
                    </View>
                </View>

                {/* ================= WaziPOS AI (right after the hero) */}
                <View {...anchor('ai')} style={[section, { paddingTop: wide ? 72 : 32 }]}>
                    <View style={{ borderRadius: 28, padding: wide ? 44 : 22, gap: wide ? 30 : 22, backgroundColor: isDarkMode ? theme.surfaceAlt : theme.navy }}>
                        <View style={{ gap: 12 }}>
                            <Text style={{ color: '#fff', fontFamily: theme.font.black, fontSize: h2, lineHeight: h2 * 1.08, letterSpacing: -1 }}>
                                {tx('WaziPOS AI.')} {tx('Pay with M-Pesa.')}
                            </Text>
                            <Text style={{ color: '#fff', opacity: 0.85, fontFamily: theme.font.regular, fontSize: 18, lineHeight: 27, maxWidth: 640 }}>
                                {tx('A smart helper you pay for per answer, in shillings, by M-Pesa. No subscription and no dollar card.')}
                            </Text>
                        </View>
                        <View style={{ flexDirection: wide ? 'row' : 'column', gap: wide ? 48 : 26 }}>
                            {AI_CARDS.map((c) => (
                                <View key={c.title} style={{ flex: wide ? 1 : undefined, gap: 14, paddingTop: 20, borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.22)' }}>
                                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                                        <Ionicons name={c.icon} size={22} color={theme.primaryLight} />
                                        <Text style={{ color: '#fff', fontFamily: theme.font.bold, fontSize: 20 }}>{tx(c.title)}</Text>
                                    </View>
                                    {c.points.map((pt) => (
                                        <View key={pt} style={{ flexDirection: 'row', gap: 10, alignItems: 'flex-start' }}>
                                            <Ionicons name="checkmark" size={20} color={theme.primaryLight} style={{ marginTop: 2 }} />
                                            <Text style={{ flex: 1, color: '#fff', fontFamily: theme.font.regular, fontSize: 16.5, lineHeight: 24 }}>{tx(pt)}</Text>
                                        </View>
                                    ))}
                                </View>
                            ))}
                        </View>
                        <View style={{ flexDirection: mid ? 'row' : 'column', alignItems: mid ? 'center' : 'stretch', gap: 16 }}>
                            <PrimaryButton onColor label={isAuthed ? tx('Open WaziPOS AI') : tx('Try WaziPOS AI')} onPress={() => (isAuthed ? router.push('/aiConsole' as any) : register('customer'))} />
                            <Text style={{ flexShrink: 1, color: '#fff', opacity: 0.85, fontFamily: theme.font.regular, fontSize: 15.5, lineHeight: 22 }}>{tx('Top up from KES 20. You only pay for the answers you get.')}</Text>
                        </View>
                    </View>
                </View>

                {/* ================= shop or sell */}
                <View {...anchor('start')} style={[section, { paddingVertical: wide ? 80 : 48 }]}>
                    <Heading title={tx('Here to shop or to sell?')} sub={tx('It’s the same app. Many people do both.')} />
                    <View style={{ flexDirection: wide ? 'row' : 'column', gap: 18 }}>
                        {PATHS.map((p) => (
                            <View key={p.key} style={{ flex: wide ? 1 : undefined, padding: wide ? 32 : 22, gap: 20, borderRadius: 28, backgroundColor: theme.surfaceAlt }}>
                                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
                                    <Ionicons name={p.icon} size={30} color={isDarkMode ? theme.primaryLight : theme.primary} />
                                    <Text style={{ color: theme.text, fontFamily: theme.font.black, fontSize: 27, letterSpacing: -0.6 }}>{tx(p.title)}</Text>
                                </View>
                                <View style={{ gap: 12 }}>
                                    {p.steps.map((s, i) => (
                                        <View key={s} style={{ flexDirection: 'row', gap: 12, alignItems: 'flex-start' }}>
                                            <View style={{ width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.panel }}>
                                                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15 }}>{i + 1}</Text>
                                            </View>
                                            <Text style={{ flex: 1, color: theme.text, fontFamily: theme.font.regular, fontSize: 17, lineHeight: 25, paddingTop: 2 }}>{tx(s)}</Text>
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
                        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
                            {KINDS.map((k) => (
                                <View key={k.title} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 14, paddingVertical: 10, borderRadius: 999, borderWidth: 1, borderColor: border, backgroundColor: theme.panel }}>
                                    <Ionicons name={k.icon} size={20} color={isDarkMode ? theme.primaryLight : theme.primary} />
                                    <Text style={{ color: theme.text, fontFamily: theme.font.medium, fontSize: 16 }}>{tx(k.title)}</Text>
                                </View>
                            ))}
                        </View>
                        <Text style={[muted, { fontSize: 16, marginTop: 22 }]}>{tx('Not sure? Call us and we’ll help you set up.')}</Text>
                    </View>
                </View>

                {/* ================= pricing */}
                <View {...anchor('pricing')} style={[section, { paddingVertical: wide ? 70 : 44 }]}>
                    <Heading title={tx('What it costs')} sub={tx('No monthly fee and no contract. Each sale costs 0.4% of its value, from KES 1 up to KES 40.')} />
                    <View style={{ flexDirection: wide ? 'row' : 'column', gap: 18 }}>
                        <View style={{ flex: wide ? 1 : undefined, padding: wide ? 30 : 22, borderRadius: 28, backgroundColor: theme.hero }}>
                            {PRICE_EXAMPLES.map((x) => (
                                <View key={x.sale} style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 10, paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: 'rgba(255,255,255,0.25)' }}>
                                    <Text style={{ color: '#fff', fontFamily: theme.font.regular, fontSize: 17.5 }}>{tx(x.sale)}</Text>
                                    <Text style={{ color: '#fff', fontFamily: theme.font.black, fontSize: 24, letterSpacing: -0.5 }}>{tx(x.cost)}</Text>
                                </View>
                            ))}
                            <Text style={{ color: '#fff', opacity: 0.88, fontFamily: theme.font.regular, fontSize: 15, lineHeight: 22, marginTop: 16 }}>
                                {tx('Restaurants, hotels, salons and transport have their own small rates. The app shows them before you pay.')}
                            </Text>
                        </View>
                        <View style={{ flex: wide ? 1 : undefined, gap: 12, justifyContent: 'center' }}>
                            {PRICE_NOTES.map((n) => (
                                <View key={n.text} style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                                    <View style={{ width: 44, height: 44, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.colors.primarySoft }}>
                                        <Ionicons name={n.icon} size={21} color={isDarkMode ? theme.primaryLight : theme.primary} />
                                    </View>
                                    <Text style={{ flex: 1, color: theme.text, fontFamily: theme.font.medium, fontSize: 17, lineHeight: 25 }}>{tx(n.text)}</Text>
                                </View>
                            ))}
                        </View>
                    </View>
                </View>

                {/* ================= money goes straight to the seller */}
                <View style={{ backgroundColor: theme.colors.surfaceAlt, paddingVertical: wide ? 70 : 44 }}>
                    <View style={[section, { alignItems: 'flex-start', gap: 14 }]}>
                        <Heading title={tx('Your money goes straight to you')} sub={tx('When a customer pays, the money goes into your own business wallet. Nothing leaves it without a code sent to your phone.')} />
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: -10 }}>
                            <Text style={[muted, { fontSize: 15.5 }]}>{tx('Payments by')}</Text>
                            <JamboPayBadge />
                        </View>
                        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 18 }}>
                            <Text style={[muted, { width: '100%', fontSize: 16 }]}>{tx('You can also use WaziPOS for:')}</Text>
                            {ALSO.map((a) => (
                                <View key={a.title} style={{ flexDirection: 'row', alignItems: 'center', gap: 7, paddingHorizontal: 13, paddingVertical: 8, borderRadius: 999, backgroundColor: theme.panel, borderWidth: 1, borderColor: border }}>
                                    <Ionicons name={a.icon} size={15} color={theme.primary} />
                                    <Text style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 15.5 }}>{tx(a.title)}</Text>
                                </View>
                            ))}
                        </View>
                    </View>
                </View>

                {/* ================= contact */}
                <View {...anchor('contact')} style={[section, { paddingVertical: wide ? 70 : 44 }]}>
                    <View style={{ borderRadius: 28, padding: wide ? 48 : 22, gap: 18, backgroundColor: theme.hero }}>
                        <Text style={{ color: '#fff', fontFamily: theme.font.black, fontSize: h2, lineHeight: h2 * 1.08, letterSpacing: -1 }}>{tx('Talk to us')}</Text>
                        <Text style={{ color: '#fff', fontFamily: theme.font.regular, fontSize: 18, lineHeight: 27, maxWidth: 560 }}>
                            {tx('Got a question, or want help getting started? Call, WhatsApp, email or message us on social media. A real person will answer.')}
                        </Text>
                        <ContactLinks variant="onColor" />
                        {!isAuthed ? (
                            <Pressable onPress={() => register()} hitSlop={8} style={{ marginTop: 6 }}>
                                <Text style={{ color: '#fff', fontFamily: theme.font.bold, fontSize: 15, textDecorationLine: 'underline' }}>{tx('Or sign up now, it’s free')}</Text>
                            </Pressable>
                        ) : null}
                    </View>
                </View>

                {/* ================= footer */}
                <View style={{ backgroundColor: theme.navy, paddingVertical: 32 }}>
                    <View style={[section, { flexDirection: wide ? 'row' : 'column', alignItems: wide ? 'center' : 'flex-start', justifyContent: 'space-between', gap: 20 }]}>
                        <View style={{ gap: 8 }}>
                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                                <Image source={require('@/assets/images/wazipos_icon.png')} style={{ width: 30, height: 30, borderRadius: 9 }} />
                                <Text style={{ color: '#fff', fontFamily: theme.font.bold, fontSize: 18 }}>{tx('WaziPOS')}</Text>
                            </View>
                            <Pressable onPress={() => open(`tel:${CONTACT.tel}`)} accessibilityRole="link" style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                                <Ionicons name="call-outline" size={15} color="#A9B6D6" />
                                <Text style={{ color: '#FFFFFF', fontFamily: theme.font.semibold, fontSize: 15.5 }}>{CONTACT.phone}</Text>
                            </Pressable>
                            <Pressable onPress={() => open(CONTACT.whatsappUrl)} accessibilityRole="link" style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                                <Ionicons name="logo-whatsapp" size={15} color="#A9B6D6" />
                                <Text style={{ color: '#FFFFFF', fontFamily: theme.font.semibold, fontSize: 15.5 }}>{tx('WhatsApp: {phone}', { phone: CONTACT.phone })}</Text>
                            </Pressable>
                            <Pressable onPress={() => open(`mailto:${CONTACT.email}`)} accessibilityRole="link" style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                                <Ionicons name="mail-outline" size={15} color="#A9B6D6" />
                                <Text style={{ color: '#FFFFFF', fontFamily: theme.font.semibold, fontSize: 15.5 }}>{CONTACT.email}</Text>
                            </Pressable>
                            <Pressable onPress={() => open(CONTACT.facebookUrl)} accessibilityRole="link" style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                                <Ionicons name="logo-facebook" size={15} color="#A9B6D6" />
                                <Text style={{ color: '#FFFFFF', fontFamily: theme.font.semibold, fontSize: 15.5 }}>{tx('Facebook: {handle}', { handle: CONTACT.facebook })}</Text>
                            </Pressable>
                            <Pressable onPress={() => open(CONTACT.instagramUrl)} accessibilityRole="link" style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                                <Ionicons name="logo-instagram" size={15} color="#A9B6D6" />
                                <Text style={{ color: '#FFFFFF', fontFamily: theme.font.semibold, fontSize: 15.5 }}>{tx('Instagram: {handle}', { handle: CONTACT.instagram })}</Text>
                            </Pressable>
                            <Pressable onPress={() => open(CONTACT.tiktokUrl)} accessibilityRole="link" style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                                <Ionicons name="logo-tiktok" size={15} color="#A9B6D6" />
                                <Text style={{ color: '#FFFFFF', fontFamily: theme.font.semibold, fontSize: 15.5 }}>{tx('TikTok: {handle}', { handle: CONTACT.tiktok })}</Text>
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
                                        <Text style={{ color: '#FFFFFF', fontFamily: theme.font.semibold, fontSize: 15 }}>{l.label}</Text>
                                    </Pressable>
                                ))}
                            </View>
                            <Text style={{ color: '#A9B6D6', fontFamily: theme.font.medium, fontSize: 12 }}>{tx('© {fullYear} WaziPOS · Photos: Unsplash', { fullYear: new Date().getFullYear() })}</Text>
                        </View>
                    </View>
                </View>
            </ScrollView>
        </View>
    );
}
