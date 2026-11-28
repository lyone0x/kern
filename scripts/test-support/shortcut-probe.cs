// Run the actual verification helper inside a process with a selected ACP.
using System;
using System.Runtime.InteropServices;
using System.Text;

internal static class ShortcutProbe {
    [DllImport("kernel32.dll")] private static extern uint GetACP();
    [STAThread]
    private static int Main(string[] args) {
        Console.OutputEncoding = new UTF8Encoding(false);
        try {
            uint expectedCodePage = UInt32.Parse(args[0]);
            if(GetACP() != expectedCodePage)throw new Exception("Process code page differs: expected " + expectedCodePage + ", actual " + GetACP());
            if(args[3] == "valid") {
                var result = KernShortcut.Verify(args[1], args[2]);
                Console.WriteLine("PASS ACP=" + GetACP() + "; " + result);
                // Keep the original failure visible: WSH's ANSI read corrupts
                // this Chinese path on the same English process and same .lnk.
                if(expectedCodePage == 1252) {
                    dynamic shell = Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell"));
                    try {
                        dynamic legacy = shell.CreateShortcut(args[1]);
                        try {
                            string actual = legacy.TargetPath;
                            Console.WriteLine("Legacy WSH comparison (diagnostic only): matches=" + String.Equals(actual,args[2],StringComparison.OrdinalIgnoreCase) + "; target='" + actual + "'");
                        } finally { Marshal.FinalReleaseComObject(legacy); }
                    } finally { Marshal.FinalReleaseComObject(shell); }
                }
            } else {
                try { KernShortcut.Verify(args[1],args[2]); }
                catch(System.IO.InvalidDataException error) {
                    Console.WriteLine("PASS rejects " + args[3] + ": " + error.Message);
                    return 0;
                }
                throw new Exception("Verification accepted invalid " + args[3]);
            }
            return 0;
        } catch(Exception error) { Console.Error.WriteLine(error); return 1; }
    }
}
