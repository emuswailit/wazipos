// components/assistant/WaziposAI.tsx — the WaziPOS AI page (backend assistant/).
//
//   Chats       your conversations with the assistant, plus the business's "Daily check" chat.
//   Chat        ask about this business (sales, stock, money, customers, the farm…); the answer
//               is worked out in the background, so the page polls until it arrives. Each answer
//               is paid from the business's WaziPOS tokens (welcome tokens pay for questions too).
//   Standard /  Standard = better answers, Economy = much cheaper; chosen per question.
//   Economy
//   Daily check opt-in: each morning the assistant looks over the business and sends what is
//               due or not recorded (push + email, SMS when urgent). "Check now" runs it at once.

import { C } from '@/utils/looks';
import assistantApi, { type AssistantHome, type ChatInfo, type ChatView, type Tier, type Turn } from '@/api/assistantApi';
import { ksh } from '@/api/farmsApi';
import { useAlert } from '@/components/common/AlertProvider';
import { SegmentedControl, SheetButton, StatChip, useListTokens } from '@/components/common/listScreen';
import { Pressable } from '@/components/common/StablePressable';
import { Card, Muted, Pill, Status, useLoad, when } from '@/components/transport/ui';
import { Ionicons } from '@expo/vector-icons';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ScrollView, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { t as tx } from '@/utils/i18n';





const VERDICT: Record<string, [string, string]> = { get URGENT(): [string, string] { return ['Urgent', C.danger]; }, get NOTE(): [string, string] { return ['To do', C.quiet]; }, get NOTHING(): [string, string] { return ['All in order', C.strong]; } };

export default function WaziposAI() {
    const { theme } = useListTokens();
    const { width } = useWindowDimensions();
    const wide = width >= 900;
    const home = useLoad(() => assistantApi.home(), []);
    const [chatId, setChatId] = useState<string | null>(null);
    const [showList, setShowList] = useState(false);
    const [tier, setTier] = useState<Tier>('STANDARD');

    const h = home.data;
    const open = (id: string | null) => {
        setChatId(id);
        setShowList(false);
    };

    const side = h ? <Side home={h} chatId={chatId} onOpen={open} onChanged={home.reload} /> : null;
    return (
        <ScrollView
            style={{ flex: 1, backgroundColor: theme.background }}
            contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: 48, maxWidth: 1200, width: '100%', alignSelf: 'center' }}
            keyboardShouldPersistTaps="handled">
            <View className="flex-row items-center" style={{ gap: 10 }}>
                <View style={{ width: 40, height: 40, borderRadius: 12, backgroundColor: C.primary, alignItems: 'center', justifyContent: 'center' }}>
                    <Ionicons name="sparkles" size={20} color="#fff" />
                </View>
                <View style={{ flex: 1 }}>
                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 20 }}>{tx('WaziPOS AI')}</Text>
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>
                        {h ? tx('Ask about {title} — it reads your WaziPOS records and answers in plain words.', { title: h.entity.title }) : tx('Your business assistant')}
                    </Text>
                </View>
                {!wide && h ? <SheetButton label={showList ? tx('Back to chat') : tx('Chats & daily check')} variant="secondary" onPress={() => setShowList((v) => !v)} /> : null}
            </View>
            <Status error={home.error} loading={home.loading && !h} />
            {h ? (
                <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                    <StatChip label={tx('Tokens')} value={ksh(h.balance).replace('KES ', '')} />
                    {h.free_left > 0 ? <StatChip label={tx('Free questions left')} value={String(h.free_left)} color={C.strong} /> : null}
                    <StatChip label={tx('Spent today')} value={`${Number(h.spent_today).toFixed(2)} / ${Number(h.daily_cap).toFixed(0)}`} />
                </View>
            ) : null}
            {h ? (
                wide ? (
                    <View className="flex-row" style={{ gap: 14, alignItems: 'flex-start' }}>
                        <View style={{ width: 320, gap: 14 }}>{side}</View>
                        <View style={{ flex: 1 }}>
                            <Chat home={h} chatId={chatId} tier={tier} setTier={setTier} onChat={setChatId} onAnswered={home.reload} />
                        </View>
                    </View>
                ) : showList ? (
                    side
                ) : (
                    <Chat home={h} chatId={chatId} tier={tier} setTier={setTier} onChat={setChatId} onAnswered={home.reload} />
                )
            ) : null}
        </ScrollView>
    );
}

/* ---------------------------------------------------------------- chats + daily check */

function Side({ home, chatId, onOpen, onChanged }: { home: AssistantHome; chatId: string | null; onOpen: (id: string | null) => void; onChanged: () => void }) {
    const { theme, border } = useListTokens();
    const alert = useAlert();
    const remove = (c: ChatInfo) =>
        alert(tx('Remove this chat?'), c.title, [
            { text: tx('Keep'), style: 'cancel' },
            {
                text: tx('Remove'),
                style: 'destructive',
                onPress: async () => {
                    try {
                        await assistantApi.deleteChat(c.id);
                        if (chatId === c.id) onOpen(null);
                        onChanged();
                    } catch (e: any) {
                        alert(tx('Not removed'), e?.message, undefined, 'danger');
                    }
                },
            },
        ]);
    return (
        <>
            <Card title={tx('Chats')} right={<SheetButton label={tx('New chat')} icon="add" onPress={() => onOpen(null)} />}>
                {home.chats.length === 0 ? <Muted>{tx('No chats yet. Ask your first question.')}</Muted> : null}
                {home.chats.map((c) => (
                    <Pressable
                        key={c.id}
                        onPress={() => onOpen(c.id)}
                        style={{ padding: 10, borderRadius: 10, borderWidth: 1, borderColor: c.id === chatId ? C.strong : border, gap: 2 }}>
                        <View className="flex-row items-center" style={{ gap: 6 }}>
                            <Ionicons name={c.kind === 'CHECK' ? 'alarm-outline' : 'chatbubble-ellipses-outline'} size={14} color={c.kind === 'CHECK' ? C.quiet : theme.textDark} />
                            <Text numberOfLines={1} style={{ flex: 1, color: theme.text, fontFamily: theme.font.semibold, fontSize: 14 }}>
                                {c.title}
                            </Text>
                            {c.kind === 'CHAT' ? (
                                <Pressable onPress={() => remove(c)} hitSlop={8}>
                                    <Ionicons name="trash-outline" size={14} color={theme.textDark} />
                                </Pressable>
                            ) : null}
                        </View>
                        <Text style={{ color: theme.textDark, fontFamily: theme.font.regular, fontSize: 12.5 }}>
                            {c.turns} {c.kind === 'CHECK' ? tx('checks') : tx('answers')} {tx('· {tokens_charged} tokens · {when}', { tokens_charged: Number(c.tokens_charged).toFixed(2), when: when(c.updated) })}
                        </Text>
                    </Pressable>
                ))}
            </Card>
            <DailyCheck home={home} onOpen={onOpen} onChanged={onChanged} />
        </>
    );
}

function DailyCheck({ home, onOpen, onChanged }: { home: AssistantHome; onOpen: (id: string | null) => void; onChanged: () => void }) {
    const { theme } = useListTokens();
    const alert = useAlert();
    const [w, setW] = useState(home.watch);
    const [busy, setBusy] = useState(false);
    useEffect(() => setW(home.watch), [home.watch]);

    const save = async (patch: Partial<typeof w>) => {
        const next = { ...w, ...patch };
        setW(next);
        try {
            setW(await assistantApi.saveWatch({ daily_check: next.daily_check, tier: next.tier, sms_urgent: next.sms_urgent }));
        } catch (e: any) {
            setW(w);
            alert(tx('Not saved'), e?.message, undefined, 'danger');
        }
    };
    const runNow = async () => {
        setBusy(true);
        try {
            const r = await assistantApi.checkNow();
            onChanged();
            onOpen(r.chat.id);
        } catch (e: any) {
            alert(tx('Check not started'), e?.message, undefined, 'danger');
        } finally {
            setBusy(false);
        }
    };
    const verdict = VERDICT[w.last_result];
    return (
        <Card title={tx('Daily check')} sub={tx('Each morning the assistant looks over your business and tells you what is due or hasn’t been recorded.')}>
            <Toggle label={tx('Check my business every morning')} value={w.daily_check} onChange={(v) => save({ daily_check: v })} />
            <Toggle label={tx('SMS me when something is urgent')} value={w.sms_urgent} onChange={(v) => save({ sms_urgent: v })} />
            <SegmentedControl<Tier>
                value={w.tier}
                onChange={(t) => save({ tier: t })}
                options={[
                    { key: 'ECONOMY', label: tx('Economy (cheaper)') },
                    { key: 'STANDARD', label: tx('Standard') },
                ]}
            />
            <View className="flex-row items-center" style={{ gap: 8 }}>
                <Text style={{ flex: 1, color: theme.textDark, fontFamily: theme.font.regular, fontSize: 13 }}>
                    {w.last_check_on ? tx('Last check {last_check_on}', { last_check_on: w.last_check_on }) : tx('Not checked yet')}
                </Text>
                {verdict ? <Pill label={verdict[0]} color={verdict[1]} /> : null}
            </View>
            <SheetButton label={tx('Check now')} icon="search" variant="secondary" loading={busy} loadingLabel={tx('Starting…')} onPress={runNow} />
            <Muted>{tx('Findings come by app notification and email, and by SMS when urgent. Each check is charged like a question.')}</Muted>
        </Card>
    );
}

function Toggle({ label, value, onChange }: { label: string; value: boolean; onChange: (v: boolean) => void }) {
    const { theme } = useListTokens();
    return (
        <Pressable onPress={() => onChange(!value)} className="flex-row items-center" style={{ gap: 8 }}>
            <Ionicons name={value ? 'checkbox' : 'square-outline'} size={20} color={value ? C.strong : theme.textDark} />
            <Text style={{ flex: 1, color: theme.text, fontFamily: theme.font.medium, fontSize: 14 }}>{label}</Text>
        </Pressable>
    );
}

/* ---------------------------------------------------------------- the conversation */

function Chat({
    home,
    chatId,
    tier,
    setTier,
    onChat,
    onAnswered,
}: {
    home: AssistantHome;
    chatId: string | null;
    tier: Tier;
    setTier: (t: Tier) => void;
    onChat: (id: string) => void;
    onAnswered: () => void;
}) {
    const { theme, border, inputBg } = useListTokens();
    const [view, setView] = useState<ChatView | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [text, setText] = useState('');
    const [sending, setSending] = useState(false);
    const wasPending = useRef(false);

    const load = useCallback(async () => {
        if (!chatId) {
            setView(null);
            return;
        }
        try {
            const v = await assistantApi.chat(chatId);
            setView(v);
            setError(null);
            if (wasPending.current && !v.pending) onAnswered();
            wasPending.current = v.pending;
        } catch (e: any) {
            setError(e?.message || tx('Could not reach the server.'));
        }
    }, [chatId, onAnswered]);

    useEffect(() => {
        void load();
    }, [load]);
    useEffect(() => {
        if (!view?.pending) return;
        const t = setInterval(() => void load(), 2500);
        return () => clearInterval(t);
    }, [view?.pending, load]);

    const isCheck = view?.chat.kind === 'CHECK';
    const send = async (q?: string) => {
        const question = (q ?? text).trim();
        if (!question || sending) return;
        setSending(true);
        setError(null);
        try {
            const r = await assistantApi.ask(question, tier, isCheck ? null : chatId);
            setText('');
            wasPending.current = true;
            if (r.chat.id !== chatId) onChat(r.chat.id);
            else await load();
            onAnswered();
        } catch (e: any) {
            setError(e?.message || tx('Could not reach the server.'));
        } finally {
            setSending(false);
        }
    };

    const tierInfo = home.tiers.find((t) => t.value === tier);
    const turns = view?.turns ?? [];
    return (
        <Card>
            {turns.length === 0 ? (
                <View style={{ gap: 10 }}>
                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15 }}>{tx('What would you like to know?')}</Text>
                    <Muted>{tx('It reads {title}’s records in WaziPOS. It can’t change anything — it tells you what to do and where.', { title: home.entity.title })}</Muted>
                    <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                        {home.suggestions.map((s) => (
                            <Pressable key={s} onPress={() => send(s)} style={{ paddingHorizontal: 12, paddingVertical: 8, borderRadius: 999, borderWidth: 1, borderColor: border }}>
                                <Text style={{ color: theme.text, fontFamily: theme.font.medium, fontSize: 13 }}>{s}</Text>
                            </Pressable>
                        ))}
                    </View>
                </View>
            ) : null}
            {turns.map((t) => (
                <TurnView key={t.id} turn={t} check={isCheck} />
            ))}
            {isCheck ? <Muted>{tx('Follow-up questions about a check start a new chat.')}</Muted> : null}
            {error ? <Text style={{ color: C.danger, fontFamily: theme.font.medium, fontSize: 13 }}>{error}</Text> : null}
            <View style={{ gap: 8, borderTopWidth: turns.length ? 1 : 0, borderColor: border, paddingTop: turns.length ? 10 : 0 }}>
                <SegmentedControl<Tier>
                    value={tier}
                    onChange={setTier}
                    options={home.tiers.map((t) => ({ key: t.value, label: t.label }))}
                />
                {tierInfo ? (
                    <Text style={{ color: tierInfo.affordable ? theme.textDark : C.danger, fontFamily: theme.font.regular, fontSize: 12.5 }}>
                        {tierInfo.hint}
                        {home.free_left > 0 ? tx(' Free during your first month.') : ''}
                        {!tierInfo.affordable ? tx(' Not enough tokens for {label} — top up from Billing.', { label: tierInfo.label.toLowerCase() }) : ''}
                    </Text>
                ) : null}
                <View className="flex-row items-end" style={{ gap: 8 }}>
                    <TextInput
                        value={text}
                        onChangeText={setText}
                        placeholder={view?.pending ? tx('Working on the answer…') : tx('Ask in English or Swahili…')}
                        placeholderTextColor={theme.textDark}
                        multiline
                        maxLength={2000}
                        editable={!view?.pending}
                        onSubmitEditing={() => send()}
                        style={{ flex: 1, minHeight: 44, maxHeight: 140, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, backgroundColor: inputBg, color: theme.text, fontFamily: theme.font.regular, fontSize: 14 }}
                    />
                    <SheetButton label={tx('Ask')} icon="send" loading={sending} loadingLabel={tx('Sending…')} disabled={!text.trim() || !!view?.pending} onPress={() => send()} />
                </View>
            </View>
        </Card>
    );
}

function TurnView({ turn, check }: { turn: Turn; check: boolean }) {
    const { theme, chipBg } = useListTokens();
    let body = turn.answer;
    let verdict: [string, string] | undefined;
    if (check && body) {
        const [first, ...rest] = body.split('\n');
        verdict = VERDICT[first.trim()];
        if (verdict) body = rest.join('\n').trim();
    }
    return (
        <View style={{ gap: 8 }}>
            {!check ? (
                <View style={{ alignSelf: 'flex-end', maxWidth: '85%', backgroundColor: C.primary, borderRadius: 14, borderBottomRightRadius: 4, paddingHorizontal: 12, paddingVertical: 8 }}>
                    <Text style={{ color: '#fff', fontFamily: theme.font.medium, fontSize: 14 }}>{turn.question}</Text>
                </View>
            ) : (
                <View className="flex-row items-center" style={{ gap: 8 }}>
                    <Ionicons name="alarm-outline" size={14} color={C.quiet} />
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.semibold, fontSize: 13 }}>{tx('Check · {when}', { when: when(turn.created) })}</Text>
                    {verdict ? <Pill label={verdict[0]} color={verdict[1]} /> : null}
                </View>
            )}
            <View style={{ alignSelf: 'flex-start', maxWidth: '95%', backgroundColor: chipBg, borderRadius: 14, borderBottomLeftRadius: 4, paddingHorizontal: 12, paddingVertical: 10, gap: 4 }}>
                {turn.status === 'PENDING' ? (
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 14 }}>{tx('Looking at your records…')}</Text>
                ) : turn.status === 'FAILED' ? (
                    <Text style={{ color: C.danger, fontFamily: theme.font.medium, fontSize: 14 }}>{turn.error || tx('No answer — try again.')} {tx('(not charged)')}</Text>
                ) : (
                    <Answer text={body} />
                )}
            </View>
            {turn.status === 'DONE' ? (
                <Text style={{ color: theme.textDark, fontFamily: theme.font.regular, fontSize: 12 }}>
                    {turn.free ? tx('Free') : tx('{tokens_charged} tokens', { tokens_charged: Number(turn.tokens_charged).toFixed(2) })} · {turn.tier === 'STANDARD' ? tx('Standard') : tx('Economy')} · {when(turn.finished_at)}
                </Text>
            ) : null}
        </View>
    );
}

/** Light markdown: headings, bullets, numbered lines, **bold**, and tables in a fixed font. */
function Answer({ text }: { text: string }) {
    const { theme } = useListTokens();
    const lines = (text || '').split('\n');
    return (
        <>
            {lines.map((raw, i) => {
                const line = raw.replace(/\s+$/, '');
                if (!line.trim()) return <View key={i} style={{ height: 4 }} />;
                if (/^\s*\|/.test(line)) {
                    if (/^\s*\|[\s:|-]+\|\s*$/.test(line)) return null;
                    return (
                        <Text key={i} style={{ color: theme.text, fontFamily: theme.font.mono, fontSize: 13 }}>
                            {line.trim()}
                        </Text>
                    );
                }
                const heading = line.match(/^#{1,4}\s+(.*)$/);
                if (heading) return <Text key={i} style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14, marginTop: 2 }}>{strip(heading[1])}</Text>;
                const bullet = line.match(/^\s*(?:[-*•]|(\d+)[.)])\s+(.*)$/);
                return (
                    <View key={i} className="flex-row" style={{ gap: 6, paddingLeft: bullet ? 4 : 0 }}>
                        {bullet ? <Text style={{ color: theme.textDark, fontFamily: theme.font.bold, fontSize: 14 }}>{bullet[1] ? `${bullet[1]}.` : '•'}</Text> : null}
                        <Text style={{ flex: 1, color: theme.text, fontFamily: theme.font.regular, fontSize: 14, lineHeight: 20 }}>{rich(bullet ? bullet[2] : line, theme)}</Text>
                    </View>
                );
            })}
        </>
    );
}

const strip = (s: string) => s.replace(/\*\*/g, '');

function rich(s: string, theme: any) {
    return s.split(/(\*\*[^*]+\*\*)/g).map((part, i) =>
        part.startsWith('**') && part.endsWith('**') ? (
            <Text key={i} style={{ fontFamily: theme.font.bold }}>
                {part.slice(2, -2)}
            </Text>
        ) : (
            part
        ),
    );
}
