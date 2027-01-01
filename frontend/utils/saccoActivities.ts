import { C } from '@/utils/looks';
// utils/saccoActivities.ts
//
// What a sacco does: Savings, Matatu, Bodaboda (one or more). Mirrors backend saccos/activities.py.
// The business type stays "Sacco"; the choices are picked when it is created, changed later in
// Sacco console → Settings, and ride in the sign-in token as sacco_activities (plus whatever the
// sacco still has, so nothing it owns drops off the menu). null = nobody has picked: show all.

export type SaccoActivity = 'SAVINGS' | 'MATATU' | 'BODABODA';

export const SACCO_ACTIVITIES: { value: SaccoActivity; title: string; hint: string; icon: string; color: string }[] = [
    { value: 'SAVINGS', title: 'Savings', hint: 'Members save, contribute and borrow together', icon: 'wallet-outline', get color() { return C.strong; } },
    { value: 'MATATU', title: 'Matatu', hint: 'Matatus, buses, shuttles and tuktuks: routes, fares and crew', icon: 'bus-outline', get color() { return C.strong; } },
    { value: 'BODABODA', title: 'Bodaboda', hint: "Riders and the sacco's pool of motorcycles", icon: 'bicycle-outline', get color() { return C.quiet; } },
];

export const PICK_ACTIVITY = 'Pick what this sacco does: Savings, Matatu or Bodaboda (one or more).';

export const activityTitles = (list?: string[] | null) => SACCO_ACTIVITIES.filter((a) => list?.includes(a.value)).map((a) => a.title);

/** The signed-in sacco's activities, or null when it isn't a sacco or nobody has picked yet. */
export function saccoActivitiesOf(user: any): SaccoActivity[] | null {
    const list = user?.sacco_activities;
    return user?.entity_type === 'Sacco' && Array.isArray(list) && list.length ? list : null;
}

/** Does something for these activities belong on this business's screens? Unknown = yes. */
export const doesAny = (does: SaccoActivity[] | null | undefined, needs?: SaccoActivity[]) => !needs || !does || needs.some((n) => does.includes(n));
