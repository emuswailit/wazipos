// utils/idPolicy.ts
//
// National IDs and passports (passports again since 2027-01-01, with the ID photos that replaced
// the IPRS check). Mirrors backend authentication/utils/iprs.py PASSPORTS_ACCEPTED: flip both.

export const PASSPORTS_ACCEPTED = true;

/** What an ID or passport number must look like (backend authentication/utils/id_documents.py clean_number). */
export const ID_NUMBER = { NationalId: /^\d{6,10}$/, Passport: /^(?=.*\d)[A-Z0-9]{6,12}$/ } as const;

/** Drop the passport choice from an ID-type option list while passports aren't accepted. */
export function acceptedIdOptions<T extends { value: string }>(options: T[]): T[] {
    return PASSPORTS_ACCEPTED ? options : options.filter((o) => o.value !== 'Passport');
}
