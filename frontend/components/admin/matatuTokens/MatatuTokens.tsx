// components/admin/matatuTokens/MatatuTokens.tsx
//
// WaziPOS admins: what a matatu's owner pays in tokens for each trip, by size, and the switch.
// On: it replaces the charge on every fare. Backend: transport/utils/trip_tokens.py.

import transportApi, { type TripTokenSettings } from '@/api/transportApi';
import { TokenFiguresView } from '@/components/admin/jobTokens/JobTokensAdmin';
import { useAlert } from '@/components/common/AlertProvider';
import { CustomTextField } from '@/components/common/CustomTextField';
import { SheetButton, useListTokens } from '@/components/common/listScreen';
import { Banner, Card, Loading, Pill, Section } from '@/components/ui/mobileKit';
import { t } from '@/utils/i18n';
import React, { useCallback, useEffect, useState } from 'react';
import { Text, View } from 'react-native';

type Key = 'small' | 'medium' | 'large' | 'free_tokens';
const day = (back: number) => new Date(Date.now() - back * 86400000).toLocaleDateString('en-CA');

export default function MatatuTokens() {
    const { theme } = useListTokens();
    const alert = useAlert();
    const [s, setS] = useState<TripTokenSettings | null>(null);
    const [f, setF] = useState<Record<Key, string>>({ small: '', medium: '', large: '', free_tokens: '' });
    const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');

    const take = (x: TripTokenSettings) => {
        setS(x);
        setF({ small: String(x.small), medium: String(x.medium), large: String(x.large), free_tokens: String(x.free_tokens) });
    };
    const load = useCallback(async () => {
        try {
            take(await transportApi.tripTokenSettings());
            setError('');
        } catch (e: any) {
            setError(e?.message);
        }
    }, []);
    useEffect(() => void load(), [load]);

    const save = async (more: { is_on?: boolean } = {}) => {
        setBusy(true);
        try {
            take(await transportApi.saveTripTokenSettings({ ...f, ...more }));
            setNote({ ok: true, text: t('Saved') });
        } catch (e: any) {
            setNote({ ok: false, text: e?.message });
        }
        setBusy(false);
    };
    if (!s) return error ? <Banner tone="danger" text={error} action={{ label: 'Try again', onPress: () => void load() }} /> : <Loading />;

    const flip = () =>
        alert(
            s.is_on ? t('Stop charging matatus tokens?') : t('Start charging matatus tokens?'),
            s.is_on
                ? t('Trips become free, and saccos pay the small charge on every fare again.')
                : t('Owners need tokens to start a trip: {small}, {medium} or {large} by size. Saccos stop paying the charge on every fare. Trips already running are not charged.', { small: f.small, medium: f.medium, large: f.large }),
            [{ text: t('Not now'), style: 'cancel' }, { text: s.is_on ? t('Switch off') : t('Switch on'), onPress: () => void save({ is_on: !s.is_on }) }],
            'warning',
        );
    const field = (k: Key, label: string) => (
        <View key={k} style={{ flexGrow: 1, flexBasis: 200 }}>
            <CustomTextField label={label} value={f[k]} onChangeText={(v: string) => setF({ ...f, [k]: v.replace(/\D/g, '') })} keyboardType="number-pad" maxLength={4} />
        </View>
    );
    return (
        <View style={{ gap: 16 }}>
            {note ? <Banner tone={note.ok ? 'success' : 'danger'} text={note.text} /> : null}
            <Section title={t('Tokens for each trip')} hint={t('Paid by the matatu’s owner when a trip starts, on their own or in a sacco (1 token is KES 1). Nothing is taken from the fares.')}>
                <Card>
                    <View className="flex-row flex-wrap items-center justify-between" style={{ gap: 12 }}>
                        <Pill label={s.is_on ? t('Matatus pay for each trip') : t('Trips are free')} tone={s.is_on ? 'success' : 'neutral'} />
                        <SheetButton label={s.is_on ? t('Switch off') : t('Switch on')} variant={s.is_on ? 'danger' : 'primary'} icon="flash-outline" loading={busy} onPress={flip} />
                    </View>
                    <View className="flex-row flex-wrap" style={{ gap: 12 }}>
                        {field('small', t('Up to {n} seats', { n: s.small_seats }))}
                        {field('medium', t('{a} to {b} seats', { a: s.small_seats + 1, b: s.medium_seats }))}
                        {field('large', t('{n} seats and more', { n: s.medium_seats + 1 }))}
                        {field('free_tokens', t('Free tokens to start with'))}
                    </View>
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12.5, lineHeight: 18 }}>{t('Free tokens come once for each owner and matatu, with its first trip. A trip cancelled in its first 15 minutes, before any fare, gives its tokens back.')}</Text>
                    <SheetButton label={t('Save')} icon="save-outline" variant="secondary" loading={busy} loadingLabel={t('Saving…')} onPress={() => void save()} />
                </Card>
            </Section>
            <TokenFiguresView service="MATATU" from={day(6)} to={day(0)} />
        </View>
    );
}
