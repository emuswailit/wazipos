// components/saccoConsole/SaccoBillsConsole.tsx
//
// Sacco console → Bills (backend saccos/member_bills.py): a bill chosen members, or all of them, pay
// once, in one go or in parts. What they pay every month is a plan instead.
//   BillsConsole   the bills, a new one, and one bill: who has paid and who owes, another amount for
//                  one member (0 waives it), more members, closing or cancelling it
//   ChangeAmount   another amount for one member, with the reason (also used on a plan's period)

import saccoApi, { errorOf, isOk, KIND_META, type MemberBill, type PlanKind, type SaccoMember } from '@/api/saccoCommunityApi';
import { useAlert } from '@/components/common/AlertProvider';
import { CustomTextField } from '@/components/common/CustomTextField';
import { ChoiceChips, SheetButton, useListTokens } from '@/components/common/listScreen';
import { Pressable } from '@/components/common/StablePressable';
import { Banner, Card, day, Empty, KV, Loading, money, Pill, Progress, Row, Sheet, type IconName } from '@/components/ui/mobileKit';
import { t as tx } from '@/utils/i18n';
import { Ionicons } from '@expo/vector-icons';
import React, { useCallback, useEffect, useState } from 'react';
import { Text, View } from 'react-native';

type Status = MemberBill['status'];
const STATUS: Record<Status, { label: string; tone: 'warning' | 'neutral' | 'danger' }> = {
    OPEN: { label: 'Open', tone: 'warning' },
    CLOSED: { label: 'Closed', tone: 'neutral' },
    CANCELLED: { label: 'Cancelled', tone: 'danger' },
};
/** Loan repayments are billed from the loan itself. */
const FUNDS = (Object.keys(KIND_META) as PlanKind[]).filter((k) => k !== 'LOAN_REPAYMENT');
const inDays = (n: number) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);

export function BillsConsole({ sacco, canManage }: { sacco: string; canManage: boolean }) {
    const [status, setStatus] = useState<Status>('OPEN');
    const [list, setList] = useState<MemberBill[] | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [creating, setCreating] = useState(false);
    const [open, setOpen] = useState<string | null>(null);

    const load = useCallback(async () => {
        const res: any = await saccoApi.saccoBills(sacco, status).catch(() => null);
        if (isOk(res)) {
            setList((res.data.result ?? []).filter((b: MemberBill) => b.status === status));
            setError(null);
        } else setError(errorOf(res, tx('Could not load the bills.')));
    }, [sacco, status]);
    useEffect(() => {
        setList(null);
        void load();
    }, [load]);

    return (
        <>
            <Banner text={tx('A bill members pay once, in one go or in parts. For something they pay every month, use a plan.')} tone="info" />
            {canManage ? <SheetButton label={tx('New bill')} icon="add-circle-outline" onPress={() => setCreating(true)} /> : null}
            <ChoiceChips<Status> options={(Object.keys(STATUS) as Status[]).map((s) => ({ value: s, label: tx(STATUS[s].label) }))} value={status} onChange={setStatus} />
            {error ? <Banner text={error} tone="danger" action={{ label: tx('Try again'), onPress: load }} /> : null}
            {!list && !error ? <Loading /> : null}
            {list && !list.length ? <Empty icon="receipt-outline" title={tx('No bills here')} /> : null}
            {list && list.length ? (
                <Card padded={false}>
                    {list.map((b, i) => (
                        <Row
                            key={b.id}
                            first={i === 0}
                            icon={(KIND_META[b.kind] ?? KIND_META.OTHER).icon as IconName}
                            color={(KIND_META[b.kind] ?? KIND_META.OTHER).color}
                            title={b.title}
                            subtitle={tx('{members} members · due {day}', { members: b.members, day: day(b.due_on) })}
                            right={<Pill label={tx('{value} of {value2}', { value: money(b.collected), value2: money(b.expected) })} tone={Number(b.collected) >= Number(b.expected) ? 'success' : 'warning'} />}
                            onPress={() => setOpen(b.id)}
                        />
                    ))}
                </Card>
            ) : null}
            <NewBillSheet
                sacco={sacco}
                visible={creating}
                onClose={() => setCreating(false)}
                onCreated={(id) => {
                    setCreating(false);
                    setStatus('OPEN');
                    void load();
                    setOpen(id);
                }}
            />
            <BillSheet sacco={sacco} billId={open} canManage={canManage} onClose={() => setOpen(null)} onChanged={load} />
        </>
    );
}

/** Tick active members. `exclude`: people already on the bill. */
function MemberPicker({ sacco, value, onChange, exclude }: { sacco: string; value: string[]; onChange: (ids: string[]) => void; exclude?: string[] }) {
    const { theme } = useListTokens();
    const [list, setList] = useState<SaccoMember[] | null>(null);
    const [q, setQ] = useState('');
    const [shown, setShown] = useState(30);
    useEffect(() => {
        saccoApi.members(sacco, { status: 'ACTIVE' }).then((res: any) => setList(isOk(res) ? res.data.result ?? [] : []));
    }, [sacco]);
    if (!list) return <Loading />;
    const text = q.trim().toLowerCase();
    const found = list.filter((m) => !exclude?.includes(m.id)).filter((m) => !text || [m.name, m.phone].some((x) => x?.toLowerCase().includes(text)));
    return (
        <View style={{ gap: 4 }}>
            <CustomTextField label={tx('Find a member')} value={q} onChangeText={setQ} placeholder={tx('Name or phone')} />
            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12 }}>{value.length ? tx('{n} chosen', { n: value.length }) : tx('Nobody chosen yet')}</Text>
            {found.slice(0, shown).map((m) => {
                const on = value.includes(m.id);
                return (
                    <Pressable
                        key={m.id}
                        accessibilityRole="checkbox"
                        accessibilityState={{ checked: on }}
                        aria-checked={on}
                        accessibilityLabel={m.name}
                        onPress={() => onChange(on ? value.filter((x) => x !== m.id) : [...value, m.id])}
                        className="flex-row items-center"
                        style={{ gap: 10, minHeight: 44 }}
                    >
                        <Ionicons name={on ? 'checkbox' : 'square-outline'} size={21} color={theme.primary} />
                        <Text style={{ flex: 1, color: theme.text, fontFamily: theme.font.medium, fontSize: 13.5 }}>{m.name}</Text>
                    </Pressable>
                );
            })}
            {found.length > shown ? <SheetButton label={tx('Show more')} variant="secondary" onPress={() => setShown(shown + 50)} /> : null}
            {!found.length ? <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12.5 }}>{tx('No member matches.')}</Text> : null}
        </View>
    );
}

function NewBillSheet({ sacco, visible, onClose, onCreated }: { sacco: string; visible: boolean; onClose: () => void; onCreated: (id: string) => void }) {
    const [title, setTitle] = useState('');
    const [kind, setKind] = useState<PlanKind | null>(null);
    const [amount, setAmount] = useState('');
    const [due, setDue] = useState(inDays(14));
    const [who, setWho] = useState<'ALL' | 'SOME'>('ALL');
    const [members, setMembers] = useState<string[]>([]);
    const [description, setDescription] = useState('');
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState<string | null>(null);
    useEffect(() => {
        if (!visible) return;
        setTitle('');
        setKind(null);
        setAmount('');
        setDue(inDays(14));
        setWho('ALL');
        setMembers([]);
        setDescription('');
        setErr(null);
    }, [visible]);

    const save = async () => {
        if (!kind) return setErr(tx('Choose the fund the money goes to.'));
        if (!/^\d{4}-\d{2}-\d{2}$/.test(due.trim())) return setErr(tx('Write the due date as YYYY-MM-DD.'));
        if (who === 'SOME' && !members.length) return setErr(tx('Choose the members who pay this bill.'));
        setErr(null);
        setBusy(true);
        const res: any = await saccoApi
            .createBill(sacco, { title: title.trim(), kind, amount: Number(amount), due_on: due.trim(), members: who === 'ALL' ? 'ALL' : members, ...(description.trim() ? { description: description.trim() } : {}) })
            .catch(() => null);
        setBusy(false);
        if (isOk(res)) onCreated(res.data.bill.id);
        else setErr(errorOf(res, tx('The bill was not sent.')));
    };

    return (
        <Sheet
            visible={visible}
            onClose={onClose}
            title={tx('New bill')}
            subtitle={tx('They get an SMS and see it on the sacco\'s page.')}
            footer={<SheetButton label={Number(amount) > 0 ? tx('Bill {amount} each', { amount: money(amount) }) : tx('Send the bill')} icon="send-outline" loading={busy} loadingLabel={tx('Sending…')} disabled={!title.trim() || !(Number(amount) >= 10)} onPress={save} />}
        >
            <CustomTextField label={tx('What is it for?')} value={title} onChangeText={setTitle} placeholder={tx('e.g. Annual general meeting')} />
            <ChoiceChips<PlanKind> label={tx('Fund the money goes to')} required options={FUNDS.map((k) => ({ value: k, label: KIND_META[k].label }))} value={kind} onChange={setKind} />
            <CustomTextField label={tx('Amount each member pays (KES)')} value={amount} onChangeText={(v) => setAmount(v.replace(/[^\d]/g, ''))} keyboardType="number-pad" placeholder="500" />
            <CustomTextField label={tx('Due date (YYYY-MM-DD)')} value={due} onChangeText={setDue} />
            <CustomTextField label={tx('Details (optional)')} value={description} onChangeText={setDescription} multiline />
            <ChoiceChips<'ALL' | 'SOME'> label={tx('Who pays?')} options={[{ value: 'ALL', label: tx('All active members') }, { value: 'SOME', label: tx('Chosen members') }]} value={who} onChange={setWho} />
            {who === 'SOME' ? <MemberPicker sacco={sacco} value={members} onChange={setMembers} /> : null}
            {err ? <Banner text={err} tone="danger" /> : null}
        </Sheet>
    );
}

export function ChangeAmount({ name, amount, onSave, onCancel }: { name: string; amount: string; onSave: (amount: number, reason: string) => Promise<void>; onCancel: () => void }) {
    const [value, setValue] = useState(String(Number(amount)));
    const [reason, setReason] = useState('');
    const [busy, setBusy] = useState(false);
    return (
        <View style={{ gap: 10, padding: 12 }}>
            <CustomTextField label={tx('New amount for {name} (KES)', { name })} hint={tx('Enter 0 to waive it.')} value={value} onChangeText={(v) => setValue(v.replace(/[^\d]/g, ''))} keyboardType="number-pad" />
            <CustomTextField label={tx('Reason')} value={reason} onChangeText={setReason} />
            <View className="flex-row" style={{ gap: 8 }}>
                <SheetButton label={tx('Cancel')} variant="secondary" grow onPress={onCancel} />
                <SheetButton
                    label={tx('Save amount')}
                    grow
                    loading={busy}
                    disabled={!value || !reason.trim()}
                    onPress={async () => {
                        setBusy(true);
                        await onSave(Number(value), reason.trim());
                        setBusy(false);
                    }}
                />
            </View>
        </View>
    );
}

/** "Set to KES 0: on leave", under a member whose amount was changed. */
export const changedLine = (r: { changed?: boolean; amount?: string; reason?: string | null }) =>
    r.changed ? `${tx('Set to {amount}', { amount: money(r.amount) })}${r.reason ? `: ${r.reason}` : ''}` : null;

function BillSheet({ sacco, billId, canManage, onClose, onChanged }: { sacco: string; billId: string | null; canManage: boolean; onClose: () => void; onChanged: () => void }) {
    const alert = useAlert();
    const [bill, setBill] = useState<MemberBill | null>(null);
    const [err, setErr] = useState<string | null>(null);
    const [mode, setMode] = useState<'ADD' | 'CLOSE' | 'CANCEL' | null>(null);
    const [changing, setChanging] = useState<string | null>(null);
    const [adding, setAdding] = useState<string[]>([]);
    const [reason, setReason] = useState('');
    const [busy, setBusy] = useState(false);
    useEffect(() => {
        setBill(null);
        setErr(null);
        setMode(null);
        setChanging(null);
        setAdding([]);
        setReason('');
        if (!billId) return;
        saccoApi.billDetail(sacco, billId).then((res: any) => (isOk(res) ? setBill(res.data.bill) : setErr(errorOf(res, tx('Could not load the bill.')))));
    }, [sacco, billId]);

    const act = async (fn: () => Promise<any>, ok: string) => {
        setErr(null);
        setBusy(true);
        const res: any = await fn().catch(() => null);
        setBusy(false);
        if (!isOk(res)) return setErr(errorOf(res, tx('Try again.')));
        setBill(res.data.bill);
        setMode(null);
        setChanging(null);
        setAdding([]);
        setReason('');
        onChanged();
        alert(tx('Done'), ok, undefined, 'success');
    };

    const rows = bill?.rows ?? [];
    const manage = canManage && bill?.status === 'OPEN';
    const full = rows.filter((r) => Number(r.owed) <= 0).length;
    return (
        <Sheet visible={!!billId} onClose={onClose} title={bill?.title ?? tx('Bill')} subtitle={bill ? tx('{amount} each, by {due_on}', { amount: money(bill.amount), due_on: day(bill.due_on) }) : undefined}>
            {!bill && !err ? <Loading /> : null}
            {err ? <Banner text={err} tone="danger" /> : null}
            {bill ? (
                <>
                    {bill.status !== 'OPEN' ? <Pill label={tx(STATUS[bill.status].label)} tone={STATUS[bill.status].tone} /> : null}
                    {bill.description ? <Banner text={bill.description} tone="info" /> : null}
                    <KV label={tx('Fund')} value={bill.kind_label} />
                    <KV label={tx('Collected')} value={tx('{value} of {value2}', { value: money(bill.collected), value2: money(bill.expected) })} strong />
                    <Progress value={Number(bill.expected) ? Number(bill.collected) / Number(bill.expected) : 0} />
                    <KV label={tx('Members with nothing left to pay')} value={tx('{value} of {value2}', { value: full, value2: rows.length })} />
                    {bill.note ? <KV label={tx('Note')} value={bill.note} /> : null}
                    <Card padded={false}>
                        {rows.map((r, i) => {
                            const owes = Number(r.owed) > 0;
                            return (
                                <View key={r.member}>
                                    <Row
                                        first={i === 0}
                                        avatar={r.name}
                                        title={r.name}
                                        subtitle={[Number(r.paid) > 0 ? tx('Paid {paid}', { paid: money(r.paid) }) : null, changedLine(r)].filter(Boolean).join(' · ') || undefined}
                                        right={
                                            <View style={{ alignItems: 'flex-end', gap: 6 }}>
                                                <Pill label={owes ? tx('Owes {owed}', { owed: money(r.owed) }) : Number(r.amount) === 0 ? tx('Waived') : tx('Paid')} tone={owes ? 'warning' : 'success'} />
                                                {manage && owes ? (
                                                    <Pressable onPress={() => setChanging(r.member)} hitSlop={8} accessibilityRole="button" accessibilityLabel={tx('Change amount for {name}', { name: r.name })}>
                                                        <Pill label={tx('Change amount')} tone="brand" icon="create-outline" />
                                                    </Pressable>
                                                ) : null}
                                            </View>
                                        }
                                    />
                                    {changing === r.member ? (
                                        <ChangeAmount name={r.name} amount={r.amount} onCancel={() => setChanging(null)} onSave={(n, why) => act(() => saccoApi.changeBillLine(sacco, bill.id, r.member, n, why), tx('Amount changed for {name}.', { name: r.name }))} />
                                    ) : null}
                                </View>
                            );
                        })}
                    </Card>
                    {manage && !mode ? (
                        <>
                            <SheetButton label={tx('Add members')} icon="person-add-outline" variant="secondary" onPress={() => setMode('ADD')} />
                            <View className="flex-row" style={{ gap: 8 }}>
                                <SheetButton label={tx('Close bill')} variant="secondary" grow onPress={() => setMode('CLOSE')} />
                                <SheetButton label={tx('Cancel bill')} variant="danger" grow onPress={() => setMode('CANCEL')} />
                            </View>
                        </>
                    ) : null}
                    {mode === 'ADD' ? (
                        <>
                            <MemberPicker sacco={sacco} value={adding} onChange={setAdding} exclude={rows.map((r) => r.member)} />
                            <View className="flex-row" style={{ gap: 8 }}>
                                <SheetButton label={tx('Cancel')} variant="secondary" grow onPress={() => setMode(null)} />
                                <SheetButton label={tx('Add them')} grow loading={busy} disabled={!adding.length} onPress={() => act(() => saccoApi.addToBill(sacco, bill.id, adding), tx('Members added. They have been told.'))} />
                            </View>
                        </>
                    ) : null}
                    {mode === 'CLOSE' || mode === 'CANCEL' ? (
                        <>
                            <Banner
                                tone="warning"
                                text={
                                    mode === 'CLOSE'
                                        ? tx('Members can no longer pay it. What was paid stays with the sacco.')
                                        : tx('Members can no longer pay it. What they paid is owed back to them: the treasurer refunds it under Money.')
                                }
                            />
                            <CustomTextField label={mode === 'CLOSE' ? tx('Note (optional)') : tx('Reason')} value={reason} onChangeText={setReason} />
                            <View className="flex-row" style={{ gap: 8 }}>
                                <SheetButton label={tx('Keep it open')} variant="secondary" grow onPress={() => setMode(null)} />
                                <SheetButton
                                    label={mode === 'CLOSE' ? tx('Close bill') : tx('Cancel bill')}
                                    variant={mode === 'CLOSE' ? 'primary' : 'danger'}
                                    grow
                                    loading={busy}
                                    disabled={mode === 'CANCEL' && !reason.trim()}
                                    onPress={() => act(() => saccoApi.endBill(sacco, bill.id, mode, reason.trim() || undefined), mode === 'CLOSE' ? tx('The bill is closed.') : tx('The bill is cancelled.'))}
                                />
                            </View>
                        </>
                    ) : null}
                </>
            ) : null}
        </Sheet>
    );
}
