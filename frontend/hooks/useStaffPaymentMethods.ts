// hooks/useStaffPaymentMethods.ts
//
// Payment methods a business's own staff may offer. Mobile money is left out when the
// business has no open business wallet (backend payments/utils/entity_wallets.py takes_payments):
// without one it can only take cash and credit, and the server refuses the payment.
//
// GetShopStatus says so (takes_mobile_money). Hidden while that is being asked; shown when it
// can't be answered (offline, older server), as the server checks again anyway.

import { isOk } from '@/api/deliveriesApi';
import verifyApi from '@/api/verifyApi';
import { useAuth } from '@/context/AuthContext';
import { usePaymentMethodsSync } from '@/context/PaymentMethodsSyncContext';
import { usePathname } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';

const FRESH_MS = 30_000;

/** true / false: the server's answer; null: it couldn't be asked. */
type Answer = { entity: string; takes: boolean | null; at: number };
let last: Answer | null = null;
let asking: { entity: string; promise: Promise<Answer> } | null = null;

function ask(entity: string): Promise<Answer> {
    if (last && last.entity === entity && last.takes !== null && Date.now() - last.at < FRESH_MS) return Promise.resolve(last);
    if (asking?.entity === entity) return asking.promise;
    const promise = verifyApi
        .shopStatus()
        .then((res: any) => (isOk(res) ? (res.data?.shop?.takes_mobile_money ?? null) : null))
        .catch(() => null)
        .then((takes: boolean | null) => {
            // Couldn't ask this time: keep what the server said before.
            const known = takes ?? (last?.entity === entity ? last.takes : null);
            last = { entity, takes: known, at: Date.now() };
            if (asking?.promise === promise) asking = null;
            return last;
        });
    asking = { entity, promise };
    return promise;
}

export const isMobileMoney = (m: { title?: unknown } | null | undefined) =>
    String(m?.title ?? '').trim().replace(/\s+/g, ' ').toUpperCase() === 'MOBILE MONEY';

/** May the signed-in person's business take mobile money? Asked again as they move between screens. */
export function useTakesMobileMoney(enabled = true): boolean {
    const { user, token } = useAuth() as any;
    const entity = String(user?.entity_id || user?.entity || '');
    const pathname = usePathname();
    const [answer, setAnswer] = useState<Answer | null>(last);

    useEffect(() => {
        if (!enabled || !token || !entity) return;
        let alive = true;
        void ask(entity).then((a) => alive && setAnswer(a));
        return () => {
            alive = false;
        };
    }, [enabled, token, entity, pathname]);

    if (!enabled || !entity) return true;
    return answer?.entity === entity ? answer.takes !== false : false;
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
