// hooks/useMyShift.ts
//
// The signed-in person's open shift and what they've sold on it (backend shopguard GetMyShift), for
// the New sale and Customer orders pages. An employee (on the staff list, not the business owner)
// must be on shift to make over-the-counter orders; the server refuses them otherwise.

import { isOk } from '@/api/deliveriesApi';
import shopGuardApi, { type Shift, type ShiftSummary } from '@/api/shopGuardApi';
import { useAuth } from '@/context/AuthContext';
import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';

export interface MyShiftState {
    shift: Shift | null;
    summary: ShiftSummary | null;
    /** An employee who isn't on shift: no over-the-counter orders until they clock in. */
    mustClockIn: boolean;
}

const UNKNOWN: MyShiftState = { shift: null, summary: null, mustClockIn: false };

/** Asked on every visit to the screen and whenever refreshKey changes (e.g. after a sale). */
export function useMyShift(refreshKey: string = ''): MyShiftState {
    const { user } = useAuth() as any;
    const business = String(user?.entity_id || user?.entity || '');
    const [told, setTold] = useState<{ business: string; state: MyShiftState } | null>(null);

    useFocusEffect(
        useCallback(() => {
            if (!business) return;
            let alive = true;
            void (async () => {
                const res: any = await shopGuardApi.getMyShift().catch(() => null);
                if (!alive || !isOk(res)) return; // couldn't ask: keep what was known
                const d = res.data.data;
                setTold({ business, state: { shift: d.shift ?? null, summary: d.summary ?? null, mustClockIn: !!d.must_clock_in } });
            })();
            return () => {
                alive = false;
            };
            // eslint-disable-next-line react-hooks/exhaustive-deps
        }, [business, refreshKey]),
    );
    return told?.business === business ? told.state : UNKNOWN;
}
