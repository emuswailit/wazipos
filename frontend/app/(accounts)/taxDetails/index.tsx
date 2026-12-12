// app/(accounts)/taxDetails/index.tsx — Tax (every business's admins; the backend checks): KRA details, VAT, invoices, returns.
// Hidden while WaziPOS is silent on taxes (utils/taxes.ts): an old link lands on the dashboard.

import TaxDetails from '@/components/taxes/TaxDetails';
import { TAXES_ACTIVE } from '@/utils/taxes';
import { Redirect } from 'expo-router';

export default function TaxDetailsRoute() {
    if (!TAXES_ACTIVE) return <Redirect href="/" />;
    return <TaxDetails />;
}
