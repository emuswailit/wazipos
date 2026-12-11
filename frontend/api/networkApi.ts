// api/networkApi.ts — the agent network: Super agent → Agent → Field assistant.
// Backend: network/ (views.py, services.py, earnings.py), POST /network/{me,superagent,agent,admin,document}.
//
// Everyone is a User first: identity checks (IPRS national ID, both ID sides, phone code, confirmed
// email, wallet) are done once and reused. Each person holds ONE role in ONE network.

import client from './client';
import multipartClient from './multipartClient';
import { appendToFormData, type PickedImage } from '@/components/common/imagePicker';

export type NetworkRole = 'SUPER_AGENT' | 'AGENT' | 'FIELD_ASSISTANT';
export type MemberStatus = 'PENDING' | 'ACTIVE' | 'SUSPENDED' | 'ENDED';
export type SuperAgentStatus = 'DRAFT' | 'PENDING' | 'APPROVED' | 'REJECTED' | 'SUSPENDED';
export type EarningStatus = 'PENDING' | 'HELD' | 'PAYING' | 'PAID' | 'CANCELLED';

export interface Check { key: string; label: string; ok: boolean; hint: string }
export interface Person { id: string; name: string; phone: string | null; email: string | null }

export interface Membership {
    id: string;
    role: NetworkRole;
    role_label: string;
    status: MemberStatus;
    super_agent: { id: string; title: string };
    agent: string | null;
    agent_name: string | null;
    user: Person;
    grace_until: string | null;
    /** Active and everyone above them active (super agent approved, field assistant's agent active). */
    working?: boolean;
    /** Why an active member can't work right now (someone above them is off), or null. */
    blocked_reason?: string | null;
    approved_at: string | null;
    /** Accepted the role's terms (any version) / the current version. */
    terms_accepted?: boolean;
    terms_current?: boolean;
    /** For withholding tax certificates. */
    kra_pin?: string | null;
    note: string;
    created: string;
    identity?: Check[];
    identity_complete?: boolean;
    earned?: string;
    paid?: string;
    businesses?: number;
}

export interface SuperAgentProfile {
    id: string;
    entity: string;
    title: string;
    status: SuperAgentStatus;
    status_label: string;
    registration_kind: 'COMPANY' | 'BUSINESS_NAME';
    registration_number: string;
    registered_name: string;
    kra_pin: string;
    is_house: boolean;
    has_certificate: boolean;
    has_cr12: boolean;
    county: string | null;
    sub_county: string | null;
    town: string | null;
    road: string | null;
    owner: Person | null;
    location: { lat: number; lng: number } | null;
    wallet: { account_number: string } | null;
    counts: { agents: number; field_assistants: number; businesses: number };
    submitted_at: string | null;
    reviewed_at: string | null;
    review_note: string;
    terms_accepted_at?: string | null;
    terms_version?: string | null;
    created: string;
    checklist: Check[];
    owner_identity?: Check[];
    owner_id_photos?: { FRONT?: string | null; BACK?: string | null };
    members?: Membership[];
}

export interface Earning {
    id: string;
    kind: string;
    kind_label: string;
    amount: string;
    status: EarningStatus;
    status_label: string;
    hold_reason: string;
    entity: string;
    basis: string;
    rate: string;
    note: string;
    created: string;
    payee: string;
}

export interface EarningsSummary {
    totals: Record<'PENDING' | 'HELD' | 'PAYING' | 'PAID', string>;
    by_kind: Record<string, string>;
    next_payout: { date: string; cycle_days: number; min_payout: string };
    recent: Earning[];
    /** amount = paid (gross_amount less withholding tax). */
    payouts: {
        id: string;
        amount: string;
        gross_amount?: string;
        wht_amount?: string;
        wht_rate?: string;
        status: 'DUE' | 'PAID' | 'FAILED';
        paid_at: string | null;
        cycle_end: string;
    }[];
}

export interface NetworkBusiness {
    id: string;
    entity: string;
    title: string;
    entity_type: string;
    status: 'ONBOARDED' | 'ACTIVE' | 'RETAINED' | 'LAPSED' | 'CLAWED_BACK';
    status_label: string;
    agent: string;
    super_agent: string;
    onboarded_at: string;
    activated_at: string | null;
    retained_at: string | null;
    flags: string[];
    source: 'AGENT' | 'REFERRAL';
    starter_tokens: string;
    checkin_distance_m: number | null;
    /** The Agents row looking after it, and whether that agent (and their super agent) is active. */
    agent_id?: string;
    agent_working?: boolean;
    /** Set once it has been moved: who brought it in. */
    onboarded_by?: string | null;
    moved_at?: string | null;
}

export type LeadStage = 'PROSPECT' | 'VISITED' | 'DEMO' | 'SIGNED' | 'LOST';
export interface Lead {
    id: string;
    business_name: string;
    contact_name: string;
    phone: string;
    entity_type: string;
    town: string;
    lat: number | null;
    lng: number | null;
    stage: LeadStage;
    stage_label: string;
    locked_until: string;
    entity: string | null;
    notes: string;
    updated: string;
}

export interface SupportVisit {
    id: string;
    entity: string;
    entity_title: string;
    by: string;
    kind: 'VISIT' | 'CALL' | 'TRAINING' | 'SETUP' | 'ISSUE';
    kind_label: string;
    notes: string;
    rating: number | null;
    created: string;
}

export interface Tier { name: string; min_active: number; bonus_pct: number }

export interface MyNetwork {
    membership: Membership | null;
    identity: Check[];
    super_agent: SuperAgentProfile | null;
    can_register_super_agent: boolean;
    register_problem: string | null;
    earnings: EarningsSummary;
    referral?: { agent: string };
}

export interface FoundPerson {
    found: boolean;
    user?: Person;
    can_join?: boolean;
    problem?: string | null;
    identity?: Check[];
}

export interface SuperAgentHome {
    profile: SuperAgentProfile;
    members: Membership[];
    businesses: NetworkBusiness[];
    earnings: EarningsSummary;
    network_earnings: { agents: string };
}

export interface AgentHome {
    membership: Membership;
    tier: Tier | null;
    active_businesses: number;
    next_tier: Tier | null;
    businesses: NetworkBusiness[];
    field_assistants: Membership[];
    leads: Lead[];
    earnings: EarningsSummary;
    starter_tokens_max: number;
    referral: { agent: string };
}

export interface NetworkTerms {
    role: NetworkRole;
    version: string;
    title: string;
    sections: { heading: string; text: string }[];
}

export interface Statement {
    payee: { name: string; kra_pin: string | null; kind: string };
    period: { from: string; to: string };
    lines: { date: string; kind: string; business: string; note: string; amount: string; status: string }[];
    payouts: { date: string; cycle_end: string; gross: string; wht_rate: string; wht: string; net: string; status: string; paid_at: string | null }[];
    totals: { earned: string; clawed_back: string; held: string; paid_gross: string; tax_withheld: string; paid_net: string };
}

export interface WhtReport {
    rows: { payee: string; kind: string; kra_pin: string | null; cycle_end: string; gross: string; wht_rate: string; wht: string; net: string; status: string; paid_at: string | null }[];
    total_wht: string;
    missing_pins: number;
}

export interface RegisterSuperAgentInput {
    title: string;
    registered_name: string;
    registration_kind: 'COMPANY' | 'BUSINESS_NAME';
    registration_number: string;
    kra_pin: string;
    county: string;
    sub_county: string;
    town: string;
    road: string;
    building?: string;
    latitude: number;
    longitude: number;
}

const post = (path: string, action: string, data: Record<string, any> = {}) => client.post(`/network/${path}`, { action, ...data });

const multipart = (path: string, action: string, data: Record<string, any>, files: Record<string, PickedImage | null | undefined>) => {
    const fd = new FormData();
    fd.append('action', action);
    Object.entries(data).forEach(([k, v]) => {
        if (v !== undefined && v !== null) fd.append(k, String(v));
    });
    Object.entries(files).forEach(([k, f]) => {
        if (f) appendToFormData(fd, k, f);
    });
    return multipartClient.post(`/network/${path}`, fd);
};

export const isOk = (res: any) => !!res?.ok && String(res?.data?.response_code) === '0';
export const errorOf = (res: any, fallback: string) =>
    (Array.isArray(res?.data?.errors) && res.data.errors.length ? res.data.errors.join(' · ') : null) || res?.data?.response_message || res?.problem || fallback;
export const ksh = (v: string | number | null | undefined) => `KES ${Number(v || 0).toLocaleString('en-KE', { maximumFractionDigits: 2 })}`;
export const day = (iso?: string | null) => (iso ? new Date(iso).toLocaleDateString('en-KE', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');

export default {
    // ---- anyone
    myNetwork: () => post('me', 'GetMyNetwork'),
    myEarnings: () => post('me', 'GetMyEarnings'),
    registerSuperAgent: (input: RegisterSuperAgentInput, files: { certificate: PickedImage | null; cr12?: PickedImage | null }) =>
        multipart('me', 'RegisterSuperAgent', input as any, files),
    updateSuperAgent: (input: Partial<RegisterSuperAgentInput>, files: { certificate?: PickedImage | null; cr12?: PickedImage | null }) =>
        multipart('me', 'UpdateSuperAgent', input as any, files),
    /** The owner accepts the super agent terms in the same step. */
    submitSuperAgent: () => post('me', 'SubmitSuperAgent', { accept_terms: true }),
    terms: (role?: NetworkRole) => post('me', 'GetNetworkTerms', role ? { role } : {}),
    acceptTerms: (version: string) => post('me', 'AcceptNetworkTerms', { version }),
    setKraPin: (kra_pin: string) => post('me', 'SetMyKraPin', { kra_pin }),
    leaveNetwork: (note?: string) => post('me', 'LeaveNetwork', { note }),
    myStatement: (from?: string, to?: string) => post('me', 'GetMyStatement', { from, to }),
    logSupport: (entity: string, kind: SupportVisit['kind'], notes: string) => post('me', 'LogSupport', { entity, kind, notes }),
    supportForMyBusiness: () => post('me', 'GetSupportForMyBusiness'),
    rateSupport: (visit: string, rating: number) => post('me', 'RateSupport', { visit, rating }),
    /** Signed up through an agent's referral link (?agent=<id>, utils/campaignSource). */
    setReferral: (agent: string) => post('me', 'SetMyReferral', { agent }),
    // ---- super agent owner / administrators
    superAgent: () => post('superagent', 'GetSuperAgent'),
    findAgent: (q: { phone?: string; id_number?: string }) => post('superagent', 'FindPerson', q),
    addAgent: (user: string) => post('superagent', 'AddAgent', { user }),
    approveAgent: (membership: string) => post('superagent', 'ApproveAgent', { membership }),
    setMemberStatusAsSuperAgent: (membership: string, status: MemberStatus, note?: string) => post('superagent', 'SetMemberStatus', { membership, status, note }),
    /** Hand an agent's businesses (all, or the ones picked) to another working agent. */
    moveBusinesses: (from_agent: string, to_agent: string, businesses?: string[], note?: string) =>
        post('superagent', 'MoveBusinesses', { from_agent, to_agent, businesses: businesses?.length ? businesses : undefined, note }),
    superAgentStatement: (from?: string, to?: string) => post('superagent', 'GetStatement', { from, to }),
    // ---- agents
    agentHome: () => post('agent', 'GetAgentHome'),
    findFieldAssistant: (q: { phone?: string; id_number?: string }) => post('agent', 'FindPerson', q),
    hireFieldAssistant: (user: string) => post('agent', 'HireFieldAssistant', { user }),
    setFieldAssistantStatus: (membership: string, status: MemberStatus, note?: string) => post('agent', 'SetMemberStatus', { membership, status, note }),
    saveLead: (lead: Partial<Lead> & { lead?: string }) => post('agent', 'SaveLead', lead),
    giveStarterTokens: (entity: string, tokens: number) => post('agent', 'GiveStarterTokens', { entity, tokens }),
    agentSupportVisits: () => post('agent', 'GetSupportVisits'),
    // ---- WaziPOS admins
    adminSuperAgents: (status?: SuperAgentStatus | '') => post('admin', 'GetSuperAgents', status ? { status } : {}),
    adminSuperAgent: (super_agent: string) => post('admin', 'GetSuperAgent', { super_agent }),
    reviewSuperAgent: (super_agent: string, decision: 'APPROVE' | 'REJECT' | 'SUSPEND' | 'REINSTATE', note?: string) =>
        post('admin', 'ReviewSuperAgent', { super_agent, decision, note }),
    adminBusinesses: (flagged?: boolean) => post('admin', 'GetNetworkBusinesses', flagged ? { flagged: true } : {}),
    clearFlags: (entity_network: string, note?: string) => post('admin', 'ClearFlags', { entity_network, note }),
    clawBack: (entity_network: string, reason: string) => post('admin', 'ClawBack', { entity_network, reason }),
    adminEarnings: (status?: EarningStatus | '') => post('admin', 'GetEarnings', status ? { status } : {}),
    releaseEarning: (earning: string) => post('admin', 'ReleaseEarning', { earning }),
    cycles: () => post('admin', 'GetCycles'),
    runNow: () => post('admin', 'RunNetworkNow'),
    whtReport: (q: { cycle?: string; from?: string; to?: string }) => post('admin', 'GetWhtReport', q),
    // Documents and CSV downloads: components/network/openDocument.ts (token-authenticated download).
};
