@echo off
chcp 65001 >nul
setlocal EnableExtensions
cd /d "%~dp0"

title PiAgent - Iniciar Aplicacion de Escritorio
echo ============================================================
echo   Iniciando PiAgent ^(App de Escritorio^)...
echo ============================================================
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js no esta instalado. Descargalo en https://nodejs.org/
  pause
  exit /b 1
)

where npm >nul 2>nul
if errorlevel 1 (
  echo [ERROR] npm no esta disponible en el sistema.
  pause
  exit /b 1
)

powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "Get-ChildItem -Path '%~dp0' -Include '*.bat','*.exe','*.mjs','*.cjs' -File -ErrorAction SilentlyContinue | Unblock-File -ErrorAction SilentlyContinue" >nul 2>nul

if not exist ".env.local" (
  if exist ".env.example" (
    copy /Y ".env.example" ".env.local" >nul
  )
)

node -e "const fs=require('fs');try{const r=fs.readFileSync('package.json','utf8');if(!r.trim())throw new Error('empty');JSON.parse(r);}catch(e){if(fs.existsSync('electron/package.backup.json')){fs.copyFileSync('electron/package.backup.json','package.json');console.log('[RECUPERADO] package.json restaurado desde electron/package.backup.json.');}else{console.error('[ERROR] package.json esta vacio o corrupto. Descarga el proyecto completo.');process.exit(1);}}"
if errorlevel 1 (
  pause
  exit /b 1
)

set "PI_VER="
for /f "delims=" %%v in ('node -p "require('./package.json').version"') do set "PI_VER=%%v"
if not "%PI_VER%"=="" echo [INFO] Version detectada: PiAgent v%PI_VER%

set "NEED_INSTALL=0"
if not exist "node_modules\electron\dist\electron.exe" set "NEED_INSTALL=1"
if not exist "node_modules\electron-updater\out\main.js" set "NEED_INSTALL=1"
if not exist "node_modules\tsx\dist\cli.mjs" set "NEED_INSTALL=1"
if not exist "node_modules\esbuild\lib\main.js" set "NEED_INSTALL=1"

if "%NEED_INSTALL%"=="1" (
  echo [INFO] Instalando modulos faltantes en silencio...
  call npm install --legacy-peer-deps --no-audit --no-fund --loglevel=error
  if errorlevel 1 (
    echo [ERROR] No se pudieron instalar las dependencias. Verifica internet y espacio libre en disco.
    pause
    exit /b 1
  )
)

if exist "PiAgentCLI\release\PiAgentCLI.exe" (
  powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "Unblock-File -Path '%~dp0PiAgentCLI\release\PiAgentCLI.exe' -ErrorAction SilentlyContinue" >nul 2>nul
)

if not exist "PiAgentCLI\dist\piagent-cli.cjs" (
  if exist "PiAgentCLI\release\PiAgentCLI.exe" (
    echo [INFO] PiAgentCLI ejecutable disponible en PiAgentCLI\release\PiAgentCLI.exe
  ) else (
    echo [INFO] Tip: Puedes iniciar la consola con PiAgentCLI\INICIAR-PIAGENT-CLI.bat
  )
)

call npm run desktop:dev
set "PI_EXIT=%ERRORLEVEL%"
if not "%PI_EXIT%"=="0" (
  echo [ERROR] PiAgent se cerro con codigo %PI_EXIT%. Revisa el mensaje anterior.
  pause
  exit /b %PI_EXIT%
)
exit /b 0
