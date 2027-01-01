// components/rides/RideMap.web.tsx: the map of a ride in the browser (Google Maps JS). Phones: RideMap.tsx.

import { C } from '@/utils/looks';
import { useListTokens } from '@/components/common/listScreen';
import { t } from '@/utils/i18n';
import { GOOGLE_MAPS_API_KEY } from '@/utils/mapsKeys';
import { CircleF, GoogleMap, MarkerF, PolylineF, useJsApiLoader } from '@react-google-maps/api';
import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';

import { NAIROBI, PIN_COLOR, type RideMapProps } from './rideMapShared';

const LIBRARIES: any[] = [];
const LETTER = { pickup: 'A', destination: 'B', boda: '', busy: '', person: '', waiting: '', alert: '!' } as const;
const at = (p: { latitude: number; longitude: number }) => ({ lat: p.latitude, lng: p.longitude });

export default function RideMap({ pins = [], paths = [], center, onPick, fitKey, circles = [] }: RideMapProps) {
    const { theme } = useListTokens();
    const { isLoaded, loadError } = useJsApiLoader({ id: 'google-map-script', googleMapsApiKey: GOOGLE_MAPS_API_KEY, libraries: LIBRARIES, preventGoogleFontsLoading: true });
    const [map, setMap] = useState<google.maps.Map | null>(null);
    // The map keeps the place it opened on; fitKey moves it, so it never jumps under the person's hand.
    const opened = useRef(at(pins[0] ?? center ?? NAIROBI));

    useEffect(() => {
        const all = [...pins, ...paths.flatMap((p) => p.points)];
        if (!map || !all.length) return;
        if (all.length === 1) {
            map.panTo(at(all[0]));
            map.setZoom(15);
            return;
        }
        const b = new google.maps.LatLngBounds();
        all.forEach((p) => b.extend(at(p)));
        map.fitBounds(b, 50);
    }, [map, fitKey]); // eslint-disable-line react-hooks/exhaustive-deps

    if (loadError || !GOOGLE_MAPS_API_KEY)
        return (
            <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 20, backgroundColor: `${theme.primary}0d` }}>
                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 14, textAlign: 'center' }}>{t("The map can't be shown right now. Everything else on this page still works.")}</Text>
            </View>
        );
    if (!isLoaded)
        return (
            <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
                <ActivityIndicator color={theme.primary} />
            </View>
        );
    return (
        <GoogleMap
            mapContainerStyle={{ width: '100%', height: '100%' }}
            center={opened.current}
            zoom={14}
            onLoad={setMap}
            onUnmount={() => setMap(null)}
            options={{ clickableIcons: false, streetViewControl: false, mapTypeControl: false, fullscreenControl: false }}
            onClick={onPick ? (e) => e.latLng && onPick({ latitude: e.latLng.lat(), longitude: e.latLng.lng() }) : undefined}
        >
            {circles.map((c) => (
                <CircleF key={c.id} center={at(c)} radius={c.km * 1000} options={{ strokeColor: C.strong, strokeWeight: 1, fillColor: C.primary, fillOpacity: 0.08, clickable: false }} />
            ))}
            {paths.map((p, i) => (p.points.length > 1 ? <PolylineF key={i} path={p.points.map(at)} options={{ strokeColor: p.color ?? C.strong, strokeWeight: 4, strokeOpacity: p.dashed ? 0.45 : 0.9 }} /> : null))}
            {pins.map((p) => (
                <MarkerF
                    key={`${p.id}:${p.kind}`}
                    position={at(p)}
                    title={p.title}
                    onClick={p.onPress}
                    label={LETTER[p.kind] ? { text: LETTER[p.kind], color: '#fff', fontWeight: '700', fontSize: '12px' } : undefined}
                    icon={{ path: google.maps.SymbolPath.CIRCLE, scale: 11, fillColor: PIN_COLOR[p.kind], fillOpacity: 1, strokeColor: '#fff', strokeWeight: 2 }}
                />
            ))}
        </GoogleMap>
    );
}
