// utils/mySaccos.ts
//
// The saccos the signed-in person belongs to, for the menu's "My sacco" entry and the profile card
// (backend saccos/member_home.py, MemberHome {brief}): as a member, rider, vehicle owner or crew,
// whichever business they are signed in to. Kept in memory and on this device, per person, so the
// entry shows at once; asked again when older than REFRESH_MS. Opening "My sacco" updates it too.

import { useEffect, useSyncExternalStore } from 'react';

import saccoApi, { isOk, type MySaccoLink } from '@/api/saccoCommunityApi';
import { useAuth } from '@/context/AuthContext';
import AsyncStorage from '@/utils/scopedAsyncStorage';

const KEY = 'wazipos_my_saccos_v1';
const REFRESH_MS = 10 * 60 * 1000;
const NONE: MySaccoLink[] = [];

let state: { person: string; list: MySaccoLink[] } = { person: '', list: NONE };
let askedFor = '';
let askedAt = 0;
const listeners = new Set<() => void>();

const personOf = (user: any) => String(user?.user_id || user?.id || user?.email || '');
const subscribe = (l: () => void) => {
    listeners.add(l);
    return () => void listeners.delete(l);
};
const snapshot = () => state;

function set(person: string, list: MySaccoLink[]) {
    state = { person, list };
    listeners.forEach((l) => l());
}

/** The full list was just loaded (the My sacco screen): the menu follows it. */
export function rememberMySaccos(user: any, rows: MySaccoLink[]) {
    const person = personOf(user);
    if (!person) return;
    const list = rows.map(({ id, title, my_roles, is_member, vehicles_count }) => ({ id, title, my_roles, is_member, vehicles_count }));
    set(person, list);
    askedFor = person;
    askedAt = Date.now();
    AsyncStorage.setItem(`${KEY}:${person}`, JSON.stringify(list)).catch(() => undefined);
}

export function useMySaccos(): MySaccoLink[] {
    const { user } = useAuth() as any;
    const person = personOf(user);
    const now = useSyncExternalStore(subscribe, snapshot, snapshot);

    useEffect(() => {
        if (!person || (askedFor === person && Date.now() - askedAt < REFRESH_MS)) return;
        const fresh = askedFor !== person;
        askedFor = person;
        askedAt = Date.now();
        if (fresh)
            AsyncStorage.getItem(`${KEY}:${person}`)
                .then((raw) => {
                    if (raw && askedFor === person && state.person !== person) set(person, JSON.parse(raw));
                })
                .catch(() => undefined);
        saccoApi
            .mySaccoLinks()
            .then((res: any) => {
                if (askedFor !== person) return;
                if (isOk(res)) rememberMySaccos(user, res.data.result ?? []);
                else askedAt = 0; // offline or refused: keep what this device has, ask again next time
            })
            .catch(() => undefined);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [person]);

    return now.person === person ? now.list : NONE;
}
