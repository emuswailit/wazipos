// utils/mapsKeys.ts — Google Maps API key, only ever from the environment
// (EXPO_PUBLIC_GOOGLE_MAPS_API_KEY): .env locally, EAS environment variables for EAS builds.
// The key is still readable in the web bundle, so restrict it by HTTP referrer /
// Android app in Google Cloud Console.

export const GOOGLE_MAPS_API_KEY = (process.env.EXPO_PUBLIC_GOOGLE_MAPS_API_KEY ?? '').trim();

if (!GOOGLE_MAPS_API_KEY) console.warn('[maps] EXPO_PUBLIC_GOOGLE_MAPS_API_KEY is not set: maps will not load.');
