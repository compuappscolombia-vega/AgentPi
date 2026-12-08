# Puente local Estudio (MCP / REST / proxy)

Expone tu generador Perchance gratuito a tu agente multirol local.
El agente NO llama al modelo directamente (no hay API pública): este puente abre
tu generador en Chromium y lee `window.__ESTUDIO_RESULT`.

## 1. Instalar (una vez)

```bash
cd src/tools
npm install
npx playwright install chromium
```

## 2. Configura tu URL

Edita el `--generator` o exporta env:

```bash
export ESTUDIO_GENERATOR="https://perchance.org/TU-NOMBRE-DE-GENERADOR"
```

> Tienes que haber **guardado** el generador con ese nombre (si lo renombras, cambia la URL).
> La primera vez usa `--headed` para resolver captcha / iniciar sesión en Perchance.
> La sesión queda en `src/tools/.estudio-profile/` (no subir a git).

## 3A. Modo REST (proxy local)

```bash
node estudio-bridge.mjs --rest --port 8787 --generator https://perchance.org/TU-GENERADOR
# primera vez:
node estudio-bridge.mjs --rest --headed --generator https://perchance.org/TU-GENERADOR
```

Probar:

```bash
curl -X POST localhost:8787/estudio -H "Content-Type: application/json" \
  -d '{"tipo":"imagen","prompt":"un zorro cyberpunk en neón"}'
# → {"ok":true,"tipo":"imagen","file":".../salidas/estudio-imagen-....jpg","dataUrl":"data:image/..."}
```

Tu agente llama a `POST localhost:8787/estudio` con `{tipo,prompt,frames,resolution,seed}`.
Tipos: `imagen` | `sticker` | `gif`. `video` devuelve error (no hay video gratis;
usa `gif` o configura endpoint externo en `src/estudio.js`).

Archivos quedan en `src/tools/salidas/`.

## 3B. Modo MCP (Claude Desktop / agente con MCP)

```bash
node estudio-bridge.mjs --mcp --generator https://perchance.org/TU-GENERADOR
```

`claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "estudio": {
      "command": "node",
      "args": ["/ruta/absoluta/a/src/tools/estudio-bridge.mjs", "--mcp", "--generator", "https://perchance.org/TU-GENERADOR"]
    }
  }
}
```

Tools: `estudio_imagen`, `estudio_sticker`, `estudio_gif`.

## Notas

- Una petición a la vez (cola interna): el servicio gratis encola por usuario.
- Cada imagen tarda 10–60s. Timeout 180s (`--timeout 180000`).
- Si ves verificación humana, relanza con `--headed`, resuélvela una vez y sigue.
- Uso personal/local: no abuses en paralelo o te rate-limitean.
