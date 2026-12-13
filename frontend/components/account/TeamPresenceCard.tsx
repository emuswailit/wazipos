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
// Hidden for everyone else (the API refuses them).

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
    ONLINE: { label: 'Online', color: '#10b981' },
    IDLE: { label: 'Idle', color: '#f59e0b' },
    AWAY: { label: 'Away', color: '#6366f1' },
    OFFLINE: { label: 'Offline', color: '#94a3b8' },
};

export default function TeamPresenceCard({ style }: { style?: object }) {
    const { theme, cardBorder } = useListTokens();
    const [team, setTeam] = useState<TeamPresence | null>(null);
    const [loading, setLoading] = useState(false);
    const [showAll, setShowAll] = useState(false);
    const denied = useRef(false); // not an admin here: stop asking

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
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12.5, marginTop: 2 }}>{tx('{entity_title} · online = used the app in the last {online_minutes} min', { entity_title: team.entity_title, online_minutes: team.online_minutes })}
                    </Text>
                </View>
                <Button variant="ghost" size="sm" icon="refresh" loading={loading} onPress={() => void load()} accessibilityLabel={tx('Refresh')} />
            </View>

            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                {(Object.keys(STATUS) as TeamMemberPresence['status'][]).map((k) =>
                    team.counts[k] ? (
                        <View key={k} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999, backgroundColor: `${STATUS[k].color}1f` }}>
                            <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: STATUS[k].color }} />
                            <Text style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 12.5 }}>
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
                            <Text style={{ color: st.color, fontFamily: theme.font.semibold, fontSize: 12.5, marginTop: 2 }}>
                                {st.label} — <Text style={{ color: theme.textDark, fontFamily: theme.font.medium }}>{p.reason}</Text>
                            </Text>
                            {p.device || p.shift ? (
                                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12, marginTop: 1 }}>
                                    {[p.device, p.shift?.text].filter(Boolean).join(' · ')}
                                </Text>
                            ) : null}
                        </View>
                    </View>
                );
            })}

            {team.people.length > COLLAPSED ? (
                <Button variant="ghost" size="sm" icon={showAll ? 'chevron-up' : 'chevron-down'} onPress={() => setShowAll((v) => !v)}>
                    {showAll ? tx('Show fewer') : tx('Show all {count}', { count: team.people.length })}
                </Button>
            ) : null}
        </View>
    );
}
