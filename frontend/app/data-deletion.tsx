// app/data-deletion.tsx — public data deletion instructions (wazipos.co.ke/data-deletion),
// the "Data deletion instructions URL" Facebook and the app stores ask for.

import LegalPage, { type LegalBlock } from '@/components/legal/LegalPage';
import { t } from '@/utils/i18n';

const BLOCKS: LegalBlock[] = [
    { h: 'In the app' },
    {
        list: [
            'Open the WaziPOS app and go to Profile.',
            'Tap "Delete my account" at the bottom, under Sign out.',
            'Enter the code we text to your phone and type DELETE. Your account is deleted straight away.',
        ],
    },

    { h: 'By email' },
    {
        list: [
            'Or email {email} with the subject "Delete my account".',
            'Send it from the email address on your WaziPOS account, or include the phone number on your account.',
            'Say whether you signed in with Google or Facebook, if you did.',
        ],
    },
    { p: 'For email requests we may send a one-time code to your phone to confirm the request is yours. We reply within 7 days and finish deleting within 30 days.' },

    { h: 'What is deleted' },
    {
        list: [
            'Your profile: name, contact details, password, photos and identity details.',
            'Your sign-in links to Google or Facebook, and any data we received from them.',
            'Your sign-in on every device, push notifications, your roles in businesses and your favourites.',
            'Boda riders: your riding licence, insurance and photo.',
        ],
    },

    { h: 'What we must keep' },
    {
        p: 'Kenyan law requires us to keep some records for a set period even after an account is deleted: payments, payouts and wallet transactions, tax records, and pharmacy dispensing registers. These are kept only for that period and only for legal purposes, then deleted.',
    },
    { p: 'Before deleting, withdraw any money left in your wallet. If you own a business on WaziPOS, hand it over to another owner or ask us to close it, since staff and customers may depend on its records. The app checks both before it lets you delete.' },

    { h: 'Facebook and Google' },
    {
        p: 'You can also remove WaziPOS from your Facebook account (Settings & privacy > Settings > Apps and websites) or your Google account (myaccount.google.com > Security > Your connections to third-party apps). That stops future sign-ins but does not delete your WaziPOS account; use "Delete my account" in the app, or email us, for that.',
    },
];

export default function DataDeletionScreen() {
    return (
        <LegalPage
            current="/data-deletion"
            title={t('Deleting your data')}
            intro={t('You can ask us to delete your WaziPOS account and the personal data linked to it at any time. Here is how.')}
            blocks={BLOCKS}
        />
    );
}
