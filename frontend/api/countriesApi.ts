// import clientWithCache from './clientWithCache';
import clientWithCache from "./clientWithCache";
import openClient from "./clientOpen";

const getCountries = () => {
  return clientWithCache.post("/authentication/countries", {
    action: "GetCountries",
  });
};

export type SignupCountry = { id: string; iso: string; title: string; dial: string; currency: string; flag: string; default: boolean };

/**
 * The countries open for sign-up (backend authentication/utils/countries.py; Kenya is the
 * default, more of Africa is opened from the server's settings). No sign-in needed.
 */
const getSignupCountries = () => openClient.post("/authentication/countries", { action: "GetSignupCountries" });

export default {
  getCountries,
  getSignupCountries,
};
