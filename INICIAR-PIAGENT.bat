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

node -e "const fs=require('fs');try{const r=fs.readFileSync('package.json','utf8');if(!r.trim())throw new Error('empty');JSON.parse(r);}catch(e){if(fs.existsSync('electron/package.backup.json')){fs.copyFileSync('electron/package.backup.json','package.json');console.log('[RECUPERADO] package.json estaba vacio o danado y fue restaurado automaticamente.');}else{console.error('[ERROR] package.json esta vacio (0 bytes) o corrupto. Vuelve a descargar/extraer el proyecto completo.');process.exit(1);}}"
if errorlevel 1 (
  pause
  exit /b 1
)

if not exist "node_modules\electron" (
  echo [INFO] Instalando dependencias por primera vez...
  call npm install
  if errorlevel 1 (
    call npm cache clean --force >nul 2>nul
    if exist "package-lock.json" del /f /q "package-lock.json" >nul 2>nul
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
