// app/(admin)/taxChecks/index.tsx — Admin → Tax checks (WaziPOS admins): VAT declarations, certificates, eTIMS.
// Hidden while WaziPOS is silent on taxes (utils/taxes.ts): an old link lands on the dashboard.

import RoleGate from '@/components/agents/RoleGate';
import AdminTaxChecks from '@/components/taxes/AdminTaxChecks';
import { TAXES_ACTIVE } from '@/utils/taxes';
import { Redirect } from 'expo-router';

export default function TaxChecksRoute() {
    if (!TAXES_ACTIVE) return <Redirect href="/" />;
    return (
        <RoleGate role="admin">
            <AdminTaxChecks />
        </RoleGate>
    );
}
