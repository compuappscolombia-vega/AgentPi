# PiAgentCLI

Agente autónomo conversacional de consola conectado a la instalación de **PiAgent Desktop (`.exe`)** y su bóveda cifrada (`AES-256-GCM`).

## Requisitos

1. Tener instalado **PiAgent Desktop (`.exe`)** e iniciada al menos una sesión con tu cuenta y tus llaves guardadas en la Bóveda del Sistema.
2. Node.js 22+ (solo requerido para compilar desde el código fuente; el ejecutable `PiAgentCLI.exe` e instalador `PiAgentCLI-Setup-*.exe` funcionan de forma autónoma).

## Compilar `.exe` portable e Instalador `.exe` (Windows)

Haz doble clic en **`CREAR-INSTALADOR-CLI-EXE.bat`** o ejecuta en consola:

```powershell
npm install
npm run build:installer
```

Genera en `release\`:
- `PiAgentCLI.exe` (consola nativa Windows con el mismo ícono de PiAgent Desktop)
- `PiAgentCLI-Setup-1.0.0.exe` (instalador completo con acceso directo e integración en `PATH`)

## Uso en desarrollo

```bash
npm install
npm run dev
```

Conversa en lenguaje natural para programar, crear sitios web, editar archivos, verificar compilaciones/pruebas y automatizar tareas. La generación de imágenes y videos está deshabilitada en CLI.
