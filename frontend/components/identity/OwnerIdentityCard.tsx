// components/identity/OwnerIdentityCard.tsx
//
// Agents and WaziPOS admins: the ID or passport of the person they are opening a business for. The
// number and photos are needed before the business can be created (backend authentication/utils/
// id_documents.py require_owner). The number on the photo is compared with the typed one; only
// WaziPOS admins may say they checked it by eye.

import { C } from '@/utils/looks';
import type { ApiResponse } from 'apisauce';
import type { OwnerIdentity, SaveOwnerIdentity } from '@/api/adminUsersApi';
import { CustomTextField } from '@/components/common/CustomTextField';
import type { PickedImage } from '@/components/common/imagePicker';
import { SheetButton, useListTokens } from '@/components/common/listScreen';
import { Pressable } from '@/components/common/StablePressable';
import { IdKindPicker, IdPhotos, type IdKind } from '@/components/identity/IdentityVerify';
import { describeResponse } from '@/utils/apiFeedback';
import { t as tx } from '@/utils/i18n';
import { ID_NUMBER } from '@/utils/idPolicy';
import { isServerOk } from '@/utils/serverResponse';
import { Ionicons } from '@expo/vector-icons';
import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';

export interface IdentityCalls {
    getIdentity: (user: string) => Promise<ApiResponse<any>>;
    saveIdentity: (user: string, input: SaveOwnerIdentity) => Promise<ApiResponse<any>>;
}

export default function OwnerIdentityCard({ owner, api, canConfirm = false }: { owner: string; api: IdentityCalls; canConfirm?: boolean }) {
    const { theme, border } = useListTokens();
    const [data, setData] = useState<OwnerIdentity | null>(null);
    const [kind, setKind] = useState<IdKind>('NationalId');
    const [number, setNumber] = useState('');
    const [front, setFront] = useState<PickedImage | null>(null);
    const [back, setBack] = useState<PickedImage | null>(null);
    const [byEye, setByEye] = useState(false);
    const [differs, setDiffers] = useState(false);
    const [editing, setEditing] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const show = useCallback((d: OwnerIdentity) => {
        setData(d);
        setKind(d.identifier_type ?? 'NationalId');
        setNumber(d.identifier_number ?? '');
        setFront(null);
        setBack(null);
        setByEye(false);
        setDiffers(d.number_check?.status === 'MISMATCH');
        setEditing(false);
    }, []);

    const load = useCallback(
        async (alive: () => boolean = () => true) => {
            setError(null);
            const res: any = await api.getIdentity(owner).catch(() => null);
            if (!alive()) return;
            if (isServerOk(res)) show(res.data.identity);
            else setError(describeResponse(res, tx("The owner's ID could not be loaded.")).message);
        },
        [api, owner, show],
    );

    useEffect(() => {
        let on = true;
        setData(null);
        void load(() => on);
        return () => {
            on = false;
        };
    }, [load]);

    const text = (s: string, color = theme.textDark) => <Text style={{ color, fontFamily: theme.font.medium, fontSize: 13.5, lineHeight: 18 }}>{s}</Text>;
    const box = (children: React.ReactNode, tone?: string) => (
        <View style={{ gap: 10, padding: 12, borderRadius: 14, borderWidth: 1, borderColor: tone ? C.a(tone, 0.4) : border, backgroundColor: tone ? C.a(tone, 0.06) : 'transparent' }}>{children}</View>
    );

    if (!data) {
        return box(
            error ? (
                <>
                    {text(error, C.danger)}
                    <SheetButton label={tx('Try again')} variant="secondary" onPress={() => void load()} />
                </>
            ) : (
                <ActivityIndicator color={theme.primary} />
            ),
        );
    }

    if (data.ready && !editing) {
        const status = data.number_check?.status;
        return box(
            <View className="flex-row items-center" style={{ gap: 10 }}>
                <Ionicons name="shield-checkmark" size={22} color={C.strong} />
                <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14.5 }}>
                        {data.identifier_type === 'Passport' ? tx('Passport') : tx('National ID')} {data.identifier_number}
                    </Text>
                    {text(
                        status === 'MATCH' || status === 'BY_EYE'
                            ? tx('The number matches the photo.')
                            : status === 'UNREADABLE'
                              ? tx('The number on the photo was hard to read. WaziPOS will look at it.')
                              : tx('Photos received. The number is compared with them when the business is created, or later if the check is not available.'),
                    )}
                </View>
                <Pressable onPress={() => setEditing(true)} hitSlop={8}>
                    <Text style={{ color: theme.primary, fontFamily: theme.font.bold, fontSize: 13.5 }}>{tx('Change')}</Text>
                </Pressable>
            </View>,
            C.strong,
        );
    }

    const typed = number.replace(/\s+/g, '').toUpperCase();
    const same = data.identifier_type === kind && typed === String(data.identifier_number ?? '').toUpperCase();
    const onFile = { front: (same && data.id_photos.front) || null, back: (same && data.id_photos.back) || null };
    const ready = ID_NUMBER[kind].test(typed) && !!(front || onFile.front) && (kind === 'Passport' || !!(back || onFile.back));

    const save = async () => {
        setBusy(true);
        setError(null);
        const res: any = await api.saveIdentity(owner, { identifier_type: kind, id_number: typed, front, back, confirm_number: canConfirm && byEye }).catch(() => null);
        setBusy(false);
        if (isServerOk(res)) return show(res.data.identity);
        if (res?.data?.response_message === 'The ID number and the photo are different') setDiffers(true);
        setError(describeResponse(res, tx('The ID could not be saved.')).message);
    };

    return box(
        <>
            <View style={{ gap: 2 }}>
                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15 }}>{tx("{name}'s ID or passport", { name: data.name || tx('Owner') })}</Text>
                {text(tx('Needed before the business can be created: the number as printed, and clear photos of the document.'))}
            </View>
            <IdKindPicker
                value={kind}
                onChange={(k) => {
                    setKind(k);
                    setNumber(data.identifier_type === k ? data.identifier_number ?? '' : '');
                    setFront(null);
                    setBack(null);
                    setError(null);
                }}
            />
            <CustomTextField
                label={kind === 'Passport' ? tx('Passport number') : tx('National ID number')}
                required
                value={number}
                onChangeText={setNumber}
                placeholder={kind === 'Passport' ? 'e.g. AK0123456' : 'e.g. 12345678'}
                keyboardType={kind === 'Passport' ? 'default' : 'number-pad'}
                autoCapitalize="characters"
            />
            <IdPhotos kind={kind} front={front} back={back} onFile={onFile} onFront={setFront} onBack={setBack} />
            {text(tx('The number on the photo is read by an AI service (Anthropic) and compared with the typed one. Tell the owner.'))}
            {canConfirm && differs ? (
                <Pressable onPress={() => setByEye((v) => !v)} accessibilityRole="checkbox" accessibilityState={{ checked: byEye }} className="flex-row items-center" style={{ gap: 8, minHeight: 40 }}>
                    <Ionicons name={byEye ? 'checkbox' : 'square-outline'} size={22} color={byEye ? theme.primary : theme.textDark} />
                    <Text style={{ flex: 1, color: theme.text, fontFamily: theme.font.semibold, fontSize: 14 }}>{tx('I looked at the photo: the number on it is the one typed here')}</Text>
                </Pressable>
            ) : null}
            {error ? text(error, C.danger) : null}
            <SheetButton label={tx("Save the owner's ID")} icon="shield-checkmark-outline" disabled={!ready} loading={busy} loadingLabel={tx('Checking your photos…')} onPress={() => void save()} />
            {data.ready ? (
                <Pressable onPress={() => show(data)} hitSlop={8} style={{ alignSelf: 'center' }}>
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.bold, fontSize: 13.5 }}>{tx('Cancel')}</Text>
                </Pressable>
            ) : null}
        </>,
        C.danger,
    );
}
