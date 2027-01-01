// components/admin/agents/agentsConfig.tsx
//
// How an agent (and an agent's commission) shows in the admin and agent lists.

import { C } from '@/utils/looks';
import type { Agent, AgentCommission } from '@/api/agentsApi';
import { formatDate, textOr, type AdminBadge, type AdminListConfig } from '@/components/admin/kit';
import { formatKES } from '@/components/admin/subscriptionPayments/subscriptionPaymentsConfig';
import { t } from '@/utils/i18n';

export const percent = (v: string | number | null | undefined) => `${Number(v ?? 0).toLocaleString(undefined, { maximumFractionDigits: 2 })}%`;

export const agentsConfig: AdminListConfig<Agent> = {
    title: 'Agents',
    noun: ['agent', 'agents'],
    icon: 'people-circle-outline',
    searchPlaceholder: 'Name, email or phone',
    addLabel: 'Add agent',
    emptyMessage: 'Make a user an agent: they register users and businesses and earn a share of those businesses’ subscription fees.',
    keyOf: (a) => a.id,
    titleOf: (a) => textOr(a.name, a.email),
    subtitleOf: (a) => [a.phone, a.email].filter(Boolean).join(' · ') || null,
    avatarOf: (a) => ({ label: a.name || a.email }),
    badgesOf: (a): AdminBadge[] => [
        a.is_blacklisted
            ? { label: t('Blacklisted'), tone: 'danger', icon: 'ban-outline' }
            : a.is_active
                ? { label: t('Active'), tone: 'success', icon: 'checkmark-circle' }
                : { label: t('Inactive'), tone: 'neutral', icon: 'pause-circle-outline' },
        { label: t("{value} commission", { value: percent(a.commission_percentage) }), tone: 'violet', icon: 'pie-chart-outline' },
    ],
    metaOf: (a) => (a.created ? t("Since {value}", { value: formatDate(a.created) }) : null),
    metaIcon: 'calendar-outline',
    metricOf: (a) => ({ value: formatKES(a.commission_pending), label: 'owed', color: Number(a.commission_pending) > 0 ? C.quiet : undefined }),
    primaryColumn: { label: 'Agent', flex: 2.2 },
    columns: [
        { key: 'rate', label: 'Commission', flex: 0.9, render: (a) => percent(a.commission_percentage) },
        { key: 'users', label: 'Users', flex: 0.7, align: 'right', render: (a) => a.users_count.toLocaleString() },
        { key: 'entities', label: 'Entities', flex: 0.7, align: 'right', render: (a) => a.entities_count.toLocaleString() },
        { key: 'onboarders', label: 'Onboarders', flex: 0.8, align: 'right', render: (a) => a.onboarders_count.toLocaleString() },
        { key: 'earned', label: 'Earned', flex: 1.1, align: 'right', render: (a) => formatKES(a.commission_earned) },
        { key: 'owed', label: 'Owed', flex: 1.1, align: 'right', render: (a) => formatKES(a.commission_pending) },
        { key: 'since', label: 'Since', flex: 1, render: (a) => formatDate(a.created) },
    ],
};

/** The details sheet also shows why an agent is blacklisted. */
export const agentDetailsConfig: AdminListConfig<Agent> = {
    ...agentsConfig,
    columns: [
        ...agentsConfig.columns,
        { key: 'blacklist', label: 'Blacklisted', flex: 1, render: (a) => (a.is_blacklisted ? `${formatDate(a.blacklisted_at)} — ${textOr(a.blacklist_reason)}` : 'No') },
    ],
};

export const commissionStatusBadge = (c: AgentCommission): AdminBadge =>
    c.status === 'PAID'
        ? { label: t('Paid out'), tone: 'success', icon: 'checkmark-circle' }
        : { label: t('Owed'), tone: 'warning', icon: 'time-outline' };

export const commissionsConfig: AdminListConfig<AgentCommission> = {
    title: 'My commissions',
    noun: ['commission', 'commissions'],
    icon: 'cash-outline',
    searchPlaceholder: 'Business or reference',
    emptyTitle: 'No commissions yet',
    emptyMessage: 'When a business you registered pays its subscription, your share shows here.',
    keyOf: (c) => c.id,
    titleOf: (c) => textOr(c.entity_title, 'Business'),
    subtitleOf: (c) => t("{value} of {value2} · {months} month{value3}", { value: percent(c.percentage), value2: formatKES(c.payment_amount), months: c.months, value3: c.months === 1 ? '' : 's' }),
    avatarOf: (c) => ({ label: c.entity_title }),
    badgesOf: (c) => [commissionStatusBadge(c)],
    metaOf: (c) => formatDate(c.created),
    metaIcon: 'calendar-outline',
    metricOf: (c) => ({ value: formatKES(c.amount), label: t('your share'), color: C.strong }),
    primaryColumn: { label: 'Business', flex: 2 },
    columns: [
        { key: 'date', label: 'Paid on', flex: 1, render: (c) => formatDate(c.created) },
        { key: 'fee', label: 'Subscription fee', flex: 1.2, align: 'right', render: (c) => formatKES(c.payment_amount) },
        { key: 'rate', label: 'Rate', flex: 0.7, align: 'right', render: (c) => percent(c.percentage) },
        { key: 'share', label: 'Your share', flex: 1.1, align: 'right', render: (c) => formatKES(c.amount) },
        { key: 'status', label: 'Status', flex: 0.9, render: (c) => commissionStatusBadge(c).label },
        { key: 'ref', label: 'Reference', flex: 1.2, render: (c) => textOr(c.payment_reference) },
    ],
};
