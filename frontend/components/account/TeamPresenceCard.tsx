// components/account/TeamPresenceCard.tsx
//
// For a business's owner and admins: everyone working in the business and whether
// they're signed in right now (backend authentication/utils/sessions.team_presence):
//   Online   used the app in the last few minutes
//   Idle     signed in, but nothing for a while
//   Away     signed in, but working in another business
//   Offline  with the reason: signed out at…, signed in on another device, sign-in
//            expired, deactivated, never signed in…
// plus each person's device and shop-guard shift. Refreshes every minute.
// Also where the admin picks the shop desktop: a WaziPOS desktop app someone is signed in on
// becomes a device that works offline and keeps cash sales when tokens run out
// (backend billing.services.can_work_offline); every other staff device works only online.
// Hidden for everyone else (the API refuses them).

import { C } from '@/utils/looks';
import sessionsApi, { type TeamMemberPresence, type TeamPresence } from '@/api/sessionsApi';
import { Button } from '@/components/common/Button';
import { useListTokens } from '@/components/common/listScreen';
import { Ionicons } from '@expo/vector-icons';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { t as tx } from '@/utils/i18n';

const ok = (res: any) => res?.ok && res.data?.response_code === 0;
const REFRESH_MS = 60_000;
const COLLAPSED = 6;

const STATUS: Record<TeamMemberPresence['status'], { label: string; color: string }> = {
    ONLINE: { label: 'Online', get color() { return C.strong; } },
    IDLE: { label: 'Idle', get color() { return C.quiet; } },
    AWAY: { label: 'Away', get color() { return C.strong; } },
    OFFLINE: { label: 'Offline', get color() { return C.subtle; } },
};

export default function TeamPresenceCard({ style }: { style?: object }) {
    const { theme, cardBorder } = useListTokens();
    const [team, setTeam] = useState<TeamPresence | null>(null);
    const [loading, setLoading] = useState(false);
    const [showAll, setShowAll] = useState(false);
    const denied = useRef(false); // not an admin here: stop asking
    const [busy, setBusy] = useState<string | null>(null);
    const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);

    const shopAction = useCallback(async (key: string, call: () => Promise<any>) => {
        setBusy(key);
        setNote(null);
        const res: any = await call().catch(() => null);
        setBusy(null);
        if (ok(res)) {
            setTeam(res.data.team);
            setNote({ ok: true, text: res.data.response_message || tx('Done') });
        } else {
            const errs = res?.data?.errors;
            setNote({ ok: false, text: (Array.isArray(errs) ? errs.join(' ') : '') || res?.data?.response_message || res?.data?.detail || tx('That didn’t work. Please try again.') });
        }
    }, []);

    const load = useCallback(async () => {
        if (denied.current) return;
        setLoading(true);
        const res: any = await sessionsApi.getTeamPresence().catch(() => null);
        setLoading(false);
        if (ok(res)) setTeam(res.data.team);
        else if (res?.status === 403 || res?.status === 400) denied.current = true;
    }, []);

    useEffect(() => {
        void load();
        const t = setInterval(() => void load(), REFRESH_MS);
        return () => clearInterval(t);
    }, [load]);

    if (!team || team.people.length === 0) return null; // not an admin of a business, or nobody yet

    const people = showAll ? team.people : team.people.slice(0, COLLAPSED);

    return (
        <View style={[{ marginTop: 16, padding: 16, borderRadius: 16, borderWidth: 1, gap: 14, borderColor: cardBorder, backgroundColor: theme.panel }, style]}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <Ionicons name="people-outline" size={20} color={theme.primary} />
                <View style={{ flex: 1 }}>
                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15.5 }}>{tx('Team — who’s signed in')}</Text>
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5, marginTop: 2 }}>{tx('{entity_title} · online = used the app in the last {online_minutes} min', { entity_title: team.entity_title, online_minutes: team.online_minutes })}
                    </Text>
                </View>
                <Button variant="ghost" size="sm" icon="refresh" fullWidth={false} loading={loading} onPress={() => void load()} accessibilityLabel={tx('Refresh')} />
            </View>

            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                {(Object.keys(STATUS) as TeamMemberPresence['status'][]).map((k) =>
                    team.counts[k] ? (
                        <View key={k} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999, backgroundColor: `${STATUS[k].color}1f` }}>
                            <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: STATUS[k].color }} />
                            <Text style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 13.5 }}>
                                {team.counts[k]} {STATUS[k].label.toLowerCase()}
                            </Text>
                        </View>
                    ) : null
                )}
            </View>

            {people.map((p) => {
                const st = STATUS[p.status];
                return (
                    <View key={p.user} style={{ flexDirection: 'row', gap: 12 }}>
                        <View style={{ width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center', backgroundColor: `${st.color}1f` }}>
                            <Text style={{ color: st.color, fontFamily: theme.font.bold, fontSize: 14 }}>{(p.name || '?').slice(0, 1).toUpperCase()}</Text>
                            <View style={{ position: 'absolute', right: 0, bottom: 0, width: 11, height: 11, borderRadius: 6, borderWidth: 2, borderColor: theme.panel, backgroundColor: st.color }} />
                        </View>
                        <View style={{ flex: 1, minWidth: 0 }}>
                            <Text numberOfLines={1} style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>
                                {p.name}
                                {p.role ? <Text style={{ color: theme.textDark, fontFamily: theme.font.medium }}>  · {p.role}</Text> : null}
                            </Text>
                            <Text style={{ color: st.color, fontFamily: theme.font.semibold, fontSize: 13.5, marginTop: 2 }}>
                                {st.label} — <Text style={{ color: theme.textDark, fontFamily: theme.font.medium }}>{p.reason}</Text>
                            </Text>
                            {p.device || p.shift ? (
                                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13, marginTop: 1 }}>
                                    {[p.device, p.shift?.text].filter(Boolean).join(' · ')}
                                </Text>
                            ) : null}
                            {/* Work stuck on this person's device (backend authentication/utils/unsent_alerts.py). */}
                            {p.unsent?.total ? (
                                <Text style={{ color: theme.warning, fontFamily: theme.font.semibold, fontSize: 13, marginTop: 2 }}>
                                    {tx('Unsent on their device: {what}', { what: p.unsent.items.filter((i) => i.count > 0).map((i) => `${i.count} ${tx(i.label)}`).join(', ') })}
                                    {p.unsent.signed_in ? '' : tx(' (signed out: only they can send it, on that device)')}
                                </Text>
                            ) : null}
                            {p.shop_device ? (
                                <Text style={{ color: theme.primary, fontFamily: theme.font.semibold, fontSize: 13, marginTop: 2 }}>{tx('On the shop desktop')}</Text>
                            ) : p.session && p.source === 'DESKTOP' && p.has_device_id ? (
                                <View style={{ flexDirection: 'row', marginTop: 4 }}>
                                    <Button variant="ghost" size="sm" icon="desktop-outline" fullWidth={false} loading={busy === p.session}
                                        onPress={() => void shopAction(p.session!, () => sessionsApi.approveShopDevice(p.session!))}>
                                        {tx('Make this the shop desktop')}
                                    </Button>
                                </View>
                            ) : null}
                        </View>
                    </View>
                );
            })}

            {/* Shop desktops: besides the admin's own device, the only ones that work offline. */}
            <View style={{ gap: 6 }}>
                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14.5 }}>{tx('Shop desktop')}</Text>
                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>
                    {tx('Staff devices work online. When tokens run out they can only keep cash sales on the device until you buy more. Your own device and the shop desktop can also take cash sales offline or when tokens run out; those are sent once you’re online with tokens.')}
                </Text>
                {(team.shop_devices || []).length === 0 ? (
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>
                        {tx('None yet. Sign in on the shop’s computer with the WaziPOS desktop app, then choose “Make this the shop desktop” next to that person.')}
                    </Text>
                ) : (
                    team.shop_devices.map((d) => (
                        <View key={d.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                            <Ionicons name="desktop-outline" size={16} color={theme.primary} />
                            <Text numberOfLines={1} style={{ flex: 1, color: theme.text, fontFamily: theme.font.medium, fontSize: 13.5 }}>
                                {d.label}{d.approved_by ? tx(' · approved by {name}', { name: d.approved_by }) : ''}
                            </Text>
                            <Button variant="ghost" size="sm" icon="close-circle-outline" fullWidth={false} loading={busy === d.id}
                                onPress={() => void shopAction(d.id, () => sessionsApi.removeShopDevice(d.id))}>
                                {tx('Remove')}
                            </Button>
                        </View>
                    ))
                )}
                {note ? (
                    <Text style={{ color: note.ok ? theme.success : theme.danger, fontFamily: theme.font.semibold, fontSize: 13 }}>{note.text}</Text>
                ) : null}
            </View>

            {team.people.length > COLLAPSED ? (
                <Button variant="ghost" size="sm" icon={showAll ? 'chevron-up' : 'chevron-down'} onPress={() => setShowAll((v) => !v)}>
                    {showAll ? tx('Show fewer') : tx('Show all {count}', { count: team.people.length })}
                </Button>
            ) : null}
        </View>
    );
}
