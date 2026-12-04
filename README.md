# PiAgent — Ejecución Local y App de Escritorio (Windows / macOS / Linux)

**Prerrequisitos:** Node.js 22+ (`npm` incluido).

## 1. Instalar dependencias

```bash
npm install
```

## 2. Configurar variables locales

Copia `.env.example` a `.env.local` (o `.env`) y agrega tu `GEMINI_API_KEY` (y opcionalmente otras llaves de conectores; también puedes guardarlas en la bóveda cifrada local desde **Configuración**).

## 3. Ejecutar en modo web local

```bash
npm run dev
```

Luego abre `http://localhost:3000`.

## 4. Ejecutar o empaquetar como App de Escritorio (Windows)

### Opción rápida (1 clic con archivos `.bat`)

- **Compilar y generar el instalador `.exe` + portable con ícono y logo:** haz doble clic en **`CREAR-INSTALADOR-EXE.bat`** (deja los `.exe` listos dentro de `release\`). Si Windows pide permisos de enlaces simbólicos, haz clic derecho → *Ejecutar como administrador*.
- **Abrir PiAgent directo como programa de escritorio:** haz doble clic en **`INICIAR-PIAGENT.bat`**.

### Opción manual por consola (Windows PowerShell)

> En Windows PowerShell 5.1 no uses `&&` directamente en la consola; usa los scripts de `npm run`:

- **Abrir ventana de escritorio en desarrollo:**
  ```powershell
  npm run desktop:dev
  ```
- **Compilar servidor + frontend de escritorio:**
  ```powershell
  npm run desktop:build
  ```
- **Generar instalador `.exe` (NSIS + Portable en `release/`):**
  ```powershell
  npm run desktop:pack:win
  ```
