// components/transport/LogbookFields.tsx
//
// A vehicle's logbook, asked for every vehicle (matatus, motorcycles, all of them): the owner's
// name exactly as the logbook shows it, and a photo or PDF of it. The name may be a bank's or
// another person's; nothing compares it with the driver. It is not the wallet holder.
// Used by Transport → Vehicles (Fleet) and the rider form. Backend: transport/utils/logbooks.py.

import { C } from '@/utils/looks';
import { CustomTextField } from '@/components/common/CustomTextField';
import { takePhoto, type PickedImage } from '@/components/common/imagePicker';
import { useListTokens, webPointer } from '@/components/common/listScreen/tokens';
import { Pressable } from '@/components/common/StablePressable';
import { pickPdfOrImage } from '@/components/network/SuperAgentForm';
import { t as tx } from '@/utils/i18n';
import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import { Image, Linking, Text, View } from 'react-native';


export const LOGBOOK_NAME_NEEDED = "Enter the owner's name exactly as it is in the logbook.";
export const LOGBOOK_FILE_NEEDED = 'Attach the logbook: a photo or a PDF.';

/** Open the private copy: a link that works for 30 minutes. */
export const openLogbook = (url: string) => void Linking.openURL(url).catch(() => undefined);

// REPLACED 2026-12-31 (independent matatus and trip tokens): earlier code, kept for reference
// export function LogbookFields({ name, onName, file, onFile, existing, onFileUrl, required = true }: {
export function LogbookFields({ name, onName, file, onFile, existing, onFileUrl, required = true, note }: {
    name: string;
    onName: (v: string) => void;
    file: PickedImage | null;
    onFile: (f: PickedImage | null) => void;
    /** A logbook is already saved. */
    existing?: boolean;
    /** Its link, for people who may open it. */
    onFileUrl?: string | null;
    /** New vehicles need both; older ones can add them when they like. */
    required?: boolean;
    /** Who can open it, when that is not a sacco's admins. */
    note?: string;
}) {
    const { theme, border } = useListTokens();
    const has = !!file || !!existing;
    const pdf = !!file && (file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf'));
    const pick = async (from: 'camera' | 'files') => {
        const f = await (from === 'camera' ? takePhoto({ aspect: [3, 4], facing: 'back', whole: true, quality: 0.85 }) : pickPdfOrImage()).catch(() => null);
        if (f) onFile(f);
    };
    const button = (icon: keyof typeof Ionicons.glyphMap, label: string, onPress: () => void) => (
        <Pressable
            onPress={onPress}
            accessibilityRole="button"
            style={{ flexGrow: 1, flexBasis: 120, minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7, borderRadius: 12, backgroundColor: `${theme.primary}14`, ...webPointer }}
        >
            <Ionicons name={icon} size={17} color={theme.primary} />
            <Text style={{ color: theme.primary, fontFamily: theme.font.bold, fontSize: 14 }}>{label}</Text>
        </Pressable>
    );
    return (
        <View style={{ gap: 10 }}>
            <View style={{ gap: 4 }}>
                <CustomTextField label={tx("Owner's name, as in the logbook")} required={required} value={name} onChangeText={onName} autoCapitalize="words" placeholder={tx('e.g. a person, a company or a bank')} />
                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>{tx('Copy it exactly. It can be a bank or someone else, for example when the vehicle is on a loan.')}</Text>
            </View>
            <View style={{ gap: 12, padding: 14, borderRadius: 16, borderWidth: 1.5, borderStyle: has ? 'solid' : 'dashed', borderColor: has ? C.strong : border }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                    {file && !pdf ? (
                        <Image source={{ uri: file.uri }} style={{ width: 48, height: 60, borderRadius: 8, backgroundColor: `${theme.primary}0d` }} resizeMode="cover" />
                    ) : (
                        <View style={{ width: 44, height: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: has ? `${C.strong}1f` : `${theme.primary}14` }}>
                            <Ionicons name={has ? 'document-text' : 'document-attach-outline'} size={22} color={has ? C.strong : theme.primary} />
                        </View>
                    )}
                    <View style={{ flex: 1, minWidth: 0 }}>
                        <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>
                            {file ? tx('Logbook ready') : existing ? tx('Logbook saved') : tx('Attach the logbook')}
                            {required && !has ? <Text style={{ color: C.danger }}> *</Text> : null}
                        </Text>
                        <Text numberOfLines={1} style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>
                            {
                            // REPLACED 2026-12-31 (independent matatus and trip tokens): earlier code, kept for reference
                            // {file ? file.name : tx('Only your admins and WaziPOS can open it.')}
                            }
                            {file ? file.name : note ?? tx('Only your admins and WaziPOS can open it.')}
                        </Text>
                    </View>
                    {!file && onFileUrl ? (
                        <Pressable onPress={() => openLogbook(onFileUrl)} hitSlop={10}>
                            <Text style={{ color: theme.primary, fontFamily: theme.font.bold, fontSize: 13.5 }}>{tx('Open')}</Text>
                        </Pressable>
                    ) : null}
                </View>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                    {button('camera-outline', has ? tx('New photo') : tx('Take photo'), () => void pick('camera'))}
                    {button('folder-open-outline', tx('Photo or PDF'), () => void pick('files'))}
                </View>
            </View>
        </View>
    );
}
