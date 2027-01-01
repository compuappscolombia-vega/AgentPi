@echo off
chcp 65001 >nul
setlocal EnableExtensions
cd /d "%~dp0"

title PiAgentCLI - Compilar EXE e Instalador

echo ============================================================
echo   PiAgentCLI - Compilador .EXE e Instalador Windows
echo ============================================================
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js 22+ no esta instalado o no esta en el PATH.
  goto :fail
)

where npm >nul 2>nul
if errorlevel 1 (
  echo [ERROR] npm no esta disponible en el sistema.
  goto :fail
)

if not exist "package.json" (
  echo [ERROR] No se encontro package.json en PiAgentCLI.
  goto :fail
)

if not exist "src\ui.ts" (
  echo [ERROR] No se encontro src\ui.ts en PiAgentCLI.
  goto :fail
)

if not exist "assets\icon.ico" (
  echo [ERROR] No se encontro assets\icon.ico
  goto :fail
)

taskkill /F /IM PiAgentCLI.exe >nul 2>nul
timeout /t 1 /nobreak >nul 2>nul
powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "Get-ChildItem -Path '%~dp0' -Include '*.bat','*.exe','*.mjs','*.cjs' -File -ErrorAction SilentlyContinue | Unblock-File -ErrorAction SilentlyContinue" >nul 2>nul

echo [1/4] Verificando e instalando dependencias de PiAgentCLI...
if not exist "node_modules\postject" (
  call npm install --legacy-peer-deps --no-audit --no-fund
  if errorlevel 1 (
    echo [ERROR] Fallo npm install en PiAgentCLI. Verifica tu conexion a internet.
    goto :fail
  )
) else (
  echo [OK] Dependencias de PiAgentCLI ya instaladas.
)

echo [2/4] Verificando tipos TypeScript y compilando bundle...
if exist "node_modules\.bin\tsc.cmd" (
  call npm run lint
  if errorlevel 1 (
    echo [ERROR] Se detectaron errores TypeScript en PiAgentCLI.
    goto :fail
  )
)
node scripts\build-bundle.mjs
if errorlevel 1 (
  echo [ERROR] Fallo la generacion de dist\piagent-cli.cjs.
  goto :fail
)
if not exist "dist\piagent-cli.cjs" (
  echo [ERROR] Falta dist\piagent-cli.cjs tras compilar.
  goto :fail
)

echo [3/4] Compilando ejecutable PiAgentCLI.exe e instalador Setup.exe con icono...
node scripts\build-exe.mjs
if errorlevel 1 (
  echo [ERROR] Fallo la compilacion de PiAgentCLI.exe.
  goto :fail
)
node scripts\build-installer.mjs
if errorlevel 1 (
  echo [ERROR] Fallo la compilacion del instalador Setup.exe.
  goto :fail
)

powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "if (Test-Path '%~dp0release') { Get-ChildItem -Path '%~dp0release' -Filter '*.exe' -File -ErrorAction SilentlyContinue | Unblock-File -ErrorAction SilentlyContinue }" >nul 2>nul

echo.
echo [4/4] LISTO! Archivos generados en PiAgentCLI\release\:
dir /b "release\*.exe" 2>nul
echo.
if exist "release" (
  start "" explorer "%~dp0release"
)
pause
exit /b 0

:fail
echo.
echo [ERROR] Proceso detenido. Revisa el mensaje exacto arriba.
pause
exit /b 1
