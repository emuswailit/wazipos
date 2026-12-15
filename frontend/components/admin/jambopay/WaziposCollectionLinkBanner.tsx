// components/admin/jambopay/WaziposCollectionLinkBanner.tsx
//
// System super user only, after sign-in: WaziPOS's own two accounts must exist on the platform
// business, held by its owner (backend payments/utils/wazipos_collection_link.py):
//   WaziPOS wallet  — where token payments end (commissions and bonuses leave from it);
//   WaziPOS escrow  — holds customers' payments until businesses and people are paid into their wallets.
// When one isn't in backend/.env and wasn't created yet, this bar asks the owner to create it: one
// tap opens it at JamboPay on their phone (payout OTPs go there), recorded in their name.
// "Later" hides it for this session.

import jambopayApi, { errorOf, isOk, type WaziposCollectionLink, type WaziposOwnAccount } from '@/api/jambopayAccountsApi';
import { useAuth } from '@/context/AuthContext';
import { isSuperUser } from '@/utils/platformAdmin';
import { AlertTriangle, CheckCircle2, X } from 'lucide-react-native';
import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { t } from '@/utils/i18n';

let dismissedFor: string | null = null;

const AMBER = '#b45309';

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
    const titles: Record<string, string> = { WALLET: t('WaziPOS wallet'), ESCROW: t('WaziPOS escrow') };
    const about: Record<string, string> = {
        WALLET: t('Token payments end here; commissions and bonuses are paid from it.'),
        ESCROW: t('Holds customers\' payments until each business or person is paid into their wallet.'),
    };

    return (
        <View style={{ margin: 8, padding: 12, borderRadius: 12, borderWidth: 1.5, borderColor: `${AMBER}88`, backgroundColor: `${AMBER}12`, gap: 10 }}>
            <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10 }}>
                <AlertTriangle size={18} color={AMBER} />
                <View style={{ flex: 1, gap: 4 }}>
                    <Text style={{ color: theme?.text, fontFamily: theme?.font?.bold, fontSize: 13.5 }}>{t('Set up WaziPOS\'s own accounts')}</Text>
                    <Text style={{ color: theme?.textDark, fontFamily: theme?.font?.medium, fontSize: 12, lineHeight: 17 }}>
                        {setupText[String(link.status)] ||
                            t('Payments can\'t be taken until both exist. Each is opened at JamboPay on your phone (payout OTPs come to it) and recorded on {name} in your name.', { name })}
                    </Text>
                </View>
                <Pressable accessibilityLabel={t('Later')} onPress={later} hitSlop={8}>
                    <X size={16} color={theme?.textDark} />
                </Pressable>
            </View>
            {(link.accounts || []).map((a) => (
                <View key={a.key} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, padding: 10, borderRadius: 10, backgroundColor: theme?.panel }}>
                    {a.status === 'LINKED' ? <CheckCircle2 size={18} color="#10b981" /> : <AlertTriangle size={18} color={AMBER} />}
                    <View style={{ flex: 1, gap: 2 }}>
                        <Text style={{ color: theme?.text, fontFamily: theme?.font?.bold, fontSize: 12.5 }}>
                            {titles[a.key] || a.title}
                            {a.account_number ? ` · ${a.account_number}` : ''}
                        </Text>
                        <Text style={{ color: theme?.textDark, fontFamily: theme?.font?.medium, fontSize: 11.5, lineHeight: 16 }}>
                            {a.status === 'WRONG_KIND' ? a.message : about[a.key] || a.description}
                        </Text>
                    </View>
                    {a.status === 'MISSING' && a.can_create ? (
                        <Pressable
                            onPress={() => void create(a.key)}
                            disabled={!!busy}
                            accessibilityRole="button"
                            style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, height: 32, borderRadius: 8, backgroundColor: AMBER, opacity: busy ? 0.6 : 1 }}
                        >
                            {busy === a.key ? <ActivityIndicator size="small" color="#fff" /> : null}
                            <Text style={{ color: '#fff', fontFamily: theme?.font?.semibold, fontSize: 12 }}>{t('Create')}</Text>
                        </Pressable>
                    ) : a.status === 'MISSING' ? (
                        <Text style={{ color: theme?.textDark, fontFamily: theme?.font?.medium, fontSize: 11 }}>
                            {link.owner?.name ? t('Only its owner ({owner}) can create it.', { owner: link.owner.name }) : t('Only its owner can create it.')}
                        </Text>
                    ) : null}
                </View>
            ))}
            {error ? <Text style={{ color: '#dc2626', fontFamily: theme?.font?.medium, fontSize: 12 }}>{error}</Text> : null}
        </View>
    );
}
