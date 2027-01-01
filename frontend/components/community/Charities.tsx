// components/community/Charities.tsx
//
// Community → Charities (every signed-in user, api/charitiesApi.ts):
//   CharitiesHome  live donation campaigns, browse verified charities by cause, search
//   CharityPage    a charity: its story, campaigns (raised vs target, minimum gift),
//                  recent supporters; give to a campaign or to the charity
//   DonateSheet    amount (campaign minimum and quick picks), from your WaziPOS wallet
//                  (approve with the OTP JamboPay SMSes you) or by M-Pesa / Airtel prompt; anonymous
//                  and a message optional. Money goes straight to the charity's own wallet.
//   MyGiving       your donations and total given

import { C } from '@/utils/looks';
import { SearchBar } from '@/components/common/SearchBar';
import charitiesApi, { CATEGORY_META, errorOf, isOk, type Campaign, type Charity, type CharityCategory, type CharityPage as Page, type Donation } from '@/api/charitiesApi';
import { useAlert } from '@/components/common/AlertProvider';
import { CustomTextField } from '@/components/common/CustomTextField';
import { ChoiceChips, SheetButton, useListTokens } from '@/components/common/listScreen';
import { Pressable } from '@/components/common/StablePressable';
import { Banner, Card, day, Empty, Hero, Loading, money, Pill, Progress, Row, Screen, Section, Sheet, Tabs, type IconName } from '@/components/ui/mobileKit';
import { useAuth } from '@/context/AuthContext';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ScrollView, Switch, Text, View } from 'react-native';
import { t, tr } from '@/utils/i18n';

const STATUS: Record<Donation['status'], { label: string; tone: 'warning' | 'info' | 'success' | 'danger' }> = {
    AWAITING_PIN: { label: 'Needs OTP', tone: 'warning' },
    PENDING: { label: 'Pending', tone: 'info' },
    SUCCESS: { label: 'Received', tone: 'success' },
    FAILED: { label: 'Failed', tone: 'danger' },
};

const catMeta = (c?: string) => CATEGORY_META[(c as CharityCategory) ?? 'OTHER'] ?? CATEGORY_META.OTHER;

/* ------------------------------------------------------------------ home */

export function CharitiesHome({ onOpen }: { onOpen: (id: string) => void }) {
    const { theme } = useListTokens();
    const [campaigns, setCampaigns] = useState<Campaign[] | null>(null);
    const [list, setList] = useState<Charity[] | null>(null);
    const [q, setQ] = useState('');
    const [cat, setCat] = useState<string>('');

    useEffect(() => {
        charitiesApi.openCampaigns().then((res: any) => setCampaigns(isOk(res) ? res.data.result ?? [] : []));
    }, []);
    useEffect(() => {
        const h = setTimeout(async () => {
            const res: any = await charitiesApi.find(q.trim() || undefined, cat || undefined).catch(() => null);
            setList(isOk(res) ? res.data.result ?? [] : []);
        }, 250);
        return () => clearTimeout(h);
    }, [q, cat]);

    return (
        <>
            <Hero eyebrow={t('Give where it matters')} title={t('Charities')} subtitle={t('Verified charities on WaziPOS. Your gift goes straight to the charity\'s own wallet.')} colors={[C.primary, C.quietFill]} />
            {campaigns && campaigns.length ? (
                <Section title={t('Campaigns now')}>
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 12, paddingRight: 8 }}>
                        {campaigns.map((c) => (
                            <View key={c.id} style={{ width: 270 }}>
                                <CampaignCard campaign={c} showCharity onPress={() => onOpen(c.charity)} />
                            </View>
                        ))}
                    </ScrollView>
                </Section>
            ) : null}
            <Section title={t('Find a charity')}>
                <SearchBar value={q} onChangeText={setQ} placeholder={t('Search charities')} grow={false} />
                <Tabs<string>
                    value={cat}
                    onChange={setCat}
                    options={[{ value: '', label: t('All causes') }, ...(Object.keys(CATEGORY_META) as CharityCategory[]).map((k) => ({ value: k, label: CATEGORY_META[k].label, icon: CATEGORY_META[k].icon as IconName }))]}
                />
                {!list ? <Loading /> : null}
                {list && !list.length ? <Empty icon="heart-outline" title={t('No charities here yet')} text={t('Charities appear once WaziPOS has verified them.')} /> : null}
                {list?.map((c) => {
                    const m = catMeta(c.category);
                    return (
                        <Card key={c.id} onPress={() => onOpen(c.id)}>
                            <View className="flex-row items-center" style={{ gap: 12 }}>
                                <View className="w-12 h-12 rounded-2xl items-center justify-center" style={{ backgroundColor: `${m.color}18` }}>
                                    <Ionicons name={m.icon as IconName} size={22} color={m.color} />
                                </View>
                                <View style={{ flex: 1, minWidth: 0 }}>
                                    <View className="flex-row items-center" style={{ gap: 6 }}>
                                        <Text numberOfLines={1} style={{ flexShrink: 1, color: theme.text, fontFamily: theme.font.bold, fontSize: 15 }}>{c.title}</Text>
                                        <Ionicons name="checkmark-circle" size={15} color={C.strong} />
                                    </View>
                                    <Text numberOfLines={2} style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>{c.tagline || m.label}</Text>
                                </View>
                                <Ionicons name="chevron-forward" size={16} color={theme.textDark} />
                            </View>
                            <View className="flex-row" style={{ gap: 8 }}>
                                <Pill label={t("{value} raised", { value: money(c.raised, { compact: true }) })} tone="success" />
                                <Pill label={t("{value} donors", { value: c.donors ?? 0 })} />
                                {c.campaigns ? <Pill label={t("{campaigns} campaign{value}", { campaigns: c.campaigns, value: c.campaigns === 1 ? '' : 's' })} tone="brand" /> : null}
                            </View>
                        </Card>
                    );
                })}
            </Section>
        </>
    );
}

export function CampaignCard({ campaign: c, onPress, onGive, showCharity }: { campaign: Campaign; onPress?: () => void; onGive?: () => void; showCharity?: boolean }) {
    const { theme } = useListTokens();
    const target = c.target_amount ? Number(c.target_amount) : 0;
    const pct = target ? Number(c.raised) / target : 0;
    return (
        <Card onPress={onPress}>
            {showCharity && c.charity_title ? <Text style={{ color: theme.textDark, fontFamily: theme.font.bold, fontSize: 12.5, textTransform: 'uppercase', letterSpacing: 0.6 }}>{c.charity_title}</Text> : null}
            <Text numberOfLines={2} style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15 }}>{c.title}</Text>
            {c.story ? <Text numberOfLines={3} style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5, lineHeight: 18 }}>{c.story}</Text> : null}
            {target ? (
                <View style={{ gap: 5 }}>
                    <Progress value={pct} tone={pct >= 1 ? 'success' : 'brand'} />
                    <Text style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 13 }}>
                        {money(c.raised)} <Text style={{ color: theme.textDark, fontFamily: theme.font.medium }}>{t('of {target_amount}', { target_amount: money(c.target_amount) })}</Text>
                    </Text>
                </View>
            ) : (
                <Text style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 13 }}>{t('{raised} raised', { raised: money(c.raised) })}</Text>
            )}
            <View className="flex-row flex-wrap" style={{ gap: 6 }}>
                <Pill label={t('From {minimum_amount}', { minimum_amount: money(c.minimum_amount) })} tone="brand" />
                <Pill label={t("{donations} gift{value}", { donations: c.donations, value: c.donations === 1 ? '' : 's' })} />
                {c.ends_on ? <Pill label={c.is_open ? t('Ends {day}', { day: day(c.ends_on) }) : t('Closed')} tone={c.is_open ? 'warning' : 'neutral'} /> : null}
            </View>
            {onGive && c.is_open ? <SheetButton label={t('Give to this campaign')} icon="heart-outline" onPress={onGive} /> : null}
        </Card>
    );
}

/* ------------------------------------------------------------------ a charity */

export function CharityScreen({ id, onBack }: { id: string; onBack: () => void }) {
    const { theme } = useListTokens();
    const [page, setPage] = useState<Page | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [giving, setGiving] = useState<{ campaign: Campaign | null } | null>(null);
    const [awaiting, setAwaiting] = useState<Donation | null>(null);

    const load = useCallback(async () => {
        const res: any = await charitiesApi.page(id).catch(() => null);
        if (isOk(res)) {
            setPage(res.data.page);
            setError(null);
        } else setError(errorOf(res, t("Could not load the charity.")));
    }, [id]);
    useEffect(() => {
        void load();
    }, [load]);

    const m = catMeta(page?.category);
    return (
        <Screen onBack={onBack} title={page?.title ?? t('Charity')} subtitle={page?.tagline ?? undefined} onRefresh={load}>
            {error ? <Banner text={error} tone="danger" /> : null}
            {!page ? <Loading /> : null}
            {page ? (
                <>
                    <Hero eyebrow={m.label} title={money(page.raised)} subtitle={t('raised from {value} donor{value2}', { value: page.donors ?? 0, value2: page.donors === 1 ? '' : 's' })} colors={[m.color, C.ink]}>
                        {page.accepts_donations ? (
                            <Pressable onPress={() => setGiving({ campaign: null })} className="flex-row items-center self-start rounded-full px-4 py-2" style={{ backgroundColor: '#fff', gap: 6 }}>
                                <Ionicons name="heart" size={15} color={m.color} />
                                <Text style={{ color: m.color, fontFamily: theme.font.bold, fontSize: 14 }}>{t('Donate')}</Text>
                            </Pressable>
                        ) : (
                            <Text style={{ color: '#fff', fontFamily: theme.font.medium, fontSize: 13 }}>{t('Not taking donations yet')}</Text>
                        )}
                    </Hero>
                    {awaiting ? <DonationPin donation={awaiting} onDone={() => { setAwaiting(null); void load(); }} /> : null}
                    {page.about ? (
                        <Card>
                            <Text style={{ color: theme.text, fontFamily: theme.font.medium, fontSize: 14.5, lineHeight: 20 }}>{page.about}</Text>
                            {page.registration_number ? <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>{t('Registration: {registration_number}', { registration_number: page.registration_number })}</Text> : null}
                        </Card>
                    ) : null}
                    <Section title={t('Campaigns')}>
                        {!page.campaigns.length ? <Empty icon="megaphone-outline" title={t('No campaigns right now')} text={t('You can still give to the charity\'s general fund.')} /> : null}
                        {page.campaigns.map((c: Campaign) => (
                            <CampaignCard key={c.id} campaign={c} onGive={page.accepts_donations ? () => setGiving({ campaign: c }) : undefined} />
                        ))}
                    </Section>
                    {page.recent.length ? (
                        <Section title={t('Recent supporters')}>
                            <Card padded={false}>
                                {page.recent.map((r, i) => (
                                    <Row key={i} first={i === 0} avatar={r.donor} color={m.color} title={t("{donor} gave {value}", { donor: r.donor, value: money(r.amount) })} subtitle={[r.appeal_title, r.message ? `“${r.message}”` : null, day(r.created)].filter(Boolean).join(' · ')} />
                                ))}
                            </Card>
                        </Section>
                    ) : null}
                </>
            ) : null}
            <DonateSheet
                charity={page}
                campaign={giving?.campaign ?? null}
                visible={!!giving}
                onClose={() => setGiving(null)}
                onStarted={(d) => {
                    setGiving(null);
                    setAwaiting(d);
                }}
            />
        </Screen>
    );
}

/* ------------------------------------------------------------------ donating */

function DonateSheet({ charity, campaign, visible, onClose, onStarted }: { charity: Page | null; campaign: Campaign | null; visible: boolean; onClose: () => void; onStarted: (d: Donation) => void }) {
    const { theme } = useListTokens();
    const { user } = useAuth() as any;
    const router = useRouter();
    const [amount, setAmount] = useState('');
    const [method, setMethod] = useState<'WALLET' | 'MOBILE'>('WALLET');
    const [phone, setPhone] = useState('');
    const [anon, setAnon] = useState(false);
    const [message, setMessage] = useState('');
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState<string | null>(null);

    useEffect(() => {
        if (!visible) return;
        setAmount(campaign?.suggested_amounts?.[0] ? String(campaign.suggested_amounts[0]) : '');
        setPhone(user?.phone ?? '');
        setErr(null);
    }, [visible, campaign?.id]); // eslint-disable-line react-hooks/exhaustive-deps

    if (!charity) return null;
    const min = Math.max(10, Number(campaign?.minimum_amount ?? 10));
    const quick = campaign?.suggested_amounts?.length ? campaign.suggested_amounts : [min, 500, 1000, 5000].filter((x, i, a) => x >= min && a.indexOf(x) === i);
    const n = Number(amount);

    const give = async () => {
        setErr(null);
        if (!n || n < min) return setErr(t('The least you can give{value} is {min}.', { value: campaign ? t(' to this campaign') : '', min: money(min) }));
        setBusy(true);
        try {
            const res: any = await charitiesApi.donate({ charity: charity.id, amount: n, method, appeal: campaign?.id, phone: method === 'MOBILE' ? phone.replace(/\s+/g, '') : undefined, is_anonymous: anon, message: message.trim() || undefined });
            if (isOk(res)) onStarted(res.data.donation);
            else setErr(errorOf(res, t("The donation could not be started.")));
        } finally {
            setBusy(false);
        }
    };

    return (
        <Sheet
            visible={visible}
            onClose={onClose}
            title={t('Give to {title}', { title: charity.title })}
            subtitle={campaign ? t('{title} · from {minimum_amount}', { title: campaign.title, minimum_amount: money(campaign.minimum_amount) }) : t('General donation')}
            footer={<SheetButton label={n ? t('Give {n}', { n: money(n) }) : t('Give')} icon="heart" loading={busy} loadingLabel={t('Starting…')} disabled={!n || (method === 'MOBILE' && !phone.trim())} onPress={give} />}
        >
            <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                {quick.map((q) => (
                    <Pressable key={q} onPress={() => setAmount(String(q))} className="rounded-2xl px-4 py-2.5" style={{ backgroundColor: Number(amount) === q ? theme.primary : `${theme.primary}12` }}>
                        <Text style={{ color: Number(amount) === q ? '#fff' : theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{money(q)}</Text>
                    </Pressable>
                ))}
            </View>
            <CustomTextField label={t('Amount (KES)')} value={amount} onChangeText={(v) => setAmount(v.replace(/[^\d]/g, ''))} keyboardType="number-pad" hint={t('At least {min}', { min: money(min) })} />
            <ChoiceChips<'WALLET' | 'MOBILE'>
                label={t('Pay with')}
                options={[
                    { value: 'WALLET', label: t('My WaziPOS wallet'), icon: 'wallet-outline' },
                    { value: 'MOBILE', label: t('M-Pesa / Airtel'), icon: 'phone-portrait-outline' },
                ]}
                value={method}
                onChange={setMethod}
            />
            {method === 'MOBILE' ? <CustomTextField label={t('Phone to pay from')} value={phone} onChangeText={setPhone} keyboardType="phone-pad" placeholder="0712345678" /> : null}
            <CustomTextField label={t('Message (optional)')} value={message} onChangeText={setMessage} placeholder={t('A note to the charity')} />
            <View className="flex-row items-center" style={{ gap: 12 }}>
                <Text style={{ flex: 1, color: theme.text, fontFamily: theme.font.semibold, fontSize: 14.5 }}>{t('Give anonymously')}</Text>
                <Switch value={anon} onValueChange={setAnon} trackColor={{ true: theme.primary, false: undefined }} />
            </View>
            <Banner text={method === 'WALLET' ? t('From your WaziPOS wallet straight to the charity\'s wallet. You\'ll approve it with the OTP we send to your phone.') : t('You\'ll get a prompt on your phone. Enter your mobile money PIN and it lands in the charity\'s wallet.')} tone="info" />
            {err ? <Banner text={err} tone="danger" action={/wallet/i.test(err) && method === 'WALLET' ? { label: t('Open My Wallet'), onPress: () => router.push('/myWallet' as any) } : undefined} /> : null}
        </Sheet>
    );
}

function DonationPin({ donation, onDone }: { donation: Donation; onDone: () => void }) {
    const { theme } = useListTokens();
    const alert = useAlert();
    const [pin, setPin] = useState('');
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState<string | null>(null);
    const [sent, setSent] = useState(donation.status !== 'AWAITING_PIN');
    const poll = useRef<ReturnType<typeof setInterval> | null>(null);
    useEffect(() => () => void (poll.current && clearInterval(poll.current)), []);

    const follow = useCallback(() => {
        let tries = 0;
        poll.current = setInterval(async () => {
            tries += 1;
            const res: any = await charitiesApi.refreshDonation(donation.id).catch(() => null);
            const now: Donation | undefined = res?.data?.donation;
            if ((now && now.status !== 'PENDING') || tries >= 24) {
                if (poll.current) clearInterval(poll.current);
                if (now?.status === 'SUCCESS') alert(t('Thank you ❤️'), t('{amount} reached {charity_title}.', { amount: money(now.amount), charity_title: now.charity_title }), undefined, 'success');
                else if (now?.status === 'FAILED') alert(t('Not completed'), now.note || t('The donation did not go through.'));
                onDone();
            }
        }, 5000);
    }, [donation.id]); // eslint-disable-line react-hooks/exhaustive-deps
    useEffect(() => {
        if (donation.status === 'PENDING') follow();
    }, [donation.status, follow]);

    const resend = async () => {
        setErr(null);
        const res: any = await charitiesApi.resendDonationOtp(donation.id).catch(() => null);
        if (isOk(res)) alert(t('OTP sent'), t('Check your phone for the new OTP.'), undefined, 'success');
        else setErr(errorOf(res, t("A new OTP could not be sent.")));
    };

    const send = async () => {
        setBusy(true);
        setErr(null);
        try {
            const res: any = await charitiesApi.authorizeDonation(donation.id, pin.trim());
            if (isOk(res)) {
                setSent(true);
                follow();
            } else setErr(errorOf(res, t("The donation was not authorised.")));
        } finally {
            setBusy(false);
        }
    };

    return (
        <Card style={{ borderColor: C.strong }}>
            <View className="flex-row items-center" style={{ gap: 10 }}>
                <Ionicons name={sent ? 'hourglass-outline' : 'lock-closed-outline'} size={19} color={C.strong} />
                <Text style={{ flex: 1, color: theme.text, fontFamily: theme.font.bold, fontSize: 14.5 }}>
                    {sent ? (donation.method === 'MOBILE' ? t('Check your phone…') : t('Sending your gift…')) : t('Approve with the OTP sent to your phone')}
                </Text>
                <Text style={{ color: theme.text, fontFamily: theme.font.bold }}>{money(donation.amount)}</Text>
            </View>
            {!sent ? (
                <>
                    <CustomTextField label="OTP" value={pin} onChangeText={setPin} keyboardType="number-pad" maxLength={8} hint={t('Enter the OTP we sent to your phone by SMS')} />
                    {err ? <Banner text={err} tone="danger" /> : null}
                    <View className="flex-row" style={{ gap: 8 }}>
                        <SheetButton label={t('Cancel')} variant="secondary" grow onPress={async () => { await charitiesApi.cancelDonation(donation.id).catch(() => null); onDone(); }} />
                        <SheetButton label={t('New OTP')} variant="secondary" grow onPress={resend} />
                        <SheetButton label={t('Give now')} icon="heart" grow loading={busy} disabled={!pin.trim()} onPress={send} />
                    </View>
                </>
            ) : (
                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5 }}>
                    {donation.method === 'MOBILE' ? t('Enter your M-Pesa / Airtel PIN on the prompt. ') : ''}{t('We\'ll confirm when it lands. You can leave this screen.')}
                </Text>
            )}
        </Card>
    );
}

/* ------------------------------------------------------------------ my giving */

export function MyGiving() {
    const { theme } = useListTokens();
    const [data, setData] = useState<{ total: string; donations: Donation[] } | null>(null);
    useEffect(() => {
        charitiesApi.myDonations().then((res: any) => setData(isOk(res) ? res.data.result : { total: '0', donations: [] }));
    }, []);
    if (!data) return <Loading />;
    return (
        <>
            <Hero eyebrow={t('You have given')} title={money(data.total)} subtitle={t('{count} gifts to charities on WaziPOS', { count: data.donations.filter((d) => d.status === 'SUCCESS').length })} colors={[C.primary, C.quietFill]} />
            {!data.donations.length ? <Empty icon="heart-outline" title={t('No gifts yet')} text={t('Find a charity or a campaign you care about.')} /> : null}
            {data.donations.length ? (
                <Card padded={false}>
                    {data.donations.map((d, i) => (
                        <Row
                            key={d.id}
                            first={i === 0}
                            icon="heart-outline"
                            color={C.strong}
                            title={d.charity_title}
                            subtitle={[d.appeal_title, d.method === 'WALLET' ? 'Wallet' : 'Mobile money', new Date(d.created).toLocaleString(), d.reference].filter(Boolean).join(' · ')}
                            right={
                                <View style={{ alignItems: 'flex-end', gap: 3 }}>
                                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{money(d.amount)}</Text>
                                    <Pill label={tr(STATUS[d.status].label)} tone={STATUS[d.status].tone} />
                                </View>
                            }
                        />
                    ))}
                </Card>
            ) : null}
        </>
    );
}
