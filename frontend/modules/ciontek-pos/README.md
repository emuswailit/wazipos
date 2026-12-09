# ciontek-pos (local Expo module, Android)

Built-in **thermal printer** and **scanner** of Ciontek hand-helds: CS30 / CS30Pro / the
eTIMS SmartPOS hand-held **CS30G**. Used by the event check-in desk to print QR coupons
(`components/events/printCoupon.ts`); reusable for any 58 mm slip (`printSlip`).

## Add the vendor SDK (once)

The SDK zip from the supplier ("ciontek-cs30Pro-SDK-v*.zip") is not committed. Copy:

| From the zip | To |
|---|---|
| `PosApiHelper.java` | `android/src/main/java/com/ctk/sdk/PosApiHelper.java` |
| `ICiontekPosService.aidl` | `android/src/main/aidl/com/ciontek/ciontekposservice/ICiontekPosService.aidl` |
| any `*.jar` | `android/libs/` |

Keep the package paths exactly as above (SDK manual 1.3.1). Then rebuild the app:
`npx expo prebuild --clean` and `npx expo run:android` (or an EAS build).

Without the SDK the app still builds and runs; `available()` is `false` and printing
falls back to the Android print dialog.

## Device requirements (SDK manual)
- Android build `a51_v0.08_20210324c` or later; MCU firmware updated to match the SDK.
- Don't interrupt printing (the desk shows "Printing…" until it returns).
