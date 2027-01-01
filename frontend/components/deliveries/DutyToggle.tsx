// components/deliveries/DutyToggle.tsx
//
// A rider / driver's working day: CHECK IN (location required) and CHECK OUT every
// day; shifts close themselves at midnight. While checked in (and this screen is
// open) the app shares where they are every couple of minutes, so the platform can
// offer them deliveries near them — vendor to buyer, or vendor to a courier's
// dispatch office (backend logistics/utils/duty.py). Companies with active, verified
// riders who check in rate higher and are offered first.

import { C } from '@/utils/looks';
import deliveriesApi, { apiError, isOk } from '@/api/deliveriesApi';
import { Button } from '@/components/common/Button';
import LocationNotice from '@/components/common/LocationNotice';
import { useListTokens } from '@/components/common/listScreen';
import { getDeviceLocation, type LocationResult } from '@/utils/deviceLocation';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from 'expo-router';
import React, { useCallback, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { t } from '@/utils/i18n';

const SHARE_EVERY_MS = 2 * 60 * 1000;

type Duty = { is_delivery_person: boolean; checked_in: boolean; since: string | null; minutes_today: number; companies: string[] };

function hm(minutes: number) {
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    return h ? t("{h} h {m} min", { h, m }) : t("{m} min", { m });
}

export default function DutyToggle() {
    const { theme, border } = useListTokens();
    // null: not a delivery person (or not loaded yet) -> hidden.
    const [duty, setDuty] = useState<Duty | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [problem, setProblem] = useState<Extract<LocationResult, { ok: false }> | null>(null);
    const timer = useRef<ReturnType<typeof setInterval> | null>(null);

    const position = async (): Promise<{ latitude: number; longitude: number } | null> => {
        const r = await getDeviceLocation({ purpose: 'check in and get deliveries near you', accuracy: 'balanced', maxAgeMs: 60 * 1000 });
        if (!r.ok) {
            setProblem(r);
            return null;
        }
        setProblem(null);
        return { latitude: r.coords.latitude, longitude: r.coords.longitude };
    };

    const share = useCallback(async () => {
        const at = await position();
        if (at) await deliveriesApi.setMyAvailability(at); // a location alone = the periodic share
    }, []);

    const load = useCallback(async () => {
        const res: any = await deliveriesApi.getMyDuty();
        const d: Duty | undefined = isOk(res) ? res.data?.duty : undefined;
        setDuty(d && d.is_delivery_person ? d : null);
    }, []);

    useFocusEffect(useCallback(() => { void load(); }, [load]));

    useFocusEffect(
        useCallback(() => {
            if (!duty?.checked_in) return;
            void share();
            timer.current = setInterval(() => void share(), SHARE_EVERY_MS);
            return () => {
                if (timer.current) clearInterval(timer.current);
                timer.current = null;
            };
        }, [duty?.checked_in, share]),
    );

    if (!duty) return null;

    const act = async () => {
        setBusy(true);
        setError(null);
        try {
            const at = await position();
            if (!duty.checked_in && !at) return; // location is required to check in
            const res: any = duty.checked_in ? await deliveriesApi.checkOut(at ?? {}) : await deliveriesApi.checkIn(at!);
            if (isOk(res)) setDuty(res.data?.duty ?? null);
            else setError(apiError(res, duty.checked_in ? t("Could not check out.") : t("Could not check in.")));
        } finally {
            setBusy(false);
        }
    };

    const color = duty.checked_in ? C.strong : theme.textDark;
    const since = duty.since ? new Date(duty.since).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : null;
    return (
        <View style={{ gap: 8 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12, borderRadius: 14, borderWidth: 1, borderColor: duty.checked_in ? color : border, backgroundColor: duty.checked_in ? `${color}14` : 'transparent' }}>
                <Ionicons name={duty.checked_in ? 'radio-button-on' : 'radio-button-off'} size={22} color={color} />
                <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>
                        {duty.checked_in ? t('Checked in{value}', { value: since ? ` since ${since}` : '' }) : t('Checked out')}
                    </Text>
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>
                        {duty.checked_in
                            ? t('Your location is shared while you work; deliveries near you are offered to you. {hm} today.', { hm: hm(duty.minutes_today) })
                            : t('Check in each day to get deliveries near you. Location must be on.')}
                    </Text>
                    {duty.companies.length ? (
                        <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13, marginTop: 2 }} numberOfLines={1}>
                            {t('For {companies}', { companies: duty.companies.join(', ') })}
                        </Text>
                    ) : null}
                </View>
                <Button variant={duty.checked_in ? 'outline' : 'primary'} size="sm" fullWidth={false} icon={duty.checked_in ? 'log-out-outline' : 'log-in-outline'} loading={busy} onPress={() => void act()}>
                    {duty.checked_in ? t('Check out') : t('Check in')}
                </Button>
            </View>
            {error ? <Text style={{ color: C.danger, fontFamily: theme.font.medium, fontSize: 13.5 }}>{error}</Text> : null}
            {problem ? <LocationNotice compact failure={problem} onRetry={() => void share()} /> : null}
        </View>
    );
}
