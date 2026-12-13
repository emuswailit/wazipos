// components/jobs/AdminJobConversations.tsx
//
// Admin → Job conversations: every thread between a business and a job seeker, latest first.
// "Flagged" threads are ones where someone typed a phone number, email or chat link (hidden from
// the other side); the thread view shows what was typed, so WaziPOS can follow up on people trying
// to take the talk offline. Each thread opened is logged on the server.

import jobsApi, { type AdminJobThread, type AdminJobThreadRow } from '@/api/jobsApi';
import { AdminSheet, SearchField } from '@/components/common/listScreen';
import { InlineNotice, OfflineNotice, PosHeader, StatusPill } from '@/components/ui/pos';
import { useAuth } from '@/context/AuthContext';
import { useNetworkStatus } from '@/context/NetworkMonitorContext';
import { describeResponse } from '@/utils/apiFeedback';
import { isServerOk } from '@/utils/serverResponse';
import { MessageSquare } from 'lucide-react-native';
import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, Text, View } from 'react-native';

import { Bubble } from './JobConversation';
import { APP_STATUS_META, Badge, fmtDateTime, pointer } from './jobsShared';
import { t as tx } from '@/utils/i18n';

export default function AdminJobConversations() {
    const { theme } = useAuth();
    const { isOnline } = useNetworkStatus();
    const [q, setQ] = useState('');
    const [flagged, setFlagged] = useState(false);
    const [rows, setRows] = useState<AdminJobThreadRow[] | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [refreshing, setRefreshing] = useState(false);
    const [open, setOpen] = useState<string | null>(null);

    const load = useCallback(async () => {
        if (!isOnline) return setError(tx('You\'re offline — connect to see conversations.'));
        try {
            const res: any = await jobsApi.adminThreads({ q: q.trim() || undefined, flagged });
            if (isServerOk(res)) {
                setRows(res.data.threads.threads);
                setError(null);
            } else setError(describeResponse(res, tx("Could not load conversations.")).message);
        } finally {
            setRefreshing(false);
        }
    }, [q, flagged, isOnline]);

    useEffect(() => {
        const t = setTimeout(() => void load(), 300);
        return () => clearTimeout(t);
    }, [load]);

    const chip = (on: boolean, label: string, onPress: () => void) => (
        <Pressable onPress={onPress} style={{ height: 34, paddingHorizontal: 12, borderRadius: 999, borderWidth: 1.5, borderColor: on ? theme.primary : theme.border, backgroundColor: on ? theme.primarySoft : theme.panel, justifyContent: 'center', ...pointer }}>
            <Text style={{ color: on ? theme.primary : theme.text, fontFamily: theme.font.bold, fontSize: 12.5 }}>{label}</Text>
        </Pressable>
    );

    return (
        <View style={{ flex: 1, backgroundColor: theme.background }}>
            <ScrollView
                contentContainerStyle={{ padding: 16, paddingBottom: 40, maxWidth: 1000, width: '100%', alignSelf: 'center', gap: 12 }}
                refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); void load(); }} tintColor={theme.primary} />}
            >
                <PosHeader icon={MessageSquare} title={tx('Job conversations')} subtitle={tx('Businesses and job seekers talking about applications')} />
                {!isOnline ? <OfflineNotice title={tx('Offline')} message={tx('Reading conversations needs a connection.')} /> : null}
                <SearchField variant="mobile" value={q} onChangeText={setQ} placeholder={tx('Search by advert or business')} />
                <View style={{ flexDirection: 'row', gap: 8 }}>
                    {chip(!flagged, 'All', () => setFlagged(false))}
                    {chip(flagged, tx("Flagged (contacts shared)"), () => setFlagged(true))}
                </View>
                {error ? <InlineNotice tone="danger" message={error} /> : null}
                {rows === null && !error ? <ActivityIndicator color={theme.primary} style={{ marginVertical: 30 }} /> : null}
                {rows && !rows.length ? (
                    <Text style={{ color: theme.textMuted, fontFamily: theme.font.medium, textAlign: 'center', paddingVertical: 30 }}>{tx('No conversations')}{flagged ? tx(' flagged') : ''} {tx('yet.')}</Text>
                ) : null}
                {rows?.map((r) => {
                    const meta = APP_STATUS_META[r.status];
                    return (
                        <Pressable key={r.application_id} onPress={() => setOpen(r.application_id)} style={{ backgroundColor: theme.panel, borderRadius: 16, borderWidth: 1, borderColor: r.flagged ? theme.warning : theme.border, padding: 14, gap: 6, ...pointer }}>
                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                                <View style={{ flex: 1, minWidth: 0 }}>
                                    <Text numberOfLines={1} style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14.5 }}>{r.advert}</Text>
                                    <Text numberOfLines={1} style={{ color: theme.textMuted, fontFamily: theme.font.medium, fontSize: 12.5 }}>
                                        {r.entity} ↔ {r.applicant ?? tx('Applicant')}
                                    </Text>
                                </View>
                                <StatusPill tone={meta.tone === 'muted' ? 'info' : meta.tone} label={meta.label} />
                            </View>
                            <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                                <Badge label={`${r.messages} ${r.messages === 1 ? 'line' : 'lines'}`} color={theme.textMuted} />
                                {r.flagged ? <Badge label={tx('{flagged} with contacts', { flagged: r.flagged })} color={theme.warning} /> : null}
                                {r.last ? <Text style={{ color: theme.textMuted, fontFamily: theme.font.medium, fontSize: 12 }}>{tx('Last {dateTime}', { dateTime: fmtDateTime(r.last) })}</Text> : null}
                            </View>
                        </Pressable>
                    );
                })}
            </ScrollView>
            <ThreadSheet applicationId={open} onClose={() => setOpen(null)} />
        </View>
    );
}

function ThreadSheet({ applicationId, onClose }: { applicationId: string | null; onClose: () => void }) {
    const { theme } = useAuth();
    const [thread, setThread] = useState<AdminJobThread | null>(null);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        setThread(null);
        setError(null);
        if (!applicationId) return;
        void (async () => {
            const res: any = await jobsApi.adminThread(applicationId);
            if (isServerOk(res)) setThread(res.data.thread);
            else setError(describeResponse(res, tx("Could not load the conversation.")).message);
        })();
    }, [applicationId]);

    return (
        <AdminSheet visible={!!applicationId} onClose={onClose} title={tx('Conversation')} subtitle={thread ? `${thread.advert} · ${thread.entity}` : undefined} icon="chatbubbles-outline" width={720}>
            <View style={{ gap: 10 }}>
                {error ? <InlineNotice tone="danger" message={error} /> : null}
                {!thread && !error ? <ActivityIndicator color={theme.primary} style={{ marginVertical: 20 }} /> : null}
                {thread ? (
                    <Text style={{ color: theme.textMuted, fontFamily: theme.font.medium, fontSize: 12.5 }}>
                        {thread.entity} ↔ {thread.applicant ?? tx('Applicant')} {tx('· {label} · CV', { label: APP_STATUS_META[thread.status].label })} {thread.cv_unlocked ? tx('opened (tokens paid)') : tx('not opened')}
                    </Text>
                ) : null}
                {thread?.messages.map((m) => <Bubble key={m.id} m={m} mine={m.side === 'EMPLOYER'} showOriginal />)}
            </View>
        </AdminSheet>
    );
}
