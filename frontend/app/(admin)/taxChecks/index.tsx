// app/(admin)/taxChecks/index.tsx — Admin → Tax checks (WaziPOS admins): VAT declarations, certificates, eTIMS.

import RoleGate from '@/components/agents/RoleGate';
import AdminTaxChecks from '@/components/taxes/AdminTaxChecks';

export default function TaxChecksRoute() {
    return (
        <RoleGate role="admin">
            <AdminTaxChecks />
        </RoleGate>
    );
}
