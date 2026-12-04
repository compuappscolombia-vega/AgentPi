<img width="1024" height="1024" alt="PI_Logo" src="https://github.com/user-attachments/assets/d322b49e-0238-4bd4-9045-f2ffa3e87461" />

<img width="1199" height="904" alt="image" src="https://github.com/user-attachments/assets/4eccd3af-4d3d-48b6-ae59-51bbf21b408e" />

<img width="306" height="809" alt="image" src="https://github.com/user-attachments/assets/e95094d5-b838-4d61-8e9b-16ebec527da0" />

<img width="871" height="453" alt="image" src="https://github.com/user-attachments/assets/e84a489a-cb64-4e0d-b4ea-b897a142137f" />

<img width="1280" height="794" alt="image" src="https://github.com/user-attachments/assets/30a0837b-0f1b-4b72-b27b-adfd8c0cd005" />

<img width="1278" height="956" alt="image" src="https://github.com/user-attachments/assets/e83ffbb6-b528-4209-93e3-da863c3c7c8d" />

<img width="1280" height="984" alt="image" src="https://github.com/user-attachments/assets/2ab188e7-7667-44b5-bbb0-2c6419f7bd47" />

<img width="1276" height="984" alt="image" src="https://github.com/user-attachments/assets/5d21de86-6d2f-4e82-9410-9016c759f510" />

<img width="1280" height="993" alt="image" src="https://github.com/user-attachments/assets/231e0f08-8749-4b76-a726-0093f0f16192" />

<img width="1279" height="987" alt="image" src="https://github.com/user-attachments/assets/e67c8d3e-ae5f-4a8c-a4ea-c2f6ffb37ab0" />


Deben Tener APIKEY de Gemini,Antropic,OpenIA,Groq y las que quieran implementar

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
