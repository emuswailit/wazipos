// components/rides/RiderPapers.tsx: a boda rider's licence, insurance and photo. Changing one sends
// the rider back to a WaziPOS admin for approval (backend rides/services/riders.py).

import { fileUrl, savePapers, type RiderHome, type RiderProfile } from '@/api/ridesApi';
import { CustomTextField } from '@/components/common/CustomTextField';
import { DateField } from '@/components/common/DateField';
import { pickImage, previewUri, takePhoto, type PickedImage } from '@/components/common/imagePicker';
import { SheetButton, useListTokens } from '@/components/common/listScreen';
import { Banner, Card, Sheet } from '@/components/ui/mobileKit';
import { t } from '@/utils/i18n';
import React, { useEffect, useState } from 'react';
import { Image, Platform, View } from 'react-native';

import { Heading, Muted } from './rideParts';

type PhotoKey = 'photo' | 'licence_photo' | 'insurance_photo';

function PhotoField({ label, hint, value, saved, onChange }: { label: string; hint: string; value: PickedImage | null; saved: string | null; onChange: (p: PickedImage) => void }) {
    const { border } = useListTokens();
    const [err, setErr] = useState('');
    const uri = value ? previewUri(value) : fileUrl(saved);
    const get = async (from: typeof pickImage) => {
        setErr('');
        try {
            const p = await from();
            if (p) onChange(p);
        } catch (e: any) {
            setErr(e?.message || t("The photo couldn't be opened"));
        }
    };
    return (
        <View style={{ gap: 8 }}>
            <Heading size={13.5}>{label}</Heading>
            <Muted>{hint}</Muted>
            {uri ? <Image source={{ uri }} resizeMode="contain" accessibilityLabel={label} style={{ width: '100%', height: 150, borderRadius: 12, borderWidth: 1, borderColor: border }} /> : null}
            {err ? <Banner tone="danger" text={err} /> : null}
            <View className="flex-row" style={{ gap: 8 }}>
                {Platform.OS !== 'web' ? <SheetButton grow label={t('Take photo')} variant="secondary" icon="camera-outline" onPress={() => void get(takePhoto)} /> : null}
                <SheetButton grow label={uri ? t('Choose another') : t('Choose photo')} variant="secondary" icon="image-outline" onPress={() => void get(pickImage)} />
            </View>
        </View>
    );
}

export default function RiderPapers({ visible, profile, onClose, onSaved }: { visible: boolean; profile: RiderProfile | null; onClose: () => void; onSaved: (h: RiderHome) => void }) {
    const [f, setF] = useState({ licence_number: '', licence_expiry: '', insurance_number: '', insurance_expiry: '' });
    const [photos, setPhotos] = useState<Record<PhotoKey, PickedImage | null>>({ photo: null, licence_photo: null, insurance_photo: null });
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState('');
    useEffect(() => {
        if (!visible) return;
        setErr('');
        setPhotos({ photo: null, licence_photo: null, insurance_photo: null });
        setF({ licence_number: profile?.licence_number ?? '', licence_expiry: profile?.licence_expiry ?? '', insurance_number: profile?.insurance_number ?? '', insurance_expiry: profile?.insurance_expiry ?? '' });
    }, [visible]); // eslint-disable-line react-hooks/exhaustive-deps
    const set = (k: keyof typeof f) => (v: string) => setF((x) => ({ ...x, [k]: v }));
    const pic = (k: PhotoKey) => (p: PickedImage) => setPhotos((x) => ({ ...x, [k]: p }));
    const save = async () => {
        setBusy(true);
        setErr('');
        const r = await savePapers(f, photos);
        setBusy(false);
        if (r.ok) onSaved(r.data);
        else setErr(t(r.error));
    };
    return (
        <Sheet visible={visible} onClose={onClose} title={t('My papers')} subtitle={t('Only WaziPOS admins see your licence and insurance. Passengers see your photo.')} footer={
                <View style={{ gap: 8 }}>
                    {err ? <Banner tone="danger" text={err} /> : null}
                    <SheetButton label={t('Send for approval')} icon="send" loading={busy} loadingLabel={t('Sending…')} onPress={() => void save()} />
                </View>
            }>
            {profile?.status === 'APPROVED' ? <Banner tone="warning" text={t('If you change your papers, WaziPOS has to approve them again before you can go online.')} /> : null}
            <Card>
                <PhotoField label={t('Your photo')} hint={t('Your face, clearly, without a helmet or sunglasses.')} value={photos.photo} saved={profile?.photo ?? null} onChange={pic('photo')} />
            </Card>
            <Card>
                <CustomTextField label={t('Riding licence number')} value={f.licence_number} onChangeText={set('licence_number')} autoCapitalize="characters" maxLength={40} />
                <DateField label={t('Licence expiry date')} value={f.licence_expiry} onChangeText={set('licence_expiry')} />
                <PhotoField label={t('Photo of the licence')} hint={t('All four corners, easy to read.')} value={photos.licence_photo} saved={profile?.licence_photo ?? null} onChange={pic('licence_photo')} />
            </Card>
            <Card>
                <CustomTextField label={t('Insurance policy number')} value={f.insurance_number} onChangeText={set('insurance_number')} autoCapitalize="characters" maxLength={60} />
                <DateField label={t('Insurance expiry date')} value={f.insurance_expiry} onChangeText={set('insurance_expiry')} />
                <PhotoField label={t('Photo of the insurance certificate')} hint={t('It must cover carrying passengers.')} value={photos.insurance_photo} saved={profile?.insurance_photo ?? null} onChange={pic('insurance_photo')} />
            </Card>
        </Sheet>
    );
}
