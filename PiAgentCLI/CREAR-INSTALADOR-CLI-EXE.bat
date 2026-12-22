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
  pause
  exit /b 1
)

if not exist "assets\icon.ico" (
  echo [ERROR] No se encontro assets\icon.ico
  pause
  exit /b 1
)

echo [1/4] Instalando dependencias de PiAgentCLI...
call npm install
if errorlevel 1 (
  call npm install --legacy-peer-deps
  if errorlevel 1 (
    echo [ERROR] Fallo npm install en PiAgentCLI.
    pause
    exit /b 1
  )
)

echo [2/4] Verificando tipos TypeScript...
call npm run lint
if errorlevel 1 (
  echo [ERROR] Se detectaron errores TypeScript.
  pause
  exit /b 1
)

echo [3/4] Compilando ejecutable PiAgentCLI.exe e instalador Setup.exe con icono...
call npm run build:installer
if errorlevel 1 (
  echo [ERROR] Fallo la compilacion del ejecutable/instalador.
  pause
  exit /b 1
)

echo.
echo [4/4] LISTO! Archivos generados en PiAgentCLI\release\:
dir /b "release\*.exe" 2>nul
echo.
if exist "release" (
  start "" explorer "%~dp0release"
)
pause
exit /b 0
