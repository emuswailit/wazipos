// components/haulage/parts.tsx: small pieces shared by the owner's screens and WaziPOS's checks.

// REPLACED 2026-12-31 (independent matatus and trip tokens): earlier code, kept for reference
// import { LOADS, type CheckStatus, type GoodsType, type HaulVehicle } from '@/api/haulageApi';
import { C } from '@/utils/looks';
import { type CheckStatus, type HaulVehicle, type VehicleKind } from '@/api/haulageApi';
import { useListTokens } from '@/components/common/listScreen';
import { webPointer } from '@/components/common/listScreen/tokens';
import { Pressable } from '@/components/common/StablePressable';
import type { Tone } from '@/components/ui/mobileKit';
import { t as tx, tr } from '@/utils/i18n';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import React from 'react';
import { Image, Text, View } from 'react-native';

// REPLACED 2026-12-31 (independent matatus and trip tokens): earlier code, kept for reference
// export const TYPE_ICON: Record<GoodsType, keyof typeof MaterialCommunityIcons.glyphMap> = {
export const TYPE_ICON: Record<VehicleKind, keyof typeof MaterialCommunityIcons.glyphMap> = {
    Pickup: 'car-pickup',
    Van: 'van-utility',
    Lorry: 'truck',
    Tipper: 'dump-truck',
    Trailer: 'truck-trailer',
// REPLACED 2026-12-31 (independent matatus and trip tokens): earlier code, kept for reference
// };
// const TYPE_USE: Record<GoodsType, string> = {
    Matatu: 'van-passenger',
    Shuttle: 'bus-side',
    Bus: 'bus',
};
const TYPE_USE: Record<VehicleKind, string> = {
    Pickup: 'Small loads, small moves',
    Van: 'Goods kept dry and closed',
    Lorry: 'House moves, big loads',
    Tipper: 'Sand, stones, ballast',
    Trailer: 'Very heavy or long loads',
    Matatu: '14 seats or a minibus, in town',
    Shuttle: 'Between towns',
    Bus: 'Big, in town or long distance',
};
export const CHECK: Record<CheckStatus, { label: string; tone: Tone }> = {
    DRAFT: { label: 'Not sent yet', tone: 'neutral' },
    PENDING: { label: 'Being checked', tone: 'info' },
    APPROVED: { label: 'Approved', tone: 'success' },
    REJECTED: { label: 'Change needed', tone: 'warning' },
};

/** Its name. "Pickup" alone is a kind of delivery elsewhere in the app, with another Swahili word. */
export const typeName = (type?: string | null) => (type === 'Pickup' ? tx('Pickup truck') : tr(type ?? ''));
export const makeModel = (v: { vehicle_make?: string | null; vehicle_model?: string | null }) => [v.vehicle_make, v.vehicle_model].filter(Boolean).join(' ');
export const tonnes = (n?: string | number | null) => (n === null || n === undefined || n === '' ? '' : tx('{n} tonnes', { n: Number(n) }));

// REPLACED 2026-12-31 (independent matatus and trip tokens): earlier code, kept for reference
// /** The kinds of goods vehicle, as big tiles: two across on a phone. */
// export function TypeTiles({ value, onChange }: { value: GoodsType | null; onChange: (t: GoodsType) => void }) {
/** What it carries: tonnes of goods, or seats. */
export const carries = (v: Pick<HaulVehicle, 'passenger' | 'seats' | 'tonnage'>) => (v.passenger ? tx('{n} seats', { n: v.seats ?? 0 }) : tonnes(v.tonnage));

/** The kinds of vehicle, as big tiles: two across on a phone. */
export function TypeTiles<K extends VehicleKind>({ kinds, value, onChange }: { kinds: readonly K[]; value: K | null; onChange: (t: K) => void }) {
    const { theme, border } = useListTokens();
    return (
        <View accessibilityRole="radiogroup" style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
            {
            // REPLACED 2026-12-31 (independent matatus and trip tokens): earlier code, kept for reference
            // {(Object.keys(LOADS) as GoodsType[]).map((k) => {
            }
            {kinds.map((k) => {
                const on = k === value;
                return (
                    <Pressable
                        key={k}
                        onPress={() => onChange(k)}
                        accessibilityRole="radio"
                        accessibilityState={{ selected: on }}
                        style={{ flexGrow: 1, flexBasis: 136, minHeight: 104, padding: 12, gap: 4, borderRadius: 18, borderWidth: 1.5, borderColor: on ? theme.primary : border, backgroundColor: on ? `${theme.primary}12` : 'transparent', ...webPointer }}
                    >
                        <MaterialCommunityIcons name={TYPE_ICON[k]} size={34} color={on ? theme.primary : theme.textDark} />
                        <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14.5 }}>{typeName(k)}</Text>
                        <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>{tr(TYPE_USE[k])}</Text>
                    </Pressable>
                );
            })}
        </View>
    );
}

/** Tap to fill in a common answer. */
export function Quick({ options, value, onPick, suffix = '' }: { options: string[]; value: string; onPick: (v: string) => void; suffix?: string }) {
    const { theme, border } = useListTokens();
    return (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {options.map((o) => {
                const on = value.trim().toLowerCase() === o.toLowerCase();
                return (
                    <Pressable
                        key={o}
                        onPress={() => onPick(o)}
                        accessibilityRole="button"
                        style={{ minHeight: 36, paddingHorizontal: 14, justifyContent: 'center', borderRadius: 18, borderWidth: 1, borderColor: on ? theme.primary : border, backgroundColor: on ? `${theme.primary}14` : 'transparent', ...webPointer }}
                    >
                        <Text style={{ color: on ? theme.primary : theme.text, fontFamily: theme.font.semibold, fontSize: 14 }}>{`${o}${suffix}`}</Text>
                    </Pressable>
                );
            })}
        </View>
    );
}

export function VehiclePicture({ v, size = 76 }: { v: Pick<HaulVehicle, 'photo' | 'vehicle_type'>; size?: number }) {
    const { theme } = useListTokens();
    return (
        <View style={{ width: size * 1.25, height: size, borderRadius: 14, overflow: 'hidden', alignItems: 'center', justifyContent: 'center', backgroundColor: `${theme.primary}12` }}>
            {v.photo ? (
                <Image source={{ uri: v.photo }} style={{ width: '100%', height: '100%' }} resizeMode="cover" />
            ) : (
                <MaterialCommunityIcons name={TYPE_ICON[v.vehicle_type] ?? 'truck'} size={size * 0.5} color={theme.primary} />
            )}
        </View>
    );
}

/** A number plate the way it looks on the road. */
export function Plate({ text }: { text: string }) {
    const { theme } = useListTokens();
    const shown = text.replace(/^([A-Z]{3})(\d)/, '$1 $2');
    return (
        <View style={{ alignSelf: 'flex-start', paddingHorizontal: 9, paddingVertical: 2, borderRadius: 6, borderWidth: 1.5, borderColor: C.ink, backgroundColor: '#fff' }}>
            <Text style={{ color: C.ink, fontFamily: theme.font.bold, fontSize: 14.5, letterSpacing: 0.6 }}>{shown}</Text>
        </View>
    );
}

export function Lead({ title, text }: { title: string; text?: string }) {
    const { theme } = useListTokens();
    return (
        <View style={{ gap: 3 }}>
            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 18, letterSpacing: -0.2 }}>{title}</Text>
            {text ? <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 14, lineHeight: 19 }}>{text}</Text> : null}
        </View>
    );
}
