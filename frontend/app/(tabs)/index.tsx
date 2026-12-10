// app/(tabs)/index.tsx — Shopping tab: businesses near the shopper first, nearest first
// (components/shoppers/AdjacentShopsScreen). The dashboard is one tap away ("My dashboard").

import AdjacentShopsScreen from '@/components/shoppers/AdjacentShopsScreen';

export default function ShoppingTab() {
    return <AdjacentShopsScreen showDashboardButton />;
}
