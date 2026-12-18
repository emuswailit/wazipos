// api/socialAuthApi.ts
//
// Social sign-in / sign-up (backend socialauth app, /social/<provider>/). The server checks the
// provider's token, finds or creates the WaziPOS user and replies exactly like the password
// sign-in (tokens, expires, response_code, response_message, user) plus `created` and `provider`.
import client from "./clientOpen";

export type SocialProvider = "google" | "facebook" | "apple" | "microsoft";

/** Which providers the server has keys for. */
const providers = () => client.get<{ providers: SocialProvider[] }>("/social/");

/**
 * google/apple/microsoft: { id_token }; facebook: { access_token } or { authentication_token }.
 * A reply with response_code 2 asks for an email: post { ticket, email } next.
 */
const signIn = (provider: SocialProvider, body: Record<string, string>) => client.post<any>(`/social/${provider}/`, body);

export default { providers, signIn };
