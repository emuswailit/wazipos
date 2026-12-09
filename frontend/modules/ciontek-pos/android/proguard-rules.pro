# The module reaches the Ciontek SDK by reflection (so it builds without it): keep it in
# release builds, or R8 strips / renames PosApiHelper and its mPosService field.
-keep class com.ctk.sdk.** { *; }
-keep class com.ciontek.ciontekposservice.** { *; }
