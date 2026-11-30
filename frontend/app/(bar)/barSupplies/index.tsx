// app/(bar)/barSupplies/index.tsx — Bar section. Cleaning materials, ice, utilities, packaging.

import RestaurantSupplies from '@/components/restaurants/owner/RestaurantSupplies';
import { DiningKindProvider } from '@/components/restaurants/diningKind';

export default function BarSuppliesRoute() {
    return (
        <DiningKindProvider kind="bar">
            <RestaurantSupplies />
        </DiningKindProvider>
    );
}
