// components/business/BusinessPayoutGatesCard.tsx
//
// Profile → Current business → Payout approvals. ONLY the business owner edits these.
// The owner holds the business wallet and releases every payout with the OTP sent to their phone.
// WaziPOS's checks on business wallets (2026-12-11):
//   - makers (any number): one of them asks for, or consents to, each payout;
//   - checkers (any number): EVERY one consents;
//   - the business administrator, when it is someone other than the owner, consents too.
// With none of these the wallet works like a personal wallet. Makers, checkers and the administrator
// are different people, chosen from the active employees.
// Backend: payments/utils/entity_wallets.set_roles / set_business_administrator.

import walletApi, { errorOf, isOk, type BusinessWallet, type WalletPerson } from '@/api/walletApi';
import { useAuth } from '@/context/AuthContext';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from 'expo-router';
import React, { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { t } from '@/utils/i18n';

const GREEN = '#10b981';
const RED = '#f43f5e';

const same = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));

export default function BusinessPayoutGatesCard() {
    const { theme } = useAuth() as any;
    const [data, setData] = useState<BusinessWallet | null>(null);
    const [loaded, setLoaded] = useState(false);
    const [makers, setMakers] = useState<string[]>([]);
    const [checkers, setCheckers] = useState<string[]>([]);
    const [admin, setAdmin] = useState('');
    const [busy, setBusy] = useState(false);
    const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

    const apply = (d: BusinessWallet | null) => {
        setData(d);
        setMakers((d?.roles.makers ?? (d?.roles.maker ? [d.roles.maker] : [])).map((p) => p.id));
        setCheckers((d?.roles.checkers ?? (d?.roles.checker ? [d.roles.checker] : [])).map((p) => p.id));
        setAdmin(d?.roles.business_administrator?.id || '');
    };

    const load = useCallback(async () => {
        const res: any = await walletApi.businessWallet().catch(() => null);
        apply(isOk(res) ? res.data.collection_wallet : null);
        setLoaded(true);
    }, []);

    useFocusEffect(
        useCallback(() => {
            void load();
        }, [load]),
    );

    // Only the owner sees (and edits) this; businesses that can't have a wallet don't need it.
    if (!loaded) return <ActivityIndicator color={theme.primary} style={{ marginVertical: 8 }} />;
    if (!data || !data.can_set_gates || !data.rule) return null;

    const owner = data.owner ?? data.roles.administrator;
    const hasSetup = !!data.wallet || !!data.setup;
    const people: WalletPerson[] = (data.candidates || []).filter((c) => c.id !== owner?.id);
    const savedMakers = (data.roles.makers ?? []).map((p) => p.id);
    const savedCheckers = (data.roles.checkers ?? []).map((p) => p.id);
    const savedAdmin = data.roles.business_administrator?.id || '';
    const gatesChanged = !same(makers, savedMakers) || !same(checkers, savedCheckers);
    const adminChanged = admin !== savedAdmin;

    const toggle = (list: string[], set: (v: string[]) => void, id: string) => set(list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);

    const save = async () => {
        setMsg(null);
        if (makers.some((m) => checkers.includes(m))) return setMsg({ ok: false, text: t('Nobody can be both a maker and a checker.') });
        if (admin && (makers.includes(admin) || checkers.includes(admin))) {
            return setMsg({ ok: false, text: t('The administrator consents in their own right: take them off the makers and checkers.') });
        }
        setBusy(true);
        try {
            // The server never lets the (saved) administrator be a maker / checker: when the old
            // administrator joins the gates, change the administrator first; otherwise the gates first
            // (which frees the new administrator from them).
            const saveAdmin = async () => {
                const r: any = await walletApi.setBusinessAdministrator(admin);
                if (!isOk(r)) throw new Error(errorOf(r, t("Administrator not saved.")));
                apply(r.data.collection_wallet);
            };
            const saveGates = async () => {
                const r: any = await walletApi.setBusinessWalletRoles({ makers, checkers });
                if (!isOk(r)) throw new Error(errorOf(r, 'Not saved.'));
                apply(r.data.collection_wallet);
            };
            const adminFirst = !!savedAdmin && (makers.includes(savedAdmin) || checkers.includes(savedAdmin));
            for (const step of adminFirst ? [adminChanged && saveAdmin, gatesChanged && saveGates] : [gatesChanged && saveGates, adminChanged && saveAdmin]) {
                if (step) await step();
            }
            const steps = [makers.length ? 'a maker' : null, checkers.length ? `all ${checkers.length} checker(s)` : null, admin ? 'the administrator' : null].filter(Boolean);
            setMsg({ ok: true, text: steps.length ? t('Saved. Each payout needs {steps}, then your OTP.', { steps: steps.join(', ') }) : t('Saved. You ask for and release payouts yourself, like a personal wallet.') });
        } catch (e: any) {
            setMsg({ ok: false, text: e?.message || t('Could not reach the server.') });
        } finally {
            setBusy(false);
        }
    };

    const chip = (p: WalletPerson, on: boolean, onPress: () => void, disabled?: boolean) => (
        <Pressable
            key={p.id || 'owner'}
            onPress={onPress}
            disabled={disabled}
            className="rounded-full px-3 h-8 justify-center"
            style={{ borderWidth: 1, borderColor: on ? theme.primary : theme.border, backgroundColor: on ? `${theme.primary}14` : 'transparent', opacity: disabled ? 0.4 : 1 }}
        >
            <Text style={{ color: on ? theme.primary : theme.text, fontFamily: theme.font.bold, fontSize: 12 }}>{p.name}</Text>
        </Pressable>
    );
    const section = (label: string, hint: string, body: React.ReactNode) => (
        <View style={{ gap: 6 }}>
            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 13 }}>{label}</Text>
            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 11.5 }}>{hint}</Text>
            <View className="flex-row flex-wrap" style={{ gap: 6 }}>
                {body}
            </View>
        </View>
    );

    return (
        <View style={{ padding: 14, gap: 12, borderTopWidth: 1, borderTopColor: theme.border }}>
            <View className="flex-row items-center" style={{ gap: 10 }}>
                <Ionicons name="shield-checkmark-outline" size={18} color={theme.primary} />
                <View style={{ flex: 1 }}>
                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{t('Payout approvals')}</Text>
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12 }}>{t('You hold the wallet: every payout ends with the OTP to your phone')}</Text>
                </View>
            </View>
            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12, lineHeight: 17 }}>
                {t('Optional checks before you release a payout: one of the makers asks for (or agrees to) it, every checker agrees, and the business administrator agrees when it is someone other than you. Leave them empty and the wallet works like your personal wallet.')}
            </Text>
            {!hasSetup ? (
                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12.5 }}>{t('Open the business wallet first (Business wallet, below), then add the approvals here.')}</Text>
            ) : people.length === 0 ? (
                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12.5 }}>
                    {t('Add employees to the business first: the administrator, makers and checkers are chosen from them.')}
                </Text>
            ) : (
                <>
                    {section(
                        t("Business administrator"),
                        t("Runs the business with you. When it is not you, they must agree to every payout. Only you can change this."),
                        <>
                            {chip({ id: '', name: 'Me (owner)', phone: null }, admin === '', () => setAdmin(''))}
                            {people.map((p) => chip(p, admin === p.id, () => setAdmin(p.id), makers.includes(p.id) || checkers.includes(p.id)))}
                        </>,
                    )}
                    {section(
                        t("Makers ({length})", { length: makers.length }),
                        t("Any one of them asks for a payout, or agrees to one you or the administrator asked for."),
                        people.map((p) => chip(p, makers.includes(p.id), () => toggle(makers, setMakers, p.id), checkers.includes(p.id) || admin === p.id)),
                    )}
                    {section(
                        t("Checkers ({length})", { length: checkers.length }),
                        t("Every checker must agree to every payout."),
                        people.map((p) => chip(p, checkers.includes(p.id), () => toggle(checkers, setCheckers, p.id), makers.includes(p.id) || admin === p.id)),
                    )}
                    {msg ? <Text style={{ color: msg.ok ? GREEN : RED, fontFamily: theme.font.semibold, fontSize: 12.5 }}>{msg.text}</Text> : null}
                    <Pressable
                        onPress={() => void save()}
                        disabled={busy || !(gatesChanged || adminChanged)}
                        className="flex-row items-center justify-center rounded-xl h-11"
                        style={{ gap: 8, backgroundColor: theme.primary, opacity: busy || !(gatesChanged || adminChanged) ? 0.5 : 1 }}
                        accessibilityRole="button"
                    >
                        {busy ? <ActivityIndicator color="#fff" /> : <Ionicons name="people-outline" size={17} color="#fff" />}
                        <Text style={{ color: '#fff', fontFamily: theme.font.bold, fontSize: 14 }}>{t('Save payout approvals')}</Text>
                    </Pressable>
                </>
            )}
        </View>
    );
}
