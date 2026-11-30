// app/(bar)/barCounter/index.tsx — Bar section (entity type Bar). Drinks and other bar items (cigarettes,
// condoms, snacks…): sell, tabs, stock. A bar has no food, tables or rooms (Bar ⊂ Restaurant ⊂ Hotel).

import RestaurantBar from '@/components/restaurants/owner/RestaurantBar';
import { DiningKindProvider } from '@/components/restaurants/diningKind';

export default function BarCounterRoute() {
    return (
        <DiningKindProvider kind="bar">
            <RestaurantBar />
        </DiningKindProvider>
    );
}
