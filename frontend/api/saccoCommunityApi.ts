// api/saccoCommunityApi.ts
//
// Saccos on WaziPOS — POST /api/v1/saccos/community (backend saccos/community.py).
//   Community → Saccos: find a sacco, ask to join, and as a member pay its plans
//   (shares, savings, welfare, subscription, loan repayment…) from your WaziPOS
//   wallet straight to the sacco's payout account, released with the OTP JamboPay SMSes you.
//   Sacco console: officials run members, requests, plans (schedules, rotation),
//   collections and officers. One user can be a member of many saccos.

import { ApiResponse } from 'apisauce';

import client from './client';

export type PlanFrequency = 'DAILY' | 'WEEKLY' | 'FORTNIGHTLY' | 'MONTHLY' | 'FLEXIBLE';
/** Payment narratives (and plan types): fixed. */
export type PlanKind = 'REGISTRATION' | 'SAVINGS' | 'SHARES' | 'WELFARE' | 'LOAN_REPAYMENT' | 'OTHER';
export type PaymentStatus = 'AWAITING_PIN' | 'PENDING' | 'SUCCESS' | 'FAILED';
export type OfficerRole = 'CHAIR' | 'TREASURER' | 'SECRETARY' | 'OFFICER';

export const FREQUENCY_LABEL: Record<PlanFrequency, string> = {
    DAILY: 'Daily',
    WEEKLY: 'Weekly',
    FORTNIGHTLY: 'Fortnightly',
    MONTHLY: 'Monthly',
    FLEXIBLE: 'Flexible',
};
export const KIND_META: Record<PlanKind, { label: string; icon: string; color: string }> = {
    REGISTRATION: { label: 'Registration', icon: 'ribbon-outline', color: '#f59e0b' },
    SAVINGS: { label: 'Savings', icon: 'wallet-outline', color: '#10b981' },
    SHARES: { label: 'Shares', icon: 'pie-chart-outline', color: '#6366f1' },
    WELFARE: { label: 'Welfare', icon: 'heart-outline', color: '#ec4899' },
    LOAN_REPAYMENT: { label: 'Loan repayment', icon: 'cash-outline', color: '#0ea5e9' },
    OTHER: { label: 'Other', icon: 'ellipsis-horizontal-circle-outline', color: '#64748b' },
};
export const OFFICER_LABEL: Record<OfficerRole | 'OWNER', string> = { OWNER: 'Owner', CHAIR: 'Chairperson', TREASURER: 'Treasurer', SECRETARY: 'Secretary', OFFICER: 'Officer' };

export interface SaccoInfo {
    id: string;
    title: string;
    town: string | null;
    code: string | null;
    about: string | null;
    registration_number: string | null;
    is_listed: boolean;
    accepts_join_requests: boolean;
}

export interface MySacco extends SaccoInfo {
    member_since: string;
    due_now: string;
    next_due_on: string | null;
    total_paid: string;
    plans_count: number;
    is_admin: boolean;
}

export interface FoundSacco extends SaccoInfo {
    is_member: boolean;
    request_pending: boolean;
}

export interface SaccoMember {
    id: string;
    user: string;
    name: string;
    is_active: boolean;
    joined: string;
    phone?: string | null;
    total_paid?: string;
}

export interface Enrollment {
    id: string;
    member: SaccoMember;
    position: number;
    auto_request: boolean;
    status: 'ACTIVE' | 'LEFT';
}

export interface Plan {
    id: string;
    title: string;
    kind: PlanKind;
    frequency: PlanFrequency;
    amount: string | null;
    cycle_start: string | null;
    is_mandatory: boolean;
    rotation_enabled: boolean;
    is_active: boolean;
    description: string | null;
}

export interface Cycle {
    id: string;
    number: number;
    starts_on: string;
    due_on: string;
    amount_per_member: string;
    recipient: Enrollment | null;
    paid_out_amount: string | null;
    paid_out_reference: string | null;
    paid_out_at: string | null;
}

export interface MyPlan extends Plan {
    enrolled: boolean;
    enrollment: Enrollment | null;
    total_paid: string;
    current_cycle: (Cycle & { my_paid: string; my_due: string }) | null;
    arrears: { cycle: number; due_on: string; owed: string }[];
    upcoming: { number: number; due_on: string; recipient: Enrollment | null; is_me: boolean }[];
}

export interface SaccoPayment {
    id: string;
    sacco: string;
    sacco_title: string;
    plan: string | null;
    plan_title: string | null;
    plan_kind: PlanKind | null;
    /** What the payment is for (always set). */
    narrative: PlanKind;
    narrative_label: string;
    member_name: string;
    cycle: number | null;
    kind: 'SCHEDULED' | 'IMPROMPTU';
    amount: string;
    purpose: string | null;
    status: PaymentStatus;
    auto_requested: boolean;
    reference: string | null;
    note: string | null;
    created: string;
}

export interface SaccoPage extends SaccoInfo {
    member: SaccoMember;
    pays_to: string | null;
    is_admin: boolean;
    plans: MyPlan[];
    total_paid: string;
    due_now: string;
    payments: SaccoPayment[];
}

export interface ConsolePlan extends Plan {
    members: number;
    current_cycle?: Cycle & { collected: string; expected: string };
}

export interface Console extends SaccoInfo {
    pays_to: string | null;
    has_payout_account: boolean;
    members_count: number;
    pending_requests: number;
    collected_this_month: string;
    collected_total: string;
    this_month_by_kind: Record<string, string>;
    plans: ConsolePlan[];
    recent: SaccoPayment[];
}

export interface PlanDetail extends Plan {
    enrollments: Enrollment[];
    current_cycle: (Cycle & { collected: string; expected: string; rows: { enrollment: Enrollment; paid: string; owed: string }[] }) | null;
    cycles: Cycle[];
    collected_total?: string;
}

export interface JoinRequest {
    id: string;
    name: string;
    phone: string | null;
    note: string | null;
    status: string;
    created: string;
}

export interface Officer {
    id: string;
    name: string;
    phone: string | null;
    role: OfficerRole | 'OWNER';
}

export interface SavePlanInput {
    plan?: string;
    title: string;
    kind: PlanKind;
    frequency: PlanFrequency;
    amount?: string;
    cycle_start?: string;
    is_mandatory?: boolean;
    rotation_enabled?: boolean;
    is_active?: boolean;
    description?: string;
}

/* ------------------------------------------------------------------ welfare
 * Welfare collections (backend saccos/welfare.py), on top of the monthly welfare plan: raised by
 * officials whenever they decide, for a member's bereavement or another welfare event. Every member
 * sees it and owes amount_per_member by due_on. */
export type WelfareEventType = 'BEREAVEMENT' | 'ILLNESS' | 'ACCIDENT' | 'DISASTER' | 'OTHER';
export type WelfareRelation = 'MEMBER' | 'SPOUSE' | 'CHILD' | 'PARENT';

export const WELFARE_EVENT: Record<WelfareEventType, { label: string; icon: string }> = {
    BEREAVEMENT: { label: 'Bereavement', icon: 'flower-outline' },
    ILLNESS: { label: 'Illness / hospital', icon: 'medkit-outline' },
    ACCIDENT: { label: 'Accident', icon: 'bandage-outline' },
    DISASTER: { label: 'Disaster / loss', icon: 'thunderstorm-outline' },
    OTHER: { label: 'Other', icon: 'heart-outline' },
};
export const WELFARE_RELATION: Record<WelfareRelation, string> = { MEMBER: 'The member', SPOUSE: 'Spouse', CHILD: 'Child', PARENT: 'Parent / guardian' };

export interface WelfareCase {
    id: string;
    member: string;
    member_name: string;
    event_type: WelfareEventType;
    event_type_label: string;
    title: string;
    relation: WelfareRelation;
    relation_label: string;
    deceased_name: string | null;
    date_of_death: string | null;
    amount_per_member: string;
    due_on: string;
    description: string | null;
    status: 'OPEN' | 'CLOSED';
    paid_out_amount: string | null;
    paid_out_reference: string | null;
    paid_out_at: string | null;
    created: string;
    /** Member view. */
    my_paid?: string;
    my_owed?: string;
    /** Officials' view. */
    collected?: string;
    expected?: string;
}

export interface WelfareCaseDetail extends WelfareCase {
    collected: string;
    rows: { member: string; name: string; paid: string; owed: string }[];
}

export interface RaiseWelfareInput {
    member: string;
    event_type: WelfareEventType;
    title?: string;
    relation?: WelfareRelation;
    deceased_name?: string;
    date_of_death?: string;
    /** What each member pays. */
    amount_per_member: string;
    due_on: string;
    description?: string;
}

const PATH = '/saccos/community';
const call = (action: string, data: Record<string, any> = {}): Promise<ApiResponse<any>> => client.post(PATH, { action, ...data });

export const isOk = (res: any) => !!res?.ok && String(res?.data?.response_code) === '0';
export const errorOf = (res: any, fallback: string) => {
    const e = res?.data?.errors;
    return (Array.isArray(e) && e.length ? e.join(' ') : null) || res?.data?.response_message || res?.problem || fallback;
};

export default {
    // everyone
    mySaccos: () => call('MySaccos'),
    find: (q?: string) => call('FindSaccos', q ? { q } : {}),
    requestToJoin: (sacco: string, note?: string) => call('RequestToJoin', { sacco, note }),
    myRequests: () => call('MyJoinRequests'),
    withdrawRequest: (request: string) => call('WithdrawJoinRequest', { request }),
    // members
    page: (sacco: string) => call('SaccoPage', { sacco }),
    joinPlan: (sacco: string, plan: string) => call('JoinPlan', { sacco, plan }),
    leavePlan: (sacco: string, plan: string) => call('LeavePlan', { sacco, plan }),
    setAutoRequest: (sacco: string, plan: string, on: boolean) => call('SetPlanAutoRequest', { sacco, plan, on }),
    payScheduled: (sacco: string, plan: string, cycle?: number, amount?: number) =>
        call('PaySacco', { sacco, kind: 'SCHEDULED', plan, ...(cycle ? { cycle } : {}), ...(amount ? { amount } : {}) }),
    payImpromptu: (sacco: string, amount: number, plan?: string, purpose?: string, narrative?: PlanKind) =>
        call('PaySacco', { sacco, kind: 'IMPROMPTU', amount, ...(plan ? { plan } : {}), ...(narrative ? { narrative } : {}), purpose }),
    authorize: (contribution: string, otp: string) => call('AuthorizeSaccoPayment', { contribution, otp }),
    resendOtp: (contribution: string) => call('ResendSaccoPaymentOtp', { contribution }),
    cancel: (contribution: string) => call('CancelSaccoPayment', { contribution }),
    refresh: (contribution: string) => call('RefreshSaccoPayment', { contribution }),
    welfareCases: (sacco: string) => call('WelfareCases', { sacco }),
    /** amount: defaults to what the member still owes. */
    payWelfare: (sacco: string, welfare_case: string, amount?: number) => call('PaySacco', { sacco, welfare_case, ...(amount ? { amount } : {}) }),
    // officials
    raiseWelfareCase: (sacco: string, input: RaiseWelfareInput) => call('RaiseWelfareCase', { sacco, ...input }),
    saccoWelfareCases: (sacco: string, status: 'OPEN' | 'CLOSED' | 'ALL' = 'ALL') => call('SaccoWelfareCases', { sacco, status }),
    welfareCaseDetail: (sacco: string, welfare_case: string) => call('WelfareCaseDetail', { sacco, case: welfare_case }),
    closeWelfareCase: (sacco: string, welfare_case: string, paid_out_amount?: number, reference?: string) =>
        call('CloseWelfareCase', { sacco, case: welfare_case, ...(paid_out_amount ? { paid_out_amount } : {}), ...(reference ? { reference } : {}) }),
    myConsoles: () => call('MySaccoConsoles'),
    console: (sacco: string) => call('SaccoConsole', { sacco }),
    saveProfile: (sacco: string, changes: Partial<Pick<SaccoInfo, 'about' | 'registration_number' | 'is_listed' | 'accepts_join_requests'>>) => call('SaveSaccoProfile', { sacco, ...changes }),
    members: (sacco: string, filters: { q?: string; status?: 'ACTIVE' | 'INACTIVE' | 'ALL' } = {}) => call('SaccoMembers', { sacco, ...filters }),
    statement: (sacco: string, member: string) => call('MemberStatement', { sacco, member }),
    addMember: (sacco: string, phone: string) => call('AddSaccoMember', { sacco, phone }),
    setMemberActive: (sacco: string, member: string, active: boolean) => call('SetSaccoMemberActive', { sacco, member, active }),
    joinRequests: (sacco: string, status = 'PENDING') => call('SaccoJoinRequests', { sacco, status }),
    decideRequest: (sacco: string, request: string, decision: 'APPROVE' | 'REJECT', note?: string) => call('DecideJoinRequest', { sacco, request, decision, note }),
    savePlan: (sacco: string, input: SavePlanInput) => call('SavePlan', { sacco, ...input }),
    planDetail: (sacco: string, plan: string, cycle?: number) => call('PlanDetail', { sacco, plan, ...(cycle ? { cycle } : {}) }),
    enroll: (sacco: string, plan: string, member: string) => call('EnrollMember', { sacco, plan, member }),
    reorder: (sacco: string, plan: string, order: string[]) => call('ReorderPlan', { sacco, plan, order }),
    recordPayout: (sacco: string, plan: string, cycle: number, amount: number, reference?: string) => call('RecordPlanPayout', { sacco, plan, cycle, amount, reference }),
    collections: (sacco: string, filters: { plan?: string; status?: string; kind?: string; narrative?: PlanKind } = {}) => call('SaccoCollections', { sacco, ...filters }),
    officers: (sacco: string) => call('SaccoOfficers', { sacco }),
    saveOfficer: (sacco: string, phone: string, role: OfficerRole) => call('SaveSaccoOfficer', { sacco, phone, role }),
    removeOfficer: (sacco: string, officer: string) => call('RemoveSaccoOfficer', { sacco, officer }),
};
