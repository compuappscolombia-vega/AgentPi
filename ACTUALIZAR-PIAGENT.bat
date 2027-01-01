@echo off
chcp 65001 >nul
setlocal EnableExtensions
cd /d "%~dp0"

title PiAgent - Actualizacion Local Segura
echo ============================================================
echo   PiAgent - Actualizador Local ^(Conserva datos y llaves^)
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
timeout /t 1 /nobreak >nul 2>nul
powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "Get-ChildItem -Path '%~dp0' -Include '*.bat','*.exe','*.mjs','*.cjs' -File -ErrorAction SilentlyContinue | Unblock-File -ErrorAction SilentlyContinue" >nul 2>nul

if not exist "package.json" (
  if exist "electron\package.backup.json" (
    copy /Y "electron\package.backup.json" "package.json" >nul
    echo [RECUPERADO] package.json restaurado desde electron\package.backup.json.
  ) else (
    echo [ERROR] Falta package.json. Extrae la carpeta completa de PiAgent.
    goto :fail
  )
)

echo [1/4] Sincronizando archivos del sistema...
if /I "%~1"=="--git" (
  where git >nul 2>nul
  if errorlevel 1 (
    echo [AVISO] Git no esta instalado; se usaran los archivos locales actuales.
  ) else (
    if exist ".git" (
      echo [INFO] Intentando git pull sin pedir inicio de sesion...
      set "GIT_TERMINAL_PROMPT=0"
      set "GCM_INTERACTIVE=never"
      set "GIT_ASKPASS=echo"
      git -c credential.interactive=never pull --ff-only
      if errorlevel 1 (
        echo [AVISO] No se pudo conectar a GitHub sin sesion; continuando con los archivos locales.
      )
    ) else (
      echo [INFO] Carpeta local sin Git; se usaran los archivos locales actuales.
    )
  )
) else (
  echo [INFO] Modo local seguro: no se solicita inicio de sesion en GitHub.
  echo        ^(Si tienes sesion Git guardada, usa: ACTUALIZAR-PIAGENT.bat --git^)
)

echo.
echo [2/4] Verificando modulos necesarios...
if not exist "electron\build-win-exe.mjs" (
  echo [ERROR] Falta electron\build-win-exe.mjs. Extrae la carpeta completa de PiAgent.
  goto :fail
)

node electron\build-win-exe.mjs --check-build-deps
if errorlevel 1 (
  echo [INFO] Limpiando unicamente paquetes incompletos en node_modules...
  node electron\build-win-exe.mjs --repair-deps
  echo [INFO] Instalando modulos faltantes en silencio ^(puede tardar 1-2 minutos^)...
  call npm install --legacy-peer-deps --no-audit --no-fund --loglevel=error
  if errorlevel 1 (
    echo [ERROR] Fallo npm install. Revisa tu conexion a internet y espacio libre en disco.
    goto :fail
  )
  node electron\build-win-exe.mjs --check-build-deps
  if errorlevel 1 (
    echo [AVISO] Algunos modulos siguen incompletos; limpiando copia danada y reintentando en linea...
    if exist "node_modules\@jridgewell\remapping" rmdir /S /Q "node_modules\@jridgewell\remapping" >nul 2>nul
    node electron\build-win-exe.mjs --repair-deps
    call npm install --prefer-online --legacy-peer-deps --no-audit --no-fund --loglevel=error
    if errorlevel 1 (
      echo [ERROR] Fallo el reintento de npm install. Revisa tu conexion a internet o antivirus.
      goto :fail
    )
    node electron\build-win-exe.mjs --check-build-deps
    if errorlevel 1 (
      echo [ERROR] Aun faltan modulos criticos tras el reintento. Revisa antivirus o espacio en disco.
      goto :fail
    )
  )
)
echo [OK] Modulos verificados.

echo.
echo [3/4] Recompilando interfaz web y servidor manteniendo tu version...
set "PIAGENT_SKIP_VERSION_BUMP=1"
call npm run desktop:build
set "PIAGENT_SKIP_VERSION_BUMP="
if errorlevel 1 (
  echo [ERROR] No se pudo compilar PiAgent. Revisa el mensaje exacto arriba.
  goto :fail
)

echo.
echo [4/4] Sincronizando consola PiAgentCLI y desbloqueando archivos...
if exist "PiAgentCLI\scripts\build-bundle.mjs" (
  set "HAS_ESBUILD=0"
  if exist "PiAgentCLI\node_modules\esbuild" set "HAS_ESBUILD=1"
  if exist "node_modules\esbuild" set "HAS_ESBUILD=1"
  if "%HAS_ESBUILD%"=="1" (
    node "PiAgentCLI\scripts\build-bundle.mjs"
    if errorlevel 1 (
      echo [AVISO] No se pudo recompilar PiAgentCLI; el sistema principal sigue intacto.
    ) else (
      if exist "PiAgentCLI\dist\piagent-cli.cjs" (
        echo [OK] PiAgentCLI recompilado en PiAgentCLI\dist\piagent-cli.cjs.
      )
    )
  ) else (
    echo [INFO] No se encontro esbuild; se omite la recompilacion automatica de PiAgentCLI.
  )
)

powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "Get-ChildItem -Path '%~dp0' -Include '*.bat','*.exe','*.mjs','*.cjs' -File -ErrorAction SilentlyContinue | Unblock-File -ErrorAction SilentlyContinue; if (Test-Path '%~dp0release') { Get-ChildItem -Path '%~dp0release' -Filter '*.exe' -File -ErrorAction SilentlyContinue | Unblock-File -ErrorAction SilentlyContinue }; if (Test-Path '%~dp0PiAgentCLI\release') { Get-ChildItem -Path '%~dp0PiAgentCLI\release' -Filter '*.exe' -File -ErrorAction SilentlyContinue | Unblock-File -ErrorAction SilentlyContinue }" >nul 2>nul

set "PI_NEW_VER="
for /f "delims=" %%v in ('node -p "require('./package.json').version"') do set "PI_NEW_VER=%%v"
echo.
echo ============================================================
echo   LISTO! PiAgent actualizado a v%PI_NEW_VER%
echo   Tus llaves, chats, roles y ajustes siguen intactos en:
echo   %%APPDATA%%\PiAgent
echo   Puedes abrir PiAgent con INICIAR-PIAGENT.bat
echo ============================================================
echo.
pause
exit /b 0

:fail
echo.
echo [ERROR] Proceso detenido. Revisa el mensaje exacto arriba.
pause
exit /b 1
