// desktop/rawPrinter.js
//
// Raw bytes to a printer (ESC/POS: open the cash drawer, cut the paper), for USB receipt
// printers such as XPrinter that are installed with their Windows driver. The bytes go
// through the Windows print spooler as a RAW job (winspool OpenPrinter / WritePrinter), so
// no native Node module is needed: a short PowerShell script does it with .NET.
//
// Receipts themselves are printed as HTML through the same driver (main.js wazipos:print);
// only the control codes need this. Windows only; elsewhere it reports "not supported".

const { spawn } = require('child_process');

const SCRIPT = `
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class WaziRaw {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public class DOCINFO { public string pDocName; public string pOutputFile; public string pDataType; }
  [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)] public static extern bool OpenPrinter(string name, out IntPtr h, IntPtr d);
  [DllImport("winspool.drv", SetLastError = true)] public static extern bool ClosePrinter(IntPtr h);
  [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)] public static extern int StartDocPrinter(IntPtr h, int level, DOCINFO di);
  [DllImport("winspool.drv", SetLastError = true)] public static extern bool EndDocPrinter(IntPtr h);
  [DllImport("winspool.drv", SetLastError = true)] public static extern bool StartPagePrinter(IntPtr h);
  [DllImport("winspool.drv", SetLastError = true)] public static extern bool EndPagePrinter(IntPtr h);
  [DllImport("winspool.drv", SetLastError = true)] public static extern bool WritePrinter(IntPtr h, byte[] b, int n, out int w);
  public static string Send(string printer, byte[] bytes) {
    IntPtr h;
    if (!OpenPrinter(printer, out h, IntPtr.Zero)) return "Printer not found: " + printer;
    try {
      var di = new DOCINFO { pDocName = "WaziPOS", pDataType = "RAW" };
      if (StartDocPrinter(h, 1, di) == 0) return "The printer refused the job (" + Marshal.GetLastWin32Error() + ")";
      try {
        StartPagePrinter(h);
        int written;
        bool ok = WritePrinter(h, bytes, bytes.Length, out written);
        EndPagePrinter(h);
        return ok && written == bytes.Length ? "OK" : "Write failed (" + Marshal.GetLastWin32Error() + ")";
      } finally { EndDocPrinter(h); }
    } finally { ClosePrinter(h); }
  }
}
"@
$in = [Console]::In.ReadToEnd() | ConvertFrom-Json
[Console]::Out.Write([WaziRaw]::Send($in.printer, [Convert]::FromBase64String($in.data)))
`;

/** Common ESC/POS commands (bytes). */
const ESC_POS = {
    /** Pulse drawer pin 2 (most drawers), then pin 5 for drawers wired the other way. */
    openDrawer: Buffer.from([0x1b, 0x70, 0x00, 0x19, 0xfa, 0x1b, 0x70, 0x01, 0x19, 0xfa]),
    /** Feed 4 lines and partial-cut. */
    cut: Buffer.from([0x1b, 0x64, 0x04, 0x1d, 0x56, 0x01]),
};

/** Send bytes to a printer by its Windows name. Resolves { ok, error? }. */
function sendRaw(printer, bytes) {
    return new Promise((resolve) => {
        if (process.platform !== 'win32') {
            resolve({ ok: false, error: 'Opening the drawer from WaziPOS works on Windows only.' });
            return;
        }
        if (!printer) {
            resolve({ ok: false, error: 'Choose the receipt printer first (Console settings).' });
            return;
        }
        let out = '';
        let err = '';
        // -EncodedCommand (UTF-16LE base64): the script's quotes and lines arrive intact.
        const encoded = Buffer.from(SCRIPT, 'utf16le').toString('base64');
        const ps = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded], { windowsHide: true });
        const timer = setTimeout(() => {
            ps.kill();
            resolve({ ok: false, error: 'The printer did not answer in time.' });
        }, 20000);
        ps.stdout.on('data', (d) => (out += d));
        ps.stderr.on('data', (d) => (err += d));
        ps.on('error', (e) => {
            clearTimeout(timer);
            resolve({ ok: false, error: String((e && e.message) || e) });
        });
        ps.on('close', () => {
            clearTimeout(timer);
            const text = out.trim();
            resolve(text === 'OK' ? { ok: true } : { ok: false, error: text || err.trim().split('\n')[0] || 'Printing failed.' });
        });
        ps.stdin.end(JSON.stringify({ printer: String(printer), data: Buffer.from(bytes).toString('base64') }));
    });
}

// Which printers are usable right now. A USB printer that is unplugged stays installed in
// Windows but is marked offline (WorkOffline / status Offline): those are reported offline.
const STATE_SCRIPT = `
$ErrorActionPreference = 'SilentlyContinue'
Get-CimInstance Win32_Printer | ForEach-Object {
  [pscustomobject]@{ name = $_.Name; offline = [bool]($_.WorkOffline -or $_.PrinterStatus -eq 7 -or $_.ExtendedPrinterStatus -eq 7); port = $_.PortName; driver = $_.DriverName }
} | ConvertTo-Json -Compress
`;

/** { [printerName]: { offline, port, driver } } on Windows; {} elsewhere or on failure. */
function printerStates() {
    return new Promise((resolve) => {
        if (process.platform !== 'win32') return resolve({});
        let out = '';
        const encoded = Buffer.from(STATE_SCRIPT, 'utf16le').toString('base64');
        const ps = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded], { windowsHide: true });
        const timer = setTimeout(() => {
            ps.kill();
            resolve({});
        }, 10000);
        ps.stdout.on('data', (d) => (out += d));
        ps.on('error', () => {
            clearTimeout(timer);
            resolve({});
        });
        ps.on('close', () => {
            clearTimeout(timer);
            try {
                const parsed = JSON.parse(out.trim() || '[]');
                const list = Array.isArray(parsed) ? parsed : [parsed];
                const map = {};
                list.forEach((p) => p && p.name && (map[p.name] = { offline: !!p.offline, port: p.port || '', driver: p.driver || '' }));
                resolve(map);
            } catch {
                resolve({});
            }
        });
    });
}

module.exports = { sendRaw, ESC_POS, printerStates };
