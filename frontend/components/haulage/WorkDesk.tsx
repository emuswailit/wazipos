// components/haulage/WorkDesk.tsx: an approved owner's working page, inside "Hire out my vehicle".
//
//   check in     free from now, with this vehicle, here; nearby requests come in; check out any time
//   requests     near them, with their distance; WorkJob opens one to ask or send a price
//   jobs         the ones that picked them, and past ones
//   tokens       only while WaziPOS has switched them on; buying is components/jobTokens
// Their place is sent only while this page is open. Backend: haulage/services/duty.py, quotes.py.

import { C } from '@/utils/looks';
import { work, type HaulVehicle, type OfferRow, type WorkHome } from '@/api/haulageApi';
import { SheetButton, useListTokens } from '@/components/common/listScreen';
import LocationNotice from '@/components/common/LocationNotice';
import { Pressable } from '@/components/common/StablePressable';
import { BuyJobTokens, TokenExpiryLine, TokenHistory } from '@/components/jobTokens/JobTokens';
import { Muted } from '@/components/rides/rideParts';
import { Banner, Card, dateTime, Empty, Hero, KV, Loading, money, Section, Stat, StatGrid } from '@/components/ui/mobileKit';
import { getDeviceLocation, type LocationResult } from '@/utils/deviceLocation';
import { t, tr } from '@/utils/i18n';
import { Ionicons } from '@expo/vector-icons';
import React, { useCallback, useState } from 'react';
import { Text, View } from 'react-native';

import { JobRow, usePoll } from './hireParts';
import { makeModel, Plate, tonnes } from './parts';

/** Tell the server where the phone is, while the page that calls this is open. */
export function useSharePlace(on: boolean, every = 20_000) {
    usePoll(async () => {
        if (!on) return;
        const r = await getDeviceLocation({ accuracy: 'high', maxAgeMs: 10_000 });
        if (r.ok) void work<any>('Position', { latitude: r.coords.latitude, longitude: r.coords.longitude });
    }, on ? every : null);
}

export function WorkDesk({ vehicles, onOpen }: { vehicles: HaulVehicle[]; onOpen: (request: string) => void }) {
    const { theme, border } = useListTokens();
    const mine = vehicles.filter((v) => v.status === 'APPROVED' && v.is_active);
    const [home, setHome] = useState<WorkHome | null>(null);
    const [vehicle, setVehicle] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState('');
    const [failure, setFailure] = useState<Extract<LocationResult, { ok: false }> | null>(null);
    const [tokens, setTokens] = useState<'' | 'buy' | 'history'>('');

    const load = useCallback(async () => {
        const r = await work<WorkHome>('Home');
        if (r.ok) setHome(r.data);
        setErr(r.ok ? '' : tr(r.error));
    }, []);
    usePoll(load, 15_000);
    useSharePlace(!!home?.on_duty);

    if (!home) return err ? <Banner tone="danger" text={err} action={{ label: t('Try again'), onPress: () => void load() }} /> : <Loading />;
    const chosen = mine.find((v) => v.id === (home.on_duty ? home.duty_vehicle : vehicle)) ?? mine[0];

    const checkIn = async () => {
        setErr('');
        setFailure(null);
        setBusy(true);
        const at = await getDeviceLocation({ purpose: 'show you requests nearby', accuracy: 'high' });
        if (!at.ok) {
            setBusy(false);
            return setFailure(at);
        }
        const r = await work<WorkHome>('CheckIn', { vehicle: chosen?.id, latitude: at.coords.latitude, longitude: at.coords.longitude });
        setBusy(false);
        if (r.ok) return setHome(r.data);
        setErr(tr(r.error));
        if (r.code === 'TOKENS') setTokens('buy');
    };
    const checkOut = async () => {
        setErr('');
        setBusy(true);
        const r = await work<WorkHome>('CheckOut');
        setBusy(false);
        if (r.ok) setHome(r.data);
        else setErr(tr(r.error));
    };

    const tk = home.tokens;
    const now = home.requests.filter((r) => !r.date);
    const later = home.requests.filter((r) => r.date);
    const note = (r: OfferRow) => [t('{km} km away', { km: r.km_away }), r.my_price ? t('Your price: {price}', { price: money(r.my_price) }) : ''].filter(Boolean).join(' · ');
    const rows = (list: OfferRow[]) => (
        <Card padded={false}>
            {list.map((r, i) => (
                <JobRow key={r.id} r={r} first={!i} note={note(r)} onPress={() => onOpen(r.id)} />
            ))}
        </Card>
    );
    return (
        <View style={{ gap: 16 }}>
            {home.blocked ? <Banner tone="danger" text={t('WaziPOS has paused your work: {reason}', { reason: home.blocked })} /> : null}
            {!home.open ? <Banner tone="info" text={t("Customers can't send requests yet. We'll tell you as soon as they can.")} /> : null}
            {home.on_duty ? (
                <Hero eyebrow={t('Since {when}', { when: dateTime(home.since) })} title={home.busy ? t('You are on a job') : t('You are at work')} subtitle={home.busy ? t('New jobs for now wait until you finish.') : t('Customers within {km} km can hire you.', { km: home.search_km })} colors={[C.primary, C.primary]}>
                    {chosen ? <Plate text={chosen.registration} /> : null}
                </Hero>
            ) : (
                <Hero title={t('Ready for work?')} subtitle={t('Check in where you park. You get requests near you until you check out.')} colors={[C.quietFill, C.quietFill]} />
            )}
            {!home.on_duty && mine.length > 1 ? (
                <View style={{ gap: 8 }}>
                    <Muted>{t('Which vehicle is with you?')}</Muted>
                    {mine.map((v) => {
                        const on = v.id === chosen?.id;
                        return (
                            <Pressable key={v.id} onPress={() => setVehicle(v.id)} accessibilityRole="radio" accessibilityState={{ selected: on }} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12, borderRadius: 16, borderWidth: 1.5, borderColor: on ? theme.primary : border, backgroundColor: on ? `${theme.primary}10` : 'transparent' }}>
                                <Ionicons name={on ? 'radio-button-on' : 'radio-button-off'} size={20} color={on ? theme.primary : theme.textDark} />
                                <Plate text={v.registration} />
                                <Text numberOfLines={1} style={{ flex: 1, color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5 }}>{[makeModel(v), tonnes(v.tonnage)].filter(Boolean).join(' · ')}</Text>
                            </Pressable>
                        );
                    })}
                </View>
            ) : null}
            {failure ? <LocationNotice compact failure={failure} onRetry={() => void checkIn()} /> : null}
            {err ? <Banner tone="danger" text={err} action={/token/i.test(err) ? { label: t('Buy tokens'), onPress: () => setTokens('buy') } : undefined} /> : null}
            {!mine.length ? (
                <Banner tone="warning" text={t('None of your vehicles is approved and on the road.')} />
            ) : home.on_duty ? (
                <SheetButton label={t('Check out of work')} variant="secondary" icon="moon-outline" loading={busy} loadingLabel={t('Saving…')} disabled={home.busy} onPress={() => void checkOut()} />
            ) : (
                <SheetButton label={t('Check in to work')} icon="power" loading={busy} loadingLabel={t('Checking in…')} disabled={!!home.blocked} onPress={() => void checkIn()} />
            )}
            {home.on_duty ? <Muted center>{t('Customers see how far you are. Your place on the map moves only while this page is open.')}</Muted> : null}

            {home.jobs.length ? (
                <Section title={t('My jobs')}>
                    <Card padded={false}>
                        {home.jobs.map((r, i) => (
                            <JobRow key={r.id} r={r} first={!i} onPress={() => onOpen(r.id)} />
                        ))}
                    </Card>
                </Section>
            ) : null}
            {home.on_duty || now.length ? (
                <Section title={t('Needed now, near you')}>
                    {now.length ? rows(now) : <Empty icon="radio-outline" title={t('Nothing near you yet')} text={home.busy ? t('Finish your job to see these.') : t("Keep notifications on. We'll tell you when someone posts.")} />}
                </Section>
            ) : null}
            {later.length ? <Section title={t('For another day')}>{rows(later)}</Section> : null}

            {tk ? (
                <Section title={t('My tokens')} hint={t('A job with this vehicle takes {n} tokens, once, when a customer picks you. Quoting is free and the price is all yours.', { n: tk.per_job })} action={{ label: t('History'), onPress: () => setTokens('history') }}>
                    <Card>
                        <KV label={t('Balance')} value={t('{n} tokens', { n: tk.balance })} strong />
                        {tk.free ? <Banner tone="success" icon="gift-outline" text={t('Check in to get your {n} free tokens. They last {days} days.', { n: tk.free, days: tk.expiry?.days ?? 30 })} /> : tk.enough ? <Muted>{t('Enough for {n} jobs.', { n: tk.jobs_left })}</Muted> : <Banner tone="warning" text={t('Buy tokens to get jobs.')} />}
                        <TokenExpiryLine expiry={tk.expiry} />
                        <SheetButton label={t('Buy tokens')} variant={tk.enough || tk.free ? 'secondary' : 'primary'} icon="flash-outline" onPress={() => setTokens('buy')} />
                    </Card>
                </Section>
            ) : null}
            <StatGrid>
                <Stat label={t('Jobs done')} value={String(home.done)} icon="checkmark-done-outline" tone="success" />
                <Stat label={t('Rating')} value={home.rating ? `★ ${home.rating}` : '—'} icon="star-outline" tone="warning" />
            </StatGrid>
            {home.past.length ? (
                <Section title={t('Past jobs')}>
                    <Card padded={false}>
                        {home.past.map((r, i) => (
                            <JobRow key={r.id} r={r} first={!i} onPress={() => onOpen(r.id)} />
                        ))}
                    </Card>
                </Section>
            ) : null}
            <BuyJobTokens
                visible={tokens === 'buy'}
                need={tk ? Math.max(0, tk.per_job - Number(tk.balance)) || tk.per_job : undefined}
                onClose={() => setTokens('')}
                onBought={() => {
                    setErr('');
                    void load();
                }}
            />
            <TokenHistory visible={tokens === 'history'} onClose={() => setTokens('')} />
        </View>
    );
}
