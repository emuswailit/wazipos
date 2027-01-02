// components/admin/users/usersConfig.tsx
//
// How a user shows in the admin Users list (cards on phones, table on web).

import type { AdminUser, ConsentStatus } from '@/api/adminUsersApi';
import { AdminBadgePill, formatDate, textOr, type AdminBadge, type AdminListConfig } from '@/components/admin/kit';
import React from 'react';
import { View } from 'react-native';
import { t } from '@/utils/i18n';

export const CONSENT_META: Record<ConsentStatus, AdminBadge> = {
    CONFIRMED: { label: 'Consent given', tone: 'success', icon: 'shield-checkmark' },
    PENDING: { label: 'Awaiting code', tone: 'warning', icon: 'chatbubble-ellipses-outline' },
    EXPIRED: { label: 'Code expired', tone: 'danger', icon: 'time-outline' },
    REVOKED: { label: 'Consent withdrawn', tone: 'neutral' },
    NONE: { label: 'No consent', tone: 'neutral', icon: 'call-outline' },
};

export const METHOD_LABEL: Record<string, string> = {
    Email: 'Email',
    Google: 'Google',
    Facebook: 'Facebook',
    Admin: 'Added by admin',
};

export const consentBadge = (u: AdminUser): AdminBadge => CONSENT_META[u.consent_status] ?? CONSENT_META.NONE;

/** Phone proven by the SMS code. */
export const phoneBadge = (u: AdminUser): AdminBadge | null =>
    !u.phone ? null : u.phone_verified ? { label: t('Phone ✓'), tone: 'success', icon: 'phone-portrait-outline' } : { label: t('Phone unconfirmed'), tone: 'warning', icon: 'phone-portrait-outline' };

/** Email proven by opening the emailed link (none for placeholder logins). */
export const emailBadge = (u: AdminUser): AdminBadge | null =>
    u.has_email === false ? null : u.email_verified ? { label: t('Email ✓'), tone: 'success', icon: 'mail-outline' } : { label: t('Email unconfirmed'), tone: 'warning', icon: 'mail-outline' };

/** Businesses the person owns or runs. */
export const entitiesBadge = (u: AdminUser): AdminBadge => {
    const n = u.entities_held?.length ?? 0;
    return n ? { label: n === 1 ? t('1 business') : t('{n} businesses', { n }), tone: 'info', icon: 'storefront-outline' } : { label: t('No business'), tone: 'neutral', icon: 'storefront-outline' };
};

/** Business collection accounts (JamboPay) they hold. */
export const businessAccountsBadge = (u: AdminUser): AdminBadge | null => {
    const n = u.business_accounts ?? 0;
    const open = u.business_accounts_open ?? 0;
    if (!n) return (u.entities_held?.length ?? 0) ? { label: t('No business account'), tone: 'warning', icon: 'business-outline' } : null;
    if (open === n) return { label: n === 1 ? t('Business account ✓') : t('{n} business accounts ✓', { n }), tone: 'success', icon: 'business-outline' };
    return { label: t('Business accounts: {open} of {n} open', { open, n }), tone: 'warning', icon: 'business-outline' };
};

/** Their own wallet. */
export const walletBadge = (u: AdminUser): AdminBadge =>
    u.has_wallet
        ? { label: t('Wallet ✓'), tone: 'success', icon: 'wallet-outline' }
        : u.wallet_status
          ? { label: t('Wallet not open'), tone: 'warning', icon: 'wallet-outline' }
          : { label: t('No wallet'), tone: 'neutral', icon: 'wallet-outline' };

export const holdingsBadges = (u: AdminUser): AdminBadge[] => [entitiesBadge(u), businessAccountsBadge(u), walletBadge(u)].filter(Boolean) as AdminBadge[];

export const phoneUnconfirmed = (u: AdminUser) => !!u.phone && !u.phone_verified;
export const emailUnconfirmed = (u: AdminUser) => u.has_email !== false && !u.email_verified;

export function userBadges(u: AdminUser): AdminBadge[] {
    const out: AdminBadge[] = [];
    const p = phoneBadge(u);
    const e = emailBadge(u);
    if (p) out.push(p);
    if (e) out.push(e);
    out.push(consentBadge(u));
    out.push(...holdingsBadges(u));
    out.push(u.is_active ? { label: 'Active', tone: 'success', icon: 'ellipse' } : { label: 'Blocked', tone: 'danger', icon: 'ban-outline' });
    if (u.identifier_type) out.push({ label: u.identifier_type === 'Passport' ? 'Passport' : 'National ID', tone: 'info', icon: 'id-card-outline' });
    if (u.is_staff) out.push({ label: 'Staff', tone: 'violet', icon: 'shield-outline' });
    return out;
}

export const usersConfig: AdminListConfig<AdminUser> = {
    title: 'Users',
    noun: ['user', 'users'],
    icon: 'people-outline',
    searchPlaceholder: 'Name, phone or email',
    addLabel: 'Add user',
    emptyMessage: 'Add people who use WaziPOS. They get an SMS code to consent to calls and messages.',
    keyOf: (u, i) => `${u.id || 'user'}-${i}`,
    titleOf: (u) => textOr(u.name, u.email),
    subtitleOf: (u) => [u.phone, u.email?.endsWith('@users.wazipos.co.ke') ? null : u.email].filter(Boolean).join(' · ') || null,
    avatarOf: (u) => ({ label: u.name || u.email }),
    badgesOf: userBadges,
    metaOf: (u) => u.entity_title ?? null,
    metaIcon: 'business-outline',
    primaryColumn: { label: 'User', flex: 2.4 },
    columns: [
        { key: 'phone', label: 'Phone', flex: 1.3, render: (u) => textOr(u.phone) },
        { key: 'entity', label: 'Entity', flex: 1.6, render: (u) => textOr(u.entity_title) },
        { key: 'id', label: 'ID / passport', flex: 1.3, render: (u) => (u.identifier_number ? `${u.identifier_type === 'Passport' ? 'PP' : 'ID'} ${u.identifier_number}` : '—') },
        {
            key: 'verified',
            label: 'Verified',
            flex: 1.7,
            render: (u) => (
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4 }}>
                    {[phoneBadge(u), emailBadge(u)].filter(Boolean).map((b) => (
                        <AdminBadgePill key={b!.label} badge={b!} />
                    ))}
                </View>
            ),
        },
        {
            key: 'holds',
            label: 'Business & wallet',
            flex: 1.9,
            render: (u) => (
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4 }}>
                    {holdingsBadges(u).map((b) => (
                        <AdminBadgePill key={b.label} badge={b} />
                    ))}
                </View>
            ),
        },
        { key: 'consent', label: 'SMS / call consent', flex: 1.5, render: (u) => <AdminBadgePill badge={consentBadge(u)} /> },
        { key: 'via', label: 'Joined via', flex: 1.1, render: (u) => METHOD_LABEL[u.registration_method] ?? u.registration_method },
        { key: 'created', label: 'Joined', flex: 1, render: (u) => formatDate(u.created) },
    ],
};
