import { t } from '@/utils/i18n';
// utils/profileFromToken.ts
//
// Everything about the signed-in person, read from the login JWT (useAuth().user is the
// decoded token; backend authentication/models.py Users.tokens()). No extra request.
//
// Sketch profile: an account made from just an email with Google / Facebook, still on
// the default WAZIPOS entity (Client role). Gaps mirror the backend's profile_gaps
// (authentication/utils/seller_onboarding.py).

const PLACEHOLDER_EMAIL_DOMAIN = '@users.wazipos.co.ke';
const SOCIAL = new Set(['Google', 'Facebook']);

export type ProfileGapKey = 'names' | 'phone' | 'phone_confirmed' | 'email' | 'email_confirmed';

export interface TokenProfile {
    sketch: boolean;
    social: boolean;
    iprsVerified: boolean;
    /** How many businesses they own; null when the token predates this claim. */
    ownedBusinesses: number | null;
    firstName: string;
    middleName: string;
    lastName: string;
    gaps: { key: ProfileGapKey; label: string }[];
    complete: boolean;
}

const yes = (v: unknown) => String(v ?? '').toLowerCase() === 'true';
const clean = (v: unknown) => {
    const s = String(v ?? '').trim();
    return s === 'None' || s === 'null' || s === 'undefined' ? '' : s;
};

export function profileFromToken(user: any): TokenProfile {
    const first = clean(user?.first_name);
    const middle = clean(user?.middle_name);
    const last = clean(user?.last_name);
    const email = clean(user?.email);
    const phone = clean(user?.phone);
    const social = SOCIAL.has(clean(user?.registration_method));
    const iprsVerified = yes(user?.iprs_verified);
    const local = email.split('@')[0].toLowerCase();
    const sketchyNames = !first || !last || (!!local && first.toLowerCase() === local);
    const realEmail = !!email && !email.toLowerCase().endsWith(PLACEHOLDER_EMAIL_DOMAIN);

    const gaps: TokenProfile['gaps'] = [];
    if (sketchyNames && !iprsVerified) gaps.push({ key: 'names', label: t("Add your full name") });
    if (!phone) gaps.push({ key: 'phone', label: t("Add your phone number") });
    else if (!yes(user?.phone_otp_verified)) gaps.push({ key: 'phone_confirmed', label: t("Confirm your phone with the SMS code") });
    // Phone sign-ups carry a placeholder email and there's nowhere to add one yet: only confirm real ones.
    if (realEmail && user?.is_email_verified !== undefined && !yes(user?.is_email_verified)) gaps.push({ key: 'email_confirmed', label: t("Confirm your email from the link we sent") });

    return {
        sketch: social && clean(user?.entity_type) === 'Default',
        social,
        iprsVerified,
        ownedBusinesses: user?.owned_entities === undefined || user?.owned_entities === null ? null : Number(user.owned_entities) || 0,
        firstName: first,
        middleName: middle,
        lastName: last,
        gaps,
        complete: gaps.length === 0,
    };
}
