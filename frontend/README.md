# WaziPOS app (frontend)

This is one Expo Router codebase (Expo SDK 57) for Android, iOS and the web, plus an Electron desktop console that wraps a web export.

> Expo changes between SDKs. Check the versioned docs at https://docs.expo.dev/versions/v57.0.0/ before using an Expo API (see [AGENTS.md](AGENTS.md)).

## Running it

```bash
npm install
npm start                    # Metro dev server
npm run android              # dev-client build on a device or emulator (native modules mean Expo Go won't do)
npm run web
eas build -p android --profile development|preview|production
```

**Desktop console (Electron, in [desktop/](desktop/))**

```bash
npm run desktop:install      # once
npm run desktop:start        # export the web build with WAZIPOS_DESKTOP=1, then open Electron
npm run desktop:build        # Windows installer (also :mac and :linux)
```

The app always talks to `https://api.wazipos.co.ke/api/v1/`. For a local backend, switch the commented `baseURL` lines in [api/client.ts](api/client.ts), [api/clientOpen.ts](api/clientOpen.ts) and [api/clientWithCache.ts](api/clientWithCache.ts).

Public settings are `EXPO_PUBLIC_*` variables: Google and Facebook sign-in IDs, Google Maps keys, and `EXPO_PUBLIC_DESKTOP`.

## Layout

| Path | Purpose |
| --- | --- |
| `app/` | Expo Router routes. Folders in brackets, such as `(retailers)` or `(hotel)`, are route groups for each business area. `(tabs)` holds the bottom tabs: shopping home, restaurants, hotels, business and profile. |
| `components/<area>/` | The screens' real UI, grouped the same way as `app/`. Route files are usually thin wrappers. |
| `api/` | One API module per backend area, built on apisauce. `client.ts` adds the signed-in token, `clientOpen.ts` is for public calls, and `clientWithCache.ts` caches reads. |
| `context/` | Auth plus the `*SyncContext` providers that keep offline copies of lists. |
| `databases/` | Local database: Dexie (IndexedDB) on the web, AsyncStorage elsewhere. |
| `hooks/`, `utils/`, `lib/`, `services/`, `types/` | Shared helpers. |
| `modules/ciontek-pos/` | Local native module for the Ciontek hand-held's printer and scanner (see its [README](modules/ciontek-pos/README.md)). |
| `desktop/` | Electron shell: `main.js`, `preload.js`, and `rawPrinter.js` for USB ESC/POS receipt printers. |

## Things to know before changing screens

- **Menu and access go together.** [utils/navigationData.ts](utils/navigationData.ts) lists the menu entries and the roles allowed for each. [utils/routeAccess.ts](utils/routeAccess.ts) applies the same rules to every way a screen can be reached: a link, a notification or a typed URL. A new screen needs its menu entry and roles there, or anyone can open it.
- **User facts come from the JWT.** Read roles and other facts from the login token's claims rather than fetching them again.
- **Desktop twins.** `Foo.desktop.tsx`, kept next to `Foo.tsx`, replaces it only in the desktop export. `*.desktop.*` files and `components/console/` are blocked from the web, Android and iOS bundles ([metro.config.js](metro.config.js)). Never put a `*.desktop.*` file under `app/`, because Expo Router would treat it as a route.
- **Offline storage is per person and per business.** [utils/storageScope.ts](utils/storageScope.ts) prefixes every stored key with the user and the business. Use `@/utils/scopedAsyncStorage`, not AsyncStorage directly. The app never wipes the device; signing out just closes that space. Offline selling is only for stock-keeping businesses and cash sales, and for at most a day.
- **Taxes are hidden** while `TAXES_ACTIVE` in [utils/taxes.ts](utils/taxes.ts) is `false`.
- **Payments**: a business's own staff can take any payment method. Buyers (shoppers, and retailer staff paying wholesalers) pay by mobile money only.
