// components/admin/bodaRides/PassportCard.tsx: a rider registered with a passport.
//
// There is no register to check passports against, so a WaziPOS admin does two things before the
// rider can be approved: the number on the photo has to match (read by the AI reader), and the
// admin looks at the passport and confirms it. Backend: rides/services/passports.py.

import { checkPassport, fileUrl, ridesAdmin } from '@/api/ridesApi';
import { pickImage } from '@/components/common/imagePicker';
import { SheetButton } from '@/components/common/listScreen';
import { Pressable } from '@/components/common/StablePressable';
import { Heading, Muted } from '@/components/rides/rideParts';
import { Banner, Card, dateTime, day, KV, Pill } from '@/components/ui/mobileKit';
import { useListTokens } from '@/components/common/listScreen/tokens';
import { t } from '@/utils/i18n';
import { Ionicons } from '@expo/vector-icons';
import React, { useState } from 'react';
import { Image, Linking, Text, View } from 'react-native';

import type { AdminRider } from './shared';

function Page({ label, photo }: { label: string; photo: string | null }) {
    const uri = fileUrl(photo);
    if (!uri) return null;
    return (
        <Pressable onPress={() => void Linking.openURL(uri).catch(() => undefined)} accessibilityRole="button" accessibilityLabel={t('Open {what}', { what: label })} style={{ flexGrow: 1, flexBasis: 150, gap: 5 }}>
            <Image source={{ uri }} resizeMode="contain" style={{ width: '100%', height: 170, borderRadius: 12 }} />
            <Muted>{label}</Muted>
        </Pressable>
    );
}

export function PassportCard({ rider, onChanged }: { rider: AdminRider; onChanged: (r: AdminRider) => void }) {
    const { theme } = useListTokens();
    const [looked, setLooked] = useState(false);
    const [busy, setBusy] = useState<'' | 'read' | 'photo' | 'confirm'>('');
    const [err, setErr] = useState('');
    const p = rider.passport;
    if (!p) return null;

    const run = async (what: 'read' | 'photo' | 'confirm') => {
        setErr('');
        const photo = what === 'photo' ? await pickImage({ allowsEditing: false }).catch(() => null) : null;
        if (what === 'photo' && !photo) return;
        setBusy(what);
        const x = what === 'confirm' ? await ridesAdmin<AdminRider>('ConfirmPassport', { rider: rider.id, looked: true }) : await checkPassport<AdminRider>(rider.id, photo);
        setBusy('');
        if (!x.ok) return setErr(t(x.error));
        setLooked(false);
        onChanged(x.data);
    };
    const said =
        p.status === 'MISMATCH'
            ? t('The photo shows {read}, but the account has {number}.', { read: p.read ?? '', number: p.number })
            : p.status === 'UNREADABLE'
              ? t("The number on the photo couldn't be read. Add a clearer photo.")
              : t('The number has not been read from the photo yet.');
    return (
        <Card>
            <View className="flex-row items-center justify-between">
                <Heading size={14.5}>{t('Passport')}</Heading>
                <Pill label={p.confirmed && p.matches ? t('Checked') : t('To check')} tone={p.confirmed && p.matches ? 'success' : 'warning'} />
            </View>
            <KV label={t('Number')} value={p.number} />
            <KV label={t('Name')} value={p.name} />
            {p.date_of_birth ? <KV label={t('Date of birth')} value={day(p.date_of_birth)} /> : null}
            <View className="flex-row flex-wrap" style={{ gap: 10 }}>
                <Page label={t('Photo page')} photo={p.photo_page} />
                <Page label={t('Entry stamp or permit')} photo={p.stamp_page} />
            </View>
            <Banner tone={p.matches ? 'success' : p.status === 'MISMATCH' ? 'danger' : 'warning'} text={p.matches ? t('The number on the photo matches.') : said} />
            {!p.matches ? (
                <View className="flex-row flex-wrap" style={{ gap: 10 }}>
                    <SheetButton grow label={t('Read it again')} variant="secondary" icon="scan-outline" loading={busy === 'read'} disabled={!!busy} onPress={() => void run('read')} />
                    <SheetButton grow label={t('Clearer photo')} variant="secondary" icon="image-outline" loading={busy === 'photo'} disabled={!!busy} onPress={() => void run('photo')} />
                </View>
            ) : p.confirmed ? (
                <Muted>{t('Checked by {who}, {when}', { who: p.confirmed_by ?? 'WaziPOS', when: dateTime(p.confirmed_at) })}</Muted>
            ) : (
                <>
                    <Pressable onPress={() => setLooked((x) => !x)} accessibilityRole="checkbox" accessibilityState={{ checked: looked }} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44 }}>
                        <Ionicons name={looked ? 'checkbox' : 'square-outline'} size={24} color={looked ? theme.primary : theme.textDark} />
                        <Text style={{ flex: 1, color: theme.text, fontFamily: theme.font.medium, fontSize: 14.5 }}>
                            {t('I looked at the passport myself. The face, name and stamp or permit are right, and it has not expired.')}
                        </Text>
                    </Pressable>
                    <SheetButton label={t('Confirm the passport')} icon="shield-checkmark-outline" loading={busy === 'confirm'} disabled={!looked || !!busy} onPress={() => void run('confirm')} />
                </>
            )}
            {err ? <Banner tone="danger" text={err} /> : null}
        </Card>
    );
}
