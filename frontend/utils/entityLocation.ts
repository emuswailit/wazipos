// utils/entityLocation.ts
//
// Entity types whose GPS location is required when they are created: customers
// find them in person or get deliveries from them ("near me", the shop front,
// delivery routing). Other types may leave the location out. Mirrors backend
// authentication/utils/utils.py LOCATION_REQUIRED_TYPES.

export const LOCATION_REQUIRED_TYPES = new Set([
    'Hotel',
    'Restaurant',
    'GeneralRetailer',
    'PharmaceuticalRetailer',
    'Grocery',
    'GeneralWholesaler',
    'PharmaceuticalWholesaler',
    'SuperAgent',
]);

export const locationRequired = (entityType?: string | null) => LOCATION_REQUIRED_TYPES.has(String(entityType || ''));
