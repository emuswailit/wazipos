// api/charitiesApi.ts
//
// Charities — POST /api/v1/charities/ (backend charities/services.py).
//   A charity collects donations in its OWN JamboPay wallet. Donors give from their
//   WaziPOS wallet (approved with the OTP JamboPay SMSes them) or by M-Pesa / Airtel prompt,
//   to the charity or to one of its donation campaigns (each with a minimum amount).
//   The charity pays out from its wallet to any JamboPay destination (mobile money,
//   till, paybill, bank, another wallet); the wallet holder approves with the OTP sent to them.
//   WaziPOS admins verify a charity before donors can find it.

import { ApiResponse } from 'apisauce';

import client from './client';

export type CharityCategory = 'CHILDREN' | 'EDUCATION' | 'HEALTH' | 'HUNGER' | 'DISASTER' | 'ENVIRONMENT' | 'WOMEN' | 'ELDERLY' | 'COMMUNITY' | 'OTHER';
export type Verification = 'PENDING' | 'VERIFIED' | 'REJECTED';
export type MoneyStatus = 'AWAITING_PIN' | 'PENDING' | 'SUCCESS' | 'FAILED';
export type SendType = 'MOBILE' | 'TILL' | 'PAYBILL' | 'BANK' | 'WALLET';

export const CATEGORY_META: Record<CharityCategory, { label: string; icon: string; color: string }> = {
    CHILDREN: { label: 'Children & youth', icon: 'happy-outline', color: '#f59e0b' },
    EDUCATION: { label: 'Education', icon: 'school-outline', color: '#6366f1' },
    HEALTH: { label: 'Health', icon: 'medkit-outline', color: '#ef4444' },
    HUNGER: { label: 'Food & hunger', icon: 'restaurant-outline', color: '#f97316' },
    DISASTER: { label: 'Disaster relief', icon: 'thunderstorm-outline', color: '#0ea5e9' },
    ENVIRONMENT: { label: 'Environment & animals', icon: 'leaf-outline', color: '#10b981' },
    WOMEN: { label: 'Women & girls', icon: 'female-outline', color: '#ec4899' },
    ELDERLY: { label: 'Elderly & disability', icon: 'accessibility-outline', color: '#8b5cf6' },
    COMMUNITY: { label: 'Community', icon: 'people-outline', color: '#14b8a6' },
    OTHER: { label: 'Other', icon: 'heart-outline', color: '#64748b' },
};

export const SEND_META: Record<SendType, { label: string; icon: string; numberLabel: string }> = {
    MOBILE: { label: 'Mobile money', icon: 'phone-portrait-outline', numberLabel: 'Safaricom or Airtel number' },
    TILL: { label: 'Till', icon: 'storefront-outline', numberLabel: 'Till number' },
    PAYBILL: { label: 'Paybill', icon: 'receipt-outline', numberLabel: 'Account number at the paybill' },
    BANK: { label: 'Bank', icon: 'business-outline', numberLabel: 'Bank account number' },
    WALLET: { label: 'JamboPay wallet', icon: 'wallet-outline', numberLabel: 'Wallet account number' },
};

export interface Charity {
    id: string;
    title: string;
    town: string | null;
    code: string | null;
    category: CharityCategory;
    category_label: string;
    registration_number: string | null;
    tagline: string | null;
    about: string | null;
    website: string | null;
    is_listed: boolean;
    verification: Verification;
    verification_note: string | null;
    raised?: string;
    donors?: number;
    campaigns?: number;
}

export interface Campaign {
    id: string;
    charity: string;
    charity_title?: string;
    title: string;
    story: string | null;
    minimum_amount: string;
    suggested_amounts: number[];
    target_amount: string | null;
    ends_on: string | null;
    is_active: boolean;
    is_open: boolean;
    raised: string;
    donations: number;
    created: string;
}

export interface CharityPage extends Charity {
    accepts_donations: boolean;
    campaigns: Campaign[] & any;
    recent: { donor: string; amount: string; appeal_title: string | null; message: string | null; created: string }[];
    is_admin: boolean;
}

export interface Donation {
    id: string;
    charity: string;
    charity_title: string;
    appeal: string | null;
    appeal_title: string | null;
    donor: string;
    amount: string;
    method: 'WALLET' | 'MOBILE';
    status: MoneyStatus;
    reference: string;
    is_anonymous: boolean;
    message: string | null;
    note: string | null;
    created: string;
}

export interface Payout {
    id: string;
    amount: string;
    destination_type: SendType;
    destination_number: string;
    destination_ref: string | null;
    destination_name: string | null;
    purpose: string | null;
    appeal: string | null;
    status: MoneyStatus;
    reference: string;
    requested_by: string | null;
    authorized_by: string | null;
    note: string | null;
    created: string;
}

export interface CharityWallet {
    account_number: string | null;
    status: 'ACTIVE' | 'FAILED' | 'SUSPENDED';
    note: string | null;
    holder: string | null;
    holder_id: string | null;
    balance?: string | null;
}

export interface CharityConsole extends Charity {
    wallet: CharityWallet;
    is_holder: boolean;
    raised_this_month: string;
    paid_out: string;
    campaigns_list: Campaign[];
    recent: Donation[];
    awaiting_pin: number;
}

export interface CampaignInput {
    appeal?: string;
    title: string;
    story?: string;
    minimum_amount: string;
    suggested_amounts?: string;
    target_amount?: string;
    ends_on?: string;
    is_active?: boolean;
}

export interface PayoutInput {
    amount: number;
    destination_type: SendType;
    destination_number: string;
    business_number?: string;
    bank?: string;
    destination_name?: string;
    purpose?: string;
    appeal?: string;
}

const PATH = '/charities/';
const call = (action: string, data: Record<string, any> = {}): Promise<ApiResponse<any>> => client.post(PATH, { action, ...data });

export const isOk = (res: any) => !!res?.ok && String(res?.data?.response_code) === '0';
export const errorOf = (res: any, fallback: string) => {
    const e = res?.data?.errors;
    return (Array.isArray(e) && e.length ? e.join(' ') : null) || res?.data?.response_message || res?.problem || fallback;
};

export default {
    // donors
    find: (q?: string, category?: string) => call('FindCharities', { ...(q ? { q } : {}), ...(category ? { category } : {}) }),
    openCampaigns: () => call('OpenCampaigns'),
    page: (charity: string) => call('CharityPage', { charity }),
    donate: (input: { charity: string; amount: number; method: 'WALLET' | 'MOBILE'; appeal?: string; phone?: string; is_anonymous?: boolean; message?: string }) => call('Donate', input),
    authorizeDonation: (donation: string, otp: string) => call('AuthorizeDonation', { donation, otp }),
    resendDonationOtp: (donation: string) => call('ResendDonationOtp', { donation }),
    cancelDonation: (donation: string) => call('CancelDonation', { donation }),
    refreshDonation: (donation: string) => call('RefreshDonation', { donation }),
    myDonations: () => call('MyDonations'),
    // officials
    myConsoles: () => call('MyCharityConsoles'),
    console: (charity: string) => call('CharityConsole', { charity }),
    openWallet: (charity: string) => call('OpenCharityWallet', { charity }),
    saveProfile: (charity: string, changes: Partial<Pick<Charity, 'category' | 'registration_number' | 'tagline' | 'about' | 'website' | 'is_listed'>>) => call('SaveCharityProfile', { charity, ...changes }),
    saveCampaign: (charity: string, input: CampaignInput) => call('SaveCampaign', { charity, ...input }),
    campaign: (charity: string, appeal: string) => call('CampaignDetail', { charity, appeal }),
    donations: (charity: string, filters: { appeal?: string; status?: string } = {}) => call('CharityDonationsList', { charity, ...filters }),
    requestPayout: (charity: string, input: PayoutInput) => call('RequestCharityPayout', { charity, ...input }),
    authorizePayout: (charity: string, payout: string, otp: string) => call('AuthorizeCharityPayout', { charity, payout, otp }),
    resendPayoutOtp: (charity: string, payout: string) => call('ResendCharityPayoutOtp', { charity, payout }),
    cancelPayout: (charity: string, payout: string) => call('CancelCharityPayout', { charity, payout }),
    payouts: (charity: string) => call('CharityPayoutsList', { charity }),
    officers: (charity: string) => call('CharityOfficers', { charity }),
    saveOfficer: (charity: string, phone: string, role: string) => call('SaveCharityOfficer', { charity, phone, role }),
    removeOfficer: (charity: string, officer: string) => call('RemoveCharityOfficer', { charity, officer }),
    // WaziPOS admins
    desk: (verification?: Verification | 'ALL') => call('CharityDesk', verification ? { verification } : {}),
    decide: (charity: string, decision: 'VERIFY' | 'REJECT', note?: string) => call('DecideCharity', { charity, decision, note }),
};
