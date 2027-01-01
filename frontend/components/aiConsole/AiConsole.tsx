// components/aiConsole/AiConsole.tsx — the WaziPOS AI console (/aiConsole, every user; backend aiconsole/).
//
//   Chats      the person's conversations (rename, delete). A new chat starts with an empty composer.
//   Composer   a question in any language, files attached (images, PDF, Word, Excel, PowerPoint,
//              CSV, text), the tier (Economy / Standard / Advanced) and who pays: "My tokens", or the
//              business's tokens for its owner / admins.
//   Answers    worked out in the background with web search, web pages and code; the page polls and
//              the answer streams in as it's written, with what the AI is doing ("Searching the
//              web…"). Charts and files it makes show inline or download. Each answer shows its cost.
//   Tokens     the person's own balance; "Buy tokens" (BuyTokensSheet) by mobile money from any
//              number, or from their WaziPOS wallet.

import { C } from '@/utils/looks';
import aiConsoleApi, { type ChatView, type ConsoleFile, type ConsoleHome, type ConsoleTier, type ConsoleTurn, type Payer, type PickedFile } from '@/api/aiConsoleApi';
import { useAlert } from '@/components/common/AlertProvider';
import { SegmentedControl, SheetButton, StatChip, useListTokens } from '@/components/common/listScreen';
import { Pressable } from '@/components/common/StablePressable';
import { Card, Muted, Status, useLoad, when } from '@/components/transport/ui';
import { Ionicons } from '@expo/vector-icons';
import * as DocumentPicker from 'expo-document-picker';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Image, Linking, Platform, ScrollView, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { t } from '@/utils/i18n';

import BuyTokensSheet from './BuyTokensSheet';
import { imageUri, saveFile } from './files';





const n = (v: string | number | null | undefined) => Number(v ?? 0) || 0;
const tokens = (v: string | number) => n(v).toLocaleString(undefined, { maximumFractionDigits: 2 });

const SUGGESTIONS = [
    'Write a short CV for a shop attendant job',
    'Explain the new KRA eTIMS rules in simple Swahili',
    'Make a monthly budget spreadsheet for a small duka',
    'What are today’s maize prices in Nairobi?',
    'Draft a WhatsApp message announcing a weekend offer',
    'Turn my notes into a business proposal (attach them)',
];

type Attachment = { key: string; name: string; status: 'UPLOADING' | 'READY' | 'FAILED'; file?: ConsoleFile; error?: string };

export default function AiConsole() {
    const { theme } = useListTokens();
    const { width } = useWindowDimensions();
    const wide = width >= 960;
    const home = useLoad(() => aiConsoleApi.home(), []);
    const [chatId, setChatId] = useState<string | null>(null);
    const [showList, setShowList] = useState(false);
    const [buying, setBuying] = useState(false);
    const h = home.data;

    const open = (id: string | null) => {
        setChatId(id);
        setShowList(false);
    };
    const side = h ? <Chats home={h} chatId={chatId} onOpen={open} onChanged={home.reload} /> : null;

    return (
        <ScrollView
            style={{ flex: 1, backgroundColor: theme.background }}
            contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: 48, maxWidth: 1280, width: '100%', alignSelf: 'center' }}
            keyboardShouldPersistTaps="handled"
        >
            <View className="flex-row items-center" style={{ gap: 10, flexWrap: 'wrap' }}>
                <View style={{ width: 42, height: 42, borderRadius: 13, backgroundColor: C.primary, alignItems: 'center', justifyContent: 'center' }}>
                    <Ionicons name="sparkles" size={21} color="#fff" />
                </View>
                <View style={{ flex: 1, minWidth: 200 }}>
                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 20 }}>{t('WaziPOS AI')}</Text>
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>
                        {t('Ask anything, attach files, search the web, analyse data and make documents. Pay per answer in tokens.')}
                    </Text>
                </View>
                {h ? <SheetButton label={t('Buy tokens')} icon="flash-outline" onPress={() => setBuying(true)} /> : null}
                {!wide && h ? <SheetButton label={showList ? t('Back to chat') : t('My chats')} variant="secondary" onPress={() => setShowList((v) => !v)} /> : null}
            </View>
            <Status error={home.error} loading={home.loading && !h} />
            {h ? (
                <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                    <StatChip label={t('My tokens')} value={tokens(h.balance)} color={n(h.balance) > 0 ? C.strong : C.danger} />
                    {h.business ? <StatChip label={h.business.title} value={tokens(h.business.balance)} /> : null}
                    {h.expiry?.expires_at ? <StatChip label={t('Expire {day}', { day: new Date(h.expiry.expires_at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) })} value={tokens(h.expiry.tokens ?? 0)} /> : null}
                    <StatChip label={t('Spent today')} value={`${tokens(h.spent_today)} / ${tokens(h.daily_cap)}`} />
                </View>
            ) : null}
            {h ? (
                wide ? (
                    <View className="flex-row" style={{ gap: 14, alignItems: 'flex-start' }}>
                        <View style={{ width: 300, gap: 14 }}>{side}</View>
                        <View style={{ flex: 1, minWidth: 0 }}>
                            <Conversation home={h} chatId={chatId} onChat={setChatId} onAnswered={home.reload} onBuy={() => setBuying(true)} />
                        </View>
                    </View>
                ) : showList ? (
                    side
                ) : (
                    <Conversation home={h} chatId={chatId} onChat={setChatId} onAnswered={home.reload} onBuy={() => setBuying(true)} />
                )
            ) : null}
            {h ? <BuyTokensSheet visible={buying} home={h} onClose={() => setBuying(false)} onPaid={home.reload} /> : null}
        </ScrollView>
    );
}

/* ---------------------------------------------------------------- chats */

function Chats({ home, chatId, onOpen, onChanged }: { home: ConsoleHome; chatId: string | null; onOpen: (id: string | null) => void; onChanged: () => void }) {
    const { theme, border, chipBg } = useListTokens();
    const alert = useAlert();
    const remove = (id: string, title: string) =>
        alert(t('Delete chat?'), t('“{title}” and the files in it will be deleted.', { title }), [
            { text: t('Cancel'), style: 'cancel' },
            {
                text: t('Delete'),
                style: 'destructive',
                onPress: async () => {
                    await aiConsoleApi.deleteChat(id).catch(() => null);
                    if (id === chatId) onOpen(null);
                    onChanged();
                },
            },
        ] as any);
    return (
        <Card>
            <SheetButton label={t('New chat')} icon="add" onPress={() => onOpen(null)} />
            {home.chats.length === 0 ? <Muted>{t('Your chats will show here.')}</Muted> : null}
            {home.chats.map((c) => (
                <Pressable
                    key={c.id}
                    onPress={() => onOpen(c.id)}
                    style={{ flexDirection: 'row', alignItems: 'center', gap: 8, padding: 10, borderRadius: 12, borderWidth: 1, borderColor: c.id === chatId ? C.strong : border, backgroundColor: c.id === chatId ? `${C.strong}12` : 'transparent' }}
                >
                    <Ionicons name="chatbubble-ellipses-outline" size={16} color={c.id === chatId ? C.strong : theme.textDark} />
                    <View style={{ flex: 1, minWidth: 0 }}>
                        <Text numberOfLines={1} style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 14 }}>{c.title}</Text>
                        <Text style={{ color: theme.textDark, fontFamily: theme.font.regular, fontSize: 12.5 }}>
                            {t('{turns} answers · {tokens} tokens · {when}', { turns: c.turns, tokens: tokens(c.tokens_charged), when: when(c.updated) })}
                        </Text>
                    </View>
                    <Pressable onPress={() => remove(c.id, c.title)} hitSlop={8} accessibilityLabel={t('Delete chat')} style={{ padding: 4, borderRadius: 8, backgroundColor: chipBg }}>
                        <Ionicons name="trash-outline" size={14} color={theme.textDark} />
                    </Pressable>
                </Pressable>
            ))}
        </Card>
    );
}

/* ---------------------------------------------------------------- one conversation */

function Conversation({
    home,
    chatId,
    onChat,
    onAnswered,
    onBuy,
}: {
    home: ConsoleHome;
    chatId: string | null;
    onChat: (id: string) => void;
    onAnswered: () => void;
    onBuy: () => void;
}) {
    const { theme, border, inputBg } = useListTokens();
    const [view, setView] = useState<ChatView | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [needTokens, setNeedTokens] = useState(false);
    const [text, setText] = useState('');
    const [sending, setSending] = useState(false);
    const [tier, setTier] = useState<ConsoleTier>('STANDARD');
    const [payer, setPayer] = useState<Payer>('USER');
    const [files, setFiles] = useState<Attachment[]>([]);
    const wasPending = useRef(false);

    const load = useCallback(async () => {
        if (!chatId) {
            setView(null);
            return;
        }
        try {
            const v = await aiConsoleApi.chat(chatId);
            setView(v);
            setTier((cur) => (wasPending.current ? cur : v.chat.tier));
            if (wasPending.current && !v.pending) onAnswered();
            wasPending.current = v.pending;
        } catch (e: any) {
            setError(e?.message || t('Could not reach the server.'));
        }
    }, [chatId, onAnswered]);

    useEffect(() => {
        setError(null);
        void load();
    }, [load]);
    useEffect(() => {
        if (!view?.pending) return;
        const tm = setInterval(() => void load(), 1200); // the answer streams in
        return () => clearInterval(tm);
    }, [view?.pending, load]);

    const attach = async () => {
        const res = await DocumentPicker.getDocumentAsync({ multiple: true, copyToCacheDirectory: true }).catch(() => null);
        if (!res || res.canceled) return;
        const room = home.limits.max_files - files.length;
        for (const a of (res.assets ?? []).slice(0, Math.max(room, 0))) {
            const key = `${a.name}-${Date.now()}-${Math.random()}`;
            if ((a.size ?? 0) > home.limits.max_file_mb * 1024 * 1024) {
                setFiles((f) => [...f, { key, name: a.name, status: 'FAILED', error: t('Over {mb} MB', { mb: home.limits.max_file_mb }) }]);
                continue;
            }
            setFiles((f) => [...f, { key, name: a.name, status: 'UPLOADING' }]);
            aiConsoleApi
                .upload({ name: a.name, size: a.size, mimeType: a.mimeType, uri: a.uri, file: (a as any).file } as PickedFile)
                .then((file) => setFiles((f) => f.map((x) => (x.key === key ? { ...x, status: 'READY', file } : x))))
                .catch((e) => setFiles((f) => f.map((x) => (x.key === key ? { ...x, status: 'FAILED', error: e?.message } : x))));
        }
    };

    const uploading = files.some((f) => f.status === 'UPLOADING');
    const ready = files.filter((f) => f.status === 'READY' && f.file).map((f) => f.file!.id);
    const send = async (q?: string) => {
        const question = (q ?? text).trim();
        if ((!question && !ready.length) || sending || uploading) return;
        setSending(true);
        setError(null);
        setNeedTokens(false);
        try {
            const r = await aiConsoleApi.ask(question, tier, payer, chatId, ready);
            setText('');
            setFiles([]);
            wasPending.current = true;
            if (r.chat.id !== chatId) onChat(r.chat.id);
            else await load();
            onAnswered();
        } catch (e: any) {
            setError(e?.message || t('Could not reach the server.'));
            setNeedTokens(!!e?.needTokens);
        } finally {
            setSending(false);
        }
    };

    const turns = view?.turns ?? [];
    const tierInfo = home.tiers.find((x) => x.value === tier);
    const pending = !!view?.pending || !!view?.awaiting;
    return (
        <Card>
            {turns.length === 0 ? (
                <View style={{ gap: 10 }}>
                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 16 }}>{t('What can I help you with?')}</Text>
                    <Muted>{t('Write, research, translate, plan, learn — or attach a photo, PDF, Excel or Word file and ask about it. I can search the web, run calculations and make charts and documents for you to download.')}</Muted>
                    <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                        {SUGGESTIONS.map((s) => (
                            <Pressable key={s} onPress={() => setText(t(s))} style={{ paddingHorizontal: 12, paddingVertical: 8, borderRadius: 999, borderWidth: 1, borderColor: border }}>
                                <Text style={{ color: theme.text, fontFamily: theme.font.medium, fontSize: 13 }}>{t(s)}</Text>
                            </Pressable>
                        ))}
                    </View>
                </View>
            ) : null}
            {turns.map((tu) => (
                <TurnView key={tu.id} turn={tu} onChanged={load} onBuy={onBuy} />
            ))}
            {view?.long ? <Muted>{t('This chat is getting long, so each answer costs more. Start a new chat for a fresh topic.')}</Muted> : null}
            {error ? (
                <View style={{ gap: 6 }}>
                    <Text style={{ color: C.danger, fontFamily: theme.font.medium, fontSize: 13.5 }}>{error}</Text>
                    {needTokens ? <SheetButton label={t('Buy tokens')} icon="flash-outline" variant="secondary" onPress={onBuy} /> : null}
                </View>
            ) : null}

            <View style={{ gap: 8, borderTopWidth: turns.length ? 1 : 0, borderColor: border, paddingTop: turns.length ? 10 : 0 }}>
                <SegmentedControl<ConsoleTier> value={tier} onChange={setTier} options={home.tiers.map((x) => ({ key: x.value, label: t(x.label) }))} />
                {tierInfo ? <Text style={{ color: theme.textDark, fontFamily: theme.font.regular, fontSize: 12.5 }}>{t(tierInfo.hint)}</Text> : null}
                {home.business ? (
                    <View className="flex-row flex-wrap items-center" style={{ gap: 8 }}>
                        <Text style={{ color: theme.textDark, fontFamily: theme.font.semibold, fontSize: 13 }}>{t('Pay with')}</Text>
                        {(['USER', 'ENTITY'] as Payer[]).map((p) => {
                            const on = payer === p;
                            const label = p === 'USER' ? t('My tokens ({n})', { n: tokens(home.balance) }) : t('{title} tokens ({n})', { title: home.business!.title, n: tokens(home.business!.balance) });
                            return (
                                <Pressable key={p} onPress={() => setPayer(p)} style={{ paddingHorizontal: 10, paddingVertical: 6, borderRadius: 999, borderWidth: 1.5, borderColor: on ? C.strong : border, backgroundColor: on ? `${C.strong}12` : 'transparent' }}>
                                    <Text style={{ color: on ? C.strong : theme.text, fontFamily: theme.font.semibold, fontSize: 13 }}>{label}</Text>
                                </Pressable>
                            );
                        })}
                    </View>
                ) : null}
                {files.length ? (
                    <View className="flex-row flex-wrap" style={{ gap: 6 }}>
                        {files.map((f) => (
                            <View key={f.key} className="flex-row items-center" style={{ gap: 6, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 10, borderWidth: 1, borderColor: f.status === 'FAILED' ? C.danger : border }}>
                                {f.status === 'UPLOADING' ? <ActivityIndicator size="small" color={C.strong} /> : <Ionicons name={f.status === 'FAILED' ? 'alert-circle' : 'document-attach-outline'} size={14} color={f.status === 'FAILED' ? C.danger : C.strong} />}
                                <Text numberOfLines={1} style={{ maxWidth: 180, color: theme.text, fontFamily: theme.font.medium, fontSize: 13 }}>{f.name}</Text>
                                {f.error ? <Text style={{ color: C.danger, fontSize: 12.5, fontFamily: theme.font.medium }}>{f.error}</Text> : null}
                                <Pressable onPress={() => setFiles((all) => all.filter((x) => x.key !== f.key))} hitSlop={6} accessibilityLabel={t('Remove file')}>
                                    <Ionicons name="close" size={14} color={theme.textDark} />
                                </Pressable>
                            </View>
                        ))}
                    </View>
                ) : null}
                <View className="flex-row items-end" style={{ gap: 8 }}>
                    <Pressable onPress={attach} disabled={pending || files.length >= home.limits.max_files} accessibilityLabel={t('Attach files')} style={{ width: 44, height: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: inputBg }}>
                        <Ionicons name="attach" size={20} color={theme.text} />
                    </Pressable>
                    <TextInput
                        value={text}
                        onChangeText={setText}
                        placeholder={view?.awaiting ? t('Answer the question about a stronger model first') : pending ? t('Working on the answer…') : t('Ask anything, in English or Swahili…')}
                        placeholderTextColor={theme.textDark}
                        multiline
                        maxLength={20000}
                        editable={!pending}
                        style={{ flex: 1, minHeight: 44, maxHeight: 180, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, backgroundColor: inputBg, color: theme.text, fontFamily: theme.font.regular, fontSize: 14 }}
                    />
                    <SheetButton label={t('Send')} icon="send" loading={sending} loadingLabel={t('Sending…')} disabled={pending || uploading || (!text.trim() && !ready.length)} onPress={() => send()} />
                </View>
                <Text style={{ color: theme.textDark, fontFamily: theme.font.regular, fontSize: 12.5 }}>
                    {t('Images, PDF, Word, Excel, PowerPoint, CSV and text files up to {mb} MB. You pay for what each answer uses; the cost shows under it.', { mb: home.limits.max_file_mb })}
                </Text>
            </View>
        </Card>
    );
}

function TurnView({ turn, onChanged, onBuy }: { turn: ConsoleTurn; onChanged: () => void; onBuy: () => void }) {
    const { theme, chipBg } = useListTokens();
    const [showSteps, setShowSteps] = useState(false);
    const [busy, setBusy] = useState<string | null>(null);
    const [actionError, setActionError] = useState<{ message: string; needTokens: boolean } | null>(null);
    const pending = turn.status === 'PENDING';
    const act = async (key: string, run: () => Promise<unknown>) => {
        setBusy(key);
        setActionError(null);
        try {
            await run();
            onChanged();
        } catch (e: any) {
            setActionError({ message: e?.message || t('Could not reach the server.'), needTokens: !!e?.needTokens });
        } finally {
            setBusy(null);
        }
    };
    const up = turn.upgrade;
    return (
        <View style={{ gap: 8 }}>
            <View style={{ alignSelf: 'flex-end', maxWidth: '88%', gap: 6, alignItems: 'flex-end' }}>
                {turn.files.length ? (
                    <View className="flex-row flex-wrap" style={{ gap: 6, justifyContent: 'flex-end' }}>
                        {turn.files.map((f) => (
                            <View key={f.id} className="flex-row items-center" style={{ gap: 4, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 8, backgroundColor: chipBg }}>
                                <Ionicons name={f.kind === 'IMAGE' ? 'image-outline' : 'document-outline'} size={12} color={theme.textDark} />
                                <Text numberOfLines={1} style={{ maxWidth: 160, color: theme.text, fontFamily: theme.font.medium, fontSize: 12.5 }}>{f.name}</Text>
                            </View>
                        ))}
                    </View>
                ) : null}
                <View style={{ backgroundColor: C.primary, borderRadius: 14, borderBottomRightRadius: 4, paddingHorizontal: 12, paddingVertical: 8 }}>
                    <Text selectable style={{ color: '#fff', fontFamily: theme.font.medium, fontSize: 14 }}>{turn.question}</Text>
                </View>
            </View>
            <View style={{ alignSelf: 'stretch', backgroundColor: chipBg, borderRadius: 14, borderBottomLeftRadius: 4, paddingHorizontal: 12, paddingVertical: 10, gap: 6 }}>
                {turn.activity.length ? (
                    <Pressable onPress={() => setShowSteps((v) => !v)} className="flex-row items-center" style={{ gap: 6 }}>
                        {pending ? <ActivityIndicator size="small" color={C.strong} /> : <Ionicons name="construct-outline" size={13} color={theme.textDark} />}
                        <Text numberOfLines={showSteps ? undefined : 1} style={{ flex: 1, color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>
                            {showSteps ? turn.activity.join('\n') : turn.activity[turn.activity.length - 1]}
                        </Text>
                        {turn.activity.length > 1 ? <Ionicons name={showSteps ? 'chevron-up' : 'chevron-down'} size={13} color={theme.textDark} /> : null}
                    </Pressable>
                ) : null}
                {turn.status === 'FAILED' ? (
                    <Text style={{ color: C.danger, fontFamily: theme.font.medium, fontSize: 14 }}>
                        {turn.error || t('No answer — try again.')} {t('(not charged)')}
                    </Text>
                ) : turn.status === 'CANCELLED' ? (
                    <View className="flex-row items-center" style={{ gap: 6 }}>
                        <Ionicons name="stop-circle-outline" size={15} color={theme.textDark} />
                        <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 14 }}>{t(turn.error || 'Stopped by you')}</Text>
                    </View>
                ) : up ? (
                    <View style={{ gap: 10, padding: 12, borderRadius: 12, borderWidth: 1.5, borderColor: C.quiet, backgroundColor: `${C.quiet}14` }}>
                        <View className="flex-row items-center" style={{ gap: 8 }}>
                            <Ionicons name="rocket-outline" size={18} color={C.strong} />
                            <Text style={{ flex: 1, color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{t('Use the stronger {to} model?', { to: t(up.to_label) })}</Text>
                        </View>
                        {up.reason ? <Text style={{ color: theme.text, fontFamily: theme.font.regular, fontSize: 14 }}>{up.reason}</Text> : null}
                        <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>
                            {t('It can cost up to {need} tokens for this answer ({used} used so far). You only pay for what it actually uses.', { need: tokens(up.need), used: tokens(up.used) })}
                        </Text>
                        <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                            <SheetButton label={t('Upgrade to {to}', { to: t(up.to_label) })} icon="rocket-outline" loading={busy === 'ACCEPT'} disabled={!!busy} onPress={() => act('ACCEPT', () => aiConsoleApi.resolveUpgrade(turn.id, 'ACCEPT'))} />
                            <SheetButton label={t('Keep {from}', { from: t(up.from_label) })} variant="secondary" loading={busy === 'REJECT'} disabled={!!busy} onPress={() => act('REJECT', () => aiConsoleApi.resolveUpgrade(turn.id, 'REJECT'))} />
                            <SheetButton label={t('Cancel question')} icon="close" variant="secondary" loading={busy === 'CANCEL'} disabled={!!busy} onPress={() => act('CANCEL', () => aiConsoleApi.resolveUpgrade(turn.id, 'CANCEL'))} />
                        </View>
                    </View>
                ) : turn.answer ? (
                    <Markdown text={turn.answer} />
                ) : pending ? (
                    <View className="flex-row items-center" style={{ gap: 8 }}>
                        <ActivityIndicator size="small" color={C.strong} />
                        <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 14 }}>{t('Thinking…')}</Text>
                    </View>
                ) : null}
                {pending ? (
                    <Pressable
                        onPress={() => act('STOP', () => aiConsoleApi.cancelTurn(turn.id))}
                        disabled={!!busy || turn.stopping}
                        className="flex-row items-center self-start"
                        accessibilityLabel={t('Stop')}
                        style={{ gap: 6, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 999, borderWidth: 1, borderColor: C.danger }}
                    >
                        {busy === 'STOP' || turn.stopping ? <ActivityIndicator size="small" color={C.danger} /> : <Ionicons name="stop" size={12} color={C.danger} />}
                        <Text style={{ color: C.danger, fontFamily: theme.font.semibold, fontSize: 13 }}>{turn.stopping ? t('Stopping…') : t('Stop')}</Text>
                    </Pressable>
                ) : null}
                {actionError ? (
                    <View style={{ gap: 6 }}>
                        <Text style={{ color: C.danger, fontFamily: theme.font.medium, fontSize: 13.5 }}>{actionError.message}</Text>
                        {actionError.needTokens ? <SheetButton label={t('Buy tokens')} icon="flash-outline" variant="secondary" onPress={onBuy} /> : null}
                    </View>
                ) : null}
                {turn.outputs.length ? (
                    <View style={{ gap: 8, marginTop: 4 }}>
                        {turn.outputs.map((f) => (
                            <Output key={f.id} file={f} />
                        ))}
                    </View>
                ) : null}
            </View>
            {turn.status === 'CANCELLED' && Number(turn.tokens_charged) > 0 ? (
                <Text style={{ color: theme.textDark, fontFamily: theme.font.regular, fontSize: 12.5 }}>
                    {t('{tokens} tokens for the work done before it stopped', { tokens: tokens(turn.tokens_charged) })}
                </Text>
            ) : null}
            {turn.status === 'DONE' ? (
                <Text style={{ color: theme.textDark, fontFamily: theme.font.regular, fontSize: 12.5 }}>
                    {t('{tokens} tokens', { tokens: tokens(turn.tokens_charged) })} · {t(turn.tier === 'ECONOMY' ? 'Economy' : turn.tier === 'ADVANCED' ? 'Advanced' : 'Standard')}
                    {turn.payer === 'ENTITY' ? ` · ${t('business tokens')}` : ''}
                    {turn.web_searches ? ` · ${t('{n} web searches', { n: turn.web_searches })}` : ''} · {when(turn.finished_at)}
                </Text>
            ) : null}
        </View>
    );
}

/** A file the AI made: images inline, everything else as a download. */
function Output({ file }: { file: ConsoleFile }) {
    const { theme, border } = useListTokens();
    const alert = useAlert();
    const [uri, setUri] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const isImage = file.kind === 'IMAGE' || file.mime.startsWith('image/');
    useEffect(() => {
        if (!isImage) return;
        let live = true;
        void imageUri(file).then((u) => live && setUri(u));
        return () => {
            live = false;
        };
    }, [file, isImage]);
    const save = async () => {
        setBusy(true);
        const err = await saveFile(file).catch(() => t('Could not fetch the file. Try again.'));
        setBusy(false);
        if (err) alert(t('Not downloaded'), err);
    };
    return (
        <View style={{ gap: 6 }}>
            {isImage && uri ? <Image source={{ uri }} resizeMode="contain" style={{ width: '100%', maxWidth: 640, aspectRatio: 1.5, borderRadius: 10, backgroundColor: '#fff' }} /> : null}
            <Pressable onPress={save} disabled={busy} className="flex-row items-center self-start" style={{ gap: 8, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 10, borderWidth: 1, borderColor: border }}>
                {busy ? <ActivityIndicator size="small" color={C.strong} /> : <Ionicons name="download-outline" size={16} color={C.strong} />}
                <Text numberOfLines={1} style={{ maxWidth: 260, color: theme.text, fontFamily: theme.font.semibold, fontSize: 13.5 }}>{file.name}</Text>
                <Text style={{ color: theme.textDark, fontFamily: theme.font.regular, fontSize: 12.5 }}>{file.size ? `${Math.max(1, Math.round(file.size / 1024))} KB` : ''}</Text>
            </Pressable>
        </View>
    );
}

/* ---------------------------------------------------------------- markdown (light) */

/** Headings, bullets, numbered lines, code blocks, `code`, **bold**, [links](url) and tables. */
export function Markdown({ text }: { text: string }) {
    const { theme, border } = useListTokens();
    const out: React.ReactNode[] = [];
    const lines = (text || '').split('\n');
    let i = 0;
    while (i < lines.length) {
        const line = lines[i].replace(/\s+$/, '');
        if (/^```/.test(line.trim())) {
            const code: string[] = [];
            i += 1;
            while (i < lines.length && !/^```/.test(lines[i].trim())) code.push(lines[i++]);
            i += 1;
            out.push(
                <ScrollView key={`c${i}`} horizontal style={{ borderRadius: 8, borderWidth: 1, borderColor: border, backgroundColor: theme.background }} contentContainerStyle={{ padding: 10 }}>
                    <Text selectable style={{ color: theme.text, fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace', fontSize: 13.5 }}>{code.join('\n')}</Text>
                </ScrollView>,
            );
            continue;
        }
        i += 1;
        if (!line.trim()) {
            out.push(<View key={`s${i}`} style={{ height: 4 }} />);
            continue;
        }
        if (/^\s*\|/.test(line)) {
            if (/^\s*\|[\s:|-]+\|\s*$/.test(line)) continue;
            out.push(
                <Text key={`t${i}`} selectable style={{ color: theme.text, fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace', fontSize: 13 }}>
                    {line.trim()}
                </Text>,
            );
            continue;
        }
        const heading = line.match(/^#{1,4}\s+(.*)$/);
        if (heading) {
            out.push(
                <Text key={`h${i}`} selectable style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15, marginTop: 4 }}>
                    {inline(heading[1], theme)}
                </Text>,
            );
            continue;
        }
        const bullet = line.match(/^(\s*)(?:[-*•]|(\d+)[.)])\s+(.*)$/);
        out.push(
            <View key={`l${i}`} className="flex-row" style={{ gap: 6, paddingLeft: bullet ? 4 + Math.min(bullet[1].length, 8) * 4 : 0 }}>
                {bullet ? <Text style={{ color: theme.textDark, fontFamily: theme.font.bold, fontSize: 14 }}>{bullet[2] ? `${bullet[2]}.` : '•'}</Text> : null}
                <Text selectable style={{ flex: 1, color: theme.text, fontFamily: theme.font.regular, fontSize: 14, lineHeight: 21 }}>
                    {inline(bullet ? bullet[3] : line, theme)}
                </Text>
            </View>,
        );
    }
    return <View style={{ gap: 2 }}>{out}</View>;
}

function inline(s: string, theme: any): React.ReactNode[] {
    return s.split(/(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^)\s]+\))/g).map((part, k) => {
        if (part.startsWith('**') && part.endsWith('**')) {
            return (
                <Text key={k} style={{ fontFamily: theme.font.bold }}>
                    {part.slice(2, -2)}
                </Text>
            );
        }
        if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
            return (
                <Text key={k} style={{ fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace', fontSize: 14, backgroundColor: C.a(C.strong, 0.08) }}>
                    {part.slice(1, -1)}
                </Text>
            );
        }
        const link = part.match(/^\[([^\]]+)\]\(([^)\s]+)\)$/);
        if (link && /^https?:\/\//.test(link[2])) {
            return (
                <Text key={k} style={{ color: C.strong, textDecorationLine: 'underline' }} onPress={() => void Linking.openURL(link[2])}>
                    {link[1]}
                </Text>
            );
        }
        return part;
    });
}
