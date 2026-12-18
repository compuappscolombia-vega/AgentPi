@echo off
chcp 65001 >nul
setlocal EnableExtensions

title PiAgentCLI - Agente Conversacional de Terminal

set "INSTALLED_EXE="
if exist "%LOCALAPPDATA%\Programs\PiAgent\PiAgent.exe" set "INSTALLED_EXE=%LOCALAPPDATA%\Programs\PiAgent\PiAgent.exe"
if not defined INSTALLED_EXE if exist "%ProgramFiles%\PiAgent\PiAgent.exe" set "INSTALLED_EXE=%ProgramFiles%\PiAgent\PiAgent.exe"
if not defined INSTALLED_EXE if exist "%ProgramFiles(x86)%\PiAgent\PiAgent.exe" set "INSTALLED_EXE=%ProgramFiles(x86)%\PiAgent\PiAgent.exe"

if defined INSTALLED_EXE (
  for %%I in ("%INSTALLED_EXE%") do set "INSTALLED_DIR=%%~dpI"
  if exist "%INSTALLED_DIR%resources\dist-desktop\piagent-cli.mjs" (
    set "ELECTRON_RUN_AS_NODE=1"
    "%INSTALLED_EXE%" "%INSTALLED_DIR%resources\dist-desktop\piagent-cli.mjs" %*
    exit /b %ERRORLEVEL%
  )
)

cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Para usar PiAgentCLI debes instalar PiAgent (.exe) primero o tener Node.js instalado.
  pause
  exit /b 1
)

if exist "dist-desktop\piagent-cli.mjs" (
  node "dist-desktop\piagent-cli.mjs" %*
  exit /b %ERRORLEVEL%
)

call npx tsx cli/index.ts %*
exit /b %ERRORLEVEL%
