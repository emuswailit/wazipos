// components/common/listScreen/textFilter.ts
//
// Client-side search for hand-built lists (menus, bookings, services…):
//   const [q, setQ] = useState('');
//   const shown = useTextFilter(items, q, (i) => [i.title, i.category, i.phone]);
//   <SearchField variant="mobile" value={q} onChangeText={setQ} placeholder="Search the menu…" />
// Every word typed must appear in one of the picked values (any order, any case).

import { useMemo } from 'react';

const words = (q: string) => q.toLowerCase().split(/\s+/).filter(Boolean);

export function matchesQuery(q: string, values: unknown[]): boolean {
    const ws = words(q);
    if (!ws.length) return true;
    const hay = values
        .filter((v) => v !== null && v !== undefined && v !== '')
        .map((v) => String(v).toLowerCase())
        .join(' ');
    return ws.every((w) => hay.includes(w));
}

export function useTextFilter<T>(items: T[] | null | undefined, q: string, pick: (item: T) => unknown[]): T[] {
    return useMemo(() => {
        const list = items ?? [];
        return q.trim() ? list.filter((i) => matchesQuery(q, pick(i))) : list;
        // `pick` is usually an inline function: the list and the query decide.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [items, q]);
}
