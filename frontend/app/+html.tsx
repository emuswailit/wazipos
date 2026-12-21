// app/+html.tsx — the HTML shell of every web page (static export only; native ignores it).
// Same as Expo Router's default, plus the WaziPOS favicons, home-screen icon and web
// manifest (files in public/, served from the site root).

import { ScrollViewStyleReset } from 'expo-router/html';
import type { PropsWithChildren } from 'react';

const SITE_URL = 'https://wazipos.co.ke';
const SHARE_DESCRIPTION =
    'Open your shop, pharmacy, wholesale, restaurant or hotel online in a day. Sell, restock, deliver and get paid securely by M-Pesa and Airtel Money — payments powered by JamboPay.';

export default function Root({ children }: PropsWithChildren) {
    return (
        <html lang="en">
            <head>
                <meta charSet="utf-8" />
                <meta httpEquiv="X-UA-Compatible" content="IE=edge" />
                <meta name="viewport" content="width=device-width, initial-scale=1, shrink-to-fit=no" />
                <link rel="icon" href="/favicon.ico" sizes="48x48" />
                <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
                <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
                <link rel="manifest" href="/site.webmanifest" />
                <meta name="theme-color" content="#2A72F3" />
                {/* Link previews (WhatsApp, Facebook, X, LinkedIn): crawlers don't run JS, so every page shares this card. */}
                <title>WaziPOS — your business, online and in your pocket</title>
                <meta name="description" content={SHARE_DESCRIPTION} />
                <meta property="og:type" content="website" />
                <meta property="og:site_name" content="WaziPOS" />
                <meta property="og:title" content="WaziPOS — your business, online and in your pocket" />
                <meta property="og:description" content={SHARE_DESCRIPTION} />
                <meta property="og:url" content={SITE_URL} />
                <meta property="og:image" content={`${SITE_URL}/og-share.png`} />
                <meta property="og:image:width" content="1200" />
                <meta property="og:image:height" content="630" />
                <meta property="og:image:alt" content="WaziPOS logo: your business, online and in your pocket" />
                <meta property="og:locale" content="en_KE" />
                <meta name="twitter:card" content="summary_large_image" />
                <meta name="twitter:title" content="WaziPOS — your business, online and in your pocket" />
                <meta name="twitter:description" content={SHARE_DESCRIPTION} />
                <meta name="twitter:image" content={`${SITE_URL}/og-share.png`} />
                {/* Disables body scrolling on web so ScrollViews behave like native. */}
                <ScrollViewStyleReset />
            </head>
            <body>{children}</body>
        </html>
    );
}
