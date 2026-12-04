@echo off
chcp 65001 >nul
setlocal EnableExtensions
cd /d "%~dp0"

title PiAgent - Iniciar Aplicacion de Escritorio
echo ============================================================
echo   Iniciando PiAgent (App de Escritorio)...
echo ============================================================
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js no esta instalado. Descargalo en https://nodejs.org/
  pause
  exit /b 1
)

if not exist ".env.local" (
  if exist ".env.example" (
    copy /Y ".env.example" ".env.local" >nul
  )
)

if not exist "node_modules\electron" (
  echo [INFO] Instalando dependencias por primera vez...
  call npm install
  if errorlevel 1 (
    call npm install --legacy-peer-deps
    if errorlevel 1 (
      echo [ERROR] No se pudieron instalar las dependencias.
      pause
      exit /b 1
    )
  )
)

call npm run desktop:dev
if errorlevel 1 (
  echo [ERROR] PiAgent se cerro con un error.
  pause
  exit /b 1
)
exit /b 0
