// utils/businessWalletAccess.ts
//
// May the signed-in person see the Business wallet screen of the business they are working in?
// For the menu, the account menu and the profile's link (the screen itself checks again, and so does
// the server on every call). Backend: payments/utils/entity_wallets.access_for, records only.
//   - a role on the wallet: the owner, makers, checkers, the business administrator
//   - the business's super admin (payout accounts) and WaziPOS admins (WaziPOS's own settlement)
// Kept in memory per person and business; asked again when older than REFRESH_MS.

import { useEffect, useSyncExternalStore } from 'react';

import walletApi, { isOk, type BusinessWalletAccess } from '@/api/walletApi';
import { canManageBusinessPayouts } from '@/components/payouts/BusinessPayoutAccountsCard';
import { useAuth } from '@/context/AuthContext';
import { isPlatformAdmin } from '@/utils/platformAdmin';

const REFRESH_MS = 10 * 60 * 1000;

let state: { key: string; access: BusinessWalletAccess | null } = { key: '', access: null };
let askedFor = '';
let askedAt = 0;
const listeners = new Set<() => void>();

const subscribe = (l: () => void) => {
    listeners.add(l);
    return () => void listeners.delete(l);
};
const snapshot = () => state;

export function useBusinessWalletAccess(): { visible: boolean; title: string | null } {
    const { user } = useAuth() as any;
    const person = String(user?.user_id || user?.id || user?.email || '');
    const business = String(user?.entity_id || user?.entity || '');
    const key = person && business ? `${person}:${business}` : '';
    const now = useSyncExternalStore(subscribe, snapshot, snapshot);

    useEffect(() => {
        if (!key || (askedFor === key && Date.now() - askedAt < REFRESH_MS)) return;
        askedFor = key;
        askedAt = Date.now();
        walletApi
            .businessAccess()
            .then((res: any) => {
                if (askedFor !== key) return; // signed in to another business meanwhile
                if (isOk(res)) {
                    state = { key, access: res.data.access };
                    listeners.forEach((l) => l());
                } else askedAt = 0; // offline or refused: ask again next time
            })
            .catch(() => {
                askedAt = 0;
            });
    }, [key]);

    const access = now.key === key ? now.access : null;
    return {
        visible: !!key && (!!access?.can_see || canManageBusinessPayouts(user) || isPlatformAdmin(user)),
        title: access?.entity?.title ?? null,
    };
}
