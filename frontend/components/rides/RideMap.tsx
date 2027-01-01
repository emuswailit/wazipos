// components/rides/RideMap.tsx: the map of a ride (phones, react-native-maps). Web: RideMap.web.tsx.

import { C } from '@/utils/looks';
import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useRef } from 'react';
import { Platform, View } from 'react-native';
import MapView, { Circle, Marker, Polyline, PROVIDER_GOOGLE } from 'react-native-maps';

import { NAIROBI, PIN_COLOR, type RideMapProps } from './rideMapShared';

const ICON = { pickup: 'ellipse', destination: 'flag', boda: 'bicycle', busy: 'bicycle', person: 'person', waiting: 'hand-left', alert: 'warning' } as const;

export default function RideMap({ pins = [], paths = [], center, onPick, fitKey, circles = [] }: RideMapProps) {
    const map = useRef<MapView>(null);
    const ready = useRef(false);
    const start = pins[0] ?? center ?? NAIROBI;

    const fit = () => {
        const all = [...pins, ...paths.flatMap((p) => p.points)].map(({ latitude, longitude }) => ({ latitude, longitude }));
        if (!ready.current || !all.length) return;
        if (all.length === 1) map.current?.animateToRegion({ ...all[0], latitudeDelta: 0.015, longitudeDelta: 0.015 }, 400);
        else map.current?.fitToCoordinates(all, { edgePadding: { top: 60, right: 50, bottom: 50, left: 50 }, animated: true });
    };
    useEffect(fit, [fitKey]); // eslint-disable-line react-hooks/exhaustive-deps

    return (
        <MapView
            ref={map}
            provider={Platform.OS === 'android' ? PROVIDER_GOOGLE : undefined}
            style={{ flex: 1 }}
            initialRegion={{ latitude: start.latitude, longitude: start.longitude, latitudeDelta: 0.03, longitudeDelta: 0.03 }}
            onMapReady={() => {
                ready.current = true;
                fit();
            }}
            onPress={onPick ? (e) => onPick(e.nativeEvent.coordinate) : undefined}
            toolbarEnabled={false}
        >
            {circles.map((c) => (
                <Circle key={c.id} center={{ latitude: c.latitude, longitude: c.longitude }} radius={c.km * 1000} strokeColor={C.strong} fillColor={C.a(C.strong, 0.08)} />
            ))}
            {paths.map((p, i) => (p.points.length > 1 ? <Polyline key={i} coordinates={p.points} strokeWidth={4} strokeColor={p.color ?? C.strong} lineDashPattern={p.dashed ? [8, 8] : undefined} /> : null))}
            {pins.map((p) => (
                <Marker key={`${p.id}:${p.kind}`} coordinate={{ latitude: p.latitude, longitude: p.longitude }} title={p.title} onPress={p.onPress} anchor={{ x: 0.5, y: 0.5 }} tracksViewChanges={false}>
                    <View style={{ width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center', backgroundColor: PIN_COLOR[p.kind], borderWidth: 2, borderColor: '#fff' }}>
                        <Ionicons name={ICON[p.kind]} size={15} color="#fff" />
                    </View>
                </Marker>
            ))}
        </MapView>
    );
}
