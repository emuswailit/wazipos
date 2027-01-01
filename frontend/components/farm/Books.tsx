// components/farm/Books.tsx — money: expenses (the shared expenses app, per project / plot, with
// receipts), and the balance sheet at the year end (stock, livestock, equipment less depreciation,
// money owed, plus cash, land and loans typed in).

import { C } from '@/utils/looks';
import farmsApi, { ksh, type BalanceSheet } from '@/api/farmsApi';
import { useAlert } from '@/components/common/AlertProvider';
import { CustomTextField } from '@/components/common/CustomTextField';
import { AdminFormSheet, ChoiceChips, FormRow, FormSection, SegmentedControl, SheetButton, StatChip, useListTokens } from '@/components/common/listScreen';
import { Card, DateRange, daysAgo, IconButton, Muted, PickList, Pill, Row, Status, today, useFields, useLoad, useSubmit } from '@/components/transport/ui';
import React, { useState } from 'react';
import { Text, View } from 'react-native';
import { t } from '@/utils/i18n';

type View_ = 'EXPENSES' | 'BALANCE';

export default function Books() {
    const [view, setView] = useState<View_>('EXPENSES');
    return (
        <View style={{ gap: 12 }}>
            <SegmentedControl<View_>
                value={view}
                onChange={setView}
                options={[
                    { key: 'EXPENSES', label: t('Expenses') },
                    { key: 'BALANCE', label: t('Balance sheet') },
                ]}
            />
            <Muted>{t('Each project’s profit and loss is under Projects; sales under Produce & sales.')}</Muted>
            {view === 'EXPENSES' ? <Expenses /> : <Balance />}
        </View>
    );
}

function Expenses() {
    const alert = useAlert();
    const [range, setRange] = useState({ from: daysAgo(29), to: today() });
    const list = useLoad<any>(() => farmsApi.expenses(range), [range.from, range.to]);
    const [adding, setAdding] = useState(false);
    const remove = (id: string) =>
        alert(t('Remove this expense?'), undefined, [
            { text: t('Keep'), style: 'cancel' },
            {
                text: t('Remove'),
                style: 'destructive',
                onPress: async () => {
                    try {
                        await farmsApi.removeExpense(id);
                        void list.reload();
                    } catch (e: any) {
                        alert(t('Not removed'), e?.message, undefined, 'danger');
                    }
                },
            },
        ]);
    const d = list.data;
    return (
        <Card title={t('Expenses')} sub={t('Input purchases and repairs are added automatically.')} right={<SheetButton label={t('Add expense')} icon="add" onPress={() => setAdding(true)} />}>
            <DateRange from={range.from} to={range.to} onChange={(from, to) => setRange({ from, to })} />
            {d ? (
                <>
                    <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                        <StatChip label={t('Total')} value={ksh(d.total)} color={C.danger} />
                        {Object.entries(d.by_category as Record<string, string>).map(([k, v]) => (
                            <StatChip key={k} label={k.toLowerCase()} value={ksh(v)} />
                        ))}
                    </View>
                    <Row head cells={['Date', 'What', t("Project / plot"), 'Amount', '']} flex={[0.9, 1.8, 1.3, 0.9, 0.6]} />
                    {d.expenses.map((x: any) => (
                        <Row
                            key={x.id}
                            flex={[0.9, 1.8, 1.3, 0.9, 0.6]}
                            cells={[
                                x.spent_on,
                                `${x.category.toLowerCase()}${x.note ? `: ${x.note}` : ''}${x.payee ? ` (${x.payee})` : ''}`,
                                x.project?.title ?? x.plot?.title ?? '—',
                                ksh(x.amount),
                                x.automatic ? <Pill key="a" label="auto" color={C.quiet} /> : <IconButton key="r" icon="trash-outline" label="" color={C.danger} onPress={() => remove(x.id)} />,
                            ]}
                        />
                    ))}
                    {!d.expenses.length ? <Muted>{t('No expenses in these dates.')}</Muted> : null}
                </>
            ) : (
                <Status error={list.error} loading={list.loading} />
            )}
            {adding ? <ExpenseSheet categories={d?.categories ?? []} onClose={() => setAdding(false)} onSaved={() => { setAdding(false); void list.reload(); }} /> : null}
        </Card>
    );
}

function ExpenseSheet({ categories, onClose, onSaved }: { categories: string[]; onClose: () => void; onSaved: () => void }) {
    const projects = useLoad(() => farmsApi.projects('ACTIVE'));
    const plots = useLoad(() => farmsApi.plots());
    const { v, set, bind } = useFields({ category: categories[0] ?? 'OTHER', amount: '', spent_on: today(), project: '', plot: '', payee: '', receipt_number: '', note: '' });
    const s = useSubmit();
    return (
        <AdminFormSheet visible onClose={onClose} title={t('Add expense')} icon="receipt-outline" submitting={s.saving} error={s.error} onSubmit={() => void s.run(() => farmsApi.saveExpense(v), onSaved)}>
            <ChoiceChips label={t('Kind')} options={categories.map((c) => ({ value: c, label: c.charAt(0) + c.slice(1).toLowerCase() }))} value={v.category} onChange={(x) => set('category', x)} />
            <FormRow>
                <CustomTextField label={t('Amount (KES)')} required keyboardType="decimal-pad" {...bind('amount')} />
                <CustomTextField label={t('Date')} {...bind('spent_on')} />
            </FormRow>
            <FormRow>
                <CustomTextField label={t('Paid to')} {...bind('payee')} />
                <CustomTextField label={t('Receipt no.')} {...bind('receipt_number')} />
            </FormRow>
            <CustomTextField label={t('What for')} {...bind('note')} />
            <FormSection title={t('Charge it to')} hint={t('So the project’s profit and loss includes it.')}>
                <PickList label={t('Project')} options={(projects.data ?? []).map((p) => ({ id: p.id, title: p.title }))} value={v.project} onChange={(x: string) => set('project', x)} allowNone />
                <PickList label={t('Plot')} options={(plots.data ?? []).map((p) => ({ id: p.id, title: p.title }))} value={v.plot} onChange={(x: string) => set('plot', x)} allowNone />
            </FormSection>
        </AdminFormSheet>
    );
}

function Balance() {
    const { theme } = useListTokens();
    const year = new Date().getFullYear();
    const [asOf, setAsOf] = useState<string>('');
    const bs = useLoad<BalanceSheet>(() => farmsApi.balanceSheet(asOf || undefined), [asOf]);
    const items = useLoad(() => farmsApi.balanceItems());
    const [adding, setAdding] = useState(false);
    const b = bs.data;
    const line = (label: string, value: string, note?: string, strong?: boolean) => (
        <View key={`${label}-${note}`} style={{ paddingVertical: 5, borderBottomWidth: 1, borderBottomColor: C.a(C.line, 0.2) }}>
            <View className="flex-row">
                <Text style={{ flex: 1, color: theme.text, fontFamily: strong ? theme.font.bold : theme.font.medium, fontSize: 14 }}>{label}</Text>
                <Text style={{ color: theme.text, fontFamily: strong ? theme.font.bold : theme.font.medium, fontSize: 14 }}>{value}</Text>
            </View>
            {note ? <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12.5 }}>{note}</Text> : null}
        </View>
    );
    return (
        <View style={{ gap: 12 }}>
            <View className="flex-row flex-wrap items-end" style={{ gap: 8 }}>
                <View style={{ width: 170 }}>
                    <CustomTextField label={t('As at')} placeholder={`${year}-12-31`} value={asOf} onChangeText={setAsOf} />
                </View>
                <SheetButton label={t('31 Dec {value}', { value: year - 1 })} variant="ghost" onPress={() => setAsOf(`${year - 1}-12-31`)} />
                <SheetButton label={t('Today')} variant="ghost" onPress={() => setAsOf('')} />
                <View style={{ flex: 1 }} />
                <SheetButton label={t('Add cash, land or loan')} icon="add" variant="secondary" onPress={() => setAdding(true)} />
            </View>
            {!b ? (
                <Status error={bs.error} loading={bs.loading} />
            ) : (
                <>
                    <Card title={t('Balance sheet · {farm}', { farm: b.farm })} sub={t('As at {as_of}. {note}', { as_of: b.as_of, note: b.note })}>
                        <Text style={{ color: theme.textDark, fontFamily: theme.font.bold, fontSize: 12.5, textTransform: 'uppercase' }}>{t('What the farm owns')}</Text>
                        {b.assets.map((a) => line(`${a.group}: ${a.title}`, ksh(a.amount), a.note))}
                        {line(t("Total assets"), ksh(b.total_assets), undefined, true)}
                        <Text style={{ color: theme.textDark, fontFamily: theme.font.bold, fontSize: 12.5, textTransform: 'uppercase', marginTop: 8 }}>{t('What the farm owes')}</Text>
                        {b.liabilities.map((a) => line(`${a.group}: ${a.title}`, ksh(a.amount), a.note))}
                        {!b.liabilities.length ? <Muted>{t('Nothing owed recorded.')}</Muted> : null}
                        {line(t("Total liabilities"), ksh(b.total_liabilities), undefined, true)}
                        {line(t("Owner’s equity (assets − liabilities)"), ksh(b.equity), undefined, true)}
                    </Card>
                    <Card title={t('The year: {from} → {to}', { from: b.year.from, to: b.year.to })} sub={b.year.note}>
                        {line('Sales', ksh(b.year.sales))}
                        {line(t("Inputs used"), `− ${ksh(b.year.inputs_used)}`)}
                        {line('Expenses', `− ${ksh(b.year.expenses)}`)}
                        {line('Labour', `− ${ksh(b.year.labour)}`)}
                        {line('Depreciation', `− ${ksh(b.year.depreciation)}`)}
                        {line(t("Profit for the year"), ksh(b.year.profit), undefined, true)}
                    </Card>
                </>
            )}
            <Card title={t('Typed-in items')} sub={t('Cash, bank and M-Pesa; land; money owed; loans. The latest value counts.')}>
                {(items.data?.items ?? []).map((i: any) => (
                    <Row key={i.id} cells={[i.title, i.kind_label, ksh(i.amount), i.as_of]} />
                ))}
                {items.data && !items.data.items.length ? <Muted>{t('Add the farm’s cash, land and loans for a full balance sheet.')}</Muted> : null}
            </Card>
            {adding ? (
                <ItemSheet
                    kinds={items.data?.kinds ?? []}
                    onClose={() => setAdding(false)}
                    onSaved={() => {
                        setAdding(false);
                        void items.reload();
                        void bs.reload();
                    }}
                />
            ) : null}
        </View>
    );
}

function ItemSheet({ kinds, onClose, onSaved }: { kinds: { key: string; label: string }[]; onClose: () => void; onSaved: () => void }) {
    const { v, set, bind } = useFields({ kind: 'CASH', title: '', amount: '', as_of: today(), note: '' });
    const s = useSubmit();
    return (
        <AdminFormSheet visible onClose={onClose} title={t('Balance sheet item')} icon="wallet-outline" submitting={s.saving} error={s.error} onSubmit={() => void s.run(() => farmsApi.saveBalanceItem(v), onSaved)}>
            <ChoiceChips label={t('What')} options={kinds.map((k) => ({ value: k.key, label: k.label }))} value={v.kind} onChange={(x) => set('kind', x)} />
            <CustomTextField label={t('Name')} placeholder={t('Equity Bank, M-Pesa, 5 acres Limuru, KCB loan…')} {...bind('title')} />
            <FormRow>
                <CustomTextField label={t('Amount (KES)')} required keyboardType="decimal-pad" {...bind('amount')} />
                <CustomTextField label={t('As of')} {...bind('as_of')} />
            </FormRow>
            <CustomTextField label={t('Note')} {...bind('note')} />
        </AdminFormSheet>
    );
}
