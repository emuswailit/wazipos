// components/admin/jambopay/WaziposCollectionLinkBanner.tsx
//
// System super user only, after sign-in: WaziPOS's own wallet must exist on the platform
// business, held by its owner (backend payments/utils/wazipos_collection_link.py). Token payments
// end there; commissions and bonuses leave from it. (No escrow since 2026-12-30.)
// When it isn't in backend/.env and wasn't created yet, this bar asks the owner to create it: one
// tap opens it at JamboPay on their phone (payout OTPs go there), recorded in their name.
// "Later" hides it for this session.

import { C } from '@/utils/looks';
import jambopayApi, { errorOf, isOk, type WaziposCollectionLink, type WaziposOwnAccount } from '@/api/jambopayAccountsApi';
import { useAuth } from '@/context/AuthContext';
import { isSuperUser } from '@/utils/platformAdmin';
import { AlertTriangle, CheckCircle2, X } from 'lucide-react-native';
import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { t } from '@/utils/i18n';

let dismissedFor: string | null = null;



export default function WaziposCollectionLinkBanner() {
    const { user, theme } = useAuth() as any;
    const userId = String(user?.id || user?.user_id || user?.email || '');
    const [link, setLink] = useState<WaziposCollectionLink | null>(null);
    const [busy, setBusy] = useState<string | null>(null);
    const [error, setError] = useState('');
    const [hidden, setHidden] = useState(dismissedFor === userId);

    useEffect(() => {
        if (!isSuperUser(user) || hidden) return;
        let alive = true;
        void jambopayApi
            .getCollectionLink()
            .then((res: any) => alive && isOk(res) && setLink(res.data.link))
            .catch(() => null);
        return () => {
            alive = false;
        };
    }, [userId, hidden]); // eslint-disable-line react-hooks/exhaustive-deps

    if (!isSuperUser(user) || hidden || !link || link.status === 'LINKED') return null;

    const create = async (account: WaziposOwnAccount['key']) => {
        setBusy(account);
        setError('');
        try {
            const res: any = await jambopayApi.createCollectionAccount(account);
            if (isOk(res)) setLink(res.data.link);
            else setError(errorOf(res, t('Not created. Please try again.')));
        } finally {
            setBusy(null);
        }
    };
    const later = () => {
        dismissedFor = userId;
        setHidden(true);
    };

    const name = link.entity?.title || t('WaziPOS');
    const setupText: Record<string, string> = {
        NO_PLATFORM: t('The WaziPOS business has not been created yet. Ask the system administrator to create it and make you its owner.'),
        NO_OWNER: t('{name} has no owner yet. Ask the system administrator to make you its owner.', { name }),
    };
    const titles: Record<string, string> = { WALLET: t('WaziPOS wallet') };
    const about: Record<string, string> = {
        WALLET: t('Token payments end here; commissions and bonuses are paid from it.'),
    };

    return (
        <View style={{ margin: 8, padding: 12, borderRadius: 12, borderWidth: 1.5, borderColor: `${C.quiet}88`, backgroundColor: `${C.quiet}12`, gap: 10 }}>
            <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10 }}>
                <AlertTriangle size={18} color={C.quiet} />
                <View style={{ flex: 1, gap: 4 }}>
                    <Text style={{ color: theme?.text, fontFamily: theme?.font?.bold, fontSize: 14.5 }}>{t('Set up WaziPOS\'s own wallet')}</Text>
                    <Text style={{ color: theme?.textDark, fontFamily: theme?.font?.medium, fontSize: 13, lineHeight: 17 }}>
                        {setupText[String(link.status)] ||
                            t('Token payments can\'t be taken until it exists. It is opened at JamboPay on your phone (payout OTPs come to it) and recorded on {name} in your name.', { name })}
                    </Text>
                </View>
                <Pressable accessibilityLabel={t('Later')} onPress={later} hitSlop={8}>
                    <X size={16} color={theme?.textDark} />
                </Pressable>
            </View>
            {(link.accounts || []).map((a) => (
                <View key={a.key} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, padding: 10, borderRadius: 10, backgroundColor: theme?.panel }}>
                    {a.status === 'LINKED' ? <CheckCircle2 size={18} color={C.strong} /> : <AlertTriangle size={18} color={C.quiet} />}
                    <View style={{ flex: 1, gap: 2 }}>
                        <Text style={{ color: theme?.text, fontFamily: theme?.font?.bold, fontSize: 13.5 }}>
                            {titles[a.key] || a.title}
                            {a.account_number ? ` · ${a.account_number}` : ''}
                        </Text>
                        <Text style={{ color: theme?.textDark, fontFamily: theme?.font?.medium, fontSize: 13, lineHeight: 16 }}>
                            {a.status === 'WRONG_KIND' ? a.message : about[a.key] || a.description}
                        </Text>
                    </View>
                    {a.status === 'MISSING' && a.can_create ? (
                        <Pressable
                            onPress={() => void create(a.key)}
                            disabled={!!busy}
                            accessibilityRole="button"
                            style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, height: 32, borderRadius: 8, backgroundColor: C.quietFill, opacity: busy ? 0.6 : 1 }}
                        >
                            {busy === a.key ? <ActivityIndicator size="small" color="#fff" /> : null}
                            <Text style={{ color: '#fff', fontFamily: theme?.font?.semibold, fontSize: 13 }}>{t('Create')}</Text>
                        </Pressable>
                    ) : a.status === 'MISSING' ? (
                        <Text style={{ color: theme?.textDark, fontFamily: theme?.font?.medium, fontSize: 12.5 }}>
                            {link.owner?.name ? t('Only its owner ({owner}) can create it.', { owner: link.owner.name }) : t('Only its owner can create it.')}
                        </Text>
                    ) : null}
                </View>
            ))}
            {error ? <Text style={{ color: C.danger, fontFamily: theme?.font?.medium, fontSize: 13 }}>{error}</Text> : null}
        </View>
    );
}
