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

if not exist ".env.local" (
  if exist ".env.example" (
    copy /Y ".env.example" ".env.local" >nul
    echo [INFO] Se creo .env.local a partir de .env.example.
  )
)

echo [1/4] Verificando icono, logo, package.json y modulos...
if exist "electron\build-win-exe.mjs" (
  node electron\build-win-exe.mjs --preflight-only
  if errorlevel 1 goto :fail
) else (
  echo [AVISO] No se encontro electron\build-win-exe.mjs; usando modo compatible integrado.
  echo         Recomendacion: actualiza tambien la carpeta electron\ y electron-builder.yml.
  if not exist "electron\icon.ico" (
    echo [ERROR] No se encontro electron\icon.ico
    goto :fail
  )
  if not exist "electron\icon.png" (
    echo [ERROR] No se encontro electron\icon.png
    goto :fail
  )
  if not exist "electron\main.cjs" (
    echo [ERROR] No se encontro electron\main.cjs
    goto :fail
  )
  if not exist "package.json" (
    echo [ERROR] No se encontro package.json
    goto :fail
  )
  echo [OK] Archivos base verificados.
)
echo.

echo [2/4] Instalando dependencias del proyecto (npm install)...
echo       (Las advertencias amarillas "npm warn deprecated" son normales, no son errores.)
call npm install
if errorlevel 1 (
  echo.
  echo [AVISO] Limpiando cache de npm y reintentando instalacion con --legacy-peer-deps...
  call npm cache clean --force >nul 2>nul
  if exist "package-lock.json" del /f /q "package-lock.json" >nul 2>nul
  call npm install --legacy-peer-deps
  if errorlevel 1 (
    echo.
    echo [AVISO] Reconstruyendo node_modules limpio tras fallo...
    if exist "node_modules" rmdir /s /q "node_modules"
    call npm install --legacy-peer-deps
    if errorlevel 1 (
      echo [ERROR] Fallo npm install. Revisa tu conexion a internet o el log arriba.
      goto :fail
    )
  )
)
if exist "electron\build-win-exe.mjs" (
  node electron\build-win-exe.mjs --check-build-deps
  if errorlevel 1 (
    echo [AVISO] Se detectaron archivos faltantes en node_modules ^(p. ej. @jridgewell/remapping^).
    echo [AVISO] Reinstalando dependencias limpias...
    if exist "package-lock.json" del /f /q "package-lock.json" >nul 2>nul
    call npm cache clean --force >nul 2>nul
    if exist "node_modules" rmdir /s /q "node_modules"
    call npm install --legacy-peer-deps
    if errorlevel 1 (
      echo [ERROR] Fallo la reinstalacion limpia de dependencias.
      goto :fail
    )
    node electron\build-win-exe.mjs --check-build-deps
    if errorlevel 1 (
      echo [ERROR] Aun faltan archivos criticos en node_modules tras reinstalar.
      goto :fail
    )
  )
)
echo [OK] Dependencias instaladas y verificadas.
echo.

echo [3/4] Compilando interfaz web, actualizando version y compilando servidor...
call npm run desktop:build
if errorlevel 1 (
  echo.
  echo [AVISO] Fallo la compilacion. Reparando node_modules y reintentando una vez...
  if exist "package-lock.json" del /f /q "package-lock.json" >nul 2>nul
  call npm cache clean --force >nul 2>nul
  if exist "node_modules" rmdir /s /q "node_modules"
  call npm install --legacy-peer-deps
  if errorlevel 1 (
    echo [ERROR] Fallo la reparacion de dependencias.
    goto :fail
  )
  set "PIAGENT_SKIP_VERSION_BUMP=1"
  call npm run desktop:build
  set "PIAGENT_SKIP_VERSION_BUMP="
  if errorlevel 1 (
    echo [ERROR] Fallo la compilacion de PiAgent.
    goto :fail
  )
)
set "PI_COMPILED_VER="
for /f "delims=" %%v in ('node -p "require('./package.json').version"') do set "PI_COMPILED_VER=%%v"
echo [OK] Compilacion completada. Version generada: PiAgent %PI_COMPILED_VER%
echo.

echo [4/4] Empaquetando instalador .EXE (%PI_COMPILED_VER%) y version portable...
if exist "electron\build-win-exe.mjs" (
  node electron\build-win-exe.mjs
  if errorlevel 1 goto :pack_fail
) else (
  taskkill /F /IM PiAgent.exe >nul 2>nul
  if exist "release\win-unpacked" rmdir /s /q "release\win-unpacked" >nul 2>nul
  set "CSC_IDENTITY_AUTO_DISCOVERY=false"
  call npx electron-builder --win --config electron-builder.yml --config.npmRebuild=false --config.buildDependenciesFromSource=false
  if errorlevel 1 (
    echo.
    echo [AVISO] Reintentando empaquetado sin firma de ejecutable (evita error winCodeSign sin admin)...
    if exist "release\win-unpacked" rmdir /s /q "release\win-unpacked" >nul 2>nul
    call npx electron-builder --win --config electron-builder.yml --config.npmRebuild=false --config.buildDependenciesFromSource=false --config.win.signAndEditExecutable=false
    if errorlevel 1 goto :pack_fail
  )
)

echo.
echo ============================================================
echo   LISTO! Instalador .EXE PiAgent %PI_COMPILED_VER% en: release\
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
echo Consejo: Cierra PiAgent si esta abierto, desactiva temporalmente el bloqueo de antivirus
echo en la carpeta release\ o ejecuta este .bat como administrador.
goto :fail

:fail
echo.
echo Proceso detenido por un error. Revisa el mensaje anterior.
pause
exit /b 1
