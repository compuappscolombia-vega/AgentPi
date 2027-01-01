@echo off
chcp 65001 >nul
setlocal EnableExtensions
cd /d "%~dp0"

title PiAgent - Compilar y Crear Instalador .EXE
set "ERR_LOG=%~dp0CREAR-INSTALADOR-ERROR.log"
if exist "%ERR_LOG%" del /f /q "%ERR_LOG%" >nul 2>nul

echo ============================================================
echo   PiAgent - Compilador e Instalador Windows ^(.EXE^)
echo ============================================================
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js no esta instalado o no esta en el PATH.
  echo Descarga Node.js LTS desde: https://nodejs.org/
  goto :fail
)

where npm >nul 2>nul
if errorlevel 1 (
  echo [ERROR] npm no esta disponible en el sistema.
  goto :fail
)

set "MISSING_FILES="
if not exist "package.json" (
  if exist "electron\package.backup.json" (
    copy /Y "electron\package.backup.json" "package.json" >nul
    echo [RECUPERADO] package.json restaurado desde electron\package.backup.json.
  ) else (
    set "MISSING_FILES=%MISSING_FILES% package.json"
  )
)
if not exist "electron-builder.yml" set "MISSING_FILES=%MISSING_FILES% electron-builder.yml"
if not exist "electron\main.cjs" set "MISSING_FILES=%MISSING_FILES% electron\main.cjs"
if not exist "electron\preload.cjs" set "MISSING_FILES=%MISSING_FILES% electron\preload.cjs"
if not exist "electron\icon.ico" set "MISSING_FILES=%MISSING_FILES% electron\icon.ico"
if not exist "electron\icon.png" set "MISSING_FILES=%MISSING_FILES% electron\icon.png"
if not exist "electron\build-win-exe.mjs" set "MISSING_FILES=%MISSING_FILES% electron\build-win-exe.mjs"
if not exist "electron\build-server.mjs" set "MISSING_FILES=%MISSING_FILES% electron\build-server.mjs"
if not exist "electron\bump-version.mjs" set "MISSING_FILES=%MISSING_FILES% electron\bump-version.mjs"

if not "%MISSING_FILES%"=="" (
  echo [ERROR] Faltan archivos indispensables del proyecto:
  echo         %MISSING_FILES%
  echo         Descarga y extrae la carpeta COMPLETA de PiAgent ^(no copies solo el .bat^).
  echo Faltan archivos:%MISSING_FILES%>> "%ERR_LOG%"
  goto :fail
)

if not exist ".env.local" (
  if exist ".env.example" (
    copy /Y ".env.example" ".env.local" >nul
    echo [INFO] Se creo .env.local a partir de .env.example.
  )
)

echo [1/4] Verificando estructura, version y espacio en disco...
taskkill /F /IM PiAgent.exe >nul 2>nul
taskkill /F /IM electron.exe >nul 2>nul
timeout /t 1 /nobreak >nul 2>nul
powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "Get-ChildItem -Path '%~dp0' -Include '*.bat','*.exe','*.mjs','*.cjs' -File -ErrorAction SilentlyContinue | Unblock-File -ErrorAction SilentlyContinue" >nul 2>nul
node electron\build-win-exe.mjs --preflight-only
if errorlevel 1 (
  echo Fallo en preflight>> "%ERR_LOG%"
  goto :fail
)
echo.

echo [2/4] Verificando dependencias ^(solo instala si falta algo^)...
node electron\build-win-exe.mjs --check-build-deps
if errorlevel 1 (
  echo [INFO] Limpiando unicamente paquetes incompletos en node_modules...
  node electron\build-win-exe.mjs --repair-deps
  echo [INFO] Instalando dependencias faltantes ^(puede tardar 1-3 minutos^)...
  call npm install --legacy-peer-deps --no-audit --no-fund --loglevel=error
  if errorlevel 1 (
    echo [ERROR] Fallo npm install. Verifica tu conexion a internet y espacio libre ^(min. 1.5 GB^).
    echo Fallo en npm install>> "%ERR_LOG%"
    goto :fail
  )
  node electron\build-win-exe.mjs --check-build-deps
  if errorlevel 1 (
    echo [AVISO] Algunos modulos siguen incompletos; limpiando copia danada y reintentando en linea...
    if exist "node_modules\@jridgewell\remapping" rmdir /S /Q "node_modules\@jridgewell\remapping" >nul 2>nul
    node electron\build-win-exe.mjs --repair-deps
    call npm install --prefer-online --legacy-peer-deps --no-audit --no-fund --loglevel=error
    if errorlevel 1 (
      echo [ERROR] Fallo el reintento de npm install. Verifica tu conexion a internet o antivirus.
      echo Fallo en reintento npm install>> "%ERR_LOG%"
      goto :fail
    )
    node electron\build-win-exe.mjs --check-build-deps
    if errorlevel 1 (
      echo [ERROR] Aun faltan modulos criticos tras el reintento. Revisa el mensaje exacto arriba.
      echo Faltan modulos tras npm install>> "%ERR_LOG%"
      goto :fail
    )
  )
)
echo [OK] Todas las dependencias estan completas.
echo.

echo [3/4] Sincronizando version y compilando interfaz + servidor...
set "PIAGENT_SKIP_VERSION_BUMP=1"
call npm run desktop:build
set "PIAGENT_SKIP_VERSION_BUMP="
if errorlevel 1 (
  echo [ERROR] Fallo la compilacion de PiAgent. Revisa el mensaje exacto arriba.
  echo Fallo en npm run desktop:build>> "%ERR_LOG%"
  goto :fail
)

set "PI_COMPILED_VER="
for /f "delims=" %%v in ('node -p "require('./package.json').version"') do set "PI_COMPILED_VER=%%v"
echo [OK] Compilacion lista. Version: PiAgent %PI_COMPILED_VER%
echo.

echo [4/4] Empaquetando instalador .EXE %PI_COMPILED_VER% y version portable...
if exist "PiAgentCLI\scripts\build-bundle.mjs" (
  set "HAS_ESBUILD=0"
  if exist "PiAgentCLI\node_modules\esbuild" set "HAS_ESBUILD=1"
  if exist "node_modules\esbuild" set "HAS_ESBUILD=1"
  if "%HAS_ESBUILD%"=="1" (
    echo [INFO] Actualizando bundle de PiAgentCLI...
    node "PiAgentCLI\scripts\build-bundle.mjs"
    if errorlevel 1 (
      echo [AVISO] No se pudo actualizar el bundle de PiAgentCLI; continuando con el instalador principal.
    )
  )
)

node electron\build-win-exe.mjs
if errorlevel 1 (
  echo Fallo en electron-builder>> "%ERR_LOG%"
  goto :pack_fail
)

powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "if (Test-Path '%~dp0release') { Get-ChildItem -Path '%~dp0release' -Filter '*.exe' -File -ErrorAction SilentlyContinue | Unblock-File -ErrorAction SilentlyContinue }" >nul 2>nul

echo.
echo ============================================================
echo   LISTO! Instalador .EXE PiAgent %PI_COMPILED_VER% en: release\
echo   Tus datos en %%APPDATA%%\PiAgent NO se borran al reinstalar.
echo ============================================================
dir /b "release\*.exe" 2>nul
echo.
if exist "release" (
  start "" explorer "%~dp0release"
)
pause
exit /b 0

:pack_fail
echo.
echo [ERROR] Fallo la creacion del instalador .EXE.
echo Consejo: Cierra PiAgent, verifica espacio libre ^(min. 1.5 GB^) y revisa que el antivirus no bloquee release\.
goto :fail

:fail
echo.
echo Proceso detenido por un error. Revisa el mensaje anterior.
if exist "%ERR_LOG%" echo Detalle registrado en: %ERR_LOG%
pause
exit /b 1
