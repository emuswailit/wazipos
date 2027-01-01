// components/jobs/JobConversation.tsx
//
// The conversation about one job application, shared by the business (Hiring) and the job seeker
// (My applications). Every talk about the job happens here and WaziPOS can see it
// (backend employees/job_talk.py): phone numbers, emails and chat links typed in are hidden from the
// other side, and status changes show as WaziPOS lines, so nobody needs to move the talk offline.

import jobsApi, { type JobMessage, type JobThread } from '@/api/jobsApi';
import { CustomTextField } from '@/components/common/CustomTextField';
import { InlineNotice, SoftButton } from '@/components/ui/pos';
import { useAuth } from '@/context/AuthContext';
import { useNetworkStatus } from '@/context/NetworkMonitorContext';
import { describeResponse } from '@/utils/apiFeedback';
import { isServerOk } from '@/utils/serverResponse';
import { ShieldCheck } from 'lucide-react-native';
import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';

import { fmtDateTime } from './jobsShared';
import { t as tx } from '@/utils/i18n';

export function JobConversation({ applicationId, onRead, refreshKey }: { applicationId: string; onRead?: () => void; refreshKey?: unknown }) {
    const { theme } = useAuth();
    const { isOnline } = useNetworkStatus();
    const [thread, setThread] = useState<JobThread | null>(null);
    const [loading, setLoading] = useState(true);
    const [text, setText] = useState('');
    const [sending, setSending] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [hidden, setHidden] = useState(false);

    const load = useCallback(async () => {
        if (!isOnline) {
            setLoading(false);
            return setError(tx('You\'re offline — connect to see the conversation.'));
        }
        setLoading(true);
        try {
            const res: any = await jobsApi.thread(applicationId);
            if (isServerOk(res)) {
                setThread(res.data.thread);
                setError(null);
                onRead?.();
            } else setError(describeResponse(res, tx("Could not load the conversation.")).message);
        } finally {
            setLoading(false);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [applicationId, isOnline]);

    useEffect(() => {
        void load();
    }, [load, refreshKey]);

    const send = async () => {
        const body = text.trim();
        if (!body) return;
        if (!isOnline) return setError(tx('You\'re offline — connect to send.'));
        setSending(true);
        setError(null);
        try {
            const res: any = await jobsApi.sendMessage(applicationId, body);
            if (isServerOk(res)) {
                const sent = res.data.sent;
                setThread((t) => (t ? { ...t, messages: [...t.messages, sent.message] } : t));
                setHidden(!!sent.contacts_hidden);
                setText('');
            } else setError(describeResponse(res, tx("Not sent.")).message);
        } finally {
            setSending(false);
        }
    };

    return (
        <View style={{ gap: 10, padding: 12, borderRadius: 14, borderWidth: 1, borderColor: theme.border }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <ShieldCheck size={15} color={theme.primary} strokeWidth={2.3} />
                <Text style={{ flex: 1, color: theme.text, fontFamily: theme.font.bold, fontSize: 14.5 }}>{tx('Conversation')}</Text>
            </View>
            <Text style={{ color: theme.textMuted, fontFamily: theme.font.medium, fontSize: 13 }}>
                {thread?.notice ?? tx('Keep every talk about this job on WaziPOS. WaziPOS can see these messages; phone numbers, emails and chat links are hidden.')}
            </Text>

            {loading && !thread ? <ActivityIndicator color={theme.primary} /> : null}
            {thread && !thread.messages.length ? (
                <Text style={{ color: theme.textMuted, fontFamily: theme.font.medium, fontSize: 13.5 }}>{tx('No messages yet.')}</Text>
            ) : null}
            {thread?.messages.map((m) => <Bubble key={m.id} m={m} mine={m.side === thread.me} />)}

            {hidden ? <InlineNotice tone="warning" message={tx('A phone number, email or link in your message was hidden. Talk here instead — it keeps a record for both of you.')} /> : null}
            {error ? <InlineNotice tone="danger" message={error} /> : null}

            {thread?.can_write ? (
                <View style={{ gap: 8 }}>
                    <CustomTextField label={tx('Message')} value={text} onChangeText={setText} multiline numberOfLines={2} placeholder={tx('Write a message')} />
                    <SoftButton label={sending ? tx('Sending…') : tx('Send')} tone="primary" onPress={() => void send()} disabled={sending || !text.trim()} />
                </View>
            ) : thread ? (
                <Text style={{ color: theme.textMuted, fontFamily: theme.font.medium, fontSize: 13 }}>{tx('This application is closed, so the conversation is read-only.')}</Text>
            ) : null}
        </View>
    );
}

export function Bubble({ m, mine, showOriginal }: { m: JobMessage; mine: boolean; showOriginal?: boolean }) {
    const { theme } = useAuth();
    if (m.side === 'SYSTEM') {
        return (
            <View style={{ alignItems: 'center' }}>
                <Text style={{ color: theme.textMuted, fontFamily: theme.font.semibold, fontSize: 13, textAlign: 'center' }}>
                    {m.body} · {fmtDateTime(m.created)}
                </Text>
            </View>
        );
    }
    return (
        <View style={{ alignItems: mine ? 'flex-end' : 'flex-start' }}>
            <View
                style={{
                    maxWidth: '85%',
                    paddingVertical: 8,
                    paddingHorizontal: 11,
                    borderRadius: 14,
                    backgroundColor: mine ? theme.primarySoft : theme.surfaceAlt,
                    gap: 3,
                }}
            >
                <Text style={{ color: theme.textMuted, fontFamily: theme.font.semibold, fontSize: 12.5 }}>
                    {m.sender ?? (m.side === 'EMPLOYER' ? tx('Business') : tx('Applicant'))} · {fmtDateTime(m.created)}
                </Text>
                <Text style={{ color: theme.text, fontFamily: theme.font.regular, fontSize: 14.5, lineHeight: 19 }}>{m.body}</Text>
                {showOriginal && m.original_body ? (
                    <Text style={{ color: theme.danger, fontFamily: theme.font.medium, fontSize: 13 }}>{tx('As typed: {original_body}', { original_body: m.original_body })}</Text>
                ) : m.contacts_hidden ? (
                    <Text style={{ color: theme.warning, fontFamily: theme.font.medium, fontSize: 12.5 }}>{tx('Contacts hidden')}</Text>
                ) : null}
            </View>
        </View>
    );
}
