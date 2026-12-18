// components/auth/facebookSignInTypes.ts
//
// Facebook sign-in for basic use (a sketch profile, like Google). The app gets a
// token from Facebook and POSTs it to /social/facebook/ (backend socialauth app), which checks it
// with Facebook and replies with WaziPOS tokens (Users.tokens()).
//
// Keys (.env, restart with `npx expo start -c`; native builds need a rebuild):
//   EXPO_PUBLIC_FACEBOOK_APP_ID        App ID (developers.facebook.com > your app)
//   EXPO_PUBLIC_FACEBOOK_CLIENT_TOKEN  Settings > Advanced > Client token (Android / iOS only)
// Server: FACEBOOK_APP_ID and FACEBOOK_APP_SECRET.

/** What Facebook gave us: a Graph access token, or (iOS Limited Login) an OpenID token. */
export type FacebookToken = { access_token: string } | { authentication_token: string };

export interface FacebookSignInButtonProps {
    onToken: (token: FacebookToken) => Promise<void> | void;
    /** A user-facing message when Facebook itself fails. */
    onError: (message: string) => void;
    loading?: boolean;
    disabled?: boolean;
}

export const FACEBOOK_APP_ID = (process.env.EXPO_PUBLIC_FACEBOOK_APP_ID ?? '').trim();
export const FACEBOOK_CLIENT_TOKEN = (process.env.EXPO_PUBLIC_FACEBOOK_CLIENT_TOKEN ?? '').trim();
/** Facebook only needs the email and name: the rest comes from IPRS when it matters. */
export const FACEBOOK_PERMISSIONS = ['public_profile', 'email'];
