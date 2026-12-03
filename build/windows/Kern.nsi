Unicode true
ManifestDPIAware true
ManifestDPIAwareness PerMonitorV2
RequestExecutionLevel user
SetCompressor /SOLID lzma
SetCompressorDictSize 32
!include "MUI2.nsh"
!include "LogicLib.nsh"
!include "FileFunc.nsh"
!include "WordFunc.nsh"
!include "Sections.nsh"
!include "x64.nsh"

; Only these identifiers are overridden for isolated native installer tests.
; Product names, artwork, pages, payload and behavior remain identical to release.
!ifndef InstallKey
  !define InstallKey "Software\Kern\Setup"
!endif
!ifndef UninstallKey
  !define UninstallKey "Software\Microsoft\Windows\CurrentVersion\Uninstall\Kern"
!endif
!ifndef LegacyKey
  !define LegacyKey "Software\Kern\Installer"
!endif
!ifndef LegacyUpgrade
  !define LegacyUpgrade "{7CA3566E-D5FB-4892-A55D-B251CAFF3A15}"
!endif
!ifndef FileClass
  !define FileClass "Kern.Markdown"
!endif
!ifndef FileExtension
  !define FileExtension ".md"
!endif

Name "Kern"
BrandingText "Kern"
OutFile "${Output}"
InstallDir "$LOCALAPPDATA\Kern"
InstallDirRegKey HKCU "${InstallKey}" "InstallDir"
VIProductVersion "${Version}.0"
VIAddVersionKey /LANG=1033 "ProductName" "Kern"
VIAddVersionKey /LANG=1033 "FileDescription" "Kern Setup"
VIAddVersionKey /LANG=1033 "CompanyName" "Kern"
VIAddVersionKey /LANG=1033 "FileVersion" "${Version}"
VIAddVersionKey /LANG=1033 "ProductVersion" "${Version}"
VIAddVersionKey /LANG=1033 "LegalCopyright" "Kern contributors"
Icon "${Assets}\kern.ico"
UninstallIcon "${Assets}\kern.ico"
!define MUI_ICON "${Assets}\kern.ico"
!define MUI_UNICON "${Assets}\kern.ico"
!define MUI_WELCOMEFINISHPAGE_BITMAP "${Assets}\wizard.bmp"
!define MUI_UNWELCOMEFINISHPAGE_BITMAP "${Assets}\wizard.bmp"
!define MUI_HEADERIMAGE
!define MUI_HEADERIMAGE_BITMAP "${Assets}\header.bmp"
!define MUI_HEADERIMAGE_RIGHT
!define MUI_ABORTWARNING
!define MUI_UNABORTWARNING
!define MUI_LANGDLL_ALWAYSSHOW
!define MUI_LANGDLL_WINDOWTITLE "Kern"
!define MUI_LANGDLL_INFO "请选择安装语言 / Please select a language"
!define MUI_LANGDLL_REGISTRY_ROOT HKCU
!define MUI_LANGDLL_REGISTRY_KEY "${InstallKey}"
!define MUI_LANGDLL_REGISTRY_VALUENAME "Language"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_LICENSE "${Source}\LICENSE"
!insertmacro MUI_PAGE_COMPONENTS
!define MUI_PAGE_CUSTOMFUNCTION_LEAVE ValidateDirectory
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN
!define MUI_FINISHPAGE_RUN_FUNCTION LaunchKern
!define MUI_FINISHPAGE_RUN_TEXT "$(LaunchText)"
!insertmacro MUI_PAGE_FINISH
!define MUI_WELCOMEPAGE_TEXT "$(UninstallMessage)"
!insertmacro MUI_UNPAGE_WELCOME
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_UNPAGE_FINISH
!insertmacro MUI_LANGUAGE "English"
!insertmacro MUI_LANGUAGE "SimpChinese"
!insertmacro MUI_RESERVEFILE_LANGDLL

LangString LaunchText ${LANG_ENGLISH} "Launch Kern"
LangString LaunchText ${LANG_SIMPCHINESE} "启动 Kern"
LangString DesktopText ${LANG_ENGLISH} "Desktop shortcut"
LangString DesktopText ${LANG_SIMPCHINESE} "桌面快捷方式"
LangString OpenWithText ${LANG_ENGLISH} "Offer Kern in Markdown Open with"
LangString OpenWithText ${LANG_SIMPCHINESE} "添加到 Markdown 的打开方式"
LangString CoreText ${LANG_ENGLISH} "Kern (required)"
LangString CoreText ${LANG_SIMPCHINESE} "Kern（必需）"
LangString UninstallMessage ${LANG_ENGLISH} "This wizard removes Kern from this computer.$\r$\n$\r$\nYour notes, application settings and separately installed Agent skills will be kept."
LangString UninstallMessage ${LANG_SIMPCHINESE} "此向导将从计算机中移除 Kern。$\r$\n$\r$\n笔记、应用设置和单独安装的 Agent 技能会保留。"
LangString CloseFirst ${LANG_ENGLISH} "Please close Kern and any Kern CLI/MCP clients, then retry. No application files have been replaced."
LangString CloseFirst ${LANG_SIMPCHINESE} "请先关闭 Kern 及 Kern CLI/MCP 客户端，然后重试。尚未替换程序文件。"
LangString NewerInstalled ${LANG_ENGLISH} "A newer Kern version is installed. Please use the same or a newer installer."
LangString NewerInstalled ${LANG_SIMPCHINESE} "已安装更高版本的 Kern。请使用相同或更高版本的安装程序。"
LangString KeepDirectory ${LANG_ENGLISH} "To upgrade Kern, keep its existing installation folder. Uninstall first if you want to move it."
LangString KeepDirectory ${LANG_SIMPCHINESE} "升级 Kern 时请保留原安装目录。如需移动，请先卸载再安装。"
LangString InvalidDirectory ${LANG_ENGLISH} "Choose a dedicated local folder for Kern, not a drive root, Windows folder or portable ZIP folder."
LangString InvalidDirectory ${LANG_SIMPCHINESE} "请为 Kern 选择独立的本地文件夹，不要使用磁盘根目录、Windows 目录或便携版目录。"
LangString MigrationFailed ${LANG_ENGLISH} "The previous MSI installation could not be migrated. Setup stopped. Your notes and settings have been kept."
LangString MigrationFailed ${LANG_SIMPCHINESE} "旧 MSI 安装未能迁移，安装已停止。笔记和设置已保留。"
LangString MultipleLegacy ${LANG_ENGLISH} "Several older Kern MSI installations were found. Remove the duplicate installations in Windows Settings, then run setup again."
LangString MultipleLegacy ${LANG_SIMPCHINESE} "发现多个旧版 Kern MSI 安装。请在 Windows 设置中移除重复安装后，再运行安装程序。"
LangString WriteFailed ${LANG_ENGLISH} "Kern could not be written to the selected folder. Check permissions and free disk space, then run setup again."
LangString WriteFailed ${LANG_SIMPCHINESE} "无法将 Kern 写入所选文件夹。请检查权限和磁盘空间，然后重新安装。"
LangString WrongUninstaller ${LANG_ENGLISH} "This uninstaller does not match the registered Kern folder. Run uninstall.exe from the current installation folder."
LangString WrongUninstaller ${LANG_SIMPCHINESE} "此卸载程序与已登记的 Kern 目录不一致。请运行当前安装目录中的 uninstall.exe。"

Var PreviousDir
Var LegacyProduct
Var DesktopDir
Var MenuDir
Var Parameters
Var ExistingVersion
Var MutexHandle
Var Updating

Function ShellFolders
  SetShellVarContext current
  StrCpy $DesktopDir "$DESKTOP"
  StrCpy $MenuDir "$SMPROGRAMS\Kern"
!ifdef TestShellRoot
  StrCpy $DesktopDir "${TestShellRoot}\Desktop"
  StrCpy $MenuDir "${TestShellRoot}\Programs\Kern"
!endif
FunctionEnd
Function un.ShellFolders
  SetShellVarContext current
  StrCpy $DesktopDir "$DESKTOP"
  StrCpy $MenuDir "$SMPROGRAMS\Kern"
!ifdef TestShellRoot
  StrCpy $DesktopDir "${TestShellRoot}\Desktop"
  StrCpy $MenuDir "${TestShellRoot}\Programs\Kern"
!endif
FunctionEnd

Function .onInit
  SetRegView 64
  Call ShellFolders
  ${GetParameters} $Parameters
  StrCpy $Updating "0"
  ClearErrors
  ${GetOptions} $Parameters "/UPDATE" $0
  ${IfNot} ${Errors}
    StrCpy $Updating "1"
  ${EndIf}
  ; Explicit language selection is useful for deployment; otherwise ask the user.
  ClearErrors
  ${GetOptions} $Parameters "/LANGUAGE=" $0
  ${IfNot} ${Errors}
    ${If} $0 == "1033"
    ${OrIf} $0 == "2052"
      StrCpy $LANGUAGE $0
    ${Else}
      SetErrorLevel 2
      Quit
    ${EndIf}
  ${Else}
    ${If} $Updating == "1"
      ReadRegStr $LANGUAGE HKCU "${InstallKey}" "Language"
    ${Else}
      !insertmacro MUI_LANGDLL_DISPLAY
    ${EndIf}
  ${EndIf}
  ${IfNot} ${RunningX64}
    MessageBox MB_ICONSTOP "Kern requires Windows x64."
    SetErrorLevel 2
    Quit
  ${EndIf}
  System::Call 'kernel32::CreateMutexW(p 0, i 0, w "Local\${FileClass}.Setup") p.r0 ?e'
  Pop $1
  StrCpy $MutexHandle $0
  ${If} $1 == 183
    SetErrorLevel 1618
    Quit
  ${EndIf}
  ReadRegStr $PreviousDir HKCU "${InstallKey}" "InstallDir"
  ReadRegStr $ExistingVersion HKCU "${InstallKey}" "Version"
  ${If} $PreviousDir == ""
    ReadRegStr $PreviousDir HKCU "${LegacyKey}" "InstallDir"
  ${EndIf}
  StrCpy $LegacyProduct ""
  System::Call 'msi::MsiEnumRelatedProductsW(w "${LegacyUpgrade}", i 0, i 0, w .r0) i.r1'
  ${If} $1 == 0
    StrCpy $LegacyProduct $0
    ; Context 2 is the current user's unmanaged install. Never remove another user's product.
    StrCpy $2 ${NSIS_MAX_STRLEN}
    System::Call 'msi::MsiGetProductInfoExW(w r0, p 0, i 2, w "VersionString", w .r3, *i r2) i.r1'
    ${If} $1 != 0
    ${OrIf} $PreviousDir == ""
      MessageBox MB_ICONSTOP "$(MigrationFailed)"
      SetErrorLevel 2
      Quit
    ${EndIf}
    StrCpy $ExistingVersion $3
    System::Call 'msi::MsiEnumRelatedProductsW(w "${LegacyUpgrade}", i 0, i 1, w .r0) i.r1'
    ${If} $1 == 0
      MessageBox MB_ICONSTOP "$(MultipleLegacy)"
      SetErrorLevel 2
      Quit
    ${EndIf}
  ${EndIf}
  ${If} $ExistingVersion != ""
    ${VersionCompare} $ExistingVersion "${Version}" $0
    ${If} $0 == 1
      MessageBox MB_ICONSTOP "$(NewerInstalled)" /SD IDOK
      SetErrorLevel 2
      Quit
    ${EndIf}
  ${EndIf}
  ${If} $PreviousDir != ""
    StrCpy $0 $PreviousDir
    System::Call 'kernel32::GetFullPathNameW(w r0, i ${NSIS_MAX_STRLEN}, w .r1, p 0)'
    StrCpy $PreviousDir $1
    StrCpy $0 $PreviousDir 1 -1
    ${If} $0 == "\"
      StrCpy $PreviousDir $PreviousDir -1
    ${EndIf}
    StrCpy $INSTDIR $PreviousDir
    ; EXE upgrades preserve recorded choices. The legacy MSI never offered
    ; these optional components, so its first EXE migration keeps UI defaults.
    ${If} $LegacyProduct == ""
      Call RestoreChoices
    ${EndIf}
  ${ElseIf} $Updating == "1"
    SetErrorLevel 2
    Quit
  ${EndIf}
FunctionEnd

Function ValidateDirectory
  StrCpy $0 $INSTDIR
  System::Call 'kernel32::GetFullPathNameW(w r0, i ${NSIS_MAX_STRLEN}, w .r1, p 0) i.r2'
  ${If} $2 == 0
  ${OrIf} $2 >= ${NSIS_MAX_STRLEN}
    MessageBox MB_ICONSTOP "$(InvalidDirectory)" /SD IDOK
    Abort
  ${EndIf}
  StrCpy $INSTDIR $1
  StrCpy $0 $INSTDIR 1 -1
  ${If} $0 == "\"
    StrCpy $INSTDIR $INSTDIR -1
  ${EndIf}
  ${If} $PreviousDir != ""
  ${AndIf} $INSTDIR != $PreviousDir
    MessageBox MB_ICONSTOP "$(KeepDirectory)" /SD IDOK
    Abort
  ${EndIf}
  ${GetRoot} $INSTDIR $0
  ${If} $INSTDIR == "$0"
  ${OrIf} $INSTDIR == "$0\"
  ${OrIf} $INSTDIR == "$WINDIR"
  ${OrIf} $INSTDIR == "$SYSDIR"
  ${OrIf} $INSTDIR == "$PROFILE"
    MessageBox MB_ICONSTOP "$(InvalidDirectory)" /SD IDOK
    Abort
  ${EndIf}
  StrCpy $0 $INSTDIR 2
  ${If} $0 == "\\"
  ${OrIf} ${FileExists} "$INSTDIR\portable.flag"
    MessageBox MB_ICONSTOP "$(InvalidDirectory)" /SD IDOK
    Abort
  ${EndIf}
FunctionEnd

!macro CheckNotRunning PREFIX
Function ${PREFIX}CheckNotRunning
  ; A loaded executable cannot be opened with write access and no sharing.
  ; Keep the legacy CLI check for safe upgrades from v0.4.0; it is no longer shipped.
  ; Do not terminate a human editor or legacy client to complete an installation.
  ${ForEach} $4 0 1 + 1
    ${If} $4 == 0
      StrCpy $5 "$INSTDIR\kern.exe"
    ${Else}
      StrCpy $5 "$INSTDIR\kern-cli.exe"
    ${EndIf}
    ${If} ${FileExists} $5
      System::Call 'kernel32::CreateFileW(w r5, i 0x40000000, i 0, p 0, i 3, i 0, p 0) p.r0'
      ${If} $0 == -1
        MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "$(CloseFirst)" /SD IDCANCEL IDRETRY retry
        SetErrorLevel 2
        Abort
        retry:
        Call ${PREFIX}CheckNotRunning
        Return
      ${EndIf}
      System::Call 'kernel32::CloseHandle(p r0)'
    ${EndIf}
  ${Next}
FunctionEnd
!macroend
!insertmacro CheckNotRunning ""
!insertmacro CheckNotRunning "un."

!macro CommitFile NAME
  ClearErrors
  CopyFiles /SILENT "$PLUGINSDIR\payload\${NAME}" "$INSTDIR\${NAME}.kern-new"
  ${IfNot} ${Errors}
    System::Call 'kernel32::MoveFileExW(w "$INSTDIR\${NAME}.kern-new", w "$INSTDIR\${NAME}", i 9) i.r0'
    ${If} $0 == 0
      SetErrors
    ${EndIf}
  ${EndIf}
  ${If} ${Errors}
    Delete "$INSTDIR\${NAME}.kern-new"
    MessageBox MB_ICONSTOP "$(WriteFailed)" /SD IDOK
    SetErrorLevel 2
    Abort
  ${EndIf}
!macroend

Section "$(CoreText)" Core
  SectionIn RO
  Call ValidateDirectory
  Call CheckNotRunning
  InitPluginsDir
  ; Decompress everything before touching an existing installation.
  SetOutPath "$PLUGINSDIR\payload"
  File /r "${Payload}\*"
  File "${Assets}\installed-files.json"
  WriteUninstaller "$PLUGINSDIR\payload\uninstall.exe"
  ; Check the destination before removing a legacy installation. A failed
  ; permission probe must leave the old registered product and files intact.
  ClearErrors
  CreateDirectory "$INSTDIR"
  GetTempFileName $0 "$INSTDIR"
  ${If} ${Errors}
    MessageBox MB_ICONSTOP "$(WriteFailed)" /SD IDOK
    SetErrorLevel 2
    Abort
  ${EndIf}
  Delete $0
  ${If} $LegacyProduct != ""
    ExecWait '$\"$SYSDIR\msiexec.exe$\" /x $LegacyProduct /qn /norestart' $0
    ${If} $0 != 0
      MessageBox MB_ICONSTOP "$(MigrationFailed)" /SD IDOK
      SetErrorLevel 2
      Abort
    ${EndIf}
  ${EndIf}
  ClearErrors
  CreateDirectory "$INSTDIR"
  !include "${Assets}\install.nsh"
  ${If} ${Errors}
    MessageBox MB_ICONSTOP "$(WriteFailed)" /SD IDOK
    SetErrorLevel 2
    Abort
  ${EndIf}
  SetOutPath "$INSTDIR"
  CreateDirectory "$MenuDir"
  CreateShortCut "$MenuDir\Kern.lnk" "$INSTDIR\kern.exe" "" "$INSTDIR\kern.exe" 0
  WriteRegStr HKCU "${InstallKey}" "InstallDir" "$INSTDIR"
  WriteRegStr HKCU "${InstallKey}" "Version" "${Version}"
  WriteRegStr HKCU "${InstallKey}" "Language" "$LANGUAGE"
  Call SaveChoices
!ifdef TestShellRoot
  WriteRegStr HKCU "${InstallKey}" "TestShellRoot" "${TestShellRoot}"
!endif
  WriteRegStr HKCU "${UninstallKey}" "DisplayName" "Kern"
  WriteRegStr HKCU "${UninstallKey}" "DisplayVersion" "${Version}"
  WriteRegStr HKCU "${UninstallKey}" "Publisher" "Kern"
  WriteRegStr HKCU "${UninstallKey}" "DisplayIcon" '$\"$INSTDIR\kern.exe$\",0'
  WriteRegStr HKCU "${UninstallKey}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UninstallKey}" "UninstallString" '$\"$INSTDIR\uninstall.exe$\"'
  WriteRegStr HKCU "${UninstallKey}" "QuietUninstallString" '$\"$INSTDIR\uninstall.exe$\" /S'
  WriteRegStr HKCU "${UninstallKey}" "URLInfoAbout" "https://github.com/lyone0x/kern"
  WriteRegDWORD HKCU "${UninstallKey}" "NoModify" 1
  WriteRegDWORD HKCU "${UninstallKey}" "NoRepair" 1
  ${GetSize} "$INSTDIR" "/S=0K" $0 $1 $2
  WriteRegDWORD HKCU "${UninstallKey}" "EstimatedSize" $0
SectionEnd
Section "$(DesktopText)" Desktop
  CreateDirectory "$DesktopDir"
  CreateShortCut "$DesktopDir\Kern.lnk" "$INSTDIR\kern.exe" "" "$INSTDIR\kern.exe" 0
SectionEnd
Section "$(OpenWithText)" OpenWith
  WriteRegStr HKCU "Software\Classes\${FileClass}" "" "Kern Markdown document"
  WriteRegStr HKCU "Software\Classes\${FileClass}\DefaultIcon" "" '$\"$INSTDIR\kern.exe$\",0'
  WriteRegStr HKCU "Software\Classes\${FileClass}\shell\open\command" "" '$\"$INSTDIR\kern.exe$\" $\"%1$\"'
  WriteRegStr HKCU "Software\Classes\${FileExtension}\OpenWithProgids" "${FileClass}" ""
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
SectionEnd
Function RestoreChoices
  ClearErrors
  ReadRegDWORD $0 HKCU "${InstallKey}" "DesktopShortcut"
  ${If} ${Errors}
    StrCpy $0 0
    ${If} ${FileExists} "$DesktopDir\Kern.lnk"
      StrCpy $0 1
    ${EndIf}
  ${EndIf}
  SectionSetFlags ${Desktop} $0
  ClearErrors
  ReadRegDWORD $0 HKCU "${InstallKey}" "OpenWith"
  ${If} ${Errors}
    StrCpy $0 0
    ReadRegStr $1 HKCU "Software\Classes\${FileClass}\shell\open\command" ""
    ${If} $1 != ""
      StrCpy $0 1
    ${EndIf}
  ${EndIf}
  SectionSetFlags ${OpenWith} $0
FunctionEnd
Function SaveChoices
  SectionGetFlags ${Desktop} $0
  IntOp $0 $0 & ${SF_SELECTED}
  WriteRegDWORD HKCU "${InstallKey}" "DesktopShortcut" $0
  SectionGetFlags ${OpenWith} $0
  IntOp $0 $0 & ${SF_SELECTED}
  WriteRegDWORD HKCU "${InstallKey}" "OpenWith" $0
FunctionEnd
Function LaunchKern
  SetOutPath "$INSTDIR"
  ExecShell "open" "$INSTDIR\kern.exe"
FunctionEnd

Function un.onInit
  SetRegView 64
  Call un.ShellFolders
  System::Call 'kernel32::CreateMutexW(p 0, i 0, w "Local\${FileClass}.Setup") p.r0 ?e'
  Pop $1
  StrCpy $MutexHandle $0
  ${If} $1 == 183
    SetErrorLevel 1618
    Quit
  ${EndIf}
  !insertmacro MUI_UNGETLANGUAGE
  ReadRegStr $0 HKCU "${InstallKey}" "InstallDir"
  System::Call 'kernel32::GetFullPathNameW(w r0, i ${NSIS_MAX_STRLEN}, w .r1, p 0)'
  StrCpy $0 $INSTDIR
  System::Call 'kernel32::GetFullPathNameW(w r0, i ${NSIS_MAX_STRLEN}, w .r2, p 0)'
  ${If} $1 != $2
    MessageBox MB_ICONSTOP "$(WrongUninstaller)" /SD IDOK
    SetErrorLevel 2
    Quit
  ${EndIf}
FunctionEnd
Section "Uninstall"
  Call un.CheckNotRunning
  ; This allowlist only removes files that setup owns. Never recursively remove
  ; the install directory: it can also contain notes, data or Agent extensions.
!include "${DeleteList}"
  Delete "$INSTDIR\uninstall.exe"
  Delete "$MenuDir\Kern.lnk"
  Delete "$DesktopDir\Kern.lnk"
  RMDir "$MenuDir"
  ReadRegStr $0 HKCU "Software\Classes\${FileClass}\shell\open\command" ""
  ${If} $0 == '$\"$INSTDIR\kern.exe$\" $\"%1$\"'
    DeleteRegKey HKCU "Software\Classes\${FileClass}"
    DeleteRegValue HKCU "Software\Classes\${FileExtension}\OpenWithProgids" "${FileClass}"
    DeleteRegKey /ifempty HKCU "Software\Classes\${FileExtension}\OpenWithProgids"
    DeleteRegKey /ifempty HKCU "Software\Classes\${FileExtension}"
  ${EndIf}
  DeleteRegKey HKCU "${UninstallKey}"
  DeleteRegKey HKCU "${InstallKey}"
  RMDir "$INSTDIR"
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
SectionEnd
