@echo off
chcp 65001 >nul
setlocal EnableExtensions
cd /d "%~dp0"

title PiAgentCLI - Consola Autonoma
powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "Get-ChildItem -Path '%~dp0' -Include '*.bat','*.exe','*.cjs','*.mjs' -File -ErrorAction SilentlyContinue | Unblock-File -ErrorAction SilentlyContinue; if (Test-Path '%~dp0release') { Get-ChildItem -Path '%~dp0release' -Filter '*.exe' -File -ErrorAction SilentlyContinue | Unblock-File -ErrorAction SilentlyContinue }" >nul 2>nul

if exist "release\PiAgentCLI.exe" (
  "release\PiAgentCLI.exe" %*
  set "CLI_EXIT=%ERRORLEVEL%"
  if not "%CLI_EXIT%"=="0" (
    echo.
    echo [AVISO] PiAgentCLI finalizo con codigo de error %CLI_EXIT%.
    pause
  )
  exit /b %CLI_EXIT%
)

where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] No se encontro release\PiAgentCLI.exe ni Node.js en el sistema.
  echo Ejecuta primero CREAR-INSTALADOR-CLI-EXE.bat o instala Node.js 22+.
  pause
  exit /b 1
)

if exist "dist\piagent-cli.cjs" (
  node "dist\piagent-cli.cjs" %*
  set "CLI_EXIT=%ERRORLEVEL%"
  if not "%CLI_EXIT%"=="0" (
    echo.
    echo [AVISO] PiAgentCLI finalizo con codigo de error %CLI_EXIT%.
    pause
  )
  exit /b %CLI_EXIT%
)

if exist "node_modules\tsx" (
  call npx tsx src/index.ts %*
  set "CLI_EXIT=%ERRORLEVEL%"
  if not "%CLI_EXIT%"=="0" (
    echo.
    echo [AVISO] PiAgentCLI finalizo con codigo de error %CLI_EXIT%.
    pause
  )
  exit /b %CLI_EXIT%
)

where npm >nul 2>nul
if errorlevel 1 (
  echo [ERROR] npm no esta disponible en el sistema.
  pause
  exit /b 1
)

echo [INFO] Instalando dependencias de PiAgentCLI por primera vez...
call npm install --legacy-peer-deps --no-audit --no-fund
if errorlevel 1 (
  echo [ERROR] Fallo la instalacion de dependencias de PiAgentCLI.
  pause
  exit /b 1
)
call npm run dev -- %*
set "CLI_EXIT=%ERRORLEVEL%"
if not "%CLI_EXIT%"=="0" pause
exit /b %CLI_EXIT%
