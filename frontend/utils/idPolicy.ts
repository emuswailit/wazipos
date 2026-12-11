// utils/idPolicy.ts
//
// National IDs only for now (decided 2026-12-11); passports come later. Mirrors
// backend authentication/utils/iprs.py PASSPORTS_ACCEPTED: flip both to offer passports again.

export const PASSPORTS_ACCEPTED = false;

/** Drop the passport choice from an ID-type option list while passports aren't accepted. */
export function acceptedIdOptions<T extends { value: string }>(options: T[]): T[] {
    return PASSPORTS_ACCEPTED ? options : options.filter((o) => o.value !== 'Passport');
}
