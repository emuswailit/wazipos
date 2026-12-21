// utils/syncPlan.ts
//
// Which background data each kind of business pulls after sign-in / a business switch.
// The sync providers (context/*SyncContext.tsx) stay mounted for every session, but a
// provider whose dataset the current entity type doesn't use gets no token, so it makes
// no requests and holds no data (a sacco never downloads retail inventory).
//
// Unknown entity types and WaziPOS staff get everything (fail open: never hide a
// business's own data because of a missing mapping).

import { useAuth } from '@/context/AuthContext';

export type SyncDataset =
    | 'always'            // catalogues and shopper data: every session (everyone shops)
    | 'business'          // staff, roles, subscription: any business, not the shopper profile
    | 'retail'            // retail inventory, customer orders, out-of-stocks
    | 'requisitions'      // indents and retailer <-> wholesaler orders (both sides)
    | 'wholesale'         // wholesaler receipts
    | 'prescriptions';    // dosage frequencies and routes for the pharmacy prescriptions screen

const RETAILERS = ['GeneralRetailer', 'PharmaceuticalRetailer', 'AgrovetRetailer', 'Boutique', 'Grocery', 'Dispensary'];
// Farm: its produce sells at the gate through the same POS (stock lines source PRODUCE).
const RETAIL_LIKE = [...RETAILERS, 'Restaurant', 'Bar', 'Hotel', 'Hospital', 'Clinic', 'Farm'];
const WHOLESALE = ['GeneralWholesaler', 'PharmaceuticalWholesaler', 'AgrovetWholesaler'];

/** Entity types that use each dataset (datasets not listed: every type). */
const PLAN: Partial<Record<SyncDataset, string[]>> = {
    retail: RETAIL_LIKE,
    requisitions: [...RETAIL_LIKE, ...WHOLESALE],
    wholesale: WHOLESALE,
    // Shops whose menu has the prescriptions screen (utils/navigationData).
    prescriptions: ['PharmaceuticalRetailer', 'Dispensary', 'AgrovetRetailer'],
};

/** Every entity type this file knows about; anything else is synced in full. */
const KNOWN = new Set([
    ...RETAIL_LIKE, ...WHOLESALE, 'Default',
    'Bank', 'Courier', 'Delivery', 'GeneralDistributor', 'PharmaceuticalDistributor', 'Farm', 'Facilitator',
    'InternetServiceProvider', 'Insurance', 'GeneralManufacturer', 'PharmaceuticalManufacturer', 'Park', 'Parking',
    'Publisher', 'Church', 'Charity', 'EventOrganizer', 'Realty', 'Sacco', 'TransportCompany', 'Telco',
    'Salon', 'Barbershop', 'Garage', 'CarWash', 'AgrovetDistributor', 'AgrovetManufacturer',
]);

export function entityTypeOf(user: any): string {
    return String(user?.entity_type || user?.roles?.find((r: any) => r?.entity_type)?.entity_type || '');
}

function isStaff(user: any): boolean {
    return !!(user?.is_staff || user?.is_superuser || user?.roles?.some((r: any) => r?.value === 'Admin'));
}

/** Does the signed-in session pull this dataset? */
export function syncAllowed(dataset: SyncDataset, user: any): boolean {
    if (!user) return false;
    if (dataset === 'always') return true;
    const type = entityTypeOf(user);
    if (isStaff(user) || !type || !KNOWN.has(type)) return true;
    if (dataset === 'business') return type.toLowerCase() !== 'default';
    const types = PLAN[dataset];
    return !types || types.includes(type);
}

/**
 * useAuth() for a sync provider: the same values, but `token` is '' when this session's
 * entity type doesn't use the dataset, so the provider stays idle.
 */
export function useSyncAuth(dataset: SyncDataset) {
    const auth = useAuth();
    return syncAllowed(dataset, auth.user) ? auth : { ...auth, token: '' };
}
