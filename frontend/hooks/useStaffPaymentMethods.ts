// hooks/useStaffPaymentMethods.ts
//
// Is mobile money offered? Only when the business being paid has an open business wallet (backend
// payments/utils/entity_wallets.py takes_payments): without one it can only take cash and credit,
// and the server refuses the payment. The same question for its own staff and for its buyers.
//
// Hidden while the server is being asked; shown when it can't be asked (offline, older server),
// as the server checks again anyway.

import { isOk } from '@/api/deliveriesApi';
import paymentMethodsApi from '@/api/paymentMethodsApi';
import { useAuth } from '@/context/AuthContext';
import { usePaymentMethodsSync } from '@/context/PaymentMethodsSyncContext';
import { usePathname } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';

const FRESH_MS = 30_000;

export type MobileMoney = 'yes' | 'no' | 'checking';

/** takes: the server's answer; null when it couldn't be asked. One entry per business. */
type Answer = { takes: boolean | null; at: number };
const answers = new Map<string, Answer>();
const asking = new Map<string, Promise<Answer>>();

function ask(seller: string): Promise<Answer> {
    const known = answers.get(seller);
    if (known && known.takes !== null && Date.now() - known.at < FRESH_MS) return Promise.resolve(known);
    const running = asking.get(seller);
    if (running) return running;
    const promise = paymentMethodsApi
        .sellerTakesMobileMoney(seller)
        .then((res: any) => (isOk(res) ? (res.data?.seller?.takes_mobile_money ?? null) : null))
        .catch(() => null)
        .then((takes: boolean | null) => {
            // Couldn't ask this time: keep what the server said before.
            const answer = { takes: takes ?? known?.takes ?? null, at: Date.now() };
            answers.set(seller, answer);
            asking.delete(seller);
            return answer;
        });
    asking.set(seller, promise);
    return promise;
}

export const isMobileMoney = (m: { title?: unknown } | null | undefined) =>
    String(m?.title ?? '').trim().replace(/\s+/g, ' ').toUpperCase() === 'MOBILE MONEY';

/** Can this business be paid by mobile money? Asked again as people move between screens. No seller = 'yes'. */
export function useSellerMobileMoney(seller: string | null | undefined): MobileMoney {
    const { token } = useAuth() as any;
    const id = String(seller || '');
    const pathname = usePathname();
    const [told, setTold] = useState<{ id: string; answer: Answer } | null>(null);

    useEffect(() => {
        if (!token || !id) return;
        let alive = true;
        void ask(id).then((a) => alive && setTold({ id, answer: a }));
        return () => {
            alive = false;
        };
    }, [token, id, pathname]);

    if (!id || !token) return 'yes';
    const answer = told?.id === id ? told.answer : answers.get(id);
    return !answer ? 'checking' : answer.takes === false ? 'no' : 'yes';
}

/** May the signed-in person's own business take mobile money? */
export function useTakesMobileMoney(enabled = true): boolean {
    const { user } = useAuth() as any;
    return useSellerMobileMoney(enabled ? user?.entity_id || user?.entity : null) === 'yes';
}

/** usePaymentMethodsSync, with mobile money left out when the business can't take it. */
export function useStaffPaymentMethods() {
    const sync = usePaymentMethodsSync();
    const takesMobileMoney = useTakesMobileMoney();
    const { paymentMethodsList } = sync;
    const list = useMemo(
        () => (takesMobileMoney ? paymentMethodsList : (paymentMethodsList ?? []).filter((m) => !isMobileMoney(m))),
        [paymentMethodsList, takesMobileMoney],
    );
    return { ...sync, paymentMethodsList: list, takesMobileMoney };
}
