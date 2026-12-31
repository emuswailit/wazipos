// components/wallet/BusinessWallet.tsx
//
// Business wallet (/businessWallet): the money of the business the person is signed in to, apart from
// their own wallet (/myWallet) and their profile. Everything about it is here:
//   Overview         balance, what is waiting, reports and activity (BusinessWalletOverview)
//   Payouts          ask for, agree to and release payouts (ProfileBusinessWalletCard)
//   Accounts         where the business is paid out to, and other businesses' accounts they manage
//   Approvals        the owner's makers, checkers and administrator (BusinessPayoutGatesCard)
//   WaziPOS          WaziPOS admins: the collection account, settling it to the bank
// Not open yet: the owner opens it here (national ID → SMS code). People with no role on it see
// nothing of it; the server refuses them too (backend payments/utils/entity_wallets.py).

import walletApi, { errorOf, isOk, type BusinessWallet as BusinessWalletData } from '@/api/walletApi';
import BusinessPayoutGatesCard from '@/components/business/BusinessPayoutGatesCard';
import { SheetButton } from '@/components/common/listScreen';
import { CollectionStep } from '@/components/onboarding/GetStartedWizard';
import BusinessPayoutAccountsCard, { canManageBusinessPayouts } from '@/components/payouts/BusinessPayoutAccountsCard';
import WaziposSettlementCard, { canManageWaziposSettlement } from '@/components/payouts/WaziposSettlementCard';
import { Banner, Card, Empty, Loading, Screen, Section, Tabs, type IconName } from '@/components/ui/mobileKit';
import { useAuth } from '@/context/AuthContext';
import { displayName } from '@/utils/displayName';
import { t } from '@/utils/i18n';
import { businessTypeOf } from '@/utils/navigationData';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import React, { useCallback, useState } from 'react';

import BusinessWalletOverview from './BusinessWalletOverview';
import MyJambopayAccountsCard from './MyJambopayAccountsCard';
import ProfileBusinessWalletCard from './ProfileBusinessWalletCard';

type Tab = 'overview' | 'payouts' | 'accounts' | 'approvals' | 'wazipos';

/** Payouts this person has to act on: agree to, or (the owner) release with the OTP. */
const waitingForMe = (d: BusinessWalletData) =>
    d.payouts.filter(
        (p) =>
            (['PENDING_MAKER', 'PENDING_CHECKER', 'PENDING_BIZ_ADMIN'].includes(p.status) && !!d.me && (p.waiting_for ?? []).some((x) => x.id === d.me)) ||
            (['PENDING_ADMIN', 'OTP_SENT'].includes(p.status) && d.my_roles.includes('ADMINISTRATOR')),
    ).length;

export default function BusinessWallet() {
    const { theme, user } = useAuth() as any;
    const router = useRouter();
    const params = useLocalSearchParams<{ tab?: string }>();
    const hasBusiness = !!businessTypeOf(user);
    const managesAccounts = canManageBusinessPayouts(user);
    const platform = canManageWaziposSettlement(user);

    const [data, setData] = useState<BusinessWalletData | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [loading, setLoading] = useState(false);
    // Remounts the open tab on pull to refresh, so its own data is read again.
    const [round, setRound] = useState(0);

    const load = useCallback(async () => {
        if (!hasBusiness) return;
        setLoading(true);
        try {
            const res: any = await walletApi.businessWallet();
            if (isOk(res)) {
                setData(res.data.collection_wallet);
                setError(null);
            } else setError(errorOf(res, t('Could not load the business wallet.')));
        } catch (e: any) {
            setError(e?.message || t('Could not reach the server.'));
        } finally {
            setLoading(false);
        }
    }, [hasBusiness]);
    useFocusEffect(
        useCallback(() => {
            void load();
        }, [load]),
    );

    const title = data?.entity?.title || displayName(user?.entity_title) || '';
    const hasRole = !!data && (data.can_manage || data.my_roles.length > 0);
    const open = !!data?.wallet && hasRole;
    const isSacco = !!data?.sacco_guide;

    const tabs: { value: Tab; label: string; icon: IconName; badge?: number }[] = [
        // Not open yet: the first tab opens it.
        ...(hasBusiness && (hasRole || !managesAccounts) ? [{ value: 'overview' as Tab, label: open ? 'Overview' : 'Wallet', icon: 'wallet-outline' as IconName }] : []),
        ...(open ? [{ value: 'payouts' as Tab, label: 'Payouts', icon: 'arrow-up-circle-outline' as IconName, badge: data && !isSacco ? waitingForMe(data) || undefined : undefined }] : []),
        ...(managesAccounts ? [{ value: 'accounts' as Tab, label: 'Accounts', icon: 'card-outline' as IconName }] : []),
        // A sacco's approvers are its officials (backend saccos/payouts.py), not a list the owner picks.
        ...(open && data?.can_set_gates && !isSacco ? [{ value: 'approvals' as Tab, label: 'Approvals', icon: 'shield-checkmark-outline' as IconName }] : []),
        ...(platform ? [{ value: 'wazipos' as Tab, label: 'WaziPOS settlement', icon: 'business-outline' as IconName }] : []),
    ];
    const asked = String(params.tab || '') as Tab;
    const tab: Tab | undefined = tabs.some((x) => x.value === asked) ? asked : tabs[0]?.value;
    const go = (value: Tab) => router.setParams({ tab: value } as any);

    const refresh = () => {
        setRound((n) => n + 1);
        void load();
    };
    const inCard = (body: React.ReactNode) => <Card padded={false}>{body}</Card>;

    /** The first tab: the reports once it is open, else opening it, else why there is nothing to see. */
    const overview = () => {
        if (!data) return error ? null : <Loading />;
        if (!data.rule) return <Empty icon="wallet-outline" title="No business wallet" text="This kind of business has no wallet of its own." />;
        if (!hasRole)
            return (
                <Empty
                    icon="lock-closed-outline"
                    title="Only for the people who run this wallet"
                    text="The business wallet shows to the owner, the business administrator, makers and checkers. Ask the owner if you should be one of them."
                />
            );
        if (open) return <BusinessWalletOverview embedded onPayouts={() => go('payouts')} />;
        if (data.collect_all) return <Banner text="WaziPOS collects your payments and pays them to your payout account. Add or change it under Accounts." />;
        // Saccos open it on the treasurer's details, with their own guidance.
        if (isSacco || !data.can_manage) return <ProfileBusinessWalletCard theme={theme} embedded onChanged={load} render={(body) => inCard(body) as any} />;
        return (
            <Card>
                {data.setup?.note ? <Banner tone="warning" text={data.setup.note} /> : null}
                <CollectionStep status={data} business={data.entity?.title} defaultPhone={user?.phone || ''} onDone={(opened) => (opened || !router.canGoBack() ? void load() : router.back())} direct />
            </Card>
        );
    };

    return (
        <Screen title="Business wallet" subtitle={title || undefined} maxWidth={1040} refreshing={loading && !!data} onRefresh={refresh}>
            {error ? <Banner tone="danger" text={error} action={{ label: 'Try again', onPress: refresh }} /> : null}
            {tabs.length > 1 ? <Tabs value={tab as Tab} onChange={go} options={tabs} /> : null}
            {!tab ? (
                <Empty
                    icon="storefront-outline"
                    title="You are not signed in to a business"
                    text="Switch to one of your businesses to see its wallet. Your own money is in My Wallet."
                    action={<SheetButton label={t('My businesses')} icon="business-outline" onPress={() => router.push('/accounts' as any)} />}
                />
            ) : null}
            <React.Fragment key={`${tab}-${round}`}>
                {tab === 'overview' ? overview() : null}
                {tab === 'payouts' ? <ProfileBusinessWalletCard theme={theme} embedded onChanged={load} render={(body) => inCard(body) as any} /> : null}
                {tab === 'accounts' ? (
                    <>
                        <BusinessPayoutAccountsCard
                            theme={theme}
                            render={(body) => (
                                <Section title="Payout accounts" hint="Where the business is paid out">
                                    {inCard(body)}
                                </Section>
                            )}
                        />
                        <MyJambopayAccountsCard
                            scope="business"
                            render={(body) => (
                                <Section title="Other businesses" hint="Accounts of the other businesses you own or administer">
                                    {body}
                                </Section>
                            )}
                        />
                    </>
                ) : null}
                {tab === 'approvals' ? inCard(<BusinessPayoutGatesCard />) : null}
                {tab === 'wazipos' ? (
                    <>
                        <WaziposSettlementCard
                            theme={theme}
                            render={(body) => (
                                <Section title="WaziPOS settlement" hint="Collection account → bank">
                                    {inCard(body)}
                                </Section>
                            )}
                        />
                        <MyJambopayAccountsCard scope="platform" render={(body) => <Section title="WaziPOS accounts">{body}</Section>} />
                    </>
                ) : null}
            </React.Fragment>
        </Screen>
    );
}
