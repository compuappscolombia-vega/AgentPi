!define APP_NAME "PiAgentCLI"
!define APP_EXE "PiAgentCLI.exe"
!ifndef APP_VERSION
  !define APP_VERSION "1.0.0"
!endif

Name "${APP_NAME} ${APP_VERSION}"
OutFile "..\release\PiAgentCLI-Setup-${APP_VERSION}.exe"
InstallDir "$LOCALAPPDATA\Programs\PiAgentCLI"
InstallDirRegKey HKCU "Software\PiAgentCLI" "InstallDir"
RequestExecutionLevel user
Unicode true

Icon "..\assets\icon.ico"
UninstallIcon "..\assets\icon.ico"

Page directory
Page instfiles
UninstPage confirm
UninstPage instfiles

Section "Instalar PiAgentCLI" SecMain
  SetOutPath "$INSTDIR"
  File "..\release\PiAgentCLI.exe"
  File "..\assets\icon.ico"
  FileOpen $0 "$INSTDIR\piagent.cmd" w
  FileWrite $0 "@echo off$\r$\n"
  FileWrite $0 'chcp 65001 >nul$\r$\n'
  FileWrite $0 '"%~dp0PiAgentCLI.exe" %*$\r$\n'
  FileClose $0

  WriteRegStr HKCU "Software\PiAgentCLI" "InstallDir" "$INSTDIR"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\PiAgentCLI" "DisplayName" "PiAgentCLI"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\PiAgentCLI" "DisplayVersion" "${APP_VERSION}"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\PiAgentCLI" "Publisher" "PiAgent"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\PiAgentCLI" "DisplayIcon" "$INSTDIR\icon.ico"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\PiAgentCLI" "UninstallString" '"$INSTDIR\Uninstall PiAgentCLI.exe"'
  WriteUninstaller "$INSTDIR\Uninstall PiAgentCLI.exe"

  ; Agregar $INSTDIR al PATH del usuario usando PowerShell sin duplicar (soporta espacios en rutas)
  System::Call 'Kernel32::SetEnvironmentVariable(t "PI_INSTDIR", t "$INSTDIR") i'
  nsExec::ExecToStack 'powershell -NoProfile -ExecutionPolicy Bypass -Command "$$p=[Environment]::GetEnvironmentVariable(\'Path\',\'User\'); $$d=$$env:PI_INSTDIR; if([string]::IsNullOrEmpty($$p)){$$n=$$d} elseif(($$p -split \';\') -notcontains $$d){$$n=$$p.TrimEnd(\';\')+\';\'+$$d} else {$$n=$$p}; [Environment]::SetEnvironmentVariable(\'Path\',$$n,\'User\')"'

  CreateDirectory "$SMPROGRAMS\PiAgentCLI"
  CreateShortcut "$SMPROGRAMS\PiAgentCLI\PiAgentCLI.lnk" "$INSTDIR\PiAgentCLI.exe" "" "$INSTDIR\icon.ico" 0
  CreateShortcut "$SMPROGRAMS\PiAgentCLI\Desinstalar PiAgentCLI.lnk" "$INSTDIR\Uninstall PiAgentCLI.exe" "" "$INSTDIR\icon.ico" 0
  CreateShortcut "$DESKTOP\PiAgentCLI.lnk" "$INSTDIR\PiAgentCLI.exe" "" "$INSTDIR\icon.ico" 0
SectionEnd

Section "Uninstall"
  Delete "$DESKTOP\PiAgentCLI.lnk"
  Delete "$SMPROGRAMS\PiAgentCLI\PiAgentCLI.lnk"
  Delete "$SMPROGRAMS\PiAgentCLI\Desinstalar PiAgentCLI.lnk"
  RMDir "$SMPROGRAMS\PiAgentCLI"
  Delete "$INSTDIR\PiAgentCLI.exe"
  Delete "$INSTDIR\piagent.cmd"
  Delete "$INSTDIR\icon.ico"
  Delete "$INSTDIR\Uninstall PiAgentCLI.exe"
  RMDir "$INSTDIR"
  DeleteRegKey HKCU "Software\PiAgentCLI"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\PiAgentCLI"
SectionEnd
