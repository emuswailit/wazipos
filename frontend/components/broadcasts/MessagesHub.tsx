// components/broadcasts/MessagesHub.tsx
//
// Messages, for everyone: what the businesses you follow (and the business you work in) send you.
//   Inbox      newest first, unread in bold; search; "Unread" filter; mark all read.
//              Opens live when a new message arrives (ws/notifications/alerts "inbox" event).
//   Message    (?message=<id>, also where a notification opens) the whole message: picture,
//              description, products with prices, the business's button, and Stop / Report / Remove.
//   Following  (?tab=following) businesses you follow and how each may reach you (app / SMS /
//              email): change it or unfollow. Find businesses to follow.
// Stopping is always one tap: here, on the business's page, or from the link in any email.

import { C } from '@/utils/looks';
import broadcastsApi, { errorOf, isOk, type Business, type FollowState, type InboxItem, type InboxMessage } from '@/api/broadcastsApi';
import { useAlert } from '@/components/common/AlertProvider';
import { EmptyState, SearchField, SegmentedControl, useListTokens } from '@/components/common/listScreen';
import { toast } from '@/components/common/Toast';
import { InlineNotice, PosHeader, SoftButton } from '@/components/ui/pos';
import { onLiveAlert } from '@/hooks/useLiveAlerts';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { Inbox as InboxIcon } from 'lucide-react-native';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Image, Linking, Pressable, RefreshControl, ScrollView, Text, useWindowDimensions, View } from 'react-native';

import FollowButton, { FollowSheet } from './FollowButton';
import { t as tx } from '@/utils/i18n';

type Tab = 'inbox' | 'following';

export function when(iso?: string | null) {
    if (!iso) return '';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    const now = new Date();
    const sameDay = d.toDateString() === now.toDateString();
    if (sameDay) return d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
    const days = (now.getTime() - d.getTime()) / 86400000;
    if (days < 6) return d.toLocaleDateString(undefined, { weekday: 'short', hour: '2-digit', minute: '2-digit' });
    return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric' });
}

export function BusinessAvatar({ business, size = 40 }: { business: Business; size?: number }) {
    const { theme } = useListTokens();
    if (business.logo) return <Image source={{ uri: business.logo }} style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: theme.background }} />;
    const initials = business.title.split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? '').join('');
    return (
        <View style={{ width: size, height: size, borderRadius: size / 2, alignItems: 'center', justifyContent: 'center', backgroundColor: `${theme.primary}1f` }}>
            <Text style={{ color: theme.primary, fontFamily: theme.font.bold, fontSize: size * 0.36 }}>{initials || '•'}</Text>
        </View>
    );
}

export default function MessagesHub() {
    const params = useLocalSearchParams<{ tab?: string; message?: string }>();
    const router = useRouter();
    const tab: Tab = params.tab === 'following' ? 'following' : 'inbox';
    const messageId = typeof params.message === 'string' && params.message ? params.message : null;

    const setTab = (t: Tab) => router.setParams({ tab: t, message: undefined } as any);
    if (messageId) return <MessageView id={messageId} onBack={() => router.setParams({ message: undefined } as any)} />;
    return (
        <ScrollShell>
            <PosHeader icon={InboxIcon} title={tx('Messages')} subtitle={tx('News and offers from businesses you follow, and messages from where you work')} />
            <SegmentedControl
                options={[
                    { key: 'inbox', label: tx('Inbox') },
                    { key: 'following', label: tx('Following') },
                ]}
                value={tab}
                onChange={(k) => setTab(k as Tab)}
                variant="mobile"
            />
            {tab === 'inbox' ? <InboxList onOpen={(id) => router.setParams({ message: id } as any)} /> : <FollowingList />}
        </ScrollShell>
    );
}

function ScrollShell({ children, onRefresh, refreshing }: { children: React.ReactNode; onRefresh?: () => void; refreshing?: boolean }) {
    const { theme } = useListTokens();
    return (
        <ScrollView
            style={{ flex: 1, backgroundColor: theme.background }}
            contentContainerStyle={{ padding: 14, gap: 12, maxWidth: 820, width: '100%', alignSelf: 'center', paddingBottom: 40 }}
            refreshControl={onRefresh ? <RefreshControl refreshing={!!refreshing} onRefresh={onRefresh} /> : undefined}
            keyboardShouldPersistTaps="handled"
        >
            {children}
        </ScrollView>
    );
}

/* ------------------------------------------------------------------ inbox */

function InboxList({ onOpen }: { onOpen: (id: string) => void }) {
    const { theme, border } = useListTokens();
    const [items, setItems] = useState<InboxItem[]>([]);
    const [unread, setUnread] = useState(0);
    const [page, setPage] = useState(1);
    const [hasMore, setHasMore] = useState(false);
    const [onlyUnread, setOnlyUnread] = useState(false);
    const [q, setQ] = useState('');
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const query = useRef({ q, onlyUnread });
    query.current = { q, onlyUnread };

    const load = useCallback(async (p = 1) => {
        setLoading(true);
        setError(null);
        try {
            const res: any = await broadcastsApi.inbox({ page: p, unread: query.current.onlyUnread, q: query.current.q.trim() || undefined });
            if (isOk(res)) {
                const box = res.data.inbox;
                setItems((old) => (p === 1 ? box.messages : [...old, ...box.messages]));
                setHasMore(!!box.has_more);
                setUnread(box.unread || 0);
                setPage(p);
            } else setError(errorOf(res, tx("Could not load your messages.")));
        } catch (e: any) {
            setError(e?.message || tx('Could not reach the server.'));
        } finally {
            setLoading(false);
        }
    }, []);

    useFocusEffect(
        useCallback(() => {
            void load(1);
        }, [load]),
    );
    // Search / filter: reload after typing stops.
    useEffect(() => {
        const t = setTimeout(() => void load(1), 350);
        return () => clearTimeout(t);
    }, [q, onlyUnread, load]);
    // A new message arrived while this is open.
    useEffect(() => onLiveAlert((a) => (a.data?.type === 'broadcast' ? void load(1) : undefined)), [load]);

    const markAll = async () => {
        const res: any = await broadcastsApi.markRead('all');
        if (isOk(res)) {
            setItems((l) => l.map((m) => ({ ...m, read: true })));
            setUnread(0);
        } else toast.fromResponse(res, tx("Could not mark them read."));
    };

    return (
        <View style={{ gap: 10 }}>
            <SearchField value={q} onChangeText={setQ} placeholder={tx('Message or business')} variant="mobile" />
            <View className="flex-row items-center" style={{ gap: 8, flexWrap: 'wrap' }}>
                {(['all', 'unread'] as const).map((k) => {
                    const on = (k === 'unread') === onlyUnread;
                    return (
                        <Pressable
                            key={k}
                            onPress={() => setOnlyUnread(k === 'unread')}
                            style={{ paddingHorizontal: 12, height: 32, borderRadius: 999, justifyContent: 'center', borderWidth: 1, borderColor: on ? theme.primary : border, backgroundColor: on ? `${theme.primary}14` : 'transparent' }}
                        >
                            <Text style={{ color: on ? theme.primary : theme.textDark, fontFamily: theme.font.semibold, fontSize: 13.5 }}>
                                {k === 'all' ? tx('All') : tx('Unread{value}', { value: unread ? ` (${unread})` : '' })}
                            </Text>
                        </Pressable>
                    );
                })}
                <View style={{ flex: 1 }} />
                {unread ? (
                    <Pressable onPress={() => void markAll()} hitSlop={8}>
                        <Text style={{ color: theme.primary, fontFamily: theme.font.semibold, fontSize: 13.5 }}>{tx('Mark all read')}</Text>
                    </Pressable>
                ) : null}
            </View>
            {error ? <InlineNotice message={error} /> : null}
            {loading && items.length === 0 ? <ActivityIndicator color={theme.primary} style={{ marginTop: 30 }} /> : null}
            {!loading && items.length === 0 && !error ? (
                q.trim() || onlyUnread ? (
                    <EmptyState icon="search-outline" title={tx('Nothing matches')} message={onlyUnread ? tx('No unread messages.') : tx('Try other words.')} />
                ) : (
                    <EmptyState icon="mail-open-outline" title={tx('No messages yet')} message={tx('Follow the shops, salons and restaurants you like (the heart on their page) to get their news and offers here.')} />
                )
            ) : null}
            {items.map((m) => (
                <Pressable
                    key={m.id}
                    onPress={() => onOpen(m.id)}
                    style={{ flexDirection: 'row', gap: 12, padding: 12, borderRadius: 16, borderWidth: 1, borderColor: m.read ? border : `${theme.primary}55`, backgroundColor: m.read ? theme.panel : `${theme.primary}0a` }}
                >
                    <BusinessAvatar business={m.business} />
                    <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                        <View className="flex-row items-center" style={{ gap: 6 }}>
                            <Text numberOfLines={1} style={{ flex: 1, color: theme.textDark, fontFamily: theme.font.semibold, fontSize: 13 }}>
                                {m.business.title}
                                {m.reason === 'STAFF' ? tx(' · work') : ''}
                            </Text>
                            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12.5 }}>{when(m.sent_at)}</Text>
                            {!m.read ? <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: theme.primary }} /> : null}
                        </View>
                        <Text numberOfLines={1} style={{ color: theme.text, fontFamily: m.read ? theme.font.semibold : theme.font.bold, fontSize: 14.5 }}>
                            {m.title}
                        </Text>
                        <Text numberOfLines={2} style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5, lineHeight: 17 }}>
                            {m.snippet}
                        </Text>
                        {m.products_count ? (
                            <Text style={{ color: theme.primary, fontFamily: theme.font.semibold, fontSize: 13, marginTop: 2 }}>{tx('{products_count} product{value}', { products_count: m.products_count, value: m.products_count === 1 ? '' : 's' })}
                            </Text>
                        ) : null}
                    </View>
                    {m.image ? <Image source={{ uri: m.image }} style={{ width: 64, height: 64, borderRadius: 12, backgroundColor: theme.background }} /> : null}
                </Pressable>
            ))}
            {hasMore ? <SoftButton label={loading ? tx('Loading…') : tx('Show older messages')} tone="neutral" onPress={() => void load(page + 1)} disabled={loading} /> : null}
        </View>
    );
}

/* ------------------------------------------------------------------ one message */

function MessageView({ id, onBack }: { id: string; onBack: () => void }) {
    const { theme, border } = useListTokens();
    const { width } = useWindowDimensions();
    const router = useRouter();
    const appAlert = useAlert();
    const [msg, setMsg] = useState<InboxMessage | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [follow, setFollow] = useState<FollowState | null>(null);
    const [sheet, setSheet] = useState(false);

    const load = useCallback(async () => {
        setError(null);
        try {
            const res: any = await broadcastsApi.message(id);
            if (isOk(res)) {
                setMsg(res.data.message);
                setFollow(res.data.message.follow);
            } else setError(errorOf(res, tx("This message is not available.")));
        } catch (e: any) {
            setError(e?.message || tx('Could not reach the server.'));
        }
    }, [id]);
    useEffect(() => {
        void load();
    }, [load]);

    const openLink = () => {
        if (!msg?.link_url) return;
        if (msg.link_url.startsWith('/')) router.push(msg.link_url as any);
        else void Linking.openURL(msg.link_url);
    };
    const remove = async () => {
        const res: any = await broadcastsApi.hide(id);
        if (isOk(res)) {
            toast.success(tx("Removed from your inbox"));
            onBack();
        } else toast.fromResponse(res, tx("Could not remove it."));
    };
    const report = () => {
        const send = async (reason: string) => {
            const res: any = await broadcastsApi.report(id, reason, true);
            if (isOk(res)) {
                toast.success('Reported', tx("Thank you. You won't get more messages from {title}.", { title: msg?.business.title }));
                void load();
            } else toast.fromResponse(res, tx("Could not report it."));
        };
        appAlert(tx("Report this message?"), tx("WaziPOS will look at it, and you'll stop getting messages from {title}.", { title: msg?.business.title }), [
            { text: tx('Cancel'), style: 'cancel' },
            { text: tx('Spam'), onPress: () => void send('Spam') },
            { text: tx('Offensive or a scam'), style: 'destructive', onPress: () => void send('Offensive or a scam') },
        ]);
    };

    const imgW = Math.min(width - 28, 792);
    return (
        <ScrollShell>
            <Pressable onPress={onBack} className="flex-row items-center" style={{ gap: 6, alignSelf: 'flex-start' }} hitSlop={8}>
                <Ionicons name="chevron-back" size={18} color={theme.primary} />
                <Text style={{ color: theme.primary, fontFamily: theme.font.semibold, fontSize: 14.5 }}>{tx('Messages')}</Text>
            </Pressable>
            {error ? <InlineNotice message={error} /> : null}
            {!msg && !error ? <ActivityIndicator color={theme.primary} style={{ marginTop: 30 }} /> : null}
            {msg ? (
                <View style={{ gap: 14 }}>
                    <View className="flex-row items-center" style={{ gap: 10 }}>
                        <BusinessAvatar business={msg.business} size={44} />
                        <View style={{ flex: 1, minWidth: 0 }}>
                            <Text numberOfLines={1} style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15 }}>{msg.business.title}</Text>
                            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>
                                {new Date(msg.sent_at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}
                                {msg.reason === 'STAFF' ? tx(' · to the team') : ''}
                            </Text>
                        </View>
                        {msg.reason === 'FOLLOWER' ? <FollowButton entityId={msg.business.id} entityTitle={msg.business.title} source="message" compact /> : null}
                    </View>

                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 20, lineHeight: 26 }}>{msg.title}</Text>
                    {msg.image ? <Image source={{ uri: msg.image }} resizeMode="cover" style={{ width: imgW, height: Math.round(imgW * 0.62), maxWidth: '100%', borderRadius: 16, backgroundColor: theme.panel }} /> : null}
                    <Text selectable style={{ color: theme.text, fontFamily: theme.font.medium, fontSize: 15, lineHeight: 23 }}>{msg.body}</Text>

                    {msg.products.length ? (
                        <View style={{ gap: 8 }}>
                            <Text style={{ color: theme.textDark, fontFamily: theme.font.bold, fontSize: 12.5, letterSpacing: 0.5, textTransform: 'uppercase' }}>{tx('Products')}</Text>
                            {msg.products.map((p) => (
                                <View key={p.sku} className="flex-row items-center" style={{ gap: 12, padding: 10, borderRadius: 14, borderWidth: 1, borderColor: border, backgroundColor: theme.panel }}>
                                    {p.image ? (
                                        <Image source={{ uri: p.image }} style={{ width: 56, height: 56, borderRadius: 10, backgroundColor: theme.background }} />
                                    ) : (
                                        <View style={{ width: 56, height: 56, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: `${theme.primary}14` }}>
                                            <Ionicons name="pricetag-outline" size={20} color={theme.primary} />
                                        </View>
                                    )}
                                    <View style={{ flex: 1, minWidth: 0 }}>
                                        <Text numberOfLines={2} style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 14 }}>{p.title}</Text>
                                        {p.price ? <Text style={{ color: theme.primary, fontFamily: theme.font.bold, fontSize: 14.5 }}>{tx('KES {price}', { price: Number(p.price).toLocaleString() })}</Text> : null}
                                    </View>
                                </View>
                            ))}
                        </View>
                    ) : null}

                    {msg.link_url ? <SoftButton label={msg.link_label || tx('Open')} onPress={openLink} /> : null}

                    <View style={{ height: 1, backgroundColor: border, marginVertical: 4 }} />
                    {msg.reason === 'FOLLOWER' ? (
                        <View style={{ gap: 10 }}>
                            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5, lineHeight: 18 }}>
                                {follow?.following
                                    ? tx('You get this because you follow {title} ({value}).', { title: msg.business.title, value: [follow.allow_push && 'app', follow.allow_sms && 'SMS', follow.allow_email && 'email'].filter(Boolean).join(', ') || tx('inbox only') })
                                    : tx('You no longer follow {title}: it can\'t send you more messages.', { title: msg.business.title })}
                            </Text>
                            <View className="flex-row" style={{ gap: 10, flexWrap: 'wrap' }}>
                                {follow?.following ? <SoftButton label={tx('Change how it reaches me')} tone="neutral" onPress={() => setSheet(true)} /> : null}
                                {follow?.following ? (
                                    <SoftButton
                                        label={tx('Stop messages')}
                                        tone="neutral"
                                        onPress={() =>
                                            appAlert(tx("Stop messages from {title}?", { title: msg.business.title }), tx("You will unfollow it. Follow it again any time."), [
                                                { text: tx('Keep'), style: 'cancel' },
                                                {
                                                    text: tx('Stop'),
                                                    style: 'destructive',
                                                    onPress: async () => {
                                                        const res: any = await broadcastsApi.unfollow(msg.business.id);
                                                        if (isOk(res)) {
                                                            setFollow(res.data.follow);
                                                            toast.success(tx("Unfollowed {title}", { title: msg.business.title }));
                                                        } else toast.fromResponse(res, 'Could not unfollow.');
                                                    },
                                                },
                                            ])
                                        }
                                    />
                                ) : null}
                            </View>
                        </View>
                    ) : (
                        <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5 }}>{tx('A message to the team from where you work.')}</Text>
                    )}
                    <View className="flex-row" style={{ gap: 18, flexWrap: 'wrap' }}>
                        <Pressable onPress={() => void remove()} hitSlop={8} className="flex-row items-center" style={{ gap: 6 }}>
                            <Ionicons name="trash-outline" size={15} color={theme.textDark} />
                            <Text style={{ color: theme.textDark, fontFamily: theme.font.semibold, fontSize: 13.5 }}>{tx('Remove from inbox')}</Text>
                        </Pressable>
                        {msg.reason === 'FOLLOWER' && !msg.reported ? (
                            <Pressable onPress={report} hitSlop={8} className="flex-row items-center" style={{ gap: 6 }}>
                                <Ionicons name="flag-outline" size={15} color={C.danger} />
                                <Text style={{ color: C.danger, fontFamily: theme.font.semibold, fontSize: 13.5 }}>{tx('Report')}</Text>
                            </Pressable>
                        ) : null}
                        {msg.reported ? <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5 }}>{tx('You reported this message.')}</Text> : null}
                    </View>
                    <FollowSheet visible={sheet} entityId={msg.business.id} entityTitle={msg.business.title} state={follow} source="message" onClose={() => setSheet(false)} onChanged={setFollow} />
                </View>
            ) : null}
        </ScrollShell>
    );
}

/* ------------------------------------------------------------------ following */

function FollowingList() {
    const { theme, border } = useListTokens();
    const [rows, setRows] = useState<FollowState[] | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [editing, setEditing] = useState<FollowState | null>(null);
    const [q, setQ] = useState('');
    const [found, setFound] = useState<Business[] | null>(null);
    const [searching, setSearching] = useState(false);

    const load = useCallback(async () => {
        setError(null);
        try {
            const res: any = await broadcastsApi.myFollows();
            if (isOk(res)) setRows(res.data.follows);
            else setError(errorOf(res, tx("Could not load who you follow.")));
        } catch (e: any) {
            setError(e?.message || tx('Could not reach the server.'));
        }
    }, []);
    useFocusEffect(
        useCallback(() => {
            void load();
        }, [load]),
    );
    useEffect(() => {
        if (!q.trim()) {
            setFound(null);
            return;
        }
        const t = setTimeout(async () => {
            setSearching(true);
            try {
                const res: any = await broadcastsApi.findBusinesses(q.trim());
                setFound(isOk(res) ? res.data.businesses : []);
            } finally {
                setSearching(false);
            }
        }, 350);
        return () => clearTimeout(t);
    }, [q]);

    const channels = (f: FollowState) => [f.allow_push && 'App', f.allow_sms && 'SMS', f.allow_email && 'Email'].filter(Boolean).join(' · ') || tx("Inbox only");

    return (
        <View style={{ gap: 10 }}>
            <SearchField value={q} onChangeText={setQ} placeholder={tx('Business name')} variant="mobile" />
            {searching ? <ActivityIndicator color={theme.primary} /> : null}
            {found ? (
                found.length ? (
                    found.map((b) => (
                        <View key={b.id} className="flex-row items-center" style={{ gap: 12, padding: 12, borderRadius: 16, borderWidth: 1, borderColor: border, backgroundColor: theme.panel }}>
                            <BusinessAvatar business={b} />
                            <View style={{ flex: 1, minWidth: 0 }}>
                                <Text numberOfLines={1} style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{b.title}</Text>
                                {b.town ? <Text numberOfLines={1} style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>{b.town}</Text> : null}
                            </View>
                            <FollowButton entityId={b.id} entityTitle={b.title} source="search" compact />
                        </View>
                    ))
                ) : !searching ? (
                    <EmptyState icon="search-outline" title={tx('No business found')} message={tx('Try its name or town.')} />
                ) : null
            ) : null}

            {!found ? (
                <>
                    {error ? <InlineNotice message={error} /> : null}
                    {rows === null && !error ? <ActivityIndicator color={theme.primary} style={{ marginTop: 30 }} /> : null}
                    {rows && rows.length === 0 ? (
                        <EmptyState icon="heart-outline" title={tx('You don\'t follow any business yet')} message={tx('Search above, or tap the heart on a shop, salon or restaurant page. You choose how each may reach you.')} />
                    ) : null}
                    {rows?.map((f) => (
                        <Pressable
                            key={f.business.id}
                            onPress={() => setEditing(f)}
                            className="flex-row items-center"
                            style={{ gap: 12, padding: 12, borderRadius: 16, borderWidth: 1, borderColor: border, backgroundColor: theme.panel }}
                        >
                            <BusinessAvatar business={f.business} />
                            <View style={{ flex: 1, minWidth: 0 }}>
                                <Text numberOfLines={1} style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{f.business.title}</Text>
                                <Text numberOfLines={1} style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>{channels(f)}</Text>
                            </View>
                            <Ionicons name="heart" size={18} color={C.danger} />
                            <Ionicons name="chevron-forward" size={16} color={theme.textDark} />
                        </Pressable>
                    ))}
                </>
            ) : null}
            {editing ? (
                <FollowSheet
                    visible
                    entityId={editing.business.id}
                    entityTitle={editing.business.title}
                    state={editing}
                    source="following"
                    onClose={() => setEditing(null)}
                    onChanged={() => void load()}
                />
            ) : null}
        </View>
    );
}
