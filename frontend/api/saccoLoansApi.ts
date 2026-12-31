// api/saccoLoansApi.ts
//
// Sacco loans, the loans committee and the other committees, for any sacco on WaziPOS.
// POST /api/v1/saccos/community (backend saccos/loans.py, scoring.py, loan_payouts.py, committees.py).
//   Member      loan types and my limit, apply (with where the money goes), guarantors, my loans
//   Guarantor   accept or decline
//   Committee   vote: more than half of those who may vote must approve
//   Officials   every loan, paying it (treasurer), recording money that moved outside the app, rules
// `can` on a loan says what the signed-in person may do with it now; the server checks again.

import { ApiResponse } from 'apisauce';

import client from './client';
import type { SaccoPayout } from './saccoCommunityApi';

export type LoanStatus = 'PENDING_GUARANTORS' | 'SUBMITTED' | 'APPROVED' | 'REJECTED' | 'CANCELLED' | 'DISBURSED' | 'REPAID';
export type LoanType = 'BOSA' | 'FOSA';
export type PayoutType = 'WALLET' | 'MOBILE' | 'BANK' | 'TILL' | 'PAYBILL';
export type LoanCan = 'vote' | 'confirm_vote' | 'change_payout' | 'add_guarantor' | 'submit' | 'cancel' | 'repay' | 'pay' | 'record_payout' | 'record_repayment';

export interface LoanProduct {
    id: string;
    title: string;
    description: string | null;
    loan_type: LoanType;
    loan_type_label: string;
    /** Percent a month, on the reducing balance. */
    interest_rate: string;
    max_months: number;
    min_amount: string;
    max_amount: string | null;
    savings_multiplier: string | null;
    is_active: boolean;
    /** null: no savings limit. */
    my_limit?: string | null;
}

export interface LoanProducts {
    products: LoanProduct[];
    all_products?: LoanProduct[] | null;
    savings?: string;
    free_savings?: string;
    owing?: string;
}

export interface LoanCheck {
    key: string;
    label: string;
    ok: boolean;
    detail: string;
}

export interface LoanQuote {
    amount?: string;
    months?: number;
    instalment?: string;
    total_payable?: string;
    total_interest?: string;
    guarantee_needed?: string;
    checks?: LoanCheck[];
    problems: string[];
}

export interface LoanPayoutInput {
    type: PayoutType;
    number?: string;
    paybill?: string;
    /** The bank's id. */
    bank?: string;
    name?: string;
    /** Till and paybill: why the loan is paid to someone else. */
    why?: string;
}

export interface LoanGuarantor {
    id: string;
    member: string;
    name: string;
    membership_number: string | null;
    amount: string;
    status: 'PENDING' | 'ACCEPTED' | 'DECLINED';
    status_label: string;
    note: string | null;
}

export interface LoanVoting {
    round: number;
    voters: number;
    needed: number | null;
    approve: number;
    reject: number;
    waiting_for_members: boolean;
    my_vote: 'APPROVE' | 'REJECT' | null;
    can_vote: boolean;
    can_confirm: boolean;
    /** Not sent to the borrower. */
    votes?: { official: string; decision: 'APPROVE' | 'REJECT'; note: string | null; created: string; round: number; counts: boolean }[];
}

export interface Loan {
    id: string;
    member_name: string;
    membership_number: string | null;
    product_title: string;
    loan_type: LoanType;
    amount: string;
    months: number;
    interest_rate: string;
    instalment: string;
    total_payable: string;
    purpose: string | null;
    status: LoanStatus;
    status_label: string;
    guarantee_needed: string;
    guaranteed: string;
    created: string;
    decision_note: string | null;
    disbursed_at: string | null;
    disbursed_reference: string | null;
    paid: string;
    balance: string;
    arrears: string;
    pay_now: string;
    next_due_on: string | null;
}

export interface CommitteeLoan extends Loan {
    score: number | null;
    eligible: boolean | null;
    voting: LoanVoting;
}

export interface LoanDetail extends Loan {
    guarantors: LoanGuarantor[];
    schedule: { number: number; due_on: string | null; payment: string; principal: string; interest: string; balance: string }[];
    repayments: { id: string; amount: string; status: string; reference: string | null; purpose: string | null; created: string }[];
    being_paid: boolean;
    is_mine: boolean;
    my_guarantee?: LoanGuarantor | null;
    /** The rest is null for someone who only guarantees the loan. */
    employer: string | null;
    gross_salary: string | null;
    net_salary: string | null;
    monthly_income: string | null;
    savings_at_application: string | null;
    score: number | null;
    eligible: boolean | null;
    review: { pass_mark: number; factors: { key: string; label: string; points: number; out_of: number; why: string }[]; checks: LoanCheck[]; reasons: string[] } | null;
    payout: { type: PayoutType; type_label: string; text: string; why: string | null; flags: string[] } | null;
    voting: LoanVoting | null;
    can: LoanCan[];
}

export interface MyLoans {
    loans: Loan[];
    guarantees: (LoanGuarantor & { loan: Loan })[];
    savings: string;
    free_savings: string;
    owing: string;
}

export interface ApplyLoanInput {
    product: string;
    amount: number;
    months: number;
    purpose: string;
    monthly_income?: number;
    payout: LoanPayoutInput;
    guarantors?: { member: string; amount: number }[];
    employer?: string;
    gross_salary?: number;
    net_salary?: number;
    repay_by?: 'APP' | 'CHECKOFF';
}

export interface LoanRules {
    factors: { key: string; label: string; points: number; standard: number }[];
    pass_mark: number;
    standard_pass_mark: number;
    /** Savings and repayments never lent. */
    keep_back: string;
    can_change: boolean;
}

export type CommitteeKind = 'LOANS' | 'SUPERVISORY' | 'EDUCATION' | 'WELFARE' | 'OTHER';
export interface CommitteeSeat {
    id: string;
    member: string;
    name: string;
    membership_number: string | null;
    started_on: string;
    ended_on?: string | null;
    note?: string;
    end_reason?: string | null;
    added_by?: string | null;
    ended_by?: string | null;
}
export interface Committee {
    id: string;
    kind: string;
    kind_label: string;
    title: string;
    is_active: boolean;
    members: CommitteeSeat[];
    i_sit_here: boolean;
    can_change: boolean;
    cannot_change_why: string | null;
    problem: string | null;
}

const call = (action: string, data: Record<string, any> = {}): Promise<ApiResponse<any>> => client.post('/saccos/community', { action, ...data });

export default {
    products: (sacco: string) => call('LoanProducts', { sacco }),
    quote: (sacco: string, input: { product: string; amount: number; months: number; gross_salary?: number; net_salary?: number }) => call('LoanQuote', { sacco, ...input }),
    apply: (sacco: string, input: ApplyLoanInput) => call('ApplyLoan', { sacco, ...input }),
    mine: (sacco: string) => call('MyLoans', { sacco }),
    detail: (sacco: string, loan: string) => call('LoanDetail', { sacco, loan }),
    cancel: (sacco: string, loan: string) => call('CancelLoan', { sacco, loan }),
    /** To the committee although guarantors don't cover all of it. */
    submit: (sacco: string, loan: string) => call('SubmitLoan', { sacco, loan }),
    changePayout: (sacco: string, loan: string, payout: LoanPayoutInput) => call('ChangeLoanPayout', { sacco, loan, payout }),
    /** A whole membership or phone number. */
    findMember: (sacco: string, q: string) => call('FindGuarantor', { sacco, q }),
    addGuarantor: (sacco: string, loan: string, member: string, amount: number) => call('AddLoanGuarantor', { sacco, loan, member, amount }),
    removeGuarantor: (sacco: string, loan: string, guarantor: string) => call('RemoveLoanGuarantor', { sacco, loan, guarantor }),
    respond: (sacco: string, loan: string, accept: boolean, note?: string) => call('RespondGuarantee', { sacco, loan, accept, ...(note ? { note } : {}) }),
    // the loans committee
    toVote: (sacco: string, status?: string) => call('CommitteeLoans', { sacco, ...(status ? { status } : {}) }),
    vote: (sacco: string, loan: string, decision: 'APPROVE' | 'REJECT', note?: string) => call('DecideLoan', { sacco, loan, decision, ...(note ? { note } : {}) }),
    // officials
    all: (sacco: string, status?: string) => call('SaccoLoans', { sacco, ...(status ? { status } : {}) }),
    /** The treasurer. The amount and the account come from the loan. */
    pay: (sacco: string, loan: string): Promise<ApiResponse<{ payout: SaccoPayout }>> => call('PayLoan', { sacco, loan }),
    recordPayout: (sacco: string, loan: string, reference: string, paid_on?: string) => call('DisburseLoan', { sacco, loan, reference, ...(paid_on ? { paid_on } : {}) }),
    recordRepayment: (sacco: string, loan: string, amount: number, reference: string, paid_on?: string) => call('RecordLoanRepayment', { sacco, loan, amount, reference, ...(paid_on ? { paid_on } : {}) }),
    saveProduct: (sacco: string, input: Record<string, any>) => call('SaveLoanProduct', { sacco, ...input }),
    rules: (sacco: string) => call('LoanRules', { sacco }),
    saveRules: (sacco: string, input: { weights?: Record<string, number>; pass_mark?: number; keep_back?: number }) => call('SaveLoanRules', { sacco, ...input }),
    // committees
    committees: (sacco: string) => call('SaccoCommittees', { sacco }),
    committeeHistory: (sacco: string, committee: string) => call('CommitteeHistory', { sacco, committee }),
    saveCommittee: (sacco: string, input: { committee?: string; title?: string; kind?: string; is_active?: boolean }) => call('SaveSaccoCommittee', { sacco, ...input }),
    addToCommittee: (sacco: string, committee: string, member: string, note: string, started_on?: string) => call('AddCommitteeMember', { sacco, committee, member, note, ...(started_on ? { started_on } : {}) }),
    removeFromCommittee: (sacco: string, seat: string, reason: string) => call('RemoveCommitteeMember', { sacco, seat, reason }),
};
