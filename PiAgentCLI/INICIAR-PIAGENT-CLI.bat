@echo off
chcp 65001 >nul
setlocal EnableExtensions
cd /d "%~dp0"

title PiAgentCLI - Consola Autonoma

if exist "release\PiAgentCLI.exe" (
  "release\PiAgentCLI.exe" %*
  if errorlevel 1 (
    echo.
    echo [AVISO] PiAgentCLI finalizo con codigo de error %ERRORLEVEL%.
    pause
  )
  exit /b %ERRORLEVEL%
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
  if errorlevel 1 pause
  exit /b %ERRORLEVEL%
)

if exist "node_modules\tsx" (
  call npx tsx src/index.ts %*
  if errorlevel 1 pause
  exit /b %ERRORLEVEL%
)

echo [INFO] Instalando dependencias de PiAgentCLI por primera vez...
call npm install
if errorlevel 1 (
  pause
  exit /b 1
)
call npm run dev -- %*
if errorlevel 1 pause
exit /b %ERRORLEVEL%
