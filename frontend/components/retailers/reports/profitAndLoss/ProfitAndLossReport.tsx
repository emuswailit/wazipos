// components/retailers/reports/profitAndLoss/ProfitAndLossReport.tsx
//
// Profit & loss for a period as statement lines (revenue → gross profit → net
// profit), with headline numbers, expense breakdowns and the stock position.
// Kept on the device per period.

import { C } from '@/utils/looks';
import retailersApi from '@/api/retailersApi';
import { AdminListView, ConfigDetailsSheet, DetailsDock, type AdminListConfig } from '@/components/common/listScreen';
import { usePaged } from '@/hooks/useCachedList';
import React, { useMemo, useState } from 'react';

import { BreakdownCard, HeadlineCard, matches, money, num, PeriodBar, pct, ReportHeader, shareRows, titleCase, usePeriod, useReport, useVariant } from '../ReportKit';
import { t, tr } from '@/utils/i18n';

/* ------------------------------------------------------------- types */

export interface PlRevenue {
    orders_count: number;
    gross_sales: string;
    tax_collected: string;
    discounts: string;
    item_discounts?: string;
    counter_discounts?: string;
    shipping_charged: string;
    net_sales: string;
    returns_value: string;
    net_revenue: string;
    paid_total: string;
}
export interface PlExpenseCategory {
    category_id: string | null;
    category: string;
    amount: string;
    count: number;
}
export interface PlCogs {
    sold_cost: string;
    returned_cost: string;
    net_cogs: string;
    units_sold: string;
    units_returned: string;
    expense_categories: PlExpenseCategory[];
    expense_categories_total: string;
    total: string;
}
interface PlPaymentFees {
    fees: string;
    transactions: number;
}
interface PlWriteOffBreakdown {
    reason: string;
    cost: string;
    quantity: number;
}
interface PlWriteOffs {
    total_cost: string;
    total_quantity: number;
    breakdown: PlWriteOffBreakdown[];
}
export interface PlOperatingExpenses {
    categories: PlExpenseCategory[];
    categories_total: string;
    payment_fees: PlPaymentFees;
    inventory_write_offs: PlWriteOffs;
    total: string;
}
export interface PlStockPosition {
    units: number;
    cost_value: string;
    retail_value: string;
}
export interface ProfitAndLossData {
    period: { from: string; to: string; days: number };
    entity: { id: string; title: string };
    revenue: PlRevenue;
    cogs: PlCogs;
    gross_profit: string;
    gross_margin_percent: string;
    operating_expenses: PlOperatingExpenses;
    net_profit: string;
    net_margin_percent: string;
    stock_position: PlStockPosition;
}

/* ------------------------------------------------------------- statement */

type Section = 'Revenue' | 'Cost of sales' | 'Operating expenses' | 'Result';
interface Line {
    key: string;
    section: Section;
    label: string;
    amount: number;
    /** Shown with a minus: it reduces profit. */
    deduct?: boolean;
    total?: boolean;
    note?: string;
}

function statement(p: ProfitAndLossData): Line[] {
    const n = Number;
    const rv = p.revenue;
    const cg = p.cogs;
    const ox = p.operating_expenses;
    // Net sales = gross − discounts + delivery (tax is collected for KRA, not
    // income). Discounts are derived so the lines always add up, including
    // till (counter) discounts.
    const gross = n(rv.gross_sales);
    const ship = n(rv.shipping_charged);
    const netSales = n(rv.net_sales);
    const discounts = Math.max(0, gross + ship - netSales);
    const counter = n(rv.counter_discounts ?? 0);
    const cogsExtras = cg.expense_categories.reduce((s, c) => s + n(c.amount), 0);
    return [
        { key: 'gross', section: 'Revenue', label: t('Gross sales'), amount: gross, note: t("{orders_count} orders, before tax", { orders_count: rv.orders_count }) },
        { key: 'disc', section: 'Revenue', label: t('Discounts'), amount: discounts, deduct: true, note: counter > 0 ? t("{value} given at the till", { value: money(counter) }) : undefined },
        { key: 'ship', section: 'Revenue', label: t('Delivery charged'), amount: ship },
        { key: 'ns', section: 'Revenue', label: t('Net sales'), amount: netSales, total: true, note: n(rv.tax_collected) ? t("Excludes {value} tax collected", { value: money(rv.tax_collected) }) : t("Excludes tax") },
        { key: 'ret', section: 'Revenue', label: t('Customer returns'), amount: n(rv.returns_value), deduct: true },
        { key: 'rev', section: 'Revenue', label: t('Net revenue'), amount: n(rv.net_revenue), total: true, note: t("{value} paid so far", { value: money(rv.paid_total) }) },
        { key: 'cogs', section: 'Cost of sales', label: t('Cost of goods sold'), amount: n(cg.net_cogs), deduct: true, note: t("{value} sold · {value2} returned, at buying price", { value: num(cg.units_sold), value2: num(cg.units_returned) }) },
        ...cg.expense_categories.map((c, i) => ({ key: `cg-${c.category_id ?? i}`, section: 'Cost of sales' as Section, label: titleCase(c.category), amount: n(c.amount), deduct: true, note: t("{count} expenses", { count: c.count }) })),
        { key: 'gp', section: 'Result', label: t('Gross profit'), amount: n(p.gross_profit), total: true, note: t("{value} margin · net revenue − {value2} cost of sales", { value: pct(p.gross_margin_percent), value2: money(n(cg.net_cogs) + cogsExtras) }) },
        ...ox.categories.map((c, i) => ({ key: `ox-${c.category_id ?? i}`, section: 'Operating expenses' as Section, label: titleCase(c.category), amount: n(c.amount), deduct: true, note: t("{count} expenses", { count: c.count }) })),
        { key: 'fees', section: 'Operating expenses', label: t('Payment fees'), amount: n(ox.payment_fees.fees), deduct: true, note: t("{transactions} payments", { transactions: ox.payment_fees.transactions }) },
        { key: 'wo', section: 'Operating expenses', label: t('Stock written off'), amount: n(ox.inventory_write_offs.total_cost), deduct: true, note: t("{value} units expired or damaged", { value: num(ox.inventory_write_offs.total_quantity) }) },
        { key: 'ox', section: 'Operating expenses', label: t('Total operating expenses'), amount: n(ox.total), deduct: true, total: true },
        { key: 'np', section: 'Result', label: t('Net profit'), amount: n(p.net_profit), total: true, note: t("{value} margin · gross profit − operating expenses", { value: pct(p.net_margin_percent) }) },
    ];
}

const SECTION_ICON: Record<Section, any> = { Revenue: 'trending-up-outline', 'Cost of sales': 'cube-outline', 'Operating expenses': 'receipt-outline', Result: 'stats-chart-outline' };
const lineValue = (l: Line) => `${l.deduct && l.amount ? '− ' : ''}${money(Math.abs(l.amount))}`;
const lineColor = (l: Line) => (l.deduct ? C.danger : l.total ? (l.amount < 0 ? C.danger : C.strong) : undefined);

const config: AdminListConfig<Line> = {
    title: 'Profit & loss',
    noun: ['line', 'lines'],
    icon: 'stats-chart-outline',
    searchPlaceholder: 'Search lines…',
    emptyMessage: 'No figures for this period.',
    keyOf: (l) => l.key,
    titleOf: (l) => l.label,
    subtitleOf: (l) => l.note ?? null,
    avatarOf: (l) => ({ icon: SECTION_ICON[l.section] }),
    badgesOf: (l) => [{ label: tr(l.section), tone: l.total ? 'success' : l.deduct ? 'danger' : 'info' }],
    metricOf: (l) => ({ value: lineValue(l), label: l.total ? 'total' : l.deduct ? 'cost' : 'income', color: lineColor(l) }),
    primaryColumn: { label: 'Line', flex: 2 },
    columns: [
        { key: 'section', label: 'Section', flex: 1.2, render: (l) => tr(l.section) },
        { key: 'note', label: 'Detail', flex: 1.4, render: (l) => l.note || '—' },
        { key: 'amount', label: 'Amount', flex: 1, align: 'right', render: (l) => lineValue(l) },
    ],
};

export default function ProfitAndLossReport() {
    const variant = useVariant();
    const period = usePeriod('MONTH');
    const r = useReport<ProfitAndLossData>(`pnl:${period.from}:${period.to}`, () => retailersApi.getProfitAndLossAction({ from: period.from || undefined, to: period.to || undefined }));
    const rep = r.report;

    const [query, setQuery] = useState('');
    const [viewing, setViewing] = useState<Line | null>(null);
    const rows = useMemo(() => (rep ? statement(rep) : []).filter((l) => matches(query, l.label, l.section, l.note)), [rep, query]);
    const paged = usePaged(rows, `${query}|${period.from}|${period.to}`);
    const ox = rep?.operating_expenses;
    const expenseRows = rep ? [...rep.cogs.expense_categories, ...rep.operating_expenses.categories] : [];

    return (
        <DetailsDock placeholder={t('Pick a line to see it here.')} pane={<ConfigDetailsSheet config={config} item={viewing} onClose={() => setViewing(null)} />}>
            <AdminListView<Line>
                variant={variant}
                config={config}
                query={query}
                setQuery={setQuery}
                onRefresh={r.refresh}
                refreshing={r.refreshing}
                sourceLabel={r.sourceLabel}
                sourceTone={r.source}
                lastSyncedTime={r.lastSynced}
                error={r.error}
                {...paged}
                hidePagination
                onPressItem={setViewing}
                stats={[
                    { label: t('Net revenue'), value: money(rep?.revenue.net_revenue) },
                    { label: t('Gross profit'), value: money(rep?.gross_profit) },
                    { label: t('Net profit'), value: money(rep?.net_profit), color: Number(rep?.net_profit) < 0 ? C.danger : C.strong },
                    { label: t('Net margin'), value: pct(rep?.net_margin_percent) },
                ]}
                header={
                    <ReportHeader controls={<PeriodBar state={period} options={['MONTH', 'LAST_MONTH', '30D', 'YEAR', 'CUSTOM']} />}>
                        {rep ? (
                            <>
                                <HeadlineCard
                                    icon={Number(rep.net_profit) < 0 ? 'trending-down' : 'trending-up'}
                                    label={t('Net profit')}
                                    value={money(rep.net_profit)}
                                    sub={t('{pct} of net revenue {net_revenue}', { pct: pct(rep.net_margin_percent), net_revenue: money(rep.revenue.net_revenue) })}
                                    color={Number(rep.net_profit) < 0 ? C.danger : C.strong}
                                />
                                <HeadlineCard icon="pie-chart-outline" label={t('Gross profit')} value={money(rep.gross_profit)} sub={t('{pct} margin after cost of goods', { pct: pct(rep.gross_margin_percent) })} />
                                <HeadlineCard icon="layers-outline" label={t('Stock on hand')} value={money(rep.stock_position.cost_value)} sub={t('{units} units · {retail_value} at retail', { units: num(rep.stock_position.units), retail_value: money(rep.stock_position.retail_value) })} color={C.strong} />
                                <BreakdownCard
                                    title={t('Where the money went')}
                                    icon="receipt-outline"
                                    accent={C.danger}
                                    rows={[
                                        ...shareRows(expenseRows, (c) => Number(c.amount), (c) => ({ label: titleCase(c.category), value: money(c.amount), sub: t("{count} expenses", { count: c.count }) })),
                                        ...(Number(ox?.payment_fees.fees) > 0 ? [{ label: t('Payment fees'), value: money(ox?.payment_fees.fees), sub: t("{transactions} payments", { transactions: ox?.payment_fees.transactions }) }] : []),
                                    ]}
                                    empty={t("No expenses recorded in this period.")}
                                />
                                {ox && ox.inventory_write_offs.breakdown.length ? (
                                    <BreakdownCard
                                        title={t('Stock written off')}
                                        icon="trash-outline"
                                        accent={C.quiet}
                                        rows={shareRows(ox.inventory_write_offs.breakdown, (w) => Number(w.cost), (w) => ({ label: titleCase(w.reason), value: money(w.cost), sub: t("{value} units", { value: num(w.quantity) }) }))}
                                    />
                                ) : null}
                            </>
                        ) : null}
                    </ReportHeader>
                }
            />
        </DetailsDock>
    );
}
