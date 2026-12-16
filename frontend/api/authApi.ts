import { ApiResponse } from "apisauce";
import { appendToFormData, type PickedImage } from "@/components/common/imagePicker";
import client from "./clientOpen";
import multipartOpenClient from "./multipartOpenClient";

// ==========================================
// DATA CONTRACT INTERFACES (INPUT/OUTPUT)
// ==========================================

interface LoginResponsePayload {
  success: boolean;
  token: string;
  message?: string;
  user?: {
    id: string | number;
    first_name: string;
    last_name: string;
    email: string;
    phone: string;
    [key: string]: any;
  };
}

// ==========================================
// TYPE-SAFE ENDPOINT ACTIONS
// ==========================================

/**
 * Submits account credentials to the central authentication gateway.
 * @param {string} phone_or_email Universal account user lookup indicator identifier.
 * @param {string} password Account passkey credential string payload.
 */
const login = (
  phone_or_email: string,
  password: string
): Promise<ApiResponse<LoginResponsePayload>> => {
  return client.post<LoginResponsePayload>("/authentication/login/", {
    phone_or_email,
    password
  });
};

/**
 * Exchanges a Google ID token for WaziPOS session tokens.
 * Creates a basic account on the backend if no user owns the Google email yet.
 * Responds in the same shape as `login`.
 * @param {string} id_token Google-signed ID token from Google Sign-In.
 */
export interface SelfRegisterInput {
  first_name: string;
  middle_name?: string;
  last_name: string;
  /** ISO code of a country open for sign-up (Kenya by default; backend utils/countries.py). */
  country?: string;
  phone: string;
  email: string;
  password: string;
  accepted_terms: boolean;
  gender?: string;
  date_of_birth?: string;
  identifier_type?: "NationalId" | "Passport" | "";
  identifier_number?: string;
  /** The marketing link they arrived from (utils/campaignSource), for the "new account" email to WaziPOS. */
  source?: Record<string, string> | null;
}

/**
 * Self sign-up (POST /authentication/register). Replies with session tokens
 * (like login) and texts a consent code to the phone. JSON, or multipart when
 * an ID / passport photo is attached.
 */
const register = (input: SelfRegisterInput, document?: PickedImage | null): Promise<ApiResponse<any>> => {
  if (!document) return client.post("/authentication/register", input);
  const form = new FormData();
  for (const [k, v] of Object.entries(input)) {
    if (v !== undefined && v !== null && v !== "") form.append(k, typeof v === "object" ? JSON.stringify(v) : String(v));
  }
  appendToFormData(form, "document", document);
  return multipartOpenClient.post("/authentication/register", form);
};

/**
 * Forgot password (backend authentication/utils/password_reset.py, no sign-in):
 *   sendResetCode(phone or email) -> a 6-digit code by SMS (phone) or email; the same answer
 *                                    whether or not an account matches
 *   resetPassword(...)            -> new password; every signed-in device is signed out
 * Also how accounts first made with Google / Facebook (sign-in removed 2026-12-16) set a password.
 */
const sendResetCode = (identifier: string): Promise<ApiResponse<any>> =>
  client.post("/authentication/password-reset", { action: "SendCode", identifier });

const resetPassword = (identifier: string, code: string, password: string): Promise<ApiResponse<any>> =>
  client.post("/authentication/password-reset", { action: "Reset", identifier, code, password });

// Export utilizing modern structured instance properties
const authService = {
  login,
  register,
  sendResetCode,
  resetPassword,
};

export default authService;
