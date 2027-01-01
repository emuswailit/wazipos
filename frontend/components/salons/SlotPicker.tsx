// components/salons/SlotPicker.tsx
//
// Pick services (unless fixed, e.g. when moving a visit), an optional stylist, a
// day and a free start time. Free times come from the server (opening hours,
// how long the chosen services take, chairs and stylists already booked).
// Used by clients booking, staff booking a walk-in, and both when rescheduling.

import salonsApi, { dayLabel, errorText, isoDay, isOk, kes, minutesLabel, timeLabel, type SalonServiceItem, type SalonSettings, type Stylist } from '@/api/salonsApi';
import { SearchField, useListTokens, useTextFilter } from '@/components/common/listScreen';
import { Pressable } from '@/components/common/StablePressable';
import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, ScrollView, Text, View } from 'react-native';

import { Chip, Notice } from './shared';
import { t as tx } from '@/utils/i18n';

export interface SlotChoice {
    services: string[];
    stylist: string | null;
    starts_at: string;
    duration_minutes: number;
    price: string;
}

export default function SlotPicker({
    salon,
    services,
    stylists,
    settings,
    fixedServices,
    initialStylist,
    appointment,
    staff,
    value,
    onChange,
}: {
    salon: string;
    services: SalonServiceItem[];
    stylists: Stylist[];
    settings: SalonSettings;
    /** Moving a visit: the services can't change. */
    fixedServices?: string[];
    initialStylist?: string | null;
    /** Moving this visit: its own time doesn't count as taken. */
    appointment?: string;
    staff?: boolean;
    value: SlotChoice | null;
    onChange: (c: SlotChoice | null) => void;
}) {
    const { theme, border } = useListTokens();
    const [picked, setPicked] = useState<string[]>(fixedServices ?? []);
    const [stylist, setStylist] = useState<string | null>(initialStylist ?? null);
    const [q, setQ] = useState('');
    // Picked services stay visible while searching, so they can be unticked.
    const matching = useTextFilter(services, q, (s) => [s.title, s.category]);
    const shownServices = q.trim() ? services.filter((s) => picked.includes(s.id) || matching.includes(s)) : services;
    const days = useMemo(() => {
        const out: string[] = [];
        const d = new Date();
        const ahead = staff ? 60 : settings.max_days_ahead;
        for (let i = 0; i <= ahead && out.length < 21; i++) {
            const x = new Date(d.getFullYear(), d.getMonth(), d.getDate() + i);
            const mon0 = (x.getDay() + 6) % 7;
            if (settings.open_days.includes(mon0)) out.push(isoDay(x));
        }
        return out;
    }, [settings, staff]);
    const [day, setDay] = useState<string>(days[0] ?? isoDay(new Date()));
    const [slots, setSlots] = useState<{ starts_at: string; ends_at: string }[]>([]);
    const [meta, setMeta] = useState<{ duration: number; price: string }>({ duration: 0, price: '0' });
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        onChange(null);
        if (!picked.length || !day) {
            setSlots([]);
            return;
        }
        let gone = false;
        setLoading(true);
        setError(null);
        salonsApi
            .freeSlots(salon, day, picked, stylist, appointment)
            .then((res: any) => {
                if (gone) return;
                if (isOk(res)) {
                    setSlots(res.data.slots.slots ?? []);
                    setMeta({ duration: res.data.slots.duration_minutes, price: res.data.slots.price });
                } else {
                    setSlots([]);
                    setError(errorText(res, tx("Could not load free times.")));
                }
            })
            .catch(() => !gone && setError(tx('Could not reach the server.')))
            .finally(() => !gone && setLoading(false));
        return () => {
            gone = true;
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [salon, day, picked.join(','), stylist, appointment]);

    const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
    const groups = useMemo(() => {
        const g: Record<string, typeof slots> = { Morning: [], Afternoon: [], Evening: [] };
        for (const s of slots) {
            const h = new Date(s.starts_at).getHours();
            g[h < 12 ? 'Morning' : h < 17 ? 'Afternoon' : 'Evening'].push(s);
        }
        return g;
    }, [slots]);
    const title = (t: string) => <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{t}</Text>;

    // Free times are worked out from the services picked: none listed means nothing to book.
    if (!fixedServices && services.length === 0) {
        return (
            <Notice
                text={staff ? tx('No services yet. Add your services with prices in Services & hours, then book here.') : tx('This business hasn\'t listed its services yet, so there are no times to book.')}
                tone="info"
            />
        );
    }

    return (
        <View style={{ gap: 14 }}>
            {!fixedServices ? (
                <View style={{ gap: 8 }}>
                    {title('1. Services')}
                    <SearchField variant="mobile" value={q} onChangeText={setQ} placeholder={tx('Search services…')} />
                    {q.trim() && !matching.length ? <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 14 }}>{tx('No services match “{q}”.', { q: q.trim() })}</Text> : null}
                    {shownServices.map((s) => {
                        const on = picked.includes(s.id);
                        return (
                            <Pressable
                                key={s.id}
                                onPress={() => toggle(s.id)}
                                style={{ flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12, borderRadius: 14, borderWidth: 1.5, borderColor: on ? theme.primary : border, backgroundColor: on ? `${theme.primary}0d` : theme.panel }}
                            >
                                <Ionicons name={on ? 'checkbox' : 'square-outline'} size={20} color={on ? theme.primary : theme.textDark} />
                                <View style={{ flex: 1 }}>
                                    <Text style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 14 }}>{s.title}</Text>
                                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>
                                        {[s.category, `about ${minutesLabel(s.duration_minutes)}`].filter(Boolean).join(' · ')}
                                    </Text>
                                </View>
                                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{kes(s.price)}</Text>
                            </Pressable>
                        );
                    })}
                </View>
            ) : null}

            {stylists.length ? (
                <View style={{ gap: 8 }}>
                    {title(tx("{value}Who would you like?", { value: fixedServices ? '' : '2. ' }))}
                    <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                        <Chip label={tx('Anyone free')} icon="people-outline" active={!stylist} onPress={() => setStylist(null)} />
                        {stylists.map((s) => (
                            <Chip key={s.id} label={s.name} icon="person-outline" active={stylist === s.id} onPress={() => setStylist(s.id)} />
                        ))}
                    </View>
                </View>
            ) : null}

            <View style={{ gap: 8 }}>
                {title('Day')}
                {days.length === 0 ? <Notice text={tx('This business hasn\'t set the days it opens yet.')} tone="info" /> : null}
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
                    {days.map((d) => (
                        <Chip key={d} label={d === isoDay(new Date()) ? tx('Today') : dayLabel(`${d}T12:00:00`)} active={day === d} onPress={() => setDay(d)} />
                    ))}
                </ScrollView>
            </View>

            <View style={{ gap: 8 }}>
                {title('Time')}
                {!picked.length ? <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 14 }}>{tx('Tick a service above — its free times show here.')}</Text> : null}
                {loading ? <ActivityIndicator color={theme.primary} /> : null}
                {error ? <Notice text={error} /> : null}
                {!loading && picked.length && !error && slots.length === 0 ? <Notice text={tx('No free times that day — try another day, or anyone free.')} tone="info" /> : null}
                {!loading
                    ? Object.entries(groups).map(([label, list]) =>
                          list.length ? (
                              <View key={label} style={{ gap: 6 }}>
                                  <Text style={{ color: theme.textDark, fontFamily: theme.font.semibold, fontSize: 13 }}>{label}</Text>
                                  <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                                      {list.map((s) => (
                                          <Chip
                                              key={s.starts_at}
                                              label={timeLabel(s.starts_at)}
                                              active={value?.starts_at === s.starts_at}
                                              onPress={() => onChange({ services: picked, stylist, starts_at: s.starts_at, duration_minutes: meta.duration, price: meta.price })}
                                          />
                                      ))}
                                  </View>
                              </View>
                          ) : null,
                      )
                    : null}
                {picked.length && meta.duration ? (
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5 }}>
                        {tx('Takes about {minutesLabel} · {price}', { minutesLabel: minutesLabel(meta.duration), price: kes(meta.price) })}
                    </Text>
                ) : null}
            </View>
        </View>
    );
}
