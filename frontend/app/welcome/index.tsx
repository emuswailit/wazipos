// app/welcome/index.tsx
//
// The WaziPOS landing page. Opens as a short story — buy it, sell it, get paid — with two
// doors ("I want to shop" / "I want to sell"), the two paths in four steps each, every kind of
// business that can list and what it can do (LISTABLE), and the free personal wallet (top up,
// spend, pay out), Kenya's first pay-per-answer AI console for everyone (ribbon atop the hero +
// its own bold section right after it), pricing stated boldly (tokens per sale, welcome tokens, free offline sales, no extra
// cost, ceilings) and WaziPOS AI for owners. Then what matters most to a new owner: any
// business online in a day (easy onboarding, offline shop -> e-commerce), running
// it remotely alongside a full-time job, retailers shopping for better suppliers
// and deals, and inventory intelligence (expiries, profitable lines, non-moving
// stock). An "Everything on WaziPOS" directory lists every offering at a glance.
// Then: industries, the manufacturer -> client chain, each stakeholder, client
// benefits (shopping, own wallet, prescriptions), secure payments, delivery with
// courier integration, agents, credit, insurance, jobs and other services
// (WiFi, rent, fares, wallets, sacco payments; charities while CHARITY_MODULE_ENABLED).
//
// Returning users who are signed out go straight to login; signed-in users get a
// "Go to dashboard" shortcut. Colours come from the theme (context/AuthContext.tsx
// PALETTE: cobalt -> sky gradient, deep navy). Photos are free Unsplash images
// (hotlinked, as Unsplash asks).

import { LanguagePicker } from '@/components/common/LocalePicker';
import { t, t as tx, tr } from '@/utils/i18n';
import { BRAND_GRADIENT, PALETTE, useAuth } from '@/context/AuthContext';
import { readHasAccount } from '@/utils/hasAccountFlag';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import React, { useEffect, useRef, useState } from 'react';
import { Image, Platform, ScrollView, Text, useWindowDimensions, View } from 'react-native';
import { Pressable } from '@/components/common/StablePressable';
import { CHARITY_MODULE_ENABLED } from '@/utils/navigationData';

type IconName = keyof typeof Ionicons.glyphMap;

const isWeb = Platform.OS === 'web';
const NAVY = PALETTE.navy;
const [G1, G2] = BRAND_GRADIENT;

const photo = (id: string, w = 1200) => ({ uri: `https://images.unsplash.com/${id}?w=${w}&q=75&auto=format&fit=crop` });
const PHOTOS = {
    hero: 'photo-1687422808311-a776f467a468', // shopkeeper at her counter
    duka: 'photo-1687422808384-c896d0efd4ab', // duka owner serving a customer
    vendorPhone: 'photo-1687422809654-579d81c29d32', // fruit vendor on her phone
    happyBuyer: 'photo-1687422808565-929533931584', // thumbs up at the market
    foodVendor: 'photo-1687422808248-f807f4ea2a2e', // food vendor with his phone
    butcher: 'photo-1687422808191-93810cd07ab0', // shop owner at his door
    boda: 'photo-1641295437743-2ea0b8453392', // boda boda rider, Nairobi
    cargoRider: 'photo-1598890335561-884eccb92531', // rider with goods
    handover: 'photo-1566576721346-d4a3b4eaeb55', // parcel handed over
    warehouse: 'photo-1586528116311-ad8dd3c8310d', // warehouse
    supermarket: 'photo-1578916171728-46686eac8d58', // supermarket aisle
    pharmacy: 'photo-1576091358783-a212ec293ff3', // pharmacist with a customer
    market: 'photo-1773858440916-ba53d27d22e0', // shopper at the market
    payPhone: 'photo-1595079676339-1534801ad6cf', // paying by phone
};

const gradient = (a: string, b: string, angle = 135): any => (isWeb ? { backgroundImage: `linear-gradient(${angle}deg, ${a}, ${b})` } : { backgroundColor: a });
const gradientText = (fallback: string): any =>
    isWeb ? { backgroundImage: `linear-gradient(90deg, ${G1}, ${G2})`, WebkitBackgroundClip: 'text', backgroundClip: 'text', color: 'transparent' } : { color: fallback };
const glass = (dark: boolean): any =>
    isWeb
        ? { backgroundColor: dark ? 'rgba(8,18,43,0.72)' : 'rgba(255,255,255,0.75)', backdropFilter: 'blur(14px)', WebkitBackdropFilter: 'blur(14px)' }
        : { backgroundColor: dark ? '#0f1d40' : '#ffffff' };
const shadow = (strength = 0.1, color = '11,23,51'): any =>
    isWeb
        ? { boxShadow: `0 18px 50px rgba(${color},${strength})` }
        : { shadowColor: '#0b1733', shadowOpacity: strength, shadowRadius: 18, shadowOffset: { width: 0, height: 10 }, elevation: 5 };

/** JamboPay logo on a white chip (readable on light and dark backgrounds). */
function JamboPayBadge({ size = 'md' }: { size?: 'md' | 'lg' }) {
    const w = size === 'lg' ? 124 : 96;
    return (
        <View style={{ backgroundColor: '#ffffff', borderRadius: 8, paddingHorizontal: 8, paddingVertical: 4, borderWidth: 1, borderColor: '#e2e8f0' }}>
            <Image source={require('@/assets/images/jambopay_logo.png')} style={{ width: w, height: Math.round(w * 0.27) }} resizeMode="contain" accessibilityLabel="JamboPay" />
        </View>
    );
}

/* ------------------------------------------------------------------ content */

/** The two stories a visitor can live on WaziPOS: shopping or selling. */
// Pricing, stated boldly. Figures mirror backend billing/pricing.py (1 token = KES 1; a shop sale
// is 0.4% of its value, 1 token min, 40 max; 20% / 40% volume discounts past 500 / 2,000 orders;
// a shop's monthly ceiling is 3,000 tokens; packs from KES 20, Tajiri KES 10,000 + 1,500 bonus).
const PRICE_EXAMPLES: { sale: string; tokens: string }[] = [
    { sale: 'KES 80 sale', tokens: '1 token' },
    { sale: 'KES 500 sale', tokens: '2 tokens' },
    { sale: 'KES 5,000 sale', tokens: '20 tokens' },
    { sale: 'KES 10,000+ sale', tokens: '40 tokens, max' },
];
const PRICE_POINTS: { icon: IconName; t: string; s: string; color: string }[] = [
    { icon: 'gift', t: 'Free welcome tokens', s: 'When we approve your business you get free tokens for up to a month of orders. Every sale shows its real price, so your first bill is never a surprise.', color: '#22c55e' },
    { icon: 'cloud-offline', t: 'Offline sales are free', s: 'Network down? Keep selling for cash on the business admin’s device for up to a day. Offline sales use no tokens; they sync the moment you’re back.', color: '#22b8f0' },
    { icon: 'trending-down', t: 'The busier you are, the less you pay', s: '20% off every order past 500 a month, 40% off past 2,000.', color: '#a78bfa' },
    { icon: 'shield-checkmark', t: 'A ceiling you can’t pass', s: 'A shop never pays more than KES 3,000 in a month. Past the ceiling, every sale is free until the month ends.', color: '#f59e0b' },
    { icon: 'phone-portrait', t: 'Top up from KES 20', s: 'Buy tokens by M-Pesa or Airtel Money. Bigger packs carry bonus tokens: KES 10,000 buys 11,500.', color: '#2a6ff3' },
    { icon: 'happy', t: 'Shoppers pay nothing', s: 'Browsing, ordering and opening a wallet are free. Only the business that sells uses tokens.', color: '#ec4899' },
];

// WaziPOS AI for owners (backend assistant/, analytics forecast v2 + AI analyst, daily check,
// AI prescription digitization). Read-only on the business's own data; owners approve every change.
const AI_TOOLS: { icon: IconName; t: string; s: string; color: string }[] = [
    { icon: 'chatbubbles', t: 'Ask your business anything', s: '“Which lines made me the most profit this month?” Answers come from your own sales, stock and payments, in plain English or Swahili.', color: '#a78bfa' },
    { icon: 'trending-up', t: 'Know what to restock, before you run out', s: 'Demand forecasts for every product that learn your paydays and public holidays, with suggested orders you approve.', color: '#22b8f0' },
    { icon: 'cash', t: 'See where the profit is, and where it’s leaking', s: 'Margins, profit at risk from stock-outs, slow movers and stock close to expiry, on one screen.', color: '#22c55e' },
    { icon: 'alarm', t: 'A morning check while you sleep', s: 'Opt in and get a 6:30 a.m. list of what’s due, overdue or not yet recorded. Urgent items come by SMS.', color: '#f59e0b' },
    { icon: 'document-text', t: 'Prescriptions read for you', s: 'Pharmacies snap a prescription; AI drafts it and the pharmacist checks it before any quote goes out.', color: '#ec4899' },
    { icon: 'lock-closed', t: 'Your data, your decision', s: 'The AI sees only your own business and can’t change anything. Every suggestion waits for your OK.', color: '#2a6ff3' },
];

const STORY_PATHS: { key: 'shop' | 'sell'; icon: IconName; title: string; hook: string; colors: [string, string]; steps: { icon: IconName; t: string; s: string }[]; cta: string }[] = [
    {
        key: 'shop', icon: 'bag-handle', title: 'I want to shop', colors: ['#2a6ff3', '#22b8f0'],
        hook: 'Everything near you, in your pocket.',
        steps: [
            { icon: 'person-add-outline', t: 'Sign up free', s: 'Your phone number is all it takes.' },
            { icon: 'location-outline', t: 'See what’s near you', s: 'Shops, pharmacies, food, hotels and salons — with live prices.' },
            { icon: 'phone-portrait-outline', t: 'Pay your way', s: 'M-Pesa, Airtel Money or your WaziPOS wallet. Your money is held safely until you get your order.' },
            { icon: 'bicycle-outline', t: 'Pick up or get it delivered', s: 'Track the rider live and confirm with a code.' },
        ],
        cta: 'Start shopping',
    },
    {
        key: 'sell', icon: 'storefront', title: 'I want to sell', colors: ['#7c3aed', '#2a6ff3'],
        hook: 'Your business online today — and paid on time.',
        steps: [
            { icon: 'business-outline', t: 'List your business', s: 'Pick your type, add your location — online the same day.' },
            { icon: 'pricetags-outline', t: 'Add what you sell', s: 'Products, menus, rooms or services, with your own prices.' },
            { icon: 'receipt-outline', t: 'Sell at the counter and online', s: 'One stock list: what you sell in the shop is what buyers nearby can order.' },
            { icon: 'wallet-outline', t: 'Get paid securely', s: 'Mobile money lands in your collection wallet, ready to pay out.' },
        ],
        cta: 'List my business',
    },
];

/** Every kind of business that can list on WaziPOS, and what it can do there. */
const LISTABLE: { icon: IconName; title: string; examples: string; can: string; color: string }[] = [
    { icon: 'storefront', title: 'Shops & supermarkets', examples: 'Dukas, minimarts, groceries, boutiques', can: 'Sell at the counter and online, track stock and expiry, restock from wholesalers.', color: '#2a6ff3' },
    { icon: 'medkit', title: 'Pharmacies', examples: 'Retail pharmacies & chemists', can: 'Turn prescriptions into quotes, dispense and sell, reorder from pharma wholesalers.', color: '#0ea5e9' },
    { icon: 'leaf', title: 'Agrovets', examples: 'Farm inputs & vet supplies', can: 'Sell seeds, feeds and vet products, keep a dispensing register, restock from suppliers.', color: '#16a34a' },
    { icon: 'cube', title: 'Wholesalers', examples: 'General, pharma & agrovet', can: 'Take orders from retailers, run campaigns and discounts, get paid when goods leave.', color: '#f59e0b' },
    { icon: 'business', title: 'Distributors', examples: 'Regional distributors', can: 'Buy from manufacturers and supply wholesalers, all from one screen.', color: '#ea580c' },
    { icon: 'construct', title: 'Manufacturers', examples: 'FMCG, pharma, agro', can: 'Own your product master and batches, sell to distributors and see how far products reach.', color: '#64748b' },
    { icon: 'restaurant', title: 'Restaurants & bars', examples: 'Cafés, eateries, pubs', can: 'Menus, table and takeaway orders, kitchen and bar stock, food delivery.', color: '#ef4444' },
    { icon: 'bed', title: 'Hotels', examples: 'Hotels, lodges, guest houses', can: 'Rooms and bookings plus food and drinks, all on one bill paid once.', color: '#8b5cf6' },
    { icon: 'cut', title: 'Salons & barbershops', examples: 'Hair, beauty, grooming', can: 'Timed services and booking slots, products used, one invoice per visit.', color: '#ec4899' },
    { icon: 'flower', title: 'Farms', examples: 'Dairy, poultry, crops', can: 'Track projects, costs and profit; sell produce through your own shop.', color: '#65a30d' },
    { icon: 'bus', title: 'Transport & boda saccos', examples: 'Saccos, bus companies, boda groups', can: 'Sell tickets and fares by mobile money straight into each vehicle’s wallet; riders deliver orders.', color: '#0891b2' },
    { icon: 'bicycle', title: 'Couriers & delivery', examples: 'Riders, courier companies', can: 'Get delivery jobs offered nearby, quote once and be paid on delivery or receipt.', color: '#2563eb' },
    { icon: 'calendar', title: 'Event organisers', examples: 'Trainings, conferences', can: 'Register participants, check them in and out with QR codes, pay stipends.', color: '#d946ef' },
    ...(CHARITY_MODULE_ENABLED ? [{ icon: 'heart' as const, title: 'Charities', examples: 'Foundations, community causes', can: 'Run fundraising campaigns and receive donations straight to your own wallet.', color: '#e11d48' }] : []),
    { icon: 'people', title: 'Saccos & groups', examples: 'Savings & welfare groups', can: 'Collect member contributions from their wallets on a schedule you set.', color: '#0d9488' },
    { icon: 'wifi', title: 'WiFi hotspots', examples: 'Internet providers', can: 'Sell internet time by mobile money; customers connect after paying.', color: '#4f46e5' },
];

/** What the free personal wallet does for anyone signed in. */
const WALLET_BENEFITS: { icon: IconName; t: string; s: string; color: string }[] = [
    { icon: 'add-circle', t: 'Top up in seconds', s: 'Load it from M-Pesa or Airtel Money with one prompt on your phone.', color: '#10b981' },
    { icon: 'cart', t: 'Spend it anywhere on WaziPOS', s: 'Pay shops, restaurants, hotels, fares, WiFi and group contributions straight from your balance.', color: '#2a6ff3' },
    { icon: 'arrow-up-circle', t: 'Pay out whenever you like', s: 'Send to M-Pesa, Airtel Money, a bank, a till or a paybill.', color: '#8b5cf6' },
    { icon: 'lock-closed', t: 'Safe by design', s: 'Every payout is confirmed with a code sent to your phone. Held at JamboPay.', color: '#f59e0b' },
    { icon: 'stats-chart', t: 'See where it goes', s: 'Money in and out, month against month, and payments still pending.', color: '#0ea5e9' },
    { icon: 'cash', t: 'Get paid into it', s: 'Use it to receive your earnings — deliveries, commissions, stipends and more.', color: '#16a34a' },
];

const CHAIN: { icon: IconName; title: string; text: string }[] = [
    { icon: 'construct', title: 'Manufacturers', text: 'Own the product master, batches & expiry' },
    { icon: 'business', title: 'Distributors', text: 'Order from makers, sell to wholesalers' },
    { icon: 'cube', title: 'Wholesalers', text: 'Supply retailers, placements & discounts' },
    { icon: 'storefront', title: 'Retailers', text: 'Counter, online shop & pharmacy' },
    { icon: 'happy', title: 'Clients', text: 'Shop, dine, pay & track live' },
];

interface Stakeholder {
    key: string;
    label: string;
    icon: IconName;
    image: string;
    headline: string;
    points: string[];
    cta: string;
}

const STAKEHOLDERS: Stakeholder[] = [
    {
        key: 'manufacturers', label: 'Manufacturers', icon: 'construct', image: PHOTOS.warehouse,
        headline: 'Your products are the source of the whole chain.',
        points: [
            'One product master — name, barcode, pack size and weights — stocked by everyone downstream',
            'Production batches with expiry, price and quantity discounts',
            'Distributors order and pay remotely; you prepare, pack and dispatch',
            'See how far each product reaches: distributors, wholesalers, retailers',
        ],
        cta: 'Sell to distributors',
    },
    {
        key: 'distributors', label: 'Distributors', icon: 'business', image: PHOTOS.supermarket,
        headline: 'Buy from manufacturers, sell to wholesalers — one screen.',
        points: [
            'Order from manufacturers near you or anywhere, pay by mobile money',
            'Goods received straight into stock, costed per pack',
            'Wholesalers order remotely with live price and quantity deals',
            'Fulfilment board and deliveries priced for every order',
        ],
        cta: 'Start distributing',
    },
    {
        key: 'wholesalers', label: 'Wholesalers', icon: 'cube', image: PHOTOS.warehouse,
        headline: 'Reach every retailer in your region — and get paid on time.',
        points: [
            'Retailers find you, order and pay from their phones',
            'Campaigns, placements and discounts that sell stock faster',
            'Prepare → pack → hand over or dispatch with a code',
            'Goods value paid to your collection wallet the moment goods leave your premises',
            'Mark yourself closed for the day or switch deliveries off — buyers see it instantly',
        ],
        cta: 'Grow your wholesale',
    },
    {
        key: 'retailers', label: 'Shops, pharmacies & agrovets', icon: 'storefront', image: PHOTOS.duka,
        headline: 'Your duka, now an online shop — without changing how you work.',
        points: [
            'A point of sale that keeps selling offline and syncs later',
            'Your stock listed online for buyers nearby, with delivery or pickup',
            'Prescriptions, quotes and medicine batches for pharmacies; dispensing register for agrovets',
            'Boutiques sell by size and colour, from one product',
            'Restock from wholesalers in a few taps; shop guard while you’re away',
            'Open or closed today, deliveries on or off — one switch, shown to every buyer',
        ],
        cta: 'Open your shop online',
    },
    {
        key: 'restaurants', label: 'Restaurants & hotels', icon: 'restaurant', image: PHOTOS.foodVendor,
        headline: 'Menus, tables, rooms and a live kitchen board.',
        points: [
            'Online menu, table bookings and custom dishes priced by the kitchen',
            'Hotels add rooms and stays to the same tools',
            'Ready orders offered to checked-in riders automatically',
            'Bar, supplies and ingredient stock kept honest',
        ],
        cta: 'List your restaurant',
    },
    {
        key: 'clients', label: 'Shoppers & diners', icon: 'happy', image: PHOTOS.vendorPhone,
        headline: 'Everything near you, with live discounts — delivered.',
        points: [
            'Open the app and see the open shops, pharmacies and restaurants around you first',
            'Pay by M-Pesa or Airtel Money, never cash to a stranger',
            'Pay once — held safely until your goods are handed over; track your rider live',
            'Upload a prescription and compare pharmacy quotes',
        ],
        cta: 'Start shopping',
    },
    {
        key: 'riders', label: 'Riders & couriers', icon: 'bicycle', image: PHOTOS.boda,
        headline: 'Deliveries near you, paid the moment you deliver.',
        points: [
            'Check in each morning and jobs from nearby sellers are offered to you — accept in a tap',
            'Walk, ride or drive — jobs matched to your load and distance',
            'The quoted fee, exactly, lands in your own wallet on delivery',
            'Courier companies and boda saccos: rated on active, checked-in riders; couriers paid to their collection wallet on receipt',
        ],
        cta: 'Ride with WaziPOS',
    },
    {
        key: 'jobs', label: 'Job seekers & employers', icon: 'briefcase', image: PHOTOS.pharmacy,
        headline: 'Hire your next pharmacist, cashier or chef — or get hired.',
        points: [
            'A jobs board inside WaziPOS, open to every member',
            'Permanent posts and locum cover, with pay and dates up front',
            'Employers run the whole pipeline: shortlist → interview → offer → hire',
            'Share any opening with a link; full details for WaziPOS members',
        ],
        cta: 'Find your next job',
    },
    {
        key: 'lenders', label: 'Banks & lenders', icon: 'business', image: PHOTOS.payPhone,
        headline: 'Lend to thousands of traders — and see exactly what they sell.',
        points: [
            'Fund real orders, paid straight to the supplier — not cash loans',
            'Set your own rates for 7, 14 and 28 days, fees, limits and minimum WaziScore',
            'Repayments land in your own wallet by M-Pesa; due-date prompts sent for you',
            'A live loan book: disbursed, outstanding, due this week, overdue, PAR30',
        ],
        cta: 'Lend on WaziPOS',
    },
    {
        key: 'salons', label: 'Salons, barbers & car washes', icon: 'cut', image: PHOTOS.happyBuyer,
        headline: 'A full diary, no double bookings, paid before they leave.',
        points: [
            'Clients book a time slot online; you confirm or reschedule in a tap',
            'Timed services per stylist, with the products used counted from stock',
            'One invoice per visit, paid by M-Pesa or Airtel Money',
            'Takings paid out to your account — see every chair from your phone',
        ],
        cta: 'Fill your diary',
    },
    {
        key: 'events', label: 'Events organisers', icon: 'calendar', image: PHOTOS.market,
        headline: 'Check-in, check-out and stipends — without the clipboard.',
        points: [
            'Load participants from Excel or CSV in seconds',
            'Check-in by ID or phone at the venue; a QR coupon for each person',
            'QR check-out, both locked to the venue location so nobody signs in from home',
            'Pay stipends straight to participants\' phones, each one confirmed with a code',
        ],
        cta: 'Run your next event',
    },
    {
        key: 'transport', label: 'Matatus, saccos & boda bodas', icon: 'bus', image: PHOTOS.boda,
        headline: 'Cashless fares and contributions, counted to the shilling.',
        points: [
            'Passengers pay fares by phone, straight into each vehicle\'s own wallet',
            'Owners and saccos see every vehicle\'s takings live',
            'Boda saccos: riders become delivery riders and earn into their own wallets',
            'Members pay contributions on a schedule; the sacco sees who has paid',
        ],
        cta: 'Go cashless',
    },
    {
        key: 'community', label: CHARITY_MODULE_ENABLED ? 'Charities & groups' : 'Saccos & groups', icon: 'heart', image: PHOTOS.vendorPhone,
        headline: 'Raise and collect money in the open.',
        points: [
            ...(CHARITY_MODULE_ENABLED ? ['Verified charities run campaigns and receive donations by wallet or M-Pesa prompt'] : []),
            'Saccos and groups collect member payments from their wallets',
            'Every shilling lands in your own JamboPay wallet, visible to your admins',
            'Payouts need your approval and a one-time code',
        ],
        cta: 'Start collecting',
    },
    {
        key: 'agents', label: 'Agents & stocktakers', icon: 'people', image: PHOTOS.butcher,
        headline: 'Build a business onboarding businesses.',
        points: [
            'Register shops, wholesalers, restaurants and hotels in your area',
            'Earn commission on every token top-up your businesses make',
            'Book paid stock takes; your stocktakers paid per day worked',
            'Your own team, your own clients — all in your agent dashboard',
        ],
        cta: 'Become an agent',
    },
];

const PILLARS: { icon: IconName; title: string; text: string; color: string }[] = [
    { icon: 'git-network', title: 'Manufacturer to client', text: 'Products, prices and discounts flow down the chain; orders and payments flow back up — one platform, no re-typing.', color: G1 },
    { icon: 'globe', title: 'Offline to online', text: 'Every shop’s stock becomes an online catalogue for buyers nearby — pickup or delivery, paid by mobile money.', color: '#8b5cf6' },
    { icon: 'shield-checkmark', title: 'Secure payments', text: 'Powered by JamboPay. Buyers pay once into escrow; sellers get the goods value when goods leave, riders and couriers their exact quote when they deliver.', color: PALETTE.success },
    { icon: 'navigate', title: 'Deliveries countrywide', text: 'Walk, boda, van or courier: own staff, checked-in WaziPOS riders and partner couriers, priced by distance, weight and value — every step confirmed by email and SMS.', color: G2 },
    { icon: 'layers', title: 'Inventory that adds up', text: 'Batches and expiry, offline sales, independent stock takes and owner-away protection keep every count honest.', color: PALETTE.warning },
    { icon: 'people-circle', title: 'Agents everywhere', text: 'A network of agents onboards businesses, sets up payouts and books stock takes in every town.', color: '#ec4899' },
];

const PAYMENT_FLOW: { icon: IconName; title: string; text: string }[] = [
    { icon: 'phone-portrait', title: 'Buyer pays once', text: 'One mobile-money prompt for goods and delivery, held in WaziPOS escrow.' },
    { icon: 'lock-closed', title: 'Held in escrow', text: 'Each share is set aside — goods, and every delivery leg at its quoted price.' },
    { icon: 'cube', title: 'Seller paid on release', text: 'Goods value to the seller’s collection wallet once goods leave the premises.' },
    { icon: 'bicycle', title: 'Carriers paid on delivery', text: 'Riders to their own wallet on delivery; couriers to their collection wallet on receipt — the quote, exactly.' },
];

/** Why money on WaziPOS is safe (payments section). */
const PAYMENT_SAFETY: { icon: IconName; title: string; text: string }[] = [
    { icon: 'ribbon', title: 'Powered by JamboPay', text: 'Every payment, wallet and payout runs on JamboPay, Kenya\'s leading fintech and payments platform.' },
    { icon: 'lock-closed', title: 'Held until hand-over', text: 'Money waits in WaziPOS escrow and moves only when each party has done their part — the quoted price, never more.' },
    { icon: 'key', title: 'Code on every payout', text: 'No payout leaves without a one-time code (OTP) sent to the account holder.' },
    { icon: 'finger-print', title: 'Verified accounts', text: 'Business collection accounts are opened only after a national ID check, on a confirmed phone.' },
    { icon: 'people', title: 'Maker & checker', text: 'Businesses can require a second and third person to approve every payout.' },
    { icon: 'phone-portrait', title: 'Pay your way', text: 'M-Pesa, Airtel Money, bank, till and paybill — straight to your account, no cash to strangers.' },
];

/** Everyone the platform serves, at a glance (chain band). */
const EVERYONE: string[] = [
    'Manufacturers', 'Distributors', 'Wholesalers', 'Retailers', 'Pharmacies', 'Agrovets', 'Boutiques', 'Supermarkets',
    'Restaurants', 'Bars', 'Hotels', 'Salons & barbers', 'Car washes', 'Hospitals & clinics', 'Shoppers & patients',
    'Riders', 'Courier companies', 'Boda saccos', 'Matatus & saccos', 'Agents', 'Stocktakers', 'Banks & lenders',
    'Insurers', 'Employers & job seekers', 'Events organisers', ...(CHARITY_MODULE_ENABLED ? ['Charities'] : []), 'Landlords & tenants', 'WiFi hotspots',
];

const DELIVERY_MODES: { icon: IconName; title: string; text: string }[] = [
    { icon: 'walk', title: 'On foot', text: 'Up to 3 km, light parcels' },
    { icon: 'bicycle', title: 'Bike & boda', text: 'Across town, up to 60 kg' },
    { icon: 'car', title: 'Car, van, lorry', text: 'Bulk and regional loads' },
    { icon: 'airplane', title: 'Courier partners', text: 'Long haul to an office near the buyer' },
    { icon: 'time', title: 'Checked-in riders', text: 'Jobs offered only to riders on duty nearby' },
];

/* The three questions every owner asks of their stock. */
const INVENTORY_HIGHLIGHTS: { icon: IconName; title: string; text: string; points: string[]; color: string }[] = [
    {
        icon: 'hourglass', title: 'Stop losing money to expiries', color: '#ef4444',
        text: 'Every batch carries its expiry date, so nothing quietly goes off at the back of the shelf.',
        points: ['Lines expiring in the next 30 days flagged early', 'Sell first, discount or return to the supplier in time', 'Expired stock kept off the till and the online shop'],
    },
    {
        icon: 'trending-up', title: 'Know what actually makes money', color: '#10b981',
        text: 'Margin per product and per category, from real buying costs — not guesswork.',
        points: ['Most profitable lines and categories ranked', 'Profit & loss, daily sales and stock value at cost and retail', 'Put your cash and shelf space behind the winners'],
    },
    {
        icon: 'pause-circle', title: 'Free cash stuck in non-moving goods', color: '#f59e0b',
        text: 'See which products haven’t sold in 30, 60 or 90 days and how much money is sitting in them.',
        points: ['Dead and slow stock listed with its value', 'Fast vs slow movers from real product movement', 'Promote, discount or stop re-ordering — before it costs you'],
    },
];

const INVENTORY: { icon: IconName; title: string; text: string }[] = [
    { icon: 'alert-circle', title: 'Low-stock alerts', text: 'Know what’s running out before a customer asks for it — and reorder in a tap.' },
    { icon: 'barcode', title: 'Batches & expiry', text: 'Every lot traced to where it came from; expiring stock flagged.' },
    { icon: 'cloud-offline', title: 'Sells offline', text: 'Cash sales saved on the device and synced when you’re back online.' },
    { icon: 'clipboard', title: 'Independent stock takes', text: 'Blind counts by WaziPOS stocktakers, with a variance report you approve.' },
    { icon: 'eye', title: 'Owner-away protection', text: 'Shifts, blind cash counts, staff vs owner sales and alerts when something’s off.' },
    { icon: 'sparkles', title: 'AI restock forecasts', text: 'Demand forecast per product, with suggested orders you approve before anything is bought.' },
];

/* Onboarding: any business, online in a day. */
const ONBOARD_STEPS: { icon: IconName; t: string; s: string }[] = [
    { icon: 'person-add', t: 'Sign up free', s: 'Your phone number and ID — or let a WaziPOS agent in your town do it all for you.' },
    { icon: 'storefront', t: 'Add your business', s: 'Tap the Business tab: shop, pharmacy, wholesaler, restaurant, hotel or clinic — pin your location and payout account.' },
    { icon: 'scan', t: 'Load your stock', s: 'Scan barcodes, pick from the shared product list or have a stocktaker count your opening stock.' },
    { icon: 'globe', t: 'You’re online', s: 'Your shelf is now a shop buyers nearby can order from and pay by M-Pesa — pickup or delivery.' },
];

/* Side hustle: owners with day jobs running the business from their phone. */
const SIDE_HUSTLE = [
    'Every sale, payment and payout on your phone as it happens — from the office, in a meeting, anywhere',
    'Staff open and close shifts with blind cash counts; you see what was expected vs what was counted',
    'Shop guard compares staff sales with yours and alerts you when stock or cash doesn’t add up',
    'Restock suggestions to approve in one tap; suppliers deliver and are paid only after release',
    'Email for every order and payout, SMS only when you need to act — no need to be at the counter',
    'Book an independent stock take and approve the variance report from wherever you are',
];

/* Retailers shopping for better suppliers. */
const SUPPLIER_POINTS = [
    'Compare wholesalers and distributors near you — or anywhere in the country — by price, deals and distance',
    'Live quantity discounts and price offers: buy more, pay less per pack, shown before you order',
    'Campaigns and featured products from suppliers competing for your orders',
    'Order from your phone, pay by M-Pesa — your money is only released when goods leave',
    'Short of cash? Restock now with Lipa Baadaye and repay in 7, 14 or 28 days',
    'Goods received straight into your stock, costed per pack — no re-typing',
];
const SUPPLIER_QUOTES: { name: string; place: string; price: string; deal: string; best?: boolean }[] = [
    { name: 'Baraka Wholesalers', place: '2.4 km · delivers today', price: 'KES 2,180', deal: '5% off 10+ bales', best: true },
    { name: 'Upendo Distributors', place: '6.1 km · next day', price: 'KES 2,260', deal: 'Free delivery over KES 10k' },
    { name: 'Mji Cash & Carry', place: '1.1 km · pickup', price: 'KES 2,350', deal: '—' },
];

/* What clients (shoppers, diners, patients) get. */
const CLIENT_BENEFITS: { icon: IconName; title: string; color: string; points: string[] }[] = [
    {
        icon: 'bag-handle', title: 'Shop everything near you', color: '#2a6ff3',
        points: ['Open businesses around you shown first — shops, supermarkets, pharmacies, restaurants and hotels', 'Live prices and discounts — compare before you buy', 'Pickup or delivery, tracked live with an email and SMS at every step', 'Hand over only with your delivery code'],
    },
    {
        icon: 'wallet', title: 'Your own wallet & payout account', color: '#f97316',
        points: ['A dedicated mobile-money wallet for every member — no business needed', 'Pay for orders, fares, groups and donations from it', 'Refunds and earnings land straight in it', 'Use it as your payout account as a rider, agent or stocktaker'],
    },
    {
        icon: 'medkit', title: 'Prescriptions, managed', color: '#10b981',
        points: ['Upload a prescription and get quotes from pharmacies near you', 'Pick the best price, pay by M-Pesa, collect or have it delivered', 'Your dosing schedule with reminders for every medicine', 'All your prescriptions and refills in one place'],
    },
];

/* Courier partners plug into the same order flow. */
const COURIER_POINTS: { icon: IconName; t: string; s: string }[] = [
    { icon: 'git-merge', t: 'Built into checkout', s: 'Long-distance orders are routed to a courier automatically — the buyer sees one delivery price.' },
    { icon: 'pricetags', t: 'Complete price lists', s: 'Couriers publish dispatch, route and pickup charges; only fully priced routes are offered, priced instantly.' },
    { icon: 'business', t: 'Office to office', s: 'The buyer picks the courier and collection office; WaziPOS recommends the dispatch office nearest the seller.' },
    { icon: 'cash', t: 'Paid on receipt', s: 'Couriers get their quote, exactly, to their collection wallet when the parcel reaches their office. No invoices to chase.' },
];

/* Everything on WaziPOS, at a glance. */
const EVERYTHING: { icon: IconName; title: string; color: string; items: string[] }[] = [
    { icon: 'storefront', title: 'Sell', color: '#2a6ff3', items: ['Point of sale (works offline)', 'Online shop & marketplace', 'Live discounts & campaigns', 'Receipts, returns & quotes', 'Pickup or delivery', 'Boutiques: sizes & colours', 'Agrovets: vet medicines & register'] },
    { icon: 'cube', title: 'Buy & stock', color: '#8b5cf6', items: ['Compare suppliers & deals', 'Order from wholesalers & distributors', 'Batches, expiry & barcodes', 'Independent stock takes', 'AI restock forecasts'] },
    { icon: 'eye', title: 'Run it remotely', color: '#10b981', items: ['Live sales on your phone', 'Shifts & blind cash counts', 'Shop guard alerts', 'Reports, expenses & analytics', 'Staff roles & access'] },
    { icon: 'wallet', title: 'Money', color: '#f97316', items: ['Secure payments by JamboPay', 'M-Pesa, Airtel Money & bank', 'Paid out on release', 'Personal & business wallets', 'Lipa Baadaye credit', 'WaziPOS Cover insurance'] },
    { icon: 'bicycle', title: 'Deliver', color: '#22b8f0', items: ['Own riders & fleet', 'Checked-in WaziPOS riders', 'Boda saccos & couriers', 'Jobs offered automatically', 'Live tracking & codes'] },
    { icon: 'restaurant', title: 'Hospitality & health', color: '#ec4899', items: ['Bars: drinks, tabs & bar items', 'Restaurants: menu, tables, kitchen', 'Hotels: rooms, laundry & one bill', 'Barbers, salons, garages & car washes: book a slot', 'Pharmacies, hospitals & clinics'] },
    { icon: 'people', title: 'Community', color: '#6366f1', items: ['Sacco & group payments', ...(CHARITY_MODULE_ENABLED ? ['Charities & donations'] : []), 'Jobs: permanent & locum', 'Events: check-in & stipends', 'WiFi billing & matatu fares'] },
    { icon: 'git-network', title: 'Supply chain', color: '#14b8a6', items: ['Manufacturers', 'Distributors', 'Wholesalers', 'Retailers', 'Agents & stocktakers'] },
];

/* Sectors WaziPOS is built for — the same chain tools, tuned to how each one trades. */
const INDUSTRIES: { icon: IconName; title: string; examples: string; points: string[]; colors: [string, string] }[] = [
    {
        icon: 'cart', title: 'FMCG', examples: 'Groceries, beverages, toiletries, household goods',
        points: ['Fast restocking from distributors and wholesalers', 'Quantity deals and placements that move volume', 'Barcode scanning at the till, even offline'],
        colors: ['#2a6ff3', '#22b8f0'],
    },
    {
        icon: 'medkit', title: 'Pharmaceuticals', examples: 'Manufacturers, distributors, wholesalers, pharmacies',
        points: ['Batches and expiry tracked lot by lot', 'Prescriptions, quotes and dispensing', 'Licensed locum and permanent staff from the jobs board'],
        colors: ['#10b981', '#14b8a6'],
    },
    {
        icon: 'restaurant', title: 'Food & catering', examples: 'Restaurants, hotels, bars, caterers, food vendors',
        points: ['Menus, tables, rooms and a live kitchen board', 'Ingredients, supplies and bar stock kept honest', 'Delivery orders handed to riders automatically'],
        colors: ['#f97316', '#ec4899'],
    },
    {
        icon: 'flash', title: 'Electricals & electronics', examples: 'Phones, appliances, hardware, electrical supplies',
        points: ['High-value stock with owner-away protection', 'Barcode scanning and independent stock takes', 'Courier delivery priced by weight and value'],
        colors: ['#8b5cf6', '#6366f1'],
    },
];

const JOBS_SEEKERS = [
    'Browse permanent posts and locum cover from businesses across Kenya',
    'Apply in a minute — licence number, experience and CV',
    'Follow every step: shortlisted, interview, offer, hired',
    'Save jobs and read them offline; share any job with a link',
];
const JOBS_EMPLOYERS = [
    'Post an opening for your business in minutes — pay, dates, licence needed',
    'Locum shifts by the day or shift; permanent roles by the month',
    'Shortlist, invite to interview, make an offer and hire from one screen',
    'Applicants updated automatically by email and app — SMS for interviews and offers',
];

/* WaziPOS Credit (Lipa Baadaye) and WaziPOS Cover (micro-insurance). */
const CREDIT_POINTS = [
    'A licensed lender pays your supplier the moment you order',
    'Repay in 7, 14 or 28 days — early or in parts, by M-Pesa',
    'Every cost shown before you accept: interest, fee, excise duty, APR',
    'Repay on time and your WaziScore and limit grow',
];
const CREDIT_SEGMENTS: { icon: IconName; t: string }[] = [
    { icon: 'storefront-outline', t: 'Retailers restocking from wholesalers' },
    { icon: 'cube-outline', t: 'Wholesalers buying from distributors' },
    { icon: 'cart-outline', t: 'Shop customers buying on credit' },
    { icon: 'restaurant-outline', t: 'Diners at restaurants' },
];
const COVER_PLANS: { icon: IconName; name: string; price: string; text: string; color: string }[] = [
    { icon: 'cube', name: 'SafeParcel', price: 'from KES 15 a parcel', text: 'Theft, loss or damage on the way', color: '#2a6ff3' },
    { icon: 'bicycle', name: 'RiderShield', price: 'from KES 10 a day', text: 'Accident, hospital and medical cover for riders', color: '#f97316' },
    { icon: 'storefront', name: 'DukaCover', price: 'from KES 99 a month', text: 'Stock and cash: fire, burglary, robbery', color: '#10b981' },
    { icon: 'cash', name: 'TradeGuard', price: 'per credit sale', text: '80% back when a credit customer doesn’t pay', color: '#8b5cf6' },
    { icon: 'shield-checkmark', name: 'TillGuard', price: 'from KES 129 a month', text: 'Staff theft, SIM swap and fake M-Pesa', color: '#ec4899' },
];

const MORE_SERVICES: { icon: IconName; title: string; text: string; colors: [string, string] }[] = [
    { icon: 'wifi', title: 'WiFi billing', text: 'Sell hotspot packages by mobile money — vouchers, speed plans and sessions managed for you.', colors: ['#2a6ff3', '#22b8f0'] },
    { icon: 'home', title: 'Rent collection', text: 'Tenants pay by mobile money, landlords see every unit’s balance and get paid out automatically.', colors: ['#8b5cf6', '#ec4899'] },
    { icon: 'bus', title: 'Cashless matatu fares', text: 'Passengers pay fares by phone, saccos and owners see every trip’s takings in real time.', colors: ['#10b981', '#22b8f0'] },
    { icon: 'wallet', title: 'Your own wallet', text: 'Every member gets a mobile-money wallet — no business needed. Pay, get paid and use it as your payout account.', colors: ['#f97316', '#ec4899'] },
    { icon: 'people-circle', title: 'Sacco & group payments', text: 'Members pay contributions from their wallets on a schedule; saccos see who has paid in real time.', colors: ['#6366f1', '#2a6ff3'] },
    ...(CHARITY_MODULE_ENABLED ? [{ icon: 'heart' as const, title: 'Charities', text: 'Verified charities run campaigns and receive donations by wallet or M-Pesa prompt, straight to their own wallet.', colors: ['#ec4899', '#8b5cf6'] as [string, string] }] : []),
];

/* ------------------------------------------------------------------ screen */

export default function WelcomeScreen() {
    const { user, theme, isDarkMode } = useAuth();
    const router = useRouter();
    const { width } = useWindowDimensions();
    const wide = width >= 980;
    const mid = width >= 680;
    const isAuthed = !!user;
    const [hasAccount, setHasAccount] = useState<boolean | null>(null);
    const [active, setActive] = useState(STAKEHOLDERS[0].key);
    const scroll = useRef<ScrollView>(null);
    const anchors = useRef<Record<string, number>>({});

    useEffect(() => {
        let cancelled = false;
        readHasAccount()
            .then((v) => !cancelled && setHasAccount(v))
            .catch(() => !cancelled && setHasAccount(false));
        return () => {
            cancelled = true;
        };
    }, []);
    // Returning user, signed out: straight to login.
    useEffect(() => {
        if (hasAccount && !isAuthed) router.replace('/(auth)/login');
    }, [hasAccount, isAuthed, router]);

    if (hasAccount === null) return <View style={{ flex: 1, backgroundColor: theme.background }} />;

    const register = (role = 'customer') => router.push(`/(auth)/register?role=${role}` as any);
    const login = () => router.push('/(auth)/login');
    const dashboard = () => router.push('/(tabs)');
    const shop = () => (isAuthed ? router.push('/(tabs)') : register('customer'));
    const goTo = (key: string) => scroll.current?.scrollTo({ y: Math.max(0, (anchors.current[key] ?? 0) - 70), animated: true });
    const anchor = (key: string) => ({ onLayout: (e: any) => (anchors.current[key] = e.nativeEvent.layout.y) });

    const border = theme.border;
    const muted = { color: theme.textDark, fontFamily: theme.font.medium } as const;
    const section = { maxWidth: 1180, width: '100%' as const, alignSelf: 'center' as const, paddingHorizontal: 20 };
    const h2 = wide ? 40 : 28;

    const PrimaryButton = ({ label, onPress, icon = 'arrow-forward', light }: { label: string; onPress: () => void; icon?: IconName; light?: boolean }) => (
        <Pressable
            onPress={onPress}
            accessibilityRole="button"
            style={({ pressed }) => [
                { height: 50, paddingHorizontal: 24, borderRadius: 999, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 8, opacity: pressed ? 0.88 : 1 },
                light ? { backgroundColor: '#ffffff' } : gradient(G1, G2, 100),
                shadow(light ? 0.18 : 0.22, light ? '0,0,0' : '42,111,243'),
            ]}
        >
            <Text style={{ color: light ? NAVY : '#fff', fontFamily: theme.font.bold, fontSize: 15 }}>{label}</Text>
            <Ionicons name={icon} size={17} color={light ? NAVY : '#fff'} />
        </Pressable>
    );
    const GhostButton = ({ label, onPress, icon, dark }: { label: string; onPress: () => void; icon?: IconName; dark?: boolean }) => (
        <Pressable
            onPress={onPress}
            accessibilityRole="button"
            style={({ pressed }) => ({ height: 50, paddingHorizontal: 22, borderRadius: 999, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 8, borderWidth: 1.5, borderColor: dark ? 'rgba(255,255,255,0.25)' : border, backgroundColor: dark ? 'rgba(255,255,255,0.06)' : theme.panel, opacity: pressed ? 0.85 : 1 })}
        >
            <Text style={{ color: dark ? '#fff' : theme.text, fontFamily: theme.font.bold, fontSize: 15 }}>{label}</Text>
            {icon ? <Ionicons name={icon} size={17} color={dark ? '#fff' : theme.text} /> : null}
        </Pressable>
    );
    const Eyebrow = ({ text, dark }: { text: string; dark?: boolean }) => (
        <Text style={{ color: dark ? '#7cc4ff' : theme.primary, fontFamily: theme.font.bold, fontSize: 12, letterSpacing: 2 }}>{text.toUpperCase()}</Text>
    );
    const Title = ({ eyebrow, title, accent, sub, center = true, dark }: { eyebrow: string; title: string; accent?: string; sub?: string; center?: boolean; dark?: boolean }) => (
        <View style={{ gap: 10, alignItems: center ? 'center' : 'flex-start', marginBottom: 32 }}>
            <Eyebrow text={eyebrow} dark={dark} />
            <Text style={{ color: dark ? '#fff' : theme.text, fontFamily: theme.font.bold, fontSize: h2, lineHeight: h2 * 1.15, letterSpacing: -1, textAlign: center ? 'center' : 'left', maxWidth: 820 }}>
                {title}
                {accent ? <Text style={gradientText(theme.primary)}> {accent}</Text> : null}
            </Text>
            {sub ? <Text style={[muted, { color: dark ? '#b7c4e4' : theme.textDark, fontSize: 16, lineHeight: 25, textAlign: center ? 'center' : 'left', maxWidth: 680 }]}>{sub}</Text> : null}
        </View>
    );
    const Photo = ({ id, height, radius = 28, style }: { id: string; height: number; radius?: number; style?: any }) => (
        <View style={[{ height, borderRadius: radius, overflow: 'hidden', backgroundColor: isDarkMode ? '#13244d' : '#dfe8fb' }, style]}>
            <Image source={photo(id)} style={{ width: '100%', height: '100%' }} resizeMode="cover" accessibilityIgnoresInvertColors />
        </View>
    );
    const FloatCard = ({ icon, color, title, sub, style, progress }: { icon: IconName; color: string; title: string; sub: string; style: any; progress?: number }) => (
        <View style={[{ position: 'absolute', minWidth: 196, paddingHorizontal: 14, paddingVertical: 12, borderRadius: 18, gap: 8, borderWidth: 1, borderColor: isDarkMode ? '#1e2e57' : 'rgba(255,255,255,0.9)' }, glass(isDarkMode), shadow(0.16), style]}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <View style={{ width: 34, height: 34, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: `${color}1f` }}>
                    <Ionicons name={icon} size={17} color={color} />
                </View>
                <View>
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 11 }}>{sub}</Text>
                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 13.5 }}>{title}</Text>
                </View>
            </View>
            {progress != null ? (
                <View style={{ height: 5, borderRadius: 3, backgroundColor: `${color}22`, overflow: 'hidden' }}>
                    <View style={[{ width: `${progress * 100}%`, height: '100%', borderRadius: 3 }, gradient(G1, G2, 90)]} />
                </View>
            ) : null}
        </View>
    );
    const Check = ({ text, color = theme.primary, dark }: { text: string; color?: string; dark?: boolean }) => (
        <View style={{ flexDirection: 'row', gap: 10, alignItems: 'flex-start' }}>
            <View style={{ width: 20, height: 20, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: `${color}1f`, marginTop: 1 }}>
                <Ionicons name="checkmark" size={13} color={color} />
            </View>
            <Text style={{ flex: 1, color: dark ? '#dbe4f8' : theme.text, fontFamily: theme.font.regular, fontSize: 14.5, lineHeight: 21 }}>{text}</Text>
        </View>
    );

    const current = STAKEHOLDERS.find((s) => s.key === active) ?? STAKEHOLDERS[0];
    // `top` items appear in the sticky bar; the footer lists them all.
    const NAV: { key: string; label: string; top?: boolean }[] = [
        { key: 'aiconsole', label: tx('AI console'), top: true },
        { key: 'story', label: tx('Shop or sell'), top: true },
        { key: 'listable', label: tx('Who can list'), top: true },
        { key: 'clients', label: tx('Shop') },
        { key: 'wallet', label: tx('Wallet'), top: true },
        { key: 'pricing', label: tx('Pricing'), top: true },
        { key: 'ai', label: tx('AI for business') },
        { key: 'everything', label: tx('Everything') },
        { key: 'online', label: tx('Get online') },
        { key: 'remote', label: tx('Side hustle') },
        { key: 'suppliers', label: tx('Suppliers') },
        { key: 'inventory', label: tx('Inventory') },
        { key: 'delivery', label: tx('Delivery') },
        { key: 'chain', label: tx('Supply chain') },
        { key: 'industries', label: tx('Industries') },
        { key: 'stakeholders', label: tx('For businesses') },
        { key: 'payments', label: tx('Payments'), top: true },
        { key: 'credit', label: tx('Credit') },
        { key: 'cover', label: tx('Insurance') },
        { key: 'jobs', label: tx('Jobs') },
        { key: 'services', label: tx('More services') },
    ];

    return (
        <View style={{ flex: 1, backgroundColor: theme.background }}>
            <ScrollView ref={scroll} style={{ flex: 1 }} contentContainerStyle={{ paddingBottom: 0 }} showsVerticalScrollIndicator={false} stickyHeaderIndices={[0]}>
                {/* ================= top bar (sticky, glass) */}
                <View style={[{ borderBottomWidth: 1, borderBottomColor: isDarkMode ? '#13244d' : 'rgba(225,232,245,0.8)' }, glass(isDarkMode)]}>
                    <View style={[section, { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 12, gap: 12 }]}>
                        <Pressable onPress={() => scroll.current?.scrollTo({ y: 0, animated: true })} style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                            <Image source={require('@/assets/images/wazipos_icon.png')} style={{ width: 34, height: 34, borderRadius: 10 }} />
                            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 20, letterSpacing: -0.6 }}>{tx('WaziPOS')}</Text>
                        </Pressable>
                        {wide ? (
                            <View style={{ flexDirection: 'row', gap: 22 }}>
                                {NAV.filter((n) => n.top).map((n) => (
                                    <Pressable key={n.key} onPress={() => goTo(n.key)} hitSlop={8}>
                                        <Text style={{ color: theme.textDark, fontFamily: theme.font.semibold, fontSize: 14 }}>{t(n.label)}</Text>
                                    </Pressable>
                                ))}
                            </View>
                        ) : null}
                        {isAuthed ? (
                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                                <LanguagePicker compact />
                                <PrimaryButton label={t('Dashboard')} icon="grid" onPress={dashboard} />
                            </View>
                        ) : (
                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                                {/* Language (utils/i18n) before signing in. */}
                                <LanguagePicker compact />
                                <Pressable onPress={login} hitSlop={8}>
                                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{t('Sign in')}</Text>
                                </Pressable>
                                {mid ? (
                                    <Pressable onPress={() => register()} style={[{ height: 40, paddingHorizontal: 18, borderRadius: 999, justifyContent: 'center' }, gradient(G1, G2, 100)]}>
                                        <Text style={{ color: '#fff', fontFamily: theme.font.bold, fontSize: 14 }}>{t('Get the app')}</Text>
                                    </Pressable>
                                ) : null}
                            </View>
                        )}
                    </View>
                </View>

                {/* ================= hero */}
                <View style={{ overflow: 'hidden' }}>
                    {/* soft glows */}
                    <View style={[{ position: 'absolute', width: 620, height: 620, borderRadius: 310, top: -260, right: -180, opacity: isDarkMode ? 0.22 : 0.16 }, gradient(G1, G2)]} />
                    <View style={[{ position: 'absolute', width: 420, height: 420, borderRadius: 210, bottom: -220, left: -160, opacity: isDarkMode ? 0.18 : 0.1 }, gradient(G2, '#8b5cf6')]} />
                    <View style={[section, { flexDirection: wide ? 'row' : 'column', alignItems: 'center', gap: wide ? 48 : 30, paddingTop: wide ? 64 : 30, paddingBottom: wide ? 80 : 44 }]}>
                        <View style={{ flex: wide ? 1.05 : undefined, gap: 22, alignItems: wide ? 'flex-start' : 'center' }}>
                            {/* Kenya's first: the AI console, shouted from the top */}
                            <Pressable onPress={() => goTo('aiconsole')} accessibilityRole="button" accessibilityLabel={tx('See WaziPOS AI')} style={[{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingLeft: 6, paddingRight: 14, paddingVertical: 6, borderRadius: 999, maxWidth: '100%' }, gradient('#1e0b4b', '#6d28d9'), shadow(0.2)]}>
                                <View style={[{ paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999 }, gradient('#facc15', '#f59e0b')]}>
                                    <Text style={{ color: '#1e0b4b', fontFamily: theme.font.bold, fontSize: 11.5, letterSpacing: 0.6 }}>{tx('🇰🇪 KENYA’S FIRST')}</Text>
                                </View>
                                <Text style={{ flexShrink: 1, color: '#fff', fontFamily: theme.font.bold, fontSize: 13 }}>{tx('World-class AI, paid per answer with M-Pesa')}</Text>
                                <Ionicons name="arrow-forward" size={15} color="#facc15" />
                            </Pressable>
                            <View style={[{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 14, paddingVertical: 7, borderRadius: 999, borderWidth: 1, borderColor: `${G1}33` }, glass(isDarkMode)]}>
                                <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: PALETTE.success }} />
                                <Text style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 12.5 }}>{tx('One app · shop, sell and get paid')}</Text>
                            </View>
                            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: wide ? 60 : 38, lineHeight: wide ? 64 : 43, letterSpacing: wide ? -2 : -1.2, textAlign: wide ? 'left' : 'center' }}>
                                {tx('Buy it. Sell it.')}
                                <Text style={gradientText(theme.primary)}> {tx('Get paid.')}</Text>
                            </Text>
                            <Text style={[muted, { fontSize: 17.5, lineHeight: 28, maxWidth: 590, textAlign: wide ? 'left' : 'center' }]}>
                                {tx('Mama Njeri sells sugar from her duka. Brian orders lunch from his office. Wanjiru’s pharmacy restocks from a wholesaler across town. Same app, same wallet, same safe mobile money. Shop what’s near you, or list your business and sell to everyone nearby — online the same day, and paid on time.')}
                            </Text>
                            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12, justifyContent: wide ? 'flex-start' : 'center' }}>
                                {isAuthed ? (
                                    <>
                                        <PrimaryButton label={tx('Shop near you')} icon="bag-handle" onPress={shop} />
                                        <GhostButton label={tx('Go to your dashboard')} icon="grid-outline" onPress={dashboard} />
                                    </>
                                ) : (
                                    <>
                                        <PrimaryButton label={tx('I want to shop')} icon="bag-handle" onPress={shop} />
                                        <GhostButton label={tx('I want to sell')} icon="storefront-outline" onPress={() => register('retailer')} />
                                    </>
                                )}
                            </View>
                            {/* pricing, boldly, right under the doors */}
                            <Pressable onPress={() => goTo('pricing')} accessibilityRole="button" accessibilityLabel={tx('See pricing')} style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8, maxWidth: 590 }}>
                                {[
                                    { icon: 'close-circle' as IconName, t: tx('No monthly fee') },
                                    { icon: 'gift' as IconName, t: tx('Free welcome tokens') },
                                    { icon: 'flash' as IconName, t: tx('Pay per sale, from KES 1') },
                                    { icon: 'cloud-offline' as IconName, t: tx('Offline sales are free') },
                                ].map((x) => (
                                    <View key={x.t} style={{ flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 11, paddingVertical: 6, borderRadius: 999, backgroundColor: '#22c55e1f', borderWidth: 1, borderColor: '#22c55e55' }}>
                                        <Ionicons name={x.icon} size={14} color="#16a34a" />
                                        <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 12.5 }}>{x.t}</Text>
                                    </View>
                                ))}
                            </Pressable>
                            {/* shoppers: say it plainly, right in the hero */}
                            <Pressable onPress={shop} accessibilityRole="button" accessibilityLabel={tx('Start shopping near you')} style={[{ flexDirection: 'row', alignItems: 'center', gap: 14, padding: 14, borderRadius: 20, borderWidth: 1.5, borderColor: '#2a6ff355', maxWidth: 590, width: '100%' }, glass(isDarkMode), shadow(0.06)]}>
                                <View style={[{ width: 46, height: 46, borderRadius: 15, alignItems: 'center', justifyContent: 'center' }, gradient('#2a6ff3', '#22b8f0')]}>
                                    <Ionicons name="bag-handle" size={22} color="#fff" />
                                </View>
                                <View style={{ flex: 1, gap: 2 }}>
                                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15.5 }}>{tx('Just shopping? It’s all here.')}</Text>
                                    <Text style={[muted, { fontSize: 13, lineHeight: 19 }]}>{tx('Open shops, supermarkets, pharmacies, restaurants and hotels near you — order, pay by M-Pesa and pick up or get it delivered.')}</Text>
                                </View>
                                <Ionicons name="arrow-forward-circle" size={28} color="#2a6ff3" />
                            </Pressable>
                            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: wide ? 34 : 20, justifyContent: wide ? 'flex-start' : 'center', marginTop: 6 }}>
                                {[
                                    { t: 'Onboard', s: tx("Online the same day") },
                                    { t: 'Monitor', s: tx("Live, from anywhere") },
                                    { t: 'Restock', s: tx("Better suppliers & deals") },
                                    { t: tx("Get paid"), s: tx("Secure mobile money") },
                                ].map((x) => (
                                    <View key={x.t} style={{ gap: 2 }}>
                                        <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 17 }}>{x.t}</Text>
                                        <Text style={[muted, { fontSize: 12.5 }]}>{x.s}</Text>
                                    </View>
                                ))}
                            </View>
                            <Pressable onPress={() => goTo('payments')} accessibilityRole="button" style={[{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 10, paddingHorizontal: 14, paddingVertical: 10, borderRadius: 16, borderWidth: 1, borderColor: `${PALETTE.success}44` }, glass(isDarkMode)]}>
                                <Ionicons name="shield-checkmark" size={18} color={PALETTE.success} />
                                <Text style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 13.5 }}>{tx('Secure payments powered by')}</Text>
                                <JamboPayBadge />
                            </Pressable>
                        </View>

                        {/* photo with live cards */}
                        <View style={{ flex: wide ? 0.95 : undefined, width: wide ? undefined : '100%', maxWidth: 560, alignSelf: 'center', paddingVertical: 26, paddingHorizontal: wide ? 10 : 0 }}>
                            <View style={[{ position: 'absolute', top: 0, bottom: 0, left: wide ? -10 : 10, right: wide ? 30 : 10, borderRadius: 40, opacity: 0.9 }, gradient(`${G1}22`, `${G2}22`)]} />
                            <Photo id={PHOTOS.hero} height={wide ? 500 : 380} radius={32} style={shadow(0.25)} />
                            <FloatCard icon="checkmark-circle" color={PALETTE.success} sub={tx('M-Pesa · paid')} title={tx('KES 4,850 received')} style={{ top: 2, left: wide ? -34 : 8 }} />
                            <FloatCard icon="bicycle" color={G1} sub={tx('Rider on the way')} title={tx('Arriving in 6 min')} progress={0.68} style={{ bottom: 6, right: wide ? -28 : 8 }} />
                            {wide ? <FloatCard icon="eye" color="#8b5cf6" sub={tx('Shift closed · you\'re at work')} title={tx('Cash counted · matches')} style={{ top: '42%', right: -46 }} /> : null}
                        </View>
                    </View>
                </View>

                {/* ================= capability strip */}
                <View style={[section, { marginTop: -8, marginBottom: 40 }]}>
                    <View style={[{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-around', gap: 18, paddingVertical: 18, paddingHorizontal: 22, borderRadius: 22, borderWidth: 1, borderColor: border }, glass(isDarkMode), shadow(0.06)]}>
                        {[
                            { icon: 'bag-handle-outline' as IconName, t: 'Shop near you' },
                            { icon: 'rocket-outline' as IconName, t: tx("Online in a day") },
                            { icon: 'eye-outline' as IconName, t: tx("Monitor remotely") },
                            { icon: 'hourglass-outline' as IconName, t: tx("Expiry & dead-stock alerts") },
                            { icon: 'pricetags-outline' as IconName, t: tx("Supplier deals") },
                            { icon: 'phone-portrait-outline' as IconName, t: tx("M-Pesa & Airtel Money") },
                            { icon: 'cloud-offline-outline' as IconName, t: 'Sells offline' },
                            { icon: 'navigate-outline' as IconName, t: tx("Live delivery tracking") },
                            { icon: 'shield-checkmark-outline' as IconName, t: 'Paid out on release' },
                            { icon: 'people-outline' as IconName, t: tx("Agents in your town") },
                            { icon: 'briefcase-outline' as IconName, t: tx("Jobs board") },
                            { icon: 'time-outline' as IconName, t: tx("Lipa Baadaye") },
                            { icon: 'umbrella-outline' as IconName, t: 'Micro-insurance' },
                        ].map((c) => (
                            <View key={c.t} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                                <Ionicons name={c.icon} size={18} color={theme.primary} />
                                <Text style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 13.5 }}>{c.t}</Text>
                            </View>
                        ))}
                    </View>
                </View>

                {/* ================= KENYA'S FIRST: the WaziPOS AI console (aiconsole), for everyone */}
                <View {...anchor('aiconsole')} style={[section, { paddingTop: wide ? 10 : 4, paddingBottom: wide ? 70 : 44 }]}>
                    <View style={[{ borderRadius: 36, overflow: 'hidden', padding: wide ? 44 : 22, gap: wide ? 30 : 22, borderWidth: 2, borderColor: '#facc15' }, gradient('#1e0b4b', '#4c1d95', 135), shadow(0.3)]}>
                        <View style={[{ position: 'absolute', width: 520, height: 520, borderRadius: 260, top: -240, right: -180, opacity: 0.45 }, gradient('#a78bfa', '#22b8f0')]} />
                        <View style={[{ position: 'absolute', width: 360, height: 360, borderRadius: 180, bottom: -200, left: -120, opacity: 0.3 }, gradient('#facc15', '#f97316')]} />
                        <View style={{ flexDirection: wide ? 'row' : 'column', gap: wide ? 40 : 24, alignItems: wide ? 'center' : 'stretch' }}>
                            <View style={{ flex: wide ? 1.1 : undefined, gap: 16 }}>
                                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                                    <View style={[{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 14, paddingVertical: 7, borderRadius: 999 }, gradient('#facc15', '#f59e0b')]}>
                                        <Text style={{ fontSize: 14 }}>🇰🇪</Text>
                                        <Text style={{ color: '#1e0b4b', fontFamily: theme.font.bold, fontSize: 13, letterSpacing: 0.8 }}>{tx('KENYA’S FIRST')}</Text>
                                    </View>
                                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999, backgroundColor: 'rgba(255,255,255,0.14)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.3)' }}>
                                        <Ionicons name="sparkles" size={14} color="#facc15" />
                                        <Text style={{ color: '#fff', fontFamily: theme.font.bold, fontSize: 12.5, letterSpacing: 0.6 }}>{tx('NEW · WAZIPOS AI CONSOLE')}</Text>
                                    </View>
                                </View>
                                <Text style={{ color: '#fff', fontFamily: theme.font.bold, fontSize: wide ? 50 : 32, lineHeight: wide ? 56 : 38, letterSpacing: wide ? -1.6 : -0.9 }}>
                                    {tx('World-class AI.')} <Text style={gradientText('#facc15')}>{tx('Paid with M-Pesa.')}</Text>
                                </Text>
                                <Text style={{ color: '#e9e3ff', fontFamily: theme.font.bold, fontSize: wide ? 20 : 17, lineHeight: wide ? 28 : 24 }}>
                                    {tx('No subscription. No dollar card. No monthly bill. Pay per answer, in shillings — from M-Pesa, Airtel Money or your WaziPOS wallet.')}
                                </Text>
                                <Text style={{ color: '#cfc6f5', fontFamily: theme.font.medium, fontSize: 15, lineHeight: 23 }}>
                                    {tx('The same kind of AI the world’s biggest companies use, now open to every Kenyan with a phone: the student, the mama mboga, the job seeker, the duka owner. Ask anything, send it your files, and get real work done.')}
                                </Text>
                                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                                    {[
                                        { icon: 'chatbubbles' as IconName, t: tx('Ask anything, in English or Swahili') },
                                        { icon: 'document-attach' as IconName, t: tx('Reads your PDFs, photos, Excel & Word') },
                                        { icon: 'globe' as IconName, t: tx('Searches the web for today’s facts') },
                                        { icon: 'bar-chart' as IconName, t: tx('Builds spreadsheets & charts') },
                                        { icon: 'create' as IconName, t: tx('Writes CVs, letters, proposals') },
                                        { icon: 'school' as IconName, t: tx('Tutors and explains step by step') },
                                    ].map((x) => (
                                        <View key={x.t} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 12, backgroundColor: 'rgba(255,255,255,0.1)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.16)' }}>
                                            <Ionicons name={x.icon} size={15} color="#facc15" />
                                            <Text style={{ color: '#fff', fontFamily: theme.font.bold, fontSize: 13 }}>{x.t}</Text>
                                        </View>
                                    ))}
                                </View>
                                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12, alignItems: 'center', marginTop: 6 }}>
                                    <Pressable
                                        onPress={() => (isAuthed ? router.push('/aiConsole' as any) : register('customer'))}
                                        accessibilityRole="button"
                                        accessibilityLabel={tx('Try WaziPOS AI now')}
                                        style={[{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 26, height: 56, borderRadius: 16 }, gradient('#facc15', '#f59e0b'), shadow(0.3)]}
                                    >
                                        <Ionicons name="sparkles" size={20} color="#1e0b4b" />
                                        <Text style={{ color: '#1e0b4b', fontFamily: theme.font.bold, fontSize: 17 }}>{isAuthed ? tx('Open WaziPOS AI') : tx('Try WaziPOS AI now')}</Text>
                                    </Pressable>
                                    <Text style={{ color: '#e9e3ff', fontFamily: theme.font.bold, fontSize: 14 }}>{tx('Top up from KES 20 · answers from a few cents')}</Text>
                                </View>
                            </View>
                            {/* a peek at the console */}
                            <View style={[{ flex: wide ? 0.9 : undefined, borderRadius: 24, padding: 16, gap: 10, borderWidth: 1, borderColor: 'rgba(255,255,255,0.18)' }, glass(true)]}>
                                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                                    <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: '#f87171' }} />
                                    <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: '#facc15' }} />
                                    <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: '#4ade80' }} />
                                    <Text style={{ flex: 1, textAlign: 'right', color: '#cfc6f5', fontFamily: theme.font.semibold, fontSize: 12 }}>{tx('WaziPOS AI · 1 token = KES 1')}</Text>
                                </View>
                                <View style={{ alignSelf: 'flex-end', maxWidth: '90%', gap: 6, alignItems: 'flex-end' }}>
                                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 8, backgroundColor: 'rgba(255,255,255,0.12)' }}>
                                        <Ionicons name="document-outline" size={12} color="#fff" />
                                        <Text style={{ color: '#fff', fontFamily: theme.font.medium, fontSize: 11 }}>sales-november.xlsx</Text>
                                    </View>
                                    <View style={{ paddingHorizontal: 14, paddingVertical: 10, borderRadius: 18, borderBottomRightRadius: 4, backgroundColor: '#7c3aed' }}>
                                        <Text style={{ color: '#fff', fontFamily: theme.font.medium, fontSize: 14, lineHeight: 20 }}>{tx('Which week was best, and draw me a chart?')}</Text>
                                    </View>
                                </View>
                                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                                    <Ionicons name="construct-outline" size={13} color="#cfc6f5" />
                                    <Text style={{ color: '#cfc6f5', fontFamily: theme.font.medium, fontSize: 12 }}>{tx('Ran code on your spreadsheet')}</Text>
                                </View>
                                <View style={{ alignSelf: 'flex-start', maxWidth: '94%', paddingHorizontal: 14, paddingVertical: 10, borderRadius: 18, borderBottomLeftRadius: 4, backgroundColor: 'rgba(255,255,255,0.1)', gap: 10 }}>
                                    <Text style={{ color: '#fff', fontFamily: theme.font.regular, fontSize: 14, lineHeight: 21 }}>
                                        {tx('Week 4 was your best: KES 182,400, up 23% on week 1 — payday weekend. Here is the chart.')}
                                    </Text>
                                    <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 8, height: 70, paddingHorizontal: 4 }}>
                                        {[0.48, 0.62, 0.55, 1].map((h, i) => (
                                            <View key={i} style={[{ flex: 1, height: `${h * 100}%` as any, borderRadius: 6 }, i === 3 ? gradient('#facc15', '#f59e0b') : { backgroundColor: 'rgba(167,139,250,0.7)' }]} />
                                        ))}
                                    </View>
                                </View>
                                <Text style={{ color: '#cfc6f5', fontFamily: theme.font.medium, fontSize: 11.5 }}>{tx('Standard · 6.40 tokens · paid from M-Pesa top-up')}</Text>
                            </View>
                        </View>
                    </View>
                </View>

                {/* ================= the story: shop or sell */}
                <View {...anchor('story')} style={[section, { paddingTop: wide ? 30 : 10, paddingBottom: wide ? 70 : 44 }]}>
                    <Title eyebrow={tx('Two ways to use WaziPOS')} title={tx('Are you here to shop')} accent={tx('or to sell?')} sub={tx('Pick your story. Most people do both — buy from the shop next door today, list their own business tomorrow.')} />
                    <View style={{ flexDirection: wide ? 'row' : 'column', gap: 18 }}>
                        {STORY_PATHS.map((p) => (
                            <View key={p.key} style={[{ flex: wide ? 1 : undefined, padding: wide ? 28 : 20, gap: 18, borderRadius: 28, borderWidth: 1, borderColor: border, backgroundColor: theme.panel }, shadow(0.07)]}>
                                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
                                    <View style={[{ width: 54, height: 54, borderRadius: 18, alignItems: 'center', justifyContent: 'center' }, gradient(p.colors[0], p.colors[1])]}>
                                        <Ionicons name={p.icon} size={26} color="#fff" />
                                    </View>
                                    <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                                        <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 22, letterSpacing: -0.5 }}>{tx(p.title)}</Text>
                                        <Text style={[muted, { fontSize: 14 }]}>{tx(p.hook)}</Text>
                                    </View>
                                </View>
                                <View style={{ gap: 14 }}>
                                    {p.steps.map((st, i) => (
                                        <View key={st.t} style={{ flexDirection: 'row', gap: 12, alignItems: 'flex-start' }}>
                                            <View style={{ width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center', backgroundColor: `${p.colors[0]}1a` }}>
                                                <Text style={{ color: p.colors[0], fontFamily: theme.font.bold, fontSize: 13 }}>{i + 1}</Text>
                                            </View>
                                            <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                                                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                                                    <Ionicons name={st.icon} size={15} color={p.colors[0]} />
                                                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15 }}>{tx(st.t)}</Text>
                                                </View>
                                                <Text style={[muted, { fontSize: 13.5, lineHeight: 20 }]}>{tx(st.s)}</Text>
                                            </View>
                                        </View>
                                    ))}
                                </View>
                                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 'auto' as any }}>
                                    <PrimaryButton
                                        label={isAuthed && p.key === 'shop' ? tx('Shop near you') : tx(p.cta)}
                                        icon={p.key === 'shop' ? 'bag-handle' : 'arrow-forward'}
                                        onPress={p.key === 'shop' ? shop : () => (isAuthed ? dashboard() : register('retailer'))}
                                    />
                                    {p.key === 'sell' ? <GhostButton label={tx('Who can list?')} icon="list-outline" onPress={() => goTo('listable')} /> : null}
                                </View>
                            </View>
                        ))}
                    </View>
                </View>

                {/* ================= who can list, and what each can do */}
                <View {...anchor('listable')} style={{ backgroundColor: theme.colors.surfaceAlt, paddingVertical: wide ? 90 : 56 }}>
                    <View style={section}>
                        <Title eyebrow={tx('Who can list on WaziPOS')} title={tx('Whatever you run,')} accent={tx('there’s a place for it.')} sub={tx('Each kind of business gets the tools it needs — and buyers find all of them in one search.')} />
                        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 14 }}>
                            {LISTABLE.map((e) => (
                                <View key={e.title} style={[{ flexGrow: 1, flexBasis: wide ? 260 : mid ? 280 : 300, padding: 18, gap: 10, borderRadius: 22, borderWidth: 1, borderColor: border, backgroundColor: theme.panel }, shadow(0.04)]}>
                                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                                        <View style={{ width: 42, height: 42, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: `${e.color}1f` }}>
                                            <Ionicons name={e.icon} size={20} color={e.color} />
                                        </View>
                                        <View style={{ flex: 1, minWidth: 0 }}>
                                            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15.5 }}>{tx(e.title)}</Text>
                                            <Text numberOfLines={1} style={[muted, { fontSize: 12 }]}>{tx(e.examples)}</Text>
                                        </View>
                                    </View>
                                    <Text style={{ color: theme.text, fontFamily: theme.font.regular, fontSize: 13.5, lineHeight: 20 }}>{tx(e.can)}</Text>
                                </View>
                            ))}
                        </View>
                        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12, justifyContent: 'center', marginTop: 26 }}>
                            <PrimaryButton label={isAuthed ? tx('Go to your dashboard') : tx('List my business')} icon="storefront" onPress={() => (isAuthed ? dashboard() : register('retailer'))} />
                        </View>
                        <Text style={[muted, { fontSize: 12.5, textAlign: 'center', marginTop: 14 }]}>
                            {tx('Not sure which fits? A WaziPOS agent in your town can set you up.')}
                        </Text>
                    </View>
                </View>

                {/* ================= clients */}
                <View {...anchor('clients')} style={{ backgroundColor: theme.colors.surfaceAlt, paddingVertical: wide ? 90 : 56 }}>
                    <View style={section}>
                        <Title eyebrow={tx('Shop on WaziPOS')} title={tx('Everything near you —')} accent={tx('in one app.')} sub={tx('Open the app and the shops, pharmacies, restaurants and hotels around you come first — live prices and discounts, pay by M-Pesa, pickup or delivery. Plus your own wallet and prescriptions handled from quote to reminder.')} />
                        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 16 }}>
                            {CLIENT_BENEFITS.map((c) => (
                                <View key={c.title} style={[{ flexGrow: 1, flexBasis: wide ? 300 : 280, padding: 22, gap: 14, borderRadius: 26, borderWidth: 1, borderColor: border, backgroundColor: theme.panel }, shadow(0.05)]}>
                                    <View style={[{ width: 48, height: 48, borderRadius: 16, alignItems: 'center', justifyContent: 'center' }, gradient(c.color, `${c.color}bb`)]}>
                                        <Ionicons name={c.icon} size={23} color="#fff" />
                                    </View>
                                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 18.5, letterSpacing: -0.3 }}>{tr(c.title)}</Text>
                                    <View style={{ gap: 9 }}>
                                        {c.points.map((pt) => <Check key={pt} text={pt} color={c.color} />)}
                                    </View>
                                </View>
                            ))}
                        </View>
                        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12, justifyContent: 'center', marginTop: 26 }}>
                            <PrimaryButton label={isAuthed ? tx('Shop near you') : tx('Start shopping')} icon="bag-handle" onPress={shop} />
                        </View>
                    </View>
                </View>

                {/* ================= the personal wallet */}
                <View {...anchor('wallet')} style={[section, { paddingTop: wide ? 80 : 50, paddingBottom: wide ? 40 : 20 }]}>
                    <View style={[{ borderRadius: 32, padding: wide ? 40 : 22, gap: 26, overflow: 'hidden' }, gradient(NAVY, '#13306b', 135), shadow(0.2)]}>
                        <View style={[{ position: 'absolute', width: 360, height: 360, borderRadius: 180, top: -160, right: -120, opacity: 0.35 }, gradient(G1, G2)]} />
                        <View style={{ flexDirection: wide ? 'row' : 'column', gap: wide ? 40 : 20, alignItems: wide ? 'center' : 'stretch' }}>
                            <View style={{ flex: wide ? 1 : undefined, gap: 6 }}>
                                <Title dark center={false} eyebrow={tx('Your own wallet')} title={tx('Top up once.')} accent={tx('Spend everywhere.')} sub={tx('Every member gets a free personal wallet at JamboPay — no business needed. Load it, pay with it, cash out of it.')} />
                            </View>
                            <View style={[{ alignSelf: wide ? 'center' : 'stretch', minWidth: wide ? 300 : undefined, padding: 22, borderRadius: 24, gap: 10, borderWidth: 1, borderColor: 'rgba(255,255,255,0.14)' }, glass(true)]}>
                                <Text style={{ color: '#b7c4e4', fontFamily: theme.font.semibold, fontSize: 12.5 }}>{tx('Wallet balance')}</Text>
                                <Text style={{ color: '#fff', fontFamily: theme.font.bold, fontSize: 34, letterSpacing: -1 }}>KES 2,450</Text>
                                <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
                                    {[
                                        { icon: 'add' as IconName, t: tx('Top up') },
                                        { icon: 'cart-outline' as IconName, t: tx('Pay') },
                                        { icon: 'arrow-up' as IconName, t: tx('Pay out') },
                                    ].map((a) => (
                                        <View key={a.t} style={{ flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999, backgroundColor: 'rgba(255,255,255,0.12)' }}>
                                            <Ionicons name={a.icon} size={14} color="#fff" />
                                            <Text style={{ color: '#fff', fontFamily: theme.font.semibold, fontSize: 12.5 }}>{a.t}</Text>
                                        </View>
                                    ))}
                                </View>
                            </View>
                        </View>
                        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 14 }}>
                            {WALLET_BENEFITS.map((w) => (
                                <View key={w.t} style={{ flexGrow: 1, flexBasis: wide ? 300 : 260, padding: 16, gap: 8, borderRadius: 20, borderWidth: 1, borderColor: 'rgba(255,255,255,0.1)', backgroundColor: 'rgba(255,255,255,0.05)' }}>
                                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                                        <View style={{ width: 36, height: 36, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: `${w.color}33` }}>
                                            <Ionicons name={w.icon} size={18} color={w.color} />
                                        </View>
                                        <Text style={{ flex: 1, color: '#fff', fontFamily: theme.font.bold, fontSize: 15 }}>{tx(w.t)}</Text>
                                    </View>
                                    <Text style={{ color: '#b7c4e4', fontFamily: theme.font.regular, fontSize: 13.5, lineHeight: 20 }}>{tx(w.s)}</Text>
                                </View>
                            ))}
                        </View>
                        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12, alignItems: 'center' }}>
                            <PrimaryButton label={isAuthed ? tx('Open my wallet') : tx('Get my free wallet')} icon="wallet" light onPress={() => (isAuthed ? router.push('/myWallet' as any) : register('customer'))} />
                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                                <Text style={{ color: '#b7c4e4', fontFamily: theme.font.semibold, fontSize: 13 }}>{tx('Held at')}</Text>
                                <JamboPayBadge />
                            </View>
                        </View>
                    </View>
                </View>

                {/* ================= pricing: bold and simple */}
                <View {...anchor('pricing')} style={[section, { paddingTop: wide ? 80 : 50, paddingBottom: wide ? 40 : 20 }]}>
                    <Title eyebrow={tx('Pricing')} title={tx('No monthly fee. No contract.')} accent={tx('Pay only when you sell.')} sub={tx('WaziPOS runs on tokens: 1 token = KES 1, used only when a customer pays you. No sales, no charge.')} />
                    <View style={{ flexDirection: wide ? 'row' : 'column', gap: 18, alignItems: 'stretch' }}>
                        <View style={[{ flex: wide ? 0.9 : undefined, padding: wide ? 30 : 22, gap: 16, borderRadius: 28, overflow: 'hidden' }, gradient('#2a6ff3', '#22b8f0', 135), shadow(0.18)]}>
                            <Text style={{ color: '#e6f0ff', fontFamily: theme.font.semibold, fontSize: 13, letterSpacing: 0.6 }}>{tx('WHAT A SHOP SALE COSTS')}</Text>
                            <Text style={{ color: '#fff', fontFamily: theme.font.bold, fontSize: wide ? 46 : 36, letterSpacing: -1.2, lineHeight: wide ? 50 : 40 }}>{tx('From KES 1')}</Text>
                            <Text style={{ color: '#e6f0ff', fontFamily: theme.font.medium, fontSize: 14, lineHeight: 20 }}>{tx('0.4% of the sale. Never less than 1 token, never more than 40.')}</Text>
                            <View style={{ gap: 8, marginTop: 4 }}>
                                {PRICE_EXAMPLES.map((x) => (
                                    <View key={x.sale} style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 10, paddingVertical: 10, paddingHorizontal: 14, borderRadius: 14, backgroundColor: 'rgba(255,255,255,0.16)' }}>
                                        <Text style={{ color: '#fff', fontFamily: theme.font.medium, fontSize: 14 }}>{tx(x.sale)}</Text>
                                        <Text style={{ color: '#fff', fontFamily: theme.font.bold, fontSize: 14 }}>{tx(x.tokens)}</Text>
                                    </View>
                                ))}
                            </View>
                            <Text style={{ color: '#e6f0ff', fontFamily: theme.font.regular, fontSize: 12, lineHeight: 17 }}>
                                {tx('Restaurants, hotels, salons, transport and suppliers have their own small rates, all shown in the app before you pay.')}
                            </Text>
                        </View>
                        <View style={{ flex: wide ? 1.1 : undefined, flexDirection: 'row', flexWrap: 'wrap', gap: 14 }}>
                            {PRICE_POINTS.map((x) => (
                                <View key={x.t} style={[{ flexGrow: 1, flexBasis: 260, padding: 16, gap: 8, borderRadius: 22, borderWidth: 1, borderColor: border, backgroundColor: theme.panel }, shadow(0.04)]}>
                                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                                        <View style={{ width: 36, height: 36, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: `${x.color}1f` }}>
                                            <Ionicons name={x.icon} size={18} color={x.color} />
                                        </View>
                                        <Text style={{ flex: 1, color: theme.text, fontFamily: theme.font.bold, fontSize: 15 }}>{tx(x.t)}</Text>
                                    </View>
                                    <Text style={[muted, { fontSize: 13.5, lineHeight: 20 }]}>{tx(x.s)}</Text>
                                </View>
                            ))}
                        </View>
                    </View>
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12, justifyContent: 'center', marginTop: 26 }}>
                        <PrimaryButton label={isAuthed ? tx('Go to your dashboard') : tx('Start with free tokens')} icon="rocket" onPress={() => (isAuthed ? dashboard() : register('retailer'))} />
                    </View>
                </View>

                {/* ================= AI for owners */}
                <View {...anchor('ai')} style={[{ paddingVertical: wide ? 90 : 56, marginTop: wide ? 50 : 30, overflow: 'hidden' }, gradient('#0b1733', '#2e1065', 150)]}>
                    <View style={[{ position: 'absolute', width: 480, height: 480, borderRadius: 240, top: -200, left: -160, opacity: 0.28 }, gradient('#a78bfa', '#22b8f0')]} />
                    <View style={section}>
                        <Title dark eyebrow={tx('WaziPOS AI')} title={tx('The latest AI,')} accent={tx('working on your own numbers.')} sub={tx('Big companies pay analysts to read their data. Now any duka, chemist or kibanda can ask the same questions and get answers built on its own sales, stock and payments.')} />
                        <View style={{ flexDirection: wide ? 'row' : 'column', gap: wide ? 36 : 22, alignItems: wide ? 'flex-start' : 'stretch' }}>
                            <View style={[{ flex: wide ? 0.8 : undefined, padding: 20, gap: 12, borderRadius: 26, borderWidth: 1, borderColor: 'rgba(255,255,255,0.14)' }, glass(true)]}>
                                <Text style={{ color: '#b7c4e4', fontFamily: theme.font.semibold, fontSize: 12 }}>{tx('For example')}</Text>
                                <View style={{ alignSelf: 'flex-end', maxWidth: '88%', paddingHorizontal: 14, paddingVertical: 10, borderRadius: 18, borderBottomRightRadius: 4, backgroundColor: '#2a6ff3' }}>
                                    <Text style={{ color: '#fff', fontFamily: theme.font.medium, fontSize: 14, lineHeight: 20 }}>{tx('What should I restock before Friday?')}</Text>
                                </View>
                                <View style={{ alignSelf: 'flex-start', maxWidth: '92%', paddingHorizontal: 14, paddingVertical: 10, borderRadius: 18, borderBottomLeftRadius: 4, backgroundColor: 'rgba(255,255,255,0.1)' }}>
                                    <Text style={{ color: '#fff', fontFamily: theme.font.regular, fontSize: 14, lineHeight: 21 }}>
                                        {tx('Sugar 2 kg and cooking oil 1 L sell out around payday: order 40 and 24 now. Your paracetamol batch expires in 18 days, so put it on offer this week.')}
                                    </Text>
                                </View>
                                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                                    <Ionicons name="checkmark-circle" size={15} color="#7cf0b0" />
                                    <Text style={{ flex: 1, color: '#b7c4e4', fontFamily: theme.font.medium, fontSize: 12.5 }}>{tx('Nothing is ordered until you approve it.')}</Text>
                                </View>
                            </View>
                            <View style={{ flex: wide ? 1.2 : undefined, flexDirection: 'row', flexWrap: 'wrap', gap: 14 }}>
                                {AI_TOOLS.map((x) => (
                                    <View key={x.t} style={{ flexGrow: 1, flexBasis: wide ? 280 : 260, padding: 16, gap: 8, borderRadius: 20, borderWidth: 1, borderColor: 'rgba(255,255,255,0.1)', backgroundColor: 'rgba(255,255,255,0.05)' }}>
                                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                                            <View style={{ width: 36, height: 36, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: `${x.color}33` }}>
                                                <Ionicons name={x.icon} size={18} color={x.color} />
                                            </View>
                                            <Text style={{ flex: 1, color: '#fff', fontFamily: theme.font.bold, fontSize: 15 }}>{tx(x.t)}</Text>
                                        </View>
                                        <Text style={{ color: '#b7c4e4', fontFamily: theme.font.regular, fontSize: 13.5, lineHeight: 20 }}>{tx(x.s)}</Text>
                                    </View>
                                ))}
                            </View>
                        </View>
                        <Text style={{ color: '#b7c4e4', fontFamily: theme.font.medium, fontSize: 13, textAlign: 'center', marginTop: 26 }}>
                            {tx('Pay per answer in tokens. Pick Standard for deeper answers or Economy for quick ones. Your welcome tokens pay for questions too.')}
                        </Text>
                    </View>
                </View>

                {/* ================= everything, at a glance */}
                <View {...anchor('everything')} style={[section, { paddingTop: wide ? 40 : 20, paddingBottom: wide ? 70 : 44 }]}>
                    <Title eyebrow={tx('Everything on WaziPOS')} title={tx('One app for the whole business —')} accent={tx('and everyone it serves.')} sub={tx('Selling, buying, stock, money, delivery and more. Use what you need today, switch on the rest as you grow.')} />
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 14 }}>
                        {EVERYTHING.map((g) => (
                            <View key={g.title} style={[{ flexGrow: 1, flexBasis: wide ? 250 : mid ? 260 : 300, padding: 18, gap: 12, borderRadius: 22, borderWidth: 1, borderColor: border, backgroundColor: theme.panel }, shadow(0.04)]}>
                                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                                    <View style={{ width: 38, height: 38, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: `${g.color}22` }}>
                                        <Ionicons name={g.icon} size={19} color={g.color} />
                                    </View>
                                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 16 }}>{tr(g.title)}</Text>
                                </View>
                                <View style={{ gap: 6 }}>
                                    {g.items.map((it) => (
                                        <View key={it} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                                            <View style={{ width: 5, height: 5, borderRadius: 3, backgroundColor: g.color }} />
                                            <Text style={[muted, { flex: 1, fontSize: 13.5, lineHeight: 19 }]}>{it}</Text>
                                        </View>
                                    ))}
                                </View>
                            </View>
                        ))}
                    </View>
                </View>

                {/* ================= onboarding: offline shop -> e-commerce */}
                <View {...anchor('online')} style={{ backgroundColor: theme.colors.surfaceAlt, paddingVertical: wide ? 90 : 56 }}>
                    <View style={[section, { flexDirection: wide ? 'row' : 'column-reverse', gap: wide ? 56 : 28, alignItems: 'center' }]}>
                        <View style={{ flex: 1, gap: 20 }}>
                            <Title center={false} eyebrow={tx('Easy onboarding')} title={tx('Any business,')} accent={tx('online in a day.')} sub={tx('No website to build, no developer, no second stock list. What you sell at the counter is what buyers nearby can order from their phones — a kiosk, a pharmacy, a depot or a hotel.')} />
                            {ONBOARD_STEPS.map((x, i) => (
                                <View key={x.t} style={{ flexDirection: 'row', gap: 14, marginTop: -10, marginBottom: 14 }}>
                                    <View style={[{ width: 38, height: 38, borderRadius: 12, alignItems: 'center', justifyContent: 'center' }, gradient(G1, G2)]}>
                                        <Ionicons name={x.icon} size={18} color="#fff" />
                                    </View>
                                    <View style={{ flex: 1, gap: 3 }}>
                                        <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 16 }}>{i + 1}. {tr(x.t)}</Text>
                                        <Text style={[muted, { fontSize: 14, lineHeight: 21 }]}>{tr(x.s)}</Text>
                                    </View>
                                </View>
                            ))}
                            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
                                {[tx("Free welcome tokens"), tx("Pay per order — no monthly fee"), tx("An agent can set it up for you")].map((t) => (
                                    <View key={t} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, height: 34, paddingHorizontal: 12, borderRadius: 999, backgroundColor: theme.colors.primarySoft }}>
                                        <Ionicons name="checkmark-circle" size={15} color={theme.primary} />
                                        <Text style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 12.5 }}>{t}</Text>
                                    </View>
                                ))}
                            </View>
                            {!isAuthed ? (
                                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginTop: 4 }}>
                                    <PrimaryButton label={tx('Put my business online')} onPress={() => register('retailer')} />
                                    <GhostButton label={tx('Get an agent’s help')} icon="people-outline" onPress={() => register('agent')} />
                                </View>
                            ) : null}
                        </View>
                        <View style={{ flex: 1, width: '100%', maxWidth: 560 }}>
                            <Photo id={PHOTOS.duka} height={wide ? 460 : 320} style={shadow(0.18)} />
                            <FloatCard icon="globe-outline" color={G1} sub={tx('Now online')} title={tx('Mama Njeri\'s Shop · 1.2 km')} style={{ top: 18, left: wide ? -30 : 10 }} />
                            <FloatCard icon="bag-check" color={PALETTE.success} sub={tx('New order · paid')} title={tx('3 items · pickup at 5 pm')} style={{ bottom: 18, right: wide ? -24 : 10 }} />
                        </View>
                    </View>
                </View>

                {/* ================= side hustle: monitor remotely */}
                <View {...anchor('remote')} style={[{ paddingVertical: wide ? 90 : 56, overflow: 'hidden' }, gradient('#0b1733', '#102a63', 150)]}>
                    <View style={[{ position: 'absolute', width: 500, height: 500, borderRadius: 250, top: -200, left: -160, opacity: 0.22 }, gradient(G1, G2)]} />
                    <View style={[section, { flexDirection: wide ? 'row' : 'column', gap: wide ? 52 : 28, alignItems: wide ? 'center' : 'stretch' }]}>
                        <View style={{ flex: wide ? 1.1 : undefined }}>
                            <Title dark center={!wide} eyebrow={tx('For side hustlers')} title={tx('Full-time job? Your business')} accent={tx('still runs like you’re there.')} sub={tx('Most owners can’t stand at the counter all day. WaziPOS keeps you in charge from the office, the road or home — and makes sure staff know you can see everything.')} />
                            <View style={{ gap: 11, marginTop: -8 }}>
                                {SIDE_HUSTLE.map((pt) => (
                                    <Check key={pt} text={pt} color="#7cc4ff" dark />
                                ))}
                            </View>
                            {!isAuthed ? (
                                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginTop: 26, justifyContent: wide ? 'flex-start' : 'center' }}>
                                    <PrimaryButton light label={tx('Start my side hustle')} onPress={() => register('retailer')} />
                                </View>
                            ) : null}
                        </View>
                        {/* what the owner sees at lunchtime */}
                        <View style={[{ flex: wide ? 0.9 : undefined, maxWidth: 440, width: '100%', alignSelf: 'center', borderRadius: 28, padding: 20, gap: 12, backgroundColor: 'rgba(255,255,255,0.07)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.14)' }, isWeb ? ({ backdropFilter: 'blur(14px)' } as any) : null]}>
                            <View style={{ flexDirection: 'row', gap: 12, justifyContent: 'space-between', alignItems: 'center' }}>
                                <Text style={{ flexShrink: 1, color: '#fff', fontFamily: theme.font.bold, fontSize: 15.5 }}>{tx('Today · Mama Njeri\'s Shop')}</Text>
                                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                                    <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: PALETTE.success }} />
                                    <Text style={{ color: '#b7c4e4', fontFamily: theme.font.semibold, fontSize: 12 }}>{tx('Live')}</Text>
                                </View>
                            </View>
                            <View style={{ flexDirection: 'row', gap: 10 }}>
                                {[['Sales', 'KES 18,400'], ['Orders', '27'], ['Profit', 'KES 4,120']].map(([k, v]) => (
                                    <View key={k} style={{ flex: 1, padding: 12, borderRadius: 16, backgroundColor: 'rgba(255,255,255,0.08)' }}>
                                        <Text style={{ color: '#b7c4e4', fontFamily: theme.font.medium, fontSize: 11.5 }}>{k}</Text>
                                        <Text style={{ color: '#fff', fontFamily: theme.font.bold, fontSize: 15 }}>{v}</Text>
                                    </View>
                                ))}
                            </View>
                            {[
                                { icon: 'checkmark-circle' as IconName, c: PALETTE.success, t: tx("Morning shift closed — cash counted matches") },
                                { icon: 'warning' as IconName, c: PALETTE.warning, t: tx("Cooking oil 3L: 4 sold, stock down 6 — review") },
                                { icon: 'hourglass' as IconName, c: '#ef4444', t: '2 lines expire within 30 days' },
                                { icon: 'cube' as IconName, c: '#7cc4ff', t: tx("Restock suggestion ready — approve") },
                            ].map((a) => (
                                <View key={a.t} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, padding: 11, borderRadius: 14, backgroundColor: 'rgba(0,0,0,0.18)' }}>
                                    <Ionicons name={a.icon} size={17} color={a.c} />
                                    <Text style={{ flex: 1, color: '#dbe4f8', fontFamily: theme.font.medium, fontSize: 13 }}>{a.t}</Text>
                                </View>
                            ))}
                        </View>
                    </View>
                </View>

                {/* ================= retailers: better suppliers, better deals */}
                <View {...anchor('suppliers')} style={[section, { paddingVertical: wide ? 90 : 56 }]}>
                    <View style={{ flexDirection: wide ? 'row' : 'column', gap: wide ? 52 : 28, alignItems: wide ? 'center' : 'stretch' }}>
                        <View style={{ flex: wide ? 1.1 : undefined }}>
                            <Title center={!wide} eyebrow={tx('Shop for suppliers')} title={tx('Retailers: buy better,')} accent={tx('keep more of every sale.')} sub={tx('Stop calling around for prices. Wholesalers and distributors compete for your orders on WaziPOS — you pick the best price, deal and delivery.')} />
                            <View style={{ gap: 11, marginTop: -8 }}>
                                {SUPPLIER_POINTS.map((pt) => <Check key={pt} text={pt} />)}
                            </View>
                            {!isAuthed ? (
                                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginTop: 26, justifyContent: wide ? 'flex-start' : 'center' }}>
                                    <PrimaryButton label={tx('Find better suppliers')} onPress={() => register('retailer')} />
                                    <GhostButton label={tx('I’m a supplier')} icon="cube-outline" onPress={() => register('wholesalers')} />
                                </View>
                            ) : null}
                        </View>
                        {/* a restock comparison */}
                        <View style={[{ flex: wide ? 0.9 : undefined, maxWidth: 460, width: '100%', alignSelf: 'center', borderRadius: 28, padding: 18, gap: 10, borderWidth: 1, borderColor: border, backgroundColor: theme.panel }, shadow(0.08)]}>
                            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15.5 }}>{tx('Sugar 2 kg × 10 · bale')}</Text>
                            <Text style={[muted, { fontSize: 12.5, marginTop: -6 }]}>{tx('3 suppliers near you')}</Text>
                            {SUPPLIER_QUOTES.map((q) => (
                                <View key={q.name} style={{ padding: 13, gap: 4, borderRadius: 16, borderWidth: q.best ? 1.5 : 1, borderColor: q.best ? PALETTE.success : border, backgroundColor: q.best ? `${PALETTE.success}12` : 'transparent' }}>
                                    <View style={{ flexDirection: 'row', gap: 12, justifyContent: 'space-between', alignItems: 'center' }}>
                                        <Text style={{ flexShrink: 1, color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{tr(q.name)}</Text>
                                        <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{tr(q.price)}</Text>
                                    </View>
                                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
                                        <Text style={[muted, { fontSize: 12, flexShrink: 1 }]}>{tr(q.place)}</Text>
                                        <Text style={{ color: q.best ? PALETTE.success : theme.textDark, fontFamily: theme.font.semibold, fontSize: 12 }}>{tr(q.deal)}</Text>
                                    </View>
                                </View>
                            ))}
                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingTop: 4 }}>
                                <Ionicons name="trending-down" size={16} color={PALETTE.success} />
                                <Text style={{ color: PALETTE.success, fontFamily: theme.font.bold, fontSize: 13 }}>{tx('You save KES 1,700 on 10 bales')}</Text>
                            </View>
                        </View>
                    </View>
                </View>

                {/* ================= inventory intelligence */}
                <View {...anchor('inventory')} style={{ backgroundColor: theme.colors.surfaceAlt, paddingVertical: wide ? 90 : 56 }}>
                    <View style={section}>
                        <Title eyebrow={tx('Inventory you can trust')} title={tx('Every item counted,')} accent={tx('every shilling accounted for.')} sub={tx('Know what’s about to expire, what makes you money and what’s just sitting there — then act before it costs you.')} />
                        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 16 }}>
                            {INVENTORY_HIGHLIGHTS.map((h) => (
                                <View key={h.title} style={[{ flexGrow: 1, flexBasis: wide ? 300 : 280, borderRadius: 26, overflow: 'hidden', borderWidth: 1, borderColor: border, backgroundColor: theme.panel }, shadow(0.06)]}>
                                    <View style={{ height: 5, backgroundColor: h.color }} />
                                    <View style={{ padding: 22, gap: 12 }}>
                                        <View style={{ width: 46, height: 46, borderRadius: 15, alignItems: 'center', justifyContent: 'center', backgroundColor: `${h.color}1f` }}>
                                            <Ionicons name={h.icon} size={23} color={h.color} />
                                        </View>
                                        <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 18.5, letterSpacing: -0.3 }}>{tr(h.title)}</Text>
                                        <Text style={[muted, { fontSize: 14, lineHeight: 21 }]}>{tr(h.text)}</Text>
                                        <View style={{ gap: 9, marginTop: 2 }}>
                                            {h.points.map((pt) => <Check key={pt} text={pt} color={h.color} />)}
                                        </View>
                                    </View>
                                </View>
                            ))}
                        </View>
                        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 14, marginTop: 18 }}>
                            {INVENTORY.map((x) => (
                                <View key={x.title} style={[{ flexGrow: 1, flexBasis: wide ? 200 : 260, padding: 18, gap: 8, borderRadius: 22, borderWidth: 1, borderColor: border, backgroundColor: theme.panel }]}>
                                    <View style={{ width: 40, height: 40, borderRadius: 13, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.colors.primarySoft }}>
                                        <Ionicons name={x.icon} size={19} color={theme.primary} />
                                    </View>
                                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15.5 }}>{tr(x.title)}</Text>
                                    <Text style={[muted, { fontSize: 13, lineHeight: 19 }]}>{tr(x.text)}</Text>
                                </View>
                            ))}
                        </View>
                    </View>
                </View>

                {/* ================= industries */}
                <View {...anchor('industries')} style={[section, { paddingTop: wide ? 50 : 30, paddingBottom: wide ? 80 : 50 }]}>
                    <Title eyebrow={tx('Industries')} title={tx('Built for the way your')} accent={tx('industry trades.')} sub={tx('FMCG, pharmaceuticals, food & catering, and electricals & electronics — from the factory floor to the customer’s door.')} />
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 16 }}>
                        {INDUSTRIES.map((ind) => (
                            <View key={ind.title} style={[{ flexGrow: 1, flexBasis: wide ? 250 : mid ? 300 : 280, borderRadius: 26, overflow: 'hidden', borderWidth: 1, borderColor: border, backgroundColor: theme.panel }, shadow(0.06)]}>
                                <View style={[{ padding: 20, gap: 12, minHeight: 150, justifyContent: 'flex-end', overflow: 'hidden' }, gradient(ind.colors[0], ind.colors[1])]}>
                                    <View style={{ position: 'absolute', right: -14, top: -16, opacity: 0.18 }}>
                                        <Ionicons name={ind.icon} size={140} color="#fff" />
                                    </View>
                                    <View style={{ width: 46, height: 46, borderRadius: 15, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.22)' }}>
                                        <Ionicons name={ind.icon} size={23} color="#fff" />
                                    </View>
                                    <View>
                                        <Text style={{ color: '#fff', fontFamily: theme.font.bold, fontSize: 20, letterSpacing: -0.4 }}>{tr(ind.title)}</Text>
                                        <Text style={{ color: 'rgba(255,255,255,0.85)', fontFamily: theme.font.medium, fontSize: 12.5, marginTop: 2 }}>{tr(ind.examples)}</Text>
                                    </View>
                                </View>
                                <View style={{ padding: 20, gap: 10 }}>
                                    {ind.points.map((pt) => (
                                        <Check key={pt} text={pt} color={ind.colors[0]} />
                                    ))}
                                </View>
                            </View>
                        ))}
                    </View>
                </View>

                {/* ================= the chain (navy band) */}
                <View {...anchor('chain')} style={[{ paddingVertical: wide ? 90 : 56, overflow: 'hidden' }, gradient('#0b1733', '#102a63', 160)]}>
                    <View style={[{ position: 'absolute', width: 520, height: 520, borderRadius: 260, top: -200, left: '55%', opacity: 0.25 }, gradient(G1, G2)]} />
                    <View style={section}>
                        <View style={{ flexDirection: wide ? 'row' : 'column', alignItems: wide ? 'flex-end' : 'flex-start', justifyContent: 'space-between', gap: 18, marginBottom: 40 }}>
                            <View style={{ gap: 10, maxWidth: 620 }}>
                                <Eyebrow text={tx('B2B2C, made simple')} dark />
                                <Text style={{ color: '#fff', fontFamily: theme.font.bold, fontSize: h2, lineHeight: h2 * 1.12, letterSpacing: -1 }}>
                                    {tx('From manufacturer to client in')} <Text style={gradientText('#7cc4ff')}>{tx('one flow.')}</Text>
                                </Text>
                            </View>
                            <Text style={{ color: '#b7c4e4', fontFamily: theme.font.medium, fontSize: 15, lineHeight: 24, maxWidth: 420 }}>
                                {tx('One product master, live prices and discounts all the way down, orders and payments all the way up. Nobody re-types a thing.')}
                            </Text>
                        </View>
                        <View style={{ flexDirection: wide ? 'row' : 'column', gap: wide ? 0 : 12, alignItems: 'stretch' }}>
                            {CHAIN.map((c, i) => (
                                <View key={c.title} style={{ flex: 1, flexDirection: wide ? 'row' : 'column', alignItems: 'center' }}>
                                    <View style={{ flex: 1, width: '100%', padding: 18, gap: 10, borderRadius: 22, backgroundColor: 'rgba(255,255,255,0.06)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.12)' }}>
                                        <View style={[{ width: 46, height: 46, borderRadius: 15, alignItems: 'center', justifyContent: 'center' }, gradient(G1, G2)]}>
                                            <Ionicons name={c.icon} size={22} color="#fff" />
                                        </View>
                                        <Text style={{ color: '#7cc4ff', fontFamily: theme.font.bold, fontSize: 11, letterSpacing: 1.4 }}>0{i + 1}</Text>
                                        <Text style={{ color: '#fff', fontFamily: theme.font.bold, fontSize: 17 }}>{tr(c.title)}</Text>
                                        <Text style={{ color: '#b7c4e4', fontFamily: theme.font.medium, fontSize: 13, lineHeight: 19 }}>{tr(c.text)}</Text>
                                    </View>
                                    {i < CHAIN.length - 1 ? (
                                        <View style={{ paddingHorizontal: wide ? 6 : 0, paddingVertical: wide ? 0 : 2 }}>
                                            <Ionicons name={wide ? 'chevron-forward' : 'chevron-down'} size={20} color="#7cc4ff" />
                                        </View>
                                    ) : null}
                                </View>
                            ))}
                        </View>
                        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 14, marginTop: 34 }}>
                            {PILLARS.map((p) => (
                                <View key={p.title} style={{ flexGrow: 1, flexBasis: wide ? 300 : 260, padding: 20, gap: 10, borderRadius: 22, backgroundColor: 'rgba(255,255,255,0.04)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.1)' }}>
                                    <View style={{ width: 40, height: 40, borderRadius: 13, alignItems: 'center', justifyContent: 'center', backgroundColor: `${p.color}2e` }}>
                                        <Ionicons name={p.icon} size={20} color={p.color === G1 ? '#7cc4ff' : p.color} />
                                    </View>
                                    <Text style={{ color: '#fff', fontFamily: theme.font.bold, fontSize: 16.5 }}>{tr(p.title)}</Text>
                                    <Text style={{ color: '#b7c4e4', fontFamily: theme.font.medium, fontSize: 13.5, lineHeight: 21 }}>{tr(p.text)}</Text>
                                </View>
                            ))}
                        </View>
                        <View style={{ marginTop: 34, gap: 14 }}>
                            <Text style={{ color: '#fff', fontFamily: theme.font.bold, fontSize: 18 }}>{tx('Everyone in the chain is covered')}</Text>
                            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                                {EVERYONE.map((e) => (
                                    <View key={e} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999, backgroundColor: 'rgba(255,255,255,0.07)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.14)' }}>
                                        <Ionicons name="checkmark-circle" size={14} color="#7cc4ff" />
                                        <Text style={{ color: '#dbe4f8', fontFamily: theme.font.semibold, fontSize: 13 }}>{e}</Text>
                                    </View>
                                ))}
                            </View>
                        </View>
                    </View>
                </View>

                {/* ================= every stakeholder */}
                <View {...anchor('stakeholders')} style={[section, { paddingVertical: wide ? 90 : 56 }]}>
                    <Title eyebrow={tx('No one left out')} title={tx('Built for every link in the chain')} accent={tx('— and the people in between.')} sub={tx('Pick who you are. Every role gets its own tools, its own payouts and the same connected network.')} />
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingBottom: 6, justifyContent: wide ? 'center' : 'flex-start', flexGrow: 1 }}>
                        {STAKEHOLDERS.map((s) => {
                            const on = s.key === active;
                            return (
                                <Pressable
                                    key={s.key}
                                    onPress={() => setActive(s.key)}
                                    style={[{ flexDirection: 'row', alignItems: 'center', gap: 7, height: 42, paddingHorizontal: 16, borderRadius: 999, borderWidth: 1, borderColor: on ? 'transparent' : border }, on ? gradient(G1, G2, 100) : { backgroundColor: theme.panel }]}
                                >
                                    <Ionicons name={s.icon} size={16} color={on ? '#fff' : theme.textDark} />
                                    <Text style={{ color: on ? '#fff' : theme.text, fontFamily: theme.font.semibold, fontSize: 13.5 }}>{tr(s.label)}</Text>
                                </Pressable>
                            );
                        })}
                    </ScrollView>
                    <View style={[{ marginTop: 24, flexDirection: wide ? 'row' : 'column', gap: wide ? 40 : 22, alignItems: 'center', padding: wide ? 28 : 16, borderRadius: 32, borderWidth: 1, borderColor: border, backgroundColor: theme.panel }, shadow(0.07)]}>
                        <Photo id={current.image} height={wide ? 380 : 240} radius={24} style={{ flex: wide ? 1 : undefined, width: wide ? undefined : '100%' }} />
                        <View style={{ flex: wide ? 1.05 : undefined, gap: 16, width: wide ? undefined : '100%' }}>
                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                                <View style={[{ width: 42, height: 42, borderRadius: 14, alignItems: 'center', justifyContent: 'center' }, gradient(G1, G2)]}>
                                    <Ionicons name={current.icon} size={20} color="#fff" />
                                </View>
                                <Text style={{ color: theme.primary, fontFamily: theme.font.bold, fontSize: 13, letterSpacing: 1.2 }}>{current.label.toUpperCase()}</Text>
                            </View>
                            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: wide ? 28 : 22, lineHeight: wide ? 34 : 28, letterSpacing: -0.6 }}>{current.headline}</Text>
                            <View style={{ gap: 11 }}>
                                {current.points.map((pt) => <Check key={pt} text={pt} />)}
                            </View>
                            {!isAuthed ? (
                                <View style={{ flexDirection: 'row', marginTop: 4 }}>
                                    <PrimaryButton label={current.cta} onPress={() => register(current.key)} />
                                </View>
                            ) : null}
                        </View>
                    </View>
                </View>

                {/* ================= secure payments */}
                <View {...anchor('payments')} style={[section, { paddingVertical: wide ? 90 : 56 }]}>
                    <View style={{ flexDirection: wide ? 'row' : 'column', gap: wide ? 56 : 28, alignItems: 'center' }}>
                        <View style={{ flex: 1, width: '100%', maxWidth: 540 }}>
                            <Photo id={PHOTOS.payPhone} height={wide ? 420 : 280} style={shadow(0.16)} />
                            <FloatCard icon="lock-closed" color={PALETTE.success} sub={tx('Held securely')} title={tx('Released on hand-over')} style={{ bottom: 20, left: wide ? -26 : 10 }} />
                        </View>
                        <View style={{ flex: 1.1, gap: 8 }}>
                            <Title center={false} eyebrow={tx('Safe & secure payments')} title={tx('Everyone paid,')} accent={tx('nobody exposed.')} sub={tx('Powered by JamboPay, Kenya\'s leading fintech. Buyers pay once by mobile money into WaziPOS escrow; sellers are paid to their collection wallet when goods leave, riders to their own wallet on delivery, couriers on receipt.')} />
                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: -18, marginBottom: 22 }}>
                                <Text style={[muted, { fontSize: 13 }]}>{tx('Payments powered by')}</Text>
                                <JamboPayBadge size="lg" />
                            </View>
                            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginTop: -12 }}>
                                {PAYMENT_FLOW.map((p, i) => (
                                    <View key={p.title} style={{ flexGrow: 1, flexBasis: 230, padding: 16, gap: 8, borderRadius: 20, borderWidth: 1, borderColor: border, backgroundColor: theme.panel }}>
                                        <View style={{ flexDirection: 'row', gap: 12, alignItems: 'center', justifyContent: 'space-between' }}>
                                            <View style={{ width: 36, height: 36, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.colors.primarySoft }}>
                                                <Ionicons name={p.icon} size={18} color={theme.primary} />
                                            </View>
                                            <Text style={{ color: theme.colors.textSubtle, fontFamily: theme.font.bold, fontSize: 12 }}>{tx('STEP {value}', { value: i + 1 })}</Text>
                                        </View>
                                        <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15 }}>{tr(p.title)}</Text>
                                        <Text style={[muted, { fontSize: 13, lineHeight: 19 }]}>{tr(p.text)}</Text>
                                    </View>
                                ))}
                            </View>
                        </View>
                    </View>
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginTop: wide ? 40 : 26 }}>
                        {PAYMENT_SAFETY.map((p) => (
                            <View key={p.title} style={[{ flexGrow: 1, flexBasis: wide ? 330 : 260, flexDirection: 'row', gap: 12, padding: 16, borderRadius: 20, borderWidth: 1, borderColor: border, backgroundColor: theme.panel }, shadow(0.04)]}>
                                <View style={{ width: 40, height: 40, borderRadius: 13, alignItems: 'center', justifyContent: 'center', backgroundColor: `${PALETTE.success}1f` }}>
                                    <Ionicons name={p.icon} size={19} color={PALETTE.success} />
                                </View>
                                <View style={{ flex: 1, gap: 3 }}>
                                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15 }}>{tr(p.title)}</Text>
                                    <Text style={[muted, { fontSize: 13, lineHeight: 19 }]}>{tr(p.text)}</Text>
                                </View>
                            </View>
                        ))}
                    </View>
                </View>

                {/* ================= deliveries */}
                <View {...anchor('delivery')} style={[{ paddingVertical: wide ? 90 : 56 }, gradient(isDarkMode ? '#0b1733' : '#eaf2ff', isDarkMode ? '#08122b' : '#f5f8ff', 180)]}>
                    <View style={section}>
                        <Title eyebrow={tx('Seamless delivery')} title={tx('Across town or across the country —')} accent={tx('it arrives.')} sub={tx('When an order is ready, the seller\'s own staff or the nearest checked-in WaziPOS rider is offered the job. Long distances go through courier partners to an office near the buyer. Every handover is confirmed with a code, and email and SMS tell the next party.')} />
                        <View style={{ flexDirection: wide ? 'row' : 'column', gap: 16 }}>
                            <View style={{ flex: 1.3 }}>
                                <Photo id={PHOTOS.boda} height={wide ? 420 : 260} style={shadow(0.16)} />
                                <FloatCard icon="location" color={G1} sub={tx('Delivery code confirmed')} title={tx('Delivered · rider paid')} style={{ top: 18, right: 18 }} />
                            </View>
                            <View style={{ flex: 1, gap: 12 }}>
                                {DELIVERY_MODES.map((d) => (
                                    <View key={d.title} style={[{ flexDirection: 'row', alignItems: 'center', gap: 14, padding: 16, borderRadius: 20, borderWidth: 1, borderColor: border }, glass(isDarkMode)]}>
                                        <View style={[{ width: 46, height: 46, borderRadius: 15, alignItems: 'center', justifyContent: 'center' }, gradient(G1, G2)]}>
                                            <Ionicons name={d.icon} size={21} color="#fff" />
                                        </View>
                                        <View style={{ flex: 1 }}>
                                            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15.5 }}>{tr(d.title)}</Text>
                                            <Text style={[muted, { fontSize: 13 }]}>{tr(d.text)}</Text>
                                        </View>
                                    </View>
                                ))}
                                <Photo id={PHOTOS.handover} height={wide ? 120 : 150} radius={20} />
                            </View>
                        </View>

                        {/* courier partners, built in */}
                        <View style={[{ marginTop: 24, padding: wide ? 28 : 20, gap: 18, borderRadius: 28, borderWidth: 1, borderColor: border }, glass(isDarkMode)]}>
                            <View style={{ flexDirection: wide ? 'row' : 'column', justifyContent: 'space-between', alignItems: wide ? 'flex-end' : 'flex-start', gap: 10 }}>
                                <View style={{ gap: 6, maxWidth: 560 }}>
                                    <Eyebrow text={tx('Seamless courier integration')} />
                                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: wide ? 24 : 20, letterSpacing: -0.4 }}>{tx('Couriers plug straight into every order.')}</Text>
                                </View>
                                {!isAuthed ? <GhostButton label={tx('Join as a courier')} icon="airplane-outline" onPress={() => register('riders')} /> : null}
                            </View>
                            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 14 }}>
                                {COURIER_POINTS.map((c) => (
                                    <View key={c.t} style={{ flexGrow: 1, flexBasis: wide ? 220 : 260, flexDirection: 'row', gap: 12 }}>
                                        <View style={{ width: 40, height: 40, borderRadius: 13, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.colors.primarySoft }}>
                                            <Ionicons name={c.icon} size={19} color={theme.primary} />
                                        </View>
                                        <View style={{ flex: 1, gap: 3 }}>
                                            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15 }}>{tr(c.t)}</Text>
                                            <Text style={[muted, { fontSize: 13, lineHeight: 19 }]}>{tr(c.s)}</Text>
                                        </View>
                                    </View>
                                ))}
                            </View>
                        </View>
                    </View>
                </View>

                {/* ================= agents */}
                <View style={[section, { paddingVertical: wide ? 90 : 56 }]}>
                    <View style={[{ flexDirection: wide ? 'row' : 'column', borderRadius: 32, overflow: 'hidden' }, gradient('#0b1733', '#14306e', 120), shadow(0.18)]}>
                        <View style={{ flex: 1.1, padding: wide ? 40 : 24, gap: 14 }}>
                            <Eyebrow text={tx('A robust agency network')} dark />
                            <Text style={{ color: '#fff', fontFamily: theme.font.bold, fontSize: wide ? 32 : 24, lineHeight: wide ? 38 : 30, letterSpacing: -0.6 }}>
                                {tx('Real people in every town,')} <Text style={gradientText('#7cc4ff')}>{tx('getting businesses online.')}</Text>
                            </Text>
                            <View style={{ gap: 10 }}>
                                <Check dark color="#7cc4ff" text={tx('Agents register businesses, capture their location and set up their payout accounts')} />
                                <Check dark color="#7cc4ff" text={tx('Free welcome tokens, then pay per order with WaziPOS Tokens — no monthly fee')} />
                                <Check dark color="#7cc4ff" text={tx('Stocktakers help count opening stock and run independent stock takes')} />
                            </View>
                            {!isAuthed ? (
                                <View style={{ flexDirection: 'row', marginTop: 6 }}>
                                    <PrimaryButton light label={tx('Become an agent')} onPress={() => register('agent')} />
                                </View>
                            ) : null}
                        </View>
                        <View style={{ flex: 0.9, minHeight: 260 }}>
                            <Image source={photo(PHOTOS.butcher)} style={{ width: '100%', height: '100%', minHeight: 260 }} resizeMode="cover" />
                        </View>
                    </View>
                </View>

                {/* ================= people mosaic */}
                <View style={{ backgroundColor: theme.colors.surfaceAlt, paddingVertical: wide ? 90 : 56 }}>
                    <View style={section}>
                        <Title eyebrow={tx('The people we serve')} title={tx('Made for Kenyan commerce,')} accent={tx('from the duka to the depot.')} />
                        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 14 }}>
                            {[
                                { id: PHOTOS.vendorPhone, t: tx("Market traders"), s: tx("Orders and payments on the phone they already have") },
                                { id: PHOTOS.happyBuyer, t: tx("Happy buyers"), s: tx("Live discounts, delivery codes, no surprises") },
                                { id: PHOTOS.cargoRider, t: 'Riders', s: tx("Check in, get jobs, paid to your wallet") },
                                { id: PHOTOS.pharmacy, t: 'Pharmacies', s: tx("Prescriptions, quotes and batch-tracked medicine") },
                                { id: PHOTOS.foodVendor, t: tx("Food vendors"), s: tx("Menus, orders and riders in one place") },
                                { id: PHOTOS.market, t: 'Shoppers', s: tx("Open shops near you, first") },
                            ].map((x) => (
                                <View key={x.t} style={[{ flexGrow: 1, flexBasis: wide ? 340 : 280, height: wide ? 300 : 260, borderRadius: 26, overflow: 'hidden' }, shadow(0.1)]}>
                                    <Image source={photo(x.id, 900)} style={{ width: '100%', height: '100%' }} resizeMode="cover" />
                                    <View style={[{ position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: 18, paddingTop: 50, paddingBottom: 16 }, isWeb ? { backgroundImage: 'linear-gradient(180deg, rgba(11,23,51,0) 0%, rgba(11,23,51,0.88) 100%)' } : { backgroundColor: 'rgba(11,23,51,0.7)', paddingTop: 12 }]}>
                                        <Text style={{ color: '#fff', fontFamily: theme.font.bold, fontSize: 17 }}>{x.t}</Text>
                                        <Text style={{ color: '#dbe4f8', fontFamily: theme.font.medium, fontSize: 13 }}>{x.s}</Text>
                                    </View>
                                </View>
                            ))}
                        </View>
                    </View>
                </View>

                {/* ================= WaziPOS Credit (Lipa Baadaye) */}
                <View {...anchor('credit')} style={[{ paddingVertical: wide ? 90 : 56, overflow: 'hidden' }, gradient('#2e1065', '#6d28d9', 150)]}>
                    <View style={[{ position: 'absolute', width: 520, height: 520, borderRadius: 260, top: -220, right: -140, opacity: 0.3 }, gradient('#a78bfa', '#22b8f0')]} />
                    <View style={[section, { flexDirection: wide ? 'row' : 'column', gap: wide ? 48 : 28, alignItems: wide ? 'center' : 'stretch' }]}>
                        <View style={{ flex: wide ? 1.05 : undefined }}>
                            <Title dark center={!wide} eyebrow={tx('WaziPOS Credit')} title={tx('Lipa Baadaye —')} accent={tx('stock now, pay later.')} sub={tx('A licensed lender pays your supplier the moment you order. You repay in 7, 14 or 28 days by M-Pesa — early, or in parts.')} />
                            <View style={{ gap: 11, marginTop: -8 }}>
                                {CREDIT_POINTS.map((pt) => (
                                    <Check key={pt} text={pt} color="#c4b5fd" dark />
                                ))}
                            </View>
                            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 22 }}>
                                {CREDIT_SEGMENTS.map((c) => (
                                    <View key={c.t} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, height: 38, paddingHorizontal: 14, borderRadius: 999, backgroundColor: 'rgba(255,255,255,0.1)' }}>
                                        <Ionicons name={c.icon} size={16} color="#c4b5fd" />
                                        <Text style={{ color: '#ede9fe', fontFamily: theme.font.semibold, fontSize: 13 }}>{tr(c.t)}</Text>
                                    </View>
                                ))}
                            </View>
                            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginTop: 28, justifyContent: wide ? 'flex-start' : 'center' }}>
                                {isAuthed ? (
                                    <PrimaryButton label={tx('My credit')} icon="time-outline" onPress={() => router.push('/credit' as any)} light />
                                ) : (
                                    <>
                                        <PrimaryButton label={tx('Buy now, pay later')} onPress={() => register('retailer')} light />
                                        <GhostButton label={tx('Lend on WaziPOS')} icon="business-outline" onPress={() => register('lenders')} dark />
                                    </>
                                )}
                            </View>
                        </View>

                        {/* the offer card a trader sees at checkout */}
                        <View style={[{ flex: wide ? 0.95 : undefined, maxWidth: 480, width: '100%', alignSelf: 'center', borderRadius: 28, padding: 22, gap: 14, backgroundColor: 'rgba(255,255,255,0.08)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.16)' }, isWeb ? ({ backdropFilter: 'blur(14px)' } as any) : null]}>
                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                                <View style={{ width: 44, height: 44, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: '#8b5cf6' }}>
                                    <Ionicons name="time" size={22} color="#fff" />
                                </View>
                                <View style={{ flex: 1 }}>
                                    <Text style={{ color: '#fff', fontFamily: theme.font.bold, fontSize: 16 }}>{tx('Restock order · KES 20,000')}</Text>
                                    <Text style={{ color: '#c4b5fd', fontFamily: theme.font.medium, fontSize: 12.5 }}>{tx('Paid now by your lender')}</Text>
                                </View>
                            </View>
                            <View style={{ flexDirection: 'row', gap: 8 }}>
                                {[{ d: 7, x: '+KES 540' }, { d: 14, x: '+KES 840' }, { d: 28, x: '+KES 1,240' }].map((t, i) => (
                                    <View key={t.d} style={{ flex: 1, paddingVertical: 12, borderRadius: 16, alignItems: 'center', backgroundColor: i === 1 ? '#8b5cf6' : 'rgba(255,255,255,0.1)' }}>
                                        <Text style={{ color: '#fff', fontFamily: theme.font.bold, fontSize: 18 }}>{tx('{d} days', { d: t.d })}</Text>
                                        <Text style={{ color: 'rgba(255,255,255,0.85)', fontFamily: theme.font.semibold, fontSize: 11.5 }}>{t.x}</Text>
                                    </View>
                                ))}
                            </View>
                            <View style={{ gap: 6, padding: 14, borderRadius: 18, backgroundColor: 'rgba(0,0,0,0.18)' }}>
                                {[[tx("Interest (3% · 14 days)"), 'KES 600'], [tx("Admin fee (1%)"), 'KES 200'], [tx("Excise duty (20% of the fee)"), 'KES 40']].map(([k, v]) => (
                                    <View key={k} style={{ flexDirection: 'row', gap: 12, justifyContent: 'space-between' }}>
                                        <Text style={{ flexShrink: 1, color: '#ddd6fe', fontFamily: theme.font.medium, fontSize: 13 }}>{k}</Text>
                                        <Text style={{ color: '#fff', fontFamily: theme.font.semibold, fontSize: 13 }}>{v}</Text>
                                    </View>
                                ))}
                                <View style={{ height: 1, backgroundColor: 'rgba(255,255,255,0.15)', marginVertical: 4 }} />
                                <View style={{ flexDirection: 'row', gap: 12, justifyContent: 'space-between' }}>
                                    <Text style={{ flexShrink: 1, color: '#fff', fontFamily: theme.font.bold, fontSize: 14 }}>{tx('You repay in 14 days')}</Text>
                                    <Text style={{ color: '#fff', fontFamily: theme.font.bold, fontSize: 16 }}>{tx('KES 20,840')}</Text>
                                </View>
                            </View>
                            <Text style={{ color: '#c4b5fd', fontFamily: theme.font.medium, fontSize: 12, lineHeight: 18 }}>
                                {tx('Example with a lender\'s sample rates. Loans come from CBK- and SASRA-licensed lenders; repayments go straight to them by M-Pesa.')}
                            </Text>
                        </View>
                    </View>
                </View>

                {/* ================= WaziPOS Cover (micro-insurance) */}
                <View {...anchor('cover')} style={[section, { paddingVertical: wide ? 90 : 56 }]}>
                    <Title eyebrow={tx('WaziPOS Cover')} title={tx('Insurance that costs less')} accent={tx('than a soda.')} sub={tx('Five micro-policies made for small businesses and riders. Opt in with one tap at checkout, when you go on duty or at the till — and see exactly what you\'d get back before you pay.')} />
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 14 }}>
                        {COVER_PLANS.map((c) => (
                            <View key={c.name} style={[{ flexGrow: 1, flexBasis: wide ? 200 : mid ? 260 : 280, borderRadius: 26, overflow: 'hidden', borderWidth: 1, borderColor: border, backgroundColor: theme.panel }, shadow(0.06)]}>
                                <View style={[{ padding: 18, gap: 10, minHeight: 120, justifyContent: 'flex-end', overflow: 'hidden' }, gradient(c.color, `${c.color}cc`, 140)]}>
                                    <View style={{ position: 'absolute', right: -12, top: -12, opacity: 0.18 }}>
                                        <Ionicons name={c.icon} size={110} color="#fff" />
                                    </View>
                                    <View style={{ width: 42, height: 42, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.22)' }}>
                                        <Ionicons name={c.icon} size={21} color="#fff" />
                                    </View>
                                    <Text style={{ color: '#fff', fontFamily: theme.font.bold, fontSize: 19, letterSpacing: -0.3 }}>{tr(c.name)}</Text>
                                </View>
                                <View style={{ padding: 16, gap: 8 }}>
                                    <Text style={{ color: theme.text, fontFamily: theme.font.medium, fontSize: 14, lineHeight: 20 }}>{tr(c.text)}</Text>
                                    <Text style={{ color: c.color, fontFamily: theme.font.bold, fontSize: 13.5 }}>{tr(c.price)}</Text>
                                </View>
                            </View>
                        ))}
                    </View>
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10, justifyContent: 'center', marginTop: 24 }}>
                        {[
                            { icon: 'flash-outline' as IconName, t: tx("Opt in where the risk is") },
                            { icon: 'calculator-outline' as IconName, t: tx("Live price & payout") },
                            { icon: 'pricetag-outline' as IconName, t: tx("Cheaper with Shop guard") },
                            { icon: 'phone-portrait-outline' as IconName, t: tx("Pay by M-Pesa") },
                            { icon: 'document-text-outline' as IconName, t: tx("Claim in the app") },
                        ].map((x) => (
                            <View key={x.t} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, height: 38, paddingHorizontal: 14, borderRadius: 999, backgroundColor: theme.colors.surfaceAlt }}>
                                <Ionicons name={x.icon} size={16} color={theme.primary} />
                                <Text style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 13 }}>{x.t}</Text>
                            </View>
                        ))}
                    </View>
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12, justifyContent: 'center', marginTop: 26 }}>
                        {isAuthed ? (
                            <PrimaryButton label={tx('Get covered')} icon="shield-checkmark-outline" onPress={() => router.push('/insurance' as any)} />
                        ) : (
                            <PrimaryButton label={tx('Get covered')} icon="shield-checkmark-outline" onPress={() => register('customer')} />
                        )}
                    </View>
                    <Text style={[muted, { fontSize: 12, textAlign: 'center', marginTop: 12 }]}>{tx('Arranged with a licensed insurance partner. Opt in now to lock your quote.')}</Text>
                </View>

                {/* ================= jobs board */}
                <View {...anchor('jobs')} style={[{ paddingVertical: wide ? 90 : 56, overflow: 'hidden' }, gradient('#0b1733', '#14306e', 150)]}>
                    <View style={[{ position: 'absolute', width: 480, height: 480, borderRadius: 240, bottom: -220, right: -120, opacity: 0.28 }, gradient(G2, '#8b5cf6')]} />
                    <View style={section}>
                        <Title dark eyebrow={tx('WaziPOS Jobs')} title={tx('Hire the right people.')} accent={tx('Find the right job.')} sub={tx('A jobs board built into WaziPOS: businesses advertise permanent posts and locum cover, and every member can apply — from pharmacists and technologists to cashiers, chefs, riders and sales staff.')} />
                        <View style={{ flexDirection: wide ? 'row' : 'column', gap: 16 }}>
                            {[
                                { icon: 'person' as IconName, title: tx('For job seekers'), points: JOBS_SEEKERS },
                                { icon: 'business' as IconName, title: tx('For employers'), points: JOBS_EMPLOYERS },
                            ].map((col) => (
                                <View key={col.title} style={{ flex: wide ? 1 : undefined, padding: wide ? 28 : 20, gap: 16, borderRadius: 28, borderWidth: 1, borderColor: 'rgba(255,255,255,0.12)', backgroundColor: 'rgba(255,255,255,0.06)' }}>
                                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                                        <View style={[{ width: 44, height: 44, borderRadius: 14, alignItems: 'center', justifyContent: 'center' }, gradient(G1, G2)]}>
                                            <Ionicons name={col.icon} size={21} color="#fff" />
                                        </View>
                                        <Text style={{ color: '#fff', fontFamily: theme.font.bold, fontSize: 20 }}>{col.title}</Text>
                                    </View>
                                    <View style={{ gap: 11 }}>
                                        {col.points.map((pt) => (
                                            <Check key={pt} text={pt} color="#7cc4ff" dark />
                                        ))}
                                    </View>
                                </View>
                            ))}
                        </View>
                        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12, justifyContent: 'center', marginTop: 28 }}>
                            {[
                                { icon: 'briefcase-outline' as IconName, t: tx("Permanent & locum") },
                                { icon: 'shield-checkmark-outline' as IconName, t: tx("Licence-ready (PPB, KMPDC, NCK)") },
                                { icon: 'share-social-outline' as IconName, t: tx("Share jobs anywhere") },
                                { icon: 'notifications-outline' as IconName, t: tx("Applicants kept in the loop") },
                            ].map((c) => (
                                <View key={c.t} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, height: 38, paddingHorizontal: 14, borderRadius: 999, backgroundColor: 'rgba(255,255,255,0.08)' }}>
                                    <Ionicons name={c.icon} size={16} color="#7cc4ff" />
                                    <Text style={{ color: '#dbe4f8', fontFamily: theme.font.semibold, fontSize: 13 }}>{c.t}</Text>
                                </View>
                            ))}
                        </View>
                        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12, justifyContent: 'center', marginTop: 28 }}>
                            {isAuthed ? (
                                <>
                                    <PrimaryButton label={tx('Browse jobs')} icon="search" onPress={() => router.push('/jobs' as any)} light />
                                    <GhostButton label={tx('Post a job')} icon="megaphone-outline" onPress={() => router.push('/jobAdverts' as any)} dark />
                                </>
                            ) : (
                                <>
                                    <PrimaryButton label={tx('Find a job')} icon="search" onPress={() => register('jobs')} light />
                                    <GhostButton label={tx('Hire with WaziPOS')} icon="megaphone-outline" onPress={() => register('retailer')} dark />
                                </>
                            )}
                        </View>
                    </View>
                </View>

                {/* ================= more services */}
                <View {...anchor('services')} style={[section, { paddingVertical: wide ? 90 : 56 }]}>
                    <Title eyebrow={tx('More from WaziPOS')} title={tx('One account,')} accent={tx('many ways to get paid.')} sub={tx('The same secure mobile-money rails power services beyond the shop counter.')} />
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 16 }}>
                        {MORE_SERVICES.map((m) => (
                            <View key={m.title} style={[{ flexGrow: 1, flexBasis: wide ? 320 : 280, borderRadius: 26, overflow: 'hidden', borderWidth: 1, borderColor: border, backgroundColor: theme.panel }, shadow(0.06)]}>
                                <View style={[{ height: 120, padding: 20, justifyContent: 'flex-end' }, gradient(m.colors[0], m.colors[1])]}>
                                    <View style={{ position: 'absolute', right: -10, top: -14, opacity: 0.2 }}>
                                        <Ionicons name={m.icon} size={130} color="#fff" />
                                    </View>
                                    <View style={{ width: 48, height: 48, borderRadius: 16, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.22)' }}>
                                        <Ionicons name={m.icon} size={24} color="#fff" />
                                    </View>
                                </View>
                                <View style={{ padding: 20, gap: 8 }}>
                                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 19 }}>{tr(m.title)}</Text>
                                    <Text style={[muted, { fontSize: 14, lineHeight: 21 }]}>{tr(m.text)}</Text>
                                </View>
                            </View>
                        ))}
                    </View>
                </View>

                {/* ================= final CTA */}
                <View style={[section, { paddingBottom: wide ? 80 : 48 }]}>
                    <View style={[{ borderRadius: 36, padding: wide ? 56 : 28, gap: 18, alignItems: 'center', overflow: 'hidden' }, gradient(G1, '#0f4bd1', 120), shadow(0.25, '42,111,243')]}>
                        <View style={[{ position: 'absolute', width: 420, height: 420, borderRadius: 210, right: -120, top: -180, opacity: 0.35 }, gradient(G2, '#ffffff')]} />
                        <Text style={{ color: '#fff', fontFamily: theme.font.bold, fontSize: wide ? 42 : 28, lineHeight: wide ? 48 : 34, letterSpacing: -1, textAlign: 'center', maxWidth: 760 }}>
                            {tx('Join the chain that connects the whole country.')}
                        </Text>
                        <Text style={{ color: 'rgba(255,255,255,0.88)', fontFamily: theme.font.medium, fontSize: 16, lineHeight: 25, textAlign: 'center', maxWidth: 620 }}>
                            {tx('Free to start. Shop as a customer today, open your business when you\'re ready — an agent near you can set it all up.')}
                        </Text>
                        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12, justifyContent: 'center' }}>
                            {isAuthed ? (
                                <PrimaryButton light label={tx('Go to your dashboard')} icon="grid" onPress={dashboard} />
                            ) : (
                                <>
                                    <PrimaryButton light label={tx('Create a free account')} onPress={() => register()} />
                                    <GhostButton dark label={tx('Sign in')} icon="log-in-outline" onPress={login} />
                                </>
                            )}
                        </View>
                    </View>
                </View>

                {/* ================= footer */}
                <View style={{ backgroundColor: NAVY, paddingVertical: 34 }}>
                    <View style={[section, { flexDirection: wide ? 'row' : 'column', alignItems: wide ? 'center' : 'flex-start', justifyContent: 'space-between', gap: 20 }]}>
                        <View style={{ gap: 8, maxWidth: 380 }}>
                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                                <Image source={require('@/assets/images/wazipos_icon.png')} style={{ width: 30, height: 30, borderRadius: 9 }} />
                                <Text style={{ color: '#fff', fontFamily: theme.font.bold, fontSize: 18 }}>{tx('WaziPOS')}</Text>
                            </View>
                            <Text style={{ color: '#9fb0d6', fontFamily: theme.font.medium, fontSize: 13, lineHeight: 20 }}>
                                {tx('Any business online in a day and in your pocket wherever you are — sell, restock from better suppliers, track expiries and profit, get paid, deliver, finance, insure and hire. From the manufacturer to the client.')}
                            </Text>
                        </View>
                        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 22 }}>
                            {NAV.map((n) => (
                                <Pressable key={n.key} onPress={() => goTo(n.key)} hitSlop={6}>
                                    <Text style={{ color: '#dbe4f8', fontFamily: theme.font.semibold, fontSize: 13.5 }}>{tr(n.label)}</Text>
                                </Pressable>
                            ))}
                        </View>
                        <View style={{ gap: 8, alignItems: wide ? 'flex-end' : 'flex-start' }}>
                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                                <Text style={{ color: '#9fb0d6', fontFamily: theme.font.medium, fontSize: 12.5 }}>{tx('Secure payments powered by')}</Text>
                                <JamboPayBadge />
                            </View>
                            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 16 }}>
                                {[
                                    { label: tx('Privacy'), path: '/privacy' },
                                    { label: tx('Terms'), path: '/terms' },
                                    { label: tx('Data deletion'), path: '/data-deletion' },
                                ].map((l) => (
                                    <Pressable key={l.path} onPress={() => router.push(l.path as any)} accessibilityRole="link" hitSlop={6}>
                                        <Text style={{ color: '#dbe4f8', fontFamily: theme.font.semibold, fontSize: 12.5 }}>{l.label}</Text>
                                    </Pressable>
                                ))}
                            </View>
                            <Text style={{ color: '#7584a8', fontFamily: theme.font.medium, fontSize: 12 }}>{tx('© {fullYear} WaziPOS · Photos: Unsplash', { fullYear: new Date().getFullYear() })}</Text>
                        </View>
                    </View>
                </View>
            </ScrollView>
        </View>
    );
}
