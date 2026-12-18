@echo off
setlocal
set "ELECTRON_RUN_AS_NODE=1"
set "PI_EXE=%~dp0..\..\PiAgent.exe"
set "PI_CLI=%~dp0..\dist-desktop\piagent-cli.mjs"

if exist "%PI_EXE%" (
  "%PI_EXE%" "%PI_CLI%" %*
  exit /b %ERRORLEVEL%
)

where node >nul 2>nul
if %ERRORLEVEL% equ 0 (
  node "%PI_CLI%" %*
  exit /b %ERRORLEVEL%
)

echo [ERROR] No se encontro PiAgent.exe ni Node.js para ejecutar PiAgentCLI.
exit /b 1
