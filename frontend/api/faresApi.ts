// api/faresApi.ts
//
// Shopping → Pay fare: matatu and boda / tuktuk fares from the app, the same as USSD
// (*1 matatu, *3 boda). POST /transport/ticketing — backend transport/utils/app_fares.py:
//   FareLookup {code}   the vehicle's pay number (shown inside it) or its registration
//   PayFare    {code, method, phone, destination + seats | amount}; wallet fares in two steps:
//              1. reply status AWAITING_OTP + wallet_transaction (JamboPay SMSed an OTP),
//              2. the same request with {wallet_transaction, otp}
//   MyFares             the passenger's recent fares

import { ApiResponse } from 'apisauce';

import client from './client';

export type FareMethod = 'WALLET' | 'MOBILE';
export type FareStatus = 'PENDING' | 'SUCCESS' | 'FAILED' | 'AWAITING_OTP' | string;

export interface FareVehicle {
    code: string;
    vehicle: { id: string; registration: string; type: string | null; sacco: string | null };
    // REPLACED 2026-12-31 (matatu flow): earlier code, kept for reference
    // /** ROUTE: matatu on an active trip — pick a destination and seats. AMOUNT: enter the amount (boda / tuktuk). */
    // mode: 'ROUTE' | 'AMOUNT';
    /** TRIP: the conductor set the trip's fare — pick the seats. ROUTE: matatu on an active trip — pick a destination and seats. AMOUNT: enter the amount (boda / tuktuk). */
    mode: 'TRIP' | 'ROUTE' | 'AMOUNT';
    /** TRIP: the fare per passenger. */
    fare: string | null;
    /** False: the vehicle has no wallet, so only cash. */
    takes_payments: boolean;
    /** For paying by Lipa na M-Pesa without the app. */
    pay: { paybill: string | null; account: string | null; pays: string | null };
    route: string | null;
    destinations: { id: string; title: string; fare: string }[];
    has_wallet: boolean;
    phone: string | null;
}

export interface FarePayment {
    id?: string;
    reference?: string;
    amount?: string;
    status: FareStatus;
    registration: string | null;
    sacco?: string | null;
    method: FareMethod;
    seats?: number;
    created?: string | null;
    message?: string;
    /** Wallet fares, step 1: send it back with the OTP. */
    wallet_transaction?: string;
}

export interface PayFareInput {
    code: string;
    method: FareMethod;
    /** Wallet fares, step 2. */
    otp?: string;
    wallet_transaction?: string;
    phone?: string;
    destination?: string;
    seats?: number;
    /** TRIP: the fare shown; the server refuses if the conductor has changed it. */
    fare?: string;
    amount?: number;
}

const call = (action: string, data: Record<string, any> = {}): Promise<ApiResponse<any>> => client.post('/transport/ticketing', { action, ...data });

export const isOk = (res: any) => !!res?.ok && String(res?.data?.response_code) === '0';
export const errorOf = (res: any, fallback: string) => {
    const e = res?.data?.errors;
    return (Array.isArray(e) && e.length ? e.filter((x: any) => x !== 'NO_WALLET').join(' ') : null) || res?.data?.response_message || res?.problem || fallback;
};

export default {
    lookup: (code: string) => call('FareLookup', { code: code.replace(/\s+/g, '').toUpperCase() }),
    pay: (input: PayFareInput) => call('PayFare', input as any),
    myFares: () => call('MyFares'),
};
