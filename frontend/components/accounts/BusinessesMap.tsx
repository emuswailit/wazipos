// components/accounts/BusinessesMap.tsx — My businesses on a map of Kenya (Android / iOS).
// Web: BusinessesMap.web.tsx. Tapping a pin selects that business (the screen shows it
// below the map with its Switch button).

import React from 'react';
import { Platform, View } from 'react-native';
import MapView, { Marker, PROVIDER_GOOGLE } from 'react-native-maps';

import { KENYA, located, pinColor, type BusinessesMapProps } from './businessesMapShared';

export default function BusinessesMap({ entities, selectedId, onSelect, height, isDarkMode }: BusinessesMapProps) {
    return (
        <View style={{ height, borderRadius: 18, overflow: 'hidden' }}>
            <MapView
                provider={Platform.OS === 'android' ? PROVIDER_GOOGLE : undefined}
                style={{ flex: 1 }}
                initialRegion={{ ...KENYA.center, latitudeDelta: KENYA.latitudeDelta, longitudeDelta: KENYA.longitudeDelta }}
                userInterfaceStyle={isDarkMode ? 'dark' : 'light'}
                toolbarEnabled={false}
            >
                {located(entities).map((e) => (
                    <Marker
                        key={`${e.id}:${e.id === selectedId}`}
                        coordinate={{ latitude: e.latitude, longitude: e.longitude }}
                        title={e.title}
                        description={[e.type_label, e.town].filter(Boolean).join(' · ')}
                        pinColor={pinColor(e)}
                        opacity={selectedId && e.id !== selectedId ? 0.75 : 1}
                        onPress={() => onSelect(e)}
                    />
                ))}
            </MapView>
        </View>
    );
}
