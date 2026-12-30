import { t as tx } from '@/utils/i18n';

/** How long ago, as "2 h 5 min". */
export const since = (iso: string) => {
    const mins = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
    return tx("{value} h {value2} min", { value: Math.floor(mins / 60), value2: mins % 60 });
};
