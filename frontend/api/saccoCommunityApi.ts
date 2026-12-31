// api/saccoCommunityApi.ts
//
// Saccos on WaziPOS — POST /api/v1/saccos/community (backend saccos/community.py).
//   Community → Saccos: find a sacco, ask to join, and as a member pay its plans
//   (shares, savings, welfare, subscription, loan repayment…) from your WaziPOS
//   wallet straight to the sacco's payout account, released with the OTP JamboPay SMSes you.
//   Bills (saccos/billing.py): everything a member owes, any part of it, or months ahead. A sacco whose
//   own collection wallet is ready (`pays_by_phone`) is paid by phone prompt; others as above.
//   Sacco console: officials run members, requests, plans (schedules, rotation),
//   one-off bills, collections and officers, and the sacco's wallet: the treasurer starts a payout, the
//   chairperson and the secretary authorise it, the treasurer releases it with an OTP. One user can be a member of many saccos.

import { ApiResponse } from 'apisauce';

import type { BodaDue, FareRow, FareTotals, PayDetails, TripTerms, WalletStatus } from '@/api/transportApi';
import type { SaccoActivity } from '@/utils/saccoActivities';

import client from './client';

export type PlanFrequency = 'DAILY' | 'WEEKLY' | 'FORTNIGHTLY' | 'MONTHLY' | 'QUARTERLY' | 'HALF_YEARLY' | 'YEARLY' | 'FLEXIBLE';
/** Payment narratives (and plan types): fixed. */
export type PlanKind = 'REGISTRATION' | 'SAVINGS' | 'SHARES' | 'WELFARE' | 'LOAN_REPAYMENT' | 'OTHER';
export type PaymentStatus = 'AWAITING_PIN' | 'PENDING' | 'SUCCESS' | 'FAILED';
export type OfficerRole = 'ADMIN' | 'CHAIR' | 'VICE_CHAIR' | 'TREASURER' | 'SECRETARY' | 'OFFICER';

export const FREQUENCIES: PlanFrequency[] = ['DAILY', 'WEEKLY', 'FORTNIGHTLY', 'MONTHLY', 'QUARTERLY', 'HALF_YEARLY', 'YEARLY', 'FLEXIBLE'];
/** When a member is reminded to pay a plan: a text on the due date, or in the app every week or day too. */
export type Reminder = 'OFF' | 'DUE' | 'WEEKLY' | 'DAILY';
export const REMINDERS: Reminder[] = ['OFF', 'DUE', 'WEEKLY', 'DAILY'];
export const REMINDER_LABEL: Record<Reminder, string> = { OFF: 'No reminders', DUE: 'On the due date', WEEKLY: 'Every week', DAILY: 'Every day' };

export const FREQUENCY_LABEL: Record<PlanFrequency, string> = {
    DAILY: 'Daily',
    WEEKLY: 'Weekly',
    FORTNIGHTLY: 'Fortnightly',
    MONTHLY: 'Monthly',
    QUARTERLY: 'Every 3 months',
    HALF_YEARLY: 'Every 6 months',
    YEARLY: 'Yearly',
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
export const OFFICER_LABEL: Record<OfficerRole | 'OWNER', string> = { OWNER: 'Owner', ADMIN: 'Administrator', CHAIR: 'Chairperson', VICE_CHAIR: 'Vice chairperson', TREASURER: 'Treasurer', SECRETARY: 'Secretary', OFFICER: 'Officer' };

export interface SaccoInfo {
    id: string;
    title: string;
    town: string | null;
    code: string | null;
    about: string | null;
    registration_number: string | null;
    is_listed: boolean;
    accepts_join_requests: boolean;
    /** Members pay by phone prompt into the sacco's own wallet; otherwise from their WaziPOS wallet. */
    pays_by_phone?: boolean;
    /** Its own wallet is open, so a member can also pay from theirs, with an OTP. */
    pays_from_wallet?: boolean;
    /** Sacco console list only: what the signed-in official may do, e.g. 'plans.manage'. */
    permissions?: string[];
    /** What the sacco does; [] = nobody has picked (utils/saccoActivities). */
    activities?: SaccoActivity[] | null;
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
    reminder?: Reminder;
    reminder_amount?: string | null;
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
    /** The last due date, when the plan ends. */
    ends_on?: string | null;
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
    current_cycle: (Cycle & { my_amount?: string; my_paid: string; my_due: string }) | null;
    paid_ahead?: string;
    ahead?: { cycle: number; due_on: string; amount: string; paid: string }[];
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
    /** The transaction fee on top, and both together. */
    fee?: string;
    total?: string;
    bill?: string | null;
    /** What this one payment covered, when it was more than one bill or period. */
    shares?: { title: string; narrative: PlanKind; period: number | null; due_on: string | null; amount: string }[];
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
    /** Read from what the sacco already has, offered when nobody has picked. */
    suggested_activities?: SaccoActivity[];
    members_count: number;
    pending_requests: number;
    collected_this_month: string;
    collected_total: string;
    this_month_by_kind: Record<string, string>;
    plans: ConsolePlan[];
    recent: SaccoPayment[];
}

/** One member's line for one period. `changed`: officials set another amount for them, and why. */
export interface PlanRow {
    enrollment: Enrollment;
    amount?: string;
    paid: string;
    owed: string;
    changed?: boolean;
    reason?: string;
}

export interface PlanDetail extends Plan {
    enrollments: Enrollment[];
    current_cycle: (Cycle & { collected: string; expected: string; rows: PlanRow[] }) | null;
    /** The current period, and the last one that can be looked at or paid for. */
    now?: number;
    last?: number;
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
    role_label?: string;
}

export interface SavePlanInput {
    plan?: string;
    title: string;
    kind: PlanKind;
    frequency: PlanFrequency;
    amount?: string;
    cycle_start?: string;
    /** Last due date; empty: no end. */
    ends_on?: string;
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

/* ------------------------------------------------------------------ bills and the sacco's money
 * One backend for every sacco, with or without its own site: saccos/billing.py, member_bills.py,
 * payouts.py, refunds.py, wallet_handover.py. */
/** One thing to pay. `until`: everything unpaid on the plan up to that period. An `amount` on a plan pays the oldest first. */
export interface PayItem {
    plan?: string;
    until?: number;
    cycle?: number;
    bill?: string;
    welfare_case?: string;
    loan?: string;
    narrative?: PlanKind;
    kind?: 'SCHEDULED' | 'IMPROMPTU';
    amount?: number | string;
    purpose?: string;
}

/** Something the member owes now. `fee` and `total` are null when `problem` says why it can't be paid by phone. */
export interface Bill {
    kind: PlanKind | 'WELFARE_CASE';
    title: string;
    due_on: string | null;
    overdue: boolean;
    /** What is left to pay, out of `asked`. */
    amount: string;
    asked?: string;
    paid?: string;
    fee: string | null;
    total: string | null;
    problem: string | null;
    /** Which bill this is, as PayBills takes it. */
    pay: { action: 'PaySacco'; method: 'MOBILE' | 'WALLET'; kind?: 'SCHEDULED'; plan?: string; cycle?: number; welfare_case?: string; loan?: string; bill?: string };
    /** A prompt for it is out on the member's phone. */
    prompt_sent: boolean;
}

/** One recurring bill: what is paid ahead, and the unpaid periods that can be paid now (oldest first). */
export interface PlanAccount {
    plan: string;
    title: string;
    kind: PlanKind;
    frequency: PlanFrequency;
    frequency_label: string;
    amount: string;
    /** The period we are in now. */
    current: number;
    ends_on: string | null;
    paid_ahead: string;
    paid_until: { period: number; due_on: string } | null;
    periods: { period: number; due_on: string; owed: string }[];
    reminder: Reminder;
    reminder_amount: string | null;
    /** Show the member's own daily or weekly reminder today. */
    remind_now: boolean;
}

export interface MyBills {
    bills: Bill[];
    amount_due: string;
    count: number;
    paid_ahead?: string;
    plans?: PlanAccount[];
}

export interface PaymentQuote {
    amount: string;
    fee: string;
    total: string;
}

/** What a payment covers, and the phone prompts it takes (more than one above the mobile money limit). */
export interface BillsQuote extends PaymentQuote {
    shares: { title: string; narrative: PlanKind; plan: string | null; period: number | null; amount: string }[];
    prompts: PaymentQuote[];
}

/** `next_items` pays what is `left` when one prompt can't carry it all. */
export interface BillsPayment {
    contribution: SaccoPayment;
    left: string;
    next_items: PayItem[];
}

export interface MemberBill {
    id: string;
    title: string;
    kind: PlanKind;
    kind_label: string;
    description: string | null;
    /** Each member's share, unless changed on their own line. */
    amount: string;
    due_on: string;
    status: 'OPEN' | 'CLOSED' | 'CANCELLED';
    note: string | null;
    members: number;
    expected: string;
    collected: string;
    rows?: {
        member: string;
        name: string;
        membership_number: string | null;
        amount: string;
        paid: string;
        owed: string;
        changed: boolean;
        reason: string | null;
    }[];
}

export interface NewBill {
    title: string;
    kind: PlanKind;
    amount: number;
    due_on: string;
    members: 'ALL' | string[];
    description?: string;
}

export type PayoutStatus =
    | 'PENDING_MAKER'
    | 'PENDING_CHECKER'
    | 'PENDING_BIZ_ADMIN'
    | 'PENDING_ADMIN'
    | 'OTP_SENT'
    | 'PROCESSING'
    | 'SUCCESS'
    | 'FAILED'
    | 'REJECTED'
    | 'CANCELLED';

export interface SaccoPerson {
    id: string;
    name: string;
}

export interface SaccoPayout {
    id: string;
    amount: string;
    status: PayoutStatus;
    status_label: string;
    destination_name: string | null;
    destination_number: string | null;
    destination_ref: string | null;
    narration: string | null;
    note: string | null;
    reference_number: string | null;
    requested_by: SaccoPerson | null;
    checker_approved_by: SaccoPerson | null;
    checker_approved_at: string | null;
    authorized_by: SaccoPerson | null;
    authorized_at: string | null;
    created: string;
    /** The fund the money comes from. */
    fund?: PlanKind | 'LOANS' | null;
    /** The member's loan it pays out. */
    loan?: { id: string; member_name: string; product_title: string } | null;
    /** Everyone who acts on it, in order. */
    steps?: { step: string; person: string | null; at: string | null; done: boolean }[];
    waiting_for: SaccoPerson[];
    /** What the signed-in person may do with it now. `release` sends the OTP. */
    can: ('approve' | 'release' | 'authorize' | 'reject' | 'cancel')[];
}

/** What came into one fund and what of it can be paid out now. */
export interface WalletFund {
    fund: PlanKind;
    label: string;
    collected: string;
    paid_out: string;
    in_progress: string;
    /** Paid ahead, for periods that have not started. */
    held_ahead: string;
    /** Owed back to members. */
    held_refunds: string;
    available: string;
}

export interface RefundDue {
    member: string;
    name: string;
    phone: string | null;
    fund: PlanKind;
    fund_label: string;
    amount: string;
    why: string[];
}

/** Whose number the wallet is on, and passing the wallet to a new treasurer (saccos/wallet_handover.py). */
export interface WalletHandover {
    /** The number is registered to the sacco, not to a person. */
    registered: boolean;
    /** The treasurer in office does not hold the wallet yet. */
    needed: boolean;
    can_start: boolean;
    can_set: boolean;
    code_sent: boolean;
    number: string | null;
    holder: string | null;
    guide: string[];
}

export interface SaccoWallet {
    /** What must be in place before the sacco collects and pays out, in order. */
    setup?: { step: string; done: boolean; how: string | null }[];
    open: boolean;
    problem: string | null;
    treasurer: SaccoPerson[];
    chairperson: SaccoPerson[];
    secretary?: SaccoPerson[];
    released_by: SaccoPerson[];
    handover?: WalletHandover;
    funds?: WalletFund[];
    refunds_due?: RefundDue[];
    bank_accounts: { id: string; name: string; destination: string; for: string[] }[];
    can_request: boolean;
    payouts: SaccoPayout[];
    // Only while the wallet is open:
    collected?: string;
    fees?: string;
    paid_out?: string;
    in_progress?: string;
    /** Paid ahead or owed back to members: not for payouts. */
    held?: string;
    available?: string;
    /** What can be lent to members now: loan repayments and savings, less what the sacco keeps back. */
    lending?: { repayments: string; savings: string; keep_back: string; available: string };
    wallet_balance?: string | null;
}

const PATH = '/saccos/community';
const call = (action: string, data: Record<string, any> = {}): Promise<ApiResponse<any>> => client.post(PATH, { action, ...data });

export const isOk = (res: any) => !!res?.ok && String(res?.data?.response_code) === '0';
export const errorOf = (res: any, fallback: string) => {
    const e = res?.data?.errors;
    return (Array.isArray(e) && e.length ? e.join(' ') : null) || res?.data?.response_message || res?.problem || fallback;
};

/* ------------------------------------------------------------------ my sacco
 * What an ordinary person sees of the saccos they belong to (backend saccos/member_home.py): as a
 * member, a bodaboda rider, a vehicle's owner or its crew. Always the signed-in person's own records. */
export type SaccoRole = 'MEMBER' | 'RIDER' | 'OWNER' | 'CREW';
export const SACCO_ROLE_LABEL: Record<SaccoRole, string> = { MEMBER: 'Member', RIDER: 'Rider', OWNER: 'Vehicle owner', CREW: 'Crew' };
/** The tabs of a sacco's page, picked by the server. */
export type SaccoSection = 'OVERVIEW' | 'BILLS' | 'SAVINGS' | 'LOANS' | 'VEHICLES' | 'STATEMENT' | 'NOTICES';

/** What the menu needs. */
export interface MySaccoLink {
    id: string;
    title: string;
    my_roles: SaccoRole[];
    is_member: boolean;
    vehicles_count: number;
}
export interface HomeSacco extends MySacco, MySaccoLink {
    /** Vehicle dues they are to pay now, apart from `due_now`. */
    dues_due: string;
}

export interface MyDue extends BodaDue {
    /** They are the one who pays it (the vehicle's owner, or a boda's rider). */
    mine: boolean;
}

export interface MemberSacco extends SaccoInfo {
    my_roles: SaccoRole[];
    is_member: boolean;
    is_admin: boolean;
    member: (SaccoMember & { membership_number?: string | null }) | null;
    sections: SaccoSection[];
    funds: { fund: PlanKind; label: string; total: string }[];
    total_paid: string;
    wallet: { status: 'NONE' | 'PENDING' | 'ACTIVE' | 'FAILED' | string; account_number: string | null };
    vehicles_count: number;
    bikes_only: boolean;
    dues: MyDue[];
    dues_due: string;
    /** Bolt-style rides, only while they are switched on. */
    rides: { status: string; online: boolean; week_total: string; week_trips: number } | null;
    /** What waits for them under Loans. */
    loans_waiting?: { votes: number; guarantees: number };
    on_loans_committee?: boolean;
}

export interface MyStatement {
    sacco: { id: string; title: string; registration_number: string | null };
    name: string;
    membership_number: string | null;
    from: string | null;
    to: string | null;
    opening: string;
    closing: string;
    fees: string;
    paid_in: string;
    paid_back: string;
    by_fund: { fund: PlanKind | 'DUES'; label: string; total: string }[];
    lines: {
        id: string;
        at: string;
        title: string;
        detail: string;
        fund: PlanKind | 'DUES' | 'SEVERAL';
        method: 'WALLET' | 'MOBILE' | 'RECORDED' | 'REFUND' | 'DUES';
        reference: string | null;
        fee: string;
        amount: string;
        paid_in: string;
        paid_back: string;
        balance: string;
    }[];
}

export interface MyVehicle {
    id: string;
    registration: string;
    title: string | null;
    vehicle_type: string | null;
    make: string | null;
    model: string | null;
    service_scope: string;
    seats: number;
    is_active: boolean;
    my_roles: ('driver' | 'standby_driver' | 'conductor' | 'standby_conductor' | 'administrator')[];
    /** Who drives it, when it isn't them. */
    driver_name: string | null;
    current_trip: TripTerms | null;
    wallet: { status: WalletStatus; account_number: string | null; is_holder: boolean };
    pay: PayDetails;
    /** null: these fares aren't theirs to see (a boda's go to its rider). */
    takings: { today: FareTotals; week: FareTotals } | null;
    dues: MyDue[];
}

export interface MyTakings {
    vehicle: { id: string; registration: string };
    from_date: string;
    to_date: string;
    totals: FareTotals;
    payments: FareRow[];
}

export interface SaccoNotice {
    id: string;
    kind: 'MESSAGE' | 'WELFARE' | 'BILL' | 'PLAN' | 'REFUND';
    title: string;
    body: string;
    at: string;
    unread: boolean;
    /** A broadcast: opens in the inbox. */
    message: string | null;
    /** Where on the sacco's page to act on it. */
    section: SaccoSection | null;
}

export default {
    // everyone in a sacco: member, rider, vehicle owner or crew
    memberHome: () => call('MemberHome'),
    mySaccoLinks: () => call('MemberHome', { brief: true }),
    memberSacco: (sacco: string) => call('MemberSacco', { sacco }),
    myStatement: (sacco: string, period: { from?: string; to?: string } = {}) => call('MyStatement', { sacco, ...period }),
    myVehicles: (sacco: string) => call('MyVehicles', { sacco }),
    myVehicleTakings: (sacco: string, vehicle: string, period: { from_date?: string; to_date?: string } = {}) => call('MyVehicleTakings', { sacco, vehicle, ...period }),
    myNotices: (sacco: string) => call('MyNotices', { sacco }),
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
    /** Everything the member owes, and each plan's paid-ahead months. */
    bills: (sacco: string) => call('MyBills', { sacco }),
    /** What these items cover, the fee and the prompts it takes. */
    quoteBills: (sacco: string, items: PayItem[]) => call('QuoteBills', { sacco, items }),
    /** One phone prompt for all the items (saccos with `pays_by_phone`). */
    payBills: (sacco: string, phone: string, items: PayItem[]) => call('PayBills', { sacco, phone, items }),
    /** One item from the member's WaziPOS wallet, approved with an OTP. `intoWallet`: straight into the sacco's own
     *  wallet (`pays_from_wallet`); otherwise to its payout account (saccos not yet paid by phone). */
    payFromWallet: (sacco: string, item: PayItem, intoWallet = false) => call('PaySacco', { sacco, ...item, ...(intoWallet ? { method: 'MY_WALLET' } : {}) }),
    setReminder: (sacco: string, plan: string, every: Reminder, amount?: number) => call('SetPlanReminder', { sacco, plan, every, ...(amount ? { amount } : {}) }),
    authorize: (contribution: string, otp: string) => call('AuthorizeSaccoPayment', { contribution, otp }),
    resendOtp: (contribution: string) => call('ResendSaccoPaymentOtp', { contribution }),
    cancel: (contribution: string) => call('CancelSaccoPayment', { contribution }),
    refresh: (contribution: string) => call('RefreshSaccoPayment', { contribution }),
    welfareCases: (sacco: string) => call('WelfareCases', { sacco }),
    // officials
    raiseWelfareCase: (sacco: string, input: RaiseWelfareInput) => call('RaiseWelfareCase', { sacco, ...input }),
    saccoWelfareCases: (sacco: string, status: 'OPEN' | 'CLOSED' | 'ALL' = 'ALL') => call('SaccoWelfareCases', { sacco, status }),
    welfareCaseDetail: (sacco: string, welfare_case: string) => call('WelfareCaseDetail', { sacco, case: welfare_case }),
    closeWelfareCase: (sacco: string, welfare_case: string, paid_out_amount?: number, reference?: string) =>
        call('CloseWelfareCase', { sacco, case: welfare_case, ...(paid_out_amount ? { paid_out_amount } : {}), ...(reference ? { reference } : {}) }),
    myConsoles: () => call('MySaccoConsoles'),
    console: (sacco: string) => call('SaccoConsole', { sacco }),
    saveProfile: (sacco: string, changes: Partial<Pick<SaccoInfo, 'about' | 'registration_number' | 'is_listed' | 'accepts_join_requests' | 'activities'>>) => call('SaveSaccoProfile', { sacco, ...changes }),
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
    // one-off bills, and what one member owes
    saccoBills: (sacco: string, status?: MemberBill['status']) => call('SaccoBills', { sacco, ...(status ? { status } : {}) }),
    billDetail: (sacco: string, bill: string) => call('SaccoBillDetail', { sacco, bill }),
    createBill: (sacco: string, input: NewBill) => call('CreateSaccoBill', { sacco, ...input }),
    addToBill: (sacco: string, bill: string, members: string[]) => call('AddBillMembers', { sacco, bill, members }),
    changeBillLine: (sacco: string, bill: string, member: string, amount: number, reason: string) =>
        call('ChangeBillLine', { sacco, bill, member, amount, reason }),
    endBill: (sacco: string, bill: string, how: 'CLOSE' | 'CANCEL', reason?: string) => call('EndSaccoBill', { sacco, bill, how, ...(reason ? { reason } : {}) }),
    changePlanLine: (sacco: string, plan: string, member: string, cycle: number, amount: number, reason: string) =>
        call('ChangePlanLine', { sacco, plan, member, cycle, amount, reason }),
    // the sacco's money: the treasurer starts, the chairperson and the secretary authorise, the treasurer releases
    wallet: (sacco: string) => call('SaccoWallet', { sacco }),
    requestPayout: (sacco: string, amount: number, fund: PlanKind, payout_account: string, narration?: string) =>
        call('RequestSaccoPayout', { sacco, amount, fund, payout_account, ...(narration ? { narration } : {}) }),
    approvePayout: (sacco: string, payout: string) => call('ApproveSaccoPayout', { sacco, payout }),
    sendPayoutOtp: (sacco: string, payout: string) => call('SendSaccoPayoutOtp', { sacco, payout }),
    authorizePayout: (sacco: string, payout: string, otp: string) => call('AuthorizeSaccoPayout', { sacco, payout, otp }),
    rejectPayout: (sacco: string, payout: string, reason?: string) => call('RejectSaccoPayout', { sacco, payout, ...(reason ? { reason } : {}) }),
    cancelPayout: (sacco: string, payout: string) => call('CancelSaccoPayout', { sacco, payout }),
    refreshPayout: (sacco: string, payout: string) => call('RefreshSaccoPayout', { sacco, payout }),
    requestRefund: (sacco: string, member: string, fund: PlanKind) => call('RequestSaccoRefund', { sacco, member, fund }),
    // the wallet's number belongs to the sacco, and a new treasurer takes the wallet over with a code sent to it
    setWalletNumber: (sacco: string, registered: boolean) => call('SetSaccoWalletNumber', { sacco, registered }),
    startHandover: (sacco: string) => call('StartWalletHandover', { sacco }),
    confirmHandover: (sacco: string, code: string) => call('ConfirmWalletHandover', { sacco, code }),
    officers: (sacco: string) => call('SaccoOfficers', { sacco }),
    saveOfficer: (sacco: string, phone: string, role: OfficerRole) => call('SaveSaccoOfficer', { sacco, phone, role }),
    removeOfficer: (sacco: string, officer: string) => call('RemoveSaccoOfficer', { sacco, officer }),
};
