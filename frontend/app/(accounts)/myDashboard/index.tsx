// app/(accounts)/myDashboard/index.tsx — a shopper's dashboard (orders, prescriptions, spend),
// opened from the "My dashboard" button on the Shopping tab's nearby businesses.

import ClientDashboard from '@/components/shoppers/ClientDashboard';

export default function MyDashboardRoute() {
    return <ClientDashboard />;
}
