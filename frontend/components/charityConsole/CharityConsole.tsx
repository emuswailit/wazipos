// components/charityConsole/CharityConsole.tsx
//
// Charity console (owner, CharitySuperAdmin, charity officers) — api/charitiesApi.ts:
//   Wallet card  the charity's own JamboPay wallet: number, balance, open it (owner)
//   Overview     raised this month / total, paid out, latest donations
//   Campaigns    donation campaigns: title, story, minimum amount, suggested amounts,
//                target, end date, open / closed; a campaign's donations and payouts
//   Donations    every donation (scheduled reconciling happens on the server)
//   Payouts      send from the wallet to mobile money, till, paybill, bank or another
//                JamboPay wallet; the wallet holder approves each with the OTP SMSed to them
//   Officers     chair, treasurer, secretary, officer
//   Settings     category, registration number (for verification), tagline, about, listing
// Also: CharityDesk — WaziPOS admins verify / reject charities.

import { C } from '@/utils/looks';
import charitiesApi, {
    CATEGORY_META,
    errorOf,
    isOk,
    SEND_META,
    type Campaign,
    type Charity,
    type CharityCategory,
    type CharityConsole as Console,
    type Donation,
    type Payout,
    type SendType,
} from '@/api/charitiesApi';
import entitiesApi from '@/api/entitiesApi';
import { useAlert } from '@/components/common/AlertProvider';
import { CustomTextField } from '@/components/common/CustomTextField';
import { ChoiceChips, FormRow, SearchField, SheetButton, useListTokens, useTextFilter } from '@/components/common/listScreen';
import { Pressable } from '@/components/common/StablePressable';
import { CampaignCard } from '@/components/community/Charities';
import { Banner, Card, day, Empty, gradient, KV, Loading, money, Pill, Row, Screen, Section, Sheet, Stat, StatGrid, Tabs, type IconName } from '@/components/ui/mobileKit';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from 'expo-router';
import React, { useCallback, useEffect, useState } from 'react';
import { Switch, Text, View } from 'react-native';
import { t, tr } from '@/utils/i18n';

type Tab = 'OVERVIEW' | 'CAMPAIGNS' | 'DONATIONS' | 'PAYOUTS' | 'OFFICERS' | 'SETTINGS';

const MONEY_STATUS: Record<string, { label: string; tone: 'warning' | 'info' | 'success' | 'danger' }> = {
    AWAITING_PIN: { label: 'Needs OTP', tone: 'warning' },
    PENDING: { label: 'Pending', tone: 'info' },
    SUCCESS: { label: 'Done', tone: 'success' },
    FAILED: { label: 'Failed', tone: 'danger' },
};
const VERIFY_TONE = { PENDING: 'warning', VERIFIED: 'success', REJECTED: 'danger' } as const;

export default function CharityConsole() {
    const [charities, setCharities] = useState<Charity[] | null>(null);
    const [charity, setCharity] = useState('');
    const [data, setData] = useState<Console | null>(null);
    const [tab, setTab] = useState<Tab>('OVERVIEW');
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);

    useFocusEffect(
        useCallback(() => {
            charitiesApi.myConsoles().then((res: any) => {
                if (isOk(res)) {
                    const list: Charity[] = res.data.result ?? [];
                    setCharities(list);
                    setCharity((c) => c || list[0]?.id || '');
                } else setError(errorOf(res, t("Could not load your charities.")));
            });
        }, []),
    );
    const load = useCallback(async () => {
        if (!charity) return;
        setLoading(true);
        try {
            const res: any = await charitiesApi.console(charity);
            if (isOk(res)) {
                setData(res.data.console);
                setError(null);
            } else setError(errorOf(res, t("Could not load the charity.")));
        } finally {
            setLoading(false);
        }
    }, [charity]);
    useEffect(() => {
        void load();
    }, [load]);

    return (
        <Screen title={t('Charity console')} subtitle={data?.title} refreshing={loading && !!data} onRefresh={load} maxWidth={900}>
            {charities && charities.length > 1 ? <ChoiceChips<string> options={charities.map((c) => ({ value: c.id, label: c.title }))} value={charity} onChange={setCharity} /> : null}
            {charities && !charities.length ? <Empty icon="heart-outline" title={t('You don\'t run a charity')} text={t('Create one from the Business tab (Start selling → Charity), or ask its owner to appoint you.')} /> : null}
            {error ? <Banner text={error} tone="danger" /> : null}
            {!data && charity ? <Loading /> : null}
            {data ? (
                <>
                    {data.verification !== 'VERIFIED' ? (
                        <Banner
                            tone={data.verification === 'REJECTED' ? 'danger' : 'warning'}
                            text={
                                data.verification === 'REJECTED'
                                    ? t('WaziPOS did not verify the charity{value}. Update the registration under Settings to resubmit.', { value: data.verification_note ? `: ${data.verification_note}` : '' })
                                    : t('Waiting for WaziPOS to verify the charity. Donors can find it once verified. Add the registration number under Settings.')
                            }
                        />
                    ) : null}
                    <WalletCard data={data} onChanged={load} />
                    <Tabs<Tab>
                        value={tab}
                        onChange={setTab}
                        options={[
                            { value: 'OVERVIEW', label: t('Overview'), icon: 'speedometer-outline' },
                            { value: 'CAMPAIGNS', label: t('Campaigns'), icon: 'megaphone-outline' },
                            { value: 'DONATIONS', label: t('Donations'), icon: 'heart-outline' },
                            { value: 'PAYOUTS', label: t('Payouts'), icon: 'send-outline', badge: data.awaiting_pin || undefined },
                            { value: 'OFFICERS', label: t('Officers'), icon: 'shield-outline' },
                            { value: 'SETTINGS', label: t('Settings'), icon: 'settings-outline' },
                        ]}
                    />
                    {tab === 'OVERVIEW' ? <Overview data={data} /> : null}
                    {tab === 'CAMPAIGNS' ? <Campaigns data={data} onChanged={load} /> : null}
                    {tab === 'DONATIONS' ? <Donations charity={data.id} campaigns={data.campaigns_list} /> : null}
                    {tab === 'PAYOUTS' ? <Payouts data={data} onChanged={load} /> : null}
                    {tab === 'OFFICERS' ? <Officers charity={data.id} /> : null}
                    {tab === 'SETTINGS' ? <Settings data={data} onChanged={load} /> : null}
                </>
            ) : null}
        </Screen>
    );
}

/* ------------------------------------------------------------------ wallet */

function WalletCard({ data, onChanged }: { data: Console; onChanged: () => void }) {
    const { theme } = useListTokens();
    const alert = useAlert();
    const [busy, setBusy] = useState(false);
    const w = data.wallet;
    const open = async () => {
        setBusy(true);
        try {
            const res: any = await charitiesApi.openWallet(data.id);
            if (isOk(res)) {
                alert(t('Wallet open'), t('Donations now land in the charity wallet.'), undefined, 'success');
                onChanged();
            } else alert(t('Not opened'), errorOf(res, t("The wallet could not be opened.")));
        } finally {
            setBusy(false);
        }
    };
    const active = w.status === 'ACTIVE';
    return (
        <View className="rounded-3xl p-5" style={[{ gap: 8 }, gradient(active ? C.primary : C.quietFill, active ? C.quietFill : C.quietFill)]}>
            <View className="flex-row items-center justify-between gap-3">
                <Text style={{ flexShrink: 1, color: 'rgba(255,255,255,0.85)', fontFamily: theme.font.bold, fontSize: 12.5, letterSpacing: 0.8, textTransform: 'uppercase' }}>{t('Charity wallet')}</Text>
                <Pill label={active ? t('Active') : t('Not open')} color="#fff" />
            </View>
            <Text style={{ color: '#fff', fontFamily: theme.font.bold, fontSize: 30, letterSpacing: -0.5 }}>{active ? (w.balance === null || w.balance === undefined ? t('Balance unavailable') : money(w.balance)) : '—'}</Text>
            <Text style={{ color: 'rgba(255,255,255,0.88)', fontFamily: theme.font.medium, fontSize: 13 }}>
                {active ? t('JamboPay wallet {account_number} · held by {value}', { account_number: w.account_number, value: w.holder ?? t('the owner') }) : w.note || t('Opened on the owner’s JamboPay profile (ID, date of birth, gender and a confirmed phone).')}
            </Text>
            {!active ? (
                <Pressable onPress={open} disabled={busy} className="self-start rounded-full px-4 py-2 mt-1" style={{ backgroundColor: '#fff' }}>
                    <Text style={{ color: C.strong, fontFamily: theme.font.bold, fontSize: 13.5 }}>{busy ? t('Opening…') : t('Open the charity wallet')}</Text>
                </Pressable>
            ) : null}
        </View>
    );
}

/* ------------------------------------------------------------------ overview */

function Overview({ data }: { data: Console }) {
    return (
        <>
            <StatGrid>
                <Stat label={t('Raised this month')} value={money(data.raised_this_month, { compact: true })} icon="trending-up-outline" tone="success" />
                <Stat label={t('Raised in total')} value={money(data.raised, { compact: true })} icon="heart-outline" tone="brand" />
                <Stat label={t('Donors')} value={String(data.donors ?? 0)} icon="people-outline" tone="info" />
                <Stat label={t('Paid out')} value={money(data.paid_out, { compact: true })} icon="send-outline" />
            </StatGrid>
            <Section title={t('Latest donations')}>
                {!data.recent.length ? <Empty icon="heart-outline" title={t('No donations yet')} text={t('Share the charity, and start a campaign.')} /> : null}
                {data.recent.length ? (
                    <Card padded={false}>
                        {data.recent.map((d, i) => (
                            <DonationRow key={d.id} d={d} first={i === 0} />
                        ))}
                    </Card>
                ) : null}
            </Section>
        </>
    );
}

function DonationRow({ d, first }: { d: Donation; first?: boolean }) {
    const { theme } = useListTokens();
    const st = MONEY_STATUS[d.status];
    return (
        <Row
            first={first}
            avatar={d.donor}
            color={C.strong}
            title={d.donor}
            subtitle={[d.appeal_title ?? 'General', d.method === 'WALLET' ? 'Wallet' : 'Mobile money', new Date(d.created).toLocaleString(), d.message ? `“${d.message}”` : null].filter(Boolean).join(' · ')}
            right={
                <View style={{ alignItems: 'flex-end', gap: 3 }}>
                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{money(d.amount)}</Text>
                    <Pill label={st.label} tone={st.tone} />
                </View>
            }
        />
    );
}

/* ------------------------------------------------------------------ campaigns */

function Campaigns({ data, onChanged }: { data: Console; onChanged: () => void }) {
    const [editing, setEditing] = useState<Campaign | 'new' | null>(null);
    return (
        <>
            <SheetButton label={t('New campaign')} icon="add-circle-outline" onPress={() => setEditing('new')} />
            {!data.campaigns_list.length ? <Empty icon="megaphone-outline" title={t('No campaigns yet')} text={t('Start a donation campaign with a minimum amount, a target and an end date.')} /> : null}
            {data.campaigns_list.map((c) => (
                <View key={c.id} style={{ gap: 6 }}>
                    <CampaignCard campaign={c} onPress={() => setEditing(c)} />
                    {!c.is_active ? <Pill label={t('Closed — tap to edit')} /> : null}
                </View>
            ))}
            <CampaignEditor charity={data.id} campaign={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); onChanged(); }} />
        </>
    );
}

function CampaignEditor({ charity, campaign, onClose, onSaved }: { charity: string; campaign: Campaign | 'new' | null; onClose: () => void; onSaved: () => void }) {
    const alert = useAlert();
    const { theme } = useListTokens();
    const existing = campaign && campaign !== 'new' ? campaign : null;
    const [title, setTitle] = useState('');
    const [story, setStory] = useState('');
    const [min, setMin] = useState('100');
    const [suggested, setSuggested] = useState('');
    const [target, setTarget] = useState('');
    const [ends, setEnds] = useState('');
    const [active, setActive] = useState(true);
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState<string | null>(null);

    useEffect(() => {
        setTitle(existing?.title ?? '');
        setStory(existing?.story ?? '');
        setMin(existing ? String(Number(existing.minimum_amount)) : '100');
        setSuggested(existing?.suggested_amounts?.join(', ') ?? '');
        setTarget(existing?.target_amount ? String(Number(existing.target_amount)) : '');
        setEnds(existing?.ends_on ?? '');
        setActive(existing?.is_active ?? true);
        setErr(null);
    }, [campaign]); // eslint-disable-line react-hooks/exhaustive-deps

    const save = async () => {
        setBusy(true);
        setErr(null);
        try {
            const res: any = await charitiesApi.saveCampaign(charity, {
                ...(existing ? { appeal: existing.id } : {}),
                title: title.trim(),
                story,
                minimum_amount: min,
                suggested_amounts: suggested,
                target_amount: target,
                ends_on: ends,
                is_active: active,
            });
            if (isOk(res)) {
                alert(t('Saved'), active ? t('Donors can give to this campaign.') : t('The campaign is closed.'), undefined, 'success');
                onSaved();
            } else setErr(errorOf(res, t("The campaign could not be saved.")));
        } finally {
            setBusy(false);
        }
    };

    return (
        <Sheet visible={!!campaign} onClose={onClose} title={existing ? t('Edit campaign') : t('New campaign')} subtitle={existing ? t('{raised} raised so far', { raised: money(existing.raised) }) : t('Donors give from their wallet or by M-Pesa / Airtel')} footer={<SheetButton label={t('Save campaign')} icon="save-outline" loading={busy} disabled={!title.trim() || !Number(min)} onPress={save} />}>
            <CustomTextField label={t('Campaign name')} value={title} onChangeText={setTitle} placeholder={t('e.g. School fees for 50 girls')} />
            <CustomTextField label={t('Story')} value={story} onChangeText={setStory} multiline placeholder={t('What the money will do, and for whom')} />
            <FormRow>
                <CustomTextField label={t('Minimum donation (KES)')} value={min} onChangeText={(v) => setMin(v.replace(/[^\d]/g, ''))} keyboardType="number-pad" />
                <CustomTextField label={t('Target (KES, optional)')} value={target} onChangeText={(v) => setTarget(v.replace(/[^\d]/g, ''))} keyboardType="number-pad" />
            </FormRow>
            <CustomTextField label={t('Suggested amounts')} value={suggested} onChangeText={setSuggested} placeholder="e.g. 200, 500, 1000" hint={t('Quick picks for donors; each at least the minimum.')} />
            <CustomTextField label={t('Ends on (optional)')} value={ends} onChangeText={setEnds} placeholder="YYYY-MM-DD" />
            <View className="flex-row items-center" style={{ gap: 12 }}>
                <Text style={{ flex: 1, color: theme.text, fontFamily: theme.font.semibold, fontSize: 14.5 }}>{t('Open for donations')}</Text>
                <Switch value={active} onValueChange={setActive} trackColor={{ true: theme.primary, false: undefined }} />
            </View>
            {err ? <Banner text={err} tone="danger" /> : null}
        </Sheet>
    );
}

/* ------------------------------------------------------------------ donations */

function Donations({ charity, campaigns }: { charity: string; campaigns: Campaign[] }) {
    const [appeal, setAppeal] = useState('');
    const [list, setList] = useState<Donation[] | null>(null);
    const [q, setQ] = useState('');
    const shown = useTextFilter(list, q, (d) => [d.donor, d.reference, d.appeal_title, d.message, d.amount]);
    useEffect(() => {
        setList(null);
        charitiesApi.donations(charity, appeal ? { appeal } : {}).then((res: any) => setList(isOk(res) ? res.data.result ?? [] : []));
    }, [charity, appeal]);
    const total = (list ?? []).filter((d) => d.status === 'SUCCESS').reduce((s, d) => s + Number(d.amount), 0);
    return (
        <>
            {campaigns.length ? <Tabs<string> value={appeal} onChange={setAppeal} options={[{ value: '', label: t('All') }, ...campaigns.map((c) => ({ value: c.id, label: c.title }))]} /> : null}
            {!list ? <Loading /> : null}
            {list ? <KV label={t('Received (shown)')} value={money(total)} strong /> : null}
            {list && !list.length ? <Empty icon="heart-outline" title={t('No donations yet')} /> : null}
            {list?.length ? <SearchField variant="mobile" value={q} onChangeText={setQ} placeholder={t('Donor, ref or campaign')} /> : null}
            {list?.length && q.trim() && !shown.length ? <Empty icon="search-outline" title={t('No donations match “{q}”', { q: q.trim() })} /> : null}
            {shown.length ? (
                <Card padded={false}>
                    {shown.map((d, i) => (
                        <DonationRow key={d.id} d={d} first={i === 0} />
                    ))}
                </Card>
            ) : null}
        </>
    );
}

/* ------------------------------------------------------------------ payouts */

function Payouts({ data, onChanged }: { data: Console; onChanged: () => void }) {
    const { theme } = useListTokens();
    const alert = useAlert();
    const [list, setList] = useState<Payout[] | null>(null);
    const [q, setQ] = useState('');
    const shown = useTextFilter(list, q, (p) => [p.destination_name, p.destination_number, p.destination_ref, p.reference, p.purpose, p.amount]);
    const [creating, setCreating] = useState(false);
    const [approving, setApproving] = useState<Payout | null>(null);
    const [pin, setPin] = useState('');
    const [busy, setBusy] = useState(false);

    const load = useCallback(async () => {
        const res: any = await charitiesApi.payouts(data.id).catch(() => null);
        setList(isOk(res) ? res.data.result ?? [] : []);
    }, [data.id]);
    useEffect(() => {
        void load();
    }, [load]);

    const approve = async () => {
        if (!approving) return;
        setBusy(true);
        try {
            const res: any = await charitiesApi.authorizePayout(data.id, approving.id, pin.trim());
            if (isOk(res)) {
                alert(t('Sent'), t('The payout is on its way.'), undefined, 'success');
                setApproving(null);
                setPin('');
                void load();
                onChanged();
            } else alert(t('Not sent'), errorOf(res, t("The payout was not authorised.")));
        } finally {
            setBusy(false);
        }
    };
    const resend = async (p: Payout) => {
        const res: any = await charitiesApi.resendPayoutOtp(data.id, p.id);
        if (isOk(res)) alert(t('OTP sent'), t('Check your phone for the new OTP.'), undefined, 'success');
        else alert(t('Not sent'), errorOf(res, 'Try again.'));
    };
    const cancel = async (p: Payout) => {
        const res: any = await charitiesApi.cancelPayout(data.id, p.id);
        if (isOk(res)) void load();
        else alert(t('Not cancelled'), errorOf(res, 'Try again.'));
    };

    const active = data.wallet.status === 'ACTIVE';
    return (
        <>
            {!active ? <Banner text={t('Open the charity wallet first.')} tone="warning" /> : <SheetButton label={t('New payout')} icon="send-outline" onPress={() => setCreating(true)} />}
            {!data.is_holder && active ? <Banner text={t('Payouts you prepare are approved by {value} with the OTP JamboPay texts them.', { value: data.wallet.holder ?? t('the wallet holder') })} tone="info" /> : null}
            {!list ? <Loading /> : null}
            {list && !list.length ? <Empty icon="send-outline" title={t('No payouts yet')} text={t('Send money from the charity wallet to mobile money, a till, paybill, bank or another JamboPay wallet.')} /> : null}
            {list?.length ? <SearchField variant="mobile" value={q} onChangeText={setQ} placeholder={t('Recipient or number')} /> : null}
            {list?.length && q.trim() && !shown.length ? <Empty icon="search-outline" title={t('No payouts match “{q}”', { q: q.trim() })} /> : null}
            {shown.map((p) => {
                const st = MONEY_STATUS[p.status];
                const meta = SEND_META[p.destination_type];
                return (
                    <Card key={p.id}>
                        <View className="flex-row items-center" style={{ gap: 10 }}>
                            <View className="w-10 h-10 rounded-xl items-center justify-center" style={{ backgroundColor: `${theme.primary}14` }}>
                                <Ionicons name={meta.icon as IconName} size={19} color={theme.primary} />
                            </View>
                            <View style={{ flex: 1, minWidth: 0 }}>
                                <Text numberOfLines={1} style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>
                                    {money(p.amount)} → {p.destination_name || p.destination_number}
                                </Text>
                                <Text numberOfLines={2} style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>
                                    {[meta.label, p.destination_type === 'PAYBILL' ? `${p.destination_ref} · ${p.destination_number}` : p.destination_number, p.purpose, `by ${p.requested_by ?? '—'}`, day(p.created)].filter(Boolean).join(' · ')}
                                </Text>
                            </View>
                            <Pill label={st.label} tone={st.tone} />
                        </View>
                        {p.note && p.status !== 'SUCCESS' ? <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>{p.note}</Text> : null}
                        {p.status === 'AWAITING_PIN' ? (
                            <View className="flex-row" style={{ gap: 8 }}>
                                <SheetButton label={t('Cancel')} variant="secondary" grow onPress={() => cancel(p)} />
                                {data.is_holder ? <SheetButton label={t('New OTP')} variant="secondary" grow onPress={() => resend(p)} /> : null}
                                {data.is_holder ? <SheetButton label={t('Approve with OTP')} icon="lock-closed-outline" grow onPress={() => { setApproving(p); setPin(''); }} /> : null}
                            </View>
                        ) : null}
                    </Card>
                );
            })}
            <PayoutSheet data={data} visible={creating} onClose={() => setCreating(false)} onPrepared={(p) => { setCreating(false); void load(); onChanged(); if (data.is_holder) setApproving(p); }} />
            <Sheet visible={!!approving} onClose={() => setApproving(null)} title={t('Approve payout')} subtitle={approving ? t("{value} to {value2}", { value: money(approving.amount), value2: approving.destination_name || approving.destination_number }) : undefined} footer={<SheetButton label={t('Send')} icon="send-outline" loading={busy} disabled={!pin.trim()} onPress={approve} />}>
                <CustomTextField label="OTP" value={pin} onChangeText={setPin} keyboardType="number-pad" maxLength={8} hint={t('Enter the OTP we sent to your phone by SMS')} />
            </Sheet>
        </>
    );
}

function PayoutSheet({ data, visible, onClose, onPrepared }: { data: Console; visible: boolean; onClose: () => void; onPrepared: (p: Payout) => void }) {
    const { theme } = useListTokens();
    const [kind, setKind] = useState<SendType>('MOBILE');
    const [amount, setAmount] = useState('');
    const [number, setNumber] = useState('');
    const [business, setBusiness] = useState('');
    const [bank, setBank] = useState('');
    const [banks, setBanks] = useState<{ id: string; title: string }[]>([]);
    const [name, setName] = useState('');
    const [purpose, setPurpose] = useState('');
    const [appeal, setAppeal] = useState('');
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState<string | null>(null);

    useEffect(() => {
        if (kind !== 'BANK' || banks.length) return;
        entitiesApi.getBanks().then((res: any) => {
            const list = res?.data?.results ?? (Array.isArray(res?.data) ? res.data : []);
            setBanks(list.map((b: any) => ({ id: String(b.id), title: `${b.title}${b.bank_code ? ` (${b.bank_code})` : ''}` })));
        });
    }, [kind, banks.length]);
    useEffect(() => {
        if (visible) setErr(null);
    }, [visible]);

    const submit = async () => {
        setBusy(true);
        setErr(null);
        try {
            const res: any = await charitiesApi.requestPayout(data.id, {
                amount: Number(amount),
                destination_type: kind,
                destination_number: number.trim(),
                ...(kind === 'PAYBILL' ? { business_number: business.trim() } : {}),
                ...(kind === 'BANK' ? { bank } : {}),
                destination_name: name.trim() || undefined,
                purpose: purpose.trim() || undefined,
                appeal: appeal || undefined,
            });
            if (isOk(res)) {
                setAmount('');
                setNumber('');
                setPurpose('');
                onPrepared(res.data.payout);
            } else setErr(errorOf(res, t("The payout could not be prepared.")));
        } finally {
            setBusy(false);
        }
    };

    const bal = data.wallet.balance ? Number(data.wallet.balance) : null;
    return (
        <Sheet
            visible={visible}
            onClose={onClose}
            title={t('New payout')}
            subtitle={bal !== null ? t('Wallet balance {bal}', { bal: money(bal) }) : t('From the charity wallet')}
            footer={<SheetButton label={t('Prepare payout')} icon="arrow-forward" loading={busy} disabled={!Number(amount) || !number.trim() || (kind === 'PAYBILL' && !business.trim()) || (kind === 'BANK' && !bank)} onPress={submit} />}
        >
            <ChoiceChips<SendType> label={t('Send to')} options={(Object.keys(SEND_META) as SendType[]).map((k) => ({ value: k, label: SEND_META[k].label, icon: SEND_META[k].icon as IconName }))} value={kind} onChange={setKind} />
            <CustomTextField label={t('Amount (KES)')} value={amount} onChangeText={(v) => setAmount(v.replace(/[^\d]/g, ''))} keyboardType="number-pad" />
            {kind === 'PAYBILL' ? <CustomTextField label={t('Paybill number')} value={business} onChangeText={setBusiness} keyboardType="number-pad" placeholder="e.g. 247247" /> : null}
            {kind === 'BANK' ? (
                banks.length ? (
                    <ChoiceChips<string> label={t('Bank')} options={banks.map((b) => ({ value: b.id, label: b.title }))} value={bank} onChange={setBank} />
                ) : (
                    <Banner text={t('Loading banks…')} tone="info" />
                )
            ) : null}
            <CustomTextField label={tr(SEND_META[kind].numberLabel)} value={number} onChangeText={setNumber} keyboardType={kind === 'MOBILE' || kind === 'TILL' ? 'phone-pad' : 'default'} />
            <CustomTextField label={t('Paid to (name)')} value={name} onChangeText={setName} placeholder={t('e.g. St Mary\'s School')} />
            <CustomTextField label={t('Purpose')} value={purpose} onChangeText={setPurpose} placeholder={t('e.g. Term 1 fees')} />
            {data.campaigns_list.length ? <ChoiceChips<string> label={t('From campaign (optional)')} options={[{ value: '', label: t('General') }, ...data.campaigns_list.map((c) => ({ value: c.id, label: c.title }))]} value={appeal} onChange={setAppeal} /> : null}
            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>{t('The wallet holder approves every payout with an OTP JamboPay sends to their phone.')}</Text>
            {err ? <Banner text={err} tone="danger" /> : null}
        </Sheet>
    );
}

/* ------------------------------------------------------------------ officers */

const ROLES = [
    { value: 'CHAIR', label: 'Chair / director' },
    { value: 'TREASURER', label: 'Treasurer' },
    { value: 'SECRETARY', label: 'Secretary' },
    { value: 'OFFICER', label: 'Officer' },
];

function Officers({ charity }: { charity: string }) {
    const alert = useAlert();
    const [list, setList] = useState<any[] | null>(null);
    const [adding, setAdding] = useState(false);
    const [phone, setPhone] = useState('');
    const [role, setRole] = useState('TREASURER');
    const load = useCallback(async () => {
        const res: any = await charitiesApi.officers(charity).catch(() => null);
        setList(isOk(res) ? res.data.result ?? [] : []);
    }, [charity]);
    useEffect(() => {
        void load();
    }, [load]);
    const save = async () => {
        const res: any = await charitiesApi.saveOfficer(charity, phone.replace(/\s+/g, ''), role);
        if (isOk(res)) {
            setAdding(false);
            setPhone('');
            void load();
        } else alert(t('Not saved'), errorOf(res, 'Try again.'));
    };
    return (
        <>
            <SheetButton label={t('Appoint an officer')} icon="shield-checkmark-outline" onPress={() => setAdding(true)} />
            {!list ? <Loading /> : null}
            {list?.length ? (
                <Card padded={false}>
                    {list.map((o, i) => (
                        <Row
                            key={o.id}
                            first={i === 0}
                            avatar={o.name}
                            title={o.name}
                            subtitle={`${o.role === 'OWNER' ? t("Owner · wallet holder") : ROLES.find((r) => r.value === o.role)?.label ?? o.role} · ${o.phone ?? ''}`}
                            right={
                                o.role === 'OWNER' ? (
                                    <Pill label={t('Owner')} tone="brand" />
                                ) : (
                                    <Pressable onPress={async () => { const r: any = await charitiesApi.removeOfficer(charity, o.id); if (isOk(r)) void load(); }} hitSlop={8}>
                                        <Ionicons name="trash-outline" size={18} color={C.danger} />
                                    </Pressable>
                                )
                            }
                        />
                    ))}
                </Card>
            ) : null}
            <Sheet visible={adding} onClose={() => setAdding(false)} title={t('Appoint an officer')} subtitle={t('Officers run campaigns and prepare payouts.')} footer={<SheetButton label={t('Save')} icon="save-outline" disabled={!phone.trim()} onPress={save} />}>
                <CustomTextField label={t('Phone number')} value={phone} onChangeText={setPhone} keyboardType="phone-pad" placeholder="0712345678" />
                <ChoiceChips<string> label={t('Role')} options={ROLES} value={role} onChange={setRole} />
            </Sheet>
        </>
    );
}

/* ------------------------------------------------------------------ settings */

function Settings({ data, onChanged }: { data: Console; onChanged: () => void }) {
    const { theme } = useListTokens();
    const alert = useAlert();
    const [category, setCategory] = useState<CharityCategory>(data.category);
    const [reg, setReg] = useState(data.registration_number ?? '');
    const [tagline, setTagline] = useState(data.tagline ?? '');
    const [about, setAbout] = useState(data.about ?? '');
    const [website, setWebsite] = useState(data.website ?? '');
    const [listed, setListed] = useState(data.is_listed);
    const [busy, setBusy] = useState(false);
    const save = async () => {
        setBusy(true);
        try {
            const res: any = await charitiesApi.saveProfile(data.id, { category, registration_number: reg, tagline, about, website, is_listed: listed });
            if (isOk(res)) {
                alert(t('Saved'), t('Charity details saved.'), undefined, 'success');
                onChanged();
            } else alert(t('Not saved'), errorOf(res, 'Try again.'));
        } finally {
            setBusy(false);
        }
    };
    return (
        <Card>
            <KV label={t('Verification')} value={<Pill label={data.verification.charAt(0) + data.verification.slice(1).toLowerCase()} tone={VERIFY_TONE[data.verification]} />} />
            <ChoiceChips<CharityCategory> label={t('Cause')} options={(Object.keys(CATEGORY_META) as CharityCategory[]).map((k) => ({ value: k, label: CATEGORY_META[k].label }))} value={category} onChange={setCategory} />
            <CustomTextField label={t('Registration number (NGO / PBO / CBO / trust)')} value={reg} onChangeText={setReg} hint={t('WaziPOS checks it before donors can find the charity.')} />
            <CustomTextField label={t('Tagline')} value={tagline} onChangeText={setTagline} placeholder={t('One line on what you do')} />
            <CustomTextField label={t('About')} value={about} onChangeText={setAbout} multiline />
            <CustomTextField label={t('Website')} value={website} onChangeText={setWebsite} autoCapitalize="none" />
            <View className="flex-row items-center" style={{ gap: 12 }}>
                <Text style={{ flex: 1, color: theme.text, fontFamily: theme.font.semibold, fontSize: 14.5 }}>{t('Listed in Community → Charities')}</Text>
                <Switch value={listed} onValueChange={setListed} trackColor={{ true: theme.primary, false: undefined }} />
            </View>
            <SheetButton label={t('Save details')} icon="save-outline" loading={busy} onPress={save} />
        </Card>
    );
}

/* ------------------------------------------------------------------ WaziPOS admins */

export function CharityDesk() {
    const { theme } = useListTokens();
    const alert = useAlert();
    const [status, setStatus] = useState<'PENDING' | 'VERIFIED' | 'REJECTED'>('PENDING');
    const [list, setList] = useState<any[] | null>(null);
    const [q, setQ] = useState('');
    const shown = useTextFilter(list, q, (c) => [c.title, c.registration_number, c.town, c.code, c.category_label]);
    const [deciding, setDeciding] = useState<any | null>(null);
    const [note, setNote] = useState('');
    const load = useCallback(async () => {
        setList(null);
        const res: any = await charitiesApi.desk(status).catch(() => null);
        setList(isOk(res) ? res.data.result ?? [] : []);
    }, [status]);
    useEffect(() => {
        void load();
    }, [load]);
    const decide = async (decision: 'VERIFY' | 'REJECT') => {
        const res: any = await charitiesApi.decide(deciding.id, decision, note.trim() || undefined);
        if (isOk(res)) {
            setDeciding(null);
            setNote('');
            void load();
        } else alert(t('Not saved'), errorOf(res, 'Try again.'));
    };
    return (
        <Screen title={t('Charities desk')} subtitle={t('Verify charities before donors can find them')}>
            <Tabs<'PENDING' | 'VERIFIED' | 'REJECTED'>
                value={status}
                onChange={setStatus}
                options={[
                    { value: 'PENDING', label: t('Waiting'), icon: 'time-outline' },
                    { value: 'VERIFIED', label: t('Verified'), icon: 'checkmark-circle-outline' },
                    { value: 'REJECTED', label: t('Rejected'), icon: 'close-circle-outline' },
                ]}
            />
            {!list ? <Loading /> : null}
            {list && !list.length ? <Empty icon="heart-outline" title={t('Nothing here')} /> : null}
            {list?.length ? <SearchField variant="mobile" value={q} onChangeText={setQ} placeholder={t('Name or town')} /> : null}
            {list?.length && q.trim() && !shown.length ? <Empty icon="search-outline" title={t('No charities match “{q}”', { q: q.trim() })} /> : null}
            {shown.map((c) => (
                <Card key={c.id} onPress={() => { setDeciding(c); setNote(c.verification_note ?? ''); }}>
                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15 }}>{c.title}</Text>
                    <KV label={t('Registration')} value={c.registration_number || 'Not given'} />
                    <KV label={t('Owner')} value={`${c.owner ?? '—'} · ${c.owner_phone ?? ''}`} />
                    <KV label={t('Wallet')} value={c.wallet?.status === 'ACTIVE' ? c.wallet.account_number : 'Not open'} />
                    <KV label={t('Cause')} value={c.category_label} />
                </Card>
            ))}
            <Sheet visible={!!deciding} onClose={() => setDeciding(null)} title={deciding?.title ?? ''} subtitle={t('Check the registration with the NGO / PBO board before verifying.')}>
                {deciding?.about ? <Text style={{ color: theme.text, fontSize: 14 }}>{deciding.about}</Text> : null}
                <CustomTextField label={t('Note to the charity')} value={note} onChangeText={setNote} multiline placeholder={t('Required when rejecting')} />
                <FormRow>
                    <SheetButton label={t('Reject')} variant="danger" grow disabled={!note.trim()} onPress={() => decide('REJECT')} />
                    <SheetButton label={t('Verify')} icon="checkmark" grow onPress={() => decide('VERIFY')} />
                </FormRow>
            </Sheet>
        </Screen>
    );
}
