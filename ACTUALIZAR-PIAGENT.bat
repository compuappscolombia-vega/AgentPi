@echo off
chcp 65001 >nul
setlocal EnableExtensions
cd /d "%~dp0"

title PiAgent - Actualizacion Rapida (Sin Rehacer .EXE)
echo ============================================================
echo   PiAgent - Actualizador Rapido ^(Conserva tus datos y llaves^)
echo ============================================================
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js no esta instalado o no esta en el PATH.
  goto :fail
)

where npm >nul 2>nul
if errorlevel 1 (
  echo [ERROR] npm no esta disponible en el sistema.
  goto :fail
)

taskkill /F /IM PiAgent.exe >nul 2>nul
taskkill /F /IM electron.exe >nul 2>nul

if not exist "package.json" (
  if exist "electron\package.backup.json" (
    copy /Y "electron\package.backup.json" "package.json" >nul
    echo [RECUPERADO] package.json restaurado desde electron\package.backup.json.
  ) else (
    echo [ERROR] Falta package.json. Extrae el proyecto completo de PiAgent.
    goto :fail
  )
)

where git >nul 2>nul
if not errorlevel 1 (
  if exist ".git" (
    echo [1/3] Descargando ultimos cambios desde el repositorio...
    call git pull --ff-only
    if errorlevel 1 (
      echo [AVISO] git pull no pudo completarse automaticamente; continuando con los archivos locales.
    )
  ) else (
    echo [1/3] Carpeta sin repositorio Git; se usaran los archivos locales actuales.
  )
) else (
  echo [1/3] Git no detectado; se usaran los archivos locales actuales.
)

echo.
echo [2/3] Verificando espacio en disco y modulos ^(npm install --legacy-peer-deps^)...
if exist "electron\build-win-exe.mjs" (
  node electron\build-win-exe.mjs --check-build-deps
  if errorlevel 1 (
    echo [AVISO] Instalando/reparando modulos faltantes...
    call npm install --legacy-peer-deps --no-audit --no-fund
    if errorlevel 1 (
      if exist "package-lock.json" del /f /q "package-lock.json" >nul 2>nul
      call npm cache clean --force >nul 2>nul
      if exist "node_modules" rmdir /s /q "node_modules"
      call npm install --legacy-peer-deps --no-audit --no-fund
      if errorlevel 1 goto :fail
    )
    node electron\build-win-exe.mjs --check-build-deps
    if errorlevel 1 (
      echo [ERROR] Faltan modulos criticos tras reinstalar. Revisa conexion o espacio libre en disco.
      goto :fail
    )
  )
) else (
  echo [ERROR] Falta electron\build-win-exe.mjs. Extrae el proyecto completo de PiAgent.
  goto :fail
)

echo.
echo [3/3] Sincronizando version y recompilando interfaz web y servidor...
set "PIAGENT_SKIP_VERSION_BUMP=1"
call npm run desktop:build
set "PIAGENT_SKIP_VERSION_BUMP="
if errorlevel 1 (
  echo [ERROR] No se pudo compilar PiAgent. Revisa el mensaje exacto arriba.
  goto :fail
)

set "PI_NEW_VER="
for /f "delims=" %%v in ('node -p "require('./package.json').version"') do set "PI_NEW_VER=%%v"
echo.
echo ============================================================
echo   PiAgent listo en v%PI_NEW_VER% sin perder llaves, memorias ni chats!
echo   Datos cifrados protegidos en: %%APPDATA%%\PiAgent
echo   Puedes abrir PiAgent con INICIAR-PIAGENT.bat
echo ============================================================
echo.
pause
exit /b 0

:fail
echo.
echo [ERROR] No se pudo completar la actualizacion. Revisa el mensaje anterior.
pause
exit /b 1
