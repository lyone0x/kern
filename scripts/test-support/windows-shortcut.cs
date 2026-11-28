// Native Unicode shell-link inspection for release verification. WScript.Shell
// getters use the process ANSI code page and can replace Chinese paths with ?.
using System;
using System.IO;
using System.Text;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;

[ComImport, Guid("00021401-0000-0000-C000-000000000046")]
internal class KernShellLink { }

[ComImport, Guid("000214F9-0000-0000-C000-000000000046"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
internal interface IKernShellLinkW {
    void GetPath([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder file, int count, IntPtr findData, uint flags);
    void GetIDList(out IntPtr idList);
    void SetIDList(IntPtr idList);
    void GetDescription([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder value, int count);
    void SetDescription([MarshalAs(UnmanagedType.LPWStr)] string value);
    void GetWorkingDirectory([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder value, int count);
    void SetWorkingDirectory([MarshalAs(UnmanagedType.LPWStr)] string value);
    void GetArguments([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder value, int count);
    void SetArguments([MarshalAs(UnmanagedType.LPWStr)] string value);
    void GetHotkey(out short value);
    void SetHotkey(short value);
    void GetShowCmd(out int value);
    void SetShowCmd(int value);
    void GetIconLocation([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder file, int count, out int index);
    void SetIconLocation([MarshalAs(UnmanagedType.LPWStr)] string file, int index);
    void SetRelativePath([MarshalAs(UnmanagedType.LPWStr)] string value, uint reserved);
    void Resolve(IntPtr window, uint flags);
    void SetPath([MarshalAs(UnmanagedType.LPWStr)] string file);
}

public sealed class KernShortcutInfo {
    public string TargetPath { get; internal set; }
    public string IconPath { get; internal set; }
    public int IconIndex { get; internal set; }
    public string Arguments { get; internal set; }
    public string WorkingDirectory { get; internal set; }
    public override string ToString() {
        return String.Format("target='{0}', icon='{1}', index={2}, arguments='{3}', workingDirectory='{4}'", TargetPath, IconPath, IconIndex, Arguments, WorkingDirectory);
    }
}

public static class KernShortcut {
    public static KernShortcutInfo Read(string file) {
        object instance = new KernShellLink();
        try {
            ((IPersistFile)instance).Load(Path.GetFullPath(file), 0);
            var link = (IKernShellLinkW)instance;
            var target = new StringBuilder(32768);
            var icon = new StringBuilder(32768);
            var arguments = new StringBuilder(32768);
            var working = new StringBuilder(32768);
            int index;
            link.GetPath(target, target.Capacity, IntPtr.Zero, 4); // SLGP_RAWPATH: no UI or target resolution.
            link.GetIconLocation(icon, icon.Capacity, out index);
            link.GetArguments(arguments, arguments.Capacity);
            link.GetWorkingDirectory(working, working.Capacity);
            return new KernShortcutInfo { TargetPath=target.ToString(), IconPath=icon.ToString(), IconIndex=index, Arguments=arguments.ToString(), WorkingDirectory=working.ToString() };
        } finally { Marshal.FinalReleaseComObject(instance); }
    }
    private static bool SamePath(string a, string b) {
        return !String.IsNullOrEmpty(a) && !String.IsNullOrEmpty(b) &&
            String.Equals(Path.GetFullPath(a), Path.GetFullPath(b), StringComparison.OrdinalIgnoreCase);
    }
    public static KernShortcutInfo Verify(string file, string executable) {
        var result = Read(file);
        if(!SamePath(result.TargetPath, executable) || !SamePath(result.IconPath, executable) || result.IconIndex != 0 ||
           result.Arguments != "" || !SamePath(result.WorkingDirectory, Path.GetDirectoryName(executable))) {
            throw new InvalidDataException(String.Format("Shortcut mismatch: '{0}'; expected executable='{1}', icon index=0, empty arguments; actual {2}", file, executable, result));
        }
        return result;
    }
}
