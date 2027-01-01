// components/broadcasts/BroadcastsConsole.tsx
//
// Broadcasts, for a business's owner and admins: WaziPOS's in-house answer to WhatsApp Business
// broadcast lists (backend broadcasts/services.py).
//   List       every message: drafts, scheduled, sent (with reached / read), not sent; search.
//   Compose    title, description, a picture, up to 6 of the business's products (pictures and
//              prices), an optional button (web link or app page); channels: app notification
//              (inbox + live + phone), SMS (tokens per part per person), email; audience: staff
//              and followers, staff only, followers only, or people picked by name; send now or
//              schedule (up to 90 days ahead). A live estimate shows who it reaches and the SMS cost.
//   Results    who got it, who read it, by which channel; reports; copy it to send again.
// Followers get only the channels they agreed to, and can stop any time (app or email link).
// Phone numbers and emails are never shown to the business.

import { C } from '@/utils/looks';
import broadcastsApi, {
    errorOf,
    isOk,
    STATUS_META,
    type Audience,
    type AudiencePerson,
    type Broadcast,
    type BroadcastDetail,
    type BroadcastHome,
    type BroadcastInput,
    type BroadcastProduct,
    type BroadcastStatus,
    type Estimate,
} from '@/api/broadcastsApi';
import { useAlert } from '@/components/common/AlertProvider';
import { CustomTextField } from '@/components/common/CustomTextField';
import { DateField } from '@/components/common/DateField';
import { pickImage, type PickedImage } from '@/components/common/imagePicker';
import { AdminSheet, ChoiceChips, EmptyState, SearchField, SheetButton, StatChip, useListTokens, useTextFilter } from '@/components/common/listScreen';
import { SwitchField } from '@/components/common/SwitchField';
import { toast } from '@/components/common/Toast';
import { InlineNotice, PosHeader, PrimaryCTA, SoftButton, StatusPill } from '@/components/ui/pos';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from 'expo-router';
import { Megaphone, Plus } from 'lucide-react-native';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Image, Pressable, RefreshControl, ScrollView, Text, View } from 'react-native';

import { when } from './MessagesHub';
import { t as tx, tr } from '@/utils/i18n';

type View_ = { kind: 'list' } | { kind: 'compose'; draft: Broadcast | null } | { kind: 'detail'; id: string };

const AUDIENCES: { value: Audience; label: string; icon: any }[] = [
    { value: 'FOLLOWERS', label: 'Followers', icon: 'heart-outline' },
    { value: 'STAFF', label: 'Staff', icon: 'people-outline' },
    { value: 'ALL', label: 'Staff and followers', icon: 'megaphone-outline' },
    { value: 'SELECTED', label: 'Pick people', icon: 'checkbox-outline' },
];

export default function BroadcastsConsole() {
    const [view, setView] = useState<View_>({ kind: 'list' });
    const [home, setHome] = useState<BroadcastHome | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [loading, setLoading] = useState(true);

    const load = useCallback(async () => {
        setLoading(true);
        setError(null);
        try {
            const res: any = await broadcastsApi.home();
            if (isOk(res)) setHome(res.data.home);
            else setError(errorOf(res, tx("Could not load your broadcasts.")));
        } catch (e: any) {
            setError(e?.message || tx('Could not reach the server.'));
        } finally {
            setLoading(false);
        }
    }, []);
    useFocusEffect(
        useCallback(() => {
            void load();
        }, [load]),
    );

    const back = () => {
        setView({ kind: 'list' });
        void load();
    };
    if (view.kind === 'compose' && home) return <Composer home={home} draft={view.draft} onDone={(id) => (id ? setView({ kind: 'detail', id }) : back())} onCancel={back} />;
    if (view.kind === 'detail' && home) return <Detail id={view.id} onBack={back} onEdit={(b) => setView({ kind: 'compose', draft: b })} onOpen={(id) => setView({ kind: 'detail', id })} />;
    return <ListView home={home} error={error} loading={loading} onRefresh={load} onNew={() => setView({ kind: 'compose', draft: null })} onOpen={(id) => setView({ kind: 'detail', id })} />;
}

function Shell({ children, refreshing, onRefresh }: { children: React.ReactNode; refreshing?: boolean; onRefresh?: () => void }) {
    const { theme } = useListTokens();
    return (
        <ScrollView
            style={{ flex: 1, backgroundColor: theme.background }}
            contentContainerStyle={{ padding: 14, gap: 12, maxWidth: 980, width: '100%', alignSelf: 'center', paddingBottom: 48 }}
            keyboardShouldPersistTaps="handled"
            refreshControl={onRefresh ? <RefreshControl refreshing={!!refreshing} onRefresh={onRefresh} /> : undefined}
        >
            {children}
        </ScrollView>
    );
}

function Card({ children, style }: { children: React.ReactNode; style?: any }) {
    const { theme, border } = useListTokens();
    return <View style={[{ padding: 14, borderRadius: 18, borderWidth: 1, borderColor: border, backgroundColor: theme.panel, gap: 12 }, style]}>{children}</View>;
}

function Label({ children }: { children: React.ReactNode }) {
    const { theme } = useListTokens();
    return <Text style={{ color: theme.textDark, fontFamily: theme.font.bold, fontSize: 12.5, letterSpacing: 0.5, textTransform: 'uppercase' }}>{children}</Text>;
}

function channelsOf(b: Pick<Broadcast, 'send_push' | 'send_sms' | 'send_email'>) {
    return [b.send_push && 'App', b.send_sms && 'SMS', b.send_email && 'Email'].filter(Boolean).join(' · ');
}

/* ------------------------------------------------------------------ list */

const FILTERS: { key: 'ALL' | BroadcastStatus; label: string }[] = [
    { key: 'ALL', label: 'All' },
    { key: 'DRAFT', label: 'Drafts' },
    { key: 'SCHEDULED', label: 'Scheduled' },
    { key: 'SENT', label: 'Sent' },
    { key: 'FAILED', label: 'Not sent' },
];

function ListView({ home, error, loading, onRefresh, onNew, onOpen }: { home: BroadcastHome | null; error: string | null; loading: boolean; onRefresh: () => void; onNew: () => void; onOpen: (id: string) => void }) {
    const { theme, border } = useListTokens();
    const [filter, setFilter] = useState<'ALL' | BroadcastStatus>('ALL');
    const [q, setQ] = useState('');
    const list = useMemo(() => (home?.broadcasts ?? []).filter((b) => filter === 'ALL' || b.status === filter || (filter === 'SENT' && b.status === 'SENDING')), [home, filter]);
    const shown = useTextFilter(list, q, (b) => [b.title, b.body, b.audience_label, b.created_by]);
    const a = home?.audience;

    return (
        <Shell refreshing={loading && !!home} onRefresh={onRefresh}>
            <PosHeader
                icon={Megaphone}
                title={tx('Broadcasts')}
                subtitle={home ? tx('Messages from {title} to your staff and followers', { title: home.business.title }) : tx('Messages to your staff and followers')}
                right={<SoftButton label={tx('New message')} icon={Plus} onPress={onNew} disabled={!home} />}
            />
            {error ? <InlineNotice message={error} /> : null}
            {!home && loading ? <ActivityIndicator color={theme.primary} style={{ marginTop: 30 }} /> : null}
            {home ? (
                <>
                    <View className="flex-row" style={{ gap: 8, flexWrap: 'wrap' }}>
                        <StatChip label={tx('Staff')} value={String(a!.staff)} />
                        <StatChip label={tx('Followers')} value={String(a!.followers)} color={C.danger} />
                        <StatChip label={tx('Allow app')} value={String(a!.followers_push)} />
                        <StatChip label={tx('Allow SMS')} value={String(a!.followers_sms)} />
                        <StatChip label={tx('Allow email')} value={String(a!.followers_email)} />
                        {home.tokens !== null ? <StatChip label={tx('Tokens')} value={Number(home.tokens).toLocaleString()} color={theme.primary} /> : null}
                    </View>
                    {home.demo ? <InlineNotice tone="info" message={tx('Demo business: messages reach the WaziPOS inbox only (no SMS or email, nothing charged).')} /> : null}
                    {a!.followers === 0 ? (
                        <InlineNotice
                            tone="info"
                            message={tx('No followers yet. Customers follow you with the heart on your shop page and choose how you may reach them (app, SMS, email). Ask them to follow you!')}
                        />
                    ) : null}
                    <View className="flex-row" style={{ gap: 8, flexWrap: 'wrap' }}>
                        {FILTERS.map((f) => {
                            const on = f.key === filter;
                            return (
                                <Pressable
                                    key={f.key}
                                    onPress={() => setFilter(f.key)}
                                    style={{ paddingHorizontal: 12, height: 32, borderRadius: 999, justifyContent: 'center', borderWidth: 1, borderColor: on ? theme.primary : border, backgroundColor: on ? `${theme.primary}14` : 'transparent' }}
                                >
                                    <Text style={{ color: on ? theme.primary : theme.textDark, fontFamily: theme.font.semibold, fontSize: 13.5 }}>{tr(f.label)}</Text>
                                </Pressable>
                            );
                        })}
                    </View>
                    {home.broadcasts.length ? <SearchField value={q} onChangeText={setQ} placeholder={tx('Search messages')} variant="mobile" /> : null}
                    {home.broadcasts.length === 0 ? (
                        <EmptyState icon="megaphone-outline" title={tx('No messages yet')} message={tx('Tell your staff and followers about offers, new stock, opening hours and more.')} actionLabel={tx('Write the first one')} onAction={onNew} />
                    ) : shown.length === 0 ? (
                        <EmptyState icon="search-outline" title={tx('Nothing matches')} />
                    ) : null}
                    {shown.map((b) => {
                        const meta = STATUS_META[b.status];
                        const time = b.status === 'SCHEDULED' ? tx("Goes out {value}", { value: when(b.scheduled_for) }) : b.sent_at ? tx("Sent {value}", { value: when(b.sent_at) }) : tx("Saved {value}", { value: when(b.created) });
                        return (
                            <Pressable key={b.id} onPress={() => onOpen(b.id)} style={{ flexDirection: 'row', gap: 12, padding: 12, borderRadius: 16, borderWidth: 1, borderColor: border, backgroundColor: theme.panel }}>
                                {b.image || b.products[0]?.image ? (
                                    <Image source={{ uri: (b.image || b.products[0]?.image)! }} style={{ width: 60, height: 60, borderRadius: 12, backgroundColor: theme.background }} />
                                ) : (
                                    <View style={{ width: 60, height: 60, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: `${theme.primary}14` }}>
                                        <Ionicons name="megaphone-outline" size={22} color={theme.primary} />
                                    </View>
                                )}
                                <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
                                    <View className="flex-row items-center" style={{ gap: 8 }}>
                                        <Text numberOfLines={1} style={{ flex: 1, color: theme.text, fontFamily: theme.font.bold, fontSize: 14.5 }}>{b.title}</Text>
                                        <StatusPill tone={meta.tone} label={meta.label} />
                                    </View>
                                    <Text numberOfLines={1} style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5 }}>
                                        {b.audience_label} · {channelsOf(b)}
                                    </Text>
                                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>
                                        {time}
                                        {b.status === 'SENT' ? tx(' · reached {recipients_count}{value}', { recipients_count: b.recipients_count, value: b.read_count !== undefined ? `, read ${b.read_count}` : '' }) : ''}
                                    </Text>
                                    {b.status === 'FAILED' && b.note ? <Text numberOfLines={2} style={{ color: C.danger, fontFamily: theme.font.medium, fontSize: 13 }}>{b.note}</Text> : null}
                                </View>
                            </Pressable>
                        );
                    })}
                </>
            ) : null}
        </Shell>
    );
}

/* ------------------------------------------------------------------ compose */

const pad = (n: number) => String(n).padStart(2, '0');
const isoDate = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const TIME_RE = /^([01]?\d|2[0-3]):([0-5]\d)$/;

function Composer({ home, draft, onDone, onCancel }: { home: BroadcastHome; draft: Broadcast | null; onDone: (id: string | null) => void; onCancel: () => void }) {
    const { theme, border } = useListTokens();
    const appAlert = useAlert();
    const [title, setTitle] = useState(draft?.title ?? '');
    const [body, setBody] = useState(draft?.body ?? '');
    const [image, setImage] = useState<PickedImage | string | null>(draft?.image ?? null);
    const [products, setProducts] = useState<BroadcastProduct[]>(draft?.products ?? []);
    const [linkUrl, setLinkUrl] = useState(draft?.link_url ?? '');
    const [linkLabel, setLinkLabel] = useState(draft?.link_label ?? '');
    const [push, setPush] = useState(draft ? draft.send_push : true);
    const [sms, setSms] = useState(draft?.send_sms ?? false);
    const [email, setEmail] = useState(draft?.send_email ?? false);
    const [smsText, setSmsText] = useState(draft?.sms_text ?? '');
    const [audience, setAudience] = useState<Audience>(draft?.audience ?? (home.audience.followers ? 'FOLLOWERS' : 'STAFF'));
    const [selected, setSelected] = useState<string[]>(draft?.selected_users ?? []);
    const [mode, setMode] = useState<'now' | 'later'>(draft?.scheduled_for ? 'later' : 'now');
    const initial = draft?.scheduled_for ? new Date(draft.scheduled_for) : new Date(Date.now() + 3600_000);
    const [date, setDate] = useState(isoDate(initial));
    const [time, setTime] = useState(`${pad(initial.getHours())}:${pad(initial.getMinutes())}`);
    const [estimate, setEstimate] = useState<Estimate | null>(null);
    const [busy, setBusy] = useState<'save' | 'send' | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [pickProducts, setPickProducts] = useState(false);
    const [pickPeople, setPickPeople] = useState(false);

    const input = (): BroadcastInput => ({
        id: draft?.id,
        title: title.trim(),
        body: body.trim(),
        send_push: push,
        send_sms: sms,
        send_email: email,
        sms_text: smsText.trim(),
        audience,
        selected_users: audience === 'SELECTED' ? selected : [],
        products: products.map((p) => p.sku),
        link_url: linkUrl.trim(),
        link_label: linkLabel.trim(),
        remove_image: image === null && !!draft?.image,
    });

    // Live estimate: who it reaches and what SMS costs.
    const latest = useRef(0);
    useEffect(() => {
        const n = ++latest.current;
        const t = setTimeout(async () => {
            try {
                const res: any = await broadcastsApi.estimate({ ...input(), title: title.trim() || 'x', body: body.trim() || 'x' });
                if (n === latest.current && isOk(res)) setEstimate(res.data.estimate);
            } catch {
                /* the estimate is a hint; sending re-checks */
            }
        }, 450);
        return () => clearTimeout(t);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [push, sms, email, smsText, audience, selected, title, body]);

    const scheduledIso = (): string | null | 'bad' => {
        if (mode === 'now') return null;
        if (!date || !TIME_RE.test(time.trim())) return 'bad';
        const [h, m] = time.trim().split(':').map(Number);
        const d = new Date(`${date}T00:00:00`);
        if (isNaN(d.getTime())) return 'bad';
        d.setHours(h, m, 0, 0);
        return d.toISOString();
    };

    const save = async (): Promise<Broadcast | null> => {
        setError(null);
        const res: any = await broadcastsApi.save(input(), image && typeof image !== 'string' ? image : null);
        if (isOk(res)) return res.data.broadcast as Broadcast;
        setError(errorOf(res, tx("Could not save the message.")));
        return null;
    };

    const saveDraft = async () => {
        setBusy('save');
        try {
            const b = await save();
            if (b) {
                toast.success(tx("Draft saved"));
                onDone(b.id);
            }
        } catch (e: any) {
            setError(e?.message || tx('Could not reach the server.'));
        } finally {
            setBusy(null);
        }
    };

    const send = async () => {
        const when_ = scheduledIso();
        if (when_ === 'bad') return setError(tx('Pick the day and a time like 18:30.'));
        if (when_ && new Date(when_).getTime() < Date.now() + 60_000) return setError(tx('Pick a time in the future, or send it now.'));
        const est = estimate;
        const cost = est && est.sms && Number(est.sms_tokens) > 0 ? tx(" SMS to {sms} people costs {value} tokens.", { sms: est.sms, value: Number(est.sms_tokens).toLocaleString() }) : '';
        const who = est ? `${est.recipients} ${est.recipients === 1 ? 'person' : 'people'}` : 'your audience';
        const go = async () => {
            setBusy('send');
            try {
                const b = await save();
                if (!b) return;
                const res: any = await broadcastsApi.send(b.id, when_);
                if (isOk(res)) {
                    toast.success(when_ ? 'Scheduled' : tx("Sending now"), when_ ? tx("It goes out {value}.", { value: new Date(when_).toLocaleString() }) : `To ${who}.`);
                    onDone(b.id);
                } else setError(errorOf(res, tx("The message was saved but not sent.")));
            } catch (e: any) {
                setError(e?.message || tx('Could not reach the server.'));
            } finally {
                setBusy(null);
            }
        };
        appAlert(when_ ? tx("Schedule this message?") : tx("Send this message now?"), tx("It goes to {who}.{cost} Sent messages can't be changed or unsent.", { who, cost }), [
            { text: tx('Not yet'), style: 'cancel' },
            { text: when_ ? tx('Schedule') : tx('Send'), onPress: () => void go() },
        ]);
    };

    const choosePicture = async () => {
        const img = await pickImage({ aspect: [16, 10] } as any);
        if (img) setImage(img);
    };
    const previewImage = image ? (typeof image === 'string' ? image : image.uri) : products[0]?.image ?? null;
    const preset = (hoursAhead: number | 'tomorrow9' | 'tonight') => {
        const d = new Date();
        if (hoursAhead === 'tomorrow9') {
            d.setDate(d.getDate() + 1);
            d.setHours(9, 0, 0, 0);
        } else if (hoursAhead === 'tonight') {
            d.setHours(18, 0, 0, 0);
            if (d.getTime() < Date.now() + 120_000) d.setDate(d.getDate() + 1);
        } else d.setTime(Date.now() + hoursAhead * 3600_000);
        setDate(isoDate(d));
        setTime(`${pad(d.getHours())}:${pad(d.getMinutes())}`);
    };

    return (
        <Shell>
            <Pressable onPress={onCancel} className="flex-row items-center" style={{ gap: 6, alignSelf: 'flex-start' }} hitSlop={8}>
                <Ionicons name="chevron-back" size={18} color={theme.primary} />
                <Text style={{ color: theme.primary, fontFamily: theme.font.semibold, fontSize: 14.5 }}>{tx('Broadcasts')}</Text>
            </Pressable>
            <PosHeader icon={Megaphone} title={draft ? tx('Edit message') : tx('New message')} subtitle={tx('From {title}', { title: home.business.title })} />
            {error ? <InlineNotice message={error} /> : null}

            <Card>
                <Label>{tx('Message')}</Label>
                <CustomTextField label={tx('Title')} required value={title} onChangeText={(v) => setTitle(v.slice(0, home.limits.title))} placeholder={tx('e.g. Weekend offer: 20% off all juices')} hint={`${title.length}/${home.limits.title}`} />
                <CustomTextField
                    label={tx('Description')}
                    required
                    value={body}
                    onChangeText={(v) => setBody(v.slice(0, home.limits.body))}
                    placeholder={tx('What\'s new, what it costs, until when…')}
                    multiline
                    numberOfLines={6}
                    hint={`${body.length}/${home.limits.body}`}
                />
                <View style={{ gap: 8 }}>
                    <Label>{tx('Picture')}</Label>
                    {image ? (
                        <View style={{ gap: 8 }}>
                            <Image source={{ uri: typeof image === 'string' ? image : image.uri }} resizeMode="cover" style={{ width: '100%', height: 200, borderRadius: 14, backgroundColor: theme.background }} />
                            <View className="flex-row" style={{ gap: 10 }}>
                                <SoftButton label={tx('Change picture')} tone="neutral" onPress={() => void choosePicture()} />
                                <SoftButton label={tx('Remove')} tone="neutral" onPress={() => setImage(null)} />
                            </View>
                        </View>
                    ) : (
                        <SoftButton label={tx('Add a picture')} tone="neutral" onPress={() => void choosePicture()} />
                    )}
                </View>
                <View style={{ gap: 8 }}>
                    <Label>{tx('Products ({count}/{products})', { count: products.length, products: home.limits.products })}</Label>
                    {products.map((p) => (
                        <View key={p.sku} className="flex-row items-center" style={{ gap: 10, padding: 8, borderRadius: 12, borderWidth: 1, borderColor: border }}>
                            {p.image ? <Image source={{ uri: p.image }} style={{ width: 44, height: 44, borderRadius: 8 }} /> : <Ionicons name="pricetag-outline" size={20} color={theme.primary} />}
                            <View style={{ flex: 1, minWidth: 0 }}>
                                <Text numberOfLines={1} style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 14.5 }}>{p.title}</Text>
                                {p.price ? <Text style={{ color: theme.primary, fontFamily: theme.font.bold, fontSize: 13.5 }}>{tx('KES {price}', { price: Number(p.price).toLocaleString() })}</Text> : null}
                            </View>
                            <Pressable onPress={() => setProducts((l) => l.filter((x) => x.sku !== p.sku))} hitSlop={8}>
                                <Ionicons name="close-circle" size={20} color={theme.textDark} />
                            </Pressable>
                        </View>
                    ))}
                    {products.length < home.limits.products ? <SoftButton label={tx('Add products from your shop')} tone="neutral" onPress={() => setPickProducts(true)} /> : null}
                </View>
                <View style={{ gap: 8 }}>
                    <Label>{tx('Button (optional)')}</Label>
                    <CustomTextField label={tx('Link')} value={linkUrl} onChangeText={setLinkUrl} placeholder={tx('https://… or an app page like /salons')} autoCapitalize="none" />
                    {linkUrl.trim() ? <CustomTextField label={tx('Button text')} value={linkLabel} onChangeText={(v) => setLinkLabel(v.slice(0, 40))} placeholder={tx('e.g. Book now')} /> : null}
                </View>
            </Card>

            <Card>
                <Label>{tx('Send it by')}</Label>
                <SwitchField label={tx('App notification')} hint={tx('Their WaziPOS inbox, live on screen, and a phone notification (free)')} value={push} onChange={setPush} />
                <SwitchField label="SMS" hint={tx("{sms_price} token per SMS part per person; only to followers who allow SMS", { sms_price: home.sms_price })} value={sms} onChange={setSms} />
                {sms ? (
                    <CustomTextField
                        label={tx('SMS text (optional)')}
                        value={smsText}
                        onChangeText={(v) => setSmsText(v.slice(0, 400))}
                        placeholder={tx('Short version for SMS. Blank = the title and description, shortened.')}
                        multiline
                        numberOfLines={3}
                        hint={estimate?.sms_parts ? tx('{count} characters · {sms_parts} SMS part{value} each', { count: estimate.sms_text.length, sms_parts: estimate.sms_parts, value: estimate.sms_parts === 1 ? '' : 's' }) : undefined}
                    />
                ) : null}
                <SwitchField label={tx('Email')} hint={tx('With the picture and products (free); only to people who allow email')} value={email} onChange={setEmail} />
            </Card>

            <Card>
                <ChoiceChips label={tx('Who gets it')} options={AUDIENCES} value={audience} onChange={setAudience} />
                {audience === 'SELECTED' ? (
                    <View className="flex-row items-center" style={{ gap: 10 }}>
                        <Text style={{ flex: 1, color: theme.text, fontFamily: theme.font.semibold, fontSize: 14.5 }}>
                            {selected.length ? tx('{count} {value} picked', { count: selected.length, value: selected.length === 1 ? tx('person') : tx('people') }) : tx('Nobody picked yet')}
                        </Text>
                        <SoftButton label={tx('Pick people')} tone="neutral" onPress={() => setPickPeople(true)} />
                    </View>
                ) : null}
                {estimate ? (
                    <View style={{ gap: 6, padding: 12, borderRadius: 14, backgroundColor: `${theme.primary}0d` }}>
                        <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>
                            {tx('Reaches {recipients}', { recipients: estimate.recipients })} {estimate.recipients === 1 ? tx('person') : tx('people')}
                            {estimate.recipients ? tx(' ({staff} staff, {followers} followers)', { staff: estimate.staff, followers: estimate.followers }) : ''}
                        </Text>
                        <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5, lineHeight: 18 }}>
                            {tx('Inbox {inbox} · App notifications {push} ({push_devices} with the app on a phone)', { inbox: estimate.inbox, push: estimate.push, push_devices: estimate.push_devices })}{sms ? tx(' · SMS {sms}', { sms: estimate.sms }) : ''}
                            {email ? tx(' · Email {email}', { email: estimate.email }) : ''}
                        </Text>
                        {sms && Number(estimate.sms_tokens) > 0 ? (
                            <Text style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 13.5 }}>
                                {tx('SMS cost: {sms_tokens} tokens ({sms} × {sms_parts} part{value})', { sms_tokens: Number(estimate.sms_tokens).toLocaleString(), sms: estimate.sms, sms_parts: estimate.sms_parts, value: estimate.sms_parts === 1 ? '' : 's' })}
                                {home.tokens !== null ? tx(' · you have {tokens}', { tokens: Number(home.tokens).toLocaleString() }) : ''}
                            </Text>
                        ) : null}
                        {estimate.token_problem ? <InlineNotice tone="warning" message={estimate.token_problem} /> : null}
                        {estimate.demo ? <InlineNotice tone="info" message={tx('Demo business: inbox only.')} /> : null}
                        {estimate.recipients === 0 ? <InlineNotice tone="warning" message={tx('Nobody to send it to with these choices.')} /> : null}
                    </View>
                ) : null}
            </Card>

            <Card>
                <Label>{tx('Preview')}</Label>
                <View style={{ flexDirection: 'row', gap: 12, padding: 12, borderRadius: 16, borderWidth: 1, borderColor: `${theme.primary}55`, backgroundColor: `${theme.primary}0a` }}>
                    <View style={{ width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: `${theme.primary}1f` }}>
                        <Text style={{ color: theme.primary, fontFamily: theme.font.bold }}>{home.business.title[0]?.toUpperCase()}</Text>
                    </View>
                    <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                        <Text numberOfLines={1} style={{ color: theme.textDark, fontFamily: theme.font.semibold, fontSize: 13 }}>{home.business.title}</Text>
                        <Text numberOfLines={1} style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14.5 }}>{title.trim() || tx('Your title')}</Text>
                        <Text numberOfLines={2} style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5 }}>{body.trim() || tx('Your description')}</Text>
                    </View>
                    {previewImage ? <Image source={{ uri: previewImage }} style={{ width: 64, height: 64, borderRadius: 12 }} /> : null}
                </View>
                {sms && estimate?.sms_text ? (
                    <View style={{ gap: 4 }}>
                        <Text style={{ color: theme.textDark, fontFamily: theme.font.semibold, fontSize: 13 }}>{tx('SMS')}</Text>
                        <Text style={{ color: theme.text, fontFamily: theme.font.medium, fontSize: 14, padding: 10, borderRadius: 12, backgroundColor: theme.background }}>{estimate.sms_text}</Text>
                    </View>
                ) : null}
            </Card>

            <Card>
                <ChoiceChips
                    label={tx('When')}
                    options={[
                        { value: 'now', label: tx('Send now'), icon: 'paper-plane-outline' },
                        { value: 'later', label: tx('Schedule'), icon: 'time-outline' },
                    ]}
                    value={mode}
                    onChange={(v) => setMode(v as 'now' | 'later')}
                />
                {mode === 'later' ? (
                    <View style={{ gap: 10 }}>
                        <View className="flex-row" style={{ gap: 10, flexWrap: 'wrap' }}>
                            <View style={{ flex: 1, minWidth: 160 }}>
                                <DateField label={tx('Day')} value={date} onChangeText={setDate} />
                            </View>
                            <View style={{ width: 130 }}>
                                <CustomTextField label={tx('Time (24h)')} value={time} onChangeText={(v) => setTime(v.replace(/[^0-9:]/g, '').slice(0, 5))} placeholder="18:30" keyboardType="numbers-and-punctuation" error={time && !TIME_RE.test(time) ? tx('Like 18:30') : undefined} />
                            </View>
                        </View>
                        <View className="flex-row" style={{ gap: 8, flexWrap: 'wrap' }}>
                            {([
                                ['In 1 hour', 1],
                                ['This evening 6 pm', 'tonight'],
                                ['Tomorrow 9 am', 'tomorrow9'],
                            ] as const).map(([label, v]) => (
                                <Pressable key={label} onPress={() => preset(v as any)} style={{ paddingHorizontal: 12, height: 30, borderRadius: 999, justifyContent: 'center', borderWidth: 1, borderColor: border }}>
                                    <Text style={{ color: theme.textDark, fontFamily: theme.font.semibold, fontSize: 13 }}>{label}</Text>
                                </Pressable>
                            ))}
                        </View>
                    </View>
                ) : null}
            </Card>

            <View className="flex-row" style={{ gap: 10, flexWrap: 'wrap' }}>
                <View style={{ flex: 1, minWidth: 160 }}>
                    <SoftButton label={busy === 'save' ? tx('Saving…') : tx('Save draft')} tone="neutral" onPress={() => void saveDraft()} disabled={!!busy} />
                </View>
                <View style={{ flex: 2, minWidth: 200 }}>
                    <PrimaryCTA label={mode === 'later' ? tx('Schedule') : tx('Send now')} loading={busy === 'send'} disabled={!!busy || !title.trim() || !body.trim()} onPress={() => void send()} height={46} />
                </View>
            </View>

            <ProductPicker visible={pickProducts} chosen={products} max={home.limits.products} onClose={() => setPickProducts(false)} onAdd={(p) => setProducts((l) => (l.some((x) => x.sku === p.sku) ? l : [...l, p]))} />
            <PeoplePicker visible={pickPeople} selected={selected} onClose={() => setPickPeople(false)} onChange={setSelected} />
        </Shell>
    );
}

function ProductPicker({ visible, chosen, max, onClose, onAdd }: { visible: boolean; chosen: BroadcastProduct[]; max: number; onClose: () => void; onAdd: (p: BroadcastProduct) => void }) {
    const { theme, border } = useListTokens();
    const [q, setQ] = useState('');
    const [rows, setRows] = useState<BroadcastProduct[] | null>(null);
    useEffect(() => {
        if (!visible) return;
        const t = setTimeout(async () => {
            const res: any = await broadcastsApi.products(q.trim() || undefined).catch(() => null);
            setRows(isOk(res) ? res.data.products : []);
        }, 300);
        return () => clearTimeout(t);
    }, [q, visible]);
    const full = chosen.length >= max;
    return (
        <AdminSheet visible={visible} onClose={onClose} title={tx('Add products')} subtitle={tx('Up to {max}, with their pictures and prices', { max })} icon="pricetag-outline" width={560} footer={<SheetButton label={tx('Done')} onPress={onClose} grow />}>
            <View style={{ gap: 10 }}>
                <SearchField value={q} onChangeText={setQ} placeholder={tx('Search your products')} variant="mobile" />
                {rows === null ? <ActivityIndicator color={theme.primary} /> : null}
                {rows && rows.length === 0 ? <EmptyState icon="pricetag-outline" title={tx('No products found')} message={tx('Products you stock (with a SKU) show here.')} /> : null}
                {rows?.map((p) => {
                    const on = chosen.some((x) => x.sku === p.sku);
                    return (
                        <Pressable
                            key={p.sku}
                            disabled={on || full}
                            onPress={() => onAdd(p)}
                            className="flex-row items-center"
                            style={{ gap: 10, padding: 8, borderRadius: 12, borderWidth: 1, borderColor: on ? theme.primary : border, opacity: !on && full ? 0.5 : 1 }}
                        >
                            {p.image ? <Image source={{ uri: p.image }} style={{ width: 44, height: 44, borderRadius: 8 }} /> : <Ionicons name="pricetag-outline" size={20} color={theme.primary} />}
                            <View style={{ flex: 1, minWidth: 0 }}>
                                <Text numberOfLines={1} style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 14.5 }}>{p.title}</Text>
                                {p.price ? <Text style={{ color: theme.primary, fontFamily: theme.font.bold, fontSize: 13.5 }}>{tx('KES {price}', { price: Number(p.price).toLocaleString() })}</Text> : null}
                            </View>
                            <Ionicons name={on ? 'checkmark-circle' : 'add-circle-outline'} size={22} color={theme.primary} />
                        </Pressable>
                    );
                })}
            </View>
        </AdminSheet>
    );
}

function PeoplePicker({ visible, selected, onClose, onChange }: { visible: boolean; selected: string[]; onClose: () => void; onChange: (ids: string[]) => void }) {
    const { theme, border } = useListTokens();
    const [people, setPeople] = useState<AudiencePerson[] | null>(null);
    const [q, setQ] = useState('');
    const [kind, setKind] = useState<'ALL' | 'STAFF' | 'FOLLOWER'>('ALL');
    useEffect(() => {
        if (!visible || people) return;
        void (async () => {
            const res: any = await broadcastsApi.people().catch(() => null);
            setPeople(isOk(res) ? res.data.people : []);
        })();
    }, [visible, people]);
    const byKind = useMemo(() => (people ?? []).filter((p) => kind === 'ALL' || p.reason === kind), [people, kind]);
    const shown = useTextFilter(byKind, q, (p) => [p.name]);
    const set = new Set(selected);
    const toggle = (id: string) => onChange(set.has(id) ? selected.filter((x) => x !== id) : [...selected, id]);
    const allShown = shown.length > 0 && shown.every((p) => set.has(p.id));
    const toggleAll = () => onChange(allShown ? selected.filter((id) => !shown.some((p) => p.id === id)) : Array.from(new Set([...selected, ...shown.map((p) => p.id)])));
    const tag = (on: boolean, label: string) => (on ? <Text style={{ color: theme.textDark, fontFamily: theme.font.semibold, fontSize: 12.5 }}>{label}</Text> : null);

    return (
        <AdminSheet visible={visible} onClose={onClose} title={tx('Pick people')} subtitle={tx("{length} picked", { length: selected.length })} icon="people-outline" width={560} footer={<SheetButton label={tx('Done')} onPress={onClose} grow />}>
            <View style={{ gap: 10 }}>
                <SearchField value={q} onChangeText={setQ} placeholder={tx('Search by name')} variant="mobile" />
                <View className="flex-row items-center" style={{ gap: 8, flexWrap: 'wrap' }}>
                    {(['ALL', 'STAFF', 'FOLLOWER'] as const).map((k) => {
                        const on = k === kind;
                        return (
                            <Pressable key={k} onPress={() => setKind(k)} style={{ paddingHorizontal: 12, height: 30, borderRadius: 999, justifyContent: 'center', borderWidth: 1, borderColor: on ? theme.primary : border, backgroundColor: on ? `${theme.primary}14` : 'transparent' }}>
                                <Text style={{ color: on ? theme.primary : theme.textDark, fontFamily: theme.font.semibold, fontSize: 13 }}>{k === 'ALL' ? tx('Everyone') : k === 'STAFF' ? tx('Staff') : tx('Followers')}</Text>
                            </Pressable>
                        );
                    })}
                    <View style={{ flex: 1 }} />
                    {shown.length ? (
                        <Pressable onPress={toggleAll} hitSlop={8}>
                            <Text style={{ color: theme.primary, fontFamily: theme.font.semibold, fontSize: 13.5 }}>{allShown ? tx('Clear these') : tx('Pick all shown')}</Text>
                        </Pressable>
                    ) : null}
                </View>
                {people === null ? <ActivityIndicator color={theme.primary} /> : null}
                {people && shown.length === 0 ? <EmptyState icon="people-outline" title={people.length ? tx('Nobody matches') : tx('No staff or followers yet')} /> : null}
                {shown.map((p) => {
                    const on = set.has(p.id);
                    return (
                        <Pressable key={p.id} onPress={() => toggle(p.id)} className="flex-row items-center" style={{ gap: 10, padding: 10, borderRadius: 12, borderWidth: 1, borderColor: on ? theme.primary : border, backgroundColor: on ? `${theme.primary}0d` : 'transparent' }}>
                            <Ionicons name={on ? 'checkbox' : 'square-outline'} size={20} color={on ? theme.primary : theme.textDark} />
                            <View style={{ flex: 1, minWidth: 0 }}>
                                <Text numberOfLines={1} style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 14.5 }}>{p.name}</Text>
                                <View className="flex-row" style={{ gap: 8 }}>
                                    <Text style={{ color: p.reason === 'STAFF' ? theme.primary : C.danger, fontFamily: theme.font.semibold, fontSize: 12.5 }}>{p.reason === 'STAFF' ? tx('Staff') : tx('Follower')}</Text>
                                    {tag(p.push, p.has_app ? 'App' : 'Inbox')}
                                    {tag(p.sms, 'SMS')}
                                    {tag(p.email, 'Email')}
                                </View>
                            </View>
                        </Pressable>
                    );
                })}
            </View>
        </AdminSheet>
    );
}

/* ------------------------------------------------------------------ results */

function Detail({ id, onBack, onEdit, onOpen }: { id: string; onBack: () => void; onEdit: (b: Broadcast) => void; onOpen: (id: string) => void }) {
    const { theme, border } = useListTokens();
    const appAlert = useAlert();
    const [b, setB] = useState<BroadcastDetail | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState<string | null>(null);
    const [q, setQ] = useState('');

    const load = useCallback(async () => {
        setError(null);
        try {
            const res: any = await broadcastsApi.detail(id);
            if (isOk(res)) setB(res.data.broadcast);
            else setError(errorOf(res, tx("Could not load the message.")));
        } catch (e: any) {
            setError(e?.message || tx('Could not reach the server.'));
        }
    }, [id]);
    useEffect(() => {
        void load();
    }, [load]);
    // Sending takes a moment: look again until it's done.
    useEffect(() => {
        if (b?.status !== 'SENDING') return;
        const t = setTimeout(() => void load(), 3000);
        return () => clearTimeout(t);
    }, [b, load]);

    const run = async (key: string, fn: () => Promise<any>, done: string, after?: (res: any) => void) => {
        setBusy(key);
        try {
            const res: any = await fn();
            if (isOk(res)) {
                toast.success(done);
                after ? after(res) : void load();
            } else toast.fromResponse(res, tx("Not done."));
        } finally {
            setBusy(null);
        }
    };
    const deliveries = useTextFilter(b?.deliveries ?? [], q, (d) => [d.name, d.reason]);
    const editable = b && ['DRAFT', 'SCHEDULED', 'FAILED'].includes(b.status);
    const readPct = b && b.recipients_count ? Math.round(((b.read_count ?? 0) / b.recipients_count) * 100) : 0;

    return (
        <Shell refreshing={false} onRefresh={load}>
            <Pressable onPress={onBack} className="flex-row items-center" style={{ gap: 6, alignSelf: 'flex-start' }} hitSlop={8}>
                <Ionicons name="chevron-back" size={18} color={theme.primary} />
                <Text style={{ color: theme.primary, fontFamily: theme.font.semibold, fontSize: 14.5 }}>{tx('Broadcasts')}</Text>
            </Pressable>
            {error ? <InlineNotice message={error} /> : null}
            {!b && !error ? <ActivityIndicator color={theme.primary} style={{ marginTop: 30 }} /> : null}
            {b ? (
                <>
                    <View className="flex-row items-center" style={{ gap: 10 }}>
                        <Text style={{ flex: 1, color: theme.text, fontFamily: theme.font.bold, fontSize: 20 }}>{b.title}</Text>
                        <StatusPill tone={STATUS_META[b.status].tone} label={tr(STATUS_META[b.status].label)} />
                    </View>
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5 }}>
                        {b.audience_label} · {channelsOf(b)}
                        {b.status === 'SCHEDULED' && b.scheduled_for ? tx(' · goes out {value}', { value: new Date(b.scheduled_for).toLocaleString() }) : ''}
                        {b.sent_at ? tx(' · sent {value}{value2}', { value: new Date(b.sent_at).toLocaleString(), value2: b.sent_by ? ` by ${b.sent_by}` : '' }) : ''}
                        {tx(' · written by {created_by}', { created_by: b.created_by })}
                    </Text>
                    {b.status === 'FAILED' && b.note ? <InlineNotice message={b.note} /> : null}
                    {b.status === 'SENDING' ? <InlineNotice tone="info" message={tx('Sending… this page updates by itself.')} /> : null}

                    {b.status === 'SENT' ? (
                        <View className="flex-row" style={{ gap: 8, flexWrap: 'wrap' }}>
                            <StatChip label={tx('Reached')} value={String(b.recipients_count)} />
                            <StatChip label={tx('Read')} value={`${b.read_count ?? 0} (${readPct}%)`} color={theme.primary} />
                            <StatChip label={tx('Phone notifications')} value={String(b.push_count)} />
                            {b.send_sms ? <StatChip label="SMS" value={String(b.sms_count)} /> : null}
                            {b.send_email ? <StatChip label={tx('Emails')} value={String(b.email_count)} /> : null}
                            {Number(b.tokens_charged) > 0 ? <StatChip label={tx('Tokens')} value={Number(b.tokens_charged).toLocaleString()} /> : null}
                            {b.reported_count ? <StatChip label={tx('Reported')} value={String(b.reported_count)} color={C.danger} /> : null}
                        </View>
                    ) : null}
                    {b.estimate ? (
                        <InlineNotice
                            tone={b.estimate.token_problem ? 'warning' : 'info'}
                            message={b.estimate.token_problem || tx('Would reach {recipients} people now{value}.', { recipients: b.estimate.recipients, value: b.send_sms ? ` (SMS ${b.estimate.sms}, ${Number(b.estimate.sms_tokens).toLocaleString()} tokens)` : '' })}
                        />
                    ) : null}

                    <Card>
                        {b.image ? <Image source={{ uri: b.image }} resizeMode="cover" style={{ width: '100%', height: 220, borderRadius: 14 }} /> : null}
                        <Text selectable style={{ color: theme.text, fontFamily: theme.font.medium, fontSize: 14.5, lineHeight: 22 }}>{b.body}</Text>
                        {b.products.map((p) => (
                            <View key={p.sku} className="flex-row items-center" style={{ gap: 10, padding: 8, borderRadius: 12, borderWidth: 1, borderColor: border }}>
                                {p.image ? <Image source={{ uri: p.image }} style={{ width: 44, height: 44, borderRadius: 8 }} /> : <Ionicons name="pricetag-outline" size={20} color={theme.primary} />}
                                <Text numberOfLines={1} style={{ flex: 1, color: theme.text, fontFamily: theme.font.semibold, fontSize: 14.5 }}>{p.title}</Text>
                                {p.price ? <Text style={{ color: theme.primary, fontFamily: theme.font.bold, fontSize: 13.5 }}>{tx('KES {price}', { price: Number(p.price).toLocaleString() })}</Text> : null}
                            </View>
                        ))}
                        {b.link_url ? <Text style={{ color: theme.primary, fontFamily: theme.font.semibold, fontSize: 14 }}>{tx('Button:')} {b.link_label || tx('Open')} → {b.link_url}</Text> : null}
                    </Card>

                    <View className="flex-row" style={{ gap: 10, flexWrap: 'wrap' }}>
                        {editable ? <SoftButton label={tx('Edit')} tone="neutral" onPress={() => onEdit(b)} /> : null}
                        {b.status === 'DRAFT' || b.status === 'FAILED' ? (
                            <SoftButton
                                label={busy === 'send' ? tx('Sending…') : tx('Send now')}
                                disabled={!!busy}
                                onPress={() =>
                                    appAlert(tx("Send this message now?"), b.estimate ? tx("It goes to {recipients} people. Sent messages can't be unsent.", { recipients: b.estimate.recipients }) : tx("Sent messages can't be unsent."), [
                                        { text: tx('Not yet'), style: 'cancel' },
                                        { text: tx('Send'), onPress: () => void run('send', () => broadcastsApi.send(b.id), tx("Sending now")) },
                                    ])
                                }
                            />
                        ) : null}
                        {b.status === 'SCHEDULED' ? <SoftButton label={busy === 'unschedule' ? tx('Working…') : tx('Take off the schedule')} tone="neutral" disabled={!!busy} onPress={() => void run('unschedule', () => broadcastsApi.unschedule(b.id), tx("Back to drafts"))} /> : null}
                        <SoftButton
                            label={busy === 'copy' ? tx('Copying…') : tx('Copy to a new message')}
                            tone="neutral"
                            disabled={!!busy}
                            onPress={() => void run('copy', () => broadcastsApi.copy(b.id), tx("Copied to a new draft"), (res) => onOpen(res.data.broadcast.id))}
                        />
                        {b.status === 'DRAFT' ? (
                            <SoftButton
                                label={tx('Delete draft')}
                                tone="neutral"
                                disabled={!!busy}
                                onPress={() =>
                                    appAlert(tx("Delete this draft?"), undefined, [
                                        { text: tx('Keep'), style: 'cancel' },
                                        { text: tx('Delete'), style: 'destructive', onPress: () => void run('delete', () => broadcastsApi.remove(b.id), tx("Draft deleted"), onBack) },
                                    ])
                                }
                            />
                        ) : null}
                    </View>

                    {b.deliveries.length ? (
                        <Card>
                            <Label>{tx('Who got it ({count})', { count: b.deliveries.length })}</Label>
                            <SearchField value={q} onChangeText={setQ} placeholder={tx('Search by name')} variant="mobile" />
                            {deliveries.length === 0 ? <Text style={{ color: theme.textDark, fontFamily: theme.font.medium }}>{tx('Nobody matches.')}</Text> : null}
                            {deliveries.slice(0, 300).map((d, i) => (
                                <View key={`${d.name}-${i}`} className="flex-row items-center" style={{ gap: 10, paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: border }}>
                                    <Ionicons name={d.read ? 'checkmark-done' : 'checkmark'} size={16} color={d.read ? theme.primary : theme.textDark} />
                                    <Text numberOfLines={1} style={{ flex: 1, color: theme.text, fontFamily: theme.font.semibold, fontSize: 14 }}>{d.name}</Text>
                                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>
                                        {[d.reason === 'STAFF' ? 'Staff' : 'Follower', d.push && 'App', d.sms && 'SMS', d.email && 'Email', d.reported && 'Reported'].filter(Boolean).join(' · ')}
                                    </Text>
                                </View>
                            ))}
                        </Card>
                    ) : null}
                </>
            ) : null}
        </Shell>
    );
}
