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
node electron\build-win-exe.mjs --preflight-only
if errorlevel 1 goto :fail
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
echo [OK] Dependencias instaladas.
echo.

echo [3/4] Compilando interfaz web, actualizando version y compilando servidor...
call npm run desktop:build
if errorlevel 1 (
  echo [ERROR] Fallo la compilacion de PiAgent.
  goto :fail
)
set "PI_COMPILED_VER="
for /f "delims=" %%v in ('node -p "require('./package.json').version"') do set "PI_COMPILED_VER=%%v"
echo [OK] Compilacion completada. Version generada: PiAgent %PI_COMPILED_VER%
echo.

echo [4/4] Empaquetando instalador .EXE (%PI_COMPILED_VER%) y version portable...
node electron\build-win-exe.mjs
if errorlevel 1 (
  echo.
  echo [ERROR] Fallo la creacion del instalador .EXE.
  echo Consejo: Si el antivirus o Windows bloquean archivos en release\, cierra PiAgent
  echo o haz clic derecho en este archivo .bat y elige "Ejecutar como administrador".
  goto :fail
)

echo.
echo ============================================================
echo   LISTO! Instalador .EXE PiAgent %PI_COMPILED_VER% en: release\
echo ============================================================
echo.
if exist "release" (
  start "" explorer "%~dp0release"
)
pause
exit /b 0

:fail
echo.
echo Proceso detenido por un error. Revisa el mensaje anterior.
pause
exit /b 1
