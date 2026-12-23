@echo off
chcp 65001 >nul
setlocal EnableExtensions
cd /d "%~dp0"

title PiAgent - Compilar y Crear Instalador .EXE
echo ============================================================
echo   PiAgent - Compilador e Instalador Windows (.EXE)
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

if not exist "package.json" (
  if exist "electron\package.backup.json" (
    copy /Y "electron\package.backup.json" "package.json" >nul
    echo [RECUPERADO] package.json fue restaurado desde electron\package.backup.json.
  ) else (
    echo [ERROR] No se encontro package.json. Extrae el proyecto completo ^(incluyendo src\, server\, electron\ y public\^).
    goto :fail
  )
)

if not exist ".env.local" (
  if exist ".env.example" (
    copy /Y ".env.example" ".env.local" >nul
    echo [INFO] Se creo .env.local a partir de .env.example.
  )
)

echo [1/4] Verificando icono, logo, version, espacio en disco y modulos...
taskkill /F /IM PiAgent.exe >nul 2>nul
if exist "electron\build-win-exe.mjs" (
  node electron\build-win-exe.mjs --preflight-only
  if errorlevel 1 goto :fail
) else (
  echo [ERROR] Falta electron\build-win-exe.mjs.
  echo         Descarga o extrae el proyecto completo de PiAgent ^(no copies solo el archivo .bat^).
  goto :fail
)
echo.

echo [2/4] Instalando y verificando dependencias ^(npm install --legacy-peer-deps^)...
call npm install --legacy-peer-deps --no-audit --no-fund
if errorlevel 1 (
  echo.
  echo [AVISO] Limpiando cache y reintentando instalacion limpia...
  taskkill /F /IM PiAgent.exe >nul 2>nul
  taskkill /F /IM electron.exe >nul 2>nul
  call npm cache clean --force >nul 2>nul
  if exist "package-lock.json" del /f /q "package-lock.json" >nul 2>nul
  if exist "node_modules" rmdir /s /q "node_modules"
  call npm install --legacy-peer-deps --no-audit --no-fund
  if errorlevel 1 (
    echo [ERROR] Fallo npm install. Verifica tu conexion a internet y espacio libre en disco ^(min. 1.5 GB^).
    goto :fail
  )
)

node electron\build-win-exe.mjs --check-build-deps
if errorlevel 1 (
  echo [AVISO] Faltan modulos criticos en node_modules; reparando una sola vez...
  taskkill /F /IM PiAgent.exe >nul 2>nul
  taskkill /F /IM electron.exe >nul 2>nul
  if exist "package-lock.json" del /f /q "package-lock.json" >nul 2>nul
  if exist "node_modules" rmdir /s /q "node_modules"
  call npm install --legacy-peer-deps --no-audit --no-fund
  if errorlevel 1 goto :fail
  node electron\build-win-exe.mjs --check-build-deps
  if errorlevel 1 (
    echo [ERROR] Aun faltan archivos criticos en node_modules. Revisa antivirus o espacio en disco.
    goto :fail
  )
)
echo [OK] Dependencias instaladas y verificadas.
echo.

echo [3/4] Sincronizando version y compilando interfaz + servidor...
set "PIAGENT_SKIP_VERSION_BUMP=1"
call npm run desktop:build
set "PIAGENT_SKIP_VERSION_BUMP="
if errorlevel 1 (
  echo [ERROR] Fallo la compilacion de PiAgent. Revisa el error exacto arriba.
  goto :fail
)
set "PI_COMPILED_VER="
for /f "delims=" %%v in ('node -p "require('./package.json').version"') do set "PI_COMPILED_VER=%%v"
echo [OK] Compilacion completada. Version consistente: PiAgent %PI_COMPILED_VER%
echo.

echo [4/4] Empaquetando instalador .EXE ^(%PI_COMPILED_VER%^) y version portable...
node electron\build-win-exe.mjs
if errorlevel 1 goto :pack_fail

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
pause
exit /b 1
