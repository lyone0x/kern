# Read the integrity level of one explicitly owned native test process.
param([Parameter(Mandatory)][int]$OwnerId)
$ErrorActionPreference='Stop'
Add-Type @'
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
public static class KernProcessIntegrity {
 [DllImport("kernel32", SetLastError=true)] static extern IntPtr OpenProcess(uint access, bool inherit, int pid);
 [DllImport("kernel32")] static extern bool CloseHandle(IntPtr handle);
 [DllImport("advapi32", SetLastError=true)] static extern bool OpenProcessToken(IntPtr process, uint access, out IntPtr token);
 [DllImport("advapi32", SetLastError=true)] static extern bool GetTokenInformation(IntPtr token, int kind, IntPtr data, int size, out int needed);
 [DllImport("advapi32")] static extern IntPtr GetSidSubAuthorityCount(IntPtr sid);
 [DllImport("advapi32")] static extern IntPtr GetSidSubAuthority(IntPtr sid, uint index);
 public static int Read(int pid) {
  IntPtr process=OpenProcess(0x1000,false,pid), token=IntPtr.Zero, data=IntPtr.Zero;
  if(process==IntPtr.Zero)throw new Win32Exception();
  try {
   if(!OpenProcessToken(process,8,out token))throw new Win32Exception();
   int size; GetTokenInformation(token,25,IntPtr.Zero,0,out size);
   data=Marshal.AllocHGlobal(size);
   if(!GetTokenInformation(token,25,data,size,out size))throw new Win32Exception();
   IntPtr sid=Marshal.ReadIntPtr(data);
   return Marshal.ReadInt32(GetSidSubAuthority(sid,(uint)(Marshal.ReadByte(GetSidSubAuthorityCount(sid))-1)));
  } finally {if(data!=IntPtr.Zero)Marshal.FreeHGlobal(data);if(token!=IntPtr.Zero)CloseHandle(token);CloseHandle(process);}
 }
}
'@
[KernProcessIntegrity]::Read($OwnerId)
