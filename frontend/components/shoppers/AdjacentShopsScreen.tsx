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
import { FilterChips, SearchField, SegmentedControl, useListTokens } from '@/components/common/listScreen';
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
            style={({ pressed }) => ({
                minHeight: 42,
                gap: 6,
                flexGrow: grow ? 1 : 0,
                flexShrink: 1,
                opacity: disabled ? 0.5 : pressed ? 0.85 : 1,
                backgroundColor: primary ? theme.primary : 'transparent',
                borderWidth: primary ? 0 : 1,
                borderColor: border,
            })}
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

const KIND_ICON: Record<string, React.ComponentProps<typeof Ionicons>['name']> = {
    product: 'pricetag-outline', service: 'cut-outline', dish: 'fast-food-outline', room: 'bed-outline', test: 'flask-outline',
};

function ShopCard({ shop, onOpen }: { shop: NearbyShop; onOpen: () => void }) {
    const { theme, border, chipBg } = useListTokens();
    const hint = deliveryHint(shop.distanceKm);
    const place = [shop.town, shop.subCountyTitle, shop.countyTitle].filter(Boolean).join(', ');
    return (
        <Pressable
            onPress={onOpen}
            accessibilityRole="button"
            accessibilityLabel={t('Open {name}', { name: shop.name })}
            className="rounded-2xl p-3"
            style={({ pressed }) => ({ gap: 10, backgroundColor: theme.panel, borderWidth: 1, borderColor: border, opacity: pressed ? 0.9 : 1 })}
        >
            <View className="flex-row" style={{ gap: 12 }}>
                {shop.image ? (
                    <Image source={{ uri: shop.image }} style={{ width: 56, height: 56, borderRadius: 14, backgroundColor: chipBg }} accessibilityIgnoresInvertColors />
                ) : (
                    <View className="items-center justify-center" style={{ width: 56, height: 56, borderRadius: 14, backgroundColor: shop.isPharmacy ? '#10b9811a' : `${theme.primary}14` }}>
                        <Ionicons name={shop.isPharmacy ? 'medkit' : typeIcon(shop.entityType)} size={24} color={shop.isPharmacy || shop.isFarm ? '#10b981' : theme.primary} />
                    </View>
                )}
                <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15.5 }} numberOfLines={2}>
                        {shop.name}
                    </Text>
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12.5 }} numberOfLines={1}>
                        {[shop.isPharmacy ? t('Pharmacy') : TYPE_LABEL[shop.entityType] ? t(TYPE_LABEL[shop.entityType]) : shop.primaryCategory, place].filter(Boolean).join(' · ')}
                    </Text>
                    {shop.rating > 0 ? (
                        <View className="flex-row items-center" style={{ gap: 3 }}>
                            <Ionicons name="star" size={12} color="#f59e0b" />
                            <Text style={{ color: theme.textDark, fontFamily: theme.font.bold, fontSize: 12 }}>{shop.rating.toFixed(1)}</Text>
                        </View>
                    ) : null}
                </View>
                {shop.distanceKm !== null ? (
                    <View className="items-end" style={{ gap: 2 }}>
                        <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 16 }}>
                            {shop.distanceKm < 1 ? `${Math.round(shop.distanceKm * 1000)} m` : tx('{value} km', { value: shop.distanceKm < 10 ? shop.distanceKm.toFixed(1) : Math.round(shop.distanceKm) })}
                        </Text>
                        <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 11 }}>{t('away')}</Text>
                    </View>
                ) : null}
            </View>
            {shop.matches && shop.matches.count > 0 ? (
                <View style={{ gap: 4 }}>
                    {shop.matches.items.map((m) => (
                        <View key={m.id} className="flex-row items-center" style={{ gap: 8 }}>
                            <Ionicons name={KIND_ICON[m.kind] ?? 'pricetag-outline'} size={13} color={theme.primary} />
                            <Text style={{ flex: 1, color: theme.text, fontFamily: theme.font.medium, fontSize: 13 }} numberOfLines={1}>
                                {m.title}
                            </Text>
                            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 13 }}>
                                {tx('KES {price}{value}', { price: m.price.toLocaleString(), value: m.unit ? ` ${m.unit}` : '' })}
                            </Text>
                        </View>
                    ))}
                    {shop.matches.count > shop.matches.items.length ? (
                        <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12 }}>
                            {t('+{n} more', { n: shop.matches.count - shop.matches.items.length })}
                        </Text>
                    ) : null}
                </View>
            ) : null}
            {!shop.openToday ? (
                <View className="flex-row items-center self-start rounded-full px-2.5 py-1" style={{ gap: 5, backgroundColor: '#f59e0b1f' }}>
                    <Ionicons name="moon-outline" size={13} color="#b45309" />
                    <Text style={{ color: '#b45309', fontFamily: theme.font.bold, fontSize: 11.5 }}>{t('Closed today')}{shop.closedNote ? ` · ${shop.closedNote}` : ''}</Text>
                </View>
            ) : !shop.takesDelivery ? (
                <View className="flex-row items-center self-start rounded-full px-2.5 py-1" style={{ gap: 5, backgroundColor: chipBg }}>
                    <Ionicons name="bag-handle-outline" size={13} color={theme.textDark} />
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 11.5 }}>{t('Pickup only')}</Text>
                </View>
            ) : hint ? (
                <View className="flex-row items-center self-start rounded-full px-2.5 py-1" style={{ gap: 5, backgroundColor: chipBg }}>
                    <Ionicons name={shop.distanceKm !== null && shop.distanceKm < 5 ? 'walk-outline' : shop.distanceKm !== null && shop.distanceKm > 20 ? 'airplane-outline' : 'bicycle-outline'} size={13} color={theme.textDark} />
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 11.5 }}>{t(hint)}</Text>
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
        <View className="rounded-2xl p-4" style={{ gap: 12, backgroundColor: asking ? theme.panel : 'rgba(245,158,11,0.08)', borderWidth: 1, borderColor: asking ? border : 'rgba(245,158,11,0.4)' }}>
            <View className="flex-row items-start" style={{ gap: 12 }}>
                <View className="items-center justify-center" style={{ width: 42, height: 42, borderRadius: 14, backgroundColor: asking ? `${theme.primary}14` : 'rgba(245,158,11,0.15)' }}>
                    {asking ? <ActivityIndicator color={theme.primary} /> : <Ionicons name="location-outline" size={22} color="#d97706" />}
                </View>
                <View style={{ flex: 1, gap: 3 }}>
                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15 }}>
                        {t(asking ? 'Finding where you are…' : nearby.locationFailure?.usePhone ? 'Use your phone to see shops near you' : nearby.locationState === 'denied' ? 'Allow location to see shops near you' : 'Turn on location to see shops near you')}
                    </Text>
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12.5 }}>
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

    const header = (
        <View style={{ gap: 12 }}>
            <View className="flex-row items-center justify-between" style={{ gap: 8 }}>
                <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: width < 380 ? 20 : 24 }} numberOfLines={1}>
                        {t(nearby.mode === 'NEARBY' ? 'Shops near you' : 'Shops by area')}
                    </Text>
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12.5 }} numberOfLines={1}>
                        {t(located ? 'Shops and pharmacies, nearest first' : 'Shops and pharmacies')}
                    </Text>
                </View>
                {located ? (
                    <View className="flex-row items-center rounded-full px-2.5 py-1" style={{ gap: 4, backgroundColor: 'rgba(16,185,129,0.12)' }}>
                        <Ionicons name="navigate" size={12} color="#10b981" />
                        <Text style={{ color: '#047857', fontFamily: theme.font.bold, fontSize: 11 }}>{t('Location on')}</Text>
                    </View>
                ) : null}
                {showDashboardButton ? (
                    // The shopper's orders, prescriptions and spend (app/(accounts)/myDashboard).
                    <Button variant="soft" size="sm" icon="stats-chart-outline" collapse fullWidth={false} accessibilityLabel={tx('My dashboard')} onPress={() => router.push('/myDashboard' as any)}>
                        {tx('My dashboard')}
                    </Button>
                ) : null}
            </View>
            {/* Language and country (utils/i18n), on the home page as asked. */}
            <LocalePickers compact />
            {locationCard}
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
            <View className="flex-row items-center" style={{ gap: 8 }}>
                <View style={{ flex: 1 }}>
                    <SearchField value={query} onChangeText={setQuery} placeholder={tx('Search anything: eggs, shave, pilau, a room…')} variant="mobile" />
                </View>
                <SegmentedControl<View_>
                    value={view}
                    onChange={setView}
                    options={[
                        { key: 'LIST', label: tx('List') },
                        { key: 'MAP', label: tx('Map') },
                    ]}
                />
            </View>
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
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingVertical: 10, backgroundColor: '#8b5cf614', borderBottomWidth: 1, borderBottomColor: '#8b5cf633' }}>
                    <Ionicons name="calendar" size={18} color="#8b5cf6" />
                    <Text style={{ flex: 1, color: theme.text, fontFamily: theme.font.bold, fontSize: 13.5 }} numberOfLines={2}>
                        {t('Choose a shop for “{plan}”. You’ll price it with that shop’s real products.', { plan: plan?.title ?? t('your plan') })}
                    </Text>
                </View>
            ) : null}
            {view === 'MAP' ? (
                <View style={{ flex: 1 }}>
                    <View style={{ padding: 12, paddingBottom: 8, maxWidth: 1200, width: '100%', alignSelf: 'center', zIndex: 10 }}>{header}</View>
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
                    contentContainerStyle={{ padding: 12, paddingBottom: 32, gap: 12, maxWidth: 1200, width: '100%', alignSelf: 'center' }}
                    keyboardShouldPersistTaps="handled"
                    refreshControl={<RefreshControl refreshing={nearby.loading && shown.length > 0} onRefresh={nearby.refresh} tintColor={theme.primary} />}
                >
                    {header}
                    {shown.length ? (
                        <>
                            <Text style={{ color: theme.textDark, fontFamily: theme.font.bold, fontSize: 11, letterSpacing: 0.6, textTransform: 'uppercase' }}>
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
