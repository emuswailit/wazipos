// app/privacy.tsx — public privacy policy (wazipos.co.ke/privacy).
// Draft: have it reviewed against the Kenya Data Protection Act, 2019 before relying on it.

import LegalPage, { type LegalBlock } from '@/components/legal/LegalPage';
import { t } from '@/utils/i18n';

const BLOCKS: LegalBlock[] = [
    { h: 'Who we are' },
    {
        p: `WaziPOS runs the WaziPOS app and website: shopping, point of sale, inventory, orders, deliveries, wallets and payments for shoppers and businesses in Kenya. For the personal data described here, WaziPOS is the data controller. Contact us at {email}.`,
    },

    { h: 'What we collect' },
    {
        list: [
            'Account details: your name, phone number, email address, gender, date of birth and password (stored only in hashed form).',
            'Sign-in with Google or Facebook: your name, email address and profile picture from that account. We never see your Google or Facebook password.',
            'Identity checks: your ID or passport number and photos of the document, when you open a business, a wallet or a role that needs them. We compare the number on the photo with the one you typed. Staff onboarding may also take ID and face photos.',
            'Businesses: the business name, type, location pin, staff, products, stock, prices, sales, orders, customers and payout accounts you add.',
            'Orders and payments: what you buy or sell, amounts, payment method, mobile money number, wallet and payout details, and payment references.',
            'Health information: prescriptions you upload or that a pharmacy digitises for you, and the dispensing records pharmacies must keep. We treat this as sensitive data and use it only to fill your orders and meet legal record-keeping duties.',
            'Location: your device location, only when you allow it, to show nearby shops, set a business pin, plan deliveries or confirm event check-ins.',
            'Boda rides, passengers: your pickup and destination, your trips, payments and ratings, and your location only while the ride screen is open during a ride.',
            'Boda rides, riders: your riding licence, insurance and photo, and your location while you are online, also when the app is in the background. The route of each ride is kept for up to 90 days and then deleted.',
            'Device and usage: the app version, device type, push-notification token, and logs of the screens and requests you make, kept to run, secure and fix the service.',
            'Camera and photos: used only when you scan a barcode, take product, prescription or ID photos, or upload images.',
        ],
    },

    { h: 'How we use it' },
    {
        list: [
            'To create and secure your account, confirm your phone and email, and sign you in.',
            'To run shopping, orders, deliveries, bookings, payments, wallets, payouts and receipts.',
            'To verify identity where the law or our payment partners require it, and to prevent fraud.',
            'To send you order, payment and payout notices by email, SMS and push notification.',
            'To give businesses reports and stock forecasts. Forecasts may use an AI service provider that processes business sales data on our behalf.',
            'To meet legal duties such as tax, payment and pharmacy record keeping, and to answer lawful requests from authorities.',
        ],
    },
    { p: 'We do not sell your personal data, and we do not use it for third-party advertising.' },

    { h: 'Who we share it with' },
    {
        list: [
            'Businesses you deal with: when you order, book or pay, that business sees the details it needs to serve you (for example your name, phone, order and delivery address).',
            'Delivery riders and couriers: the pickup and drop-off details for your delivery.',
            'Boda rides: your rider sees your first name, phone number and pickup during the ride. Passengers see their rider\'s name, photo, number plate, rating, phone number and position during the ride. Anyone you send a shared trip link to can follow that trip until shortly after it ends.',
            'Google Maps: the places you search for and the pickup and destination of a boda ride, to find places and work out the distance. We do not send your name or phone number.',
            'Payment partners: JamboPay and mobile money and bank providers, to process payments, wallets and payouts.',
            'Identity verification: an AI service (Anthropic), which reads the number on the photo of your ID or passport.',
            'Lenders and insurers: only if you choose a credit or cover product, the details needed to offer and run it.',
            'Service providers who host, message, store or analyse data for us, under contract and only on our instructions.',
            'Authorities, when the law requires it.',
        ],
    },

    { h: 'How long we keep it' },
    {
        p: 'We keep your account data while your account is open. Payment, tax and pharmacy dispensing records are kept for as long as Kenyan law requires, even after an account is closed. Other data is deleted or anonymised when it is no longer needed.',
    },

    { h: 'Your rights' },
    {
        p: 'Under the Data Protection Act, 2019 you may ask to see the personal data we hold about you, correct it, object to some uses, ask us to delete it, or ask for a copy in a usable format. You can also complain to the Office of the Data Protection Commissioner (www.odpc.go.ke).',
    },
    { p: `To use any of these rights, email {email} from the email address or phone number on your account. To delete your account, see the Data deletion page.` },

    { h: 'Security' },
    {
        p: 'Data is sent over encrypted connections. Passwords are hashed, payouts need a one-time code or PIN, and staff access depends on the role a business gives them. No system is perfectly secure, so keep your password, PIN and one-time codes to yourself.',
    },

    { h: 'Children' },
    { p: 'WaziPOS is not meant for children under 18. A parent or guardian may manage orders, such as school shopping or prescriptions, for a child.' },

    { h: 'Changes' },
    { p: 'We may update this policy. We will change the date above and, for important changes, tell you in the app or by email.' },
];

export default function PrivacyScreen() {
    return (
        <LegalPage
            current="/privacy"
            title={t('Privacy policy')}
            intro={t('This policy explains what personal data WaziPOS collects, why, who it is shared with and the choices you have.')}
            blocks={BLOCKS}
        />
    );
}
