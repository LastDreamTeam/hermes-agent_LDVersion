Unicode true
!include "MUI2.nsh"
!include "x64.nsh"
!include "LogicLib.nsh"
!define ARP "Software\Microsoft\Windows\CurrentVersion\Uninstall\HermesDesktopLD"

Name "Hermes LD"
OutFile "${OUTPUT}"
RequestExecutionLevel user
ManifestDPIAware true
InstallDir "$LOCALAPPDATA\Programs\Hermes LD"
SetCompressor /SOLID lzma
SetCompressorDictSize 32
AllowSkipFiles off
!define MUI_ICON "${ICONFILE}"
!define MUI_UNICON "${ICONFILE}"
!define MUI_WELCOMEPAGE_TEXT "将在当前用户下安装 Hermes LD 桌面版。首次启动需要联网。$\r$\n$\r$\n请先退出正在运行的 Hermes。更新时会沿用原安装目录，并保留账号、配置和会话。"
!insertmacro MUI_PAGE_WELCOME
!define MUI_PAGE_CUSTOMFUNCTION_PRE DirectoryPre
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "SimpChinese"

VIProductVersion "${APPVERSION}"
VIAddVersionKey /LANG=${LANG_SIMPCHINESE} "ProductName" "Hermes LD"
VIAddVersionKey /LANG=${LANG_SIMPCHINESE} "FileDescription" "Hermes LD 桌面版安装程序"
VIAddVersionKey /LANG=${LANG_SIMPCHINESE} "FileVersion" "${APPVERSION}"
VIAddVersionKey /LANG=${LANG_SIMPCHINESE} "ProductVersion" "${APPVERSION}"
VIAddVersionKey /LANG=${LANG_SIMPCHINESE} "LegalCopyright" "Hermes Agent contributors"

Var Previous
Function .onInit
  ${IfNot} ${RunningX64}
    MessageBox MB_OK|MB_ICONSTOP "此安装包需要 64 位 Windows。" /SD IDOK
    Abort
  ${EndIf}
  SetRegView 64
  ReadRegStr $Previous HKCU "${ARP}" "InstallLocation"
  ${If} $Previous != ""
    StrCpy $INSTDIR "$Previous"
  ${EndIf}
FunctionEnd

Function DirectoryPre
  ${If} $Previous != ""
    Abort
  ${EndIf}
FunctionEnd

!macro RequireClosed
  ${If} ${FileExists} "$INSTDIR\Hermes.exe"
    ClearErrors
    FileOpen $0 "$INSTDIR\Hermes.exe" a
    ${If} ${Errors}
      MessageBox MB_OK|MB_ICONSTOP "程序正在运行或安装目录不可写。请退出 Hermes 并检查权限，随后重试。" /SD IDOK
      Abort
    ${EndIf}
    FileClose $0
  ${EndIf}
!macroend

Function CheckDestination
  ${If} $Previous != ""
    ${If} $INSTDIR != $Previous
    ${OrIfNot} ${FileExists} "$INSTDIR\Uninstall.exe"
      MessageBox MB_OK|MB_ICONSTOP "未找到原安装目录。请检查路径后重试。" /SD IDOK
      Abort
    ${EndIf}
    !insertmacro RequireClosed
    Return
  ${EndIf}
  FindFirst $0 $1 "$INSTDIR\*"
  ${While} $1 != ""
    ${If} $1 != "."
    ${AndIf} $1 != ".."
      FindClose $0
      MessageBox MB_OK|MB_ICONSTOP "请选择空目录，以免覆盖其他安装或用户文件。" /SD IDOK
      Abort
    ${EndIf}
    FindNext $0 $1
  ${EndWhile}
  FindClose $0
FunctionEnd

Section "Hermes LD"
  Call CheckDestination
  SetOutPath "$INSTDIR"
  File /r "${INPUT}\*.*"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateShortcut "$SMPROGRAMS\Hermes LD.lnk" "$INSTDIR\Hermes.exe" "" "$INSTDIR\resources\icon.ico"
  CreateShortcut "$DESKTOP\Hermes LD.lnk" "$INSTDIR\Hermes.exe" "" "$INSTDIR\resources\icon.ico"
  WriteRegStr HKCU "${ARP}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${ARP}" "DisplayName" "Hermes LD"
  WriteRegStr HKCU "${ARP}" "DisplayVersion" "${APPVERSION}"
  WriteRegStr HKCU "${ARP}" "DisplayIcon" "$INSTDIR\resources\icon.ico"
  WriteRegStr HKCU "${ARP}" "Publisher" "LastDreamTeam"
  WriteRegStr HKCU "${ARP}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegDWORD HKCU "${ARP}" "NoModify" 1
  WriteRegDWORD HKCU "${ARP}" "NoRepair" 1
SectionEnd

Section "Uninstall"
  SetRegView 64
  ReadRegStr $0 HKCU "${ARP}" "InstallLocation"
  ${If} $0 != $INSTDIR
    MessageBox MB_OK|MB_ICONSTOP "当前路径与安装记录不符，已取消卸载。" /SD IDOK
    Abort
  ${EndIf}
  !insertmacro RequireClosed
  !include "${UNINSTALL_LIST}"
  Delete "$SMPROGRAMS\Hermes LD.lnk"
  Delete "$DESKTOP\Hermes LD.lnk"
  DeleteRegKey HKCU "${ARP}"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
SectionEnd
