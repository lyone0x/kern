# Real Win32 message boxes with an explicitly chosen resource language.
# No changes to the user's system language, locale, registry or installation.
param([int]$Language=1033,[ValidateSet('YesNo','OKCancel')][string]$Buttons='YesNo')
$ErrorActionPreference='Stop'
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class KernDialogFixture {
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int MessageBoxExW(IntPtr owner,string text,string title,uint type,ushort language);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern IntPtr CreateWindowExW(uint ex,string cls,string title,uint style,int x,int y,int w,int h,IntPtr owner,IntPtr menu,IntPtr instance,IntPtr args);
 [DllImport("user32.dll")] static extern bool DestroyWindow(IntPtr h);
 public static int Show(string text,uint type,ushort language) {
  var owner=CreateWindowExW(0,"STATIC","Kern",0x10CF0000,200,200,400,240,IntPtr.Zero,IntPtr.Zero,IntPtr.Zero,IntPtr.Zero);
  if(owner==IntPtr.Zero)throw new Exception("Cannot create fixture owner");
  // This IDYES belongs to the disabled underlying page and must never be clicked.
  CreateWindowExW(0,"BUTTON","Underlying page",0x50000000,20,20,180,30,owner,(IntPtr)6,IntPtr.Zero,IntPtr.Zero);
  try{return MessageBoxExW(owner,text,"Kern",type,language);}finally{DestroyWindow(owner);}
 }
}
'@
$text=(-join ([char[]]@(0x786e,0x5b9a,0x8981,0x9000,0x51fa)))+' Kern?'
$flags=if($Buttons -eq 'YesNo'){[uint32]4}else{[uint32]1}
exit ([KernDialogFixture]::Show($text,$flags,[uint16]$Language))
