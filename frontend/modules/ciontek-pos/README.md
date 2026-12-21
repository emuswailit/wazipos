# ciontek-pos (local Expo module, Android)

Built-in **thermal printer** and **scanner** of Ciontek hand-helds: CS30 / CS30Pro / the
eTIMS SmartPOS hand-held **CS30G**. Used by the event check-in desk to print QR coupons
(`components/events/printCoupon.ts`); reusable for any 58 mm slip (`printSlip`).

## Vendor SDK

**Included:** CS30Pro SDK v1.0.2 (2021-06-25) — `PosApiHelper.java` and `ICiontekPosService.aidl`
are in place. To update to a newer SDK zip ("ciontek-sdk-cs30Pro-sdk-v*.zip"), replace:

| From the zip | To |
|---|---|
| `PosApiHelper.java` | `android/src/main/java/com/ctk/sdk/PosApiHelper.java` |
| `ICiontekPosService.aidl` | `android/src/main/aidl/com/ciontek/ciontekposservice/ICiontekPosService.aidl` |
| any `*.jar` | `android/libs/` |

Keep the package paths exactly as above (SDK manual 1.3.1). Then rebuild the app:
`npx expo prebuild --clean` and `npx expo run:android` (or an EAS build).

The SDK talks to the hand-held's own "posmanager" system service. On any other phone that
service is missing, so `available()` is `false` there (the module checks the connection, not
just the class). Without the SDK files the app also builds and runs; `available()` is `false` and printing
falls back to the Android print dialog.

## Device requirements (SDK manual)
- Android build `a51_v0.08_20210324c` or later; MCU firmware updated to match the SDK.
- Don't interrupt printing (the desk shows "Printing…" until it returns).
