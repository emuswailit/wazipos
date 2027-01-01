// components/common/scanner/PrescriptionCamera.tsx
//
// Full-screen document camera for prescriptions (expo-camera CameraView, Expo SDK 57), shared by:
//   - pharmacy counter: components/retailers/retailerPrescriptions/ScanPrescription
//   - customers sending theirs to a pharmacy: components/shopping/userPrescriptions/CreatePrescriptionModal
// A page frame to line the paper up, big shutter, torch (phones), several pages (up to `max`) with a
// strip to remove any, and "Choose photos / files" for gallery and desktops without a camera.
// Returns ImagePicker-shaped assets: on web each carries a File (`file`), elsewhere a local uri — so
// callers upload them the same way as picked images.

import { C } from '@/utils/looks';
import { Pressable } from '@/components/common/StablePressable';
import { Ionicons } from '@expo/vector-icons';
import { CameraView, useCameraPermissions } from 'expo-camera';
import * as ImagePicker from 'expo-image-picker';
import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Image, Modal, Platform, ScrollView, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { t as tx } from '@/utils/i18n';

export type PrescriptionPage = ImagePicker.ImagePickerAsset;

async function webFile(dataUri: string, name: string): Promise<File | undefined> {
    try {
        const blob = await (await fetch(dataUri)).blob();
        return new File([blob], name, { type: blob.type || 'image/jpeg' });
    } catch {
        return undefined;
    }
}

export function PrescriptionCamera({
    visible,
    pages: initial = [],
    max = 5,
    title = 'Scan prescription',
    onDone,
    onClose,
}: {
    visible: boolean;
    pages?: PrescriptionPage[];
    max?: number;
    title?: string;
    onDone: (pages: PrescriptionPage[]) => void;
    onClose: () => void;
}) {
    const insets = useSafeAreaInsets();
    const { width, height } = useWindowDimensions();
    const [permission, requestPermission] = useCameraPermissions();
    const cam = useRef<CameraView>(null);
    const [pages, setPages] = useState<PrescriptionPage[]>(initial);
    const [ready, setReady] = useState(false);
    const [busy, setBusy] = useState(false);
    const [torch, setTorch] = useState(false);
    const [hasCamera, setHasCamera] = useState<boolean | null>(Platform.OS === 'web' ? null : true);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        if (!visible) return;
        setPages(initial);
        setReady(false);
        setError(null);
        if (Platform.OS === 'web') {
            CameraView.isAvailableAsync()
                .then(setHasCamera)
                .catch(() => setHasCamera(false));
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [visible]);

    const full = pages.length >= max;
    const shoot = async () => {
        if (!cam.current || !ready || busy || full) return;
        setBusy(true);
        setError(null);
        try {
            const pic = await cam.current.takePictureAsync({ quality: 0.7 });
            if (!pic?.uri) throw new Error(tx('no picture'));
            const name = `prescription_${Date.now()}.jpg`;
            const page: PrescriptionPage = { uri: pic.uri, width: pic.width, height: pic.height, fileName: name, mimeType: 'image/jpeg', type: 'image' };
            if (Platform.OS === 'web') page.file = await webFile(pic.uri, name);
            setPages((p) => [...p, page].slice(0, max));
        } catch {
            setError(tx('Couldn\'t take the photo — try again.'));
        } finally {
            setBusy(false);
        }
    };

    const pick = async () => {
        setError(null);
        const res = await ImagePicker.launchImageLibraryAsync({
            mediaTypes: ['images'],
            quality: 0.7,
            allowsMultipleSelection: true,
            selectionLimit: Math.max(max - pages.length, 1),
        });
        if (res.canceled) return;
        setPages((p) => [...p, ...res.assets].slice(0, max));
    };

    // The page frame: A4-ish, as large as fits.
    const frameW = Math.min(width * 0.86, 560);
    const frameH = Math.min(frameW * 1.38, height * 0.58);
    const granted = !!permission?.granted;
    const canShoot = granted && hasCamera !== false;

    return (
        <Modal visible={visible} animationType="slide" onRequestClose={onClose} statusBarTranslucent>
            <View style={{ flex: 1, backgroundColor: '#000' }}>
                {visible && canShoot ? (
                    <CameraView
                        ref={cam}
                        style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}
                        facing="back"
                        enableTorch={torch}
                        onCameraReady={() => setReady(true)}
                        onMountError={() => setError(tx('The camera couldn\'t start. Choose photos instead.'))}
                    />
                ) : null}

                {/* Top bar */}
                <View style={{ paddingTop: insets.top + 8, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                    <RoundButton icon="close" label={tx('Close')} onPress={onClose} />
                    <View style={{ flex: 1 }}>
                        <Text style={{ color: '#fff', fontSize: 16, fontWeight: '700' }}>{title}</Text>
                        <Text style={{ color: 'rgba(255,255,255,0.75)', fontSize: 13 }}>
                            {pages.length ? tx('{count} of {max} page{value}', { count: pages.length, max, value: max === 1 ? '' : 's' }) : tx('Fit the whole prescription inside the frame')}
                        </Text>
                    </View>
                    {canShoot && Platform.OS !== 'web' ? <RoundButton icon={torch ? 'flash' : 'flash-off'} label={tx('Torch')} onPress={() => setTorch((t) => !t)} /> : null}
                </View>

                {/* Frame or permission / no-camera state */}
                <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 }}>
                    {canShoot ? (
                        <View style={{ width: frameW, height: frameH }}>
                            {(['tl', 'tr', 'bl', 'br'] as const).map((c) => (
                                <View
                                    key={c}
                                    style={{
                                        position: 'absolute',
                                        width: 34,
                                        height: 34,
                                        borderColor: '#fff',
                                        ...(c[0] === 't' ? { top: 0, borderTopWidth: 4 } : { bottom: 0, borderBottomWidth: 4 }),
                                        ...(c[1] === 'l' ? { left: 0, borderLeftWidth: 4 } : { right: 0, borderRightWidth: 4 }),
                                        borderRadius: 6,
                                    }}
                                />
                            ))}
                            {!ready ? <ActivityIndicator color="#fff" style={{ marginTop: frameH / 2 - 10 }} /> : null}
                        </View>
                    ) : permission === null || hasCamera === null ? (
                        <ActivityIndicator color="#fff" />
                    ) : (
                        <View style={{ alignItems: 'center', gap: 14, maxWidth: 360 }}>
                            <Ionicons name="camera-outline" size={44} color="#fff" />
                            <Text style={{ color: '#fff', fontSize: 15, textAlign: 'center' }}>
                                {hasCamera === false
                                    ? tx('No camera found on this device. Choose photos or scanned files of the prescription.')
                                    : permission.canAskAgain
                                      ? tx('Allow the camera to scan the prescription.')
                                      : tx('Camera access is off for this app. Turn it on in your settings, or choose photos.')}
                            </Text>
                            {hasCamera !== false && permission.canAskAgain ? <Pill label={tx('Allow camera')} icon="camera" onPress={() => void requestPermission()} /> : null}
                        </View>
                    )}
                    {error ? <Text style={{ color: C.danger, marginTop: 12, textAlign: 'center' }}>{error}</Text> : null}
                </View>

                {/* Pages strip */}
                {pages.length ? (
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingHorizontal: 16, paddingBottom: 10 }}>
                        {pages.map((p, i) => (
                            <View key={`${p.uri.slice(-24)}${i}`} style={{ width: 56, height: 74, borderRadius: 8, overflow: 'hidden', borderWidth: 1, borderColor: 'rgba(255,255,255,0.5)' }}>
                                <Image source={{ uri: p.uri }} style={{ width: '100%', height: '100%' }} />
                                <Pressable
                                    onPress={() => setPages((x) => x.filter((_, j) => j !== i))}
                                    accessibilityLabel={tx('Remove page {value}', { value: i + 1 })}
                                    style={{ position: 'absolute', top: 2, right: 2, width: 20, height: 20, borderRadius: 10, backgroundColor: 'rgba(0,0,0,0.65)', alignItems: 'center', justifyContent: 'center' }}
                                >
                                    <Ionicons name="close" size={13} color="#fff" />
                                </Pressable>
                            </View>
                        ))}
                    </ScrollView>
                ) : null}

                {/* Controls */}
                <View style={{ paddingBottom: insets.bottom + 18, paddingHorizontal: 24, flexDirection: 'row', gap: 12, alignItems: 'center', justifyContent: 'space-between' }}>
                    <RoundButton icon="images-outline" label={Platform.OS === 'web' ? tx('Files') : tx('Gallery')} onPress={() => void pick()} disabled={full} big />
                    <Pressable
                        onPress={() => void shoot()}
                        disabled={!canShoot || !ready || busy || full}
                        accessibilityRole="button"
                        accessibilityLabel={tx('Take photo')}
                        style={{
                            width: 78,
                            height: 78,
                            borderRadius: 39,
                            borderWidth: 5,
                            borderColor: '#fff',
                            alignItems: 'center',
                            justifyContent: 'center',
                            opacity: !canShoot || !ready || full ? 0.35 : 1,
                        }}
                    >
                        {busy ? <ActivityIndicator color="#fff" /> : <View style={{ width: 60, height: 60, borderRadius: 30, backgroundColor: '#fff' }} />}
                    </Pressable>
                    <Pressable
                        onPress={() => onDone(pages)}
                        disabled={!pages.length}
                        accessibilityRole="button"
                        accessibilityLabel={tx('Done')}
                        style={{ minWidth: 64, height: 48, paddingHorizontal: 16, borderRadius: 24, alignItems: 'center', justifyContent: 'center', backgroundColor: pages.length ? C.primary : 'rgba(255,255,255,0.2)' }}
                    >
                        <Text style={{ color: '#fff', fontWeight: '700', fontSize: 14 }}>{pages.length ? tx('Done ({count})', { count: pages.length }) : tx('Done')}</Text>
                    </Pressable>
                </View>
            </View>
        </Modal>
    );
}

function RoundButton({ icon, label, onPress, disabled, big }: { icon: React.ComponentProps<typeof Ionicons>['name']; label: string; onPress: () => void; disabled?: boolean; big?: boolean }) {
    const size = big ? 52 : 40;
    return (
        <Pressable
            onPress={onPress}
            disabled={disabled}
            accessibilityRole="button"
            accessibilityLabel={label}
            style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: 'rgba(255,255,255,0.18)', alignItems: 'center', justifyContent: 'center', opacity: disabled ? 0.4 : 1 }}
        >
            <Ionicons name={icon} size={big ? 24 : 20} color="#fff" />
        </Pressable>
    );
}

function Pill({ label, icon, onPress }: { label: string; icon: React.ComponentProps<typeof Ionicons>['name']; onPress: () => void }) {
    return (
        <Pressable onPress={onPress} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 18, height: 44, borderRadius: 22, backgroundColor: '#fff' }}>
            <Ionicons name={icon} size={18} color="#000" />
            <Text style={{ color: '#000', fontWeight: '700' }}>{label}</Text>
        </Pressable>
    );
}
