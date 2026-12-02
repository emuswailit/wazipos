// utils/displayName.ts
//
// Business names as people should read them. A name typed in all capitals
// ("TEST BOUTIQUE") is shown in title case ("Test Boutique"); a name that
// already mixes cases ("WaziMart", "ABC Pharmacy") is the owner's own spelling
// and is left exactly as typed. Mirrors _name() in backend billing/services.py.

export function displayName(name?: string | null): string {
    const s = String(name ?? '').trim();
    if (!s || /[a-z]/.test(s)) return s;
    return s.toLowerCase().replace(/(^|\s)(\S)/g, (_, gap: string, c: string) => gap + c.toUpperCase());
}
