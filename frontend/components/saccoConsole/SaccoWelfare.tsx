// components/saccoConsole/SaccoWelfare.tsx
//
// Welfare collections (backend saccos/welfare.py), on top of the monthly welfare plan:
//   WelfareConsole  officials (Sacco console → Welfare): raise a collection whenever they decide,
//                   for a member's bereavement or another welfare event (illness, accident,
//                   disaster…), with the amount each member pays; see who paid; close it with
//                   what was handed over.
//   MemberWelfare   members (their sacco's page): every open collection and what they owe; pay
//                   from the wallet, then confirm with the OTP card on the sacco page (it picks up
//                   the AWAITING_PIN payment).

import saccoApi, {
    errorOf,
    isOk,
    WELFARE_EVENT,
    WELFARE_RELATION,
    type RaiseWelfareInput,
    type SaccoMember,
    type WelfareCase,
    type WelfareCaseDetail,
    type WelfareEventType,
    type WelfareRelation,
} from '@/api/saccoCommunityApi';
import { useAlert } from '@/components/common/AlertProvider';
import { CustomTextField } from '@/components/common/CustomTextField';
import { ChoiceChips, SheetButton, useListTokens } from '@/components/common/listScreen';
import { Banner, Card, day, Empty, KV, Loading, money, Pill, Progress, Row, Section, Sheet, type IconName } from '@/components/ui/mobileKit';
import React, { useCallback, useEffect, useState } from 'react';
import { Text } from 'react-native';
import { t as tx } from '@/utils/i18n';

const WELFARE_COLOR = '#ec4899';
const EVENTS = Object.keys(WELFARE_EVENT) as WelfareEventType[];
const RELATIONS = Object.keys(WELFARE_RELATION) as WelfareRelation[];

const amountLine = (c: WelfareCase) => tx('{amount} each, by {due_on}', { amount: money(c.amount_per_member), due_on: day(c.due_on) });

const isoToday = () => new Date().toISOString().slice(0, 10);
const isIsoDate = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v.trim());

/* ------------------------------------------------------------------ officials */

export function WelfareConsole({ sacco }: { sacco: string }) {
    const [status, setStatus] = useState<'OPEN' | 'CLOSED'>('OPEN');
    const [list, setList] = useState<WelfareCase[] | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [raising, setRaising] = useState(false);
    const [open, setOpen] = useState<string | null>(null);

    const load = useCallback(async () => {
        const res: any = await saccoApi.saccoWelfareCases(sacco, status).catch(() => null);
        if (isOk(res)) {
            setList(res.data.result ?? []);
            setError(null);
        } else setError(errorOf(res, tx('Could not load welfare collections.')));
    }, [sacco, status]);
    useEffect(() => {
        setList(null);
        void load();
    }, [load]);

    return (
        <>
            <Banner text={tx('Collections here are on top of the monthly welfare plan. Every member sees them and pays the amount you set.')} tone="info" />
            <SheetButton label={tx('Raise a welfare collection')} icon="heart-outline" onPress={() => setRaising(true)} />
            <ChoiceChips<'OPEN' | 'CLOSED'> options={[{ value: 'OPEN', label: tx('Open') }, { value: 'CLOSED', label: tx('Closed') }]} value={status} onChange={setStatus} />
            {error ? <Banner text={error} tone="danger" /> : null}
            {!list && !error ? <Loading /> : null}
            {list && !list.length ? (
                <Empty icon="heart-outline" title={status === 'OPEN' ? tx('No open collections') : tx('No closed collections')} text={tx('Raise one when a member is bereaved, unwell or hit by a loss.')} />
            ) : null}
            {list && list.length ? (
                <Card padded={false}>
                    {list.map((c, i) => (
                        <Row
                            key={c.id}
                            first={i === 0}
                            icon={WELFARE_EVENT[c.event_type]?.icon as IconName}
                            color={WELFARE_COLOR}
                            title={c.title}
                            subtitle={`${amountLine(c)} · ${tx('{collected} collected', { collected: money(c.collected) })}${c.expected ? ` / ${money(c.expected)}` : ''}`}
                            right={<Pill label={c.event_type_label} tone={c.status === 'OPEN' ? 'brand' : 'neutral'} />}
                            onPress={() => setOpen(c.id)}
                        />
                    ))}
                </Card>
            ) : null}
            <RaiseWelfare sacco={sacco} visible={raising} onClose={() => setRaising(false)} onRaised={() => { setRaising(false); setStatus('OPEN'); void load(); }} />
            <WelfareCaseSheet sacco={sacco} caseId={open} onClose={() => setOpen(null)} onChanged={load} />
        </>
    );
}

function RaiseWelfare({ sacco, visible, onClose, onRaised }: { sacco: string; visible: boolean; onClose: () => void; onRaised: () => void }) {
    const alert = useAlert();
    const { theme } = useListTokens();
    const [q, setQ] = useState('');
    const [found, setFound] = useState<SaccoMember[]>([]);
    const [member, setMember] = useState<SaccoMember | null>(null);
    const [event, setEvent] = useState<WelfareEventType>('BEREAVEMENT');
    const [title, setTitle] = useState('');
    const [relation, setRelation] = useState<WelfareRelation>('MEMBER');
    const [deceased, setDeceased] = useState('');
    const [died, setDied] = useState('');
    const [amount, setAmount] = useState('');
    const [due, setDue] = useState('');
    const [description, setDescription] = useState('');
    const [busy, setBusy] = useState(false);

    const reset = () => {
        setQ('');
        setFound([]);
        setMember(null);
        setEvent('BEREAVEMENT');
        setTitle('');
        setRelation('MEMBER');
        setDeceased('');
        setDied('');
        setAmount('');
        setDue('');
        setDescription('');
    };

    // Pick the member the collection is for.
    useEffect(() => {
        if (!visible || member) return;
        const h = setTimeout(async () => {
            const res: any = await saccoApi.members(sacco, { q: q.trim() || undefined, status: 'ACTIVE' }).catch(() => null);
            setFound(isOk(res) ? (res.data.result ?? []).slice(0, 8) : []);
        }, 300);
        return () => clearTimeout(h);
    }, [q, sacco, visible, member]);

    const bereavement = event === 'BEREAVEMENT';
    const problems: string[] = [];
    if (!member) problems.push(tx('Pick the member'));
    if (bereavement && relation !== 'MEMBER' && !deceased.trim()) problems.push(tx('Enter the name of the person who passed away'));
    if (!bereavement && !title.trim()) problems.push(tx('Say what the collection is for'));
    if (!(Number(amount) > 0)) problems.push(tx('Enter the amount per member'));
    if (!isIsoDate(due)) problems.push(tx('Enter the pay-by date as YYYY-MM-DD'));
    if (died.trim() && !isIsoDate(died)) problems.push(tx('Write the date of death as YYYY-MM-DD'));

    const save = async () => {
        if (!member || problems.length) return;
        const input: RaiseWelfareInput = {
            member: member.id,
            event_type: event,
            due_on: due.trim(),
            ...(description.trim() ? { description: description.trim() } : {}),
            amount_per_member: amount.trim(),
            ...(bereavement
                ? { relation, ...(deceased.trim() ? { deceased_name: deceased.trim() } : {}), ...(died.trim() ? { date_of_death: died.trim() } : {}) }
                : { title: title.trim() }),
        };
        setBusy(true);
        try {
            const res: any = await saccoApi.raiseWelfareCase(sacco, input);
            if (isOk(res)) {
                alert(tx('Collection raised'), res.data.response_message || tx('Members have been told.'), undefined, 'success');
                reset();
                onRaised();
            } else alert(tx('Not raised'), errorOf(res, tx('Try again.')));
        } finally {
            setBusy(false);
        }
    };

    return (
        <Sheet
            visible={visible}
            onClose={onClose}
            title={tx('Raise a welfare collection')}
            subtitle={tx('Every member is told by SMS and in the app.')}
            footer={<SheetButton label={tx('Raise collection')} icon="heart-outline" loading={busy} loadingLabel={tx('Raising…')} disabled={problems.length > 0} onPress={save} />}
        >
            {member ? (
                <Card padded={false}>
                    <Row first avatar={member.name} title={member.name} subtitle={member.phone ?? tx('Member')} right={<Text onPress={() => setMember(null)} style={{ color: theme.primary, fontFamily: theme.font.semibold }}>{tx('Change')}</Text>} />
                </Card>
            ) : (
                <>
                    <CustomTextField label={tx('Member')} value={q} onChangeText={setQ} placeholder={tx('Search by name or phone')} />
                    {found.length ? (
                        <Card padded={false}>
                            {found.map((m, i) => (
                                <Row key={m.id} first={i === 0} avatar={m.name} title={m.name} subtitle={m.phone ?? undefined} onPress={() => setMember(m)} />
                            ))}
                        </Card>
                    ) : null}
                </>
            )}

            <ChoiceChips<WelfareEventType> label={tx('What happened')} options={EVENTS.map((e) => ({ value: e, label: tx(WELFARE_EVENT[e].label) }))} value={event} onChange={setEvent} />
            {bereavement ? (
                <>
                    <ChoiceChips<WelfareRelation> label={tx('Who passed away')} options={RELATIONS.map((r) => ({ value: r, label: tx(WELFARE_RELATION[r]) }))} value={relation} onChange={setRelation} />
                    {relation !== 'MEMBER' ? <CustomTextField label={tx('Their name')} value={deceased} onChangeText={setDeceased} /> : null}
                    <CustomTextField label={tx('Date of death (optional)')} value={died} onChangeText={setDied} placeholder="YYYY-MM-DD" />
                </>
            ) : (
                <CustomTextField label={tx('What the collection is for')} value={title} onChangeText={setTitle} placeholder={tx('e.g. Hospital bill for Jane')} />
            )}

            <CustomTextField label={tx('Amount each member pays (KES)')} value={amount} onChangeText={setAmount} keyboardType="numeric" placeholder="500" />
            <CustomTextField label={tx('Pay by')} value={due} onChangeText={setDue} placeholder={`YYYY-MM-DD (${tx('e.g.')} ${isoToday()})`} />
            <CustomTextField label={tx('Note to members (optional)')} value={description} onChangeText={setDescription} multiline />
            {problems.length && (member || q) ? <Text style={{ color: theme.text, fontSize: 12 }}>{problems.join(' · ')}</Text> : null}
        </Sheet>
    );
}

function WelfareCaseSheet({ sacco, caseId, onClose, onChanged }: { sacco: string; caseId: string | null; onClose: () => void; onChanged: () => void }) {
    const alert = useAlert();
    const [detail, setDetail] = useState<WelfareCaseDetail | null>(null);
    const [closing, setClosing] = useState(false);
    const [handed, setHanded] = useState('');
    const [ref, setRef] = useState('');
    const [busy, setBusy] = useState(false);

    useEffect(() => {
        setDetail(null);
        setClosing(false);
        setHanded('');
        setRef('');
        if (!caseId) return;
        saccoApi.welfareCaseDetail(sacco, caseId).then((res: any) => {
            if (isOk(res)) setDetail(res.data.case);
            else alert(tx('Not loaded'), errorOf(res, tx('Try again.')));
        });
    }, [sacco, caseId]); // eslint-disable-line react-hooks/exhaustive-deps

    const close = async () => {
        if (!detail) return;
        setBusy(true);
        try {
            const res: any = await saccoApi.closeWelfareCase(sacco, detail.id, Number(handed) > 0 ? Number(handed) : undefined, ref.trim() || undefined);
            if (isOk(res)) {
                alert(tx('Closed'), tx('The collection is closed.'), undefined, 'success');
                onChanged();
                onClose();
            } else alert(tx('Not closed'), errorOf(res, tx('Try again.')));
        } finally {
            setBusy(false);
        }
    };

    const paidCount = detail ? detail.rows.filter((r) => Number(r.paid) > 0).length : 0;
    const expected = detail ? Number(detail.amount_per_member) * detail.rows.length : 0;
    return (
        <Sheet
            visible={!!caseId}
            onClose={onClose}
            title={detail?.title ?? tx('Welfare collection')}
            subtitle={detail ? amountLine(detail) : undefined}
            footer={
                detail?.status === 'OPEN' ? (
                    closing ? (
                        <SheetButton label={tx('Close collection')} icon="checkmark-done-outline" loading={busy} onPress={close} />
                    ) : (
                        <SheetButton label={tx('Record hand-over & close')} icon="checkmark-done-outline" variant="secondary" onPress={() => setClosing(true)} />
                    )
                ) : undefined
            }
        >
            {!detail ? <Loading /> : null}
            {detail ? (
                <>
                    <Card>
                        <KV label={tx('For')} value={`${detail.member_name} · ${detail.event_type_label}`} />
                        <KV label={tx('Collected')} value={money(detail.collected)} strong />
                        <KV label={tx('Expected')} value={money(expected)} />
                        <KV label={tx('Members who paid')} value={`${paidCount} / ${detail.rows.length}`} />
                        {detail.description ? <KV label={tx('Note')} value={detail.description} /> : null}
                        {detail.paid_out_amount ? <KV label={tx('Handed over')} value={`${money(detail.paid_out_amount)}${detail.paid_out_reference ? ` · ${detail.paid_out_reference}` : ''}`} /> : null}
                        {expected > 0 ? <Progress value={Math.min(1, Number(detail.collected) / expected)} tone="brand" /> : null}
                    </Card>
                    {closing ? (
                        <>
                            <CustomTextField label={tx('Amount handed to the family / member (KES, optional)')} value={handed} onChangeText={setHanded} keyboardType="numeric" />
                            <CustomTextField label={tx('Reference (optional)')} value={ref} onChangeText={setRef} placeholder={tx('e.g. bank transfer reference')} />
                        </>
                    ) : null}
                    <Section title={tx('Members')}>
                        <Card padded={false}>
                            {detail.rows.map((r, i) => (
                                <Row
                                    key={r.member}
                                    first={i === 0}
                                    avatar={r.name}
                                    title={r.name}
                                    subtitle={Number(r.paid) > 0 ? tx('Paid {paid}', { paid: money(r.paid) }) : tx('Nothing yet')}
                                    right={Number(r.owed) > 0 ? <Pill label={tx('Owes {owed}', { owed: money(r.owed) })} tone="warning" /> : <Pill label={tx('Paid')} tone="success" />}
                                />
                            ))}
                        </Card>
                    </Section>
                </>
            ) : null}
        </Sheet>
    );
}

/* ------------------------------------------------------------------ members */

export function MemberWelfare({ sacco, onPaid }: { sacco: string; onPaid: () => void }) {
    const alert = useAlert();
    const [list, setList] = useState<WelfareCase[] | null>(null);
    const [paying, setPaying] = useState<WelfareCase | null>(null);
    const [amount, setAmount] = useState('');
    const [busy, setBusy] = useState(false);

    const load = useCallback(async () => {
        const res: any = await saccoApi.welfareCases(sacco).catch(() => null);
        setList(isOk(res) ? (res.data.result ?? []).filter((c: WelfareCase) => c.status === 'OPEN') : []);
    }, [sacco]);
    useEffect(() => {
        void load();
    }, [load]);

    if (!list || !list.length) return null;

    const start = (c: WelfareCase) => {
        setAmount(String(Number(c.my_owed ?? 0) || ''));
        setPaying(c);
    };
    const pay = async () => {
        if (!paying || !(Number(amount) > 0)) return;
        setBusy(true);
        try {
            const res: any = await saccoApi.payWelfare(sacco, paying.id, Number(amount));
            if (isOk(res)) {
                setPaying(null);
                void load();
                onPaid(); // the sacco page shows the OTP card for this payment
            } else alert(tx('Not sent'), errorOf(res, tx('The payment could not be prepared.')));
        } finally {
            setBusy(false);
        }
    };

    return (
        <Section title={tx('Welfare collections')} hint={tx('Raised by the officials, on top of the monthly welfare.')}>
            <Card padded={false}>
                {list.map((c, i) => {
                    const owes = Number(c.my_owed ?? 0);
                    const gave = Number(c.my_paid ?? 0);
                    const canPay = owes > 0;
                    return (
                        <Row
                            key={c.id}
                            first={i === 0}
                            icon={WELFARE_EVENT[c.event_type]?.icon as IconName}
                            color={WELFARE_COLOR}
                            title={c.title}
                            subtitle={`${amountLine(c)}${gave > 0 ? ` · ${tx('you paid {paid}', { paid: money(gave) })}` : ''}`}
                            right={canPay ? <Pill label={tx('Pay {owed}', { owed: money(owes) })} tone="brand" /> : <Pill label={tx('Paid')} tone="success" />}
                            onPress={canPay ? () => start(c) : undefined}
                        />
                    );
                })}
            </Card>
            <Sheet
                visible={!!paying}
                onClose={() => setPaying(null)}
                title={paying?.title ?? tx('Welfare')}
                subtitle={paying ? amountLine(paying) : undefined}
                footer={<SheetButton label={tx('Pay from my wallet')} icon="send-outline" loading={busy} loadingLabel={tx('Preparing…')} disabled={!(Number(amount) > 0)} onPress={pay} />}
            >
                {paying?.description ? <Banner text={paying.description} tone="info" /> : null}
                <CustomTextField label={tx('Amount (KES)')} value={amount} onChangeText={setAmount} keyboardType="numeric" />
            </Sheet>
        </Section>
    );
}
