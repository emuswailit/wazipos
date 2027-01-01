// components/accounts/BusinessesMap.web.tsx — My businesses on a map of Kenya (web,
// Google Maps). Same loader settings as components/shoppers/CustomMapView.web so the
// script is loaded once.

import { C } from '@/utils/looks';
import { GoogleMap, MarkerF, useJsApiLoader } from '@react-google-maps/api';
import React, { useCallback } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';

import { KENYA, located, pinColor, type BusinessesMapProps } from './businessesMapShared';
import { GOOGLE_MAPS_API_KEY } from '@/utils/mapsKeys';
import { t } from '@/utils/i18n';

const STATIC_MAP_LIBRARIES: any[] = [];

const DARK_STYLE = [
    { elementType: 'geometry', stylers: [{ get color() { return C.ink; } }] },
    { elementType: 'labels.text.fill', stylers: [{ get color() { return C.subtle; } }] },
    { elementType: 'labels.text.stroke', stylers: [{ get color() { return C.ink; } }] },
    { featureType: 'water', elementType: 'geometry', stylers: [{ get color() { return C.ink; } }] },
];

export default function BusinessesMap({ entities, selectedId, onSelect, height, isDarkMode }: BusinessesMapProps) {
    const { isLoaded, loadError } = useJsApiLoader({
        id: 'google-map-script',
        googleMapsApiKey: GOOGLE_MAPS_API_KEY,
        libraries: STATIC_MAP_LIBRARIES,
        preventGoogleFontsLoading: true,
    });

    const onLoad = useCallback((map: google.maps.Map) => {
        map.fitBounds(KENYA.bounds, 8);
    }, []);

    if (loadError) {
        return (
            <View style={{ height, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: C.mist }}>
                <Text style={{ color: C.quiet }}>{t('The map could not load. Check your connection.')}</Text>
            </View>
        );
    }
    if (!isLoaded) {
        return (
            <View style={{ height, borderRadius: 18, alignItems: 'center', justifyContent: 'center' }}>
                <ActivityIndicator />
            </View>
        );
    }

    return (
        <View style={{ height, borderRadius: 18, overflow: 'hidden' }}>
            <GoogleMap
                mapContainerStyle={{ width: '100%', height: '100%' }}
                center={{ lat: KENYA.center.latitude, lng: KENYA.center.longitude }}
                zoom={6}
                onLoad={onLoad}
                options={{
                    disableDefaultUI: true,
                    zoomControl: true,
                    fullscreenControl: true,
                    clickableIcons: false,
                    restriction: { latLngBounds: { north: 6.5, south: -6.5, west: 32, east: 44 }, strictBounds: false },
                    styles: isDarkMode ? DARK_STYLE : undefined,
                }}
            >
                {located(entities).map((e) => (
                    <MarkerF
                        key={e.id}
                        position={{ lat: e.latitude, lng: e.longitude }}
                        title={`${e.title}${e.town ? ` · ${e.town}` : ''}`}
                        onClick={() => onSelect(e)}
                        zIndex={e.id === selectedId ? 1000 : undefined}
                        icon={{
                            path: google.maps.SymbolPath.CIRCLE,
                            scale: e.id === selectedId ? 11 : 8,
                            fillColor: pinColor(e),
                            fillOpacity: 1,
                            strokeColor: '#ffffff',
                            strokeWeight: 2,
                        }}
                    />
                ))}
            </GoogleMap>
        </View>
    );
}
