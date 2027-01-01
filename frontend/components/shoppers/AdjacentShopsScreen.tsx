// components/shoppers/AdjacentShopsScreen.tsx
//
// Adjacent Stores — one responsive screen for phones, tablets and the web.
//
//   - Opens by asking for the shopper's location (prompting them to turn it on).
//   - Lists shops and pharmacies near them, nearest first, each with how far
//     it is and how it can deliver at that distance:
//         under 5 km   walking delivery or rider
//         5 - 20 km    rider
//         over 20 km   rider or long-haul courier
//   - Second line: browse by county / sub-county (location off, or further afield).
//   - Tapping a shop opens its shop front with the shopper's location, so
//     delivery is priced straight away and the order is paid by mobile money.

import ApiResponseModal from '@/components/common/ApiResponseModal';
import LocationFilterBar from '@/components/common/LocationFilterBar';
import { FilterChips, SegmentedControl, useListTokens } from '@/components/common/listScreen';
import { useAuth } from '@/context/AuthContext';
import { useCategories } from '@/hooks/useCategories';
import { deliveryHint, formatKm, useNearbyShops, type NearbyShop } from '@/hooks/useNearbyShops';
import { Ionicons } from '@expo/vector-icons';
import { getPlan, type ShoppingPlan } from '@/utils/shoppingPlans';
import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Image, Linking, RefreshControl, ScrollView, Text, useWindowDimensions, View } from 'react-native';
import { Pressable } from '@/components/common/StablePressable';

import { Button } from '@/components/common/Button';
import { SearchBar } from '@/components/common/SearchBar';
import LocalePickers from '@/components/common/LocalePicker';
import { t, tn, t as tx } from '@/utils/i18n';
import { CustomMapView } from './CustomMapView';
import { openLocationSettings } from '@/utils/deviceLocation';

type View_ = 'LIST' | 'MAP';

const SALON_TYPES = new Set(['Barbershop', 'Salon', 'Garage', 'CarWash']);
/** Card icon by business type (search lists every kind of business). */
function typeIcon(t: string): React.ComponentProps<typeof Ionicons>['name'] {
    if (t === 'Farm') return 'leaf';
    if (t === 'Barbershop' || t === 'Salon') return 'cut';
    if (t === 'Garage' || t === 'CarWash') return 'car';
    if (t === 'Restaurant') return 'restaurant';
    if (t === 'Bar') return 'wine';
    if (t === 'Hotel') return 'bed';
    if (t === 'Hospital' || t === 'Clinic') return 'medical';
    return 'storefront';
}
const TYPE_LABEL: Record<string, string> = {
    Farm: 'Farm', Barbershop: 'Barbershop', Salon: 'Salon', Garage: 'Garage', CarWash: 'Car wash',
    Restaurant: 'Restaurant', Bar: 'Bar', Hotel: 'Hotel', Hospital: 'Hospital', Clinic: 'Clinic',
};

/** Smaller label text on narrow phones so button labels fit their buttons. */
function useLabelSize() {
    const { width } = useWindowDimensions();
    return width < 360 ? 11.5 : width < 400 ? 12.5 : 13.5;
}

function Btn({
    label,
    icon,
    onPress,
    variant = 'primary',
    grow,
    disabled,
}: {
    label: string;
    icon?: React.ComponentProps<typeof Ionicons>['name'];
    onPress: () => void;
    variant?: 'primary' | 'secondary';
    grow?: boolean;
    disabled?: boolean;
}) {
    const { theme, border } = useListTokens();
    const size = useLabelSize();
    const primary = variant === 'primary';
    return (
        <Pressable
            onPress={onPress}
            disabled={disabled}
            accessibilityRole="button"
            accessibilityLabel={label}
            className="flex-row items-center justify-center rounded-xl px-3"
            style={{
                minHeight: 42,
                gap: 6,
                flexGrow: grow ? 1 : 0,
                flexShrink: 1,
                opacity: disabled ? 0.5 : 1,
                backgroundColor: primary ? theme.primary : 'transparent',
                borderWidth: primary ? 0 : 1,
                borderColor: border,
            }}
        >
            {icon ? <Ionicons name={icon} size={size + 3} color={primary ? '#fff' : theme.text} /> : null}
            <Text
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.8}
                style={{ flexShrink: 1, color: primary ? '#fff' : theme.text, fontFamily: theme.font.bold, fontSize: size }}
            >
                {label}
            </Text>
        </Pressable>
    );
}

function ShopCard({ shop, onOpen }: { shop: NearbyShop; onOpen: () => void }) {
    const { theme, border, chipBg } = useListTokens();
    const hint = deliveryHint(shop.distanceKm);
    const place = [shop.town, shop.subCountyTitle, shop.countyTitle].filter(Boolean).join(', ');
    const kind = shop.isPharmacy ? t('Pharmacy') : TYPE_LABEL[shop.entityType] ? t(TYPE_LABEL[shop.entityType]) : shop.primaryCategory;
    // One line about getting the goods: an icon and words, never a colour on its own.
    const note: { icon: React.ComponentProps<typeof Ionicons>['name']; text: string } | null = !shop.openToday
        ? { icon: 'moon-outline', text: `${t('Closed today')}${shop.closedNote ? ` · ${shop.closedNote}` : ''}` }
        : !shop.takesDelivery
            ? { icon: 'bag-handle-outline', text: t('Pickup only') }
            : hint
                ? { icon: shop.distanceKm !== null && shop.distanceKm < 5 ? 'walk-outline' : shop.distanceKm !== null && shop.distanceKm > 20 ? 'airplane-outline' : 'bicycle-outline', text: t(hint) }
                : null;
    return (
        <Pressable
            onPress={onOpen}
            accessibilityRole="button"
            accessibilityLabel={t('Open {name}', { name: shop.name })}
            style={{ flexGrow: 1, gap: 14, padding: 16, borderRadius: 22, backgroundColor: theme.panel, borderWidth: 1, borderColor: border, opacity: 1 }}
        >
            <View className="flex-row" style={{ gap: 14 }}>
                {shop.image ? (
                    <Image source={{ uri: shop.image }} style={{ width: 64, height: 64, borderRadius: 18, backgroundColor: chipBg }} accessibilityIgnoresInvertColors />
                ) : (
                    <View className="items-center justify-center" style={{ width: 64, height: 64, borderRadius: 18, backgroundColor: chipBg }}>
                        <Ionicons name={shop.isPharmacy ? 'medkit' : typeIcon(shop.entityType)} size={27} color={theme.isDarkMode ? theme.primaryLight : theme.primary} />
                    </View>
                )}
                <View style={{ flex: 1, minWidth: 0, gap: 3, justifyContent: 'center' }}>
                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 19, lineHeight: 23, letterSpacing: -0.3 }} numberOfLines={2}>
                        {shop.name}
                    </Text>
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.regular, fontSize: 14.5 }} numberOfLines={1}>
                        {[kind, place].filter(Boolean).join(' · ')}
                    </Text>
                </View>
                {shop.distanceKm !== null ? (
                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 17, lineHeight: 23 }} accessibilityLabel={`${formatKm(shop.distanceKm)} ${t('away')}`}>
                        {shop.distanceKm < 1 ? `${Math.round(shop.distanceKm * 1000)} m` : tx('{value} km', { value: shop.distanceKm < 10 ? shop.distanceKm.toFixed(1) : Math.round(shop.distanceKm) })}
                    </Text>
                ) : null}
            </View>
            {shop.matches && shop.matches.count > 0 ? (
                <View style={{ borderRadius: 16, backgroundColor: chipBg, paddingHorizontal: 14, paddingVertical: 4 }}>
                    {shop.matches.items.map((m, i) => (
                        <View key={m.id} className="flex-row items-center" style={{ gap: 10, paddingVertical: 10, borderTopWidth: i ? 1 : 0, borderColor: border }}>
                            <Text style={{ flex: 1, color: theme.text, fontFamily: theme.font.regular, fontSize: 15.5 }} numberOfLines={1}>
                                {m.title}
                            </Text>
                            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15.5 }}>
                                {tx('KES {price}{value}', { price: m.price.toLocaleString(), value: m.unit ? ` ${m.unit}` : '' })}
                            </Text>
                        </View>
                    ))}
                    {shop.matches.count > shop.matches.items.length ? (
                        <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 14, paddingBottom: 10 }}>
                            {t('+{n} more', { n: shop.matches.count - shop.matches.items.length })}
                        </Text>
                    ) : null}
                </View>
            ) : null}
            {note || shop.rating > 0 ? (
                <View className="flex-row items-center" style={{ gap: 8, marginTop: 'auto' }}>
                    {note ? (
                        <>
                            <Ionicons name={note.icon} size={18} color={theme.textDark} />
                            <Text numberOfLines={1} style={{ flex: 1, color: theme.textDark, fontFamily: theme.font.regular, fontSize: 14.5 }}>{note.text}</Text>
                        </>
                    ) : null}
                    {shop.rating > 0 ? (
                        <>
                            <Ionicons name="star" size={15} color={theme.text} />
                            <Text style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 14.5 }}>{shop.rating.toFixed(1)}</Text>
                        </>
                    ) : null}
                </View>
            ) : null}
        </Pressable>
    );
}

export default function AdjacentShopsScreen({ showDashboardButton = false }: { showDashboardButton?: boolean } = {}) {
    const { theme, border, chipBg } = useListTokens();
    const { isDarkMode, user } = useAuth() as any;
    const router = useRouter();
    // ?plan=<id>: choosing the shop for a shopping plan.
    const { plan: planParam } = useLocalSearchParams<{ plan?: string }>();
    const planId = Array.isArray(planParam) ? planParam[0] : planParam;
    const [plan, setPlan] = useState<ShoppingPlan | null>(null);
    useEffect(() => {
        if (!planId) {
            setPlan(null);
            return;
        }
        getPlan(String(user?.id ?? ''), planId).then(setPlan).catch(() => setPlan(null));
    }, [planId, user?.id]);
    const { width } = useWindowDimensions();
    const cols = width >= 1200 ? 3 : width >= 720 ? 2 : 1;
    const nearby = useNearbyShops();
    const { categories } = useCategories();
    const [query, setQuery] = useState('');
    const [category, setCategory] = useState('ALL');
    const [view, setView] = useState<View_>('LIST');
    const [errorOpen, setErrorOpen] = useState(true);
    const mapRef = useRef<any>(null);

    const located = nearby.locationState === 'granted' && !!nearby.coords;
    const asking = nearby.locationState === 'asking';

    const { setSearch } = nearby;
    useEffect(() => setSearch(query), [query, setSearch]);
    const shown = useMemo(() => {
        const q = query.trim().toLowerCase();
        // Server search already ran ("eggs" → shops and farms stocking eggs); one letter filters names here.
        if (nearby.search) return nearby.shops;
        return nearby.shops.filter((s) => !q || `${s.name} ${s.primaryCategory} ${s.categories.join(' ')} ${s.town}`.toLowerCase().includes(q));
    }, [nearby.shops, nearby.search, query]);

    const pickCategory = (key: string) => {
        setCategory(key);
        nearby.setCategoryIds(key === 'ALL' ? [] : [key]);
    };

    const open = (shop: NearbyShop) => {
        const place = [shop.town, shop.subCountyTitle, shop.countyTitle].filter(Boolean).join(', ');
        // Search results of every kind open where that business sells: bookings, menus, rooms.
        if (SALON_TYPES.has(shop.entityType)) {
            router.push({ pathname: '/salons', params: { salon: shop.id } } as any);
            return;
        }
        if (shop.entityType === 'Restaurant' || shop.entityType === 'Bar' || shop.entityType === 'Hotel') {
            router.push({ pathname: shop.entityType === 'Hotel' ? '/hotels' : '/restaurants', params: { place: shop.id, placeTitle: shop.name } } as any);
            return;
        }
        if (shop.entityType === 'Hospital' || shop.entityType === 'Clinic') {
            if (shop.phone) void Linking.openURL(`tel:${shop.phone}`);
            return;
        }
        router.push({
            pathname: '/shopFront/[id]',
            params: {
                id: shop.id,
                name: shop.name,
                type: shop.entityType,
                location: [shop.distanceKm !== null ? formatKm(shop.distanceKm) : null, place].filter(Boolean).join(' · '),
                lat: String(shop.latitude || ''),
                lng: String(shop.longitude || ''),
                ...(planId ? { plan: planId } : {}),
                ...(shop.distanceKm !== null ? { distance: String(shop.distanceKm) } : {}),
                ...(nearby.coords ? { userLat: String(nearby.coords.latitude), userLng: String(nearby.coords.longitude) } : {}),
            },
        } as any);
    };

    /* ---------------- location prompt ---------------- */
    const locationCard = !located ? (
        <View className="rounded-2xl p-4" style={{ gap: 12, backgroundColor: asking ? theme.panel : theme.surfaceAlt, borderWidth: 1, borderColor: asking ? border : border }}>
            <View className="flex-row items-start" style={{ gap: 12 }}>
                <View className="items-center justify-center" style={{ width: 42, height: 42, borderRadius: 14, backgroundColor: asking ? `${theme.primary}14` : theme.panel }}>
                    {asking ? <ActivityIndicator color={theme.primary} /> : <Ionicons name="location-outline" size={22} color={theme.primary} />}
                </View>
                <View style={{ flex: 1, gap: 3 }}>
                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15 }}>
                        {t(asking ? 'Finding where you are…' : nearby.locationFailure?.usePhone ? 'Use your phone to see shops near you' : nearby.locationState === 'denied' ? 'Allow location to see shops near you' : 'Turn on location to see shops near you')}
                    </Text>
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5 }}>
                        {t(asking ? 'Allow location when asked. We use it to show the nearest shops and price delivery.' : nearby.locationMessage)}
                    </Text>
                </View>
            </View>
            {!asking ? (
                <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                    {nearby.locationFailure?.canOpenSettings ? <Btn label={t('Open settings')} icon="settings-outline" onPress={openLocationSettings} grow /> : null}
                    <Btn label={t(nearby.locationFailure?.usePhone || nearby.locationFailure?.canOpenSettings ? 'Try again' : 'Turn on location')} icon="navigate" variant={nearby.locationFailure?.canOpenSettings ? 'secondary' : undefined} onPress={() => void nearby.requestLocation()} grow />
                    {nearby.mode !== 'COUNTY' ? <Btn label={t('Browse by county')} icon="map-outline" variant="secondary" onPress={() => nearby.setMode('COUNTY')} grow /> : null}
                </View>
            ) : null}
        </View>
    ) : null;

    const wide = width >= 900;
    const page = { maxWidth: 1200, width: '100%', alignSelf: 'center' } as const;

    /** The block of colour at the top: where you are, what you are looking for. */
    const top = (
        <View style={{ backgroundColor: theme.hero, borderBottomLeftRadius: 28, borderBottomRightRadius: 28, paddingHorizontal: 16, paddingTop: wide ? 32 : 20, paddingBottom: wide ? 32 : 22 }}>
            <View style={[page, { gap: wide ? 22 : 16 }]}>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                    <View style={{ flexShrink: 1 }}>
                        <Text style={{ color: '#fff', fontFamily: theme.font.black, fontSize: wide ? 46 : width < 380 ? 29 : 34, letterSpacing: -1 }}>
                            {t(nearby.mode === 'NEARBY' ? 'Shops near you' : 'Shops by area')}
                        </Text>
                        <Text style={{ color: '#fff', opacity: 0.88, fontFamily: theme.font.regular, fontSize: wide ? 18 : 16 }}>
                            {t(located ? 'Shops and pharmacies, nearest first' : 'Shops and pharmacies')}
                        </Text>
                    </View>
                    <View className="flex-row flex-wrap items-center" style={{ gap: 10, width: wide ? undefined : '100%' }}>
                        {/* Language and country (utils/i18n), on the home page as asked. */}
                        <LocalePickers compact />
                        {showDashboardButton ? (
                            // The shopper's orders, prescriptions and spend (app/(accounts)/myDashboard).
                            <Button variant="secondary" size="sm" icon="stats-chart-outline" collapse fullWidth={false} accessibilityLabel={tx('My dashboard')} onPress={() => router.push('/myDashboard' as any)}>
                                {tx('My dashboard')}
                            </Button>
                        ) : null}
                    </View>
                </View>
                <SearchBar value={query} onChangeText={setQuery} placeholder={tx('Eggs, haircut, pilau…')} size="auto" grow={false} style={{ height: 56, borderRadius: 18, backgroundColor: theme.panel, borderColor: 'transparent' }} />
            </View>
        </View>
    );

    const header = (
        <View style={{ gap: 14 }}>
            {locationCard}
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <View style={wide ? { width: 320 } : { flex: 1 }}>
                    <SegmentedControl<'NEARBY' | 'COUNTY'>
                        variant="mobile"
                        value={nearby.mode}
                        onChange={(m) => {
                            if (m === 'NEARBY' && !located) void nearby.requestLocation();
                            else nearby.setMode(m);
                        }}
                        options={[
                            { key: 'NEARBY', label: tx('Near me') },
                            { key: 'COUNTY', label: tx('By county') },
                        ]}
                    />
                </View>
                {wide ? <View style={{ flex: 1 }} /> : null}
                <View style={{ width: 136 }}>
                    <SegmentedControl<View_>
                        variant="mobile"
                        value={view}
                        onChange={setView}
                        options={[
                            { key: 'LIST', label: tx('List') },
                            { key: 'MAP', label: tx('Map') },
                        ]}
                    />
                </View>
            </View>
            {nearby.mode === 'COUNTY' ? (
                <View style={{ zIndex: 50 }}>
                    <LocationFilterBar
                        county={nearby.county}
                        subCounty={nearby.subCounty}
                        onChangeCounty={nearby.setCounty}
                        onChangeSubCounty={nearby.setSubCounty}
                        theme={theme}
                        isDarkMode={isDarkMode}
                        countyLabel={t('County')}
                        subCountyLabel={t('Sub-county')}
                        gap={8}
                        horizontal={width >= 520}
                    />
                </View>
            ) : null}
            <FilterChips<string>
                value={category}
                onChange={pickCategory}
                options={[{ key: 'ALL', label: tx('All') }, ...categories.map((c: any) => ({ key: String(c.id), label: c.title }))]}
            />
        </View>
    );

    const empty = nearby.loading ? (
        <ActivityIndicator color={theme.primary} style={{ marginTop: 32 }} />
    ) : nearby.mode === 'COUNTY' && !nearby.county ? (
        <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, textAlign: 'center', marginTop: 24 }}>{t('Pick a county to see its shops and pharmacies.')}</Text>
    ) : (nearby.mode === 'NEARBY' && located) || nearby.mode === 'COUNTY' ? (
        <View className="items-center" style={{ gap: 10, marginTop: 24 }}>
            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, textAlign: 'center' }}>
                {query || category !== 'ALL' ? (nearby.search ? t('Nothing near you matches “{q}” yet.', { q: nearby.search }) : t('No shops match.')) : t(nearby.mode === 'NEARBY' ? 'No shops within 30 km of you yet.' : 'No shops in this area yet.')}
            </Text>
            {nearby.mode === 'NEARBY' ? <Btn label={t('Browse by county')} icon="map-outline" variant="secondary" onPress={() => nearby.setMode('COUNTY')} /> : null}
        </View>
    ) : null;

    const center = nearby.coords ?? (shown[0] ? { latitude: shown[0].latitude, longitude: shown[0].longitude } : { latitude: -1.2864, longitude: 36.8172 });

    return (
        <View style={{ flex: 1, backgroundColor: theme.background }}>
            {planId ? (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingVertical: 10, backgroundColor: theme.surfaceAlt, borderBottomWidth: 1, borderBottomColor: border }}>
                    <Ionicons name="calendar" size={18} color={theme.primary} />
                    <Text style={{ flex: 1, color: theme.text, fontFamily: theme.font.bold, fontSize: 14.5 }} numberOfLines={2}>
                        {t('Choose a shop for “{plan}”. You’ll price it with that shop’s real products.', { plan: plan?.title ?? t('your plan') })}
                    </Text>
                </View>
            ) : null}
            {view === 'MAP' ? (
                <View style={{ flex: 1 }}>
                    {top}
                    <View style={[page, { padding: 16, paddingBottom: 10, zIndex: 10 }]}>{header}</View>
                    <View style={{ flex: 1, minHeight: 300, marginHorizontal: 12, marginBottom: 12, borderRadius: 18, overflow: 'hidden', borderWidth: 1, borderColor: border, backgroundColor: chipBg }}>
                        <CustomMapView
                            ref={mapRef}
                            userLocation={center}
                            filteredShops={shown.map((s) => ({ ...s, category: s.primaryCategory, address: s.town, reviewCount: 0, distanceKm: s.distanceKm ?? 0 }))}
                            theme={theme}
                            isCurrentlyDarkMode={isDarkMode}
                        />
                    </View>
                </View>
            ) : (
                <ScrollView
                    contentContainerStyle={{ paddingBottom: 40 }}
                    keyboardShouldPersistTaps="handled"
                    refreshControl={<RefreshControl refreshing={nearby.loading && shown.length > 0} onRefresh={nearby.refresh} tintColor={theme.primary} />}
                >
                    {top}
                    <View style={[page, { padding: 16, gap: 14 }]}>
                        {header}
                        {shown.length ? (
                            <>
                                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 15 }}>
                                    {tn(shown.length, '{n} shop', '{n} shops')}
                                    {nearby.loading ? ` · ${t('updating…')}` : ''}
                                </Text>
                                <View className="flex-row flex-wrap" style={{ margin: -6 }}>
                                    {shown.map((s) => (
                                        <View key={s.id} style={{ width: `${100 / cols}%` as any, padding: 6 }}>
                                            <ShopCard shop={s} onOpen={() => open(s)} />
                                        </View>
                                    ))}
                                </View>
                            </>
                        ) : (
                            empty
                        )}
                    </View>
                </ScrollView>
            )}
            <ApiResponseModal
                isOpen={!!nearby.error && errorOpen}
                variant="error"
                title={t('Couldn’t load shops')}
                envelope={null}
                fallbackMessage={nearby.error}
                onClose={() => setErrorOpen(false)}
                closeLabel={t('Dismiss')}
                onRetry={() => {
                    setErrorOpen(true);
                    nearby.refresh();
                }}
            />
        </View>
    );
}
