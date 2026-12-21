// Ciontek CS30 / CS30Pro / CS30G hand-held (eTIMS SmartPOS) — built-in thermal printer and
// scanner, through the vendor SDK class com.ctk.sdk.PosApiHelper ("CS30Pro SDK Instruction"
// V1.0.1, chapters 3 and 5).
//
// The SDK is looked up by reflection, so this module compiles and runs without it: on other
// phones (or before the SDK files are dropped in) isAvailable() is false and the app prints
// through the Android print dialog instead.
//
// printSlip(items): one receipt, in order. Item kinds:
//   { kind: "text", text, size: "small" | "normal" | "large" }   // PrintSetFont 16/24, bold for large
//   { kind: "qr", value, size }                                  // PrintBarcode(..., "QR_CODE"), size <= 384 dots
//   { kind: "line" }                                             // dashed separator
//   { kind: "feed", lines }                                      // blank lines before the tear-off
// then PrintStart. Blocking, so it runs on the module's background queue (AsyncFunction).

package expo.modules.ciontekpos

import android.content.Intent
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.lang.reflect.Method

private const val SDK_CLASS = "com.ctk.sdk.PosApiHelper"
private const val DOTS = 384 // printable width of the 58 mm head
private const val RULE = "--------------------------------"

class PrinterException(message: String) : CodedException("ERR_CIONTEK_PRINT", message, null)

class CiontekPosModule : Module() {
  private val lock = Any()

  /**
   * The SDK instance, only when it is connected to the device's "posmanager" service.
   * getInstance() succeeds on any phone (the SDK is compiled in), but its service is null off a
   * Ciontek hand-held, where every call would return -5555.
   */
  private fun sdk(): Any? = try {
    val cls = Class.forName(SDK_CLASS)
    val instance = cls.getMethod("getInstance").invoke(null)
    val service = cls.getDeclaredField("mPosService").apply { isAccessible = true }.get(instance)
    if (service != null) instance else null
  } catch (e: Throwable) {
    null
  }

  private fun method(target: Any, name: String, argc: Int): Method? =
    target.javaClass.methods.firstOrNull { it.name == name && it.parameterTypes.size == argc }

  private fun call(target: Any, name: String, vararg args: Any?): Int {
    val m = method(target, name, args.size) ?: throw PrinterException("The printer SDK has no $name")
    val r = m.invoke(target, *args)
    return (r as? Number)?.toInt() ?: 0
  }

  /** PrintBarcode's format is a String in the manual; some SDK builds take zxing's BarcodeFormat enum. */
  private fun printQr(target: Any, value: String, size: Int) {
    val m = method(target, "PrintBarcode", 4) ?: throw PrinterException("The printer SDK has no PrintBarcode")
    val formatType = m.parameterTypes[3]
    val format: Any = if (formatType == String::class.java) "QR_CODE" else {
      @Suppress("UNCHECKED_CAST")
      java.lang.Enum.valueOf(formatType as Class<out Enum<*>>, "QR_CODE")
    }
    val dots = size.coerceIn(120, DOTS)
    check(m.invoke(target, value, dots, dots, format), "PrintBarcode")
  }

  private fun check(result: Any?, step: String) {
    val code = (result as? Number)?.toInt() ?: 0
    if (code != 0) throw PrinterException(describe(code, step))
  }

  private fun describe(code: Int, step: String): String = when (code) {
    -1, -1014, -1015, -1021, -4002 -> "The printer is out of paper. Load a roll and print again."
    -2, -1022, -4005 -> "The printer is too hot. Wait a minute and print again."
    -3 -> "The battery is too low to print. Charge the device."
    -4001 -> "The printer is busy. Try again in a moment."
    -4004 -> "The printer reported a fault. Restart the device and try again."
    -4007, -4009, -4010 -> "The printer fonts could not be loaded ($code)."
    -4008 -> "The slip is too long for the printer buffer."
    -5555 -> "The printer service is not running on this device. Restart it and try again."
    -1007, -1008, -1009, -1010, -1011, -1012 -> "The printer has reached its print limit ($code)."
    else -> "Printing failed at $step (code $code)."
  }

  private fun font(target: Any, size: String) {
    when (size) {
      "large" -> call(target, "PrintSetFont", 24.toByte(), 24.toByte(), 0x33.toByte())
      "small" -> call(target, "PrintSetFont", 16.toByte(), 16.toByte(), 0x00.toByte())
      else -> call(target, "PrintSetFont", 24.toByte(), 24.toByte(), 0x00.toByte())
    }
  }

  override fun definition() = ModuleDefinition {
    Name("CiontekPos")

    /** True on a Ciontek hand-held whose app was built with the SDK files. */
    Function("isAvailable") {
      sdk() != null
    }

    /** PrintCheckStatus: 0 ok, -1 no paper, -2 too hot, -3 low battery; null without the SDK. */
    AsyncFunction("status") {
      val target = sdk() ?: return@AsyncFunction null
      synchronized(lock) { call(target, "PrintCheckStatus") }
    }

    AsyncFunction("printSlip") { items: List<Map<String, Any?>>, gray: Int? ->
      val target = sdk() ?: throw PrinterException("This device has no Ciontek printer")
      synchronized(lock) {
        val status = call(target, "PrintCheckStatus")
        if (status != 0) throw PrinterException(describe(status, "status"))
        check(call(target, "PrintInit", (gray ?: 2).coerceIn(1, 3), 24, 24, 0x00), "PrintInit")
        // Centre the slip (SDK v1.0.2 PrintSetAlign: 0 left, 1 centre); older SDKs print left-aligned.
        if (method(target, "PrintSetAlign", 1) != null) call(target, "PrintSetAlign", 1)
        for (item in items) {
          when (item["kind"] as? String) {
            "text" -> {
              font(target, item["size"] as? String ?: "normal")
              val text = (item["text"] as? String).orEmpty()
              check(call(target, "PrintStr", if (text.endsWith("\n")) text else "$text\n"), "PrintStr")
            }
            "qr" -> printQr(target, (item["value"] as? String).orEmpty(), (item["size"] as? Number)?.toInt() ?: 300)
            "line" -> {
              font(target, "normal")
              check(call(target, "PrintStr", "$RULE\n"), "PrintStr")
            }
            "feed" -> {
              val n = ((item["lines"] as? Number)?.toInt() ?: 3).coerceIn(1, 10)
              check(call(target, "PrintStr", "\n".repeat(n)), "PrintStr")
            }
          }
        }
        check(call(target, "PrintStart"), "PrintStart")
      }
    }

    /**
     * Built-in scanner (chapter 5.4): fill mode (codes typed into the focused field) with Enter
     * after each scan — what the check-in desk's scan field expects.
     */
    Function("configureScanner") {
      val ctx = appContext.reactContext ?: return@Function false
      val intent = Intent("ACTION_BAR_SCANCFG")
      intent.putExtra("EXTRA_SCAN_POWER", 1)
      intent.putExtra("EXTRA_SCAN_MODE", 1)
      intent.putExtra("EXTRA_SCAN_AUTOENT", 1)
      ctx.sendBroadcast(intent)
      true
    }
  }
}
