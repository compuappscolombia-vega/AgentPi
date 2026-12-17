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

echo [1/4] Verificando icono, logo y archivos base de PiAgent...
if not exist "electron\icon.ico" (
  echo [ERROR] No se encontro electron\icon.ico
  goto :fail
)
if not exist "electron\icon.png" (
  echo [ERROR] No se encontro electron\icon.png
  goto :fail
)

node -e "const fs=require('fs');try{const r=fs.readFileSync('package.json','utf8');if(!r.trim())throw new Error('empty');JSON.parse(r);}catch(e){if(fs.existsSync('electron/package.backup.json')){fs.copyFileSync('electron/package.backup.json','package.json');console.log('[RECUPERADO] package.json estaba vacio o danado y fue restaurado automaticamente.');}else{console.error('[ERROR] package.json esta vacio (0 bytes) o corrupto. Vuelve a descargar/extraer el proyecto completo.');process.exit(1);}}"
if errorlevel 1 goto :fail

node -e "const fs=require('fs'),path=require('path');if(fs.existsSync('package-lock.json')){try{const r=fs.readFileSync('package-lock.json','utf8');if(!r.trim())throw 1;JSON.parse(r);}catch{fs.rmSync('package-lock.json',{force:true});console.log('[INFO] Se elimino package-lock.json corrupto o vacio.');}}function fixNm(dir){if(!fs.existsSync(dir))return;for(const ent of fs.readdirSync(dir,{withFileTypes:true})){if(!ent.isDirectory()||ent.name==='.bin')continue;const sub=path.join(dir,ent.name);if(ent.name.startsWith('@')){fixNm(sub);continue;}const pj=path.join(sub,'package.json');if(fs.existsSync(pj)){try{const raw=fs.readFileSync(pj,'utf8');if(!raw.trim())throw 1;JSON.parse(raw);}catch{fs.rmSync(sub,{recursive:true,force:true});console.log('[INFO] Paquete corrupto reparado en node_modules:',ent.name);}}}}fixNm('node_modules');"

echo [OK] Icono, logo y package.json validados.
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
    echo [AVISO] Reconstruyendo node_modules limpio tras fallo EJSONPARSE...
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
for /f "delims=" %%v in ('node -p "require('./package.json').version"') do set "PI_COMPILED_VER=%%v"
echo [OK] Compilacion completada. Version generada: PiAgent %PI_COMPILED_VER%
echo.

echo [4/4] Empaquetando instalador .EXE (%PI_COMPILED_VER%) y version portable con icono y logo...
set "CSC_IDENTITY_AUTO_DISCOVERY=false"
call npx electron-builder --win
if errorlevel 1 (
  echo.
  echo [ERROR] Fallo la creacion del instalador .EXE.
  echo Consejo: Si ves un error de "symbolic link" o permisos en Windows 10,
  echo haz clic derecho en este archivo .bat y elige "Ejecutar como administrador".
  goto :fail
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

:fail
echo.
echo Proceso detenido por un error. Revisa el mensaje anterior.
pause
exit /b 1
