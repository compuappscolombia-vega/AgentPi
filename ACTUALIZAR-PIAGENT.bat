@echo off
chcp 65001 >nul
setlocal EnableExtensions
cd /d "%~dp0"

title PiAgent - Actualizacion Rapida (Sin Rehacer .EXE)
echo ============================================================
echo   PiAgent - Actualizador Rapido (Conserva tus datos y llaves)
echo ============================================================
echo.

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
echo [2/3] Verificando y reparando dependencias (node_modules)...
if exist "electron\build-win-exe.mjs" (
  node electron\build-win-exe.mjs --check-build-deps
  if errorlevel 1 (
    echo [AVISO] Reparando dependencias incompletas...
    if exist "package-lock.json" del /f /q "package-lock.json" >nul 2>nul
    call npm cache clean --force >nul 2>nul
    if exist "node_modules" rmdir /s /q "node_modules"
    call npm install --legacy-peer-deps
    if errorlevel 1 goto :fail
  )
) else (
  call npm install --legacy-peer-deps
  if errorlevel 1 goto :fail
)

echo.
echo [3/3] Recompilando interfaz web y servidor...
call npm run desktop:build
if errorlevel 1 (
  echo [AVISO] Reintentando tras limpiar node_modules...
  if exist "package-lock.json" del /f /q "package-lock.json" >nul 2>nul
  if exist "node_modules" rmdir /s /q "node_modules"
  call npm install --legacy-peer-deps
  if errorlevel 1 goto :fail
  set "PIAGENT_SKIP_VERSION_BUMP=1"
  call npm run desktop:build
  set "PIAGENT_SKIP_VERSION_BUMP="
  if errorlevel 1 goto :fail
)

set "PI_NEW_VER="
for /f "delims=" %%v in ('node -p "require('./package.json').version"') do set "PI_NEW_VER=%%v"
echo.
echo ============================================================
echo   PiAgent actualizado a v%PI_NEW_VER% sin perder tus llaves ni chats!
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
