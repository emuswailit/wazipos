// components/restaurants/diningKind.tsx
//
// The owner screens (orders, menu, tables, bar, supplies, POS…) are shared by
// restaurants and hotels. The Hotel section's routes (app/(hotel)) wrap them in
// <DiningKindProvider kind="hotel"> so their wording says "hotel". The Bar section
// (app/(bar), entity type Bar) uses kind="bar": drinks, bar items and supplies only.

import React, { createContext, useContext } from 'react';

export type DiningKind = 'restaurant' | 'hotel' | 'bar';

const Ctx = createContext<DiningKind>('restaurant');

export function DiningKindProvider({ kind, children }: { kind: DiningKind; children: React.ReactNode }) {
    return <Ctx.Provider value={kind}>{children}</Ctx.Provider>;
}

/** kind, plus the noun for labels: "restaurant" / "Restaurant", "hotel" / "Hotel" or "bar" / "Bar". */
export function useDiningKind() {
    const kind = useContext(Ctx);
    const noun = kind === 'hotel' ? 'hotel' : kind === 'bar' ? 'bar' : 'restaurant';
    return { kind, noun, Noun: noun.charAt(0).toUpperCase() + noun.slice(1) };
}
