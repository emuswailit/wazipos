// utils/mapsKeys.ts — Google Maps API key, from the environment only (EXPO_PUBLIC_GOOGLE_MAPS_API_KEY):
// .env locally, EAS environment variables for EAS builds. Never hardcode a key here.
// The key still ships inside the app and web bundle, so restrict it in Google Cloud Console
// (HTTP referrers for web, package name + SHA-1 for Android).

export const GOOGLE_MAPS_API_KEY = (process.env.EXPO_PUBLIC_GOOGLE_MAPS_API_KEY ?? '').trim();

if (!GOOGLE_MAPS_API_KEY) {
  console.warn('[maps] EXPO_PUBLIC_GOOGLE_MAPS_API_KEY is not set: maps will not load.');
}
