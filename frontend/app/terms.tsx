// app/terms.tsx — public terms of service (wazipos.co.ke/terms).
// Draft: have it reviewed before relying on it.

import LegalPage, { type LegalBlock } from '@/components/legal/LegalPage';
import { t } from '@/utils/i18n';

const BLOCKS: LegalBlock[] = [
    { h: 'Using WaziPOS' },
    {
        p: 'By creating an account or using the WaziPOS app or website you agree to these terms. You must be 18 or older, give true details, and keep your password, PIN and one-time codes private. You are responsible for what happens under your account.',
    },

    { h: 'Shoppers' },
    {
        list: [
            'Orders are placed with the business selling the goods or services. That business is responsible for what it sells, its prices, stock and quality.',
            'You pay once for an order. Delivery charges, where they apply, are shown before you pay.',
            'Prescription-only medicines are supplied only against a valid prescription, as the law requires.',
        ],
    },

    { h: 'Businesses' },
    {
        list: [
            'You must be allowed to run your business and sell what you list, and keep any licences it needs (for example pharmacy or agrovet licences).',
            'You are responsible for your listings, prices, stock, staff and the roles you give them, and for serving the orders you accept.',
            'New businesses may need WaziPOS approval. We may suspend a business that breaks these terms or the law.',
            'Some features are paid with WaziPOS Tokens. Prices and any free period are shown in the app. Tokens are not money and cannot be withdrawn.',
        ],
    },

    { h: 'Payments, wallets and payouts' },
    {
        list: [
            'Payments, wallets and payouts are processed through our licensed payment partner, JamboPay, and mobile money and bank providers. Their terms also apply.',
            'Money owed to a business, rider or courier is paid to the payout account they set, at the points described in the app (for example when goods are released or delivered). Commission and charges shown in the app are deducted first.',
            'Payouts need a one-time code (OTP) sent to the account holder’s phone. Some accounts and wallets need identity verification first.',
            'If a payment fails or is disputed, we may hold the related payout until it is resolved.',
        ],
    },

    { h: 'Credit, cover and other partner products' },
    { p: 'Credit, insurance and similar products are provided by the partner named in the app, on that partner\'s terms. WaziPOS only connects you to them.' },

    { h: 'What you must not do' },
    {
        list: [
            'Break the law, sell prohibited goods, or commit fraud.',
            'Use someone else\'s account, identity or payment details.',
            'Interfere with, copy or overload the service, or try to get around its security.',
        ],
    },

    { h: 'Availability and liability' },
    {
        p: 'We work to keep WaziPOS available and accurate but cannot promise it will always be error-free or uninterrupted. As far as the law allows, WaziPOS is not liable for indirect losses or for the acts of businesses, riders, couriers or partners using the platform. Nothing in these terms limits rights you have under Kenyan consumer law.',
    },

    { h: 'Ending your account' },
    { p: 'You can stop using WaziPOS and ask us to delete your account at any time (see the Data deletion page). We may suspend or close accounts that break these terms.' },

    { h: 'Changes and law' },
    {
        p: `We may update these terms; the date above shows the latest version. These terms are governed by the laws of Kenya. Questions: {email}.`,
    },
];

export default function TermsScreen() {
    return (
        <LegalPage
            current="/terms"
            title={t('Terms of service')}
            intro={t('These terms explain the rules for using WaziPOS as a shopper or a business.')}
            blocks={BLOCKS}
        />
    );
}
