// utils/mapsKeys.ts — Google Maps API keys, from .env (EXPO_PUBLIC_GOOGLE_MAPS_API_KEY).
// .env is git-ignored, so builds without it (e.g. EAS cloud) fall back to the
// app's public Wazipos key; it is visible in the web bundle anyway — restrict it
// by HTTP referrer / Android app in Google Cloud Console.

const FALLBACK_MAPS_KEY = 'AIzaSyABuQtL8qzxto4rY8DAtSOdPLXOaesiyvo';

export const GOOGLE_MAPS_API_KEY = (process.env.EXPO_PUBLIC_GOOGLE_MAPS_API_KEY ?? '').trim() || FALLBACK_MAPS_KEY;
